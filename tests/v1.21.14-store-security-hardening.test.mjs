import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { isSafeRegex } from "../context/lib/regex-safety.js";
import { redactSecrets } from "../context/lib/security.js";
import { ContextModeStore, sanitizeFtsQuery, sanitizeTrigramQuery } from "../context/lib/store.js";
import { createSummaryDbReader } from "../context/lib/store/settings-maintenance.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeTmpDir(prefix = "agy-v12114-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

function runMcpSession(scriptPath, requests, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, ...extraEnv }
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      reject(new Error(`MCP session timed out: ${stderr || stdout}`));
    }, 15000);
    timer.unref();

    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const responses = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      resolve({ code, responses, stderr });
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "v12114-test", version: "1.0" }
        }
      }) + "\n"
    );
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    for (const req of requests) {
      child.stdin.write(JSON.stringify(req) + "\n");
    }
    child.stdin.end();
  });
}

// =============================================================================
// 1. store.js: close() resets _hookBusyAborted for clean reopen
// =============================================================================
test("v1.21.14-1: ContextModeStore.close() resets _hookBusyAborted so a closed hook-mode store can reopen cleanly", (t) => {
  const tmpDir = makeTmpDir("agy-v12114-t1-");
  const dbPath = path.join(tmpDir, "hook.db");
  const store = new ContextModeStore({
    dbPath,
    hookMode: true,
    busyTimeoutMs: 10,
    maxBusyRetries: 1,
    maxRetryDeadlineMs: 25
  });
  let locker = null;
  t.after(() => {
    try {
      locker?.exec("ROLLBACK;");
    } catch {}
    try {
      locker?.close();
    } catch {}
    try {
      store.close();
    } catch {}
    cleanDir(tmpDir);
  });

  store.open();
  store.setMeta("init_ok", "1");

  locker = new DatabaseSync(dbPath);
  locker.exec("BEGIN IMMEDIATE;");
  locker.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('lock_holder', '1')").run();

  assert.throws(
    () => store.setMeta("contended_write", "1"),
    /database is locked|SQLITE_BUSY/i,
    "Contended write in hook mode should fail fast"
  );
  assert.equal(store._hookBusyAborted, true, "Exhausted hook busy budget must set _hookBusyAborted");

  assert.throws(
    () => store._withBusyRetry(() => 1),
    /busy budget already exhausted/i,
    "Subsequent writes must short-circuit while _hookBusyAborted is set"
  );

  // close() must reset _hookBusyAborted & _writeTxDepth
  store.close();
  assert.equal(store._hookBusyAborted, false, "close() must reset _hookBusyAborted to false");
  assert.equal(store._writeTxDepth, 0);

  locker.exec("ROLLBACK;");
  locker.close();
  locker = null;

  // Reopening the same store instance must now succeed cleanly
  store.open();
  store.setMeta("post_reopen", "ok");
  assert.equal(store.getMeta("post_reopen", null), "ok");
});

