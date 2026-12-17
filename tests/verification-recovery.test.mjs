import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import { ContextModeStore } from "../context/lib/store.js";
import { analyzeTranscriptCache } from "../context/lib/cache-analyzer.js";
import { createTools } from "../context/lib/tools.js";
import { redactSecrets } from "../context/lib/security.js";
import * as filterRules from "../hooks/filter-rules.mjs";
import { extractVerificationSignal, verificationCheckpoint } from "../hooks/post-tool-use.mjs";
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

function fastFixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-fast-ledger-"));
  const dbPath = path.join(cwd, "db.sqlite");
  const sid = "fast-verification-isolation";
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("../fast/mcp-server.mjs", import.meta.url));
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
  return { cwd, call };
}

test("Fast MCP alone preserves scoped verification keys and redacts its checkpoint across restarts", t => {
  const { cwd, call } = fastFixture(t);
  const file = "tests/payments.test.js";
  const packages = ["package-private-a", "package-private-b"];
  const commands = packages.map(dir => ({ name: "same", command, cwd: dir }));
  for (const [index, dir] of packages.entries()) {
    fs.mkdirSync(path.join(cwd, dir, "tests"), { recursive: true });
    fs.writeFileSync(path.join(cwd, dir, file), index ? "process.exit(0)" : "process.exit(1)");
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

test("real Fast MCP compact and full receipts preserve separate errors through process restarts", t => {
  const { cwd, call } = fastFixture(t);
  const commands = ["a", "b"].map(name => ({ name, command: "node " + name + ".mjs" }));
  for (const outputMode of ["compact", "full"]) {
    for (const [i, { name }] of commands.entries()) {
      fs.writeFileSync(path.join(cwd, name + ".mjs"),
        `console.error("Error: ${outputMode}_${name}"); process.exitCode = ${i + 2};`);
    }
    const failed = call("run_checks", { commands, outputMode });
    assert.deepEqual(failed.unresolvedFailures.map(f => [f.exitCode, f.failureExcerpt]),
      [[2, "Error: " + outputMode + "_a"], [3, "Error: " + outputMode + "_b"]]);
    fs.writeFileSync(path.join(cwd, "a.mjs"), "");
    const remaining = call("run_checks", { commands: commands.slice(0, 1), outputMode });
    assert.equal(remaining.unresolvedCount, 1);
    assert.equal(remaining.unresolvedFailures[0].failureExcerpt, "Error: " + outputMode + "_b");
    assert.equal(remaining.unresolvedFailures[0].exitCode, 3);
  }
});

function failureReplay(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-failure-replay-"));
  const sid = "failure-replay";
  const dbPath = path.join(cwd, "state.sqlite");
  let store = new ContextModeStore({ dbPath });
  t.after(() => {
    store.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  });
  function record(commands, results) {
    const passed = results.filter(([badge]) => badge === "PASS").length;
    const content = [
      `Checks: ${passed}/${commands.length} passed, ${commands.length - passed} failed (wall: 67ms)`,
      ...results.map(([badge, body], i) =>
        `## [${badge}] ${commands[i].name} (31ms)\n$ ${commands[i].command}\n${body}`)
    ].join("\n\n");
    const signal = extractVerificationSignal("run_checks", { commands, cwd }, content, cwd);
    assert.ok(signal);
    const receipt = verificationCheckpoint(signal, cwd, redactSecrets, filterRules);
    return store.recordVerificationResult(sid, receipt);
  }
  async function resume() {
    store.close();
    store = new ContextModeStore({ dbPath });
    const api = createTools({ store, getCwd: () => cwd, getSessionId: () => sid,
      getDirectConversationId: () => sid, recoveryBrainRoots: [], includeDefaultBrainRoots: false });
    return (await api.ctx_resume()).sessionCheckpoint;
  }
  return { record, resume };
}

const failA = ["FAIL (exit 1)", "Error: FAIL_A"];
const failB = ["FAIL (exit 2)", "Error: FAIL_B"];
const ok = ["PASS", "ok"];

test("same command in two directories retains only the surviving error after retry and restart", async t => {
  const { record, resume } = failureReplay(t);
  const checks = [a, { ...b, name: a.name }];
  const first = record(checks, [failA, failB]);
  assert.deepEqual(first.lastTest.unresolvedFailures.map(f => [f.exitCode, f.failureExcerpt]),
    [[1, failA[1]], [2, failB[1]]]);
  record([a], [ok]);
  const checkpoint = await resume();
  assert.equal(checkpoint.lastTest.ok, true);
  assert.equal(checkpoint.lastTest.unresolvedCount, 1);
  const [remaining] = checkpoint.lastTest.unresolvedFailures;
  assert.equal(remaining.exitCode, 2);
  assert.equal(remaining.failureExcerpt, failB[1]);
  assert.doesNotMatch(JSON.stringify(checkpoint), /FAIL_A/);
  assert.match(buildPostCompactAnchorText({ sessionId: "failure-replay", checkpoint }), /FAIL_B/);
});

test("mixed test and build failures keep independent reasons across slots", async t => {
  const { record, resume } = failureReplay(t);
  const lint = { name: "lint", command: "npm run lint" };
  const unit = { name: "test", command: "npm test" };
  const first = record([unit, lint], [failA, failB]);
  assert.doesNotMatch(JSON.stringify(first.lastTest), /FAIL_B/);
  assert.doesNotMatch(JSON.stringify(first.lastBuild), /FAIL_A/);
  assert.equal(first.lastBuild.exitCode, 2);
  assert.equal(first.lastBuild.failureExcerpt, failB[1]);
  record([unit], [ok]);
  const checkpoint = await resume();
  assert.equal(checkpoint.lastBuild.unresolvedCount, 1);
  assert.doesNotMatch(JSON.stringify(checkpoint), /FAIL_A/);
  assert.match(buildPostCompactAnchorText({ sessionId: "failure-replay", checkpoint }), /FAIL_B/);
});

test("missing output, unreported exit codes and omitted checks cannot borrow another error", async t => {
  const { record, resume } = failureReplay(t);
  const checks = Array.from({ length: 5 }, (_, i) => ({ name: "unit" + i, command: "node --test t" + i + ".js" }));
  record(checks, [
    ["PASS", "ok"], ["ERROR", "spawn error: unavailable"], ["FAIL (exit 4)", ""],
    ["FAIL (exit 7)", "Error: visible_B\nAPI_KEY=shouldNotEscape123456789"]
  ]);
  const { lastTest } = await resume();
  assert.equal(lastTest.unresolvedCount, 4);
  assert.doesNotMatch(JSON.stringify(lastTest), /shouldNotEscape/);
  const byName = name => lastTest.unresolvedFailures.find(f => f.name === name);
  assert.equal(byName("unit1").exitCode, null);
  assert.doesNotMatch(JSON.stringify(byName("unit1")), /visible_B/);
  assert.equal(byName("unit2").exitCode, 4);
  assert.equal(byName("unit2").failureExcerpt, "");
  assert.equal(byName("unit3").exitCode, 7);
  assert.match(byName("unit3").failureExcerpt, /visible_B/);
  assert.ok(lastTest.unresolvedFailures.some(f => f.missingDetails && !f.failureExcerpt));
});

test("a timed out check does not shift failure details, and later retries keep the correct build at the top", async t => {
  const { record, resume } = failureReplay(t);
  const build = { name: "build", command: "npm run build" };
  const lint = { name: "lint", command: "npm run lint" };
  const unit = { name: "test", command: "npm test" };
  record([unit, build, lint], [["TIMEOUT", "timed out"], failA, failB]);
  record([unit, build], [ok, ok]);
  const { lastBuild } = await resume();
  assert.equal(lastBuild.unresolvedCount, 1);
  assert.equal(lastBuild.command, lint.command);
  assert.equal(lastBuild.exitCode, 2);
  assert.equal(lastBuild.failureExcerpt, failB[1]);
  assert.doesNotMatch(JSON.stringify(lastBuild), /FAIL_A/);
});

test("live transcript distinguishes a spawn failure without a code from an explicit exit", () => {
  const args = { commands: [a, other] };
  const content = [
    "Checks: 0/2 passed, 2 failed",
    "## [ERROR 2ms] suite-a\n$ " + a.command + "\nspawn error: unavailable",
    "## [FAIL (exit 7) 5ms] other\n$ " + other.command + "\nError: FAIL_B"
  ].join("\n\n");
  const rows = [
    { type: "PLANNER_RESPONSE", step_index: 1, tool_calls: [{ id: "batch", name: "run_checks", args }] },
    { type: "TOOL_RESULT", step_index: 2, tool_call_id: "batch", content }
  ];
  const { unresolvedFailures } = analyzeTranscriptCache(rows, { workspaceCwd: os.tmpdir() }).checkStatus;
  assert.equal(unresolvedFailures.find(f => f.command === a.command).exitCode, null);
  assert.equal(unresolvedFailures.find(f => f.command === other.command).exitCode, 7);
});

test("an old batch excerpt is not promoted to the cause of an individual failure", () => {
  const old = { command: "node b.mjs", checkKey: "test:node:b", summary: "Checks: 0/2 passed, 2 failed",
    failureExcerpt: "Error: FAIL_A\nError: FAIL_B", exitCode: 1 };
  for (const lastTest of [
    { ok: true, unresolvedFailures: [old] },
    { ...old, ok: false, unresolvedFailures: [null, old] },
    { ...old, ok: false, unresolvedFailures: {} }
  ]) {
    const anchor = buildPostCompactAnchorText({ sessionId: "legacy", checkpoint: { lastTest } });
    assert.match(anchor, /node b\.mjs/);
    assert.doesNotMatch(anchor, /FAIL_A/);
  }
});

test("cross-slot retries never move a resolved command's summary or source onto an earlier failure", t => {
  const store = new ContextModeStore({ dbPath: ":memory:" });
  t.after(() => store.close());
  const sid = "previous-build";
  const build = { name: "build", command: "npm run build" };
  const lint = { name: "lint", command: "npm run lint" };
  for (const [check, marker] of [[lint, "FAIL_B"], [build, "FAIL_A"]]) {
    store.recordVerificationResult(sid, { ...check, kind: "build", passed: false, exitCode: 2,
      sourceId: marker, summary: "Error: " + marker, failureExcerpt: "Error: " + marker });
  }
  const { lastBuild } = store.recordVerificationResult(sid, {
    kind: "test", ruleId: "run_checks", summary: "Checks: 1/1 passed",
    passed: true, command: build.command, passedCommands: [build], batchCommands: [build]
  });
  assert.equal(lastBuild.command, lint.command);
  assert.equal(lastBuild.summary, "Error: FAIL_B");
  assert.equal(lastBuild.sourceId, "FAIL_B");
  assert.doesNotMatch(JSON.stringify(lastBuild), /FAIL_A/);
});
