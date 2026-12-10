import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inspectTrailingStepsForIdleWakeup, isHostIdleWakeupNoticeText, matchesIdleWakeupAtEntry, recheckTranscriptAfterFlushGap } from "../context/lib/idle-wakeup-guard.js";
import { analyzeTranscriptCache, analyzeMultipleSessionsCache } from "../context/lib/cache-analyzer.js";
import { createTools } from "../context/lib/tools.js";
import { ContextModeStore } from "../context/lib/store.js";
import { getConfigSnapshot } from "../context/lib/config.js";

const body = "[Notice] The conversation has been idle for 30m with background tasks or subagents still running. You can check their status or stop anything that is stuck or no longer needed.";
const header = "[Message] timestamp=2026-12-03T20:48:16Z sender=system priority=MESSAGE_PRIORITY_HIGH content=";
const wire = "The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n" + header + body + "\n</SYSTEM_MESSAGE>";
const user = { type: "USER_INPUT", step_index: 0, content: "render" };
const planner = { type: "PLANNER_RESPONSE", step_index: 1, model: "gemini-2.5-pro", input_tokens: 8000, cache_read_tokens: 0 };
const idle = { type: "SYSTEM_MESSAGE", source: "SYSTEM", step_index: 2, content: wire };
const tail = [user, planner, idle];
const done = { type: "SYSTEM_MESSAGE", source: "SYSTEM", step_index: 3, content: header.replace("sender=system", "sender=conv/task-1") + "exited with code 0" };
const inspect = steps => inspectTrailingStepsForIdleWakeup(steps).matched;

test("recognizes the full host envelope and rejects mixed senders, payloads and gaps", () => {
  assert.equal(inspect(tail), true);
  assert.equal(isHostIdleWakeupNoticeText(body), true);
  for (const text of [wire.replace("sender=system", "sender=system-worker"), wire.replace("sender=system", "sender=worker"),
      wire.replace(body, "[Notice] All your subagents and background tasks have been stopped due to server restart."),
      wire.replace(body, body + "\n" + done.content), "Quoted: " + wire]) {
    assert.equal(isHostIdleWakeupNoticeText(text), false);
  }
  for (const steps of [[...tail, done], [...tail, user], [...tail, { type: "TOOL_RESULT" }],
    [user, planner, { ...idle, step_index: 4 }], [user, planner, { ...idle, source: "USER" }],
    [user, planner, { ...idle, type: "USER_INPUT" }], [idle]]) assert.equal(inspect(steps), false);
});

test("rechecks pending flushes for up to 120 ms and releases unknown or mixed traffic", () => {
  const waits = [];
  let reads = 0;
  const read = () => ++reads === 2 ? tail : tail.slice(0, 2);
  assert.equal(recheckTranscriptAfterFlushGap(tail.slice(0, 2), 3, read, ms => waits.push(ms)).matched, true);
  assert.deepEqual(waits, [40, 80]);
  for (const readAgain of [() => tail, () => [], () => [...tail, done]]) {
    assert.equal(recheckTranscriptAfterFlushGap(tail, 4, readAgain, () => {}).matched, false);
  }
  assert.equal(recheckTranscriptAfterFlushGap([...tail, user], 10, assert.fail, assert.fail).matched, false);
});

function fixture(t, hostConversationId = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-idle-"));
  const dbPath = path.join(dir, "context.db");
  const conversationId = hostConversationId ?? "idle-test";
  const generated = path.join(dir, conversationId, ".system_generated");
  const logs = hostConversationId ? path.join(generated, "logs") : dir;
  fs.mkdirSync(logs, { recursive: true });
  const transcriptPath = path.join(logs, "transcript_full.jsonl");
  const write = steps => fs.writeFileSync(transcriptPath, steps.map(s => JSON.stringify(s)).join("\n") + "\n");
  write(tail);
  const store = new ContextModeStore({ dbPath });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
  });
  const hook = (script, payload, extraEnv = {}) => {
    const scriptPath = fileURLToPath(new URL("../hooks/" + script + ".mjs", import.meta.url));
    const run = spawnSync(process.execPath, [scriptPath], { encoding: "utf8", windowsHide: true, input: JSON.stringify({
      cwd: dir, conversationId, transcriptPath, ...payload
    }), env: { ...process.env, USERPROFILE: dir, HOME: dir, AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: path.join(dir, "config.json"),
      AGY_DART_DISABLE_COMPILE_CACHE: "1", AGY_DART_IDLE_WAKEUP_GUARD: "block", ...extraEnv } });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout);
  };
  return { dir, store, hook, write, transcriptPath, generated };
}

