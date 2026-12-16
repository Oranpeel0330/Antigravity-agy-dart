import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import { ContextModeStore } from "../context/lib/store.js";
import { analyzeTranscriptCache } from "../context/lib/cache-analyzer.js";
import { extractVerificationSignal } from "../hooks/post-tool-use.mjs";
import { buildPostCompactAnchorText } from "../hooks/pre-invocation.mjs";

const command = "node --test tests/payments.test.js";
const multi = command + "\nnode --test tests/payment-2.test.js";
const a = { name: "suite-a", command, cwd: "A" };
const b = { name: "suite-b", command, cwd: "B" };
const suite = { name: "suite", command: multi };
const other = { name: "other", command: "node --test tests/other.test.js" };

function run(commands, failed = null, header = null) {
  const total = commands.length;
  const summary = header ?? (failed ? `Checks: ${total - 1}/${total} passed, 1 failed` : `Checks: ${total}/${total} passed`);
  const blocks = commands.map(c => `## [${c === failed ? "FAIL (exit 1)" : "PASS"}] ${c.name}\n$ ${c.command}\n${c === failed ? "AssertionError" : "ok"}`);
  return ["run_checks", { commands }, [summary, ...blocks].join("\n\n")];
}

function verify(cwd, fail = false) {
  return ["apply_edits", { verify: { command, cwd } },
    `Verify [${fail ? "FAIL (exit 1)" : "PASS"} in 42ms] \`${command}\`:\n${fail ? "AssertionError" : "ok"}`];
}

// Replay the same evidence through the hook ledger and the transcript reader.
function replay(t, calls, remaining) {
  const store = new ContextModeStore({ dbPath: ":memory:" });
  t.after(() => store.close());
  const sid = "verification-recovery";
  const cwd = path.join(os.tmpdir(), sid);
  const rows = [];
  for (const [name, args, content] of calls) {
    const n = rows.length + 1;
    const id = "call-" + n;
    const signal = extractVerificationSignal(name, args, content, cwd);
    assert.ok(signal);
    store.recordVerificationResult(sid, { ...signal, worktree: cwd });
    rows.push(
      { type: "PLANNER_RESPONSE", step_index: n, tool_calls: [{ id, name, args }] },
      { type: "TOOL_RESULT", step_index: n + 1, tool_call_id: id, content }
    );
  }
  const checkpoint = store.getSessionCheckpoint(sid);
  const ledger = checkpoint.lastTest.unresolvedFailures || [];
  const live = analyzeTranscriptCache(rows, { workspaceCwd: cwd }).checkStatus.unresolvedFailures;
  const anchor = buildPostCompactAnchorText({ sessionId: sid, checkpoint });
  assert.deepEqual([ledger.length, live.length, /Failing checks/.test(anchor)], [remaining, remaining, !!remaining]);
  assert.deepEqual(live.map(x => x.checkKey), ledger.map(x => x.checkKey));
  return ledger;
}

test("inline verify matches a check in the same directory in either order", t => {
  replay(t, [run([a], a), verify("A")], 0);
  replay(t, [verify("A", true), run([a])], 0);
});

test("a compact multiline PASS in a mixed receipt only resolves that command", t => {
  const checks = ["run_checks", { commands: [suite, other] }, [
    "Checks: 1/2 passed, 1 failed",
    "- [PASS 17ms] suite (`" + multi + "`): ok",
    "## [FAIL (exit 1)] other\n$ " + other.command + "\nAssertionError"
  ].join("\n\n").replaceAll("\n", "\r\n")];
  const [open] = replay(t, [run([suite], suite), checks], 1);
  assert.equal(open.command, other.command);
});

test("a cut-off multiline echo cannot be assigned to another named check", t => {
  const failed = { ...a, command: multi };
  const partial = run([failed, b], failed);
  partial[2] = partial[2].replace("\nnode --test tests/payment-2.test.js", "");
  const [open] = replay(t, [partial, run([b])], 1);
  assert.equal(open.missingDetails, true);
});

