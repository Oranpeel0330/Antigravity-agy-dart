import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { ContextModeStore } from "../context/lib/store.js";
import { WatchdogMonitor, recordHookLeaseTransition, readWatchdogLease, writeWatchdogLease } from "../context/lib/watchdog.js";
import { inspectLatestTurnInSteps } from "../context/lib/watchdog-transcript.js";

function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

function writeJsonl(filePath, steps) {
  fs.writeFileSync(filePath, steps.map((s) => JSON.stringify(s)).join("\n") + "\n", "utf8");
}

test("exhausted keepalives suppress stale desktop and remote alerts only after compaction", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-exhausted-compact-"));
  const stores = [];
  t.after(() => {
    for (const store of stores) store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const now = 1_797_779_000_000;
  const planner = { type: "PLANNER_RESPONSE", input_tokens: 150000, output_tokens: 100 };
  for (const ttl of [300, 600]) {
    // A 600s TTL puts the alert outside the fixed-interval dispatch window.
    for (const compacted of [false, true]) {
      const conversationId = `exhausted-${ttl}-${compacted}`;
      const store = new ContextModeStore({ dbPath: path.join(dir, `${conversationId}.db`) });
      stores.push(store);
      const transcriptPath = path.join(dir, `${conversationId}.jsonl`);
      const idleAnchorTs = now - (ttl - 40) * 1000;
      const steps = [planner];
      let reads = 0;
      writeWatchdogLease(store, {
        conversationId, transcriptPath, phase: "IDLE", subphase: "stopped",
        contextTokens: 150000, windowTokens: 200000, cacheTtlSec: ttl,
        idleAnchorTs, cacheOriginTs: idleAnchorTs, phaseChangedTs: idleAnchorTs, updatedTs: idleAnchorTs
      });
      store.setTtlKeepaliveState(conversationId, {
        enabled: true, isCustomOverride: true, usedCount: 1, maxCount: 1, lastColdCheckUsed: 1,
        lastIdleAnchorTs: idleAnchorTs - 240000, updatedTs: idleAnchorTs
      });
      const alerts = [];
      let clock = idleAnchorTs + 30000;
      const monitor = new WatchdogMonitor({
        getStore: () => store,
        getConfig: () => ({
          watchdogEnabled: false, ttlDesktopNotify: ttl === 300, ttlNotifyLeadSec: 60,
          ttlKeepalive: true, ttlKeepaliveMaxCount: 1, ttlKeepaliveIntervalSec: 240,
          cacheTtlSec: ttl, remoteNotifyEnabled: true, remoteNotifyChannel: "webhook",
          remoteNotifyUrl: "https://example.com/alerts", remoteNotifyEvents: ["keepalive_exhausted"]
        }),
        nowFn: () => clock,
        readTailFn: () => { reads++; return steps; },
        monoNsFn: () => BigInt(clock) * 1000000n,
        keepaliveSendFn: async () => { alerts.push("unexpected keepalive"); },
        notifyFn: ({ kind }) => { alerts.push(kind); return { dispatched: true }; },
        remoteNotifyFn: async ({ eventType }) => { alerts.push(eventType); return { ok: true }; }
      });
      monitor.tick();
      assert.equal(reads, 0, "no extra idle reads before the alert window");
      if (compacted) steps.push({ type: "CHECKPOINT" });
      clock = now;
      monitor.tick();
      await flushMicrotasks();
      const expected = ttl === 300 ? ["ttl_expiring", "keepalive_exhausted"] : ["keepalive_exhausted"];
      assert.deepEqual(alerts, compacted ? [] : expected, conversationId);
      assert.equal(readWatchdogLease(store, conversationId).contextTokens, compacted ? 0 : 150000);
      assert.equal(store.getTtlKeepaliveState(conversationId).usedCount, 1);
      assert.equal(reads, 1, "desktop and remote alerts share one tail check");
      clock += 1000;
      monitor.tick();
      await flushMicrotasks();
      assert.equal(reads, 1, "no new read on the following tick");
      assert.deepEqual(alerts, compacted ? [] : expected);
    }
  }
});

test("inspectLatestTurnInSteps detects compaction after last planner across /compact, system notices, and checkpoint-only tails", () => {
  const planner445k = {
    type: "PLANNER_RESPONSE",
    created_at: "2026-12-20T15:01:52Z",
    model: "gemini-4-neon-medium",
    input_tokens: 4464,
    cache_read_tokens: 440771,
    output_tokens: 1346
  };
  const compactUser = {
    type: "USER_INPUT",
    created_at: "2026-12-20T15:02:00Z",
    content: "<USER_REQUEST> /compact </USER_REQUEST>"
  };
  const checkpoint = {
    type: "CHECKPOINT",
    created_at: "2026-12-20T15:02:03Z",
    input_tokens: 2256,
    cache_read_tokens: 445236,
    output_tokens: 4917
  };

  // Standard /compact + CHECKPOINT after PLANNER_RESPONSE
  const r1 = inspectLatestTurnInSteps([planner445k, compactUser, checkpoint]);
  assert.equal(r1.hasCompactionAfterLastPlanner, true);
  assert.equal(r1.hasPromptAfterLastPlanner, true);

  // Auto-compact CHECKPOINT preceded by a SYSTEM_MESSAGE notice
  const r2 = inspectLatestTurnInSteps([
    planner445k,
    { type: "SYSTEM_MESSAGE", content: "[Notice] Background task finished." },
    checkpoint
  ]);
  assert.equal(r2.hasCompactionAfterLastPlanner, true);
  assert.equal(r2.hasPromptAfterLastPlanner, true);

  // Tail window containing only CHECKPOINT (no PLANNER_RESPONSE in tail)
  const r3 = inspectLatestTurnInSteps([checkpoint]);
  assert.equal(r3.hasCompactionAfterLastPlanner, true);
  assert.equal(r3.hasPromptAfterLastPlanner, true);
  assert.equal(inspectLatestTurnInSteps([compactUser]).hasCompactionAfterLastPlanner, true);
  assert.equal(inspectLatestTurnInSteps([
    { role: "user", type: "TOOL_RESULT", content: "/compact" }
  ]).hasCompactionAfterLastPlanner, false);

  // Subsequent real turn after CHECKPOINT clears hasCompactionAfterLastPlanner
  const r4 = inspectLatestTurnInSteps([
    planner445k,
    compactUser,
    checkpoint,
    { type: "USER_INPUT", content: "continue work" },
    {
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-20T15:10:00Z",
      model: "gemini-4-neon-medium",
      input_tokens: 90000,
      cache_read_tokens: 0,
      output_tokens: 500
    }
  ]);
  assert.equal(r4.hasCompactionAfterLastPlanner, false);
  assert.equal(r4.hasPromptAfterLastPlanner, false);
});

test("auto-keepalive skips freshly compacted conversations even when IDLE lease holds stale pre-compact contextTokens", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-post-compact-ka-"));
  const summaryPath = path.join(dir, "conversation_summaries.db");
  const prevSummaryEnv = process.env.AGY_DART_SUMMARY_DB_PATH;
  process.env.AGY_DART_SUMMARY_DB_PATH = summaryPath;
  const summaryDb = new DatabaseSync(summaryPath);
  const store = new ContextModeStore({ dbPath: path.join(dir, "context.db") });
  t.after(() => {
    try {
      summaryDb.close();
    } catch {}
    try {
      store.close();
    } catch {}
    if (prevSummaryEnv === undefined) delete process.env.AGY_DART_SUMMARY_DB_PATH;
    else process.env.AGY_DART_SUMMARY_DB_PATH = prevSummaryEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const convId = "conv-post-compact-445k";
  summaryDb.exec(`
    CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, workspace_uris TEXT);
    CREATE TABLE conversation_parents (conversation_id TEXT PRIMARY KEY, parent_id TEXT);
    INSERT INTO conversation_summaries VALUES ('${convId}', 'Tiny Wings performance issues', '[]');
    INSERT INTO conversation_parents VALUES ('${convId}', '${convId}');
  `);

  let nowMs = 1_797_779_000_000;
  let monoNs = 1_000_000_000n;
  const advanceSec = (s) => {
    nowMs += s * 1000;
    monoNs += BigInt(s) * 1_000_000_000n;
  };

  const txPath = path.join(dir, "transcript.jsonl");
  const preCompactSteps = [
    {
      step_index: 0,
      type: "USER_INPUT",
      created_at: new Date(nowMs - 5000).toISOString(),
      content: "build both vpks"
    },
    {
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: new Date(nowMs).toISOString(),
      model: "gemini-4-neon-medium",
      input_tokens: 4464,
      cache_read_tokens: 440771,
      output_tokens: 1346
    },
    {
      step_index: 2,
      type: "USER_INPUT",
      created_at: new Date(nowMs + 1000).toISOString(),
      content: "<USER_REQUEST> /compact </USER_REQUEST>"
    },
    {
      step_index: 3,
      type: "CHECKPOINT",
      created_at: new Date(nowMs + 3000).toISOString(),
      input_tokens: 2256,
      cache_read_tokens: 445236,
      output_tokens: 4917
    }
  ];
  writeJsonl(txPath, preCompactSteps);

  const sent = [];
  const notifications = [];
  const cfgState = {
    watchdogEnabled: false,
    ttlDesktopNotify: true,
    ttlKeepalive: true,
    ttlKeepaliveMaxCount: 4,
    ttlKeepaliveIntervalSec: 240,
    ttlKeepaliveMinContextPct: 15,
    ttlKeepaliveLeadSec: 45,
    ttlKeepaliveMinRemainSec: 15
  };

  const monitor = new WatchdogMonitor({
    getStore: () => store,
    getConfig: () => cfgState,
    nowFn: () => nowMs,
    monoNsFn: () => monoNs,
    keepaliveSendFn: async (arg) => {
      sent.push(arg);
      return { ok: true, mode: "send_message" };
    },
    notifyFn: (payload) => {
      notifications.push(payload);
      return { dispatched: true };
    }
  });

  // Seed IDLE lease with stale pre-compact 445k tokens (because /compact fires no hooks)
  recordHookLeaseTransition(
    store,
    "PreInvocation",
    { conversationId: convId },
    {
      nowMs,
      convTitle: "Tiny Wings performance issues",
      contextTokens: 445235,
      windowTokens: 512000,
      model: "gemini-4-neon-medium",
      cacheTtlSec: 300,
      ttlSource: "profile",
      transcriptPath: txPath
    }
  );
  advanceSec(5);
  recordHookLeaseTransition(store, "Stop", { conversationId: convId }, { nowMs, transcriptPath: txPath });

  // Advance into the 240s fixed-interval trigger window
  advanceSec(240);
  monitor.tick();
  await flushMicrotasks();

  assert.equal(sent.length, 0, "must NOT dispatch keepalive after /compact + CHECKPOINT");
  assert.equal(notifications.length, 0, "must NOT fire stale expiring-cache desktop alert after compaction");
  const kaAfter = store.getTtlKeepaliveState(convId);
  assert.equal(kaAfter.usedCount, 0, "must NOT consume keepalive quota");
  const leaseAfter = readWatchdogLease(store, convId);
  assert.equal(leaseAfter.contextTokens, 0, "stale pre-compact contextTokens should be cleared to 0");
  const tailReadsAfterFirstTick = monitor.tailReadCount;
  assert.ok(tailReadsAfterFirstTick >= 1, "should inspect transcript tail on trigger window");

  // Subsequent tick on the same idleAnchorTs must do 0 extra tail reads and still not dispatch
  advanceSec(10);
  monitor.tick();
  await flushMicrotasks();
  assert.equal(sent.length, 0);
  assert.equal(monitor.tailReadCount, tailReadsAfterFirstTick, "must not re-read tail on subsequent ticks");

  // Even with an explicit per-conversation keepalive override (effectiveMinTokens=0), still skip post-compact
  store.setTtlKeepaliveEnabled(true, convId);
  advanceSec(5);
  monitor.tick();
  await flushMicrotasks();
  assert.equal(sent.length, 0, "custom override must still skip uncached post-compact conversation");
  assert.equal(monitor.tailReadCount, tailReadsAfterFirstTick, "cached postCompact result avoids extra tail reads");

  // Once a real post-compact turn completes at 120k tokens, keepalive resumes normally
  store.clearTtlKeepaliveOverride(convId);
  advanceSec(20);
  writeJsonl(txPath, [
    ...preCompactSteps,
    { step_index: 4, type: "USER_INPUT", created_at: new Date(nowMs).toISOString(), content: "implement fix" },
    {
      step_index: 5,
      type: "PLANNER_RESPONSE",
      created_at: new Date(nowMs + 2000).toISOString(),
      model: "gemini-4-neon-medium",
      input_tokens: 120000,
      cache_read_tokens: 0,
      output_tokens: 400
    }
  ]);
  recordHookLeaseTransition(
    store,
    "PreInvocation",
    { conversationId: convId },
    {
      nowMs,
      convTitle: "Tiny Wings performance issues",
      contextTokens: 120000,
      windowTokens: 512000,
      model: "gemini-4-neon-medium",
      cacheTtlSec: 300,
      ttlSource: "profile",
      transcriptPath: txPath
    }
  );
  advanceSec(5);
  recordHookLeaseTransition(store, "Stop", { conversationId: convId }, { nowMs, transcriptPath: txPath });

  advanceSec(240);
  monitor.tick();
  await flushMicrotasks();
  assert.equal(sent.length, 1, "keepalive must resume normally after a post-compact turn above threshold");
});

test("a retry must see compaction during the failed keepalive cooldown", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-compact-retry-"));
  const store = new ContextModeStore({ dbPath: path.join(dir, "context.db") });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const conversationId = "compact-during-cooldown";
  const transcriptPath = path.join(dir, "transcript.jsonl");
  const steps = [
    { type: "USER_INPUT", content: "hello" },
    { type: "PLANNER_RESPONSE", input_tokens: 150000, output_tokens: 100 }
  ];
  writeJsonl(transcriptPath, steps);
  const idleAnchorTs = 1_797_779_000_000;
  writeWatchdogLease(store, {
    conversationId, transcriptPath, phase: "IDLE", subphase: "stopped",
    contextTokens: 150000, windowTokens: 200000, cacheTtlSec: 300,
    idleAnchorTs, cacheOriginTs: idleAnchorTs, phaseChangedTs: idleAnchorTs, updatedTs: idleAnchorTs
  });
  let now = idleAnchorTs + 240000;
  let attempts = 0;
  const monitor = new WatchdogMonitor({
    getStore: () => store,
    getConfig: () => ({ watchdogEnabled: false, ttlKeepalive: true, ttlKeepaliveIntervalSec: 240 }),
    nowFn: () => now,
    monoNsFn: () => BigInt(now) * 1000000n,
    keepaliveSendFn: async () => { attempts++; return { ok: false, error: "offline" }; }
  });
  monitor.tick();
  await flushMicrotasks();
  assert.equal(attempts, 1);
  assert.equal(store.getTtlKeepaliveState(conversationId).usedCount, 0);
  now += 10000;
  monitor.tick();
  writeJsonl(transcriptPath, [...steps, { type: "CHECKPOINT" }]);
  now += 16000;
  monitor.tick();
  await flushMicrotasks();
  assert.equal(attempts, 1, "never retry with pre-compact tokens");
  assert.equal(readWatchdogLease(store, conversationId).contextTokens, 0);
  assert.equal(store.getTtlKeepaliveState(conversationId).usedCount, 0);
});

test("B3: manual keepalive rollback followed by compaction never leaves stale _shortCliffCache for auto-keepalive", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-b3-manual-rollback-"));
  const store = new ContextModeStore({ dbPath: path.join(dir, "context.db") });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const conversationId = "b3-manual-rollback-compact";
  const transcriptPath = path.join(dir, "transcript.jsonl");
  const steps = [
    { type: "USER_INPUT", content: "hello" },
    { type: "PLANNER_RESPONSE", input_tokens: 150000, output_tokens: 100 }
  ];
  writeJsonl(transcriptPath, steps);
  const idleAnchorTs = 1_797_779_000_000;
  writeWatchdogLease(store, {
    conversationId, transcriptPath, phase: "IDLE", subphase: "stopped",
    contextTokens: 150000, windowTokens: 200000, cacheTtlSec: 300,
    idleAnchorTs, cacheOriginTs: idleAnchorTs, phaseChangedTs: idleAnchorTs, updatedTs: idleAnchorTs
  });

  let now = idleAnchorTs + 120_000;
  let attempts = 0;
  const monitor = new WatchdogMonitor({
    getStore: () => store,
    getConfig: () => ({ watchdogEnabled: false, ttlKeepalive: true, ttlKeepaliveIntervalSec: 240 }),
    nowFn: () => now,
    monoNsFn: () => BigInt(now) * 1000000n,
    keepaliveSendFn: async () => {
      attempts += 1;
      return { ok: false, error: "offline" };
    }
  });

  const manualRes = monitor.triggerManualKeepalive(conversationId);
  assert.equal(manualRes.dispatched, true);
  await flushMicrotasks();
  assert.equal(attempts, 1);

  // User runs /compact on the same idleAnchorTs after manual keepalive rolled back
  writeJsonl(transcriptPath, [...steps, { type: "CHECKPOINT" }]);
  now = idleAnchorTs + 240_000;
  monitor.tick();
  await flushMicrotasks();
  assert.equal(attempts, 1, "auto-keepalive must skip compacted session after manual rollback");
  assert.equal(readWatchdogLease(store, conversationId).contextTokens, 0);
  assert.equal(store.getTtlKeepaliveState(conversationId).usedCount, 0);
});

