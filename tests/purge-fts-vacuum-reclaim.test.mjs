import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import { ContextModeStore } from "../context/lib/store.js";
import { createTools } from "../context/lib/tools.js";
import {
  closeRuntimeStore,
  createStandaloneServer,
  handleMaintenanceMutation
} from "../sidecars/dashboard/server.mjs";
import { readDashboardHtml } from "./helpers/dashboard-html.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONTEXT_SERVER = path.join(ROOT, "context", "server.js");

function makeTmpDir(prefix = "agy-purge-vac-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

function dbDiskSizes(dbPath) {
  const db = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  const wal = fs.existsSync(`${dbPath}-wal`) ? fs.statSync(`${dbPath}-wal`).size : 0;
  return { db, wal, total: db + wal };
}

function makeLargeMultilingualLog(lineCount = 24000, tag = "SAMPLE") {
  const lines = [];
  for (let i = 0; i < lineCount; i += 1) {
    if (i % 733 === 0) {
      lines.push(`2026-12-07T01:10:00Z [ERROR] ${tag} req=${i} 数据库连接超时 timeout=30000ms ECONNRESET`);
    } else if (i % 1103 === 0) {
      lines.push(`2026-12-07T01:11:00Z [FATAL] ${tag} req=${i} 节点发生内存溢出 OOM worker=w${i % 4}`);
    } else {
      lines.push(`2026-12-07T01:09:00Z [INFO] ${tag} req=${i} heartbeat ok latency=${i % 17}ms route=/api/v2/health`);
    }
  }
  return lines.join("\n") + "\n";
}

function assertFtsIntegrity(store) {
  for (const tbl of ["chunks", "chunks_tri"]) {
    const exists = store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tbl);
    if (!exists) continue;
    assert.doesNotThrow(() => {
      store.db.exec(`INSERT INTO ${tbl}(${tbl}) VALUES('integrity-check');`);
    }, `${tbl} FTS5 integrity-check must pass`);
  }
}

class McpClient {
  constructor(scriptPath, env) {
    this.child = spawn(process.execPath, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env
    });
    this.nextId = 1;
    this.buf = "";
    this.stderr = "";
    this.pending = new Map();
    this.child.stdout.on("data", (chunk) => {
      this.buf += chunk.toString("utf8");
      let nl;
      while ((nl = this.buf.indexOf("\n")) !== -1) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined && this.pending.has(msg.id)) {
            const { resolve } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            resolve(msg);
          }
        } catch {}
      }
    });
    this.child.stderr.on("data", (d) => (this.stderr += d.toString("utf8")));
  }

  request(method, params = {}, timeoutMs = 25000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP timeout for ${method}: ${this.stderr}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        }
      });
      this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  async init() {
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "purge-vacuum-test", version: "1.0" }
    });
    this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  }

  async call(name, args = {}) {
    const resp = await this.request("tools/call", { name, arguments: args });
    const text = (resp.result?.content || []).map((c) => c.text || "").join("\n");
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { isError: Boolean(resp.result?.isError || resp.error), text, json, raw: resp };
  }

  async close() {
    try {
      this.child.stdin.end();
    } catch {}
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try {
          this.child.kill("SIGKILL");
        } catch {}
        resolve();
      }, 2000);
      this.child.once("close", () => {
        clearTimeout(t);
        resolve();
      });
    });
  }
}

