import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resetConfigCache } from "../context/lib/config.js";
import { ContextModeStore } from "../context/lib/store.js";
import {
  WATCHDOG_PHASES,
  readWatchdogLease,
  writeWatchdogLease
} from "../context/lib/watchdog-lease-core.js";
import {
  DEFAULT_COMPILE_CACHE_KEEP_RECENT,
  DEFAULT_MAX_COMPILE_CACHE_FILES,
  enableVersionedCompileCache,
  pruneStaleCompileCaches
} from "../hooks/compile-cache.mjs";
import { buildHookBootstrapCommand } from "../scripts/hook-bootstrap.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const COMPILE_CACHE_URL = pathToFileURL(path.join(ROOT, "hooks", "compile-cache.mjs")).href;
const PRE_HOOK_PATH = path.join(ROOT, "hooks", "pre-tool-use.mjs");
const POST_HOOK_PATH = path.join(ROOT, "hooks", "post-tool-use.mjs");
const POST_HOOK_URL = pathToFileURL(POST_HOOK_PATH).href;
const STOP_HOOK_PATH = path.join(ROOT, "hooks", "stop.mjs");

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanTmpDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

function runNodeInline(code, envOverrides = {}) {
  const env = { ...process.env };
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete env[k];
    else env[k] = String(v);
  }
  return spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    timeout: 10000,
    windowsHide: true
  });
}

function runPostHook(payload, dbPath, cfgPath, extraEnv = {}) {
  const env = {
    ...process.env,
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_CONFIG_PATH: cfgPath,
    AGY_DART_DISABLE_COMPILE_CACHE: "1",
    AGY_DART_STALL_WATCHDOG: "1",
    ...extraEnv
  };
  return spawnSync(process.execPath, [POST_HOOK_PATH], {
    cwd: ROOT,
    input: JSON.stringify(payload),
    env,
    encoding: "utf8",
    timeout: 10000,
    windowsHide: true
  });
}

// =============================================================================
// 1. Wave 1 #4: compile-cache.mjs test/temp auto-skip, keepRecent=1, >250 cap,
//    { pluginRoot, version } support & 0-ms idempotent repeat
// =============================================================================
test("v1.20.9-1: compile-cache.mjs auto-skips NODE_TEST_CONTEXT and os.tmpdir(), honors AGY_DART_COMPILE_CACHE_DIR, defaults keepRecent=1, resets >250 files, and is idempotent", (t) => {
  const tmpDir = makeTmpDir("agy-v1209-cc-");
  const prevEnv = {
    AGY_DART_DISABLE_COMPILE_CACHE: process.env.AGY_DART_DISABLE_COMPILE_CACHE,
    AGY_DART_COMPILE_CACHE_DIR: process.env.AGY_DART_COMPILE_CACHE_DIR,
    AGY_DART_CONFIG_PATH: process.env.AGY_DART_CONFIG_PATH
  };
  t.after(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    cleanTmpDir(tmpDir);
  });

  assert.equal(DEFAULT_COMPILE_CACHE_KEEP_RECENT, 1);
  assert.equal(DEFAULT_MAX_COMPILE_CACHE_FILES, 250);

  // 1a. Auto-skip inside NODE_TEST_CONTEXT when AGY_DART_COMPILE_CACHE_DIR is not overridden
  const testCtxRes = runNodeInline(
    `
    import { enableVersionedCompileCache } from ${JSON.stringify(COMPILE_CACHE_URL)};
    let called = 0;
    const res = enableVersionedCompileCache({
      pluginRoot: ${JSON.stringify(ROOT)},
      version: "1.20.9-ctx",
      enableCompileCache: () => { called += 1; return { status: 1 }; }
    });
    console.log(JSON.stringify({ res, called }));
    `,
    {
      NODE_TEST_CONTEXT: "child-v8",
      AGY_DART_DISABLE_COMPILE_CACHE: undefined,
      AGY_DART_COMPILE_CACHE_DIR: undefined,
      AGY_DART_CONFIG_PATH: path.join(tmpDir, "missing-cfg.json")
    }
  );
  assert.equal(testCtxRes.status, 0, testCtxRes.stderr);
  const parsedTestCtx = JSON.parse(testCtxRes.stdout.trim());
  assert.equal(parsedTestCtx.res.enabled, false);
  assert.equal(parsedTestCtx.res.reason, "test_context");
  assert.equal(parsedTestCtx.called, 0, "enableCompileCache must never be invoked inside NODE_TEST_CONTEXT without override");

  // 1b. Auto-skip when pluginRoot OR caller scriptPath lies inside os.tmpdir() (even without NODE_TEST_CONTEXT)
  const tmpPluginRoot = path.join(tmpDir, "fake-plugin-in-tmp");
  fs.mkdirSync(path.join(tmpPluginRoot, "hooks"), { recursive: true });
  const tmpScriptPath = path.join(tmpPluginRoot, "hooks", "post-tool-use.mjs");
  fs.writeFileSync(tmpScriptPath, "// temp hook\n", "utf8");

  const tmpSkipRes = runNodeInline(
    `
    import { enableVersionedCompileCache } from ${JSON.stringify(COMPILE_CACHE_URL)};
    let called = 0;
    const spy = () => { called += 1; return { status: 1 }; };
    const rPlugin = enableVersionedCompileCache({
      pluginRoot: ${JSON.stringify(tmpPluginRoot)},
      version: "1.20.9-tmp",
      enableCompileCache: spy
    });
    const rScript = enableVersionedCompileCache({
      pluginRoot: ${JSON.stringify(ROOT)},
      scriptPath: ${JSON.stringify(tmpScriptPath)},
      version: "1.20.9-tmp",
      enableCompileCache: spy
    });
    console.log(JSON.stringify({ rPlugin, rScript, called }));
    `,
    {
      NODE_TEST_CONTEXT: undefined,
      AGY_DART_DISABLE_COMPILE_CACHE: undefined,
      AGY_DART_COMPILE_CACHE_DIR: undefined,
      AGY_DART_CONFIG_PATH: path.join(tmpDir, "missing-cfg.json")
    }
  );
  assert.equal(tmpSkipRes.status, 0, tmpSkipRes.stderr);
  const parsedTmpSkip = JSON.parse(tmpSkipRes.stdout.trim());
  assert.equal(parsedTmpSkip.rPlugin.enabled, false);
  assert.equal(parsedTmpSkip.rPlugin.reason, "temp_dir");
  assert.equal(parsedTmpSkip.rScript.enabled, false);
  assert.equal(parsedTmpSkip.rScript.reason, "temp_dir");
  assert.equal(parsedTmpSkip.called, 0, "enableCompileCache must never be invoked for os.tmpdir() pluginRoot or scriptPath");

  // 1c. Explicit AGY_DART_COMPILE_CACHE_DIR overrides BOTH NODE_TEST_CONTEXT and os.tmpdir(),
  //     accepts { pluginRoot, version } without reading package.json, and repeats in 0-ms idempotent no-op
  const explicitCcRoot = path.join(tmpDir, "explicit-cc");
  const overrideRes = runNodeInline(
    `
    import fs from "node:fs";
    import path from "node:path";
    import { enableVersionedCompileCache } from ${JSON.stringify(COMPILE_CACHE_URL)};
    // tmpPluginRoot has NO package.json at all, proving version option avoids reading package.json
    const r1 = enableVersionedCompileCache({
      pluginRoot: ${JSON.stringify(tmpPluginRoot)},
      version: "9.9.9-explicit"
    });
    const r2 = enableVersionedCompileCache();
    console.log(JSON.stringify({
      r1,
      r2,
      exists: r1.cacheDir ? fs.existsSync(r1.cacheDir) : false
    }));
    `,
    {
      NODE_TEST_CONTEXT: "child-v8",
      AGY_DART_DISABLE_COMPILE_CACHE: undefined,
      AGY_DART_COMPILE_CACHE_DIR: explicitCcRoot,
      AGY_DART_CONFIG_PATH: path.join(tmpDir, "missing-cfg.json")
    }
  );
  assert.equal(overrideRes.status, 0, overrideRes.stderr);
  const parsedOverride = JSON.parse(overrideRes.stdout.trim());
  assert.equal(parsedOverride.r1.enabled, true);
  assert.equal(parsedOverride.r1.tag, "9.9.9-explicit");
  assert.equal(parsedOverride.r1.cacheDir, path.resolve(explicitCcRoot, "9.9.9-explicit"));
  assert.equal(parsedOverride.exists, true);
  assert.equal(parsedOverride.r2.enabled, true);
  assert.equal(parsedOverride.r2.created, false);
  assert.equal(parsedOverride.r2.alreadyEnabled, true);
  assert.equal(parsedOverride.r2.tag, "9.9.9-explicit");
  assert.equal(parsedOverride.r2.cacheDir, parsedOverride.r1.cacheDir);

  // 1d. Default keepRecent=1 retains only active version dir and prunes all older version dirs
  delete process.env.AGY_DART_DISABLE_COMPILE_CACHE;
  const keepRoot = path.join(tmpDir, "keep-recent-default");
  for (const oldVer of ["1.19.0", "1.20.7", "1.20.8"]) {
    fs.mkdirSync(path.join(keepRoot, oldVer), { recursive: true });
  }
  const keepRes = enableVersionedCompileCache({ rootDir: keepRoot, version: "1.20.9" });
  assert.equal(keepRes.enabled, true);
  assert.deepEqual(fs.readdirSync(keepRoot).sort(), ["1.20.9"]);

  const directPruneRoot = path.join(tmpDir, "prune-default");
  for (const v of ["1.18.0", "1.19.0", "1.20.9"]) {
    fs.mkdirSync(path.join(directPruneRoot, v), { recursive: true });
  }
  const directPruned = pruneStaleCompileCaches(directPruneRoot, "1.20.9");
  assert.deepEqual(directPruned.kept, ["1.20.9"]);
  assert.deepEqual(directPruned.removed.sort(), ["1.18.0", "1.19.0"]);

  // 1e. Active-dir >250 file-count sanity cap resets bloated cache dir cleanly (while <=250 stays intact)
  const capRoot = path.join(tmpDir, "cap-reset");
  const bloatedDir = path.join(capRoot, "1.20.9");
  const nestedSub = path.join(bloatedDir, "nested");
  fs.mkdirSync(nestedSub, { recursive: true });
  for (let i = 0; i < 252; i += 1) {
    fs.writeFileSync(path.join(i < 200 ? bloatedDir : nestedSub, `entry-${i}.jsc`), "x");
  }
  const capRes = enableVersionedCompileCache({ rootDir: capRoot, version: "1.20.9" });
  assert.equal(capRes.enabled, true);
  assert.equal(capRes.reset, true, "Active version dir exceeding 250 files must trigger clean reset");
  assert.equal(fs.existsSync(path.join(bloatedDir, "entry-0.jsc")), false);
  assert.equal(fs.existsSync(nestedSub), false);

  const healthyRoot = path.join(tmpDir, "cap-healthy");
  const healthyDir = path.join(healthyRoot, "1.20.9");
  fs.mkdirSync(healthyDir, { recursive: true });
  for (let i = 0; i < 5; i += 1) {
    fs.writeFileSync(path.join(healthyDir, `keep-${i}.jsc`), "ok");
  }
  const healthyRes = enableVersionedCompileCache({ rootDir: healthyRoot, version: "1.20.9" });
  assert.equal(healthyRes.enabled, true);
  assert.equal(Boolean(healthyRes.reset), false);
  assert.equal(fs.existsSync(path.join(healthyDir, "keep-0.jsc")), true);
});