test("B3: auto-keepalive non-claim early return followed by compaction re-checks transcript on next tick", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-b3-unclaimed-"));
  const store = new ContextModeStore({ dbPath: path.join(dir, "context.db") });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const conversationId = "b3-unclaimed-compact";
  const transcriptPath = path.join(dir, "transcript.jsonl");
  const steps = [
    { type: "USER_INPUT", content: "hello" },
    { type: "PLANNER_RESPONSE", input_tokens: 150000, output_tokens: 100 }
  ];
  writeJsonl(transcriptPath, steps);
  const idleAnchorTs = 1_797_779_000_000;
  writeWatchdogLease(store, {
    conversationId, transcriptPath, phase: "IDLE", subphase: "stopped",
    contextTokens: 150000, windowTokens: 200000, cacheTtlSec: 300,
    idleAnchorTs, cacheOriginTs: idleAnchorTs, phaseChangedTs: idleAnchorTs, updatedTs: idleAnchorTs
  });

  // First tick runs _evaluateShortCliffGuard then returns { claimed: false, narrowSkipInfo }
  let cfg = {
    watchdogEnabled: false,
    ttlKeepalive: true,
    ttlKeepaliveIntervalSec: 0,
    ttlKeepaliveLeadSec: 90,
    ttlKeepaliveMinRemainSec: 60
  };
  let now = idleAnchorTs + 255_000; // remSec = 45 <= minRemainSec 60 -> narrowSkip
  let attempts = 0;
  const monitor = new WatchdogMonitor({
    getStore: () => store,
    getConfig: () => cfg,
    nowFn: () => now,
    monoNsFn: () => BigInt(now) * 1000000n,
    keepaliveSendFn: async () => {
      attempts += 1;
      return { ok: true };
    }
  });

  monitor.tick();
  await flushMicrotasks();
  assert.equal(attempts, 0);

  // User runs /compact, then minRemainSec is lowered so claim would otherwise succeed
  writeJsonl(transcriptPath, [...steps, { type: "CHECKPOINT" }]);
  cfg = { ...cfg, ttlKeepaliveMinRemainSec: 0 };
  now += 5000;
  monitor.tick();
  await flushMicrotasks();
  assert.equal(attempts, 0, "auto-keepalive must see compaction after prior unclaimed tick");
  assert.equal(readWatchdogLease(store, conversationId).contextTokens, 0);
});