function mailboxFixture(t) {
  const conversationId = "afeedc54-6ebf-4d1d-a1b1-5ce0c697c47e";
  const fixtureData = fixture(t, conversationId);
  const messages = path.join(fixtureData.generated, "messages");
  const pending = path.join(messages, "undelivered");
  fs.mkdirSync(pending, { recursive: true });
  const id = "57885309-a824-4573-9fbe-3cff937281de";
  const mail = { id, recipient: conversationId, sender: "system", timestamp: "2026-12-05T06:39:40.754926900Z", content: body };
  const enqueue = (message = mail) => {
    fs.writeFileSync(path.join(messages, message.id + ".json"), JSON.stringify(message));
    fs.writeFileSync(path.join(pending, message.id), "");
  };
  const history = [user, { ...planner, created_at: "2026-12-05T06:09:37Z" }];
  fixtureData.write(history);
  return { ...fixtureData, conversationId, id, messages, pending, enqueue, mail, history };
}

test("pending idle delivery on the previous step count blocks once and its Stop preserves both clocks", t => {
  const { store, hook, write, transcriptPath, conversationId, enqueue, pending, id, history } = mailboxFixture(t);
  const leaseKey = "watchdog_lease:" + conversationId;
  const lease = JSON.stringify({ conversationId, phase: "IDLE", subphase: "stopped_bg_pending",
    cacheOriginTs: 1000, idleAnchorTs: 2000, updatedTs: 2000, transcriptPath });
  const env = { AGY_DART_STALL_WATCHDOG: "1" };
  const enter = (input, count = 2) => hook("pre-invocation", { invocationNum: 0, initialNumSteps: count, lastUserInput: input }, env);
  enqueue();
  // A new human prompt, even before it reaches the transcript, wins over queued idle mail.
  assert.deepEqual(enter("new command"), {});
  store.setMeta(leaseKey, lease);
  assert.deepEqual(enter("render"), { terminationBehavior: "terminate" });
  fs.unlinkSync(path.join(pending, id));
  assert.deepEqual(hook("stop", { terminationReason: "TERMINAL_CUSTOM_HOOK", fullyIdle: false }, env), { decision: "allow" });
  assert.equal(store.getMeta(leaseKey), lease);
  assert.equal(store.getIdleWakeupStats(conversationId).idleWakeupBlockedCount, 1);
  write([...history, { ...user, step_index: 2, content: "reply OK" }]);
  assert.deepEqual(enter("reply OK", 3), {});
  assert.equal(store.getMeta("idle_wakeup_guard:" + conversationId + ":blocked_turn", ""), "");
});

