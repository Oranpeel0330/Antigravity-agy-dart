import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { ContextModeStore } from "../context/lib/store.js";
import { createTools } from "../context/lib/tools.js";
import { workspaceKey } from "../context/lib/read-history.js";
import { runReadSlices } from "../fast/mcp-server.mjs";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-occurrences-"));
  const cwd = path.join(dir, "work"), brain = path.join(dir, "brain"), sid = "confirm-occurrences";
  const logs = path.join(brain, sid, ".system_generated", "logs");
  fs.mkdirSync(logs, { recursive: true });
  fs.mkdirSync(cwd);
  let store;
  const reopen = () => {
    store?.close();
    store = new ContextModeStore({ dbPath: path.join(dir, "store.sqlite") });
    return createTools({ store, getCwd: () => cwd, getSessionId: () => sid, getDirectConversationId: () => sid,
      recoveryBrainRoots: [brain], includeDefaultBrainRoots: false });
  };
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const api = reopen();
  const write = (name, rows) => fs.writeFileSync(path.join(logs, name), rows.map(x => JSON.stringify(x)).join("\n") + "\n");
  return { api, cwd, sid, store, write, reopen };
}
const planner = tool_calls => ({ type: "PLANNER_RESPONSE", tool_calls });
const reply = (content, extra={}) => ({ type:"TOOL_RESULT", content, ...extra });
const checkpoint = { type:"CHECKPOINT", content:"# Resuming from a compaction" };
const slice = (file, suffix=":1-1") => ({name:"read_slices",args:{lineRanges:[file+suffix]}});
const header = (file, value) => "## Slice: "+file+" (2 lines)\n--- L1-L1 (of 2) ---\n1: "+value;
const query = { queries:["rotation-policy"], limit:20 };

const encodedSlice = (file, value, encoding) =>
  header(file, value).replace("(2 lines)", "(2 lines) [encoding: " + encoding + ", read-only]");

const drop = [155000, 4500].map((input_tokens, i) => ({
  type: "PLANNER_RESPONSE", model: "same", input_tokens, cache_read_tokens: i ? 80 : 70000, output_tokens: 90
}));
const launched = [
  planner([{ id: "spawn", name: "invoke_subagent" }]),
  reply("Started", { tool_call_id: "spawn", tool_result: { conversationId: "worker" } })
];
const delivery = { type: "SYSTEM_MESSAGE", source: "SYSTEM",
  content: "[Message] timestamp=2026-12-10T01:00:00Z sender=worker content=WORKER_REPORT" };

for (const [mode, boundary] of [["checkpoint", [checkpoint]], ["measured drop", drop]]) {
  test(`a delivered child report preserves pending identified reads across ${mode}`, async t => {
    const { api, write, reopen } = fixture(t);
    const read = id => ({ id, name: "read_file", args: { Path: id + ".txt" } });
    write("transcript.jsonl", [
      ...launched, planner([read("a"), read("b")]), delivery,
      reply("BODY_B", { tool_call_id: "b" }), reply("BODY_A", { tool_call_id: "a" }), ...boundary
    ]);
    await api.ctx_resume();
    const next = reopen();
    for (const [term, file] of [["WORKER_REPORT"], ["BODY_A", "a.txt"], ["BODY_B", "b.txt"]]) {
      const { hits } = await next.ctx_search({ queries: [term] });
      assert.equal(hits.length, 1, term);
      const [{ sourceId, ord, title }] = hits;
      if (file) assert.ok(title.includes(file));
      assert.equal((await next.ctx_search({ sourceId, ord })).chunks[0].body, term);
    }
  });

  test(`an anonymous Fast reply cannot make a duplicate call ID unique across ${mode}`, async t => {
    const { api, write, reopen } = fixture(t);
    const manual = header("manual.txt", "ONLY_MANUAL");
    write("transcript.jsonl", [
      ...launched, planner([
        { ...slice("manual.txt"), id: "same" },
        { name: "read_file", id: "same", args: { Path: "other.txt" } },
        { name: "read_file", id: "unique", args: { Path: "third.txt" } }
      ]),
      reply(manual, { tool_name: "read_slices" }), delivery,
      reply(manual, { tool_call_id: "same" }), reply("ONLY_THIRD", { tool_call_id: "unique" }),
      ...boundary
    ]);
    await api.ctx_resume();
    const next = reopen();
    for (const [term, file, body] of [["ONLY_MANUAL", "manual.txt", manual], ["ONLY_THIRD", "third.txt", "ONLY_THIRD"]]) {
      const { hits } = await next.ctx_search({ queries: [term] });
      assert.deepEqual(hits.map(h => h.title.includes(file)), [true], term);
      const [{ sourceId, ord }] = hits;
      assert.equal((await next.ctx_search({ sourceId, ord })).chunks[0].body, body);
    }
  });

  test(`Fast path aliases preserve all delivered sections across ${mode}`, async t => {
    const { api, cwd, write, reopen } = fixture(t);
    const files = ["图 #1.txt", "spaced.txt", "plain.txt"];
    const names = [pathToFileURL(path.join(cwd, files[0])).href, " spaced.txt ", files[2]];
    const args = { cwd: mode === "checkpoint" ? cwd : pathToFileURL(cwd).href, lineRanges: names.map(name => name + ":1-1") };
    files.forEach((file, i) => fs.writeFileSync(path.join(cwd, file), "READ_BEFORE_" + i));
    const { text } = await runReadSlices(args);
    files.forEach((file, i) => {
      assert.ok(text.includes("READ_BEFORE_" + i));
      fs.writeFileSync(path.join(cwd, file), "CURRENT");
    });
    write("transcript.jsonl", [
      planner([{ name: "read_slices", id: "s", args }]), reply(text, { tool_call_id: "s" }), ...boundary
    ]);
    await api.ctx_resume();
    const next = reopen();
    const handles = [];
    for (let i = 0; i < files.length; i++) {
      const { hits } = await next.ctx_search({ queries: ["READ_BEFORE_" + i] });
      assert.equal(hits.length, 1, files[i]);
      const [{ sourceId, ord }] = hits;
      handles.push({ sourceId, ord });
      assert.ok((await next.ctx_search({ sourceId, ord })).chunks.some(c => c.body.includes("READ_BEFORE_" + i)));
    }
    fs.writeFileSync(path.join(cwd, ".antigravityignore"), files[0] + "\n");
    for (const handle of handles) assert.equal((await next.ctx_search(handle)).found, false);
  });
}

