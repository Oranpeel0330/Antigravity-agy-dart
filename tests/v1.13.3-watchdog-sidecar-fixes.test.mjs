import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { ContextModeStore } from "../context/lib/store.js";
import { resetConfigCache } from "../context/lib/config.js";
import { REMOTE_NOTIFY_EVENTS } from "../context/lib/remote-notify.js";
import {
  clearConversationSummaryCache,
  lookupConversationSummary
} from "../context/lib/watchdog-summaries.js";
import {
  WATCHDOG_PHASES,
  readWatchdogLease,
  recordHookLeaseTransition,
  writeWatchdogLease
} from "../context/lib/watchdog-lease-core.js";
import { WatchdogMonitor } from "../context/lib/watchdog.js";
import {
  AUTO_UPDATE_ROUTE,
  POPOUT_ROUTE,
  closeRuntimeStore,
  getWatchdogMonitor,
  registerSidecarRoutes
} from "../sidecars/dashboard/server.mjs";
import {
  HOST_LIVENESS_VERSION,
  createHostLivenessGuard,
  parseLoopbackPort,
  probeLoopbackPortFree
} from "../sidecars/dashboard/host-liveness.mjs";
import {
  buildPopoutLaunchSpec,
  focusExistingPopoutWindow,
  openPopoutCompanionWindow,
  resolveWindowsSystemExecutable,
  setPopoutWindowAlwaysOnTop
} from "../sidecars/dashboard/popout-window.mjs";
import {
  REPO,
  VERSION_ROUTE,
  isValidReleaseAssetUrl,
  selectReleasePackageAsset
} from "../sidecars/dashboard/version-check.mjs";
import {
  UPDATE_ROUTE,
  createPluginUpdater,
  evaluateAutoInstallEligibility
} from "../sidecars/dashboard/version-update.mjs";

