import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { ContextModeStore } from "../context/lib/store.js";
import { createSummaryDbReader } from "../context/lib/store/settings-maintenance.js";
import {
  clearConversationSummaryCache,
  getConversationSummaryCacheStats,
  lookupConversationSummary
} from "../context/lib/watchdog-summaries.js";
import {
  listWatchdogLeases,
  readWatchdogLease,
  recordHookLeaseTransition,
  WATCHDOG_PHASES,
  WatchdogMonitor,
  writeWatchdogLease
} from "../context/lib/watchdog.js";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initSummaryDbNoArchivedCol(dbPath, { ftsTable = "fts5" } = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      workspace_uris TEXT NOT NULL DEFAULT '[]',
      parent_conversation_id TEXT NOT NULL DEFAULT '',
      nesting_depth INTEGER NOT NULL DEFAULT 0,
      agent_name TEXT NOT NULL DEFAULT '',
      killed INTEGER NOT NULL DEFAULT 0,
      last_user_input_time TEXT NOT NULL DEFAULT ''
    );
  `);
  if (ftsTable === "fts5") {
    db.exec(`
      CREATE VIRTUAL TABLE conversations_fts USING fts5(
        conversation_id UNINDEXED,
        archived UNINDEXED,
        title,
        user_body
      );
    `);
  } else {
    db.exec(`
      CREATE TABLE conversations_fts (
        conversation_id TEXT,
        archived TEXT
      );
    `);
  }
  return db;
}

test("v1.22.16-1: lookupConversationSummary caches FTS archived IDs once per DB snapshot, honors skipArchived without cache poisoning, and refreshes on WAL/lock recovery", (t) => {
  const tmpDir = makeTempDir("agy-v12216-fts-");
  const agRoot = path.join(tmpDir, ".gemini", "antigravity");
  const annDir = path.join(agRoot, "annotations");
  fs.mkdirSync(annDir, { recursive: true });
  const sumDbPath = path.join(agRoot, "conversation_summaries.db");

  t.after(() => {
    clearConversationSummaryCache();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const db = initSummaryDbNoArchivedCol(sumDbPath, { ftsTable: "fts5" });
  const insSum = db.prepare(
    "INSERT INTO conversation_summaries (conversation_id, title, workspace_uris, killed) VALUES (?, ?, ?, ?)"
  );
  const insFts = db.prepare(
    "INSERT INTO conversations_fts (conversation_id, archived, title, user_body) VALUES (?, ?, ?, ?)"
  );
  db.exec("BEGIN");
  for (let i = 0; i < 40; i += 1) {
    const cid = `conv-fts-${String(i).padStart(3, "0")}`;
    insSum.run(cid, `Chat ${i}`, "[]", 0);
    const archivedVal = i === 5 ? 1 : i === 12 ? "true" : i === 25 ? 2 : 0;
    insFts.run(cid, archivedVal, `Chat ${i}`, `body text ${i}`);
  }
  db.exec("COMMIT");

  // (a) skipArchived:true performs ZERO conversations_fts queries
  clearConversationSummaryCache();
  const skipRes = lookupConversationSummary("conv-fts-005", {
    summaryDbPath: sumDbPath,
    allowDefaultDb: false,
    checkSubagent: true,
    skipArchived: true
  });
  assert.equal(skipRes.found, true);
  assert.equal(skipRes.title, "Chat 5");
  assert.equal(
    getConversationSummaryCacheStats().ftsQueryCount,
    0,
    "skipArchived:true must not query conversations_fts"
  );

  // (b) Subsequent archive-aware lookup MUST upgrade the cached entry instead of returning stale archived:false
  const upgradedRes = lookupConversationSummary("conv-fts-005", {
    summaryDbPath: sumDbPath,
    allowDefaultDb: false,
    checkArchived: true
  });
  assert.equal(upgradedRes.found, true);
  assert.equal(upgradedRes.archived, true, "archive-aware lookup must upgrade prior skipArchived cache entry");
  assert.equal(getConversationSummaryCacheStats().ftsQueryCount, 1);

  // (c) Looking up 39 more distinct conversations reuses the single cached FTS archived Set (still 1 FTS query total)
  for (let i = 0; i < 40; i += 1) {
    const cid = `conv-fts-${String(i).padStart(3, "0")}`;
    const res = lookupConversationSummary(cid, {
      summaryDbPath: sumDbPath,
      allowDefaultDb: false
    });
    const expectArchived = i === 5 || i === 12 || i === 25;
    assert.equal(res.archived, expectArchived, `archived mismatch for ${cid}`);
  }
  assert.equal(
    getConversationSummaryCacheStats().ftsQueryCount,
    1,
    "40 distinct lookups on an unchanged DB must scan conversations_fts at most once"
  );

  // (d) Mutating conversations_fts via WAL invalidates the cached FTS set on next lookup
  db.prepare("INSERT INTO conversations_fts (conversation_id, archived, title, user_body) VALUES (?, ?, ?, ?)").run(
    "conv-fts-030",
    1,
    "Chat 30",
    "archived now"
  );
  const afterWal = lookupConversationSummary("conv-fts-030", {
    summaryDbPath: sumDbPath,
    allowDefaultDb: false,
    checkArchived: true
  });
  assert.equal(afterWal.archived, true, "WAL update must refresh cached FTS archived set");
  assert.equal(getConversationSummaryCacheStats().ftsQueryCount, 2);

  // (e) Transient SQLITE_BUSY during FTS load must NOT poison the FTS archived set cache
  // (Use rollback-journal DB so BEGIN EXCLUSIVE blocks concurrent read-only connections.)
  db.close();
  const lockDbPath = path.join(agRoot, "lock-test.db");
  const lockDb = new DatabaseSync(lockDbPath);
  lockDb.exec(`
    CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, workspace_uris TEXT);
    CREATE TABLE conversations_fts (conversation_id TEXT, archived INTEGER);
  `);
  lockDb.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?)").run("conv-lock-1", "Locked", "[]");
  lockDb.prepare("INSERT INTO conversations_fts VALUES (?, ?)").run("conv-lock-1", 1);

  clearConversationSummaryCache();
  lockDb.exec("BEGIN EXCLUSIVE");
  try {
    const lockedRes = lookupConversationSummary("conv-lock-1", {
      summaryDbPath: lockDbPath,
      allowDefaultDb: false,
      maxWaitMs: 30
    });
    assert.equal(lockedRes.found, false);
    assert.equal(lockedRes.archived, false);
  } finally {
    lockDb.exec("ROLLBACK");
  }
  const recoveredRes = lookupConversationSummary("conv-lock-1", {
    summaryDbPath: lockDbPath,
    allowDefaultDb: false
  });
  assert.equal(recoveredRes.found, true);
  assert.equal(recoveredRes.archived, true, "Transient SQLITE_BUSY must not poison FTS archived set cache");
  lockDb.close();
});

test("v1.22.16-2: createSummaryDbReader reuses a single conversations_fts query across bulk lookups", (t) => {
  const tmpDir = makeTempDir("agy-v12216-reader-");
  const agRoot = path.join(tmpDir, ".gemini", "antigravity");
  fs.mkdirSync(agRoot, { recursive: true });
  const sumDbPath = path.join(agRoot, "conversation_summaries.db");
  const prevEnv = process.env.AGY_DART_SUMMARY_DB_PATH;
  process.env.AGY_DART_SUMMARY_DB_PATH = sumDbPath;

  t.after(() => {
    if (prevEnv === undefined) delete process.env.AGY_DART_SUMMARY_DB_PATH;
    else process.env.AGY_DART_SUMMARY_DB_PATH = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const db = initSummaryDbNoArchivedCol(sumDbPath, { ftsTable: "fts5" });
  const insSum = db.prepare(
    "INSERT INTO conversation_summaries (conversation_id, title, workspace_uris, killed) VALUES (?, ?, ?, ?)"
  );
  const insFts = db.prepare(
    "INSERT INTO conversations_fts (conversation_id, archived, title, user_body) VALUES (?, ?, ?, ?)"
  );
  db.exec("BEGIN");
  for (let i = 0; i < 50; i += 1) {
    const cid = `reader-conv-${String(i).padStart(3, "0")}`;
    insSum.run(cid, `Title ${i}`, "[]", 0);
    insFts.run(cid, i % 10 === 0 ? 1 : 0, `Title ${i}`, `body ${i}`);
  }
  db.exec("COMMIT");
  db.close();

  let ftsPrepareCount = 0;
  class CountingDatabaseSync extends DatabaseSync {
    prepare(sql) {
      if (/\bFROM\s+conversations_fts\b/i.test(String(sql))) {
        ftsPrepareCount += 1;
      }
      return super.prepare(sql);
    }
  }

  const reader = createSummaryDbReader(CountingDatabaseSync, {
    allowDefaultDb: false,
    maxLookups: 100,
    maxScanMs: 5000
  });
  try {
    for (let i = 0; i < 50; i += 1) {
      const cid = `reader-conv-${String(i).padStart(3, "0")}`;
      const res = reader.lookup(cid);
      assert.equal(res.archived, i % 10 === 0, `archived mismatch for ${cid}`);
    }
    assert.equal(ftsPrepareCount, 1, "createSummaryDbReader must scan conversations_fts at most once per handle");
  } finally {
    reader.close();
  }
});

test("v1.22.16-3: WatchdogMonitor with 650 IDLE leases does not thrash _subagentIdentityCache and passes skipArchived:true", (t) => {
  const tmpDir = makeTempDir("agy-v12216-thrash-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  t.after(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  let nowMs = 1_800_000_000_000;
  // Seed 650 recent IDLE/stopped leases (> old 512 cache cap, < 30m overflow age so all stay in tick)
  for (let i = 0; i < 650; i += 1) {
    writeWatchdogLease(store, {
      conversationId: `conv-batch-${String(i).padStart(4, "0")}`,
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      isSubagent: false,
      updatedTs: nowMs - 60_000 - i * 100,
      lastHeartbeatTs: nowMs - 60_000 - i * 100,
      phaseChangedTs: nowMs - 60_000 - i * 100
    });
  }

  let lookupCalls = 0;
  let nonSkipArchivedCalls = 0;
  const monitor = new WatchdogMonitor({
    getStore: () => store,
    nowFn: () => nowMs,
    getConfig: () => ({
      stallWatchdog: true,
      watchdogDesktopNotify: false,
      ttlDesktopNotify: false,
      ttlKeepalive: false,
      watermarkDesktopNotify: false
    }),
    lookupSummaryFn: (cid, opts = {}) => {
      lookupCalls += 1;
      if (opts.skipArchived !== true) nonSkipArchivedCalls += 1;
      return {
        found: true,
        title: `Batch ${cid}`,
        cwd: tmpDir,
        isSubagent: false,
        killed: false,
        archived: false,
        parentConversationId: "",
        nestingDepth: 0,
        agentName: "",
        lastUserInputMs: 0
      };
    }
  });

  monitor.tick();
  const afterTick1 = lookupCalls;
  assert.equal(afterTick1, 650, `First tick should resolve each of 650 leases once, got ${afterTick1}`);
  assert.equal(nonSkipArchivedCalls, 0, "Subagent identity lookups must pass skipArchived:true");
  assert.equal(monitor._subagentIdentityCache.size, 650, "_subagentIdentityCache must retain all 650 entries without thrashing");

  nowMs += 5000;
  monitor.tick();
  nowMs += 5000;
  monitor.tick();
  assert.equal(
    lookupCalls,
    afterTick1,
    `Subsequent ticks must hit _subagentIdentityCache with 0 re-queries, got ${lookupCalls - afterTick1} extra calls`
  );
});

test("v1.22.16-4: _pruneExpiredIdleLeases and cleanupStaleLeasesOnStartup cap old IDLE overflow while protecting active, bg_pending, recent, and concurrently resumed leases", (t) => {
  const tmpDir = makeTempDir("agy-v12216-prune-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  t.after(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const now = 1_800_000_000_000;
  // 3 active leases
  for (let i = 0; i < 3; i += 1) {
    writeWatchdogLease(store, {
      conversationId: `active-${i}`,
      phase: WATCHDOG_PHASES.LLM_INFLIGHT,
      subphase: "normal",
      updatedTs: now - 5_000
    });
  }
  // 2 stopped_bg_pending leases (2h old)
  for (let i = 0; i < 2; i += 1) {
    writeWatchdogLease(store, {
      conversationId: `bg-pending-${i}`,
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped_bg_pending",
      updatedTs: now - 2 * 60 * 60_000
    });
  }
  // 20 recent IDLE leases (10m old, protected by 30m grace window)
  for (let i = 0; i < 20; i += 1) {
    writeWatchdogLease(store, {
      conversationId: `recent-idle-${String(i).padStart(2, "0")}`,
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: now - 10 * 60_000 - i * 1000
    });
  }
  // 320 older IDLE leases (1h..10h old, < 24h retention)
  for (let i = 0; i < 320; i += 1) {
    writeWatchdogLease(store, {
      conversationId: `old-idle-${String(i).padStart(3, "0")}`,
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: now - 60 * 60_000 - i * 60_000
    });
  }

  const snapshot = listWatchdogLeases(store);
  // Simulate concurrent resume on the very oldest IDLE lease before prune runs
  writeWatchdogLease(store, {
    conversationId: "old-idle-319",
    phase: WATCHDOG_PHASES.TOOL_RUNNING,
    subphase: "sync_cmd",
    updatedTs: now - 1000
  });

  const monitor = new WatchdogMonitor({ getStore: () => store, nowFn: () => now });
  const kept = monitor._pruneExpiredIdleLeases(store, snapshot, now);
  const keptIds = new Set(kept.map((l) => l.conversationId));

  // Active, bg_pending, recent (<30m), and concurrently resumed leases must ALL survive
  for (let i = 0; i < 3; i += 1) assert.ok(keptIds.has(`active-${i}`), `active-${i} must be kept`);
  for (let i = 0; i < 2; i += 1) assert.ok(keptIds.has(`bg-pending-${i}`), `bg-pending-${i} must be kept`);
  for (let i = 0; i < 20; i += 1) {
    assert.ok(keptIds.has(`recent-idle-${String(i).padStart(2, "0")}`), `recent-idle-${i} must be kept`);
  }
  assert.ok(keptIds.has("old-idle-319"), "Concurrently resumed overflow lease must survive CAS prune");
  assert.equal(readWatchdogLease(store, "old-idle-319")?.phase, WATCHDOG_PHASES.TOOL_RUNNING);

  // Newest 256 IDLE leases (20 recent + 236 newest old-idle: 000..235) kept; older overflow (236..318 = 83) pruned
  assert.ok(keptIds.has("old-idle-000"), "Newest old-idle must be kept");
  assert.ok(keptIds.has("old-idle-235"), "256th newest IDLE lease must be kept");
  assert.ok(!keptIds.has("old-idle-236"), "257th oldest (>30m) IDLE lease must be pruned");
  assert.equal(readWatchdogLease(store, "old-idle-236"), null);
  assert.equal(readWatchdogLease(store, "old-idle-318"), null);

  // Startup cleanup enforces the same cap
  for (let i = 0; i < 60; i += 1) {
    writeWatchdogLease(store, {
      conversationId: `boot-old-${String(i).padStart(2, "0")}`,
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: now - 12 * 60 * 60_000 - i * 60_000
    });
  }
  const startupRes = monitor.cleanupStaleLeasesOnStartup(now);
  assert.ok(startupRes.deleted >= 60, `cleanupStaleLeasesOnStartup must prune overflow idle leases, deleted=${startupRes.deleted}`);
  assert.equal(readWatchdogLease(store, "boot-old-59"), null);
});

test("v1.22.16-5: recordHookLeaseTransition passes skipArchived:true to lookupSummaryFn", (t) => {
  const tmpDir = makeTempDir("agy-v12216-hook-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  t.after(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  let seenOpts = null;
  recordHookLeaseTransition(
    store,
    "PreInvocation",
    {
      conversation_id: "conv-hook-skip-arch"
    },
    {
      lookupSummary: true,
      allowDefaultDb: false,
      lookupSummaryFn: (_cid, opts) => {
        seenOpts = opts;
        return { found: true, title: "Hook Chat", cwd: tmpDir, isSubagent: false };
      }
    }
  );
  assert.ok(seenOpts, "lookupSummaryFn should have been invoked");
  assert.equal(seenOpts.skipArchived, true, "Hook summary lookup must pass skipArchived:true");
});