test("reopening an old offset index rejects a previously misattributed duplicate ID", async t => {
  const { api, write, reopen, store, sid } = fixture(t);
  const calls = planner([{ ...slice("manual.txt"), id: "same" },
    { name: "read_file", id: "same", args: { Path: "other.txt" } }]);
  const body = header("manual.txt", "rotation-policy");
  const first = reply(body, { tool_name: "read_slices" });
  const repeated = reply(body, { tool_call_id: "same" });
  write("transcript.jsonl", [calls, first, repeated, checkpoint]);
  await api.ctx_resume();
  const marker = JSON.parse(store.getTimedMeta("read_history:" + sid));
  const [a, b, c] = [calls, first, repeated].map(row => JSON.stringify(row));
  const proof = createHash("sha256").update(a).update(c).digest("hex");
  const { handles, occurrences, ...log } = marker.logs[0];
  log.refs = [[0, a.length, a.length + b.length + 2, c.length, 1, proof]];
  marker.logs = [log];
  store.setTimedMeta("read_history:" + sid, JSON.stringify(marker));
  assert.equal((await reopen().ctx_search(query)).totalMatches, 0);
});

test("an intervening report cannot bridge anonymous, mismatched or foreign read replies", async t => {
  const { api, write, cwd } = fixture(t);
  const read = { name: "read_file", args: { Path: "manual.txt", cwd } };
  const request = planner([{ ...read, id: "read" }]);
  const result = reply("rotation-policy unsafe", { tool_call_id: "read" });
  write("transcript.jsonl", [
    ...launched,
    planner([read]), delivery, reply("rotation-policy anonymous"),
    request, delivery, { ...result, tool_call_id: "wrong" },
    planner([...request.tool_calls, ...request.tool_calls]), delivery, result,
    request, { ...delivery, content: delivery.content.replace("sender=worker", "sender=unknown") }, result,
    request, { ...delivery, conversation_id: "elsewhere" }, result,
    request, { ...delivery, cwd: path.dirname(cwd) }, result,
    request, delivery, checkpoint, result, checkpoint
  ]);
  await api.ctx_resume();
  assert.equal((await api.ctx_search(query)).totalMatches, 0);
});

test("encoded Fast slices survive measured compaction and reopen with exact text and no error sections", async t => {
  const { api, cwd, sid, store, write, reopen } = fixture(t);
  const file = "图纸 (1 lines) 副本.txt";
  const text = encodedSlice(file, "rotation-policy 中文📘", "utf-16le") +
    "\n... [truncated] ...\n--- L2-L2 (of 2) ---\n2: SECOND_RANGE";
  const batch = { id: "read", name: "read_slices", args: { lineRanges: [file + ":1-2", "missing.txt:1"] } };
  const turn = (step_index, input_tokens, cache_read_tokens) =>
    ({ type: "PLANNER_RESPONSE", step_index, model: "same", input_tokens, cache_read_tokens, output_tokens: 90 });
  write("transcript.jsonl", [
    planner([batch]), reply([{ type: "text", text: (text + "\n\n## Slice: missing.txt\nERROR: ENOENT").replaceAll("\n", "\r\n") }],
      { tool_call_id: "read" }),
    turn(2, 155000, 70000), turn(3, 4500, 80)
  ]);
  fs.writeFileSync(path.join(cwd, file), "CURRENT DISK CONTENT");
  await api.ctx_resume();
  const { hits } = await api.ctx_search(query);
  assert.equal(hits.length, 1);
  const { sourceId, ord, title } = hits[0];
  assert.ok(title.includes(file));
  assert.doesNotMatch(title, /encoding:|missing\.txt/);
  assert.doesNotMatch(store.getTimedMeta("read_history:" + sid), /rotation-policy|图纸|SECOND_RANGE/);
  const next = reopen();
  const expand = () => next.ctx_search({ sourceId, ord });
  assert.equal((await expand()).chunks[0].body, text);
  assert.equal((await next.ctx_search({ queries: ["SECOND_RANGE"] })).totalMatches, 1);
  fs.writeFileSync(path.join(cwd, ".antigravityignore"), file + "\n");
  assert.equal((await expand()).found, false);
});