test("pending traffic must consist entirely of current, bounded, session-matched native idle notices", t => {
  const { enqueue, mail, id, messages, pending, history, transcriptPath, conversationId } = mailboxFixture(t);
  const check = (steps = history, count = steps.length, session = conversationId) => {
    const checked = recheckTranscriptAfterFlushGap(steps, count, () => steps, () => {});
    return matchesIdleWakeupAtEntry(checked, count, transcriptPath, session);
  };
  const second = "57885309-a824-4573-9fbe-3cff937281df";
  enqueue();
  assert.equal(check(), true);
  assert.equal(check(history, null), false);
  assert.equal(check(history, 3), false);
  assert.equal(check(history, 2, "other"), false);
  assert.equal(check([...history, { ...user, step_index: 2 }]), false);
  for (const other of [{ sender: "user", content: "continue" }, { sender: conversationId + "/task-3", content: "Command exited" },
    { content: "server restart" }, { recipient: "other" }, { timestamp: history[1].created_at }]) {
    enqueue({ ...mail, id: second, ...other });
    assert.equal(check(), false);
    assert.equal(check([...history, idle]), false); // Queued traffic vetoes even a matching transcript.
  }
  enqueue({ ...mail, id: second });
  assert.equal(check(), true);
  for (const invalid of ["{", " ".repeat(17000), JSON.stringify(mail)]) {
    fs.writeFileSync(path.join(messages, second + ".json"), invalid);
    assert.equal(check(), false);
  }
  fs.unlinkSync(path.join(messages, second + ".json"));
  assert.equal(check(), false);
  fs.unlinkSync(path.join(pending, second));
  fs.writeFileSync(path.join(pending, id), "unexpected");
  assert.equal(check(), false);
  enqueue();
  for (let i = 0; i < 32; i++) enqueue({ ...mail, id: "11111111-1111-1111-1111-" + String(i).padStart(12, "0") });
  assert.equal(check(), false);
  for (const marker of fs.readdirSync(pending)) fs.unlinkSync(path.join(pending, marker));
  assert.equal(check(), false); // Delivered message bodies remain on disk, but give no evidence for this turn.
  assert.equal(check([...history, idle]), true);
});

test("pre-invocation blocks, observes and releases spin without aging read windows or changing keepalive", t => {
  const { store, hook, transcriptPath } = fixture(t);
  store.setTtlKeepaliveState("idle-test", { usedCount: 2, pendingAck: true });
  const state = store.getTtlKeepaliveState("idle-test");
  const enter = (payload = {}, env = {}) => hook("pre-invocation", { invocationNum: 0, initialNumSteps: 3, lastUserInput: "render", ...payload }, env);
  assert.deepEqual(enter(), { terminationBehavior: "terminate" });
  assert.deepEqual(enter(), {});
  assert.deepEqual(enter({}, { AGY_DART_IDLE_WAKEUP_GUARD: "observe" }), {});
  assert.deepEqual(store.getTtlKeepaliveState("idle-test"), state);
  assert.equal(Number(store.getMeta("conv_turn_seq:idle-test", "0")), 0);
  const stats = store.getIdleWakeupStats("idle-test");
  assert.equal(stats.idleWakeupBlockedCount, 1);
  assert.equal(stats.idleWakeupSpinFallbackCount, 1);
  assert.equal(stats.idleWakeupObservedCount, 1);
  assert.equal(stats.idleWakeupSavedTokens, 8000);
  assert.ok(stats.idleWakeupSavedUsd > 0);
  assert.deepEqual(stats, store.getIdleWakeupStats());
  for (const [payload, env] of [[{ lastUserInput: "new command" }], [{ invocationNum: 1 }],
      [{ initialNumSteps: 4 }], [{}, { AGY_DART_DISABLE_IDLE_WAKEUP_GUARD: "1" }]]) {
    assert.deepEqual(enter(payload, env), {});
  }
  fs.appendFileSync(transcriptPath, '{"type":"USER_IN');
  assert.deepEqual(enter({ initialNumSteps: null }), {});
  assert.deepEqual(store.getIdleWakeupStats("idle-test"), stats);
});