test("B3: alertOnly checks never clobber cached blocked:true short-cliff analysis and still upgrade on compaction", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-b3-alert-overwrite-"));
  const store = new ContextModeStore({ dbPath: path.join(dir, "context.db") });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const conversationId = "b3-blocked-vs-alertonly";
  const transcriptPath = path.join(dir, "transcript.jsonl");
  const idleAnchorTs = 1_797_779_000_000;
  const lease = {
    conversationId,
    transcriptPath,
    phase: "IDLE",
    subphase: "stopped",
    contextTokens: 150000,
    windowTokens: 200000,
    cacheTtlSec: 300,
    idleAnchorTs
  };

  const steps = [
    { type: "USER_INPUT", content: "hi" },
    { type: "PLANNER_RESPONSE", input_tokens: 150000, output_tokens: 50 }
  ];
  let reads = 0;
  const t0 = idleAnchorTs + 240_000;
  const monitor = new WatchdogMonitor({
    getStore: () => store,
    getConfig: () => ({ watchdogEnabled: false }),
    nowFn: () => t0,
    readTailFn: () => {
      reads += 1;
      return steps;
    },
    analyzeTranscriptCacheFn: () => ({
      modelProfile: { id: "default-200k" },
      shortGapColdSummary: {
        count: 2,
        recentQualifyingCount: 2,
        under60sCount: 2,
        minGapSec: 25,
        hotReleaseStreak: 0,
        lastQualifyingAtMs: t0 - 10_000,
        attribution: "provider"
      }
    })
  });

  // 1. Full check caches blocked: true
  const g1 = monitor._evaluateShortCliffGuard(store, lease, lease, idleAnchorTs, t0);
  assert.equal(g1.blocked, true);
  assert.equal(reads, 1);

  // 2. Subsequent alertOnly tick checks for compaction without overwriting blocked: true
  const t1 = t0 + 5000;
  const a1 = monitor._evaluateShortCliffGuard(store, lease, lease, idleAnchorTs, t1, { alertOnly: true });
  assert.equal(a1.postCompact, false);
  assert.equal(reads, 2);

  // Same-tick alertOnly reuses the tick check (0 extra reads)
  const a2 = monitor._evaluateShortCliffGuard(store, lease, lease, idleAnchorTs, t1, { alertOnly: true });
  assert.equal(a2.postCompact, false);
  assert.equal(reads, 2);

  // 3. Full check on later tick MUST still hit cached blocked: true (0 extra reads)
  const g2 = monitor._evaluateShortCliffGuard(store, lease, lease, idleAnchorTs, t0 + 10_000);
  assert.equal(g2.blocked, true);
  assert.equal(g2.summary?.attribution, "provider");
  assert.equal(reads, 2, "alertOnly tick must not have clobbered cached blocked:true analysis");

  // 4. Compaction arriving on a later alertOnly tick upgrades cache to postCompact: true
  steps.push({ type: "CHECKPOINT" });
  const a3 = monitor._evaluateShortCliffGuard(store, lease, lease, idleAnchorTs, t0 + 15_000, { alertOnly: true });
  assert.equal(a3.postCompact, true);
  assert.equal(reads, 3);
  const g3 = monitor._evaluateShortCliffGuard(store, lease, lease, idleAnchorTs, t0 + 20_000);
  assert.equal(g3.postCompact, true);
  assert.equal(reads, 3);
});