test("anonymous encoded Fast replies pair by exact paths and keep range and visibility guards", async t => {
  const { api, write } = fixture(t);
  const a = slice("one.txt"), b = slice("two.txt");
  const east = encodedSlice("one.txt", "rotation-policy east", "utf-16be");
  const west = encodedSlice("two.txt", "rotation-policy west", "gb18030");
  write("transcript.jsonl", [
    planner([a, b]), reply(west.replaceAll("\n", "\r\n")), reply(east),
    planner([a, slice("one.txt", ":2-2")]), reply(east.replace("east", "ambiguous")),
    planner([a, b]), reply(east.replace("(of 2)", "(of 9)").replace("east", "mismatched")),
    planner([a, b]), reply(west.replace("two.txt", "other.txt").replace("west", "undeclared")),
    planner([a, b]), reply(west.replace("west", "cancelled"), { cancelled: true }),
    planner([slice(".env")]), reply(east.replace("one.txt", ".env")),
    planner([a]), reply(east.replace("read-only]", "read-only")),
    planner([a]), reply(east.replace("utf-16be", "unknown")),
    planner([a]), reply(east.replace("read-only]", "read-only] trailing")),
    planner([a]), reply(east.split("\n")[0] + "\nERROR: rotation-policy unavailable"),
    checkpoint
  ]);
  await api.ctx_resume();
  const { hits, totalMatches } = await api.ctx_search(query);
  assert.equal(totalMatches, 2);
  for (const [file, text] of [["one.txt", east], ["two.txt", west]]) {
    const hit = hits.find(h => h.title.includes(file));
    assert.ok(hit);
    assert.equal((await api.ctx_search({ sourceId: hit.sourceId, ord: hit.ord })).chunks[0].body, text);
  }
});

test("a mixed Fast batch keeps its old plain-only handle after encoding support is enabled", async t => {
  const { api, write, cwd, sid, store } = fixture(t);
  const batch = { id: "mixed", name: "read_slices", args: { lineRanges: ["enc.txt:1", "plain.txt:1"] } };
  const plain = header("plain.txt", "rotation-policy original");
  const tagged = encodedSlice("enc.txt", "ENCODED_FIRST", "gb18030");
  const mixed = tagged + "\n\n" + plain;
  write("transcript.jsonl", [planner([batch]), reply(mixed, { tool_call_id: batch.id }), checkpoint]);
  await api.ctx_resume();
  const hash = x => createHash("sha256").update(JSON.stringify(x)).digest("hex");
  const base = "read-history:" + hash([sid, workspaceKey(cwd), ["plain.txt"], plain]);
  const group = hash(["read_slices", ["plain.txt"], plain, ["call", batch.id]]);
  const old = "read-history:" + hash([base, group]);
  const marker = JSON.parse(store.getTimedMeta("read_history:" + sid));
  marker.logs[0].handles = [[base, old, old]];
  marker.logs[0].occurrences = [group];
  store.setTimedMeta("read_history:" + sid, JSON.stringify(marker));
  const previous = () => api.ctx_search({ sourceId: old, ord: 0 });
  assert.equal((await previous()).chunks[0].body, plain);
  assert.equal((await api.ctx_search(query)).hits[0].sourceId, old);
  await api.ctx_resume();
  assert.equal((await previous()).chunks[0].body, plain);
  assert.match((await api.ctx_search({ sourceId: base, ord: 0 })).label, /occurrence unspecified/);
  const { hits } = await api.ctx_search(query);
  assert.equal(hits.length, 1);
  assert.notEqual(hits[0].sourceId, old);
  const [first] = (await api.ctx_search({ queries: ["ENCODED_FIRST"] })).hits;
  assert.equal(first.sourceId, hits[0].sourceId);
  assert.deepEqual([first.ord, hits[0].ord], [0, 1]);
  const restored = await api.ctx_search({ sourceId: first.sourceId, ord: first.ord, contextChunks: 1 });
  assert.deepEqual(restored.chunks.map(chunk => chunk.body), [tagged, plain]);
  fs.writeFileSync(path.join(cwd, ".antigravityignore"), "enc.txt\n");
  assert.equal((await previous()).found, false);
});

test("an error path ending in a line count cannot hide its successful sibling", async t => {
  const { api, write } = fixture(t);
  const batch = { name: "read_slices", args: { lineRanges: ["ok.txt:1", "missing.txt (2 lines):1"] } };
  const text = header("ok.txt", "rotation-policy success");
  write("transcript.jsonl", [
    planner([batch, slice("other.txt")]), reply(text + "\n\n## Slice: missing.txt (2 lines)\nERROR: ENOENT"), checkpoint
  ]);
  await api.ctx_resume();
  assert.deepEqual((await api.ctx_search(query)).hits.map(h => h.snippet), [text]);
});