function listenEphemeral(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function flushMicrotasks(rounds = 12) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

// =============================================================================
// 1. Full purge (all/lifetime): MCP omitted/true/false, open-conn reclaim,
//    matching-schema baseline comparison, FTS5 integrity & re-index/search
// =============================================================================
test("purge-vac-1: MCP ctx_purge(all) omitted defaults to full rebuild+VACUUM+TRUNCATE, explicit false skips VACUUM while still clearing FTS5 tombstones", async (t) => {
  const tmpDir = makeTmpDir("agy-pv1-");
  const dbPath = path.join(tmpDir, "ctx.db");
  const baseDbPath = path.join(tmpDir, "baseline.db");
  const logPath = path.join(tmpDir, "big.log");
  fs.writeFileSync(logPath, makeLargeMultilingualLog(26000, "FULLPURGE"), "utf8");

  // Build same-schema baseline DB with preserved global meta + sqlite_sequence
  const baseStore = new ContextModeStore({ dbPath: baseDbPath, busyTimeoutMs: 200 });
  baseStore.open();
  baseStore.setMeta("cutoff:global", "46080");
  baseStore.db
    .prepare("INSERT INTO events(session_id, worktree, agent, kind, body, created_at) VALUES ('s', ?, 'a', 'k', 'x', ?)")
    .run(tmpDir, new Date().toISOString());
  baseStore.purge({ scope: "all", vacuum: true });
  const baselineSizes = dbDiskSizes(baseDbPath);
  baseStore.close();

  // Seed global meta on target DB before spawning MCP server
  const seedStore = new ContextModeStore({ dbPath, busyTimeoutMs: 200 });
  seedStore.open();
  seedStore.setMeta("cutoff:global", "46080");
  seedStore.close();

  const client = new McpClient(CONTEXT_SERVER, {
    ...process.env,
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_DISABLE_COMPILE_CACHE: "1"
  });
  t.after(async () => {
    await client.close();
    cleanDir(tmpDir);
  });

  await client.init();
  const idx = await client.call("ctx_index", { path: logPath, label: "big-log", cwd: tmpDir });
  assert.equal(idx.isError, false);
  const before = dbDiskSizes(dbPath);
  assert.ok(before.total > 4 * 1024 * 1024, `Expected populated DB+WAL > 4 MiB, got ${JSON.stringify(before)}`);

  // Omitted `vacuum` on scope:"all" MUST default to true across MCP -> Store
  const purgeOmitted = await client.call("ctx_purge", { scope: "all", cwd: tmpDir });
  assert.equal(purgeOmitted.isError, false);
  assert.equal(purgeOmitted.json?.ok, true);
  assert.equal(purgeOmitted.json?.purged, "all");
  assert.equal(purgeOmitted.json?.vacuumed, true);
  assert.equal(purgeOmitted.json?.checkpointStatus, "completed");

  // Measure BEFORE closing connection or re-indexing
  const afterOmitted = dbDiskSizes(dbPath);
  assert.equal(afterOmitted.wal, 0, `Expected WAL truncated to 0 B while open, got ${afterOmitted.wal}`);
  assert.ok(
    afterOmitted.db <= baselineSizes.db + 16384,
    `Expected open .db (${afterOmitted.db} B) within 16 KB of baseline (${baselineSizes.db} B)`
  );

  // Verify FTS5 integrity, preserved global meta, and fresh index + search
  const verifyStore = new ContextModeStore({ dbPath, busyTimeoutMs: 200 });
  verifyStore.open();
  assertFtsIntegrity(verifyStore);
  assert.equal(verifyStore.getMeta("cutoff:global", null), "46080");
  const lastVacTs1 = Number(verifyStore.getMeta("last_vacuum_ts", "0"));
  assert.ok(lastVacTs1 > 0, "Successful full purge VACUUM must record last_vacuum_ts");
  verifyStore.close();

  const postPath = path.join(tmpDir, "post-purge.txt");
  fs.writeFileSync(postPath, "FreshPostPurgeNeedle 中文回归验证命中9988\n", "utf8");
  const reIdx = await client.call("ctx_index", { path: postPath, label: "post", cwd: tmpDir });
  assert.equal(reIdx.isError, false);
  const reSearch = await client.call("ctx_search", { queries: ["FreshPostPurgeNeedle", "回归验证"], cwd: tmpDir });
  assert.equal(reSearch.isError, false);
  assert.ok(Array.isArray(reSearch.json?.hits) && reSearch.json.hits.length >= 1, "Re-indexed content must be searchable");

  // Explicit vacuum:false on scope:"all" skips VACUUM & forced TRUNCATE, yet still rebuilds/clears empty FTS5 tables
  await client.call("ctx_index", { path: logPath, label: "big-log-2", cwd: tmpDir });
  const purgeFalse = await client.call("ctx_purge", { scope: "all", vacuum: false, cwd: tmpDir });
  assert.equal(purgeFalse.isError, false);
  assert.equal(purgeFalse.json?.ok, true);
  assert.equal(purgeFalse.json?.vacuumed, false);
  assert.equal(purgeFalse.json?.checkpointStatus, "skipped");

  const checkFalseStore = new ContextModeStore({ dbPath, busyTimeoutMs: 200 });
  checkFalseStore.open();
  assertFtsIntegrity(checkFalseStore);
  assert.equal(checkFalseStore.db.prepare("SELECT COUNT(*) AS c FROM chunks").get().c, 0);
  assert.equal(checkFalseStore.db.prepare("SELECT COUNT(*) AS c FROM chunks_tri").get().c, 0);
  assert.equal(
    Number(checkFalseStore.getMeta("last_vacuum_ts", "0")),
    lastVacTs1,
    "vacuum:false must not overwrite last_vacuum_ts"
  );
  checkFalseStore.close();
  assert.equal(client.stderr.length, 0);
});

// =============================================================================
// 2. Scoped purge (session / worktree / app): omitted stays lightweight,
//    explicit vacuum:true compacts & truncates while preserving other scopes
// =============================================================================
test("purge-vac-2: scoped purge (session/worktree/app) honors omitted vs explicit vacuum:true and keeps surviving scopes searchable", async (t) => {
  const tmpDir = makeTmpDir("agy-pv2-");
  const dbPath = path.join(tmpDir, "scoped.db");
  const wtKeep = path.join(tmpDir, "wt-keep");
  const wtDrop = path.join(tmpDir, "wt-drop");
  fs.mkdirSync(wtKeep, { recursive: true });
  fs.mkdirSync(wtDrop, { recursive: true });

  const store = new ContextModeStore({ dbPath, busyTimeoutMs: 200 });
  store.open();
  t.after(() => {
    try {
      store.close();
    } catch {}
    cleanDir(tmpDir);
  });

  const tools = createTools({ store, getCwd: () => wtKeep, getSessionId: () => "sess-keep" });

  // Seed survivor data in sess-keep / wt-keep
  store.indexContent({
    title: "keep-doc",
    content: "SurvivorAnchorKeep7711 重要保留内容不要删除\n",
    sourceType: "doc",
    sessionId: "sess-keep",
    worktree: wtKeep
  });
  // Seed large removable data in sess-drop1 / wt-keep
  store.indexContent({
    title: "drop-s1",
    content: makeLargeMultilingualLog(16000, "DROPS1"),
    sourceType: "file",
    sessionId: "sess-drop1",
    worktree: wtKeep
  });

  // Omitted vacuum on session stays lightweight
  const lightRes = await tools.ctx_purge({ scope: "session", sessionId: "sess-drop1", cwd: wtKeep });
  assert.equal(lightRes.ok, true);
  assert.equal(lightRes.purged, "session");
  assert.equal(lightRes.vacuumed, false);
  assert.equal(lightRes.checkpointStatus, "skipped");

  // Explicit vacuum:true on session reclaims space & truncates WAL while preserving sess-keep
  store.indexContent({
    title: "drop-s2",
    content: makeLargeMultilingualLog(18000, "DROPS2"),
    sourceType: "file",
    sessionId: "sess-drop2",
    worktree: wtKeep
  });
  const beforeSessVac = dbDiskSizes(dbPath);
  const sessVacRes = await tools.ctx_purge({ scope: "session", sessionId: "sess-drop2", vacuum: true, cwd: wtKeep });
  const afterSessVac = dbDiskSizes(dbPath);
  assert.equal(sessVacRes.ok, true);
  assert.equal(sessVacRes.vacuumed, true);
  assert.equal(sessVacRes.checkpointStatus, "completed");
  assert.equal(afterSessVac.wal, 0);
  assert.ok(afterSessVac.db < beforeSessVac.db / 2, `Expected scoped session vacuum to shrink DB (${beforeSessVac.db} -> ${afterSessVac.db})`);

  const keepHit1 = await tools.ctx_search({ queries: ["SurvivorAnchorKeep7711", "保留内容"], cwd: wtKeep });
  assert.ok(keepHit1.hits.length >= 1, "sess-keep must remain searchable after sess-drop vacuum");

  // Explicit vacuum:true on worktree preserves wt-keep
  store.indexContent({
    title: "drop-wt",
    content: makeLargeMultilingualLog(18000, "DROPWT"),
    sourceType: "file",
    sessionId: "sess-wt",
    worktree: wtDrop
  });
  const beforeWtVac = dbDiskSizes(dbPath);
  const wtVacRes = await tools.ctx_purge({ scope: "worktree", vacuum: true, cwd: wtDrop });
  const afterWtVac = dbDiskSizes(dbPath);
  assert.equal(wtVacRes.ok, true);
  assert.equal(wtVacRes.purged, "worktree");
  assert.equal(wtVacRes.vacuumed, true);
  assert.equal(wtVacRes.checkpointStatus, "completed");
  assert.equal(afterWtVac.wal, 0);
  assert.ok(afterWtVac.db < beforeWtVac.db / 2);

  const keepHit2 = await tools.ctx_search({ queries: ["SurvivorAnchorKeep7711"], cwd: wtKeep });
  assert.ok(keepHit2.hits.length >= 1, "wt-keep must remain searchable after wt-drop vacuum");

  // Store scope:"app" with explicit vacuum:true keeps older sources and reclaims newer ones
  const splitTs = Date.now() + 5000;
  const appDrop = store.indexContent({
    title: "drop-app",
    content: makeLargeMultilingualLog(16000, "DROPAPP"),
    sourceType: "file",
    sessionId: "sess-app",
    worktree: wtKeep
  });
  store.db
    .prepare("UPDATE sources SET created_ts = ?, created_at = ? WHERE id = ?")
    .run(splitTs + 1000, new Date(splitTs + 1000).toISOString(), appDrop.sourceId);
  const beforeAppVac = dbDiskSizes(dbPath);
  const appVacRes = store.purge({ scope: "app", sinceTs: splitTs, vacuum: true });
  const afterAppVac = dbDiskSizes(dbPath);
  assert.equal(appVacRes.ok, true);
  assert.equal(appVacRes.purged, "app");
  assert.equal(appVacRes.count, 1);
  assert.equal(appVacRes.vacuumed, true);
  assert.equal(appVacRes.checkpointStatus, "completed");
  assert.equal(afterAppVac.wal, 0);
  assert.ok(afterAppVac.db < beforeAppVac.db / 2);
  assertFtsIntegrity(store);

  const keepHit3 = await tools.ctx_search({ queries: ["SurvivorAnchorKeep7711"], cwd: wtKeep });
  assert.ok(keepHit3.hits.length >= 1, "Older survivor must remain searchable after scope:app vacuum");
});

// =============================================================================
// 3. pruneByTtl({ vacuum: true | false | "auto" }): full FTS optimize once,
//    open-conn physical reclaim, survivor searchability, auto-branch WAL truncate
// =============================================================================
test("purge-vac-3: pruneByTtl(vacuum:true) runs full FTS optimize before VACUUM+TRUNCATE and vacuum:'auto' still truncates WAL below threshold", (t) => {
  const tmpDir = makeTmpDir("agy-pv3-");
  const dbPath = path.join(tmpDir, "ttl.db");
  const store = new ContextModeStore({ dbPath, busyTimeoutMs: 200 });
  store.open();
  t.after(() => {
    try {
      store.close();
    } catch {}
    cleanDir(tmpDir);
  });

  // Fresh survivor (~200 KB) + large stale source (~2.5 MB)
  store.indexContent({
    title: "fresh-keep",
    content: "FreshTtlSurvivor4455 存活检索样本\n" + "keep_padding_line_data ".repeat(4000),
    sourceType: "doc",
    sessionId: "s-fresh",
    worktree: tmpDir
  });
  const stale = store.indexContent({
    title: "stale-huge",
    content: "StaleExpiredToken9900\n" + makeLargeMultilingualLog(22000, "STALETTL"),
    sourceType: "file",
    sessionId: "s-stale",
    worktree: tmpDir
  });
  const oldTs = Date.now() - 30 * 24 * 3600 * 1000;
  store.db.prepare("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(oldTs, stale.sourceId);

  const before = dbDiskSizes(dbPath);
  const res = store.pruneByTtl({ maxAgeDays: 7, vacuum: true });
  const after = dbDiskSizes(dbPath);

  assert.equal(res.ok, true);
  assert.equal(res.purged, "stale");
  assert.equal(res.deletedSources, 1);
  assert.equal(res.vacuumed, true);
  assert.equal(res.checkpointStatus, "completed");
  assert.equal(after.wal, 0, `Expected WAL 0 B after explicit TTL vacuum, got ${after.wal}`);
  assert.ok(after.db < before.db / 3, `Expected TTL vacuum to shrink DB substantially (${before.db} -> ${after.db})`);
  assert.ok(Number(store.getMeta("last_vacuum_ts", "0")) > 0);
  assertFtsIntegrity(store);

  // Stale gone, fresh still searchable
  const staleHits = store.search({ queries: ["StaleExpiredToken9900"], scope: "all", limit: 5 });
  const freshHits = store.search({ queries: ["FreshTtlSurvivor4455", "存活检索"], scope: "all", limit: 5 });
  assert.equal(staleHits.hits.length, 0);
  assert.ok(freshHits.hits.length >= 1);

  // vacuum:"auto" when below threshold / in cooldown MUST still truncate WAL instead of dropping checkpoint
  store.indexContent({
    title: "tiny-wal-writer",
    content: "TinyWalEntry1234\n".repeat(40),
    sourceType: "doc",
    sessionId: "s-fresh",
    worktree: tmpDir
  });
  assert.ok(dbDiskSizes(dbPath).wal > 0, "Expected non-zero WAL before auto TTL prune");
  const autoRes = store.pruneByTtl({ maxAgeDays: 7, vacuum: "auto" });
  assert.equal(autoRes.ok, true);
  assert.equal(autoRes.vacuumed, false);
  assert.equal(autoRes.checkpointStatus, "completed");
  assert.equal(dbDiskSizes(dbPath).wal, 0, "pruneByTtl(vacuum:'auto') must still truncate WAL when VACUUM is skipped");
});

// =============================================================================
// 4. Lock & failure matrix:
//    (a) concurrent WAL reader -> VACUUM ok + checkpointStatus:"busy", standalone retry reclaims
//    (b) cooldown opportunistic WAL truncate
//    (c) concurrent writer -> VACUUM fails, last_vacuum_ts UNCHANGED
//    (d) shadow-table corruption -> optimizeFtsIndexes ok:false (not masked!), pruneByTtl preserves delete counts
//    (e) setMeta("last_vacuum_ts") error -> WAL truncate still runs
// =============================================================================
test("purge-vac-4: lock and failure matrix (reader busy + standalone retry, writer preserves cooldown ts, FTS non-busy error, meta-write fault)", (t) => {
  const tmpDir = makeTmpDir("agy-pv4-");
  const openConns = [];
  t.after(() => {
    for (const c of openConns) {
      try {
        c.close();
      } catch {}
    }
    cleanDir(tmpDir);
  });

  // 4a. Concurrent WAL reader holds read mark (BEGIN + SELECT)
  {
    const dbPath = path.join(tmpDir, "reader-lock.db");
    const store = new ContextModeStore({ dbPath, busyTimeoutMs: 120 });
    store.open();
    openConns.push(store);
    store.indexContent({
      title: "big-read-lock",
      content: makeLargeMultilingualLog(18000, "READLOCK"),
      sourceType: "file",
      sessionId: "s1",
      worktree: tmpDir
    });
    const reader = new DatabaseSync(dbPath);
    openConns.push(reader);
    reader.exec("BEGIN;");
    reader.prepare("SELECT COUNT(*) AS c FROM sources").get(); // acquires active WAL read mark

    const purgeRes = store.purge({ scope: "all", vacuum: true });
    assert.equal(purgeRes.ok, true);
    assert.equal(purgeRes.vacuumed, true);
    assert.equal(purgeRes.checkpointStatus, "busy");
    assert.ok(Number(store.getMeta("last_vacuum_ts", "0")) > 0);
    const stuckSizes = dbDiskSizes(dbPath);
    assert.ok(stuckSizes.wal > 0, "Expected WAL non-zero while reader holds snapshot");

    // Re-insert fresh data BEFORE releasing reader to prove standalone checkpoint retry never deletes new data
    store.indexContent({
      title: "post-lock-keep",
      content: "PostLockSurvivor5566\n",
      sourceType: "doc",
      sessionId: "s2",
      worktree: tmpDir
    });

    reader.exec("COMMIT;");
    reader.close();

    // Standalone checkpoint retry bypasses 24h VACUUM cooldown and reclaims disk without re-running purge
    const retryRes = store.checkpointWalTruncate();
    assert.equal(retryRes.ok, true);
    assert.equal(retryRes.checkpointStatus, "completed");
    assert.equal(dbDiskSizes(dbPath).wal, 0);
    assert.ok(dbDiskSizes(dbPath).db < stuckSizes.db / 2);
    assert.ok(store.search({ queries: ["PostLockSurvivor5566"], sessionId: "s2", limit: 5 }).hits.length >= 1);
  }

  // 4b. maybeAutoVacuum cooldown branch opportunistically truncates >= 1 MiB WAL and updates metrics
  {
    const dbPath = path.join(tmpDir, "cooldown-cp.db");
    const store = new ContextModeStore({ dbPath, busyTimeoutMs: 120 });
    store.open();
    openConns.push(store);
    store.indexContent({
      title: "big-cd",
      content: makeLargeMultilingualLog(14000, "COOLDOWN"),
      sourceType: "file",
      sessionId: "s1",
      worktree: tmpDir
    });
    store.setMeta("last_vacuum_ts", String(Date.now()));
    const pre = dbDiskSizes(dbPath);
    assert.ok(pre.wal >= 1024 * 1024, `Expected WAL >= 1 MiB, got ${pre.wal}`);

    const cdRes = store.maybeAutoVacuum();
    assert.equal(cdRes.ok, true);
    assert.equal(cdRes.vacuumed, false);
    assert.equal(cdRes.reason, "cooldown");
    assert.equal(cdRes.checkpointStatus, "completed");
    assert.equal(cdRes.storageHealth.walSizeBytes, 0);
    assert.ok(cdRes.bytesAfter < cdRes.bytesBefore);
    assert.ok(cdRes.reclaimedBytes > 0);
  }

  // 4c. Concurrent writer lock: VACUUM fails and MUST NOT mutate last_vacuum_ts
  {
    const dbPath = path.join(tmpDir, "writer-lock.db");
    const store = new ContextModeStore({ dbPath, busyTimeoutMs: 100 });
    store.open();
    openConns.push(store);
    store.setMeta("last_vacuum_ts", "12345");
    store.indexContent({
      title: "wlock",
      content: "WriterLockRow\n".repeat(100),
      sourceType: "doc",
      sessionId: "s1",
      worktree: tmpDir
    });
    const writer = new DatabaseSync(dbPath);
    openConns.push(writer);
    writer.exec("BEGIN IMMEDIATE;");
    writer.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('lock_probe', '1')").run();

    const vacRes = store._vacuumAndTruncate({ recordTimestamp: true });
    assert.equal(vacRes.vacuumed, false);
    assert.equal(vacRes.reason, "vacuum_busy");
    assert.equal(vacRes.checkpointStatus, "skipped");

    const forceRes = store.maybeAutoVacuum({ force: true });
    assert.equal(forceRes.ok, false);
    assert.equal(forceRes.vacuumed, false);
    assert.equal(forceRes.reason, "busy_or_error");
    assert.equal(forceRes.checkpointStatus, "skipped");

    writer.exec("ROLLBACK;");
    writer.close();

    assert.equal(
      store.getMeta("last_vacuum_ts", null),
      "12345",
      "Failed VACUUM under write lock must NOT overwrite last_vacuum_ts"
    );
  }

  // 4d. Shadow-table corruption (non-busy FTS error): optimizeFtsIndexes returns ok:false,
  //     and pruneByTtl(vacuum:true) preserves committed delete counts without running VACUUM
  {
    const dbPath = path.join(tmpDir, "fts-corrupt.db");
    const store = new ContextModeStore({ dbPath, busyTimeoutMs: 120 });
    store.open();
    openConns.push(store);
    store.indexContent({
      title: "corrupt-probe",
      content: "CorruptProbeContent 12345\n".repeat(40),
      sourceType: "doc",
      sessionId: "s1",
      worktree: tmpDir
    });
    // Replace chunks_tri with a corrupted/non-FTS table of the same name (exists in sqlite_master)
    // AND verify a shadow-table "no such table: main.chunks_tri_data" error is NOT masked as ok:true
    store.db.exec("DROP TABLE chunks_tri; CREATE TABLE chunks_tri (broken INTEGER);");
    const optRes = store.optimizeFtsIndexes({ full: true });
    assert.equal(optRes.ok, false, "Corrupted FTS5 table must NOT be masked as ok:true");
    assert.equal(optRes.busy, false);
    assert.ok(optRes.error, "Expected diagnostic error string on FTS corruption");

    // Specifically verify "no such table: main.chunks_tri_data" (shadow table missing while chunks_tri exists) fails ok:false
    const shadowDbPath = path.join(tmpDir, "fts-shadow-missing.db");
    const shadowStore = new ContextModeStore({ dbPath: shadowDbPath, busyTimeoutMs: 120 });
    shadowStore.open();
    openConns.push(shadowStore);
    const origExec = shadowStore.db.exec.bind(shadowStore.db);
    shadowStore.db.exec = (sql) => {
      if (String(sql).includes("chunks_tri")) {
        throw new Error("no such table: main.chunks_tri_data");
      }
      return origExec(sql);
    };
    const shadowRes = shadowStore.optimizeFtsIndexes({ full: true });
    assert.equal(shadowRes.ok, false, "Missing shadow table error must NOT be swallowed as ok:true");
    assert.equal(shadowRes.busy, false);
    assert.match(String(shadowRes.error || ""), /chunks_tri_data/);

    // Verify pruneByTtl preserves delete counts when optimizeFtsIndexes returns non-busy ok:false
    const ttlDbPath = path.join(tmpDir, "fts-nonbusy-ttl.db");
    const ttlStore = new ContextModeStore({ dbPath: ttlDbPath, busyTimeoutMs: 120 });
    ttlStore.open();
    openConns.push(ttlStore);
    const stale = ttlStore.indexContent({
      title: "stale-nonbusy",
      content: "StaleNonBusyRow\n".repeat(50),
      sourceType: "doc",
      sessionId: "s1",
      worktree: tmpDir
    });
    ttlStore.db.prepare("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(Date.now() - 30 * 86400 * 1000, stale.sourceId);
    ttlStore.optimizeFtsIndexes = () => ({ ok: false, busy: false, error: "simulated_fts_io_error", mode: "optimize", elapsedMs: 1 });

    const pruneRes = ttlStore.pruneByTtl({ maxAgeDays: 7, vacuum: true });
    assert.equal(pruneRes.ok, true, "Logical deletion must still succeed");
    assert.equal(pruneRes.deletedSources, 1, "Committed delete counts must be preserved");
    assert.equal(pruneRes.vacuumed, false);
    assert.equal(pruneRes.checkpointStatus, "skipped");
    assert.equal(pruneRes.reason, "fts_failed");
    assert.match(String(pruneRes.error || ""), /simulated_fts_io_error/);
  }

  // 4e. Timestamp write failure after VACUUM still executes WAL truncate
  {
    const dbPath = path.join(tmpDir, "meta-fail.db");
    const store = new ContextModeStore({ dbPath, busyTimeoutMs: 120 });
    store.open();
    openConns.push(store);
    store.indexContent({
      title: "meta-fail-row",
      content: makeLargeMultilingualLog(10000, "METAFAIL"),
      sourceType: "file",
      sessionId: "s1",
      worktree: tmpDir
    });
    const origSetMeta = store.setMeta.bind(store);
    store.setMeta = (k, v) => {
      if (k === "last_vacuum_ts") throw new Error("simulated meta write failure");
      return origSetMeta(k, v);
    };
    const res = store.purge({ scope: "all", vacuum: true });
    assert.equal(res.ok, true);
    assert.equal(res.vacuumed, true);
    assert.equal(res.checkpointStatus, "completed");
    assert.equal(dbDiskSizes(dbPath).wal, 0, "WAL truncation must still complete even if last_vacuum_ts write throws");
  }
});

// =============================================================================
// 5. Missing-table (dropped chunks_tri) resilience across real purge() entry points
// =============================================================================
test("purge-vac-5: dropped chunks_tri degrades safely across purge(session), purge(stale), and purge(all)", (t) => {
  const tmpDir = makeTmpDir("agy-pv5-");
  const dbPath = path.join(tmpDir, "missing-tri-purge.db");
  const store = new ContextModeStore({ dbPath, busyTimeoutMs: 200 });
  store.open();
  t.after(() => {
    try {
      store.close();
    } catch {}
    cleanDir(tmpDir);
  });

  store.indexContent({ title: "s1", content: "SessionOneRow\n", sourceType: "doc", sessionId: "s1", worktree: tmpDir });
  store.indexContent({ title: "s2", content: "SessionTwoRow\n", sourceType: "doc", sessionId: "s2", worktree: tmpDir });
  const stale = store.indexContent({ title: "old", content: "StaleRow\n", sourceType: "doc", sessionId: "s3", worktree: tmpDir });
  store.db.prepare("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(Date.now() - 30 * 86400 * 1000, stale.sourceId);

  // Drop chunks_tri to simulate missing optional trigram virtual table
  store.db.exec("DROP TABLE chunks_tri;");

  const rSess = store.purge({ scope: "session", sessionId: "s1" });
  assert.equal(rSess.ok, true);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS c FROM sources WHERE session_id = 's1'").get().c, 0);

  const rStale = store.purge({ scope: "stale", olderThanDays: 7, vacuum: true });
  assert.equal(rStale.ok, true);
  assert.equal(rStale.deletedSources, 1);
  assert.equal(rStale.vacuumed, true);
  assert.equal(rStale.checkpointStatus, "completed");

  const rAll = store.purge({ scope: "all" });
  assert.equal(rAll.ok, true);
  assert.equal(rAll.purged, "all");
  assert.equal(rAll.vacuumed, true);
  assert.equal(rAll.checkpointStatus, "completed");
  assert.equal(store.db.prepare("SELECT COUNT(*) AS c FROM sources").get().c, 0);
  assert.equal(dbDiskSizes(dbPath).wal, 0);
  assertFtsIntegrity(store);
});

// =============================================================================
// 6. Dashboard HTTP (/api/purge, /api/maintenance), UI deferred-checkpoint /
//    partial-compaction notices, and i18n EN/ZH parity
// =============================================================================
test("purge-vac-6: Dashboard HTTP /api/purge & /api/maintenance + UI deferred checkpoint & partial maintenance handling", async () => {
  const tmpDir = makeTmpDir("agy-pv6-");
  const dbPath = path.join(tmpDir, "dash.db");
  const cfgPath = path.join(tmpDir, "config.json");
  const prevEnv = {
    AGY_DART_DB_PATH: process.env.AGY_DART_DB_PATH,
    AGY_DART_CONFIG_PATH: process.env.AGY_DART_CONFIG_PATH,
    AGY_DART_DISABLE_LIVENESS_GUARD: process.env.AGY_DART_DISABLE_LIVENESS_GUARD,
    AGY_DART_TEST_SUPPRESS_POPOUT: process.env.AGY_DART_TEST_SUPPRESS_POPOUT
  };
  closeRuntimeStore();
  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  process.env.AGY_DART_DISABLE_LIVENESS_GUARD = "1";
  process.env.AGY_DART_TEST_SUPPRESS_POPOUT = "1";

  const srv = createStandaloneServer({ safetyRemotePollMs: 0 });
  try {
    const { baseUrl } = await listenEphemeral(srv);
    const html = await (await fetch(`${baseUrl}/`)).text();
    const csrfToken = html.match(/<meta name="agy-dart-token" content="([^"]+)"/)[1];

    // Seed two conversations directly in DB
    const seeder = new ContextModeStore({ dbPath, busyTimeoutMs: 200 });
    seeder.open();
    seeder.indexContent({ title: "c1-doc", content: makeLargeMultilingualLog(12000, "DASHC1"), sourceType: "file", sessionId: "conv-1", worktree: tmpDir });
    seeder.indexContent({ title: "c2-doc", content: "DashSurvivorConv2Needle\n", sourceType: "doc", sessionId: "conv-2", worktree: tmpDir });
    seeder.close();

    // Dashboard scope:"conversation" clears only conv-1; conv-2 survives
    const convRes = await fetch(`${baseUrl}/api/purge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Agy-Dart-Token": csrfToken },
      body: JSON.stringify({ scope: "conversation", conversationId: "conv-1" })
    });
    assert.equal(convRes.status, 200);
    const convBody = await convRes.json();
    assert.equal(convBody.ok, true);
    assert.equal(convBody.purged, "session");
    assert.equal(convBody.vacuumed, false);

    // Dashboard scope:"lifetime" defaults to full VACUUM + TRUNCATE even though client omits vacuum
    const lifeRes = await fetch(`${baseUrl}/api/purge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Agy-Dart-Token": csrfToken },
      body: JSON.stringify({ scope: "lifetime" })
    });
    assert.equal(lifeRes.status, 200);
    const lifeBody = await lifeRes.json();
    assert.equal(lifeBody.ok, true);
    assert.equal(lifeBody.purged, "all");
    assert.equal(lifeBody.vacuumed, true);
    assert.equal(lifeBody.checkpointStatus, "completed");
    assert.equal(dbDiskSizes(dbPath).wal, 0);

    // Non-force auto_vacuum under write lock returns HTTP 503 (busy)
    // Clear last_vacuum_ts first so auto_vacuum bypasses the 24h cooldown from the lifetime purge above
    const locker = new DatabaseSync(dbPath);
    try {
      locker.exec("DELETE FROM meta WHERE key = 'last_vacuum_ts';");
      locker.exec("BEGIN IMMEDIATE;");
      locker.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('lock_auto', '1')").run();
      const autoBusy = handleMaintenanceMutation({ action: "auto_vacuum" });
      assert.equal(autoBusy.ok, false);
      assert.equal(autoBusy.status, 503, `Expected HTTP 503 on busy auto_vacuum, got ${JSON.stringify(autoBusy)}`);
    } finally {
      try {
        locker.exec("ROLLBACK;");
      } catch {}
      locker.close();
    }
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    closeRuntimeStore();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    cleanDir(tmpDir);
  }

  // UI VM test for deferred WAL checkpoint & partial maintenance notices
  const html = readDashboardHtml();
  const scriptMatches = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  const mainScript = scriptMatches.map((m) => m[1]).find((s) => s.includes("function executeRefreshData"));
  assert.ok(mainScript);

  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        innerText: "",
        textContent: "",
        innerHTML: "",
        value: "",
        options: [],
        style: {},
        dataset: {},
        className: "",
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        addEventListener() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        setAttribute() {},
        removeAttribute() {}
      });
    }
    return elements.get(id);
  };

  let nextMaintPayload = { ok: true, vacuumed: true, checkpointStatus: "busy", reclaimedBytes: 0 };
  let nextPurgePayload = { ok: true, purged: "all", vacuumed: true, checkpointStatus: "busy" };
  let refreshCount = 0;
  const alerts = [];

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Promise,
    Error,
    RegExp,
    Intl,
    URL,
    URLSearchParams,
    Headers,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: (fn) => fn(),
    alert: (m) => alerts.push(String(m)),
    confirm: () => true,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    location: { search: "", href: "http://127.0.0.1/", origin: "http://127.0.0.1", pathname: "/" },
    navigator: { language: "en-US", clipboard: { writeText: async () => {} } },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: {
      hidden: false,
      visibilityState: "visible",
      documentElement: { setAttribute() {}, style: { setProperty() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} }, dataset: {} },
      getElementById: getEl,
      querySelector: (sel) => (sel.includes("agy-dart-token") ? { getAttribute: () => "tok" } : null),
      querySelectorAll: () => [],
      createElement: () => getEl(`dyn-${Math.random()}`),
      addEventListener() {}
    },
    fetch: async (url) => {
      if (url === "/api/maintenance") {
        return { ok: true, status: 200, async json() { return nextMaintPayload; } };
      }
      if (url === "/api/purge") {
        return { ok: true, status: 200, async json() { return nextPurgePayload; } };
      }
      if (String(url).startsWith("/api/stats")) {
        refreshCount += 1;
        return { ok: true, status: 200, async json() { return { ok: true }; } };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(mainScript, ctx);
  await flushMicrotasks();

  // Check EN/ZH i18n parity
  const enKeys = vm.runInContext("Object.keys(I18N.en).sort()", ctx);
  const zhKeys = vm.runInContext("Object.keys(I18N.zh).sort()", ctx);
  assert.deepEqual(zhKeys, enKeys, "I18N.zh and I18N.en must have identical key sets");

  // 1) Maintenance button with checkpointStatus: "busy"
  await vm.runInContext("runMaintenanceVacuum()", ctx);
  assert.equal(getEl("vacuum-btn").innerText, "WAL Pending");
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /truncation is waiting/i);

  // 2) Maintenance button with ok:true, vacuumed:false refreshes data AND alerts partial notice
  const refreshBeforePartial = refreshCount;
  nextMaintPayload = { ok: true, vacuumed: false, reason: "fts_busy", error: "database is locked" };
  await vm.runInContext("runMaintenanceVacuum()", ctx);
  await flushMicrotasks();
  assert.ok(refreshCount > refreshBeforePartial, "Partial prune must still refresh UI counts");
  assert.equal(alerts.length, 2);
  assert.match(alerts[1], /Stale records pruned.*database is locked/i);
  assert.notEqual(getEl("vacuum-btn").innerText, "Vacuum OK");

  // 3) Purge button with lifetime scope & checkpointStatus: "busy" refreshes AND alerts deferred notice
  vm.runInContext("currentScope = 'lifetime'", ctx);
  await vm.runInContext("handlePurgeClick()", ctx);
  await flushMicrotasks();
  assert.equal(alerts.length, 3);
  assert.match(alerts[2], /Data cleared.*wal_checkpoint_busy/i);
});