test("Stop following a blocked idle notice preserves the original lease and cache clocks", t => {
  const { store, hook, write, transcriptPath } = fixture(t);
  const key = "watchdog_lease:idle-test";
  const old = Date.now() - 31 * 60_000;
  const lease = JSON.stringify({ conversationId: "idle-test", phase: "IDLE", subphase: "stopped_bg_pending",
    cacheOriginTs: old, idleAnchorTs: old, updatedTs: old, transcriptPath });
  const env = { AGY_DART_STALL_WATCHDOG: "1" };
  const enter = () => hook("pre-invocation", { invocationNum: 0, initialNumSteps: 3 }, env);
  const stop = reason => hook("stop", { terminationReason: reason, fullyIdle: false }, env);
  store.setMeta(key, lease);
  assert.deepEqual(enter(), { terminationBehavior: "terminate" });
  for (const reason of ["TERMINAL_CUSTOM_HOOK", "EXECUTOR_TERMINATION_REASON_TERMINAL_CUSTOM_HOOK"]) {
    assert.deepEqual(stop(reason), { decision: "allow" });
    assert.equal(store.getMeta(key), lease);
  }
  store.setMeta("watchdog_lease:other", lease.replace("idle-test", "other"));
  hook("stop", { conversationId: "other", terminationReason: "TERMINAL_CUSTOM_HOOK" }, env);
  assert.ok(JSON.parse(store.getMeta("watchdog_lease:other")).idleAnchorTs > old);
  // A real user turn followed by another plugin's custom stop still closes the lease.
  write([...tail, { ...user, step_index: 3, content: "continue" }]);
  hook("pre-invocation", { invocationNum: 0, initialNumSteps: 4, lastUserInput: "continue" }, env);
  stop("TERMINAL_CUSTOM_HOOK");
  const closed = JSON.parse(store.getMeta(key));
  assert.equal(closed.phase, "IDLE");
  assert.ok(closed.idleAnchorTs > old);
});

test("a cooldown pass and a regular Stop after a block both update the cache lease normally", t => {
  const { store, hook } = fixture(t);
  const key = "watchdog_lease:idle-test";
  const env = { AGY_DART_STALL_WATCHDOG: "1" };
  const enter = () => hook("pre-invocation", { invocationNum: 0, initialNumSteps: 3 }, env);
  const stop = reason => hook("stop", { terminationReason: reason, fullyIdle: true }, env);
  assert.deepEqual(enter(), { terminationBehavior: "terminate" });
  stop("MODEL_STOP");
  assert.equal(JSON.parse(store.getMeta(key)).stopReason, "MODEL_STOP");
  // A real cooldown pass can occur even if the preceding custom Stop wasn't delivered.
  const second = { conversationId: "second", invocationNum: 0, initialNumSteps: 3 };
  assert.deepEqual(hook("pre-invocation", second, env), { terminationBehavior: "terminate" });
  assert.deepEqual(hook("pre-invocation", second, env), {});
  hook("stop", { conversationId: "second", terminationReason: "TERMINAL_CUSTOM_HOOK" }, env);
  assert.equal(JSON.parse(store.getMeta("watchdog_lease:second")).stopReason, "TERMINAL_CUSTOM_HOOK");
});

test("daemon promotion respects explicit false, threshold, disabled mode, bridge schema and raw dump guards", t => {
  const { dir, store, hook } = fixture(t);
  const run = (args, env) => hook("pre-tool-use", { toolCall: { name: "run_command", args: { CommandLine: "echo done", ...args } } }, env);
  const timeout = { NotificationTimeoutSeconds: 1800 };
  assert.deepEqual(run(timeout).overwrite, { IsDaemon: true });
  for (const [args, env] of [[{}], [{ NotificationTimeoutSeconds: 1799 }], [{ ...timeout, IsDaemon: false }],
    [{ ...timeout, isDaemon: true }], [timeout, { AGY_DART_DAEMON_AUTO_PROMOTE_MIN_TIMEOUT_SEC: "0" }]]) {
    assert.equal(run(args, env).overwrite, undefined);
  }
  fs.writeFileSync(path.join(dir, "build.log"), "x".repeat(100000));
  assert.equal(run({ ...timeout, CommandLine: "cat build.log" }).decision, "deny");
  assert.deepEqual(hook("pre-tool-use", { hook_event_name: "PreToolUse", tool_name: "Bash",
    tool_input: { command: "echo done", ...timeout } }), {});
  assert.equal(store.getIdleWakeupStats("idle-test").daemonPromotedCount, 1);
});