test("old repeated batch handles keep their step when only one reply gains an encoded section", async t => {
  const { api, write, cwd, sid } = fixture(t);
  const batch = { id: "same", name: "read_slices", args: { lineRanges: ["plain.txt:1", "extra.txt:1"] } };
  const plain = header("plain.txt", "rotation-policy duplicate");
  const rows = [
    planner([batch]), reply(plain + "\n\n" + encodedSlice("extra.txt", "NEWPART", "utf-16be"), { tool_call_id: "same", step_index: 1 }),
    planner([batch]), reply(plain + "\n\n## Slice: extra.txt\nERROR: ENOENT", { tool_call_id: "same", step_index: 3 }),
    checkpoint
  ];
  write("transcript.jsonl", rows);
  await api.ctx_resume();
  const hash = x => createHash("sha256").update(JSON.stringify(x)).digest("hex");
  const base = "read-history:" + hash([sid, workspaceKey(cwd), ["plain.txt"], plain]);
  const group = hash(["read_slices", ["plain.txt"], plain, ["call", "same"]]);
  for (const step of [1, 3]) {
    const sourceId = "read-history:" + hash([base, hash([group, null, step])]);
    const old = await api.ctx_search({ sourceId, ord: 0 });
    assert.ok(old.found, "old step " + step);
    assert.equal(old.chunks[0].body, plain);
    assert.ok(old.label.includes("step " + step));
  }
  assert.equal((await api.ctx_search(query)).totalMatches, 2);
});

test("a shortened plain mirror neither duplicates an encoded batch nor disappears if the full log rotates", async t => {
  const { api, write } = fixture(t);
  const batch = { id: "one", name: "read_slices", args: { lineRanges: ["plain.txt:1", "extra.txt:1"] } };
  const plain = header("plain.txt", "rotation-policy same");
  const extra = encodedSlice("extra.txt", "ONLYFULL", "gb18030");
  const rows = text => [planner([batch]), reply(text, { tool_call_id: "one", step_index: 8 }), checkpoint];
  write("transcript.jsonl", rows(plain));
  await api.ctx_resume();
  const [old] = (await api.ctx_search(query)).hits;
  write("transcript_full.jsonl", rows(plain + "\n\n" + extra));
  await api.ctx_resume();
  const full = await api.ctx_search({ queries: ["ONLYFULL"] });
  assert.equal(full.totalMatches, 1);
  const plainSources = async () => (await api.ctx_search(query)).hits.map(h => h.sourceId);
  assert.deepEqual(await plainSources(), [full.hits[0].sourceId]);
  assert.equal((await api.ctx_search({ sourceId: old.sourceId, ord: old.ord })).chunks[0].body, plain);
  write("transcript_full.jsonl", []);
  assert.deepEqual(await plainSources(), [old.sourceId]);
  assert.equal((await api.ctx_search({ queries: ["ONLYFULL"] })).totalMatches, 0);
});

test("an unanswered per-call cwd cannot invalidate earlier relative read receipts or their handles", async t => {
  const { api, cwd, write } = fixture(t);
  const read = (id, file) => [
    planner([{ id, name: "read_file", args: { Path: file } }]),
    reply("rotation-policy " + id, { tool_call_id: id })
  ];
  const original = [...read("relative", "manual.txt"), ...read("absolute", path.join(cwd, "guide.txt")), checkpoint];
  write("transcript.jsonl", original);
  await api.ctx_resume();
  const before = (await api.ctx_search(query)).hits;
  assert.deepEqual(before.map(h => h.snippet), ["rotation-policy relative", "rotation-policy absolute"]);
  const cancelled = planner([{ id: "aborted", name: "read_slices",
    args: { cwd: path.join(cwd, "tmp"), lineRanges: ["other.txt:1-1"] } }]);
  const parallel = planner([nativeCall("east.md"), { name: "read_file", args: { Path: "other.txt", cwd: path.dirname(cwd) } }]);
  for (const rows of [
    [...original, cancelled, { type: "USER_INPUT", content: "cancel" }, checkpoint],
    [...original, cancelled, reply("rotation-policy cancelled", { tool_call_id: "aborted", cancelled: true }), checkpoint],
    [...original, parallel, nativeReply(8, "rotation-policy unassigned"), checkpoint],
    original
  ]) {
    write("transcript.jsonl", rows);
    await api.ctx_resume();
    assert.deepEqual((await api.ctx_search(query)).hits, before);
    for (const { sourceId, ord, snippet } of before) {
      const exact = await api.ctx_search({ sourceId, ord });
      assert.equal(exact.found, true);
      assert.equal(exact.chunks[0].body, snippet);
    }
  }
});

