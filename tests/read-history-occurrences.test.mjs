import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { ContextModeStore } from "../context/lib/store.js";
import { createTools } from "../context/lib/tools.js";
import { workspaceKey } from "../context/lib/read-history.js";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-occurrences-"));
  const cwd = path.join(dir, "work"), brain = path.join(dir, "brain"), sid = "confirm-occurrences";
  const logs = path.join(brain, sid, ".system_generated", "logs");
  fs.mkdirSync(logs, { recursive: true });
  fs.mkdirSync(cwd);
  const store = new ContextModeStore({ dbPath: path.join(dir, "store.sqlite") });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const api = createTools({ store, getCwd: () => cwd, getSessionId: () => sid, getDirectConversationId: () => sid,
    recoveryBrainRoots: [brain], includeDefaultBrainRoots: false });
  const write = (name, rows) => fs.writeFileSync(path.join(logs, name), rows.map(x => JSON.stringify(x)).join("\n") + "\n");
  return { api, cwd, sid, store, write };
}
const planner = tool_calls => ({ type: "PLANNER_RESPONSE", tool_calls });
const reply = (content, extra={}) => ({ type:"TOOL_RESULT", content, ...extra });
const checkpoint = { type:"CHECKPOINT", content:"# Resuming from a compaction" };
const slice = (file, suffix=":1-1") => ({name:"read_slices",args:{lineRanges:[file+suffix]}});
const header = (file, value) => "## Slice: "+file+" (2 lines)\n--- L1-L1 (of 2) ---\n1: "+value;
const query = { queries:["rotation-policy"], limit:20 };

test("A/B/A reads retain chronological occurrence sources across duplicate and rotated transcripts", async t => {
  const { api, write, cwd, sid, store } = fixture(t);
  const pair = (callId, value, n) => [
    {...planner([{id:callId,name:"read_file",args:{Path:"one.txt"}}]),step_index:n},
    reply(value,{tool_call_id:callId,step_index:n+1,created_at:new Date(Date.UTC(2025,0,1,0,0,n)).toISOString()})
  ];
  const a="rotation-policy A", b="rotation-policy B";
  const [first,middle,last]=[pair("r1",a,1),pair("r2",b,3),pair("r3",a,5)];
  const all=[...first,...middle,...last,checkpoint];
  write("transcript.jsonl",all);
  write("transcript_full.jsonl",all.map(x=>({...x, host_display:"full log extra metadata"})));
  await api.ctx_resume();
  const list=(await api.ctx_search(query)).hits;
  assert.deepEqual(list.map(x=>x.snippet),[a,b,a]);
  assert.equal(new Set(list.map(x=>x.sourceId)).size,3);
  const oldShape="read-history:"+createHash("sha256").update(JSON.stringify([sid,workspaceKey(cwd),["one.txt"],a])).digest("hex");
  const old=await api.ctx_search({sourceId:oldShape,ord:0});
  assert.equal(old.found,true);
  assert.equal(old.chunks[0].body,a);
  assert.match(old.label,/occurrence unspecified/);
  assert.equal((await api.ctx_search({...query,sourceId:oldShape})).totalMatches,1);
  write("transcript.jsonl",[...last,checkpoint]);
  await api.ctx_resume();
  assert.equal((await api.ctx_search(query)).totalMatches,3);
  for(const hit of list) {
    const exact=await api.ctx_search({sourceId:hit.sourceId,ord:hit.ord});
    assert.equal(exact.found,true);
    assert.equal(exact.label,hit.title);
  }
  // Older persisted indexes contain just the verified byte references.
  const oldMarker=JSON.parse(store.getTimedMeta("read_history:"+sid));
  oldMarker.logs.forEach(log=>delete log.occurrences);
  store.setTimedMeta("read_history:"+sid,JSON.stringify(oldMarker));
  const preUpgrade=await api.ctx_search({sourceId:oldShape,ord:0});
  assert.equal(preUpgrade.found,true);
  assert.equal(preUpgrade.chunks[0].body,a);
  assert.match(preUpgrade.label,/occurrence unspecified/);
});

test("equal-time repeat in a sparse mirror cannot take another occurrence's step; unique rebased calls coalesce",async t=>{
  const {api,write}=fixture(t);
  const at="2025-01-01T00:00:00.000Z", word="rotation-policy duplicate";
  const pair=(step,id,value)=>[{
    ...planner([{id,name:"read_file",args:{Path:"repeat.txt"}}]),step_index:step
  },reply(value,{tool_call_id:id,step_index:step+1,created_at:at})];
  const a=pair(20,null,word), b=pair(40,null,word), other=pair(90,"unique-opaque","rotation-policy unique");
  const full=[...a,...b,...other,checkpoint];
  write("transcript.jsonl",full);
  await api.ctx_resume();
  const original=(await api.ctx_search(query)).hits;
  assert.equal(original.length,3);
  write("transcript_full.jsonl",full);
  // A reindexed compact tail: the later repeat now uses the earlier repeat's step number.
  write("transcript.jsonl",[...pair(20,null,word),...pair(22,"unique-opaque","rotation-policy unique"),checkpoint]);
  await api.ctx_resume();
  const tail=(await api.ctx_search(query)).hits;
  assert.equal(tail.length,3);
  assert.deepEqual(new Set(tail.map(h=>h.sourceId)),new Set(original.map(h=>h.sourceId)));
  for(const hit of original.filter(x=>x.snippet===word)){
    const expanded=await api.ctx_search({sourceId:hit.sourceId,ord:hit.ord});
    assert.equal(expanded.found,true);
    assert.equal(expanded.label,hit.title);
  }
});

test("anonymous parallel Fast replies require a unique declared path and a genuine output header", async t => {
  const { api, write } = fixture(t);
  const a=slice("east.txt"), b=slice("west.txt"), data="rotation-policy ";
  const mix={name:"read_file",args:{Path:"mem.txt"}};
  write("transcript.jsonl",[
    planner([a,b]),reply(header("west.txt",data+"WEST")),reply(header("east.txt",data+"EAST")),
    planner([a,slice("east.txt",":2-2"),b]),reply(header("east.txt",data+"AMBIGUOUS")),reply(header("west.txt",data+"UNRELATED-OK")),
    planner([a,mix]),reply(header("east.txt",data+"MIXED-TOOL-SPOOF")),
    planner([a,b]),reply("1: sample file content\n"+header("east.txt",data+"QUOTED")),
    planner([a,b]),reply(header("inner/../east.txt",data+"NOT-RENDERED")),
    planner([a,b]),reply("## Slice: east.txt (2 lines)\n1: "+data+"NO-RANGE"),
    planner([a,b]),reply(header("other.txt",data+"UNDECLARED")),
    planner([a,b]),reply(header("east.txt",data+"WRONG-ID"),{tool_call_id:"never-requested"}),
    planner([a,b]),reply(header("east.txt",data+"CANCELLED"),{cancelled:true}),
    planner([slice(".env"),b]),reply(header(".env",data+"SECRET")),
    planner([mix,{...mix,args:{Path:"other.txt"}}]),reply(data+"UNKNOWN-A"),reply(data+"UNKNOWN-B"),
    checkpoint
  ]);
  await api.ctx_resume();
  const result=await api.ctx_search(query);
  assert.equal(result.totalMatches,3,JSON.stringify(result));
  for(const [file,fact] of [["east.txt","EAST"],["west.txt","WEST"],["west.txt","UNRELATED-OK"]]) {
    const hit=result.hits.find(x=>x.snippet.includes(data+fact));
    assert.ok(hit?.title.includes(file),JSON.stringify(hit));
  }
});