test("purge-vac-8: worktree path normalization (+ repo_cache), session family cascade vs conversation single-ID, and vacuum:null default parity", (t) => {
  const tmpDir = makeTmpDir("agy-pv8-");
  const dbPath = path.join(tmpDir, "scope-parity.db");
  const store = new ContextModeStore({ dbPath, busyTimeoutMs: 200 });
  store.open();
  t.after(() => {
    try {
      store.close();
    } catch {}
    cleanDir(tmpDir);
  });

  // 1. Worktree purge normalizes trailing slashes (& drive case/slashes on Windows) and clears repo_cache
  const rawStoredWt = process.platform === "win32" ? "e:/work/sample-proj" : "/tmp/sample-proj";
  const queryWtVariant = process.platform === "win32" ? "E:\\work\\sample-proj\\" : "/tmp/sample-proj///";
  store.indexContent({
    title: "wt-doc",
    content: "WorktreeNormalizedPurgeNeedle8822",
    sourceType: "doc",
    sessionId: "s-wt",
    worktree: rawStoredWt
  });
  store.db
    .prepare("INSERT OR REPLACE INTO repo_cache(workspace_dir, head_sha, kind, payload, updated_ts) VALUES (?, 'abc', 'status', '{}', ?)")
    .run(rawStoredWt, Date.now());
  store.purge({ scope: "worktree", worktree: queryWtVariant });
  assert.equal(store.db.prepare("SELECT COUNT(*) AS c FROM sources").get().c, 0, "worktree variant must purge sources");
  assert.equal(store.db.prepare("SELECT COUNT(*) AS c FROM chunks").get().c, 0, "worktree variant must purge chunks");
  assert.equal(store.db.prepare("SELECT COUNT(*) AS c FROM repo_cache").get().c, 0, "worktree purge must clear repo_cache");

  // 2. scope:"conversation" deletes ONLY the child conversation; scope:"session" cascades across root + subagent family
  const rootId = "conv-root-parent";
  const sub1 = "conv-sub-child-1";
  const sub2 = "conv-sub-child-2";
  for (const [cid, parent] of [
    [rootId, ""],
    [sub1, rootId],
    [sub2, rootId]
  ]) {
    store.setMeta(
      `watchdog_lease:${cid}`,
      JSON.stringify({
        conversationId: cid,
        isSubagent: Boolean(parent),
        ...(parent ? { parentConversationId: parent } : {}),
        phase: "IDLE",
        updatedTs: Date.now()
      })
    );
    store.indexContent({
      title: `doc-${cid}`,
      content: `FamilyCascadeNeedle_${cid}`,
      sourceType: "doc",
      sessionId: cid,
      worktree: rawStoredWt
    });
  }
  assert.equal(store.getStats(rootId).sourcesCount, 3, "getStats(root) rolls up parent + 2 subagent sources");

  // Single-conversation purge removes only sub1, preserving rootId & sub2
  store.purge({ scope: "conversation", sessionId: sub1 });
  assert.equal(store.getStats(rootId).sourcesCount, 2, "scope=conversation must only delete named conversation");
  assert.equal(store.getMeta(`watchdog_lease:${sub1}`, null), null);
  assert.notEqual(store.getMeta(`watchdog_lease:${sub2}`, null), null);

  // Full session purge (used by ctx_stats({ reset: true })) cascades across rootId + remaining sub2
  store.purge({ scope: "session", sessionId: rootId });
  assert.equal(store.getStats(rootId).sourcesCount, 0, "scope=session must cascade across entire session family");
  assert.equal(store.getMeta(`watchdog_lease:${rootId}`, null), null);
  assert.equal(store.getMeta(`watchdog_lease:${sub2}`, null), null);

  // 3. vacuum: null on scope:"all" matches vacuum: undefined (defaults to vacuumed: true)
  const nullVacRes = store.purge({ scope: "all", vacuum: null });
  assert.equal(nullVacRes.vacuumed, true, "vacuum:null on scope=all must default to true like vacuum:undefined");
});