test("a failed Fast read in another cwd preserves earlier receipts until a confirmed delivery", async t => {
  const { api, cwd, write } = fixture(t);
  const original = [
    planner([{ id: "manual", name: "read_file", args: { Path: "manual.txt" } }]),
    reply("rotation-policy manual", { tool_call_id: "manual" }), checkpoint
  ];
  write("transcript.jsonl", original);
  await api.ctx_resume();
  const before = (await api.ctx_search(query)).hits;
  assert.equal(before.length, 1);
  const { sourceId, ord } = before[0];

  const other = path.join(cwd, "other");
  fs.mkdirSync(other);
  const args = { cwd: other, lineRanges: ["missing.txt:1-1", "note.txt:1-1"] };
  const batch = planner([{ id: "batch", name: "read_slices", args }]);
  const failed = await runReadSlices(args);
  assert.equal(failed.isError, false);
  assert.match(failed.text, /## Slice: missing\.txt\r?\nERROR:/);
  const native = planner([{ id: "native", name: "read_file", args: { cwd: other, Path: "missing.txt" } }]);
  const failureRows = [
    ...[failed.text, [{ type: "text", text: failed.text }], "", "No result available"]
      .flatMap(content => [batch, reply(content, { tool_call_id: "batch" })]),
    native, reply("ENOENT: missing.txt", { tool_call_id: "native" }),
    native, reply("Error: file not found", { tool_call_id: "native" }),
    batch, reply(header("note.txt", "rotation-policy cancelled"), { tool_call_id: "batch", cancelled: true })
  ];
  for (const rows of [[...original, ...failureRows, checkpoint], original]) {
    write("transcript.jsonl", rows);
    const resumed = await api.ctx_resume();
    assert.doesNotMatch(resumed.hint, /incomplete/i);
    assert.deepEqual((await api.ctx_search(query)).hits, before);
    assert.equal((await api.ctx_search({ sourceId, ord })).chunks[0].body, before[0].snippet);
  }

  fs.writeFileSync(path.join(other, "note.txt"), "rotation-policy foreign");
  const partial = await runReadSlices(args);
  assert.match(partial.text, /ERROR:/);
  assert.match(partial.text, /rotation-policy foreign/);
  write("transcript.jsonl", [...original, batch, reply(partial.text, { tool_call_id: "batch" }), checkpoint]);
  assert.match((await api.ctx_resume()).hint, /incomplete/i);
  assert.equal((await api.ctx_search(query)).totalMatches, 0);
  assert.equal((await api.ctx_search({ sourceId, ord })).found, false);
});

test("Fast preserves a delivered range after an invalid first range, including workspace attribution", async t => {
  const { api, cwd, write } = fixture(t);
  const file = "manual.txt";
  const other = path.join(cwd, "other");
  fs.mkdirSync(other);
  const mixed = async (dir, id) => {
    fs.writeFileSync(path.join(dir, file), "first\nrotation-policy " + id);
    const args = { cwd: dir, slices: [{ path: file, ranges: [[2, 1], [2, 2]] }] };
    const result = await runReadSlices(args);
    assert.match(result.text, /ERROR:[\s\S]*rotation-policy/);
    return [planner([{ id, name: "read_slices", args }]), reply(result.text, { tool_call_id: id })];
  };
  const own = await mixed(cwd, "verified");
  const relative = [planner([slice(file)]), reply(header(file, "rotation-policy relative"))];
  write("transcript.jsonl", [...own, ...relative, checkpoint]);
  await api.ctx_resume();
  assert.equal((await api.ctx_search(query)).totalMatches, 2);
  write("transcript.jsonl", [...own, ...relative, ...await mixed(other, "foreign"), checkpoint]);
  assert.match((await api.ctx_resume()).hint, /incomplete/i);
  const { hits } = await api.ctx_search(query);
  assert.equal(hits.length, 1);
  assert.match(hits[0].snippet, /rotation-policy verified/);
});

test("confirmed foreign reads keep unattributed history isolated and report the gap after rotation", async t => {
  const { api, cwd, write } = fixture(t);
  const original = [
    planner([{ id: "old", name: "read_file", args: { Path: "manual.txt" } }]),
    reply("rotation-policy relative", { tool_call_id: "old" }),
    planner([{ id: "own", name: "read_file", args: { Path: "manual.txt", cwd } }]),
    reply("rotation-policy verified", { tool_call_id: "own" }), checkpoint
  ];
  const foreign = [
    planner([{ id: "elsewhere", name: "read_file", args: { Path: "manual.txt", cwd: path.dirname(cwd) } }]),
    reply("rotation-policy foreign", { tool_call_id: "elsewhere" }), checkpoint
  ];
  for (const rows of [[...original, ...foreign], original]) {
    write("transcript.jsonl", rows);
    const result = await api.ctx_resume();
    assert.match(result.hint, /ctx_search/);
    assert.match(result.hint, /incomplete/i);
    assert.deepEqual((await api.ctx_search(query)).hits.map(h => h.snippet), ["rotation-policy verified"]);
  }
});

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
  assert.deepEqual((await api.ctx_search(query)).hits.map(hit=>hit.snippet),[a,b,a]);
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
  const { api, write, cwd } = fixture(t);
  const a=slice("east.txt"), b=slice("west.txt"), data="rotation-policy ";
  const mix={name:"read_file",args:{Path:"mem.txt"}};
  write("transcript.jsonl",[
    planner([a,b]),reply(header("west.txt",data+"WEST")),reply(header("east.txt",data+"EAST")),
    planner([a,slice("east.txt",":2-2"),b]),reply(header("east.txt",data+"AMBIGUOUS")),reply(header("west.txt",data+"UNRELATED-OK")),
    planner([a,slice(pathToFileURL(path.join(cwd,"east.txt")).href)]),reply(header("east.txt",data+"SAME-PATH")),
    planner([slice(pathToFileURL(path.join(cwd,".env")).href),b]),reply(header(".env",data+"SECRET-URI")),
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

test("successful batch sections and ordinary error prose remain recoverable", async t => {
  const { api,write } = fixture(t);
  const batch = {id:"batch",name:"read_slices",args:{lineRanges:["one.txt:1-1","missing.txt:1-1"]}};
  write("transcript.jsonl",[planner([batch]),reply(header("one.txt","rotation-policy amber")+"\n\n## Slice: missing.txt\nERROR: ENOENT",{tool_call_id:"batch"}),
    planner([{id:"doc",name:"read_file",args:{Path:"manual.txt"}}]),reply("Runbook\nError: queue stalled\nrotation-policy recovery",{tool_call_id:"doc"}),checkpoint]);
  await api.ctx_resume();
  const result=await api.ctx_search(query);
  assert.equal(result.totalMatches,2);
  assert.doesNotMatch(JSON.stringify(result.hits),/missing\.txt/);
});

test("paged and exact searches read only the requested evidence after warmup",async t=>{
  const {api,write}=fixture(t);
  const rows=[];
  for(let i=0;i<30;i++) rows.push(planner([{id:String(i),name:"read_file",args:{Path:"one.txt"}}]),reply("rotation-policy note "+i,{tool_call_id:String(i),step_index:i}));
  write("transcript.jsonl",[...rows,checkpoint]);
  await api.ctx_resume();
  await api.ctx_search(query);
  const original=fs.readSync;
  let reads=0;
  t.mock.method(fs,"readSync",function(...args){if(args.length===5) reads++; return original.apply(fs,args);});
  const page=await api.ctx_search({...query,offset:29,limit:1});
  assert.equal(page.totalMatches,30);
  const hit=page.hits[0];
  assert.ok((await api.ctx_search({sourceId:hit.sourceId,ord:hit.ord})).found);
  assert.ok(reads<=6,"positional reads: "+reads);
});

test("a native single read without IDs needs a completed numbered host receipt", async t => {
  const { api, write } = fixture(t);
  const call = { name: "read_file", args: { Path: "one.txt" } };
  const receipt = {
    source: "MODEL", status: "DONE", type: "GENERIC",
    content: "Created At: 2026-12-08T10:00:00Z\nCompleted At: 2026-12-08T10:00:01Z\nShowing lines 7-7 of 8\n7: rotation-policy original"
  };
  write("transcript_full.jsonl", [
    planner([call]), receipt,
    planner([call]), { ...receipt, content: receipt.content.replace("7: rotation", "1: rotation") },
    planner([call, { ...call, args: { Path: "two.txt" } }]), receipt,
    planner([call]), { ...receipt, status: "CANCELLED" },
    checkpoint
  ]);
  await api.ctx_resume();
  const result = await api.ctx_search(query);
  assert.equal(result.totalMatches, 1);
  const { sourceId, ord } = result.hits[0];
  const window = await api.ctx_search({ sourceId, ord });
  assert.ok(window.found);
  assert.equal(window.chunks[0].body, receipt.content);
});

const nativeCall = Path => ({name:"read_file",args:{Path}});
const nativeReply = (step_index, value, range="Showing lines 1-1 of 1") => ({
  type:"GENERIC", source:"MODEL", status:"DONE", step_index, created_at:"2026-12-15T19:52:03Z",
  content:"Created At: 2026-12-15T11:52:03-08:00\nCompleted At: 2026-12-15T11:52:04-08:00\n"+range+"\n1: "+value
});

test("parallel Desktop read receipts retain delivered text without guessing a filename, including tail fragments", async t => {
  const {api,write,cwd,store,sid}=fixture(t);
  const calls=planner([nativeCall("east.md"),nativeCall("west.md"),nativeCall("south.md")]);
  const original=nativeReply(2,"rotation-policy 西港  6.40%🍀");
  const partial=nativeReply(3,"rotation-policy visible","Partial read (lines 1-366 of 366). Showing bytes 0-46080 of 46384 in this line range, truncated at the 46080-byte limit.");
  const rows=[calls,original,partial,{...original,step_index:4},checkpoint];
  write("transcript.jsonl",rows);
  write("transcript_full.jsonl",rows.map(r=>({...r,extra:"full"})));
  fs.writeFileSync(path.join(cwd,"east.md"),"rotation-policy later overwrite");
  await api.ctx_resume();
  const result=await api.ctx_search(query);
  assert.equal(result.totalMatches,3);
  assert.equal(new Set(result.hits.map(h=>h.sourceId)).size,3);
  for(const [i,hit] of result.hits.entries()) {
    assert.match(hit.title,/parallel.*file unconfirmed/i);
    assert.doesNotMatch(hit.title,/east\.md|west\.md|south\.md/);
    const exact=await api.ctx_search({sourceId:hit.sourceId,ord:hit.ord});
    assert.equal(exact.chunks[0].body,rows[i+1].content);
  }
  assert.doesNotMatch(store.getTimedMeta("read_history:"+sid),/rotation-policy|east\.md|西港/);
  fs.writeFileSync(path.join(cwd,".antigravityignore"),"west.md\n");
  assert.equal((await api.ctx_search(query)).totalMatches,0);
  assert.equal((await api.ctx_search({sourceId:result.hits[0].sourceId,ord:0})).found,false);
});

test("parallel native reads require a complete, visible, unambiguous tool group",async t=>{
  const {api,write,cwd}=fixture(t);
  const a=nativeCall("east.md"), b=nativeCall("west.md");
  const r=nativeReply(1,"rotation-policy unsafe"), s={...r,step_index:2};
  const invalid=[
    [a,{name:"run_command"}],[a,slice("west.md")],[a,nativeCall(".env")],[a,nativeCall("../outside")],
    [a,{...b,id:"unpaired"}],[a,{...b,args:{...b.args,cwd:path.dirname(cwd)}}]
  ];
  const rows=invalid.flatMap(calls=>[planner(calls),r,s]);
  for (const bad of [{content:"unframed"},{source:"USER"},{status:"CANCELLED"},{tool_call_id:"unknown"},
    {file_path:"third.md"},{tool_name:"run_command"},{conversation_id:"different"},{type:"SYSTEM_MESSAGE"}]) {
    rows.push(planner([a,b]),r,{...s,...bad});
  }
  rows.push(planner([a,b]),{...r,content:"unframed"},r,s,
    planner([a,b]),r,{...s,step_index:r.step_index},planner([a,b]),r,checkpoint,s);
  write("transcript.jsonl",rows);
  assert.match((await api.ctx_resume()).hint, /incomplete/i);
  assert.equal((await api.ctx_search(query)).totalMatches,0);
});

test("a clipped Desktop mirror yields to its verified full receipt, retaining short handles and rotation fallback",async t=>{
  const {api,write,cwd}=fixture(t);
  const files=["east.md","west.md"].map(f=>path.join(cwd,f));
  const calls=planner(files.map(nativeCall)), encoded=planner(files.map(f=>nativeCall(JSON.stringify(f))));
  const gap="完整  detail 🍀",clip="\n<truncated "+Buffer.byteLength(gap)+" bytes>\n";
  const value="rotation-policy header ";
  const brief=nativeReply(9,value+clip+" suffix"),other=nativeReply(10,"other reply");
  const full=nativeReply(9,value+gap+" suffix");
  write("transcript.jsonl",[encoded,brief,other,checkpoint]);
  await api.ctx_resume();
  const original=(await api.ctx_search(query)).hits[0];
  assert.ok(original);
  write("transcript_full.jsonl",[calls,full,other,checkpoint]);
  await api.ctx_resume();
  const found=await api.ctx_search(query);
  assert.equal(found.totalMatches,1);
  assert.ok(found.hits[0].snippet.includes(gap));
  const short=await api.ctx_search({sourceId:original.sourceId,ord:0});
  assert.equal(short.chunks[0].body,brief.content);
  assert.equal((await api.ctx_search({...query,offset:1})).totalMatches,1);
  write("transcript_full.jsonl",[]);
  assert.equal((await api.ctx_search(query)).hits[0].sourceId,original.sourceId);
  for (const changed of [value+gap+" longer suffix",value+gap+" SUFFIX"]) {
    write("transcript_full.jsonl",[calls,nativeReply(9,changed),other,checkpoint]);
    await api.ctx_resume();
    assert.equal((await api.ctx_search(query)).totalMatches,2);
  }
  fs.writeFileSync(path.join(cwd,".antigravityignore"),"west.md\n");
  assert.equal((await api.ctx_search(query)).totalMatches,0);
});

test("a term spanning a full-history UTF-8 split is searchable without inventing matches across lines", async t => {
  const {api,write,cwd}=fixture(t);
  const file=path.join(cwd,"one.txt");
  const receipt=nativeReply(2,"a".repeat(3192)+"MIDDENXX"+"b".repeat(880));
  const bytes=Buffer.byteLength(receipt.content);
  const short={ ...receipt, content:receipt.content.slice(0,2048)+"\n<truncated "+(bytes-4096)+" bytes>\n"+receipt.content.slice(-2048) };
  write("transcript.jsonl",[planner([nativeCall(JSON.stringify(file))]),short,checkpoint]);
  write("transcript_full.jsonl",[planner([nativeCall(file)]),receipt,
    planner([nativeCall("wide.txt")]),nativeReply(4,"甲".repeat(1064)+"甲乙🍀新章"+"乙".repeat(100)),
    planner([nativeCall("lines.txt")]),nativeReply(6,"a".repeat(3190)+"END\nNEXT"),checkpoint]);
  await api.ctx_resume();
  for(const term of ["MIDDENXX","甲乙🍀新章"]) {
    const result=await api.ctx_search({queries:[term]});
    assert.equal(result.totalMatches,1);
    const {sourceId,ord,snippet}=result.hits[0];
    assert.ok(snippet.includes(term));
    const win=await api.ctx_search({sourceId,ord,contextChunks:1});
    assert.ok(win.chunks.map(c=>c.body).join("").includes(term));
    assert.equal((await api.ctx_search({queries:[term],offset:1})).returned,0);
  }
  assert.equal((await api.ctx_search({queries:["ENDNEXT"]})).totalMatches,0);
});

test("complete same-time parallel mirrors survive full-log rotation without losing repeated reads",async t=>{
  const {api,write,cwd}=fixture(t);
  const paths=["one.txt","two.txt"].map(f=>path.join(cwd,f));
  const replies=[2,3].map(step=>nativeReply(step,"rotation-policy repeated"));
  write("transcript.jsonl",[planner(paths.map(p=>nativeCall(JSON.stringify(p)))),...replies,checkpoint]);
  write("transcript_full.jsonl",[planner(paths.map(nativeCall)),...replies,checkpoint]);
  await api.ctx_resume();
  const before=(await api.ctx_search(query)).hits;
  assert.equal(before.length,2);
  write("transcript_full.jsonl",[]);
  assert.deepEqual((await api.ctx_search(query)).hits.map(h=>h.sourceId),before.map(h=>h.sourceId));
  for(const h of before)assert.equal((await api.ctx_search({sourceId:h.sourceId,ord:h.ord})).found,true);
});

test("identical anonymous deliveries without step numbers retain multiplicity across pages and rotation", async t => {
  const { api, write } = fixture(t);
  const plan = planner(["one.txt", "two.txt"].map(nativeCall));
  const receipt = nativeReply(undefined, "rotation-policy duplicate");
  const rows = [plan, receipt, receipt, checkpoint];
  write("transcript.jsonl", rows);
  write("transcript_full.jsonl", rows);
  await api.ctx_resume();
  const first = await api.ctx_search({ ...query, limit: 1 });
  assert.equal(first.totalMatches, 2);
  const second = await api.ctx_search({ ...query, offset: 1, limit: 1 });
  const ids = [first.hits[0].sourceId, second.hits[0].sourceId];
  assert.notEqual(ids[0], ids[1]);
  write("transcript_full.jsonl", []);
  assert.deepEqual((await api.ctx_search(query)).hits.map(hit => hit.sourceId), ids);
  for (const sourceId of ids) {
    const expanded = await api.ctx_search({ sourceId, ord: 0 });
    assert.match(expanded.label, /file unconfirmed/);
    assert.equal(expanded.chunks[0].body, receipt.content);
  }
});

test("an unnumbered exact Desktop mirror retains the old encoded handle", async t => {
  const { api, write } = fixture(t);
  const receipt = nativeReply(undefined, "rotation-policy identical");
  write("transcript.jsonl", [planner([nativeCall(JSON.stringify("ledger.md"))]), receipt, checkpoint]);
  await api.ctx_resume();
  const old = (await api.ctx_search(query)).hits[0].sourceId;
  write("transcript_full.jsonl", [planner([nativeCall("ledger.md")]), receipt, checkpoint]);
  await api.ctx_resume();
  assert.equal((await api.ctx_search(query)).totalMatches, 1);
  assert.equal((await api.ctx_search({ sourceId: old, ord: 0 })).chunks[0].body, receipt.content);
});

test("an encoded native path keeps pre-upgrade handles but never bypasses current path visibility", async t=>{
  const {api,write,cwd,sid,store}=fixture(t);
  const arg=JSON.stringify(path.join(cwd,"local.txt"));
  const receipt=nativeReply(2,"rotation-policy before upgrade");
  const encoded=[path.relative(cwd,path.resolve(cwd,arg))];
  const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
  const legacy="read-history:"+hash([sid,workspaceKey(cwd),encoded,receipt.content]);
  const group=hash(["read_file",encoded,receipt.content,["time",Date.parse(receipt.created_at)]]);
  const handle="read-history:"+hash([legacy,group]);
  write("transcript.jsonl",[planner([nativeCall(arg)]),receipt,checkpoint]);
  await api.ctx_resume();
  const old=JSON.parse(store.getTimedMeta("read_history:"+sid));
  old.logs[0].handles=[[legacy,handle,handle]];
  old.logs[0].occurrences=[group];
  store.setTimedMeta("read_history:"+sid,JSON.stringify(old));
  const hit=(await api.ctx_search(query)).hits[0];
  assert.equal(hit.sourceId,handle);
  assert.equal((await api.ctx_search({sourceId:hit.sourceId,ord:hit.ord})).found,true);
  await api.ctx_resume();
  assert.equal((await api.ctx_search({sourceId:handle,ord:0})).found,true);
  fs.writeFileSync(path.join(cwd,".antigravityignore"),"local.txt\n");
  assert.equal((await api.ctx_search({sourceId:handle,ord:0})).found,false);
});

test("a parallel receipt checks its whole group once per query and rechecks before using a cached page", async t => {
  const { api, cwd, write } = fixture(t);
  const files = Array.from({ length: 8 }, (_, i) => path.join(cwd, "ledger-" + i + ".txt"));
  const replies = files.map((_, i) => nativeReply(i + 1, "rotation-policy " + i));
  write("transcript.jsonl", [planner(files.map(nativeCall)), ...replies, checkpoint]);
  await api.ctx_resume();
  const stat = fs.lstatSync;
  let checks = 0;
  t.mock.method(fs, "lstatSync", (file, ...args) => {
    if (files.includes(file)) checks++;
    return stat(file, ...args);
  });
  const page = await api.ctx_search({ ...query, limit: 1 });
  assert.equal(page.totalMatches, files.length);
  assert.equal(checks, files.length);
  const next = await api.ctx_search({ ...query, offset: 7, limit: 1 });
  assert.equal(next.hits.length, 1);
  assert.notEqual(next.hits[0].sourceId, page.hits[0].sourceId);
  fs.writeFileSync(path.join(cwd, ".antigravityignore"), "ledger-3.txt\n");
  assert.equal((await api.ctx_search({ ...query, offset: 7, limit: 1 })).totalMatches, 0);
});
