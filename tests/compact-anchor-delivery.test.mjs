import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { analyzeTranscriptCache } from "../context/lib/cache-analyzer.js";

const sid = "verified-delivery";
const rule = "禁止修改 billing/rates.ts";
const prefix = [
  { type: "USER_INPUT", content: rule + "。" },
  { type: "PLANNER_RESPONSE", content: "Baseline.", model: "gemini-4-neon",
    usage: { input_tokens: 161000, cache_read_input_tokens: 113000, output_tokens: 800 } },
  { type: "USER_INPUT", content: "/compact" },
  { type: "CHECKPOINT", content: "# Resuming from a compaction\nContinue." }
].map((s, i) => ({ ...s, step_index: i + 1, created_at: new Date(1700000000000 + i * 1000).toISOString() }));
const payload = { sessionId: sid, stats: {}, sessionCheckpoint: null, recentEvents: [], recentSources: [], userConstraints: [rule] };
const call = { name: "ctx_resume", arguments: "{}", id: "rr-1" };
const reply = { type: "GENERIC", tool_call_id: "rr-1", content: JSON.stringify(payload) };

test("only a successful paired full-state reply from the active Context session proves recovery delivery", () => {
  const wrapped = { ...call, name: "call_mcp_tool", args: { ServerName: "agy-dart_context", ToolName: "ctx_resume", Arguments: {} } };
  for (const [label, calls, replies, delivered] of [
    ["default", [call], [reply], true],
    ["namespaced", [{ ...call, name: "mcp__agy_dart_context__ctx_resume" }], [reply], true],
    ["wrapped blocks", [wrapped], [{ ...reply, content: { isError: false, content: [{ type: "text", text: reply.content }] } }], true],
    ["pending", [call], [], false],
    ["failed", [call], [{ ...reply, isError: true }], false],
    ["error text", [call], [{ ...reply, content: "Tool error (ctx_resume): Event sequence #999999 not found" }], false],
    ["event detail", [{ ...call, arguments: '{"seq":1}' }], [{ ...reply, content: '{"event":{"seq":1}}' }], false],
    ["foreign parameter", [{ ...call, arguments: '{"sessionId":"other"}' }], [reply], false],
    ["foreign summary", [call], [{ ...reply, content: JSON.stringify({ ...payload, sessionId: "other" }) }], false],
    ["foreign row", [call], [{ ...reply, conversationId: "other" }], false],
    ["other tool", [call, { ...call, name: "ctx_stats", id: "stats" }], [{ ...reply, tool_call_id: "stats" }], false],
    ["wrong name", [call], [{ ...reply, tool_name: "ctx_stats" }], false],
    ["ambiguous result", [call], [reply, reply], false],
    ["ambiguous calls", [call, { ...call, name: "ctx_stats" }], [reply], false],
    ["unrelated service", [{ ...wrapped, args: { ...wrapped.args, ServerName: "someone_else" } }], [reply], false],
    ["incomplete without a lookup", [call], [{ ...reply, content: JSON.stringify({ ...payload,
      userConstraintsIncomplete: true, userConstraintLookup: "Review original conversation." }) }], false],
    ["bounded preview with lookup", [call], [{ ...reply, content: JSON.stringify({ ...payload,
      userConstraintsOmitted: true, userConstraintLookup: { sourceId: "user-instructions:abc", ord: 0 } }) }], true],
    ["unrelated summary", [call], [{ ...reply, content: JSON.stringify({ sessionId: sid, status: "ok" }) }], false]
  ]) {
    const diag = analyzeTranscriptCache([...prefix, { type: "PLANNER_RESPONSE", tool_calls: calls }, ...replies], { conversationId: sid });
    assert.equal(diag.ctxResumeDeliveredAfterCompact, delivered, label);
  }
});

test("interruption inside the anchor write transaction rolls back; concurrent cold retries deliver once", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-anchor-delivery-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 60 }));
  const logs = path.join(root, "home", ".gemini", "antigravity", "brain", sid, ".system_generated", "logs");
  fs.mkdirSync(logs, { recursive: true });
  const tx = path.join(logs, "transcript.jsonl"), ready = path.join(root, "pending");
  fs.writeFileSync(tx, prefix.map(s => JSON.stringify(s)).join("\n") + "\n");
  const env = { ...process.env, HOME: path.join(root, "home"), USERPROFILE: path.join(root, "home"),
    ANTIGRAVITY_GEMINI_DIR: path.join(root, "home", ".gemini"), AGY_DART_HOME: root,
    AGY_DART_DB_PATH: path.join(root, "state.db"), AGY_DART_CONFIG_PATH: path.join(root, "config.json"),
    AGY_DART_COMPILE_CACHE_DIR: path.join(root, "cache"), AGY_DART_TEST_DISABLE_DEFAULT_BRAIN_ROOTS: "1",
    ANTIGRAVITY_WORKSPACE_ROOT: root, ANTIGRAVITY_CONVERSATION_ID: sid, AGY_DART_CACHE_WATCH_INLINE_ALERTS: "0" };
  const hook = fileURLToPath(new URL("../hooks/pre-invocation.mjs", import.meta.url));
  const preload = path.join(root, "pause-before-anchor-write.mjs");
  fs.writeFileSync(preload, [
    'import fs from "node:fs";', 'const write = fs.writeSync;',
    'fs.writeSync = function(fd, buf, ...args) {',
    '  if (fd === 1 && Buffer.isBuffer(buf) && buf.includes("[agy-dart post-compact anchor]")) {',
    '    fs.writeFileSync(' + JSON.stringify(ready) + ', String(process.pid));',
    '    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);',
    '  }', '  return write.call(fs, fd, buf, ...args);', '};'
  ].join("\n"));
  function start(extra = []) {
    let child;
    const done = new Promise(resolve => {
      child = execFile(process.execPath, [...extra, hook], { env, cwd: root, windowsHide: true, timeout: 40000 },
        (err, stdout, stderr) => resolve({ err, stdout, stderr }));
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify({ conversationId: sid, transcriptPath: tx, cwd: root, invocationNum: 0, lastUserInput: "继续核对。" }));
    });
    return { child, done };
  }
  const paused = start(["--import", pathToFileURL(preload).href]);
  try {
    const until = Date.now() + 15000;
    while (!fs.existsSync(ready) && paused.child.exitCode === null && Date.now() < until) await delay(20);
    assert.equal(fs.readFileSync(ready, "utf8"), String(paused.child.pid));
  } finally {
    paused.child.kill("SIGKILL");
    await paused.done;
  }
  assert.equal((await paused.done).stdout, "");
  const answer = await Promise.all(Array.from({ length: 6 }, () => start().done));
  const steps = answer.flatMap(({ err, stderr, stdout }) => {
    assert.ifError(err);
    assert.equal(stderr, "");
    return JSON.parse(stdout).injectSteps || [];
  });
  assert.equal(steps.length, 1);
  assert.ok(steps[0].systemMessage.systemMessage.includes(rule));
  const serial = await start().done;
  assert.ifError(serial.err);
  assert.deepEqual(JSON.parse(serial.stdout), {});
});