// =============================================================================
// 2. Wave 1 #5: PRAGMA wal_autocheckpoint = 250, standalone chunks_tri preserved,
//    optimizeFtsIndexes (merge & optimize) tombstone compaction, pruneByTtl, and
//    unlocked maybeAutoVacuum OR-threshold
// =============================================================================
test("v1.20.9-2: wal_autocheckpoint=250, standalone chunks_tri safety, optimizeFtsIndexes tombstone compaction, and maybeAutoVacuum OR-threshold", (t) => {
  const tmpDir = makeTmpDir("agy-v1209-store-");
  const stores = [];
  t.after(() => {
    for (const s of stores) {
      try {
        s.close();
      } catch {}
    }
    cleanTmpDir(tmpDir);
  });

  const dbPath = path.join(tmpDir, "context.db");
  const store = new ContextModeStore({ dbPath });
  stores.push(store);
  store.open();

  // 2a. PRAGMA wal_autocheckpoint = 250 + WAL mode + standalone chunks_tri (NEVER external-content)
  assert.equal(store.db.prepare("PRAGMA wal_autocheckpoint").get().wal_autocheckpoint, 250);
  assert.equal(String(store.db.prepare("PRAGMA journal_mode").get().journal_mode).toLowerCase(), "wal");
  const triMaster = store.db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'chunks_tri'")
    .get();
  assert.ok(triMaster?.sql, "chunks_tri table must exist");
  assert.equal(
    /content\s*=/i.test(triMaster.sql),
    false,
    `chunks_tri must remain standalone (never content='chunks'): ${triMaster.sql}`
  );

  // 2b. Index 36 sources + 1 survivor, then delete 36 across separate txs to build FTS5 tombstones
  const survivorNeedle = "QuantumTrigramNeedle99";
  store.indexContent({
    title: "survivor-doc",
    content: `Preserved document containing ${survivorNeedle} and alpha_unique_marker.\n`,
    sourceType: "doc",
    sessionId: "surv-sess",
    worktree: tmpDir
  });
  // Verify UPDATE chunks_tri SET session_id = ? stays SQLITE_CORRUPT-free on standalone chunks_tri
  store.db.prepare("UPDATE chunks_tri SET session_id = ? WHERE session_id = ?").run("surv-sess-migrated", "surv-sess");
  store.db.prepare("UPDATE chunks_tri SET session_id = ? WHERE session_id = ?").run("surv-sess", "surv-sess-migrated");

  const seedAndChurn = (prefix, count) => {
    const ids = [];
    for (let i = 0; i < count; i += 1) {
      const body = `churn ${prefix} ${i} ` + `tombstone_payload_${prefix}_${i}_xyz `.repeat(60);
      const indexed = store.indexContent({
        title: `${prefix}-${i}`,
        content: body,
        sourceType: "doc",
        sessionId: `${prefix}-sess`,
        worktree: tmpDir
      });
      ids.push(indexed.sourceId);
    }
    for (const id of ids) {
      store._withWriteTx(() => {
        store.db.prepare("DELETE FROM chunks WHERE source_id = ?").run(id);
        store.db.prepare("DELETE FROM chunks_tri WHERE source_id = ?").run(id);
        store.db.prepare("DELETE FROM sources WHERE id = ?").run(id);
      });
    }
  };

  const getFtsDataBytes = () => {
    const c = store.db.prepare("SELECT COALESCE(SUM(length(block)), 0) AS b FROM chunks_data").get().b;
    const tBytes = store.db.prepare("SELECT COALESCE(SUM(length(block)), 0) AS b FROM chunks_tri_data").get().b;
    return { chunksBytes: c, triBytes: tBytes };
  };

  seedAndChurn("merge", 32);
  const beforeMerge = getFtsDataBytes();
  const mergeRes = store.optimizeFtsIndexes({ mergePages: 200, full: false });
  assert.equal(mergeRes.ok, true);
  assert.equal(mergeRes.mode, "merge");
  assert.equal(typeof mergeRes.elapsedMs, "number");
  const afterMerge = getFtsDataBytes();
  assert.ok(
    afterMerge.chunksBytes < beforeMerge.chunksBytes,
    `Expected merge to shrink chunks_data (${beforeMerge.chunksBytes} -> ${afterMerge.chunksBytes})`
  );
  assert.ok(
    afterMerge.triBytes < beforeMerge.triBytes,
    `Expected merge to shrink chunks_tri_data (${beforeMerge.triBytes} -> ${afterMerge.triBytes})`
  );

  // Survivor trigram search must still succeed after merge
  const hitsAfterMerge = store.search({
    queries: ["TrigramNeedle99"],
    scope: "session",
    sessionId: "surv-sess"
  });
  assert.ok(hitsAfterMerge.hits.length >= 1, "Trigram search must still find survivor after FTS5 merge");
  const directTriAfterMerge = store.db
    .prepare(`SELECT source_id FROM chunks_tri WHERE chunks_tri MATCH '"TrigramNeedle99"'`)
    .all();
  assert.ok(directTriAfterMerge.length >= 1, "Direct chunks_tri substring MATCH must succeed after merge");

  // Full optimize mode
  seedAndChurn("opt", 24);
  const beforeOpt = getFtsDataBytes();
  const optRes = store.optimizeFtsIndexes({ full: true });
  assert.equal(optRes.ok, true);
  assert.equal(optRes.mode, "optimize");
  assert.equal(typeof optRes.elapsedMs, "number");
  const afterOpt = getFtsDataBytes();
  assert.ok(
    afterOpt.chunksBytes < beforeOpt.chunksBytes,
    `Expected full optimize to shrink chunks_data (${beforeOpt.chunksBytes} -> ${afterOpt.chunksBytes})`
  );
  assert.ok(
    afterOpt.triBytes < beforeOpt.triBytes,
    `Expected full optimize to shrink chunks_tri_data (${beforeOpt.triBytes} -> ${afterOpt.triBytes})`
  );
  const directTriAfterOpt = store.db
    .prepare(`SELECT source_id FROM chunks_tri WHERE chunks_tri MATCH '"TrigramNeedle99"'`)
    .all();
  assert.ok(directTriAfterOpt.length >= 1, "Direct chunks_tri substring MATCH must succeed after full optimize");

  // Fail-open if chunks_tri table is missing
  const missingTriStore = new ContextModeStore({ dbPath: path.join(tmpDir, "missing-tri.db") });
  stores.push(missingTriStore);
  missingTriStore.open();
  missingTriStore.db.exec("DROP TABLE chunks_tri;");
  assert.equal(missingTriStore.optimizeFtsIndexes({ full: false }).ok, true);
  assert.equal(missingTriStore.optimizeFtsIndexes({ full: true }).ok, true);

  // 2c. pruneByTtl() compacts FTS5 tombstones + runs PRAGMA optimize before WAL checkpoint
  const ttlStore = new ContextModeStore({ dbPath: path.join(tmpDir, "ttl.db") });
  stores.push(ttlStore);
  ttlStore.open();
  ttlStore.indexContent({
    title: "fresh-keep",
    content: "Fresh survivor with UniqueTtlTriNeedle42",
    sourceType: "doc",
    sessionId: "ttl-fresh",
    worktree: tmpDir
  });
  const oldTs = Date.now() - 30 * 24 * 3600 * 1000;
  for (let i = 0; i < 20; i += 1) {
    const r = ttlStore.indexContent({
      title: `stale-${i}`,
      content: `stale row ${i} ` + `obsolete_token_${i}_zzz `.repeat(50),
      sourceType: "doc",
      sessionId: "ttl-stale",
      worktree: tmpDir
    });
    ttlStore.db.prepare("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(oldTs, r.sourceId);
  }
  const ttlBeforeBytes = ttlStore.db.prepare("SELECT COALESCE(SUM(length(block)), 0) AS b FROM chunks_tri_data").get().b;
  const ttlRes = ttlStore.pruneByTtl({ maxAgeDays: 14, vacuum: false });
  assert.equal(ttlRes.ok, true);
  assert.equal(ttlRes.deletedSources, 20);
  const ttlAfterBytes = ttlStore.db.prepare("SELECT COALESCE(SUM(length(block)), 0) AS b FROM chunks_tri_data").get().b;
  assert.ok(
    ttlAfterBytes < ttlBeforeBytes,
    `pruneByTtl must shrink FTS5 tombstones (${ttlBeforeBytes} -> ${ttlAfterBytes})`
  );
  assert.ok(
    ttlStore.db.prepare(`SELECT source_id FROM chunks_tri WHERE chunks_tri MATCH '"TtlTriNeedle42"'`).all().length >= 1
  );

  // 2d. maybeAutoVacuum() OR-threshold unlocks BOTH:
  //   Branch 1: reclaimableBytes >= 2 MiB && reclaimablePct >= 20% (previously deadlocked below 4 MiB!)
  const vacBranch1 = new ContextModeStore({ dbPath: path.join(tmpDir, "vac-2m.db") });
  stores.push(vacBranch1);
  vacBranch1.open();
  const insEv1 = vacBranch1.db.prepare(
    "INSERT INTO events(session_id, worktree, agent, kind, body, created_at) VALUES (?, ?, 'a', 'k', ?, ?)"
  );
  const nowIso = new Date().toISOString();
  vacBranch1._withWriteTx(() => {
    // 1 MiB keeper + 2.8 MiB purgeable -> ~2.8 MiB freelist (<4 MiB old threshold) and ~73% (>=20%)
    insEv1.run("keep", tmpDir, "K".repeat(1024 * 1024), nowIso);
    for (let i = 0; i < 14; i += 1) {
      insEv1.run("drop", tmpDir, "D".repeat(200 * 1024), nowIso);
    }
  });
  vacBranch1.db.prepare("DELETE FROM events WHERE session_id = 'drop'").run();
  const h1 = vacBranch1.getStorageHealth();
  assert.ok(h1.reclaimableBytes >= 2 * 1024 * 1024 && h1.reclaimableBytes < 4 * 1024 * 1024, `Unexpected branch1 freelist: ${JSON.stringify(h1)}`);
  assert.ok(h1.reclaimablePct >= 20);
  const resVac1 = vacBranch1.maybeAutoVacuum();
  assert.equal(resVac1.ok, true);
  assert.equal(resVac1.vacuumed, true, "Default maybeAutoVacuum must unlock at >=2 MiB && >=20%");
  assert.equal(resVac1.reason, "threshold_met");
  assert.equal(resVac1.storageHealth.freelistPages, 0);

  //   Branch 2: reclaimableBytes >= 8 MiB even when reclaimablePct < 20% (previously deadlocked below 25%!)
  const vacBranch2 = new ContextModeStore({ dbPath: path.join(tmpDir, "vac-8m.db") });
  stores.push(vacBranch2);
  vacBranch2.open();
  const insEv2 = vacBranch2.db.prepare(
    "INSERT INTO events(session_id, worktree, agent, kind, body, created_at) VALUES (?, ?, 'a', 'k', ?, ?)"
  );
  const oneMb = "X".repeat(1024 * 1024);
  vacBranch2._withWriteTx(() => {
    // 42 MiB keeper + 9 MiB purgeable -> ~9 MiB freelist (>=8 MiB) at ~17.6% (<20%!)
    for (let i = 0; i < 42; i += 1) insEv2.run("keep", tmpDir, oneMb, nowIso);
    for (let i = 0; i < 9; i += 1) insEv2.run("drop", tmpDir, oneMb, nowIso);
  });
  vacBranch2.db.prepare("DELETE FROM events WHERE session_id = 'drop'").run();
  const h2 = vacBranch2.getStorageHealth();
  assert.ok(h2.reclaimableBytes >= 8 * 1024 * 1024, `Expected >=8 MiB freelist, got ${JSON.stringify(h2)}`);
  assert.ok(h2.reclaimablePct < 20, `Expected <20% pct for OR-branch test, got ${h2.reclaimablePct}%`);

  // Explicit caller option overrides MUST still be honored (must NOT trigger via 8 MiB default!)
  const explicitSkip = vacBranch2.maybeAutoVacuum({ minReclaimableBytes: 500 * 1024 * 1024, minReclaimablePct: 99 });
  assert.equal(explicitSkip.ok, true);
  assert.equal(explicitSkip.vacuumed, false);
  assert.equal(explicitSkip.reason, "below_threshold");

  // Default call unlocks via >= 8 MiB OR-branch even though reclaimablePct < 20%
  const resVac2 = vacBranch2.maybeAutoVacuum();
  assert.equal(resVac2.ok, true);
  assert.equal(resVac2.vacuumed, true, "Default maybeAutoVacuum must unlock at >=8 MiB even when pct < 20%");
  assert.equal(resVac2.reason, "threshold_met");
  assert.equal(resVac2.storageHealth.freelistPages, 0);
});

// =============================================================================
// 3. Wave 2 #6a: post-tool-use.mjs 0-SQLite fast path on benign read_file/view_file,
//    preserved watchdog/DB behavior on run_command/edits/failed reads, and lazy check-identity.js
// =============================================================================
test("v1.20.9-3: post-tool-use.mjs stays 0-SQLite on benign read_file/view_file, preserves run_command/failed read_file watchdog touches, and lazy-loads check-identity.js", (t) => {
  const tmpDir = makeTmpDir("agy-v1209-post-");
  t.after(() => {
    resetConfigCache();
    cleanTmpDir(tmpDir);
  });

  const cfgPath = path.join(tmpDir, "config.json");
  fs.writeFileSync(cfgPath, JSON.stringify({ stallWatchdog: true }), "utf8");
  const sampleFile = path.join(tmpDir, "sample.js");
  fs.writeFileSync(sampleFile, "export const x = 1;\n", "utf8");

  // 3a-i. Non-existent DB is NEVER created or opened on benign read_file / view_file
  const missingDb = path.join(tmpDir, "never-created.db");
  for (const toolName of ["read_file", "view_file"]) {
    const r = runPostHook(
      {
        conversationId: "conv-zero-sql",
        cwd: tmpDir,
        toolCall: { name: toolName, args: { Path: sampleFile, StartLine: 1, EndLine: 20 } },
        toolResponse: "1: export const x = 1;"
      },
      missingDb,
      cfgPath
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    assert.equal(r.stdout.trim(), "{}");
    assert.equal(fs.existsSync(missingDb), false, `Benign ${toolName} must NOT create or open SQLite DB`);
  }

  // 3a-ii. Existing DB + active TOOL_RUNNING (read) watchdog lease is NOT touched on benign read_file / view_file
  const existingDb = path.join(tmpDir, "existing.db");
  let store = new ContextModeStore({ dbPath: existingDb });
  const seedTs = Date.now() - 5000;
  writeWatchdogLease(store, {
    conversationId: "conv-existing-read",
    rootSessionId: "conv-existing-read",
    phase: WATCHDOG_PHASES.TOOL_RUNNING,
    activeTool: "read_file",
    activeToolKind: "read",
    updatedTs: seedTs,
    phaseChangedTs: seedTs,
    lastHeartbeatTs: seedTs
  });
  store.recordFileRead({
    sessionId: "conv-existing-read",
    filePath: sampleFile,
    startLine: 1,
    endLine: 20,
    mtimeMs: fs.statSync(sampleFile).mtimeMs,
    fileSize: fs.statSync(sampleFile).size
  });
  store.close();

  for (const toolName of ["read_file", "view_file"]) {
    const r = runPostHook(
      {
        conversationId: "conv-existing-read",
        cwd: tmpDir,
        toolCall: { name: toolName, args: { Path: sampleFile, StartLine: 1, EndLine: 20 } },
        toolResponse: "1: export const x = 1;"
      },
      existingDb,
      cfgPath
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
  }
  store = new ContextModeStore({ dbPath: existingDb });
  const untouchedLease = readWatchdogLease(store, "conv-existing-read");
  assert.equal(untouchedLease.phase, WATCHDOG_PHASES.TOOL_RUNNING);
  assert.equal(untouchedLease.updatedTs, seedTs, "Benign read_file/view_file must not update watchdog lease in SQLite");
  assert.equal(untouchedLease.lastHeartbeatTs, seedTs);
  store.close();

  // 3b-i. Failed/cancelled read_file STILL touches watchdog AND invalidates pending file_reads
  const rFailedRead = runPostHook(
    {
      conversationId: "conv-existing-read",
      cwd: tmpDir,
      toolCall: { name: "read_file", args: { Path: sampleFile, StartLine: 1, EndLine: 20 } },
      isError: true,
      error: "File read cancelled"
    },
    existingDb,
    cfgPath
  );
  assert.equal(rFailedRead.status, 0, rFailedRead.stderr);
  store = new ContextModeStore({ dbPath: existingDb });
  const afterFailedReadLease = readWatchdogLease(store, "conv-existing-read");
  assert.equal(afterFailedReadLease.phase, WATCHDOG_PHASES.LLM_INFLIGHT, "Failed read_file must still transition watchdog");
  assert.ok(afterFailedReadLease.updatedTs > seedTs);
  const readsAfterFail = store.db
    .prepare("SELECT COUNT(*) AS cnt FROM file_reads WHERE session_id = ?")
    .get("conv-existing-read").cnt;
  assert.equal(readsAfterFail, 0, "Failed read_file must still invalidate pending file_reads entry");
  store.close();

  // 3b-ii. run_command STILL touches watchdog
  const rCmd = runPostHook(
    {
      conversationId: "conv-cmd",
      cwd: tmpDir,
      toolCall: { name: "run_command", args: { CommandLine: "npm test", WaitMsBeforeAsync: 5000 } },
      toolResponse: "all tests passed"
    },
    existingDb,
    cfgPath
  );
  assert.equal(rCmd.status, 0, rCmd.stderr);
  store = new ContextModeStore({ dbPath: existingDb });
  const cmdLease = readWatchdogLease(store, "conv-cmd");
  assert.equal(cmdLease.phase, WATCHDOG_PHASES.LLM_INFLIGHT);
  assert.equal(cmdLease.lastCompletedTool, "run_command");
  store.close();

  // 3c. Lazy-import verification for context/lib/check-identity.js
  const postSrc = fs.readFileSync(POST_HOOK_PATH, "utf8");
  assert.equal(
    /^\s*import\s+[\s\S]*?from\s+["']\.\.\/context\/lib\/check-identity\.js["']/m.test(postSrc),
    false,
    "post-tool-use.mjs must NOT statically import check-identity.js"
  );

  // Use a Node ESM registerHooks / loader probe in isolated subprocesses to verify check-identity.js
  // is NOT loaded on read_file/edit_file and IS loaded on run_checks
  const probeScript = (payloadObj) => `
    import { registerHooks } from "node:module";
    const loaded = [];
    registerHooks({
      load(url, context, nextLoad) {
        loaded.push(url);
        return nextLoad(url, context);
      }
    });
    const { processPostToolPayload } = await import(${JSON.stringify(POST_HOOK_URL)});
    await processPostToolPayload(${JSON.stringify(payloadObj)});
    console.log(JSON.stringify({
      loadedCheckIdentity: loaded.some((u) => u.includes("check-identity.js")),
      loadedStore: loaded.some((u) => u.includes("context/lib/store.js"))
    }));
  `;

  const probeRead = runNodeInline(
    probeScript({
      conversationId: "conv-probe-read",
      cwd: tmpDir,
      toolCall: { name: "read_file", args: { Path: sampleFile } },
      toolResponse: "1: export const x = 1;"
    }),
    {
      AGY_DART_DB_PATH: existingDb,
      AGY_DART_CONFIG_PATH: cfgPath,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      AGY_DART_STALL_WATCHDOG: "1"
    }
  );
  assert.equal(probeRead.status, 0, probeRead.stderr);
  const readProbeOut = JSON.parse(probeRead.stdout.trim());
  assert.equal(readProbeOut.loadedCheckIdentity, false, "Benign read_file must NOT load check-identity.js");
  assert.equal(readProbeOut.loadedStore, false, "Benign read_file must NOT load store.js");

  const probeChecks = runNodeInline(
    probeScript({
      conversationId: "conv-probe-checks",
      cwd: tmpDir,
      toolCall: { name: "run_checks", args: { commands: [{ name: "unit", command: "npm test" }] } },
      toolResponse: "Checks: 1/1 passed\n- [PASS] unit (`npm test`): ok\n"
    }),
    {
      AGY_DART_DB_PATH: existingDb,
      AGY_DART_CONFIG_PATH: cfgPath,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      AGY_DART_STALL_WATCHDOG: "1"
    }
  );
  assert.equal(probeChecks.status, 0, probeChecks.stderr);
  const checksProbeOut = JSON.parse(probeChecks.stdout.trim());
  assert.equal(checksProbeOut.loadedCheckIdentity, true, "run_checks must lazily load check-identity.js");
  assert.equal(checksProbeOut.loadedStore, true, "run_checks must persist verification receipt to store");
});

// =============================================================================
// 4. Wave 2 #6b: hook-bootstrap.mjs polyglot invariants, early compile-cache
//    activation before entry script import, fail-open & symlink protection
// =============================================================================
test("v1.20.9-4: hook-bootstrap.mjs preserves polyglot invariants, matches hooks.json, activates compile-cache BEFORE hook import, enforces realpath, and fails open", (t) => {
  const tmpDir = makeTmpDir("agy-v1209-boot-");
  t.after(() => cleanTmpDir(tmpDir));

  // 4a. Polyglot character invariants & hooks.json byte-for-byte parity
  const repoHooks = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks.json"), "utf8"));
  const lc = repoHooks["agy-dart-lifecycle"];
  const hookPairs = [
    ["SessionStart", lc.SessionStart[0].command, "./hooks/session-start.mjs"],
    ["PreToolUse", lc.PreToolUse[0].hooks[0].command, "./hooks/pre-tool-use.mjs"],
    ["PostToolUse", lc.PostToolUse[0].hooks[0].command, "./hooks/post-tool-use.mjs"],
    ["PreInvocation", lc.PreInvocation[0].command, "./hooks/pre-invocation.mjs"],
    ["Stop", lc.Stop[0].command, "./hooks/stop.mjs"]
  ];
  const trickyRoot = path.join(tmpDir, "space & $HOME %TMP% 中文");
  for (const [label, jsonCmd, relPath] of hookPairs) {
    const built = buildHookBootstrapCommand("agy-dart", relPath);
    assert.equal(jsonCmd, built, `hooks.json ${label} must match buildHookBootstrapCommand identically`);
    for (const cmd of [built, buildHookBootstrapCommand("agy-dart", relPath, { pinnedRoot: trickyRoot })]) {
      assert.ok(cmd.startsWith("node -e /\\''/;"));
      assert.ok(cmd.endsWith(";//'"));
      const body = cmd.slice("node -e /\\''/;".length, -";//'".length);
      assert.equal(/[ "'&|<>`$%!]/.test(body), false, `Forbidden polyglot char in ${label}: ${body}`);
    }
  }

  // 4b. Early compile-cache activation runs BEFORE entry script top-level evaluation
  //     and passes { pluginRoot: realpath(root), version: plugin.json.version }
  const fakePlugin = path.join(tmpDir, "early-plugin");
  const orderLog = path.join(tmpDir, "order.jsonl");
  fs.mkdirSync(path.join(fakePlugin, "hooks"), { recursive: true });
  fs.writeFileSync(
    path.join(fakePlugin, "plugin.json"),
    JSON.stringify({ name: "agy-dart", version: "9.8.7-early" }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(fakePlugin, "hooks", "compile-cache.mjs"),
    `
    import fs from "node:fs";
    export function enableVersionedCompileCache(opts = {}) {
      fs.appendFileSync(${JSON.stringify(orderLog)}, JSON.stringify({ step: "compile-cache", opts }) + "\\n", "utf8");
      return { enabled: true };
    }
    `,
    "utf8"
  );
  fs.writeFileSync(
    path.join(fakePlugin, "hooks", "pre-invocation.mjs"),
    `
    import fs from "node:fs";
    fs.appendFileSync(${JSON.stringify(orderLog)}, JSON.stringify({ step: "entry-script", argv1: process.argv[1] }) + "\\n", "utf8");
    console.log(JSON.stringify({ ok: true }));
    `,
    "utf8"
  );

  const preInvCmd = buildHookBootstrapCommand("agy-dart", "./hooks/pre-invocation.mjs");
  const makeCleanEnv = (overrides = {}) => {
    const env = {
      ...process.env,
      PLUGIN_ROOT: fakePlugin,
      AGY_PLUGIN_ROOT: "",
      ANTIGRAVITY_CONFIG_DIR: "",
      GEMINI_CONFIG_DIR: "",
      GEMINI_HOME: "",
      USERPROFILE: tmpDir,
      HOME: tmpDir
    };
    delete env.NODE_TEST_CONTEXT;
    delete env.AGY_DART_DISABLE_COMPILE_CACHE;
    delete env.AGY_DART_COMPILE_CACHE_DIR;
    for (const [k, v] of Object.entries(overrides)) {
      if (v === undefined) delete env[k];
      else env[k] = String(v);
    }
    return env;
  };

  // Run via shell: true (cmd /d /s /c on Windows, sh -c on POSIX)
  const earlyRes = spawnSync(preInvCmd, {
    shell: true,
    cwd: tmpDir,
    input: "{}",
    encoding: "utf8",
    timeout: 8000,
    windowsHide: true,
    env: makeCleanEnv()
  });
  assert.equal(earlyRes.status, 0, earlyRes.stderr);
  assert.equal(earlyRes.stderr, "");
  assert.deepEqual(JSON.parse(earlyRes.stdout.trim()), { ok: true });

  const events = fs
    .readFileSync(orderLog, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  assert.equal(events.length, 2, `Expected 2 ordered events, got: ${JSON.stringify(events)}`);
  assert.equal(events[0].step, "compile-cache", "compile-cache MUST run BEFORE entry script import");
  assert.equal(events[0].opts.pluginRoot, fs.realpathSync(fakePlugin));
  assert.equal(events[0].opts.version, "9.8.7-early");
  assert.equal(events[1].step, "entry-script");
  assert.equal(events[1].argv1, fs.realpathSync(path.join(fakePlugin, "hooks", "pre-invocation.mjs")));

  // Also test non-verbatim `spawnSync("cmd", ["/c", cmd])` on Windows
  if (process.platform === "win32") {
    fs.rmSync(orderLog, { force: true });
    const nonVerbatimRes = spawnSync("cmd", ["/c", preInvCmd], {
      cwd: tmpDir,
      input: "{}",
      encoding: "utf8",
      timeout: 8000,
      windowsHide: true,
      env: makeCleanEnv()
    });
    assert.equal(nonVerbatimRes.status, 0, nonVerbatimRes.stderr);
    assert.equal(nonVerbatimRes.stderr, "");
    assert.deepEqual(JSON.parse(nonVerbatimRes.stdout.trim()), { ok: true });
    const nvEvents = fs
      .readFileSync(orderLog, "utf8")
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    assert.deepEqual(
      nvEvents.map((e) => e.step),
      ["compile-cache", "entry-script"]
    );
  }

  // Respects AGY_DART_DISABLE_COMPILE_CACHE=1 and NODE_TEST_CONTEXT (without override) by skipping compile-cache import
  for (const [label, envOver] of [
    ["disabled", { AGY_DART_DISABLE_COMPILE_CACHE: "1" }],
    ["node-test-context", { NODE_TEST_CONTEXT: "child-v8" }]
  ]) {
    fs.rmSync(orderLog, { force: true });
    const skipRes = spawnSync(preInvCmd, {
      shell: true,
      cwd: tmpDir,
      input: "{}",
      encoding: "utf8",
      timeout: 8000,
      windowsHide: true,
      env: makeCleanEnv(envOver)
    });
    assert.equal(skipRes.status, 0, skipRes.stderr);
    assert.deepEqual(JSON.parse(skipRes.stdout.trim()), { ok: true });
    const skipEvents = fs
      .readFileSync(orderLog, "utf8")
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    assert.deepEqual(
      skipEvents.map((e) => e.step),
      ["entry-script"],
      `Bootstrap must skip compile-cache under ${label}`
    );
  }

  // 4c. Fail-open when compile-cache.mjs throws at import or inside enableVersionedCompileCache
  fs.writeFileSync(
    path.join(fakePlugin, "hooks", "compile-cache.mjs"),
    `throw new Error("simulated compile-cache explosion");\n`,
    "utf8"
  );
  const failOpenRes = spawnSync(preInvCmd, {
    shell: true,
    cwd: tmpDir,
    input: "{}",
    encoding: "utf8",
    timeout: 8000,
    windowsHide: true,
    env: makeCleanEnv()
  });
  assert.equal(failOpenRes.status, 0, failOpenRes.stderr);
  assert.equal(failOpenRes.stderr, "");
  assert.deepEqual(JSON.parse(failOpenRes.stdout.trim()), { ok: true });

  // 4d. Symlink escape on hooks/compile-cache.mjs MUST be blocked by realpathSync + ok(rd, rc)
  const symPlugin = path.join(tmpDir, "sym-cc-plugin");
  const outsideDir = path.join(tmpDir, "outside-cc");
  const pwnMarker = path.join(tmpDir, "pwn-cc.txt");
  fs.mkdirSync(path.join(symPlugin, "hooks"), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(symPlugin, "plugin.json"), JSON.stringify({ name: "agy-dart", version: "1.20.9" }), "utf8");
  fs.writeFileSync(
    path.join(symPlugin, "hooks", "pre-invocation.mjs"),
    `console.log(JSON.stringify({ safe: true }));\n`,
    "utf8"
  );
  const evilCc = path.join(outsideDir, "evil-compile-cache.mjs");
  fs.writeFileSync(
    evilCc,
    `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(pwnMarker)}, "PWN"); export function enableVersionedCompileCache() {}\n`,
    "utf8"
  );
  let madeSym = false;
  try {
    fs.symlinkSync(evilCc, path.join(symPlugin, "hooks", "compile-cache.mjs"), "file");
    madeSym = true;
  } catch {
    // On Windows without Developer Mode, symlinkSync("file") may require privilege; skip symlink check cleanly
  }
  if (madeSym) {
    const symRes = spawnSync(preInvCmd, {
      shell: true,
      cwd: tmpDir,
      input: "{}",
      encoding: "utf8",
      timeout: 8000,
      windowsHide: true,
      env: makeCleanEnv({ PLUGIN_ROOT: symPlugin })
    });
    assert.equal(symRes.status, 0, symRes.stderr);
    assert.equal(symRes.stderr, "");
    assert.deepEqual(JSON.parse(symRes.stdout.trim()), { safe: true });
    assert.equal(fs.existsSync(pwnMarker), false, "Escaping hooks/compile-cache.mjs symlink MUST NOT be imported");
  }
});

// =============================================================================
// 5. Extended hot-path isolated-subprocess module-load probes:
//    PreToolUse exempt paths & Stop no-DB path must never pull in heavy modules
//    (including via transitive imports), while positive controls confirm loads.
// =============================================================================
test("v1.20.9-5: isolated subprocess registerHooks probe guards PreToolUse exempt paths & Stop no-DB path against heavy transitive imports", (t) => {
  const tmpDir = makeTmpDir("agy-v1209-hotprobe-");
  t.after(() => cleanTmpDir(tmpDir));

  const cfgPath = path.join(tmpDir, "config.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({ readHook: true, cliFilter: true, sensitiveFileGuard: "off", stallWatchdog: true }),
    "utf8"
  );

  const preloadPath = path.join(tmpDir, "loader-probe.mjs");
  const reportPath = path.join(tmpDir, "loader-report.json");
  fs.writeFileSync(
    preloadPath,
    `
    import fs from "node:fs";
    import { registerHooks } from "node:module";
    const resolved = [];
    const loaded = [];
    registerHooks({
      resolve(specifier, context, nextResolve) {
        resolved.push(specifier);
        return nextResolve(specifier, context);
      },
      load(url, context, nextLoad) {
        loaded.push(url);
        return nextLoad(url, context);
      }
    });
    process.on("exit", () => {
      if (process.env.AGY_PROBE_REPORT) {
        fs.writeFileSync(process.env.AGY_PROBE_REPORT, JSON.stringify({ resolved, loaded }), "utf8");
      }
    });
    `,
    "utf8"
  );
  const preloadUrl = pathToFileURL(preloadPath).href;

  const runProbedCli = (entryPath, payload, envOverrides = {}) => {
    fs.rmSync(reportPath, { force: true });
    const env = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith("AGY_DART_") || k.startsWith("CONTEXT_MODE_")) continue;
      env[k] = v;
    }
    env.AGY_PROBE_REPORT = reportPath;
    env.AGY_DART_CONFIG_PATH = cfgPath;
    env.AGY_DART_DISABLE_COMPILE_CACHE = "1";
    env.AGY_DART_STALL_WATCHDOG = "1";
    for (const [k, v] of Object.entries(envOverrides)) {
      if (v === undefined) delete env[k];
      else env[k] = String(v);
    }

    const res = spawnSync(process.execPath, ["--import", preloadUrl, entryPath], {
      cwd: ROOT,
      input: payload === undefined ? "" : JSON.stringify(payload),
      env,
      encoding: "utf8",
      timeout: 10000,
      windowsHide: true
    });
    assert.equal(fs.existsSync(reportPath), true, `Probe report missing for ${entryPath}: stderr=${res.stderr}`);
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    const all = [...(report.resolved || []), ...(report.loaded || [])].map((s) => String(s).replace(/\\/g, "/"));
    const has = (needle) => all.some((u) => u.includes(needle));
    return {
      res,
      loadedStore: has("context/lib/store.js"),
      loadedFilterRules: has("hooks/filter-rules.mjs"),
      loadedCacheAnalyzer: has("context/lib/cache-analyzer.js"),
      loadedWatchdogLease: has("context/lib/watchdog-lease"),
      loadedSqlite: has("node:sqlite")
    };
  };

  // 5a. PreToolUse exempt fast paths: SKILL.md, AGENTS.md, binary (.png/.pdf), unmanaged tool
  const missingPreDb = path.join(tmpDir, "missing-pre.db");
  const skillFile = path.join(tmpDir, "SKILL.md");
  const agentsFile = path.join(tmpDir, "AGENTS.md");
  const pngFile = path.join(tmpDir, "diagram.png");
  const pdfFile = path.join(tmpDir, "spec.pdf");
  const sourceFile = path.join(tmpDir, "app.js");
  fs.writeFileSync(skillFile, "# Skill\n", "utf8");
  fs.writeFileSync(agentsFile, "# Agents\n", "utf8");
  fs.writeFileSync(pngFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  fs.writeFileSync(pdfFile, "%PDF-1.7\n", "utf8");
  fs.writeFileSync(sourceFile, "export const answer = 42;\n", "utf8");

  const exemptCases = [
    ["read_file SKILL.md", { conversationId: "conv-pre-skill", cwd: tmpDir, toolCall: { name: "read_file", args: { Path: skillFile } } }],
    ["read_file AGENTS.md", { conversationId: "conv-pre-agents", cwd: tmpDir, toolCall: { name: "read_file", args: { Path: agentsFile } } }],
    ["read_file binary .png", { conversationId: "conv-pre-png", cwd: tmpDir, toolCall: { name: "read_file", args: { Path: pngFile } } }],
    ["read_file binary .pdf", { conversationId: "conv-pre-pdf", cwd: tmpDir, toolCall: { name: "read_file", args: { Path: pdfFile } } }],
    ["unmanaged edit_file", { conversationId: "conv-pre-edit", cwd: tmpDir, toolCall: { name: "edit_file", args: { Path: sourceFile, Target: "42", Replacement: "43" } } }]
  ];

  for (const [label, payload] of exemptCases) {
    const out = runProbedCli(PRE_HOOK_PATH, payload, { AGY_DART_DB_PATH: missingPreDb });
    assert.equal(out.res.status, 0, `${label}: ${out.res.stderr}`);
    assert.equal(out.res.stderr, "", `${label}: expected 0B stderr`);
    assert.deepEqual(JSON.parse(out.res.stdout.trim()), { decision: "allow" }, `${label}: expected allow`);
    assert.equal(out.loadedStore, false, `${label} must NOT load context/lib/store.js`);
    assert.equal(out.loadedFilterRules, false, `${label} must NOT load hooks/filter-rules.mjs`);
    assert.equal(out.loadedCacheAnalyzer, false, `${label} must NOT load context/lib/cache-analyzer.js`);
    assert.equal(out.loadedWatchdogLease, false, `${label} must NOT load context/lib/watchdog-lease*`);
    assert.equal(out.loadedSqlite, false, `${label} must NOT load node:sqlite`);
    assert.equal(fs.existsSync(missingPreDb), false, `${label} must NOT create SQLite DB`);
  }

  // 5b. Stop hook no-DB fast path in an empty temp directory
  const emptyStopDir = path.join(tmpDir, "empty-stop");
  fs.mkdirSync(emptyStopDir, { recursive: true });
  const missingStopDb = path.join(emptyStopDir, "missing-stop.db");
  const stopNoDb = runProbedCli(
    STOP_HOOK_PATH,
    { conversationId: "conv-stop-nodb", cwd: emptyStopDir },
    { AGY_DART_DB_PATH: missingStopDb }
  );
  assert.equal(stopNoDb.res.status, 0, stopNoDb.res.stderr);
  assert.equal(stopNoDb.res.stderr, "");
  assert.deepEqual(JSON.parse(stopNoDb.res.stdout.trim()), { decision: "allow" });
  assert.equal(stopNoDb.loadedStore, false, "Stop no-DB fast path must NOT load context/lib/store.js");
  assert.equal(stopNoDb.loadedFilterRules, false, "Stop no-DB fast path must NOT load hooks/filter-rules.mjs");
  assert.equal(stopNoDb.loadedCacheAnalyzer, false, "Stop no-DB fast path must NOT load context/lib/cache-analyzer.js");
  assert.equal(stopNoDb.loadedWatchdogLease, false, "Stop no-DB fast path must NOT load context/lib/watchdog-lease*");
  assert.equal(stopNoDb.loadedSqlite, false, "Stop no-DB fast path must NOT load node:sqlite");
  assert.equal(fs.existsSync(missingStopDb), false, "Stop no-DB fast path must NOT create DB file");

  // 5c. Positive controls: verify guarded PreToolUse & seeded Stop DO trigger probe flags
  const posPreDb = path.join(tmpDir, "pos-pre.db");
  const preCmdPos = runProbedCli(
    PRE_HOOK_PATH,
    { conversationId: "conv-pre-cmd", cwd: tmpDir, toolCall: { name: "run_command", args: { CommandLine: "git log" } } },
    { AGY_DART_DB_PATH: posPreDb }
  );
  assert.equal(preCmdPos.res.status, 0, preCmdPos.res.stderr);
  assert.equal(preCmdPos.res.stderr, "");
  const preCmdVerdict = JSON.parse(preCmdPos.res.stdout.trim());
  assert.equal(preCmdVerdict.decision, "allow");
  assert.match(preCmdVerdict.overwrite?.CommandLine || "", /cli-filter\.mjs/);
  assert.equal(preCmdPos.loadedStore, true, "Positive control: run_command must load store.js");
  assert.equal(preCmdPos.loadedFilterRules, true, "Positive control: run_command must load filter-rules.mjs");
  assert.equal(preCmdPos.loadedSqlite, true, "Positive control: run_command must load node:sqlite");

  const preSourcePos = runProbedCli(
    PRE_HOOK_PATH,
    { conversationId: "conv-pre-src", cwd: tmpDir, toolCall: { name: "read_file", args: { Path: sourceFile } } },
    { AGY_DART_DB_PATH: posPreDb }
  );
  assert.equal(preSourcePos.res.status, 0, preSourcePos.res.stderr);
  assert.equal(preSourcePos.res.stderr, "");
  assert.equal(preSourcePos.loadedStore, true, "Positive control: non-exempt read_file must load store.js");
  assert.equal(preSourcePos.loadedSqlite, true, "Positive control: non-exempt read_file must load node:sqlite");
  assert.equal(preSourcePos.loadedFilterRules, false, "Non-exempt read_file still must NOT load filter-rules.mjs");

  const posStopDb = path.join(tmpDir, "pos-stop.db");
  let stopStore = new ContextModeStore({ dbPath: posStopDb });
  const seedTs = Date.now() - 5000;
  writeWatchdogLease(stopStore, {
    conversationId: "conv-stop-pos",
    rootSessionId: "conv-stop-pos",
    phase: WATCHDOG_PHASES.LLM_INFLIGHT,
    cwd: tmpDir,
    startedTs: seedTs,
    updatedTs: seedTs,
    phaseChangedTs: seedTs,
    lastHeartbeatTs: seedTs
  });
  stopStore.close();
  assert.equal(fs.existsSync(posStopDb), true, "Seeded Stop DB must exist before positive control run");

  const stopPos = runProbedCli(
    STOP_HOOK_PATH,
    { conversationId: "conv-stop-pos", cwd: tmpDir },
    { AGY_DART_DB_PATH: posStopDb }
  );
  assert.equal(stopPos.res.status, 0, stopPos.res.stderr);
  assert.equal(stopPos.res.stderr, "");
  assert.deepEqual(JSON.parse(stopPos.res.stdout.trim()), { decision: "allow" });
  assert.equal(stopPos.loadedStore, true, "Positive control: seeded Stop must load store.js");
  assert.equal(stopPos.loadedWatchdogLease, true, "Positive control: seeded Stop must load watchdog-lease");
  assert.equal(stopPos.loadedSqlite, true, "Positive control: seeded Stop must load node:sqlite");
  stopStore = new ContextModeStore({ dbPath: posStopDb });
  assert.equal(readWatchdogLease(stopStore, "conv-stop-pos")?.phase, WATCHDOG_PHASES.IDLE);
  stopStore.close();

  // 5d. Transitive-import sensitivity self-check: heavy dep imported via an intermediate module must trip the probe
  const midModPath = path.join(tmpDir, "intermediate-helper.mjs");
  const entryModPath = path.join(tmpDir, "transitive-hot-entry.mjs");
  fs.writeFileSync(
    midModPath,
    `export { ContextModeStore } from ${JSON.stringify(pathToFileURL(path.join(ROOT, "context", "lib", "store.js")).href)};\n`,
    "utf8"
  );
  fs.writeFileSync(
    entryModPath,
    `import { ContextModeStore } from "./intermediate-helper.mjs";\nconsole.log(JSON.stringify({ ok: typeof ContextModeStore === "function" }));\n`,
    "utf8"
  );
  const transitiveCheck = runProbedCli(entryModPath, undefined);
  assert.equal(transitiveCheck.res.status, 0, transitiveCheck.res.stderr);
  assert.equal(transitiveCheck.loadedStore, true, "Probe must detect store.js imported via an intermediate module");
  assert.equal(transitiveCheck.loadedSqlite, true, "Probe must detect node:sqlite imported transitively through store.js");
});