function makeTmpDir(prefix = "agy-v1133-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

function createSummaryDb(dirPath, rows = []) {
  const dbPath = path.join(dirPath, "conversation_summaries.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT DEFAULT '',
      workspace_uris TEXT DEFAULT '[]',
      parent_conversation_id TEXT DEFAULT '',
      nesting_depth INTEGER DEFAULT 0,
      agent_name TEXT DEFAULT '',
      killed INTEGER DEFAULT 0,
      archived INTEGER DEFAULT 0,
      last_user_input_time TEXT DEFAULT ''
    );
  `);
  const ins = db.prepare(
    "INSERT OR REPLACE INTO conversation_summaries (conversation_id, title, workspace_uris, parent_conversation_id, nesting_depth, agent_name, killed, archived, last_user_input_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  for (const r of rows) {
    ins.run(
      r.id,
      r.title || "",
      JSON.stringify(r.workspaceUris || []),
      r.parentId || "",
      r.depth || 0,
      r.agentName || "",
      r.killed ? 1 : 0,
      r.archived ? 1 : 0,
      r.lastUserInputTime || ""
    );
  }
  db.close();
  return dbPath;
}

// =============================================================================
// H21 — Idle zero-statSync invariant, summary memory TTL, store cache & accounting
// =============================================================================
test("v1.13.3-H21: lookupConversationSummary allowMemoryTtlMs skips buildSummaryDiskStamp statSync, store caches hasAnyExplicitTtlKeepaliveEnabled, and WatchdogMonitor achieves 0 statSync during idle polling", () => {
  const tmp = makeTmpDir("agy-h21-");
  const prevSummaryEnv = process.env.AGY_DART_SUMMARY_DB_PATH;
  const prevCfgEnv = process.env.AGY_DART_CONFIG_PATH;
  const origStatSync = fs.statSync;
  process.env.AGY_DART_CONFIG_PATH = path.join(tmp, "config.json");
  resetConfigCache();
  try {
    const annDir = path.join(tmp, "annotations");
    fs.mkdirSync(annDir, { recursive: true });
    const sumDbPath = createSummaryDb(tmp, [
      { id: "conv-active-1", title: "Main Window 1", lastUserInputTime: "2026-12-01T10:00:00Z" },
      { id: "conv-active-2", title: "Main Window 2", lastUserInputTime: "2026-12-01T09:50:00Z" },
      { id: "conv-killed-1", title: "Killed Chat", killed: true },
      { id: "conv-archived-col", title: "Archived Col", archived: true },
      { id: "conv-archived-pbtxt", title: "Archived Pbtxt", archived: false }
    ]);
    fs.writeFileSync(
      path.join(annDir, "conv-archived-pbtxt.pbtxt"),
      'title:"Archived Pbtxt" archived:true\n',
      "utf8"
    );

    // 1. lookupConversationSummary with allowMemoryTtlMs performs 0 summary/annotation fs.statSync on miss & 0 total on cache hit
    clearConversationSummaryCache();
    const statPaths = [];
    fs.statSync = function spyStatSync(p, ...rest) {
      statPaths.push(String(p));
      return origStatSync.call(fs, p, ...rest);
    };

    const tBase = 1_760_000_000_000;
    const r1 = lookupConversationSummary("conv-active-1", {
      summaryDbPath: sumDbPath,
      allowDefaultDb: false,
      allowMemoryTtlMs: 15_000,
      nowMs: tBase
    });
    assert.equal(r1.found, true);
    assert.equal(r1.title, "Main Window 1");
    assert.deepEqual(
      statPaths.filter((p) => !p.endsWith("config.json")),
      [],
      `memory-TTL lookup must skip buildSummaryDiskStamp statSync, saw: ${JSON.stringify(statPaths)}`
    );

    statPaths.length = 0;
    for (let i = 0; i < 10; i += 1) {
      const hit = lookupConversationSummary("conv-active-1", {
        summaryDbPath: sumDbPath,
        allowDefaultDb: false,
        allowMemoryTtlMs: 15_000,
        nowMs: tBase + i * 1000
      });
      assert.equal(hit.title, "Main Window 1");
    }
    assert.deepEqual(statPaths, [], "repeated memory-TTL hits must incur strictly 0 fs.statSync");

    // Default strict lookup (no allowMemoryTtlMs) still uses diskStamp and sees immediate pbtxt invalidation
    fs.statSync = origStatSync;
    clearConversationSummaryCache();
    const flipPb = path.join(annDir, "conv-active-1.pbtxt");
    fs.writeFileSync(flipPb, 'title:"Main Window 1" archived:false\n', "utf8");
    assert.equal(
      lookupConversationSummary("conv-active-1", { summaryDbPath: sumDbPath, allowDefaultDb: false }).archived,
      false
    );
    fs.writeFileSync(flipPb, 'title:"Main Window 1" archived:true\n', "utf8");
    assert.equal(
      lookupConversationSummary("conv-active-1", { summaryDbPath: sumDbPath, allowDefaultDb: false }).archived,
      true,
      "strict lookup without allowMemoryTtlMs must still invalidate immediately on disk change"
    );
    fs.unlinkSync(flipPb);

    // 2. ContextModeStore.hasAnyExplicitTtlKeepaliveEnabled: caches result, filters killed/archived, isolates corrupt lease JSON
    process.env.AGY_DART_SUMMARY_DB_PATH = sumDbPath;
    const dbPath = path.join(tmp, "context.db");
    const store = new ContextModeStore({ dbPath });
    try {
      store.setTtlKeepaliveState("conv-killed-1", { enabled: true });
      store.setTtlKeepaliveState("conv-archived-col", { enabled: true });
      store.setTtlKeepaliveState("conv-archived-pbtxt", { enabled: true });
      assert.equal(
        store.hasAnyExplicitTtlKeepaliveEnabled({ globalOff: true }),
        false,
        "killed and archived (column & pbtxt) conversations must be filtered out"
      );

      // Corrupted watchdog_lease JSON must NOT prevent a valid explicit keepalive conversation from returning true
      store.setMeta("watchdog_lease:conv-active-1", "{BROKEN_JSON!!!");
      store.setTtlKeepaliveState("conv-active-1", { enabled: true });
      assert.equal(
        store.hasAnyExplicitTtlKeepaliveEnabled({ globalOff: true }),
        true,
        "corrupted watchdog_lease JSON must be isolated and not drop valid keepalive override"
      );

      // Cache hit check: repeat calls must not re-query SQLite meta table or external summary DB
      let existsCalls = 0;
      const origExists = fs.existsSync;
      fs.existsSync = function spyExists(p) {
        existsCalls += 1;
        return origExists.call(fs, p);
      };
      try {
        for (let i = 0; i < 20; i += 1) {
          assert.equal(store.hasAnyExplicitTtlKeepaliveEnabled({ globalOff: true }), true);
        }
        assert.equal(existsCalls, 0, "cached hasAnyExplicitTtlKeepaliveEnabled must perform 0 disk/DB probes");
      } finally {
        fs.existsSync = origExists;
      }

      // Invalidation on setTtlKeepaliveState / clearSessionOverrides / pruneByTtl / purge
      store.setTtlKeepaliveState("conv-active-1", { enabled: false });
      assert.equal(
        store.hasAnyExplicitTtlKeepaliveEnabled({ globalOff: true }),
        false,
        "disabling keepalive must invalidate cache immediately"
      );

      // Cross-connection write invalidation via PRAGMA data_version
      const store2 = new ContextModeStore({ dbPath });
      try {
        store2.setTtlKeepaliveState("conv-active-2", { enabled: true });
      } finally {
        store2.close();
      }
      assert.equal(
        store.hasAnyExplicitTtlKeepaliveEnabled({ globalOff: true }),
        true,
        "cross-connection write must invalidate cache via PRAGMA data_version"
      );

      // Clean up corrupt lease before WatchdogMonitor test
      store.deleteMeta("watchdog_lease:conv-active-1");
      store.setTtlKeepaliveState("conv-active-2", { enabled: false });

      // 3. WatchdogMonitor: idle tick + repeated getStatus() incur 0 real fs.statSync,
      //    _isConversationSubagent caches definitive main sessions for requireDefinitive:true,
      //    and _evaluateShortCliffGuard increments tailReadCount.
      clearConversationSummaryCache();
      let nowWall = Date.parse("2026-12-01T10:10:00Z");
      let monoNs = 10_000_000_000n;
      for (const cid of ["conv-active-1", "conv-active-2"]) {
        writeWatchdogLease(store, {
          conversationId: cid,
          rootSessionId: cid,
          phase: WATCHDOG_PHASES.IDLE,
          subphase: "stopped",
          contextTokens: 90_000,
          cacheTtlSec: 300,
          idleAnchorTs: nowWall - 10_000,
          phaseChangedTs: nowWall - 10_000,
          updatedTs: nowWall - 10_000,
          lastHeartbeatTs: nowWall - 10_000
        });
      }

      let lookupCalls = 0;
      const mon = new WatchdogMonitor({
        getStore: () => store,
        getConfig: () => ({ stallWatchdog: true, ttlKeepalive: false, watchdogPollMs: 5000 }),
        nowFn: () => nowWall,
        monoNsFn: () => monoNs,
        lookupSummaryFn: (cid, opts) => {
          lookupCalls += 1;
          return lookupConversationSummary(cid, { ...opts, summaryDbPath: sumDbPath, allowDefaultDb: false });
        }
      });

      let nonConfigStatCalls = 0;
      let configStatCalls = 0;
      fs.statSync = function spyStatSync2(p, ...rest) {
        if (String(p).endsWith("config.json")) configStatCalls += 1;
        else nonConfigStatCalls += 1;
        return origStatSync.call(fs, p, ...rest);
      };
      try {
        mon.tick();
        const st1 = mon.getStatus({ scope: "conversation", conversationId: "conv-active-1", refresh: false });
        assert.equal(st1.current?.convTitle, "Main Window 1");
        assert.equal(st1.current?.lastUserTurnTs, Date.parse("2026-12-01T10:00:00Z"));
        const callsAfterWarmup = lookupCalls;

        // 10 more idle ticks + 10 more getStatus polls within cache window -> 0 non-config fs.statSync & 0 extra summary lookups!
        for (let i = 0; i < 10; i += 1) {
          nowWall += 1000;
          monoNs += 1_000_000_000n;
          mon.tick();
          mon.getStatus({ scope: "conversation", conversationId: "conv-active-1", refresh: false });
        }
        assert.equal(nonConfigStatCalls, 0, "repeated idle tick() + getStatus() must incur 0 summary/transcript fs.statSync calls");
        assert.ok(configStatCalls <= 22, `config.json stats must be <= 1 per call, got ${configStatCalls}`);
        assert.equal(mon.statSyncCount, 0);
        assert.equal(lookupCalls, callsAfterWarmup, "cached idle sessions must not re-query lookupSummaryFn");

        // requireDefinitive:true must reuse cached definitive:true main session within TTL
        assert.equal(
          mon._isConversationSubagent(store, "conv-active-1", null, { requireDefinitive: true }),
          false
        );
        assert.equal(
          lookupCalls,
          callsAfterWarmup,
          "definitive:true main session must reuse cache even for requireDefinitive:true"
        );
      } finally {
        fs.statSync = origStatSync;
      }

      // _evaluateShortCliffGuard fallback tail read must increment mon.tailReadCount
      const txPath = path.join(tmp, "tx-cliff.jsonl");
      fs.writeFileSync(
        txPath,
        JSON.stringify({
          type: "PLANNER_RESPONSE",
          model: "claude-opus-4-6",
          input_tokens: 1000,
          cache_read_tokens: 50000,
          output_tokens: 50,
          created_at: new Date(nowWall - 5000).toISOString()
        }) + "\n",
        "utf8"
      );
      const tailBefore = mon.tailReadCount;
      mon._evaluateShortCliffGuard(
        store,
        { conversationId: "conv-active-1", transcriptPath: txPath },
        { conversationId: "conv-active-1", transcriptPath: txPath },
        nowWall - 10_000,
        nowWall
      );
      assert.equal(mon.tailReadCount, tailBefore + 1, "_evaluateShortCliffGuard disk read must increment tailReadCount");
    } finally {
      store.close();
    }
  } finally {
    fs.statSync = origStatSync;
    clearConversationSummaryCache();
    resetConfigCache();
    if (prevSummaryEnv === undefined) delete process.env.AGY_DART_SUMMARY_DB_PATH;
    else process.env.AGY_DART_SUMMARY_DB_PATH = prevSummaryEnv;
    if (prevCfgEnv === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfgEnv;
    rmSafe(tmp);
  }
});

// =============================================================================
// H22 — recordHookLeaseTransition write tx, pre-tx summary lookup & IDLE guard
// =============================================================================
test("v1.13.3-H22: recordHookLeaseTransition runs summaryLookupFn before _withWriteTx, handles nested Stop tx, and never overwrites newer IDLE back to LLM_INFLIGHT", () => {
  const tmp = makeTmpDir("agy-h22-");
  const dbPath = path.join(tmp, "context.db");
  const store = new ContextModeStore({ dbPath });
  try {
    store.open();
    const convId = "conv-h22-race";
    const t0 = 1_760_000_100_000;

    // 1. Verify summaryLookupFn executes strictly BEFORE _withWriteTx enters SQLite BEGIN IMMEDIATE
    const order = [];
    const origWithWriteTx = store._withWriteTx.bind(store);
    store._withWriteTx = (fn, ...rest) => {
      order.push("enter_tx");
      return origWithWriteTx(() => {
        const out = fn();
        order.push("commit_tx");
        return out;
      }, ...rest);
    };

    recordHookLeaseTransition(
      store,
      "PreInvocation",
      { conversationId: convId, lastUserInput: "hello", invocationNum: 0 },
      {
        nowMs: t0,
        lookupSummary: true,
        lookupSummaryFn: () => {
          order.push("summary_lookup");
          assert.equal(store.db.isTransaction, false, "summaryLookupFn must NOT execute inside SQLite write tx");
          return { found: true, title: "Race Chat", cwd: tmp, isSubagent: false };
        }
      }
    );
    assert.deepEqual(order, ["summary_lookup", "enter_tx", "commit_tx"]);

    // 2. Compatible with outer transaction (store.db.isTransaction === true, e.g. Stop hook)
    store._withWriteTx = origWithWriteTx;
    const stopInOuterTx = store._withWriteTx(() => {
      assert.equal(store.db.isTransaction, true);
      return recordHookLeaseTransition(
        store,
        "Stop",
        { conversationId: convId, terminationReason: "NO_TOOL_CALL" },
        { nowMs: t0 + 5_000 }
      );
    });
    assert.equal(stopInOuterTx.phase, WATCHDOG_PHASES.IDLE);
    assert.equal(stopInOuterTx.updatedTs, t0 + 5_000);

    // 3. PostToolUse race: Stop commits IDLE during summaryLookupFn (or with updatedTs >= eventTs) -> must NOT clobber back to LLM_INFLIGHT!
    const convRace = "conv-h22-post-vs-stop";
    recordHookLeaseTransition(
      store,
      "PreToolUse",
      { conversationId: convRace, toolCall: { name: "edit_file", args: { Path: "a.js" } } },
      { nowMs: t0 }
    );
    const postResult = recordHookLeaseTransition(
      store,
      "PostToolUse",
      { conversationId: convRace, toolCall: { name: "edit_file", args: { Path: "a.js" } } },
      {
        nowMs: t0 + 1_000,
        lookupSummary: true,
        lookupSummaryFn: () => {
          // Concurrent Stop hook commits IDLE at t0 + 1_050 while PostToolUse is running pre-tx lookup!
          recordHookLeaseTransition(
            store,
            "Stop",
            { conversationId: convRace, terminationReason: "NO_TOOL_CALL" },
            { nowMs: t0 + 1_050 }
          );
          return { found: false, title: "", cwd: "", isSubagent: false };
        }
      }
    );
    assert.equal(postResult.phase, WATCHDOG_PHASES.IDLE, "PostToolUse must NOT overwrite concurrent Stop->IDLE back to LLM_INFLIGHT");
    assert.equal(readWatchdogLease(store, convRace)?.phase, WATCHDOG_PHASES.IDLE);
    assert.equal(readWatchdogLease(store, convRace)?.hookEvent, "Stop");

    // 4. Direct delayed PostToolUse with eventTs <= existing IDLE updatedTs must also keep IDLE
    const delayedPost = recordHookLeaseTransition(
      store,
      "PostToolUse",
      { conversationId: convRace, toolCall: { name: "read_file", args: { Path: "b.js" } } },
      { nowMs: t0 + 1_050 }
    );
    assert.equal(delayedPost.phase, WATCHDOG_PHASES.IDLE);
    assert.equal(readWatchdogLease(store, convRace)?.phase, WATCHDOG_PHASES.IDLE);
  } finally {
    store.close();
    rmSafe(tmp);
  }
});

// =============================================================================
// H23 — Tight BG_RESPONSE_RE, bg-capable tool gate & Battle Mode exclusion
// =============================================================================
test("v1.13.3-H23: PostToolUse ignores isolated 'scheduled' and non-bg tool text, and Battle Mode forks are never mislabeled isSubagent", () => {
  const memMeta = new Map();
  const mockStore = {
    getMeta: (k, d = null) => (memMeta.has(k) ? memMeta.get(k) : d),
    setMeta: (k, v) => { memMeta.set(k, String(v)); },
    deleteMeta: (k) => { memMeta.delete(k); }
  };
  const now = 1_760_000_200_000;

  // 1. run_command returning generic text with "scheduled" -> LLM_INFLIGHT (NOT SUBAGENT_BG)
  const cmdScheduled = recordHookLeaseTransition(
    mockStore,
    "PostToolUse",
    { conversationId: "conv-h23-1", toolCall: { name: "run_command", args: { CommandLine: "cron list", WaitMsBeforeAsync: 8000 } } },
    { nowMs: now, responseText: "5 jobs scheduled for tonight" }
  );
  assert.equal(cmdScheduled.phase, WATCHDOG_PHASES.LLM_INFLIGHT, "generic 'scheduled' text must NOT trigger SUBAGENT_BG");

  // 2. Non-bg-capable tool (read_file) whose content contains exact host bg receipt -> LLM_INFLIGHT (NOT SUBAGENT_BG)
  const readFileBgText = recordHookLeaseTransition(
    mockStore,
    "PostToolUse",
    { conversationId: "conv-h23-2", toolCall: { name: "read_file", args: { Path: "test.log" } } },
    { nowMs: now, responseText: "Tool is running as a background task with task id: fake-999" }
  );
  assert.equal(readFileBgText.phase, WATCHDOG_PHASES.LLM_INFLIGHT, "read_file output must NEVER trigger SUBAGENT_BG");

  // 3. Genuine bg-capable tool (run_command) returning host bg receipt -> SUBAGENT_BG
  const realBgCmd = recordHookLeaseTransition(
    mockStore,
    "PostToolUse",
    { conversationId: "conv-h23-3", toolCall: { name: "run_command", args: { CommandLine: "npm run dev", WaitMsBeforeAsync: 8000 } } },
    { nowMs: now, responseText: "Tool is running as a background task with task id: task-42" }
  );
  assert.equal(realBgCmd.phase, WATCHDOG_PHASES.SUBAGENT_BG, "real run_command background receipt must enter SUBAGENT_BG");

  // 4. Battle Mode fork (rootConversationId !== conversationId, isBattleMode: true, no parentConversationId) -> isSubagent: false
  const battleLease = recordHookLeaseTransition(
    mockStore,
    "PreInvocation",
    {
      conversationId: "conv-battle-fork-a",
      rootConversationId: "conv-battle-root",
      isBattleMode: true,
      lastUserInput: "compare two implementations",
      invocationNum: 0
    },
    { nowMs: now }
  );
  assert.equal(battleLease.isSubagent, false, "Battle Mode fork must NOT be marked isSubagent:true");
  assert.equal(battleLease.rootSessionId, "conv-battle-fork-a", "Battle Mode fork must keep self rootSessionId");

  const battleMetaFork = recordHookLeaseTransition(
    mockStore,
    "PreInvocation",
    {
      conversationId: "conv-battle-fork-b",
      rootConversationId: "conv-battle-root",
      metadata: { isBattleModeFork: true },
      lastUserInput: "compare two implementations",
      invocationNum: 0
    },
    { nowMs: now }
  );
  assert.equal(battleMetaFork.isSubagent, false, "metadata.isBattleModeFork must NOT be marked isSubagent:true");

  // 5. Real subagent spawned inside Battle Mode (explicit parentConversationId) -> STILL isSubagent: true
  const battleChildSub = recordHookLeaseTransition(
    mockStore,
    "PreInvocation",
    {
      conversationId: "conv-battle-child-sub",
      parentConversationId: "conv-battle-fork-a",
      rootConversationId: "conv-battle-root",
      isBattleMode: true,
      lastUserInput: "audit files",
      invocationNum: 0
    },
    { nowMs: now }
  );
  assert.equal(battleChildSub.isSubagent, true, "real subagent with parentConversationId inside Battle Mode must remain isSubagent:true");
});

// =============================================================================
// H24 — _evaluateRemoteKeepaliveExhausted 4 linked fixes
// =============================================================================
test("v1.13.3-H24: _evaluateRemoteKeepaliveExhausted skips coveredConvIds, filters ineligible stopReason, guards fallback state, and resolves maxCount via _resolveTtlKeepaliveMaxCount", async () => {
  const tmp = makeTmpDir("agy-h24-");
  const dbPath = path.join(tmp, "context.db");
  const store = new ContextModeStore({ dbPath });
  const nowWall = 1_760_000_500_000;
  const monoNs = 5_000_000_000n;
  const sent = [];

  try {
    const cfg = {
      stallWatchdog: true,
      watchdogDesktopNotify: false,
      ttlDesktopNotify: false,
      watermarkDesktopNotify: false,
      ttlNotifyLeadSec: 60,
      ttlKeepalive: true,
      ttlKeepaliveMaxCount: 5,
      cacheTtlSec: 600,
      remoteNotifyEnabled: true,
      remoteNotifyChannel: "webhook",
      remoteNotifyUrl: "https://hooks.example.com/alert",
      remoteNotifyEvents: [...REMOTE_NOTIFY_EVENTS]
    };
    const monitor = new WatchdogMonitor({
      getStore: () => store,
      getConfig: () => cfg,
      nowFn: () => nowWall,
      monoNsFn: () => monoNs,
      keepaliveSendFn: async () => ({ ok: true }),
      remoteNotifyFn: async (evt) => {
        sent.push(evt);
        return { ok: true, channel: "webhook" };
      }
    });

    const mkIdleLease = (id, extra = {}) => {
      const lease = {
        conversationId: id,
        rootSessionId: id,
        phase: WATCHDOG_PHASES.IDLE,
        subphase: "stopped",
        stopReason: "NO_TOOL_CALL",
        contextTokens: 90_000,
        windowTokens: 200_000,
        cacheTtlSec: 600,
        idleAnchorTs: nowWall - 560_000, // 40s left <= 60s lead
        cacheOriginTs: nowWall - 560_000,
        phaseChangedTs: nowWall - 560_000,
        updatedTs: nowWall - 560_000,
        lastHeartbeatTs: nowWall - 560_000,
        ...extra
      };
      writeWatchdogLease(store, lease);
      return lease;
    };

    // Case A: coveredConvIds must skip notification
    const lCovered = mkIdleLease("conv-h24-covered");
    store.setTtlKeepaliveState("conv-h24-covered", {
      enabled: true,
      maxCount: 1,
      usedCount: 1,
      lastIdleAnchorTs: nowWall - 900_000,
      updatedTs: nowWall - 560_000
    });

    // Case B: USER_CANCELED stopReason must be filtered
    const lCanceled = mkIdleLease("conv-h24-canceled", { stopReason: "USER_CANCELED" });
    store.setTtlKeepaliveState("conv-h24-canceled", {
      enabled: true,
      maxCount: 1,
      usedCount: 1,
      lastIdleAnchorTs: nowWall - 900_000,
      updatedTs: nowWall - 560_000
    });

    // Case C: coldMissTripped in fallback branch must be suppressed
    const lCold = mkIdleLease("conv-h24-cold");
    store.setTtlKeepaliveState("conv-h24-cold", {
      enabled: true,
      maxCount: 2,
      usedCount: 2,
      coldMissTripped: true,
      lastIdleAnchorTs: nowWall - 900_000,
      updatedTs: nowWall - 560_000
    });

    // Case D: same idleAnchorTs (already sent on current idle cycle) must be suppressed
    const lSameAnchor = mkIdleLease("conv-h24-same-anchor");
    store.setTtlKeepaliveState("conv-h24-same-anchor", {
      enabled: true,
      maxCount: 2,
      usedCount: 2,
      lastIdleAnchorTs: lSameAnchor.idleAnchorTs,
      updatedTs: nowWall - 560_000
    });

    // Case E: pendingAck active must be suppressed
    const lPendingAck = mkIdleLease("conv-h24-pending-ack");
    store.setTtlKeepaliveState("conv-h24-pending-ack", {
      enabled: true,
      maxCount: 2,
      usedCount: 2,
      pendingAck: true,
      lastSentTs: nowWall - 5_000,
      lastIdleAnchorTs: nowWall - 900_000,
      updatedTs: nowWall - 5_000
    });

    // Case F: Custom per-conv maxCount=2 < global maxCount=5, fixed-interval fallback (not in exhaustedConvMap) -> MUST fire with maxCount=2!
    const lCustomLower = mkIdleLease("conv-h24-custom-lower");
    store.setTtlKeepaliveState("conv-h24-custom-lower", {
      enabled: true,
      maxCount: 2,
      intervalSec: 180,
      usedCount: 2,
      lastIdleAnchorTs: nowWall - 900_000,
      updatedTs: nowWall - 560_000
    });

    const remoteCfg = monitor._resolveRemoteNotifyConfig(store, cfg);
    monitor._evaluateRemoteKeepaliveExhausted(
      store,
      [lCovered, lCanceled, lCold, lSameAnchor, lPendingAck, lCustomLower],
      {
        nowWallMs: nowWall,
        cfg,
        remoteCfg,
        uiLang: "en",
        sleepJumpMs: 0,
        coveredConvIds: new Set(["conv-h24-covered"]),
        exhaustedConvMap: new Map([["conv-h24-covered", { usedCount: 1, maxCount: 1 }]])
      }
    );
    await flushMicrotasks(12);

    assert.equal(sent.length, 1, "ONLY conv-h24-custom-lower should emit keepalive_exhausted");
    assert.equal(sent[0].conversationId, "conv-h24-custom-lower");
    assert.equal(sent[0].metrics.usedCount, 2);
    assert.equal(sent[0].metrics.maxCount, 2, "must honor per-conversation custom maxCount=2 instead of global 5");
  } finally {
    store.close();
    rmSafe(tmp);
  }
});

// =============================================================================
// H25 — SidecarApp all 26 /api/* routes return real HTTP error status via ResponseCtor
// =============================================================================
test("v1.13.3-H25: registerSidecarRoutes returns real SidecarResponse HTTP 400/500 statuses across all 26 /api/* routes when ResponseCtor is supplied", async () => {
  const tmp = makeTmpDir("agy-h25-");
  const prevDb = process.env.AGY_DART_DB_PATH;
  const prevCfg = process.env.AGY_DART_CONFIG_PATH;
  process.env.AGY_DART_DB_PATH = path.join(tmp, "context.db");
  process.env.AGY_DART_CONFIG_PATH = path.join(tmp, "config.json");
  resetConfigCache();
  closeRuntimeStore();

  class MockSidecarResponse {
    constructor(body, opts = {}) {
      this.body = body;
      this.contentType = opts.contentType || "";
      this.status = opts.status ?? 200;
    }
  }

  try {
    const routes = new Map();
    registerSidecarRoutes(
      {
        api(route, handler, method) {
          routes.set(`${method}:${route}`, handler);
        }
      },
      { ResponseCtor: MockSidecarResponse }
    );

    assert.equal(routes.size, 26, `expected 26 POST /api/* routes, got ${routes.size}`);
    assert.ok(routes.has("POST:/api/quota"), "POST:/api/quota must be registered in SidecarApp mode");

    // 1. Every single route returns MockSidecarResponse(status=400) on non-object JSON body
    for (const [key, handler] of routes.entries()) {
      const res = await handler(["not-an-object"]);
      assert.ok(res instanceof MockSidecarResponse, `${key} must return ResponseCtor instance on 400`);
      assert.equal(res.status, 400, `${key} must return HTTP 400`);
      assert.equal(res.contentType, "application/json");
      const parsed = JSON.parse(res.body);
      assert.equal(parsed.ok, false);
      assert.equal(parsed.status, 400);
      assert.ok(typeof parsed.error === "string" && parsed.error.length > 0);
    }

    // 2. /api/watchdog/action preserves original res.status (400 on bad action, 500 on manual keepalive runtime failure)
    const wdAction = routes.get("POST:/api/watchdog/action");
    const badActionRes = await wdAction({ action: "bogusAction" });
    assert.ok(badActionRes instanceof MockSidecarResponse);
    assert.equal(badActionRes.status, 400);

    // Trigger manualTtlKeepalive when monitor reports internal tx failure ({ ok: false, status: 500 }) -> preserved as HTTP 500!
    const mon = getWatchdogMonitor();
    const origManual = mon.triggerManualKeepalive.bind(mon);
    mon.triggerManualKeepalive = () => ({
      ok: false,
      status: 500,
      dispatched: false,
      error: "keepalive_claim_tx_failed"
    });
    try {
      const manual500Res = await wdAction({
        action: "manualTtlKeepalive",
        scope: "conversation",
        conversationId: "conv-h25-tx-fail",
        conversationConfirmed: true
      });
      assert.ok(manual500Res instanceof MockSidecarResponse);
      assert.equal(manual500Res.status, 500, "/api/watchdog/action must preserve original status 500");
      assert.equal(JSON.parse(manual500Res.body).error, "keepalive_claim_tx_failed");
    } finally {
      mon.triggerManualKeepalive = origManual;
    }

    // 3. /api/popout returns MockSidecarResponse(400) on invalid schema
    const popoutHandler = routes.get(`POST:${POPOUT_ROUTE}`);
    const badPopout = await popoutHandler({ action: "invalid" });
    assert.ok(badPopout instanceof MockSidecarResponse);
    assert.equal(badPopout.status, 400);

    // 4. Verify VERSION_ROUTE, AUTO_UPDATE_ROUTE, UPDATE_ROUTE all registered & emit MockSidecarResponse(400)
    for (const r of [VERSION_ROUTE, AUTO_UPDATE_ROUTE, UPDATE_ROUTE]) {
      const h = routes.get(`POST:${r}`);
      const out = await h("bad-body");
      assert.ok(out instanceof MockSidecarResponse);
      assert.equal(out.status, 400);
    }

    // 5. Legacy mock compatibility: omitting ResponseCtor still returns plain object { ok: false, status: 400, error }
    const plainRoutes = new Map();
    registerSidecarRoutes({
      api(route, handler, method) {
        plainRoutes.set(`${method}:${route}`, handler);
      }
    });
    const plainErr = await plainRoutes.get("POST:/api/stats")(["bad"]);
    assert.equal(plainErr instanceof MockSidecarResponse, false);
    assert.equal(plainErr.ok, false);
    assert.equal(plainErr.status, 400);
  } finally {
    closeRuntimeStore();
    resetConfigCache();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    if (prevCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfg;
    rmSafe(tmp);
  }
});

// =============================================================================
// H26 — host-liveness independent flags & localhost dual-stack probing
// =============================================================================
test("v1.13.3-H26: host-liveness separates seenPpidAlive/seenPortBusy and probes both 127.0.0.1 and ::1 for localhost", async () => {
  assert.equal(HOST_LIVENESS_VERSION, 2);
  assert.deepEqual(parseLoopbackPort("localhost:13412"), { host: "127.0.0.1", port: 13412 });

  let nowMs = 0;
  const timers = [];
  const reasons = [];
  const guard = createHostLivenessGuard({
    ppid: 9001,
    lsAddress: "localhost:13412",
    graceMs: 10_000,
    ppidIntervalMs: 5_000,
    probeIntervalMs: 5_000,
    confirmCount: 2,
    isPidAlive: () => true,
    probePortFree: () => true, // never saw busy
    onHostGone: (r) => reasons.push(r),
    now: () => nowMs,
    setIntervalFn: (fn) => {
      timers.push(fn);
      return { unref() {} };
    },
    clearIntervalFn: () => {}
  });
  guard.start();
  nowMs = 60_000;
  for (const fn of timers) fn();
  for (const fn of timers) fn();
  assert.deepEqual(reasons, [], "PPID-alive must never allow port-free trigger when port was never observed busy");
  assert.equal(guard.state().seenPpidAlive, true);
  assert.equal(guard.state().seenPortBusy, false);
  assert.equal(guard.state().seenAlive, true);
  assert.equal(guard.state().dualStack, true);
  guard.stop();

  // Dual-stack live IPv4 listener check
  const v4Srv = net.createServer();
  await new Promise((resolve, reject) => {
    v4Srv.once("error", reject);
    v4Srv.listen({ port: 0, host: "127.0.0.1", exclusive: true }, resolve);
  });
  const port = v4Srv.address().port;
  try {
    assert.equal(await probeLoopbackPortFree(`localhost:${port}`), false);
  } finally {
    await new Promise((resolve) => v4Srv.close(resolve));
  }
  assert.equal(await probeLoopbackPortFree(`localhost:${port}`), true);
});

// =============================================================================
// H27 — popout-window.mjs absolute System32 paths + trusted cwd: os.tmpdir()
// =============================================================================
test("v1.13.3-H27: popout-window resolves absolute Windows SystemRoot paths, rejects untrusted SystemRoot, and pins cwd to os.tmpdir()", async () => {
  // 1. resolveWindowsSystemExecutable resolves custom SystemRoot & rejects traversal/UNC
  assert.equal(
    resolveWindowsSystemExecutable("System32\\WindowsPowerShell\\v1.0\\powershell.exe", "powershell.exe", {
      env: { SystemRoot: "D:\\WinSys" }
    }),
    "D:\\WinSys\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
  );
  const badRootResolved = resolveWindowsSystemExecutable("explorer.exe", "explorer.exe", {
    env: { SystemRoot: "\\\\attacker\\share", WINDIR: "..\\evil" }
  });
  assert.match(badRootResolved, /^[A-Za-z]:\\.*\\explorer\.exe$/i, "UNC/relative SystemRoot must fall back to trusted Windows root");

  // 2. buildPopoutLaunchSpec uses %SystemRoot%\explorer.exe when existsSync confirms it
  const winDefaultSpec = buildPopoutLaunchSpec("http://127.0.0.1:43210/?popout=1", {
    platform: "win32",
    preferredBrowser: "default",
    env: { SystemRoot: "D:\\CustomWin" },
    existsSync: (p) => p === "D:\\CustomWin\\explorer.exe"
  });
  assert.equal(winDefaultSpec.cmd, "D:\\CustomWin\\explorer.exe");

  // 3. focusExistingPopoutWindow & setPopoutWindowAlwaysOnTop invoke absolute powershell.exe with cwd: os.tmpdir()
  const execCalls = [];
  await focusExistingPopoutWindow({
    platform: "win32",
    env: { SystemRoot: "D:\\CustomWin" },
    execFileFn: (file, args, opts, cb) => {
      execCalls.push({ file, cwd: opts?.cwd });
      cb(null, "FOCUSED\r\n");
    }
  });
  await setPopoutWindowAlwaysOnTop(true, {
    platform: "win32",
    env: { SystemRoot: "D:\\CustomWin" },
    execFileFn: (file, args, opts, cb) => {
      execCalls.push({ file, cwd: opts?.cwd });
      cb(null, "PIN_OK\r\n");
    }
  });
  assert.equal(execCalls.length, 2);
  for (const c of execCalls) {
    assert.equal(c.file, "D:\\CustomWin\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    assert.equal(c.cwd, os.tmpdir());
  }

  // 4. openPopoutCompanionWindow passes cwd: os.tmpdir() to spawnFn
  const spawnCalls = [];
  const openRes = await openPopoutCompanionWindow("http://127.0.0.1:43210/?popout=1", {
    platform: "win32",
    focusExisting: false,
    preferredBrowser: "default",
    env: { SystemRoot: "D:\\CustomWin" },
    existsSync: (p) => p === "D:\\CustomWin\\explorer.exe",
    spawnFn: (cmd, args, opts) => {
      spawnCalls.push({ cmd, cwd: opts?.cwd });
      return { on() {}, unref() {} };
    },
    execFileFn: (_f, _a, opts, cb) => {
      const act = opts?.env?.AGY_DART_POPOUT_WIN_ACTION;
      cb(null, act === "configure" ? "CONFIG_OK_PINNED\r\n" : "NONE\r\n");
    }
  });
  assert.equal(openRes.ok, true);
  assert.equal(spawnCalls.length, 1);
  assert.equal(spawnCalls[0].cmd, "D:\\CustomWin\\explorer.exe");
  assert.equal(spawnCalls[0].cwd, os.tmpdir());
});

// =============================================================================
// M6 — Self-update URL normalization & repo prefix enforcement
// =============================================================================
test("v1.13.3-M6: self-update rejects path traversal, backslashes, encoded traversal & off-repo URLs in both version-check and version-update", async () => {
  const validSha = "a".repeat(64);
  const validUrl = `https://github.com/${REPO}/releases/download/v1.14.0/agy-dart-1.14.0.tgz`;
  assert.equal(isValidReleaseAssetUrl(validUrl), true);

  const maliciousUrls = [
    `https://github.com/${REPO}/releases/download/../../../../attacker/evil/releases/download/v1.0.0/agy-dart-1.14.0.tgz`,
    `https://github.com/${REPO}/releases/download/..\\..\\..\\..\\attacker\\evil\\agy-dart-1.14.0.tgz`,
    `https://github.com/${REPO}/releases/download/%2e%2e/%2e%2e/%2e%2e/%2e%2e/attacker/evil/agy-dart-1.14.0.tgz`,
    `https://github.com/${REPO}/releases/download/%252e%252e/%252e%252e/attacker/evil/agy-dart-1.14.0.tgz`,
    `https://github.com/${REPO}/releases/download/v1.14.0%2f..%2f..%2fevil/agy-dart-1.14.0.tgz`,
    `http://github.com/${REPO}/releases/download/v1.14.0/agy-dart-1.14.0.tgz`,
    `https://github.com:8443/${REPO}/releases/download/v1.14.0/agy-dart-1.14.0.tgz`,
    `https://user@github.com/${REPO}/releases/download/v1.14.0/agy-dart-1.14.0.tgz`,
    `https://evil.example/${REPO}/releases/download/v1.14.0/agy-dart-1.14.0.tgz`
  ];

  for (const badUrl of maliciousUrls) {
    assert.equal(isValidReleaseAssetUrl(badUrl), false, `must reject malicious URL: ${badUrl}`);
    assert.equal(
      selectReleasePackageAsset(
        [{ name: "agy-dart-1.14.0.tgz", browser_download_url: badUrl, digest: `sha256:${validSha}` }],
        "1.14.0"
      ),
      null,
      `selectReleasePackageAsset must reject: ${badUrl}`
    );
    const elig = evaluateAutoInstallEligibility({
      currentVersion: "1.13.3",
      release: {
        status: "update",
        latestVersion: "1.14.0",
        releaseTag: "v1.14.0",
        assetUrl: badUrl,
        assetSha256: validSha
      }
    });
    assert.equal(elig.eligible, false, `evaluateAutoInstallEligibility must reject: ${badUrl}`);
    assert.equal(elig.skipReason, "noVerifiedAsset");
  }

  // createPluginUpdater rejects tampered release.assetUrl BEFORE invoking download fetchImpl
  const tmp = makeTmpDir("agy-m6-");
  try {
    const pluginRoot = path.join(tmp, "plugins", "agy-dart");
    const sidecarDir = path.join(pluginRoot, "sidecars", "dashboard");
    fs.mkdirSync(sidecarDir, { recursive: true });
    fs.writeFileSync(path.join(pluginRoot, "plugin.json"), JSON.stringify({ name: "agy-dart", version: "1.13.3" }));
    fs.writeFileSync(path.join(sidecarDir, "sidecar.json"), JSON.stringify({ name: "dashboard" }));

    let fetchCalls = 0;
    const updater = createPluginUpdater({
      sidecarDirectory: sidecarDir,
      pluginsDirectory: path.join(tmp, "plugins"),
      checkVersion: async () => ({
        ok: true,
        status: "update",
        currentVersion: "1.13.3",
        latestVersion: "1.14.0",
        releaseTag: "v1.14.0",
        assetName: "agy-dart-1.14.0.tgz",
        assetUrl: maliciousUrls[0],
        assetSha256: validSha
      }),
      downloadOptions: {
        fetchImpl: async () => {
          fetchCalls += 1;
          throw new Error("should never fetch tampered URL");
        }
      }
    });

    const autoRes = await updater("1.14.0", { automatic: true });
    assert.equal(autoRes.ok, false);
    assert.equal(autoRes.reason, "noVerifiedAsset");
    assert.equal(fetchCalls, 0, "automatic update must NEVER fetch traversed URL");

    const manualRes = await updater("1.14.0", { automatic: false });
    assert.equal(manualRes.ok, false);
    assert.equal(manualRes.reason, "redirect");
    assert.equal(fetchCalls, 0, "manual update must NEVER fetch traversed URL");
  } finally {
    rmSafe(tmp);
  }
});

// =============================================================================
// H28-Sidecar — getRuntimeStore() under NODE_TEST_CONTEXT never pollutes real ~/.agy-dart/context.db
// =============================================================================
test("v1.13.3-H28-Sidecar: getRuntimeStore isolates DB under NODE_TEST_CONTEXT when AGY_DART_DB_PATH is unset", () => {
  const fakeHome = makeTmpDir("agy-h28-home-");
  const tmpCfgDir = makeTmpDir("agy-h28-cfg-");
  try {
    const fakeDotDir = path.join(fakeHome, ".agy-dart");
    fs.mkdirSync(fakeDotDir, { recursive: true });
    const fakeHomeDbPath = path.join(fakeDotDir, "context.db");
    const seedStore = new ContextModeStore({ dbPath: fakeHomeDbPath });
    seedStore.open();
    seedStore.setMeta("h28_seed", "untouched");
    seedStore.close();
    const statBefore = fs.statSync(fakeHomeDbPath);

    const childScript = `
      import assert from "node:assert/strict";
      import fs from "node:fs";
      import os from "node:os";
      import path from "node:path";
      import { resetConfigCache } from "./context/lib/config.js";
      import { closeRuntimeStore, registerSidecarRoutes } from "./sidecars/dashboard/server.mjs";

      assert.equal(path.resolve(os.homedir()), path.resolve(process.env.USERPROFILE));
      assert.ok(process.env.NODE_TEST_CONTEXT, "must run with NODE_TEST_CONTEXT");
      resetConfigCache();
      closeRuntimeStore();
      const routes = new Map();
      registerSidecarRoutes({
        api(route, handler, method) {
          routes.set(method + ":" + route, handler);
        }
      });
      const doctorRes = await routes.get("POST:/api/doctor")({});
      assert.ok(doctorRes && typeof doctorRes === "object");
      assert.notEqual(
        path.resolve(doctorRes.dbPath || ""),
        path.resolve(process.env.EXPECTED_HOME_DB),
        "runtime store dbPath must isolate away from HOME/.agy-dart/context.db under NODE_TEST_CONTEXT"
      );
      const cutoffRes = await routes.get("POST:/api/cutoff")({ scope: "global", cutoff: 16384 });
      assert.equal(cutoffRes.ok, true);
      closeRuntimeStore();
    `;
    const childEnv = {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      EXPECTED_HOME_DB: fakeHomeDbPath,
      AGY_DART_CONFIG_PATH: path.join(tmpCfgDir, "config.json"),
      NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT || "child-v8"
    };
    delete childEnv.AGY_DART_DB_PATH;

    const run = spawnSync(process.execPath, ["--input-type=module", "-e", childScript], {
      cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
      env: childEnv,
      encoding: "utf8",
      windowsHide: true,
      timeout: 15_000
    });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);

    const statAfter = fs.statSync(fakeHomeDbPath);
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs, "isolated ~/.agy-dart/context.db mtimeMs must remain untouched");
    assert.equal(statAfter.size, statBefore.size, "isolated ~/.agy-dart/context.db size must remain untouched");
  } finally {
    rmSafe(tmpCfgDir);
    rmSafe(fakeHome);
  }
});

test("Battle Mode branches remain primary through PreInvocation and Stop, including upgraded leases", (t) => {
  const dir = makeTmpDir();
  const dbPath = path.join(dir, "context.db");
  const store = new ContextModeStore({ dbPath });
  t.after(() => { store.close(); rmSafe(dir); });
  store.open();
  const payload = {
    conversationId: "duel-left", rootConversationId: "duel",
    metadata: { is_battle_mode_fork: true }, lastUserInput: "Compare these approaches",
    invocationNum: 0, terminationReason: "NO_TOOL_CALL", cwd: dir
  };
  writeWatchdogLease(store, {
    conversationId: payload.conversationId, rootSessionId: "duel", isSubagent: true,
    phase: WATCHDOG_PHASES.IDLE, subphase: "stopped", updatedTs: Date.now() - 1_000
  });
  const env = {
    ...process.env, AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: path.join(dir, "config.json"),
    AGY_DART_SUMMARY_DB_PATH: path.join(dir, "summary.db"), AGY_DART_STALL_WATCHDOG: "1",
    ANTIGRAVITY_SUBAGENT: "", ANTIGRAVITY_SWARM_WORKER: "", ANTIGRAVITY_PARENT_CONVERSATION_ID: ""
  };
  for (const [id, parent, worker] of [
    ["duel-left", "", false], ["duel-child", "duel-left", true], ["duel-worker", "", true]
  ]) {
    for (const [hook, event] of [["pre-invocation", "PreInvocation"], ["stop", "Stop"]]) {
      const script = fileURLToPath(new URL(`../hooks/${hook}.mjs`, import.meta.url));
      const run = spawnSync(process.execPath, [script], {
        env, encoding: "utf8", windowsHide: true,
        input: JSON.stringify({
          ...payload, conversationId: id, parentConversationId: parent,
          ...(hook === "pre-invocation" && worker ? { isSubagent: true } : {})
        })
      });
      assert.equal(run.status, 0, run.stderr);
      const lease = readWatchdogLease(store, id);
      assert.equal(lease?.hookEvent, event);
      assert.equal(lease.isSubagent, worker);
      assert.equal(lease.rootSessionId, worker ? parent || "duel" : id);
    }
  }
});

test("two Watchdogs sharing SQLite claim one remote alert, retry failures and recover abandoned claims", async (t) => {
  const dir = makeTmpDir();
  const dbPath = path.join(dir, "context.db");
  const stores = [new ContextModeStore({ dbPath }), new ContextModeStore({ dbPath })];
  t.after(() => { for (const store of stores) store.close(); rmSafe(dir); });
  let now = Date.now();
  const sends = [];
  const monitors = stores.map((store) => {
    const monitor = new WatchdogMonitor({ getStore: () => store, nowFn: () => now });
    monitor.emitRemoteAlert = () => new Promise((resolve) => sends.push(resolve));
    return monitor;
  });
  const lease = {
    conversationId: "main-demo", rootSessionId: "main-demo", phase: WATCHDOG_PHASES.LLM_INFLIGHT,
    watermark: "critical", updatedTs: now, convTitle: "Example", contextTokens: 180000, windowTokens: 200000
  };
  const poll = (index) => monitors[index]._evaluateWatermarkNotifications(stores[index], [lease], {
    nowWallMs: now, sleepJumpMs: 0, remoteCfg: { enabled: true, configured: true, events: ["watermark_critical"] }
  });
  writeWatchdogLease(stores[0], lease);
  poll(0);
  poll(1);
  await flushMicrotasks();
  assert.equal(sends.length, 1);
  sends[0]({ ok: false });
  await flushMicrotasks();
  poll(1);
  await flushMicrotasks();
  assert.equal(sends.length, 2, "failed sender released the claim");

  // Simulate the second process exiting mid-send. After expiry its late reply cannot steal the new claim.
  now += 46_000;
  poll(0);
  await flushMicrotasks();
  assert.equal(sends.length, 3);
  sends[1]({ ok: true });
  await flushMicrotasks();
  const key = "cache_alert:main-demo:wm_remote";
  assert.equal(stores[1].getTimedMeta(key), null);
  sends[2]({ ok: true });
  await flushMicrotasks();
  poll(1);
  await flushMicrotasks();
  assert.equal(stores[1].getTimedMeta(key), "critical");
  assert.equal(sends.length, 3);
});