// =============================================================================
// 2. store/settings-maintenance.js: lazy-load watchdog-summaries isolation
// =============================================================================
test("v1.21.14-2: loading store.js does not pull watchdog modules; createSummaryDbReader lazy-loads watchdog-summaries synchronously", (t) => {
  const tmpDir = makeTmpDir("agy-v12114-t2-");
  const dbPath = path.join(tmpDir, "isolated.db");
  t.after(() => cleanDir(tmpDir));

  // 2a. Subprocess module-hook probe: importing store.js & performing normal CRUD loads ZERO watchdog-* modules
  const storeUrl = pathToFileURL(path.join(ROOT, "context", "lib", "store.js")).href;
  const probeCode = `
    import module from "node:module";
    const loaded = [];
    module.registerHooks({
      resolve(specifier, context, nextResolve) {
        const res = nextResolve(specifier, context);
        if (res?.url) loaded.push(res.url);
        return res;
      }
    });
    const { ContextModeStore } = await import(${JSON.stringify(storeUrl)});
    const store = new ContextModeStore({ dbPath: ${JSON.stringify(dbPath)} });
    store.open();
    store.indexContent({ sessionId: "s1", worktree: ${JSON.stringify(tmpDir)}, label: "doc", content: "hello lazy world" });
    store.search({ queries: ["lazy"], sessionId: "s1", worktree: ${JSON.stringify(tmpDir)} });
    store.close();
    const watchdogHits = loaded.filter((u) => /watchdog-(?:lease|lease-core|summaries|transcript)\\.js/i.test(u));
    process.stdout.write(JSON.stringify({ total: loaded.length, watchdogHits }));
  `;
  const probe = spawnSync(process.execPath, ["--input-type=module", "-e", probeCode], {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, AGY_DART_DISABLE_COMPILE_CACHE: "1" }
  });
  assert.equal(probe.status, 0, `Subprocess probe failed: ${probe.stderr}`);
  const probeData = JSON.parse(probe.stdout);
  assert.deepEqual(
    probeData.watchdogHits,
    [],
    `store.js must not eagerly load watchdog modules, found: ${JSON.stringify(probeData.watchdogHits)}`
  );

  // 2b. Live lazy-load path: createSummaryDbReader resolves annotation archived status & parentId from watchdog-summaries.js
  const agRoot = path.join(tmpDir, "ag-root");
  const annDir = path.join(agRoot, "annotations");
  fs.mkdirSync(annDir, { recursive: true });
  const sumDbPath = path.join(agRoot, "conversation_summaries.db");
  const sdb = new DatabaseSync(sumDbPath);
  sdb.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT,
      parent_conversation_id TEXT,
      nesting_depth INTEGER,
      agent_name TEXT,
      killed INTEGER,
      archived INTEGER
    );
    CREATE TABLE conversation_parents (
      conversation_id TEXT PRIMARY KEY,
      parent_id TEXT
    );
  `);
  sdb
    .prepare(
      "INSERT INTO conversation_summaries (conversation_id, title, parent_conversation_id, nesting_depth, agent_name, killed, archived) VALUES (?, ?, '', 0, '', 0, 0)"
    )
    .run("child-conv-1", "Child task");
  sdb
    .prepare("INSERT INTO conversation_parents (conversation_id, parent_id) VALUES (?, ?)")
    .run("child-conv-1", "parent-conv-99");
  sdb.close();

  fs.writeFileSync(path.join(annDir, "child-conv-1.pbtxt"), 'archived: true\n', "utf8");

  const prevSumEnv = process.env.AGY_DART_SUMMARY_DB_PATH;
  process.env.AGY_DART_SUMMARY_DB_PATH = sumDbPath;
  const reader = createSummaryDbReader(DatabaseSync, { allowDefaultDb: false });
  try {
    const info = reader.lookup("child-conv-1");
    assert.equal(info.title, "Child task");
    assert.equal(info.parentId, "parent-conv-99", "Lazy readConversationParentId must resolve parent_id");
    assert.equal(info.isSubagent, true);
    assert.equal(info.archived, true, "Lazy parseAnnotationArchivedStatus must resolve pbtxt archived: true");
  } finally {
    reader.close();
    if (prevSumEnv === undefined) delete process.env.AGY_DART_SUMMARY_DB_PATH;
    else process.env.AGY_DART_SUMMARY_DB_PATH = prevSumEnv;
  }
});

// =============================================================================
// 3. store/fts.js: skip FTS5 full-table DELETE on brand-new source_id writes
// =============================================================================
test("v1.21.14-3: indexContent and indexDocuments skip FTS5 DELETE on brand-new source_id and run DELETE only when replacing existing source_id", (t) => {
  const tmpDir = makeTmpDir("agy-v12114-t3-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "fts.db") });
  store.open();
  t.after(() => {
    store.close();
    cleanDir(tmpDir);
  });

  const executedDeletes = [];
  const origPrepare = store.db.prepare.bind(store.db);
  store.db.prepare = (sql) => {
    const stmt = origPrepare(sql);
    if (/^\s*DELETE\s+FROM\s+chunks(?:_tri)?\s+WHERE\s+source_id\s*=/i.test(sql)) {
      const origRun = stmt.run.bind(stmt);
      stmt.run = (...args) => {
        executedDeletes.push({ sql: sql.trim(), args });
        return origRun(...args);
      };
    }
    return stmt;
  };

  // 3a. indexContent: auto-generated fresh source_id -> 0 FTS5 DELETEs
  executedDeletes.length = 0;
  store.indexContent({
    sessionId: "s-fts",
    worktree: tmpDir,
    label: "fresh-auto",
    content: "FreshAutoToken1111"
  });
  assert.equal(executedDeletes.length, 0, "Brand-new auto source_id must not run FTS5 DELETE");

  // 3b. indexContent: first-time explicit source_id -> 0 FTS5 DELETEs
  executedDeletes.length = 0;
  store.indexContent({
    sessionId: "s-fts",
    worktree: tmpDir,
    label: "custom-v1",
    sourceId: "custom-src-1",
    content: "OldVersionContent2222"
  });
  assert.equal(executedDeletes.length, 0, "First-time explicit source_id must not run FTS5 DELETE");

  // 3c. indexContent: replacing existing source_id -> runs BOTH chunks & chunks_tri DELETEs and leaves zero stale hits
  executedDeletes.length = 0;
  store.indexContent({
    sessionId: "s-fts",
    worktree: tmpDir,
    label: "custom-v2",
    sourceId: "custom-src-1",
    content: "NewVersionContent3333"
  });
  assert.equal(executedDeletes.length, 2, "Replacing existing source_id must delete old chunks & chunks_tri");
  assert.equal(store.search({ queries: ["OldVersionContent2222"], sessionId: "s-fts", worktree: tmpDir }).totalMatches, 0);
  assert.equal(store.search({ queries: ["NewVersionContent3333"], sessionId: "s-fts", worktree: tmpDir }).totalMatches, 1);

  // 3d. indexDocuments: auto-generated & first-time explicit -> 0 DELETEs; overwrite -> 2 DELETEs
  executedDeletes.length = 0;
  store.indexDocuments({
    sessionId: "s-fts",
    worktree: tmpDir,
    label: "docs-auto",
    documents: [{ relPath: "a.md", content: "DocsAutoFresh4444" }]
  });
  assert.equal(executedDeletes.length, 0, "Brand-new indexDocuments auto source_id must not run FTS5 DELETE");

  executedDeletes.length = 0;
  store.indexDocuments({
    sessionId: "s-fts",
    worktree: tmpDir,
    label: "docs-explicit-v1",
    sourceId: "custom-docs-1",
    documents: [{ relPath: "a.md", content: "DocsOldNeedle5555" }]
  });
  assert.equal(executedDeletes.length, 0, "First-time explicit indexDocuments source_id must not run FTS5 DELETE");

  executedDeletes.length = 0;
  store.indexDocuments({
    sessionId: "s-fts",
    worktree: tmpDir,
    label: "docs-explicit-v2",
    sourceId: "custom-docs-1",
    documents: [{ relPath: "a.md", content: "DocsNewNeedle6666" }]
  });
  assert.equal(executedDeletes.length, 2, "Replacing existing indexDocuments source_id must delete old chunks & chunks_tri");
  assert.equal(store.search({ queries: ["DocsOldNeedle5555"], sessionId: "s-fts", worktree: tmpDir }).totalMatches, 0);
  assert.equal(store.search({ queries: ["DocsNewNeedle6666"], sessionId: "s-fts", worktree: tmpDir }).totalMatches, 1);
});

// =============================================================================
// 4. store/schema.js: Unicode fullwidth punctuation splits FTS5 tokens cleanly
// =============================================================================
test("v1.21.14-4: sanitizeFtsQuery and sanitizeTrigramQuery split CJK/Unicode fullwidth punctuation and recall multi-clause queries", (t) => {
  // Unit assertions across CJK, Kana, Hangul, accented Latin, ASCII, and fullwidth whitespace/punctuation
  assert.equal(sanitizeFtsQuery("缓存失效，如何修复"), '"缓存失效" "如何修复"');
  assert.equal(sanitizeTrigramQuery("缓存失效，如何修复"), '"缓存失效" "如何修复"');
  assert.equal(
    sanitizeFtsQuery("报错：内存溢出（OOM）？！【测试】、处理—方法…\u3000结束"),
    '"报错" "内存溢出" "OOM" "测试" "处理" "方法" "结束"'
  );
  assert.equal(
    sanitizeTrigramQuery("报错：内存溢出（OOM）？！【测试】、处理—方法…\u3000结束"),
    '"内存溢出" "OOM"'
  );
  assert.equal(sanitizeFtsQuery("サーバーエラー：接続失敗"), '"サーバーエラー" "接続失敗"');
  assert.equal(sanitizeTrigramQuery("サーバーエラー：接続失敗"), '"サーバーエラー" "接続失敗"');
  assert.equal(sanitizeFtsQuery("캐시_만료：복구방법"), '"캐시_만료" "복구방법"');
  assert.equal(sanitizeFtsQuery("café—naïve résumé_2026"), '"café" "naïve" "résumé_2026"');
  assert.equal(sanitizeFtsQuery("，。：？！（）【】、—…\u3000"), "");
  assert.equal(sanitizeTrigramQuery("，。：？！（）【】、—…\u3000"), "");

  // End-to-end SQLite FTS5 search verification
  const tmpDir = makeTmpDir("agy-v12114-t4-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "cjk-punct.db") });
  t.after(() => {
    store.close();
    cleanDir(tmpDir);
  });

  store.indexContent({
    sessionId: "s-cjk",
    worktree: tmpDir,
    label: "runbook.md",
    content: [
      "## 故障排查",
      "当系统出现缓存失效问题时，请先检查上游配置，然后参考手册了解如何修复连接池。",
      "Japanese note: サーバーエラー発生時の接続失敗リカバリ手順。",
      "Korean note: 캐시_만료 상황에서 복구방법 안내.",
      "French note: résumé du café naïve_2026."
    ].join("\n")
  });

  const cjkRes = store.search({ queries: ["缓存失效，如何修复"], sessionId: "s-cjk", worktree: tmpDir });
  assert.equal(cjkRes.totalMatches, 1, "Fullwidth comma in CJK query must not merge into an unmatchable single phrase");
  assert.ok(cjkRes.hits[0].snippet.includes("缓存失效"));

  const jpRes = store.search({ queries: ["サーバーエラー：接続失敗"], sessionId: "s-cjk", worktree: tmpDir });
  assert.equal(jpRes.totalMatches, 1);

  const krRes = store.search({ queries: ["캐시_만료：복구방법"], sessionId: "s-cjk", worktree: tmpDir });
  assert.equal(krRes.totalMatches, 1);

  const frRes = store.search({ queries: ["café—naïve"], sessionId: "s-cjk", worktree: tmpDir });
  assert.equal(frRes.totalMatches, 1);
});

// =============================================================================
// 5. store/settings-maintenance.js: maybeAutoVacuum & pruneByTtl intervalSec
// =============================================================================
test("v1.21.14-5a: maybeAutoVacuum avoids redundant full FTS optimize below threshold and cools down repeated ticks", (t) => {
  const tmpDir = makeTmpDir("agy-v12114-t5a-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "autovac.db") });
  store.open();
  t.after(() => {
    store.close();
    cleanDir(tmpDir);
  });

  // Seed fresh data with zero deletions (fts_dirty is NOT set)
  for (let i = 0; i < 6; i++) {
    store.indexContent({
      sessionId: "keep-sess",
      worktree: tmpDir,
      label: `keep-${i}`,
      content: `KeepRow_${i} ` + `clean_payload_token_${i} `.repeat(300)
    });
  }

  let optCalls = 0;
  const origOpt = store.optimizeFtsIndexes.bind(store);
  store.optimizeFtsIndexes = (...args) => {
    optCalls += 1;
    return origOpt(...args);
  };

  // First call on clean below-threshold DB: skips full FTS optimize and records check cooldown
  const r1 = store.maybeAutoVacuum();
  assert.equal(r1.ok, true);
  assert.equal(r1.vacuumed, false);
  assert.equal(r1.reason, "below_threshold");
  assert.equal(optCalls, 0, "Clean below-threshold DB must NOT run expensive optimizeFtsIndexes({ full: true })");
  assert.ok(Number(store.getMeta("last_auto_vacuum_check_ts", "0")) > 0);

  // Immediate repeat tick hits cooldown with zero FTS optimize
  const r2 = store.maybeAutoVacuum();
  assert.equal(r2.ok, true);
  assert.equal(r2.vacuumed, false);
  assert.equal(r2.reason, "cooldown");
  assert.equal(optCalls, 0, "Repeated tick within cooldown must NOT run optimizeFtsIndexes");

  // Even when a dirty DB is still below threshold, optimize runs at most once (clears fts_dirty) and never loops
  const bigFiller = Array.from({ length: 12000 }, (_, i) => `row_${i} token_${i % 97} payload_data_block`).join("\n");
  store.indexContent({ sessionId: "big-keep", worktree: tmpDir, label: "big-keep", content: bigFiller });
  store.indexContent({
    sessionId: "small-drop",
    worktree: tmpDir,
    label: "small-drop",
    content: "small_drop_line ".repeat(400)
  });
  store.purge({ scope: "session", sessionId: "small-drop" });
  assert.equal(store.getMeta("fts_dirty", "0"), "1");

  optCalls = 0;
  const rDirty1 = store.maybeAutoVacuum({ cooldownMs: 0 });
  assert.equal(rDirty1.ok, true);
  assert.equal(rDirty1.vacuumed, false);
  assert.equal(rDirty1.reason, "below_threshold");
  assert.equal(optCalls, 1, "Dirty DB large enough to potentially cross threshold optimizes FTS once");
  assert.equal(store.getMeta("fts_dirty", "0"), "0", "Full FTS optimize must clear fts_dirty");

  const rDirty2 = store.maybeAutoVacuum({ cooldownMs: 0 });
  assert.equal(rDirty2.ok, true);
  assert.equal(rDirty2.vacuumed, false);
  assert.equal(rDirty2.reason, "below_threshold");
  assert.equal(optCalls, 1, "Second tick after clearing fts_dirty must NOT re-run optimizeFtsIndexes");

  // Deleting large FTS content (>2 MiB) unlocks FTS tombstone compaction + VACUUM when cooldown allows
  const hugeDrop = Array.from({ length: 24000 }, (_, i) => `huge_drop_${i} val_${i % 251} reclaim_block_data`).join("\n");
  store.indexContent({ sessionId: "huge-drop", worktree: tmpDir, label: "huge-drop", content: hugeDrop });
  store.purge({ scope: "session", sessionId: "huge-drop" });
  assert.equal(store.getMeta("fts_dirty", "0"), "1");

  const rVac = store.maybeAutoVacuum({ cooldownMs: 0 });
  assert.equal(rVac.ok, true);
  assert.equal(rVac.vacuumed, true);
  assert.equal(rVac.reason, "threshold_met");
  assert.equal(rVac.storageHealth.freelistPages, 0);
  assert.equal(store.getMeta("fts_dirty", "0"), "0");
});

test("v1.21.14-5b: pruneByTtl preserves intervalSec keepalive overrides (both standalone and combined) while pruning non-override entries", (t) => {
  const tmpDir = makeTmpDir("agy-v12114-t5b-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "ka-prune.db") });
  store.open();
  t.after(() => {
    store.close();
    cleanDir(tmpDir);
  });

  const staleTs = Date.now() - 40 * 24 * 3600 * 1000;

  // 1. Standalone intervalSec override (180s), clean counters
  store.setMeta(
    "cache:ttl_keepalive_state:conv-interval-only",
    JSON.stringify({ enabled: null, maxCount: null, intervalSec: 180, usedCount: 0, updatedTs: staleTs })
  );
  // 2. Standalone intervalSec: 0 (explicit adaptive override) with stale runtime counters
  store.setMeta(
    "cache:ttl_keepalive_state:conv-interval-zero",
    JSON.stringify({
      enabled: null,
      maxCount: null,
      intervalSec: 0,
      usedCount: 2,
      lastSentTs: staleTs,
      lastError: "old_err",
      updatedTs: staleTs
    })
  );
  // 3. Combined enabled + maxCount + intervalSec override with stale runtime counters
  store.setMeta(
    "cache:ttl_keepalive_state:conv-all-overrides",
    JSON.stringify({
      enabled: true,
      maxCount: 4,
      intervalSec: 300,
      usedCount: 3,
      lastSentTs: staleTs,
      coldMissTripped: true,
      updatedTs: staleTs
    })
  );
  // 4. Stale entry with NO overrides at all -> must be deleted
  store.setMeta(
    "cache:ttl_keepalive_state:conv-no-override",
    JSON.stringify({ enabled: null, maxCount: null, intervalSec: null, usedCount: 1, updatedTs: staleTs })
  );

  store.pruneByTtl({ maxAgeDays: 7, vacuum: false });

  const st1 = store.getTtlKeepaliveState("conv-interval-only");
  assert.equal(st1.intervalSec, 180, "Standalone intervalSec override must survive pruneByTtl");
  assert.equal(store.hasCustomTtlKeepaliveOverride("conv-interval-only"), true);

  const st2 = store.getTtlKeepaliveState("conv-interval-zero");
  assert.equal(st2.intervalSec, 0, "Explicit intervalSec=0 override must survive pruneByTtl reset");
  assert.equal(st2.usedCount, 0, "Stale runtime counters must still be reset");
  assert.equal(st2.lastSentTs, 0);
  assert.equal(st2.lastError, "");

  const st3 = store.getTtlKeepaliveState("conv-all-overrides");
  assert.equal(st3.enabled, true);
  assert.equal(st3.maxCount, 4);
  assert.equal(st3.intervalSec, 300, "Combined intervalSec override must be preserved in reset payload");
  assert.equal(st3.usedCount, 0);
  assert.equal(st3.coldMissTripped, false);

  assert.equal(
    store.getMeta("cache:ttl_keepalive_state:conv-no-override", null),
    null,
    "Stale keepalive entry without any explicit override must be pruned"
  );
});

// =============================================================================
// 6. context/server.js error redaction + 0B stderr & security.js bypass closures
// =============================================================================
test("PEM redaction keeps intervening text and handles adjacent blocks with shared delimiters", () => {
  const begin = "-----BEGIN PRIVATE KEY-----";
  const block = begin + "\nSYNTHETICBODY\n-----END PRIVATE KEY-----";
  const mask = "[REDACTED:PRIVATE_KEY]";
  const clean = input => redactSecrets(input, { force: true }).text;
  const prefix = begin + "\nordinary log.\n";
  assert.equal(clean(prefix + block + "\ntail"), prefix + mask + "\ntail");
  for (let overlap = 0; overlap <= 5; overlap++) {
    assert.equal(clean(block + block.slice(overlap) + "\ntail"), mask + mask + "\ntail");
  }
});

test("v1.21.14-6a: redactSecrets closes truncated/>16KB PEM, JSON Bearer, parenthesized password, and hyphenated header/JWT_SECRET bypasses without code false positives", () => {
  // (a) Truncated PEM blocks (multi-line, truncation suffix, JSON-escaped) & >16 KB PEM blocks (complete + truncated)
  const truncatedMulti = [
    "before-line",
    "-----BEGIN RSA PRIVATE KEY-----",
    "MIIEowIBAAKCAQEA1234567890abcdef",
    "MIIEowIBAAKCAQEA9876543210fedcba"
  ].join("\n");
  const rTruncMulti = redactSecrets(truncatedMulti, { force: true });
  assert.equal(rTruncMulti.text, "before-line\n[REDACTED:PRIVATE_KEY]");
  assert.ok(rTruncMulti.matchedKinds.includes("PRIVATE_KEY"));

  const truncatedWithLogAfter = [
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAE",
    "2026-12-09 [INFO] normal trailing log"
  ].join("\n");
  const rTruncAfter = redactSecrets(truncatedWithLogAfter, { force: true });
  assert.equal(rTruncAfter.text, "[REDACTED:PRIVATE_KEY]\n2026-12-09 [INFO] normal trailing log");

  const truncatedEllipsis = "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBK... [truncated]";
  const rTruncEllipsis = redactSecrets(truncatedEllipsis, { force: true });
  assert.equal(rTruncEllipsis.text, "[REDACTED:PRIVATE_KEY]... [truncated]");

  const truncatedJsonEscaped = '{"key":"-----BEGIN EC PRIVATE KEY-----\\nMHcCAQEEIPsecretBase64BodyHere"}';
  const rTruncJson = redactSecrets(truncatedJsonEscaped, { force: true });
  assert.equal(rTruncJson.text, '{"key":"[REDACTED:PRIVATE_KEY]"}');
  assert.doesNotThrow(() => JSON.parse(rTruncJson.text));

  const largeBody = ("A".repeat(64) + "\n").repeat(380); // ~24.7 KB > 16 KB
  const largeComplete = `prefix\n-----BEGIN RSA PRIVATE KEY-----\n${largeBody}-----END RSA PRIVATE KEY-----\nsuffix`;
  const rLargeComplete = redactSecrets(largeComplete, { force: true });
  assert.equal(rLargeComplete.text, "prefix\n[REDACTED:PRIVATE_KEY]\nsuffix");

  const largeTruncated = `prefix\n-----BEGIN PRIVATE KEY-----\n${"B".repeat(22000)}`;
  const rLargeTrunc = redactSecrets(largeTruncated, { force: true });
  assert.equal(rLargeTrunc.text, "prefix\n[REDACTED:PRIVATE_KEY]");

  // Linear-time safety on adversarial repeated BEGIN markers & no FP on bare marker literal in code
  const advPem = "-----BEGIN PRIVATE KEY-----\n".repeat(3000);
  const t0 = performance.now();
  redactSecrets(advPem, { force: true });
  assert.ok(performance.now() - t0 < 200, "PEM redaction must stay linear-time on adversarial input");

  const codeMarker = 'if (line.includes("-----BEGIN PRIVATE KEY-----")) return true;';
  assert.equal(redactSecrets(codeMarker, { force: true }).text, codeMarker);

  // (b) JSON-quoted Authorization Bearer
  const jsonBearer = JSON.stringify({
    Authorization: "Bearer super_secret_json_bearer_token_9876543210",
    "Proxy-Authorization": "Bearer proxy_secret_bearer_token_1234567890",
    safe: "Bearer your_placeholder_bearer_token_123456"
  });
  const rBearer = redactSecrets(jsonBearer, { force: true });
  assert.doesNotThrow(() => JSON.parse(rBearer.text));
  const parsedBearer = JSON.parse(rBearer.text);
  assert.equal(parsedBearer.Authorization, "Bearer [REDACTED:BEARER_TOKEN]");
  assert.equal(parsedBearer["Proxy-Authorization"], "Bearer [REDACTED:BEARER_TOKEN]");
  assert.equal(parsedBearer.safe, "Bearer your_placeholder_bearer_token_123456");

  // (c) Parenthesized passwords redacted while code function calls stay intact
  const passPayload = [
    "db_password=P@ssw0rd(2026)!",
    'db_password="myPass(2026)!"',
    "connect(db_password=P@ssw0rd(2026)!)",
    "db_password = getPassword()",
    "const clientSecret = loadClientSecret();",
    'api_key = vault.getSecret("prod")',
    "foo(db_password=getPassword())"
  ].join("\n");
  const rPass = redactSecrets(passPayload, { force: true });
  assert.ok(rPass.text.includes("db_password=[REDACTED:SECRET]"));
  assert.ok(rPass.text.includes('db_password="[REDACTED:SECRET]"'));
  assert.ok(rPass.text.includes("connect(db_password=[REDACTED:SECRET])"));
  assert.equal(rPass.text.includes("P@ssw0rd(2026)!"), false);
  assert.equal(rPass.text.includes("myPass(2026)!"), false);
  assert.ok(rPass.text.includes("db_password = getPassword()"), "Function call must not be redacted");
  assert.ok(rPass.text.includes("loadClientSecret()"), "Function call must not be redacted");
  assert.ok(rPass.text.includes('vault.getSecret("prod")'), "Method call must not be redacted");
  assert.ok(rPass.text.includes("foo(db_password=getPassword())"), "Nested call must not be redacted");

  // (d) Hyphenated auth headers & common secret env vars
  const headerEnvPayload = [
    "X-API-Key: live_hyphen_header_api_key_99887766",
    '{"X-Auth-Token": "live_x_auth_token_secret_11223344"}',
    "JWT_SECRET=super_secret_jwt_signing_key_2026",
    "WEBHOOK_SECRET=whsec_live_webhook_signing_998877",
    "REDIS_PASSWORD=R3d!s(Prod)Pass2026",
    "JWT_SECRET=your_jwt_secret_placeholder",
    "JWT_SECRET=process.env.JWT_SECRET"
  ].join("\n");
  const rHdr = redactSecrets(headerEnvPayload, { force: true });
  assert.ok(rHdr.text.includes("X-API-Key: [REDACTED:SECRET]"));
  assert.ok(rHdr.text.includes('{"X-Auth-Token": "[REDACTED:SECRET]"}'));
  assert.ok(rHdr.text.includes("JWT_SECRET=[REDACTED:SECRET]"));
  assert.ok(rHdr.text.includes("WEBHOOK_SECRET=[REDACTED:SECRET]"));
  assert.ok(rHdr.text.includes("REDIS_PASSWORD=[REDACTED:SECRET]"));
  assert.ok(rHdr.text.includes("JWT_SECRET=your_jwt_secret_placeholder"));
  assert.ok(rHdr.text.includes("JWT_SECRET=process.env.JWT_SECRET"));
});

test("v1.21.14-6b: context/server.js redacts secrets in MCP tool errors while respecting secretRedaction config and emitting 0B stderr", async (t) => {
  const tmpDir = makeTmpDir("agy-v12114-t6b-");
  const dbPath = path.join(tmpDir, "ctx.db");
  const cfgPath = path.join(tmpDir, "config.json");
  t.after(() => cleanDir(tmpDir));

  const secretToken = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234";
  const missingSecretPath = path.join(tmpDir, secretToken, "file.txt");
  const baseEnv = {
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_CONFIG_PATH: cfgPath,
    AGY_DART_DISABLE_COMPILE_CACHE: "1",
    ANTIGRAVITY_WORKSPACE_ROOT: tmpDir
  };

  // Default (secretRedaction enabled): error message MUST redact secret & stderr MUST be 0 bytes
  const resRedacted = await runMcpSession(
    path.join(ROOT, "context", "server.js"),
    [
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "ctx_index", arguments: { path: missingSecretPath, cwd: tmpDir } }
      }
    ],
    { ...baseEnv, AGY_DART_DISABLE_SECRET_REDACTION: "" }
  );
  assert.equal(resRedacted.code, 0);
  assert.equal(Buffer.byteLength(resRedacted.stderr, "utf8"), 0, `Expected 0B stderr, got: ${resRedacted.stderr}`);
  const errResp = resRedacted.responses.find((r) => r.id === 2);
  assert.equal(errResp?.result?.isError, true);
  const errText = errResp.result.content[0].text;
  assert.equal(errText.includes(secretToken), false, "MCP tool error must redact secrets by default");
  assert.ok(errText.includes("[REDACTED:ANTHROPIC_KEY]"), `Expected redacted marker in error text, got: ${errText}`);

  // When secretRedaction is explicitly disabled: raw error text is preserved, still 0B stderr
  const resDisabled = await runMcpSession(
    path.join(ROOT, "context", "server.js"),
    [
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "ctx_index", arguments: { path: missingSecretPath, cwd: tmpDir } }
      }
    ],
    { ...baseEnv, AGY_DART_DISABLE_SECRET_REDACTION: "1" }
  );
  assert.equal(resDisabled.code, 0);
  assert.equal(Buffer.byteLength(resDisabled.stderr, "utf8"), 0);
  const rawErrResp = resDisabled.responses.find((r) => r.id === 2);
  assert.equal(rawErrResp?.result?.isError, true);
  assert.ok(rawErrResp.result.content[0].text.includes(secretToken));
});

// =============================================================================
// 7. regex-safety.js: unanchored optional + overlapping fixed quantifier ReDoS
// =============================================================================
test("v1.21.14-7: isSafeRegex rejects unanchored optional+fixed ReDoS bypasses without false-rejecting legitimate regexes", () => {
  const mustReject = [
    "a?".repeat(12) + "a{12}!",
    "a{0,1}".repeat(12) + "a{12}!",
    "(?:a)?".repeat(12) + "a{12}!",
    "(?:a|)".repeat(10) + "a{10}!",
    "a?".repeat(8) + "a{8}!",
    "a?".repeat(6) + "a{6}!",
    "a?".repeat(6) + "a{20}!",
    "a?".repeat(10) + "(?:a){10}!",
    "a?".repeat(12) + "a".repeat(12) + "!",
    "[a-z]?".repeat(8) + "\\w{8}!",
    "a?".repeat(12) + "!",
    "(?:a|aa)".repeat(10) + "!",
    "^" + "a?".repeat(12) + "a{12}!"
  ];
  for (const pat of mustReject) {
    assert.equal(isSafeRegex(pat), false, `ReDoS pattern must be rejected: ${pat}`);
    assert.equal(isSafeRegex(pat, ""), false, `Case-sensitive ReDoS pattern must be rejected: ${pat}`);
  }

  const mustAccept = [
    "https?://[a-z0-9.-]+/[a-z0-9_./-]+",
    "^\\s*tests?\\s+\\d+\\s+passed",
    "^v?\\d+\\.\\d+(?:\\.\\d+)?(?:-[a-z0-9]+)?$",
    "v?\\d+\\.\\d+(?:\\.\\d+)?",
    "colou?r",
    "0?x?[0-9a-f]{4,8}",
    "a?b?c?d?e?f?g?h?",
    "^(?:\\d{1,3}\\.){3}\\d{1,3}$",
    "ERROR.*\\(\\d+(?:\\.\\d+)?\\s*m?s\\)",
    "^\\s*(?:FAIL|PASS)\\s+.*\\(\\d+(?:\\.\\d+)?\\s*m?s\\)$"
  ];
  for (const pat of mustAccept) {
    assert.equal(isSafeRegex(pat), true, `Legitimate regex must remain allowed: ${pat}`);
  }
});