test("inline verification resolves its cwd relative to apply_edits, including wrapped calls", t => {
  const [name, args, content] = verify("A");
  const indirect = ["call_mcp_tool", { ToolName: name, Arguments: JSON.stringify({ ...args, cwd: "packages" }) }, content];
  const target = { ...a, cwd: path.join("packages", "A") };
  replay(t, [run([a], a), indirect], 1);
  replay(t, [run([target], target), indirect], 0);
});

test("an inline verify in another package cannot resolve the root failure", t => {
  const root = { name: "root", command };
  replay(t, [run([root], root), verify("B")], 1);
});

test("a successful retry of the full multiline check resolves its failure", t => {
  replay(t, [run([suite, other], suite), run([suite])], 0);
});

test("a first-line lookalike in another directory cannot replace a multiline check", t => {
  const failed = { ...a, command: multi };
  const [open] = replay(t, [run([failed, b], failed), run([b])], 1);
  assert.equal(open.command, multi);
});

test("Fast MCP alone preserves scoped verification keys and redacts its checkpoint across restarts", t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-fast-ledger-"));
  const dbPath = path.join(cwd, "db.sqlite");
  const sid = "fast-verification-isolation";
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("../fast/mcp-server.mjs", import.meta.url));
  const file = "tests/payments.test.js";
  const packages = ["package-private-a", "package-private-b"];
  const commands = packages.map(dir => ({ name: "same", command, cwd: dir }));
  for (const [index, dir] of packages.entries()) {
    fs.mkdirSync(path.join(cwd, dir, "tests"), { recursive: true });
    fs.writeFileSync(path.join(cwd, dir, file), index ? "process.exit(0)" : "process.exit(1)");
  }
  function call(name, args) {
    const input = [
      { method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
      { method: "tools/call", params: { name, arguments: { cwd, ...args }, _meta: { conversationId: sid } } }
    ].map((msg, i) => JSON.stringify({ jsonrpc: "2.0", id: i + 1, ...msg }) + "\n").join("");
    const child = spawnSync(process.execPath, [entry], {
      input, cwd, windowsHide: true, timeout: 15000, encoding: "utf8",
      env: { ...process.env, HOME: cwd, USERPROFILE: cwd, AGY_DART_DB_PATH: dbPath,
        AGY_DART_DISABLE_COMPILE_CACHE: "1", AGY_DART_CONFIG_PATH: path.join(cwd, "config.json"),
        ANTIGRAVITY_CONVERSATION_ID: sid, ANTIGRAVITY_WORKSPACE_ROOT: cwd }
    });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stderr, "");
    const result = child.stdout.trim().split(/\r?\n/).map(row => JSON.parse(row)).find(row => row.id === 2)?.result;
    assert.equal(result?.isError, false, child.stdout);
    const store = new ContextModeStore({ dbPath });
    try {
      const slot = store.getSessionCheckpoint(sid).lastTest;
      assert.doesNotMatch(JSON.stringify(slot), /package-private/);
      return slot;
    } finally {
      store.close();
    }
  }
  const first = call("run_checks", { commands });
  assert.equal(first.unresolvedCount, 1);
  assert.equal(first.unresolvedFailures[0].command, command);
  const partial = call("run_checks", { commands: [commands[1]] });
  assert.equal(partial.ok, true);
  assert.equal(partial.unresolvedCount, 1);
  const fixed = call("apply_edits", {
    edits: [{ path: packages[0] + "/" + file, hunks: [{ target: "process.exit(1)", replacement: "process.exit(0)" }] }],
    verify: { cwd: packages[0], command }
  });
  assert.equal(fixed.ok, true);
  assert.equal(fixed.unresolvedCount ?? 0, 0);
});

test("a green summary cannot hide a failed block", t => {
  const conflict = run([suite, other], other, "Checks: 2/2 passed");
  const [open] = replay(t, [run([other], other), conflict], 1);
  assert.equal(open.command, other.command);
});
