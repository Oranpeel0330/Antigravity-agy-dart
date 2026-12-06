import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeTranscriptCache } from "../context/lib/cache-analyzer.js";
import { ContextModeStore } from "../context/lib/store.js";
import {
  inspectTranscriptTailForWatchdog,
  WATCHDOG_PHASES,
  WatchdogMonitor,
  writeWatchdogLease
} from "../context/lib/watchdog.js";
import { evaluatePreToolPayload } from "../hooks/pre-tool-use.mjs";
import { shouldRunIdleAutoVacuum } from "../sidecars/dashboard/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

async function withIsolatedEnv(overrides, fn) {
  const prev = new Map();
  for (const key of Object.keys(overrides)) {
    prev.set(key, Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined);
    const val = overrides[key];
    if (val === undefined || val === null) delete process.env[key];
    else process.env[key] = String(val);
  }
  try {
    return await fn();
  } finally {
    for (const [key, oldVal] of prev.entries()) {
      if (oldVal === undefined) delete process.env[key];
      else process.env[key] = oldVal;
    }
  }
}

// =============================================================================
// F-05: Stale file_snapshots.bypass_armed = 1 must not survive post-diff edits
// =============================================================================
test("F-05: invalidateFileReads clears bypass_armed and changed v3 file never skips diffRead or Section 1a size guard", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-f05-bypass-"));
  const dbPath = path.join(tmpDir, "context.db");
  const cfgPath = path.join(tmpDir, "config.json");
  const bigFile = path.join(tmpDir, "big-module.js");

  fs.writeFileSync(
    cfgPath,
    JSON.stringify({ readGuardMode: "strict", diffRead: true, stallWatchdog: false, maxReadBytes: 46080 }),
    "utf8"
  );

  // Build a ~55 KiB file (> 45 KiB strict guard, < 256 KiB snapshot cap)
  const baseLines = Array.from({ length: 760 }, (_, i) => `export const line_${String(i).padStart(4, "0")} = "payload_padding_content_${i}_abcdefghij";`);
  const v1Text = baseLines.join("\n") + "\n";
  fs.writeFileSync(bigFile, v1Text, "utf8");
  const v1Stat = fs.statSync(bigFile);
  assert.ok(v1Stat.size > 46080 && v1Stat.size < 256 * 1024);

  try {
    await withIsolatedEnv(
      {
        AGY_DART_DB_PATH: dbPath,
        AGY_DART_CONFIG_PATH: cfgPath,
        AGY_DART_SENSITIVE_FILE_GUARD: "off",
        AGY_DART_READ_GUARD_MODE: "strict",
        AGY_DART_ENABLE_DIFF_READ: "1"
      },
      async () => {
        const convId = "f05-conv-1";
        // Seed v1 baseline snapshot (as if previously read in full)
        const store = new ContextModeStore({ dbPath });
        store.open();
        store.saveFileSnapshot({
          sessionId: convId,
          filePath: bigFile,
          startLine: 1,
          endLine: null,
          sha256: "seed-v1",
          mtimeMs: v1Stat.mtimeMs,
          fileSize: v1Stat.size,
          ino: null,
          content: v1Text,
          bypassArmed: 0,
          fullReadTs: Date.now(),
          fullReadSeq: 0,
          readStep: 1
        });
        store.close();

        // Edit v1 -> v2 (1-line change) -> hits State-3 diffRead and arms bypass_armed = 1 for v2
        const v2Lines = baseLines.slice();
        v2Lines[10] = 'export const line_0010 = "UPDATED_V2_padding_content_10_abcdefghij";';
        fs.writeFileSync(bigFile, v2Lines.join("\n") + "\n", "utf8");
        const t2 = new Date(Date.now() + 2000);
        fs.utimesSync(bigFile, t2, t2);

        const rDiff = await evaluatePreToolPayload({
          conversationId: convId,
          cwd: tmpDir,
          toolCall: { name: "read_file", args: { Path: bigFile } }
        });
        assert.equal(rDiff.verdict.decision, "deny");
        assert.match(rDiff.verdict.reason, /\[agy-dart diff-read\]/);

        // 1. Verify invalidateFileReads resets file_snapshots.bypass_armed to 0
        const checkStore = new ContextModeStore({ dbPath });
        try {
          checkStore.open();
          const armedBefore = checkStore.db
            .prepare("SELECT COUNT(*) AS cnt FROM file_snapshots WHERE session_id = ? AND bypass_armed = 1")
            .get(convId);
          assert.ok(Number(armedBefore.cnt) >= 1, "diffRead must arm bypass_armed=1 for Strike-2");
          checkStore.invalidateFileReads(convId, bigFile);
          const armedAfter = checkStore.db
            .prepare("SELECT COUNT(*) AS cnt FROM file_snapshots WHERE session_id = ? AND bypass_armed = 1")
            .get(convId);
          assert.equal(Number(armedAfter.cnt), 0, "invalidateFileReads must clear stale bypass_armed");

          // 2. Even if bypass_armed = 1 were left armed for v2 (e.g. external edit without PostToolUse),
          //    editing v2 -> v3 with a massive rewrite must NOT bypass Section 1a strict size guard!
          checkStore.db
            .prepare("UPDATE file_snapshots SET bypass_armed = 1 WHERE session_id = ?")
            .run(convId);
        } finally {
          checkStore.close();
        }

        const v3Lines = Array.from({ length: 780 }, (_, i) => `export const rewritten_v3_${i} = "completely_new_body_${i}_klmnopqrstuv";`);
        fs.writeFileSync(bigFile, v3Lines.join("\n") + "\n", "utf8");
        const t3 = new Date(Date.now() + 5000);
        fs.utimesSync(bigFile, t3, t3);

        const rV3 = await evaluatePreToolPayload({
          conversationId: convId,
          cwd: tmpDir,
          toolCall: { name: "read_file", args: { Path: bigFile } }
        });
        assert.equal(rV3.verdict.decision, "deny", "Modified v3 must NOT silently bypass strict large-file guard");
        assert.match(rV3.verdict.reason, /\[agy-dart protection\]/, "Large rewrite v3 must hit Section 1a size guard");

        // 3. Unchanged file with armReadBypassForPath (failed edit) MUST still bypass cleanly
        const armStore = new ContextModeStore({ dbPath });
        const v3Stat = fs.statSync(bigFile);
        armStore.open();
        armStore.saveFileSnapshot({
          sessionId: convId,
          filePath: bigFile,
          startLine: 1,
          endLine: null,
          sha256: "v3-sha",
          mtimeMs: v3Stat.mtimeMs,
          fileSize: v3Stat.size,
          ino: null,
          content: v3Lines.join("\n") + "\n",
          bypassArmed: 1,
          fullReadTs: Date.now(),
          fullReadSeq: 0,
          readStep: 2
        });
        armStore.close();

        const rSameBypass = await evaluatePreToolPayload({
          conversationId: convId,
          cwd: tmpDir,
          toolCall: { name: "read_file", args: { Path: bigFile } }
        });
        assert.equal(rSameBypass.verdict.decision, "allow", "Matching mtime+size Strike-2 bypass must still allow");
      }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// =============================================================================
// F-06: SQLite _withBusyRetry on meta writes & re-entrant _withWriteTx (SAVEPOINT)
// =============================================================================
test("F-06: _withWriteTx supports nested SAVEPOINT rollback, RMW helpers are transactional, and meta writes honor _withBusyRetry", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-f06-sqlite-"));
  const dbPath = path.join(tmpDir, "context.db");
  try {
    const store = new ContextModeStore({ dbPath, hookMode: true, busyTimeoutMs: 25, maxBusyRetries: 2, maxRetryDeadlineMs: 120 });
    store.open();

    // 1. Nested _withWriteTx uses SAVEPOINT so inner error rolls back only inner writes
    store._withWriteTx(() => {
      store.setMeta("outer_key", "persisted");
      assert.throws(() => {
        store._withWriteTx(() => {
          store.setMeta("inner_key", "should_rollback");
          throw new Error("boom");
        });
      }, /boom/);
      // RMW helpers can be safely nested inside an active _withWriteTx (e.g., hooks/stop.mjs)
      store.setTtlKeepaliveState("conv-nested", { enabled: true, maxCount: 3 });
      store.recordSessionWorkspace("conv-nested", tmpDir, { active: true, source: "PreInvocation" });
      store.markSessionWorkspaceIdle("conv-nested", { source: "Stop" });
      store.recordModelTtlObservations(
        { "gemini-3": { profileId: "gemini-3", warm: [{ gapSec: 240, atMs: Date.now() }], cold: [] } },
        "conv-nested"
      );
    });
    assert.equal(store.getMeta("outer_key"), "persisted");
    assert.equal(store.getMeta("inner_key", null), null);
    assert.equal(store.getTtlKeepaliveState("conv-nested").enabled, true);
    assert.equal(store._writeTxDepth, 0);

    // 2. Under exclusive DB lock, setMeta & finishClaudeRead honor _withBusyRetry and latch _hookBusyAborted
    const locker = new DatabaseSync(dbPath);
    locker.exec("BEGIN EXCLUSIVE;");
    try {
      assert.throws(() => store.setMeta("locked_write", "1"), /database is locked|SQLITE_BUSY/i);
      assert.equal(store._hookBusyAborted, true, "setMeta busy exhaustion in hookMode must latch _hookBusyAborted");

      const store2 = new ContextModeStore({ dbPath, hookMode: true, busyTimeoutMs: 25, maxBusyRetries: 2, maxRetryDeadlineMs: 120 });
      store2.open();
      assert.throws(
        () => store2.finishClaudeRead("s1", "call-1", {}, path.join(tmpDir, "a.js"), true),
        /database is locked|SQLITE_BUSY/i
      );
      assert.equal(store2._hookBusyAborted, true, "finishClaudeRead busy exhaustion must latch _hookBusyAborted");
      store2.close();
    } finally {
      try {
        locker.exec("ROLLBACK;");
      } catch {}
      locker.close();
    }
    store.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// =============================================================================
// F-07: Explicit compaction + context shrink on the same PLANNER_RESPONSE counts once
// =============================================================================
test("F-07: Explicit compaction PLANNER_RESPONSE with context shrink increments compactionCount once (not twice)", () => {
  const baseTs = Date.now() - 120_000;
  const steps = [
    {
      type: "USER_INPUT",
      timestamp: new Date(baseTs).toISOString(),
      content: "Investigate architecture"
    },
    {
      type: "PLANNER_RESPONSE",
      timestamp: new Date(baseTs + 10_000).toISOString(),
      model: "gemini-4-neon",
      usage: { input_tokens: 140_000, cache_read_input_tokens: 120_000, output_tokens: 800 },
      content: "Analyzed modules."
    },
    {
      type: "PLANNER_RESPONSE",
      timestamp: new Date(baseTs + 30_000).toISOString(),
      model: "gemini-4-neon",
      compacted: true,
      usage: { input_tokens: 35_000, cache_read_input_tokens: 0, output_tokens: 400 },
      content: "Compacted context summary."
    }
  ];

  const diag = analyzeTranscriptCache(steps);
  assert.equal(diag.compactionCount, 1, `Expected compactionCount=1, got ${diag.compactionCount}`);
  assert.ok(diag.postCompactRetentionRatio > 0 && diag.postCompactRetentionRatio < 0.5);
});

// =============================================================================
// F-08 + F-30: Watchdog sleepGraceMs & signed backward NTP clock jump handling
// =============================================================================
test("F-08 & F-30: Watchdog handles signed backward NTP drift, clears sleepGraceMs on post-wake growth, and avoids NTP false red stalls", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-f08-wd-"));
  const dbPath = path.join(tmpDir, "context.db");
  const txPath = path.join(tmpDir, "conv.jsonl");
  const store = new ContextModeStore({ dbPath });
  try {
    store.open();

    // 1. F-30: Signed clock divergence on >15s gap with backward NTP jump (wallDelta=+20s, monoDelta=+50s -> -30s)
    let wallNow = 1_700_000_000_000;
    let monoNowNs = 100_000_000_000n;
    const monDrift = new WatchdogMonitor({
      getStore: () => store,
      nowFn: () => wallNow,
      monoNsFn: () => monoNowNs
    });
    monDrift._checkSleepDrift(wallNow, monoNowNs, 5000);
    wallNow += 20_000;
    monoNowNs += 50_000_000_000n;
    const drift = monDrift._checkSleepDrift(wallNow, monoNowNs, 5000);
    assert.ok(drift < 0, `Backward NTP jump during >15s gap must yield negative driftMs, got ${drift}`);

    // 2. F-08a: Forward OS sleep (+600s) -> post-wake transcript growth resets sleepGraceMs -> subsequent 130s hang MUST stall!
    const t0 = 1_700_100_000_000;
    fs.writeFileSync(txPath, JSON.stringify({ type: "USER_INPUT", content: "hi" }) + "\n", "utf8");
    const st0 = fs.statSync(txPath);
    let simWall = t0;
    let simMono = 10_000_000_000n;
    let fakeStatSize = st0.size;
    let fakeStatMtime = t0;

    writeWatchdogLease(store, {
      conversationId: "conv-sleep-fwd",
      phase: WATCHDOG_PHASES.LLM_INFLIGHT,
      startedTs: t0,
      updatedTs: t0,
      lastHeartbeatTs: t0,
      transcriptPath: txPath,
      transcriptSize: fakeStatSize,
      transcriptMtimeMs: fakeStatMtime,
      hookEvent: "PreInvocation"
    });

    const monFwd = new WatchdogMonitor({
      getStore: () => store,
      nowFn: () => simWall,
      monoNsFn: () => simMono,
      statFn: () => ({ isFile: () => true, size: fakeStatSize, mtimeMs: fakeStatMtime }),
      readTailFn: () => [{ type: "USER_INPUT", content: "hi" }],
      getConfig: () => ({ stallWatchdog: true, watchdogPollMs: 5000, watchdogLlmLowSec: 120, watchdogSuspectRatio: 0.6 })
    });
    monFwd.tick();

    // Simulate 10-minute OS sleep jump
    simWall += 600_000;
    simMono += 5_000_000_000n;
    const wakeTick = monFwd.tick();
    assert.equal(wakeTick.evaluated[0].severity, "active", "Wake tick should remain active via sleepGraceMs");

    // 5s after wake: transcript grows -> must clear pre-wake sleepGraceMs
    simWall += 5_000;
    simMono += 5_000_000_000n;
    fakeStatSize += 128;
    fakeStatMtime = simWall;
    monFwd.tick();
    assert.equal(monFwd._convState.get("conv-sleep-fwd").sleepGraceMs, 0, "Post-wake growth must reset sleepGraceMs");

    // 130s later with NO further growth -> MUST trigger red stall (not blinded for 10m!)
    simWall += 130_000;
    simMono += 130_000_000_000n;
    const stallTick = monFwd.tick();
    assert.equal(stallTick.evaluated[0].severity, "stalled", "Real stall after post-wake growth must be detected");

    // 3. F-08b: Backward NTP jump (-300s) -> post-jump growth must NOT trigger false stall, and later real hang MUST stall
    const tBack0 = 1_700_200_300_000;
    let backWall = tBack0;
    let backMono = 20_000_000_000n;
    let backSize = 200;
    let backMtime = tBack0;

    writeWatchdogLease(store, {
      conversationId: "conv-ntp-back",
      phase: WATCHDOG_PHASES.LLM_INFLIGHT,
      startedTs: tBack0,
      updatedTs: tBack0,
      lastHeartbeatTs: tBack0,
      transcriptPath: txPath,
      transcriptSize: backSize,
      transcriptMtimeMs: backMtime,
      hookEvent: "PreInvocation"
    });

    const monBack = new WatchdogMonitor({
      getStore: () => store,
      nowFn: () => backWall,
      monoNsFn: () => backMono,
      statFn: () => ({ isFile: () => true, size: backSize, mtimeMs: backMtime }),
      readTailFn: () => [{ type: "USER_INPUT", content: "working" }],
      getConfig: () => ({ stallWatchdog: true, watchdogPollMs: 5000, watchdogLlmLowSec: 120, watchdogSuspectRatio: 0.6 })
    });
    monBack.tick();

    // Backward NTP jump by 5 minutes (wall jumps -300s while mono advances +5s)
    backWall -= 300_000;
    backMono += 5_000_000_000n;
    monBack.tick();

    // Post-jump active transcript growth at +10s and +90s (still earlier than pre-jump tBack0!)
    backWall += 10_000;
    backMono += 10_000_000_000n;
    backSize += 64;
    backMtime = backWall;
    monBack.tick();

    backWall += 80_000;
    backMono += 80_000_000_000n;
    backSize += 64;
    backMtime = backWall;
    const stillActiveTick = monBack.tick();
    assert.equal(
      stillActiveTick.evaluated.find((e) => e.conversationId === "conv-ntp-back").severity,
      "active",
      "Active post-NTP-jump progress must NOT trigger a false red stall"
    );

    // Then truly freeze for 130s (still < pre-jump tBack0!): MUST detect real stall!
    backWall += 130_000;
    backMono += 130_000_000_000n;
    const realStallTick = monBack.tick();
    assert.equal(
      realStallTick.evaluated.find((e) => e.conversationId === "conv-ntp-back").severity,
      "stalled",
      "Real hang after backward NTP jump must still be detected even while nowWallMs < pre-jump leaseAnchorTs"
    );

    // 4. F-08c: Pre-jump transcript growth + backward NTP jump + 130s freeze must NOT blind Watchdog
    const tPre0 = 1_700_400_300_000;
    let preWall = tPre0;
    let preMono = 30_000_000_000n;
    let preSize = 300;
    let preMtime = tPre0;
    writeWatchdogLease(store, {
      conversationId: "conv-pre-growth-ntp",
      phase: WATCHDOG_PHASES.LLM_INFLIGHT,
      startedTs: tPre0,
      updatedTs: tPre0,
      lastHeartbeatTs: tPre0,
      transcriptPath: txPath,
      transcriptSize: preSize,
      transcriptMtimeMs: preMtime,
      hookEvent: "PreInvocation"
    });
    const monPre = new WatchdogMonitor({
      getStore: () => store,
      nowFn: () => preWall,
      monoNsFn: () => preMono,
      statFn: () => ({ isFile: () => true, size: preSize, mtimeMs: preMtime }),
      readTailFn: () => [{ type: "USER_INPUT", content: "working" }],
      getConfig: () => ({ stallWatchdog: true, watchdogPollMs: 5000, watchdogLlmLowSec: 120, watchdogSuspectRatio: 0.6 })
    });
    monPre.tick();
    // Transcript grows BEFORE the backward NTP jump
    preWall += 10_000;
    preMono += 10_000_000_000n;
    preSize += 64;
    preMtime = preWall;
    monPre.tick();
    // Backward NTP jump by -300s
    preWall -= 300_000;
    preMono += 5_000_000_000n;
    monPre.tick();
    // 130s freeze -> must detect real stall (pre-jump growth timestamp shifted, not treated as future post-jump progress)
    preWall += 130_000;
    preMono += 130_000_000_000n;
    const preFreezeTick = monPre.tick();
    assert.equal(
      preFreezeTick.evaluated.find((e) => e.conversationId === "conv-pre-growth-ntp").severity,
      "stalled",
      "Pre-jump transcript growth followed by backward NTP jump must not blind stall detection"
    );

  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// =============================================================================
// F-09: Un-ID'd GENERIC / TOOL_RESULT steps consume ID'd PLANNER_RESPONSE calls
// =============================================================================
test("F-09: inspectTranscriptTailForWatchdog matches un-ID'd tool results against ID'd tool calls", () => {
  const singleCompleted = inspectTranscriptTailForWatchdog([
    {
      type: "PLANNER_RESPONSE",
      tool_calls: [{ id: "call_abc_1", name: "read_file", args: { Path: "a.js" } }]
    },
    {
      type: "GENERIC",
      content: "file contents returned without tool_call_id"
    }
  ]);
  assert.equal(singleCompleted.hasPendingToolCalls, false, "Un-ID'd GENERIC result must resolve the single pending ID'd call");
  assert.equal(singleCompleted.inferredPhase, WATCHDOG_PHASES.LLM_INFLIGHT);

  const partialByName = inspectTranscriptTailForWatchdog([
    {
      type: "PLANNER_RESPONSE",
      tool_calls: [
        { id: "call_1", name: "run_command", args: { CommandLine: "npm test" } },
        { id: "call_2", name: "read_file", args: { Path: "b.js" } }
      ]
    },
    {
      type: "TOOL_RESULT",
      tool_name: "read_file",
      content: "ok"
    }
  ]);
  assert.equal(partialByName.hasPendingToolCalls, true);
  assert.equal(partialByName.pendingTool.activeTool, "run_command", "Named un-ID'd result should consume read_file and leave run_command");
});

// =============================================================================
// F-10: Watchdog CAS contention to IDLE or SQLITE_BUSY must not fall through to stalled
// =============================================================================
test("F-10: Watchdog terminal/stale CAS race against concurrent Stop->IDLE or SQLITE_BUSY never emits false stalled alert", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-f10-cas-"));
  const dbPath = path.join(tmpDir, "context.db");
  const txPath = path.join(tmpDir, "conv.jsonl");
  const store = new ContextModeStore({ dbPath });
  try {
    store.open();
    const t0 = 1_700_300_000_000;
    const nowWall = t0 + 300_000; // > 120s stalled threshold
    fs.writeFileSync(txPath, JSON.stringify({ type: "STOP", stop_reason: "done" }) + "\n", "utf8");

    const staleLease = {
      conversationId: "conv-cas-race",
      phase: WATCHDOG_PHASES.LLM_INFLIGHT,
      startedTs: t0,
      updatedTs: t0,
      lastHeartbeatTs: t0,
      transcriptPath: txPath,
      transcriptSize: 10,
      transcriptMtimeMs: t0,
      hookEvent: "PreInvocation"
    };
    writeWatchdogLease(store, staleLease);

    // Simulate concurrent Stop writing IDLE to SQLite while Watchdog inspects transcript tail
    const alerts = [];
    const mon = new WatchdogMonitor({
      getStore: () => store,
      nowFn: () => nowWall,
      statFn: () => ({ isFile: () => true, size: 100, mtimeMs: nowWall }),
      readTailFn: () => {
        writeWatchdogLease(store, {
          ...staleLease,
          phase: WATCHDOG_PHASES.IDLE,
          updatedTs: nowWall - 1000,
          lastHeartbeatTs: nowWall - 1000,
          hookEvent: "Stop",
          stopReason: "done"
        });
        return [{ type: "STOP", stop_reason: "done" }];
      },
      notifyFn: (payload) => alerts.push(payload),
      getConfig: () => ({
        stallWatchdog: true,
        watchdogDesktopNotify: true,
        watchdogLlmLowSec: 120
      })
    });

    const evalRes = mon._evaluateActiveLease(store, staleLease, {
      nowWallMs: nowWall,
      cfg: { stallWatchdog: true, watchdogLlmLowSec: 120, watchdogSuspectRatio: 0.6 },
      desktopNotifyEnabled: true,
      sleepJumpMs: 0
    });
    assert.equal(evalRes.severity, "idle", "Concurrent Stop->IDLE CAS loss must return idle, never fall through to stalled");
    assert.equal(alerts.length, 0, "Zero desktop alerts should fire on CAS loss to IDLE");

    // Also verify SQLITE_BUSY during CAS does not fake written:true or fall through to stalled
    const staleBusyLease = { ...staleLease, conversationId: "conv-cas-busy" };
    writeWatchdogLease(store, staleBusyLease);
    const locker = new DatabaseSync(dbPath);
    const busyStore = new ContextModeStore({ dbPath, hookMode: true, busyTimeoutMs: 20, maxBusyRetries: 1, maxRetryDeadlineMs: 50 });
    busyStore.open();
    const monBusy = new WatchdogMonitor({
      getStore: () => busyStore,
      nowFn: () => nowWall,
      statFn: () => ({ isFile: () => true, size: 100, mtimeMs: nowWall }),
      readTailFn: () => [{ type: "STOP", stop_reason: "done" }],
      notifyFn: (payload) => alerts.push(payload),
      getConfig: () => ({
        stallWatchdog: true,
        watchdogDesktopNotify: true,
        watchdogLlmLowSec: 120
      })
    });
    locker.exec("BEGIN EXCLUSIVE;");
    try {
      const busyEval = monBusy._evaluateActiveLease(busyStore, staleBusyLease, {
        nowWallMs: nowWall,
        cfg: { stallWatchdog: true, watchdogLlmLowSec: 120, watchdogSuspectRatio: 0.6 },
        desktopNotifyEnabled: true,
        sleepJumpMs: 0
      });
      assert.equal(busyEval.severity, "idle");
      assert.equal(busyEval.subphase, "idle");
      assert.equal(busyEval.selfHealed, false, "Failed CAS under SQLITE_BUSY must not claim selfHealed=true");
      assert.equal(alerts.length, 0);
    } finally {
      try {
        locker.exec("ROLLBACK;");
      } catch {}
      locker.close();
      busyStore.close();
    }

    // After SQLITE_BUSY clears, next tick on a healthy store MUST retry and persist IDLE (never stall later!)
    const retryEval = monBusy._evaluateActiveLease(store, staleBusyLease, {
      nowWallMs: nowWall + 5000,
      cfg: { stallWatchdog: true, watchdogLlmLowSec: 120, watchdogSuspectRatio: 0.6 },
      desktopNotifyEnabled: true,
      sleepJumpMs: 0
    });
    assert.equal(retryEval.severity, "idle");
    assert.equal(retryEval.selfHealed, true, "Next tick after SQLITE_BUSY clears must retry and persist terminal self-heal");
    assert.equal(alerts.length, 0);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// =============================================================================
// F-11 & F-12: Sidecar idle-gated auto-VACUUM & clean shutdown order + timer cleanup
// =============================================================================
test("F-11 & F-12: shouldRunIdleAutoVacuum blocks mid-turn VACUUM and server.mjs shuts down timers/app before SQLite", () => {
  assert.equal(shouldRunIdleAutoVacuum({ shuttingDown: false, updateBusy: false, keepaliveInFlightCount: 0, activeLeaseCount: 0 }), true);
  assert.equal(shouldRunIdleAutoVacuum({ shuttingDown: false, updateBusy: false, keepaliveInFlightCount: 0, activeLeaseCount: 1 }), false);
  assert.equal(shouldRunIdleAutoVacuum({ shuttingDown: true, updateBusy: false, keepaliveInFlightCount: 0, activeLeaseCount: 0 }), false);
  assert.equal(shouldRunIdleAutoVacuum({ shuttingDown: false, updateBusy: true, keepaliveInFlightCount: 0, activeLeaseCount: 0 }), false);
  assert.equal(shouldRunIdleAutoVacuum({ shuttingDown: false, updateBusy: false, keepaliveInFlightCount: 1, activeLeaseCount: 0 }), false);

  const serverSrc = fs.readFileSync(path.join(ROOT, "sidecars/dashboard/server.mjs"), "utf8");
  const onCloseBlock = /onClose:\s*async\s*\(\)\s*=>\s*\{([\s\S]*?)\}/.exec(serverSrc);
  assert.ok(onCloseBlock, "Expected SidecarApp onClose handler in server.mjs");
  const body = onCloseBlock[1];
  const clearIdx = body.indexOf("clearAllSidecarTimers()");
  const appCloseIdx = body.indexOf("await app.close?.()");
  const closeStoreIdx = body.indexOf("closeRuntimeStore()");
  assert.ok(clearIdx >= 0 && appCloseIdx > clearIdx && closeStoreIdx > appCloseIdx,
    "Shutdown order must clear timers -> close app -> close SQLite store last");
});
