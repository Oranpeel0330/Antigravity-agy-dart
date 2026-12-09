import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  acquireMemoryLock,
  applyConsolidatedMemory,
  resolveMemoryRoot,
  updateMemoryFileWithCas
} from "../context/lib/memory-bank.js";
import { ContextModeStore } from "../context/lib/store.js";

function makeTmpDir(prefix = "agy-v12114-w2-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

function walSize(dbPath) {
  return fs.existsSync(`${dbPath}-wal`) ? fs.statSync(`${dbPath}-wal`).size : 0;
}

// =============================================================================
// 1. store/fts.js: batch accessed_ts updates into a single statement on reads
// =============================================================================
test("v1.21.14-w2-1: search() batches deduplicated accessed_ts updates into 1 UPDATE and getChunkWindow() skips out-of-range writes", (t) => {
  const tmpDir = makeTmpDir("agy-w2-touch-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "fts-batch.db") });
  store.open();
  t.after(() => {
    store.close();
    cleanDir(tmpDir);
  });

  const oldTs = Date.now() - 120_000;
  const matchedIds = [];
  for (let i = 0; i < 8; i++) {
    const pad = `padding_${i}_`.repeat(350);
    const res = store.indexContent({
      sessionId: "s-batch",
      worktree: tmpDir,
      label: `doc-${i}.md`,
      content: `## Part A\nBatchTouchNeedle shared keyword doc ${i}\n${pad}\n\n## Part B\nBatchTouchNeedle second chunk ${i}\n`
    });
    matchedIds.push(res.sourceId);
  }
  const untouched = store.indexContent({
    sessionId: "s-batch",
    worktree: tmpDir,
    label: "unrelated.md",
    content: "CompletelyDifferentTopic9999"
  });
  store.db.prepare("UPDATE sources SET accessed_ts = ?").run(oldTs);

  const touchUpdates = [];
  const origPrepare = store.db.prepare.bind(store.db);
  store.db.prepare = (sql) => {
    const stmt = origPrepare(sql);
    if (/^\s*UPDATE\s+sources\s+SET\s+accessed_ts\s*=/i.test(sql)) {
      const origRun = stmt.run.bind(stmt);
      stmt.run = (...args) => {
        touchUpdates.push({ sql: sql.trim(), args });
        return origRun(...args);
      };
    }
    return stmt;
  };

  // Multi-source search returning >10 hits across 8 distinct sources MUST issue exactly 1 batched UPDATE
  const searchRes = store.search({
    queries: ["BatchTouchNeedle"],
    sessionId: "s-batch",
    worktree: tmpDir,
    limit: 20
  });
  assert.ok(searchRes.returned >= 8, `Expected >= 8 hits, got ${searchRes.returned}`);
  assert.equal(
    touchUpdates.length,
    1,
    `Expected exactly 1 batched UPDATE for accessed_ts, got ${touchUpdates.length}`
  );
  assert.match(touchUpdates[0].sql, /WHERE\s+id\s+IN\s*\(/i);

  for (const id of matchedIds) {
    const row = origPrepare("SELECT accessed_ts FROM sources WHERE id = ?").get(id);
    assert.ok(row.accessed_ts > oldTs, `Matched source ${id} must have refreshed accessed_ts`);
  }
  const untouchedRow = origPrepare("SELECT accessed_ts FROM sources WHERE id = ?").get(untouched.sourceId);
  assert.equal(untouchedRow.accessed_ts, oldTs, "Unmatched source accessed_ts must stay unchanged");

  // getChunkWindow() out-of-range ord must NOT touch accessed_ts
  store.db.prepare = origPrepare;
  origPrepare("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(oldTs, matchedIds[0]);
  touchUpdates.length = 0;
  store.db.prepare = (sql) => {
    const stmt = origPrepare(sql);
    if (/^\s*UPDATE\s+sources\s+SET\s+accessed_ts\s*=/i.test(sql)) {
      const origRun = stmt.run.bind(stmt);
      stmt.run = (...args) => {
        touchUpdates.push({ sql: sql.trim(), args });
        return origRun(...args);
      };
    }
    return stmt;
  };

  const oob = store.getChunkWindow({ sourceId: matchedIds[0], ord: 99, sessionId: "s-batch", worktree: tmpDir });
  assert.deepEqual(oob.chunks, []);
  assert.equal(touchUpdates.length, 0, "Out-of-range chunk window must not issue accessed_ts UPDATE");

  const validWin = store.getChunkWindow({ sourceId: matchedIds[0], ord: 0, sessionId: "s-batch", worktree: tmpDir });
  assert.equal(validWin.chunks.length, 1);
  assert.equal(touchUpdates.length, 1, "Valid chunk window must issue 1 accessed_ts UPDATE");
  const winRow = origPrepare("SELECT accessed_ts FROM sources WHERE id = ?").get(matchedIds[0]);
  assert.ok(winRow.accessed_ts > oldTs);
});

// =============================================================================
// 2a. store/settings-maintenance.js: maybeAutoVacuum skips last_vacuum_ts on busy WAL checkpoint
// =============================================================================
test("v1.21.14-w2-2a: maybeAutoVacuum skips last_vacuum_ts when WAL checkpoint is busy and leaves 0B WAL when unblocked", (t) => {
  const tmpDir = makeTmpDir("agy-w2-vac-");
  const dbPath = path.join(tmpDir, "vac-order.db");
  const store = new ContextModeStore({ dbPath, busyTimeoutMs: 120 });
  store.open();
  let reader = null;
  t.after(() => {
    try {
      reader?.exec("COMMIT;");
    } catch {}
    try {
      reader?.close();
    } catch {}
    try {
      store.close();
    } catch {}
    cleanDir(tmpDir);
  });

  // Seed >2.5 MiB reclaimable freelist so maybeAutoVacuum triggers VACUUM
  const insEv = store.db.prepare(
    "INSERT INTO events(session_id, worktree, agent, kind, body, created_at) VALUES (?, ?, 'a', 'k', ?, ?)"
  );
  const nowIso = new Date().toISOString();
  store._withWriteTx(() => {
    insEv.run("keep", tmpDir, "K".repeat(1024 * 1024), nowIso);
    for (let i = 0; i < 14; i++) {
      insEv.run("drop", tmpDir, "D".repeat(200 * 1024), nowIso);
    }
  });
  store.db.prepare("DELETE FROM events WHERE session_id = 'drop'").run();

  // Hold an active WAL read snapshot so PRAGMA wal_checkpoint(TRUNCATE) returns busy
  reader = new DatabaseSync(dbPath);
  reader.exec("BEGIN;");
  reader.prepare("SELECT COUNT(*) AS c FROM events").get();

  const busyRes = store.maybeAutoVacuum();
  assert.equal(busyRes.ok, true);
  assert.equal(busyRes.vacuumed, true);
  assert.equal(busyRes.checkpointStatus, "busy");
  assert.equal(
    store.getMeta("last_vacuum_ts", null),
    null,
    "maybeAutoVacuum must NOT record last_vacuum_ts when WAL checkpoint returns busy"
  );

  // Direct _vacuumAndTruncate({ skipTimestampOnBusyCheckpoint: true }) also preserves prior timestamp on busy
  store.setMeta("last_vacuum_ts", "12345");
  const directBusy = store._vacuumAndTruncate({ recordTimestamp: true, skipTimestampOnBusyCheckpoint: true });
  assert.equal(directBusy.vacuumed, true);
  assert.equal(directBusy.checkpointStatus, "busy");
  assert.equal(store.getMeta("last_vacuum_ts", null), "12345");

  // Release reader: subsequent forced maybeAutoVacuum completes, records last_vacuum_ts, and truncates WAL to 0 B
  reader.exec("COMMIT;");
  reader.close();
  reader = null;

  const cleanRes = store.maybeAutoVacuum({ force: true });
  assert.equal(cleanRes.ok, true);
  assert.equal(cleanRes.vacuumed, true);
  assert.equal(cleanRes.checkpointStatus, "completed");
  assert.ok(Number(store.getMeta("last_vacuum_ts", "0")) > 12345, "Completed checkpoint must record last_vacuum_ts");
  assert.equal(walSize(dbPath), 0, "Second WAL truncate after recording last_vacuum_ts must leave WAL at 0 B");
});

// =============================================================================
// 2b. store/schema.js: independent PRAGMA try/catch blocks in initSchema
// =============================================================================
test("v1.21.14-w2-2b: transient SQLITE_BUSY on PRAGMA journal_mode = WAL does not skip synchronous=NORMAL or wal_autocheckpoint=250", (t) => {
  const tmpDir = makeTmpDir("agy-w2-pragma-");
  const dbPath = path.join(tmpDir, "pragma.db");
  const store = new ContextModeStore({ dbPath, busyTimeoutMs: 120 });
  store.open();
  t.after(() => {
    store.close();
    cleanDir(tmpDir);
  });

  // Reset synchronous & wal_autocheckpoint to non-target values so we prove initSchema re-applies them
  store.db.exec("PRAGMA synchronous = FULL;");
  store.db.exec("PRAGMA wal_autocheckpoint = 1000;");

  const seenPragmas = [];
  const origExec = store.db.exec.bind(store.db);
  const origPrepare = store.db.prepare.bind(store.db);

  store.db.prepare = (sql) => {
    if (/^\s*PRAGMA\s+journal_mode\s*$/i.test(sql)) {
      return { get: () => ({ journal_mode: "delete" }) };
    }
    return origPrepare(sql);
  };
  store.db.exec = (sql) => {
    const s = String(sql);
    if (/^\s*PRAGMA\b/i.test(s)) {
      seenPragmas.push(s.trim());
    }
    if (/PRAGMA\s+journal_mode\s*=\s*WAL/i.test(s)) {
      const busyErr = new Error("database is locked");
      busyErr.code = "ERR_SQLITE_ERROR";
      throw busyErr;
    }
    return origExec(sql);
  };

  store.initSchema();
  store.db.exec = origExec;
  store.db.prepare = origPrepare;

  assert.ok(
    seenPragmas.some((p) => /PRAGMA\s+synchronous\s*=\s*NORMAL/i.test(p)),
    `PRAGMA synchronous = NORMAL must run even after journal_mode busy error: ${JSON.stringify(seenPragmas)}`
  );
  assert.ok(
    seenPragmas.some((p) => /PRAGMA\s+wal_autocheckpoint\s*=\s*250/i.test(p)),
    `PRAGMA wal_autocheckpoint = 250 must run even after journal_mode busy error: ${JSON.stringify(seenPragmas)}`
  );
  assert.equal(Number(store.db.prepare("PRAGMA synchronous").get().synchronous), 1);
  assert.equal(Number(store.db.prepare("PRAGMA wal_autocheckpoint").get().wal_autocheckpoint), 250);
});

// =============================================================================
// 3a. memory-bank.js: reclaim-lock ownerToken check prevents deleting live peer guard
// =============================================================================
test("v1.21.14-w2-3a: acquireMemoryLock verifies ownerToken before unlinking .memory.lock.reclaim.lock and handles stale/fresh guards safely", (t) => {
  const tmpDir = makeTmpDir("agy-w2-reclaim-");
  const lockPath = path.join(tmpDir, ".memory.lock");
  const reclaimGuardPath = path.join(tmpDir, ".memory.lock.reclaim.lock");
  t.after(() => cleanDir(tmpDir));

  // 1. Delayed Process A wakes up after Process B already owns .memory.lock.reclaim.lock:
  //    Process A's finally block MUST verify ownerToken and MUST NOT unlink Process B's live guard.
  const now = Date.now();
  const staleTs = now - 120_000;
  fs.writeFileSync(
    lockPath,
    JSON.stringify({ pid: 999991, token: "dead-owner-1", acquiredAt: staleTs }),
    "utf8"
  );

  let isPidAliveCalls = 0;
  let injectedLiveGuard = false;
  const lockA = acquireMemoryLock(tmpDir, {
    timeoutMs: 250,
    staleLockMs: 15_000,
    stalePidGraceMs: 1000,
    isPidAliveFn: () => {
      isPidAliveCalls += 1;
      // 1st call is pre-reclaim check; 2nd call is INSIDE try/finally after Process A acquired reclaimGuardPath!
      if (isPidAliveCalls === 2 && fs.existsSync(reclaimGuardPath)) {
        // Simulate a slow Process A whose reclaim guard was taken over by live Process B
        fs.writeFileSync(
          reclaimGuardPath,
          JSON.stringify({ pid: process.pid, token: "live-peer-guard-token-B", acquiredAt: Date.now() }),
          "utf8"
        );
        injectedLiveGuard = true;
      }
      return false;
    }
  });
  assert.ok(lockA, "Process A should still acquire the reclaimed main lock");
  lockA.release();
  assert.equal(injectedLiveGuard, true, "Test hook must have replaced reclaim guard mid-reclaim");
  assert.equal(
    fs.existsSync(reclaimGuardPath),
    true,
    "Delayed Process A MUST NOT unlink a reclaim guard now owned by Process B"
  );
  const survivingGuard = JSON.parse(fs.readFileSync(reclaimGuardPath, "utf8"));
  assert.equal(survivingGuard.token, "live-peer-guard-token-B");

  // 2. Fresh live reclaim guard owned by Process B blocks another reclaimer from stealing the main lock
  fs.writeFileSync(
    lockPath,
    JSON.stringify({ pid: 999992, token: "dead-owner-2", acquiredAt: staleTs }),
    "utf8"
  );
  const blocked = acquireMemoryLock(tmpDir, {
    timeoutMs: 80,
    staleLockMs: 15_000,
    stalePidGraceMs: 1000,
    isPidAliveFn: () => false
  });
  assert.equal(blocked, null, "Active live reclaim guard must prevent concurrent reclaim");
  assert.equal(JSON.parse(fs.readFileSync(reclaimGuardPath, "utf8")).token, "live-peer-guard-token-B");

  // 3. Stale reclaim guard (>= 5s old) IS safely evicted and main lock is cleanly acquired with zero leftover guard files
  const expiredGuardTs = now - 30_000;
  fs.writeFileSync(
    reclaimGuardPath,
    JSON.stringify({ pid: 999993, token: "stale-guard-C", acquiredAt: expiredGuardTs }),
    "utf8"
  );
  const oldDate = new Date(expiredGuardTs);
  fs.utimesSync(reclaimGuardPath, oldDate, oldDate);

  const lockC = acquireMemoryLock(tmpDir, {
    timeoutMs: 300,
    staleLockMs: 15_000,
    stalePidGraceMs: 1000,
    isPidAliveFn: () => false
  });
  assert.ok(lockC, "Stale reclaim guard must be safely evicted so dead lock can be reclaimed");
  lockC.release();
  assert.equal(fs.existsSync(reclaimGuardPath), false, "Own reclaim guard must be cleaned up after reclaim");
  const leftoverStale = fs.readdirSync(tmpDir).filter((f) => f.includes(".reclaim."));
  assert.deepEqual(leftoverStale, [], "No temporary .reclaim.* files should remain");
});

// =============================================================================
// 3b. memory-bank.js: applyConsolidatedMemory holds ONE single .memory.lock session
// =============================================================================
test("v1.21.14-w2-3b: applyConsolidatedMemory holds a single .memory.lock session across topic write, retirements, and MEMORY.md rebuild", (t) => {
  const tmpDir = makeTmpDir("agy-w2-consolidate-");
  const wsDir = path.join(tmpDir, "workspace");
  const memDir = path.join(tmpDir, "memory-root");
  fs.mkdirSync(wsDir, { recursive: true });
  t.after(() => cleanDir(tmpDir));

  const paths = resolveMemoryRoot(wsDir, { memoryDir: memDir });
  fs.mkdirSync(paths.topicsDir, { recursive: true });

  // Seed initial main topic + 2 legacy topics to be retired
  const seedMain = updateMemoryFileWithCas(
    path.join(paths.topicsDir, "architecture.md"),
    () => ({
      changed: true,
      body: "## Architecture Notes\n- Initial architecture baseline for workspace `context/lib/store.js`.\n"
    }),
    { memoryRoot: paths.memoryRoot, workspaceSlug: paths.workspaceSlug, workspaceHash: paths.workspaceHash }
  );
  assert.equal(seedMain.ok, true);

  for (const oldSlug of ["legacy-alpha", "legacy-beta"]) {
    const r = updateMemoryFileWithCas(
      path.join(paths.topicsDir, `${oldSlug}.md`),
      () => ({
        changed: true,
        body: `## ${oldSlug}\n- Legacy observation to be merged into architecture.\n`
      }),
      { memoryRoot: paths.memoryRoot, workspaceSlug: paths.workspaceSlug, workspaceHash: paths.workspaceHash }
    );
    assert.equal(r.ok, true);
  }

  // Spy on fs.openSync to count how many times `.memory.lock` is opened with "wx"
  const lockPathNorm = path.resolve(paths.memoryRoot, ".memory.lock").toLowerCase();
  let lockOpenCount = 0;
  const origOpenSync = fs.openSync;
  fs.openSync = function wrappedOpenSync(filePath, flags, mode) {
    if (flags === "wx" && path.resolve(String(filePath)).toLowerCase() === lockPathNorm) {
      lockOpenCount += 1;
    }
    return origOpenSync.call(this, filePath, flags, mode);
  };

  let res;
  try {
    res = applyConsolidatedMemory({
      workspaceDir: wsDir,
      memoryDir: memDir,
      topic: "architecture",
      expectedRev: seedMain.rev,
      retireTopics: ["legacy-alpha", "legacy-beta"],
      content: [
        "## Architecture Notes",
        "- Unified `context/lib/store.js` WAL + FTS5 design with batched `accessed_ts` updates and single-lock consolidation.",
        "- Retired `legacy-alpha` and `legacy-beta` after merging verified workspace constraints."
      ].join("\n")
    });
  } finally {
    fs.openSync = origOpenSync;
  }

  assert.equal(res.ok, true, `Consolidation failed: ${JSON.stringify(res)}`);
  assert.equal(res.applied, true);
  assert.equal(res.rev, seedMain.rev + 1);
  assert.deepEqual(res.retiredTopics, ["legacy-alpha", "legacy-beta"]);
  assert.equal(
    lockOpenCount,
    1,
    `applyConsolidatedMemory must hold a single .memory.lock across all 3 disk ops (got ${lockOpenCount} lock acquisitions)`
  );
  assert.equal(fs.existsSync(path.join(paths.memoryRoot, ".memory.lock")), false, "Lock must be released on completion");
  assert.equal(fs.existsSync(path.join(paths.topicsDir, "legacy-alpha.md")), false);
  assert.equal(fs.existsSync(path.join(paths.topicsDir, "legacy-beta.md")), false);
  const indexText = fs.readFileSync(paths.indexPath, "utf8");
  assert.ok(indexText.includes("architecture.md"));
  assert.equal(indexText.includes("legacy-alpha.md"), false);
  assert.equal(indexText.includes("legacy-beta.md"), false);

  // Verify CAS conflict aborts cleanly without retiring surviving topics or leaking the lock
  updateMemoryFileWithCas(
    path.join(paths.topicsDir, "keep-on-conflict.md"),
    () => ({ changed: true, body: "## Keep\n- Must survive CAS failure.\n" }),
    { memoryRoot: paths.memoryRoot, workspaceSlug: paths.workspaceSlug, workspaceHash: paths.workspaceHash }
  );
  const conflictRes = applyConsolidatedMemory({
    workspaceDir: wsDir,
    memoryDir: memDir,
    topic: "architecture",
    expectedRev: 999,
    retireTopics: ["keep-on-conflict"],
    content: "## Conflict Test\n- Should fail CAS on `context/lib/store.js` before retiring anything.\n"
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.conflict, true);
  assert.equal(conflictRes.reason, "cas_revision_mismatch");
  assert.equal(fs.existsSync(path.join(paths.topicsDir, "keep-on-conflict.md")), true);
  assert.equal(fs.existsSync(path.join(paths.memoryRoot, ".memory.lock")), false);
});
