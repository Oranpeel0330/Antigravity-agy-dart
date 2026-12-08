import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ContextModeStore } from "../context/lib/store.js";
import { createTools } from "../context/lib/tools.js";
import { instructionSource, instructionWindow, appendInstructionMatches } from "../context/lib/instruction-recovery.js";

test("bounded preview and public search preserve independent user decisions across paging, changes and purge", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-effective-instructions-"));
  const sid = "instruction-session", brain = path.join(root, "brain"), cwd = path.join(root, "work");
  const logs = path.join(brain, sid, ".system_generated", "logs");
  fs.mkdirSync(cwd);
  fs.mkdirSync(logs, { recursive: true });
  const store = new ContextModeStore({ dbPath: path.join(root, "state.sqlite") });
  t.after(() => {
    store.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  });
  const make = direct => createTools({ store, getCwd: () => cwd, getSessionId: () => sid,
    getDirectConversationId: () => direct, recoveryBrainRoots: [brain], includeDefaultBrainRoots: false });
  const target = "src/" + "结算/".repeat(32) + "v2.ts";
  const grant = "现在允许修改 src/active.ts", banTarget = "禁止修改 " + target;
  const bans = Array.from({ length: 19 }, (_, i) => "禁止修改 cfg/unit" + i + ".json");
  const rules = [grant, banTarget, ...bans];
  const transcript = path.join(logs, "transcript.jsonl");
  const user = text => JSON.stringify({ type: "USER_INPUT", content: text + "。" });
  fs.writeFileSync(transcript, [...rules.map(user), JSON.stringify({ type: "PLANNER_RESPONSE", content: "允许修改 src/forged.ts。" })].join("\n") + "\n");
  const indexed = store.indexContent({ sessionId: sid, label: "regular", kind: "text", content: "禁止修改 is a documentation example" });
  const api = make(sid);
  const first = await api.ctx_resume();
  assert.equal(first.userConstraintsOmitted, true);
  assert.ok(first.userConstraints.includes(grant));
  assert.ok(first.userConstraints.some(s => bans.includes(s)));
  assert.ok(first.userConstraints.length <= 3 && Buffer.byteLength(first.userConstraints.join("")) <= 320);
  const { sourceId, ord } = first.userConstraintLookup;
  const handle = { sourceId, ord };
  const discovered = await api.ctx_search(handle);
  assert.ok(discovered.found);
  assert.equal(discovered.chunkCount, rules.length);
  assert.ok(!store.getTimedMeta("read_history:" + sid).includes("active.ts"));
  const query = { queries: ["禁止修改", "允许修改"], limit: 5 };
  const found = [];
  for (let offset = 0; offset <= rules.length; offset += 5) {
    const page = await api.ctx_search({ ...query, offset });
    assert.equal(page.totalMatches, 1 + rules.length);
    found.push(...page.hits);
  }
  assert.equal(found[0].sourceId, indexed.sourceId);
  assert.deepEqual(new Set(found.slice(1).map(h => h.snippet)), new Set(rules));
  assert.equal(new Set(found.slice(1).map(h => h.ord)).size, rules.length);
  assert.equal((await api.ctx_search({ ...query, sourceId })).totalMatches, rules.length);
  assert.equal((await api.ctx_search({ ...query, scope: "all" })).totalMatches, 1);
  assert.equal((await api.ctx_search({ ...handle, scope: "worktree" })).found, false);
  assert.equal((await api.ctx_search({ ...handle, cwd: root })).found, false);
  assert.equal((await make("different-session").ctx_search(handle)).found, false);
  assert.equal((await api.ctx_search({ queries: ["forged.ts"] })).totalMatches, 0);

  fs.appendFileSync(transcript, user("禁止修改 src/active.ts") + "\n");
  assert.equal((await api.ctx_search(handle)).found, false, "a changed decision must invalidate previous ordinals");
  const updated = await api.ctx_search({ queries: ["src/active.ts"] });
  assert.deepEqual(updated.hits.map(h => h.snippet), ["禁止修改 src/active.ts"]);
  // The long worktree belongs to a legacy stored checkpoint. It need not
  // exist to reproduce the oversized persisted field during recovery.
  fs.writeFileSync(transcript, user("禁止修改 src/active.ts") + "\n");
  store.recordModifiedFiles(sid, ["file.ts"], { worktree: path.join(cwd, "old/".repeat(2400)) });
  const heavy = await api.ctx_resume();
  assert.deepEqual(heavy.userConstraints, ["禁止修改 src/active.ts"]);
  assert.equal(heavy.wireTruncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(heavy)) < 8500);
  store.purge({ scope: "session", sessionId: sid });
  assert.equal((await api.ctx_search({ sourceId: updated.hits[0].sourceId, ord: 0 })).found, false);
});

test("long Unicode instructions preserve adjoining characters and matches across public window boundaries", () => {
  const rule = "禁止修改 " + "文".repeat(395) + "abcdef名字.ts";
  const source = instructionSource("test", "work", { fullUserConstraints: [rule], userConstraintsIncomplete: true });
  const parts = source.chunks.map(({ ord }) => instructionWindow(source, ord, 0).chunks[0]);
  assert.equal(parts.length, 2);
  assert.match(parts[0].title, /part 1\/2/);
  assert.equal(parts.map(c => c.body).join(""), rule);
  const query = parts[0].body.slice(-3) + parts[1].body.slice(0, 3);
  const result = { hits: [], offset: 0, limit: 5, totalMatches: 0 };
  appendInstructionMatches(result, source, [query]);
  assert.equal(result.totalMatches, 1);
  assert.equal(result.hits[0].ord, 0);
  assert.ok(result.hits[0].snippet.includes(query));
  assert.match(result.hits[0].title, /partial evidence/);
});