test("attributes the first planner response and aggregates reported cold, warm and missing-cache telemetry", () => {
  const responses = [0, 1000, undefined].map((cache, i) => [...tail, { ...planner, step_index: 3,
    input_tokens: 12000, cache_read_tokens: cache, created_at: "2026-12-0" + (i + 1) + "T00:00:00Z" }]);
  const cold = analyzeTranscriptCache(responses[0]).hostIdleWakeups;
  assert.equal(cold.count, 1);
  assert.equal(cold.coldMissCount, 1);
  assert.ok(cold.estimatedCostUsd > 0);
  const totals = analyzeMultipleSessionsCache(responses).hostIdleWakeups;
  assert.equal(totals.count, 3);
  assert.equal(totals.coldMissCount, 1);
  assert.equal(totals.estimatedInputTokens, 37000);
  assert.equal(totals.latestAt, responses[2][3].created_at);
  assert.equal(analyzeTranscriptCache([...tail, done, { ...planner, step_index: 4 }]).hostIdleWakeups.count, 0);
});

test("MCP statistics and doctor expose scoped counters and completed wake-up usage", async t => {
  const { store, dir, transcriptPath, write } = fixture(t);
  const sid = "idle-test";
  write([...tail, { ...planner, step_index: 3 }]);
  store.setMeta("watchdog_lease:" + sid, JSON.stringify({ conversationId: sid, transcriptPath, updatedTs: Date.now() }));
  store.recordIdleWakeupAction(sid, "promote");
  const tools = createTools({ store, getSessionId: () => sid, getCwd: () => dir });
  const { stats } = await tools.ctx_stats({ sessionId: sid });
  const doctor = await tools.ctx_doctor({ cwd: dir });
  for (const value of [stats, doctor]) {
    assert.equal(value.hostIdleWakeups.count, 1);
    assert.equal(value.idleWakeupProtection.daemonPromotedCount, 1);
  }
});

test("config supports file defaults, env overrides, disabling and cooldown bounds", t => {
  const { dir } = fixture(t);
  const configPath = path.join(dir, "settings.json");
  const get = env => getConfigSnapshot({ configPath, env }).values;
  assert.equal(get({}).idleWakeupGuard, "block");
  assert.equal(get({}).daemonAutoPromoteMinTimeoutSec, 1800);
  fs.writeFileSync(configPath, JSON.stringify({ idleWakeupGuard: "observe", idleWakeupDesktopNotify: true }));
  assert.equal(get({}).idleWakeupGuard, "observe");
  assert.equal(get({}).idleWakeupDesktopNotify, true);
  assert.equal(get({ AGY_DART_DISABLE_IDLE_WAKEUP_GUARD: "1" }).idleWakeupGuard, "off");
  assert.equal(get({ AGY_DART_IDLE_WAKEUP_SPIN_COOLDOWN_SEC: "3" }).idleWakeupSpinCooldownSec, 60);
  assert.equal(get({ AGY_DART_IDLE_WAKEUP_SPIN_COOLDOWN_SEC: "1900" }).idleWakeupSpinCooldownSec, 1800);
});

test("guardOnly mode with an existing context.db still blocks idle wake-up without null-store crash", t => {
  const { store, hook, enqueue, conversationId } = mailboxFixture(t);
  enqueue();
  const guardOnlyEnv = {
    AGY_DART_DISABLE_CACHE_WATCH: "1",
    AGY_DART_DISABLE_STALL_WATCHDOG: "1",
    AGY_DART_DISABLE_READ_DEDUP: "1",
    AGY_DART_POST_COMPACT_AUTO_INJECT: "0",
    AGY_DART_TTL_DESKTOP_NOTIFY: "0",
    AGY_DART_TTL_KEEPALIVE: "0",
    AGY_DART_IDLE_WAKEUP_GUARD: "block"
  };
  assert.deepEqual(
    hook("pre-invocation", { invocationNum: 0, initialNumSteps: 2, lastUserInput: "render" }, guardOnlyEnv),
    { terminationBehavior: "terminate" }
  );
  assert.equal(store.getIdleWakeupStats(conversationId).idleWakeupBlockedCount, 1);
});
