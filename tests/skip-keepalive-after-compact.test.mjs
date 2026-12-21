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
