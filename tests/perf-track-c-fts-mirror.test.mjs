import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { ContextModeStore } from "../context/lib/store.js";
import { MAX_MIRROR_BYTES } from "../context/lib/store/fts-mirror.js";
import { porterStem } from "../context/lib/store/fts-text.js";

function makeTmpDir(prefix = "agy-dart-track-c-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
  } catch {}
}

test("Track C: differential parity between FtsMirror and SQLite SQL across English, Porter stems, substrings, 2-char CJK, multi-query RRF, pagination, and scopes", (t) => {
  const dir = makeTmpDir();
  const dbPath = path.join(dir, "diff.db");
  const wtA = path.join(dir, "ws-alpha");
  const wtB = path.join(dir, "ws-beta");
  fs.mkdirSync(wtA, { recursive: true });
  fs.mkdirSync(wtB, { recursive: true });

  const store = new ContextModeStore({ dbPath });
  t.after(() => {
    store.close();
    cleanupDir(dir);
  });
  store.open();

  // Seed watchdog_lease parent-child relationship so effectiveFamilyIds has >1 member
  store.setMeta(
    "watchdog_lease:child-sess-1",
    JSON.stringify({ parentConversationId: "root-sess-1", rootSessionId: "root-sess-1", updatedTs: Date.now() })
  );

  const t0 = Date.now() - 10_000;
  const src1 = store.indexContent({
    sessionId: "root-sess-1",
    worktree: wtA,
    label: "alpha-engine.js",
    content: [
      "# Engine Architecture",
      "Running enableVersionedCompileCache accelerates startup compilation and caching.",
      "The cache_read_tokens metric tracks prompt cache hits and cache_read_tokens ratios.",
      "Naïve café queries with diacritics and relational operationalization should stem identically.",
      "Substring NeedleAlpha9988 lives inside CompoundNeedleAlpha9988Suffix for trigram matching.",
      "中文测试：缓存机制与架构设计文档，包含双字词缓存与检索策略。"
    ].join("\n\n")
  });

  const src2 = store.indexContent({
    sessionId: "child-sess-1",
    worktree: wtA,
    label: "child-notes.md",
    content: [
      "# Child Subagent Notes",
      "Cached responses from compile cache reduce latency significantly.",
      "Another mention of cache_read_tokens and Myers shortest edit distance algorithm.",
      "中文说明：索引更新与缓存一致性检查，缓存命中率提升。",
      "Extra filler text ".repeat(180) + "TargetNearTailAnchor for snippet centering verification."
    ].join("\n\n")
  });

  const src3 = store.indexContent({
    sessionId: "other-sess-2",
    worktree: wtB,
    label: "beta-module.js",
    content: [
      "Beta worktree owns validateFetchTarget SSRF loopback protections and caching guards.",
      "中文模块：网络隔离与安全策略校验，包含缓存清理。"
    ].join("\n\n")
  });

  // Add an anonymous source claimed later to verify origin_session_id parity
  const anonSrc = store.indexContent({
    sessionId: "default",
    worktree: wtA,
    label: "anon-origin.txt",
    content: "AnonymousOriginToken7744 indexed before receipt claim."
  });
  store.recordEvent({
    sessionId: "default",
    worktree: wtA,
    kind: "index",
    tool: "ctx_index",
    executionReceipt: "rcpt-track-c-1",
    sourceId: anonSrc.sourceId
  });
  store.claimExecutionReceipts("root-sess-1", ["rcpt-track-c-1"]);

  // Add a cross-window memory source
  const memSrc = store.indexContent({
    sessionId: "memory:fakehash000000",
    worktree: wtA,
    kind: "memory",
    label: "memory:MEMORY.md",
    content: "Persistent memory bank note about compile cache and 缓存 optimization."
  });

  // Backdate src1 created_ts so sinceTs filters strictly between src1 and src2/src3
  const cutoffTs = Date.now() - 2_000;
  store.db.prepare("UPDATE sources SET created_ts = ? WHERE id = ?").run(t0, src1.sourceId);
  store._bumpLocalWriteGen();

  // Warm up mirror
  store.search({ queries: ["compile"], sessionId: "root-sess-1", worktree: wtA, limit: 5 });

  const cases = [
    { name: "single English word", args: { queries: ["caching"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "Porter stemmed inflection", args: { queries: ["accelerated compiled"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "diacritics remove_diacritics 2", args: { queries: ["cafe naive"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "underscore phrase (Porter + Trigram)", args: { queries: ["cache_read_tokens"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "trigram substring inside identifier", args: { queries: ["NeedleAlpha9988"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "trigram mid-token substring", args: { queries: ["VersionedCompile"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "2-char CJK substring", args: { queries: ["缓存"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "2-char CJK + ASCII mixed", args: { queries: ["缓存 compile"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "4-char CJK trigram", args: { queries: ["缓存机制"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "multi-query RRF", args: { queries: ["enableVersionedCompileCache", "compile cache", "cache_read_tokens"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "duplicate query stream RRF", args: { queries: ["cache", "cache"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "tail-centered snippet", args: { queries: ["TargetNearTailAnchor"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "pagination offset=0 limit=1", args: { queries: ["cache"], sessionId: "root-sess-1", worktree: wtA, limit: 1, offset: 0 } },
    { name: "pagination offset=1 limit=1", args: { queries: ["cache"], sessionId: "root-sess-1", worktree: wtA, limit: 1, offset: 1 } },
    { name: "pagination out-of-range offset", args: { queries: ["cache"], sessionId: "root-sess-1", worktree: wtA, limit: 5, offset: 99 } },
    { name: "sourceId filter", args: { queries: ["cache"], sourceId: src1.sourceId, sessionId: "root-sess-1", worktree: wtA } },
    { name: "anonymous default session origin_session_id match", args: { queries: ["AnonymousOriginToken7744"], sessionId: "default", worktree: wtA } },
    { name: "scope=worktree wtA", args: { queries: ["cache"], scope: "worktree", sessionId: "root-sess-1", worktree: wtA } },
    { name: "scope=worktree wtB", args: { queries: ["loopback"], scope: "worktree", sessionId: "root-sess-1", worktree: wtB } },
    { name: "scope=all", args: { queries: ["cache", "loopback"], scope: "all", sessionId: "root-sess-1", worktree: wtA, limit: 10 } },
    { name: "scope=all includeMemory=false", args: { queries: ["compile cache"], scope: "all", includeMemory: false, sessionId: "root-sess-1", worktree: wtA, limit: 10 } },
    { name: "scope=all includeMemory=true", args: { queries: ["compile cache"], scope: "all", includeMemory: true, sessionId: "root-sess-1", worktree: wtA, limit: 10 } },
    { name: "sinceTs excludes backdated src1", args: { queries: ["cache"], scope: "all", sinceTs: cutoffTs, sessionId: "root-sess-1", worktree: wtA, limit: 10 } },
    { name: "underscores only (0 Porter tokens)", args: { queries: ["___"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "empty / punctuation only", args: { queries: ["   ", "!!!"], sessionId: "root-sess-1", worktree: wtA } },
    { name: "non-existent term", args: { queries: ["ZzNonExistentToken9911"], sessionId: "root-sess-1", worktree: wtA } }
  ];

  const delegationsBefore = store._ftsMirror.stats.delegations;
  for (const tc of cases) {
    const mirrorRes = store.search(tc.args);
    const sqlRes = store._searchSql(tc.args);
    assert.deepStrictEqual(mirrorRes, sqlRes, `mirror vs SQL mismatch on case "${tc.name}"`);
  }
  assert.equal(
    store._ftsMirror.stats.delegations,
    delegationsBefore,
    "all standard differential test cases should be answered by mirror with 0 delegations"
  );
  assert.ok(src2.sourceId && src3.sourceId && memSrc.sourceId);
});

test("Track C: exact W3 corpus differential parity across all 10 novel FTS queries", (t) => {
  const dir = makeTmpDir();
  const corpusRoot = path.resolve(import.meta.dirname, "..");
  const libDir = path.join(corpusRoot, "context", "lib");
  const docs = [];
  const walkJs = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walkJs(full);
      else if (ent.isFile() && /\.(?:js|mjs)$/.test(ent.name)) {
        docs.push({ relPath: path.relative(corpusRoot, full).replace(/\\/g, "/"), content: fs.readFileSync(full, "utf8") });
      }
    }
  };
  walkJs(libDir);
  docs.sort((a, b) => (a.relPath < b.relPath ? -1 : 1));

  const store = new ContextModeStore({ dbPath: path.join(dir, "w3-parity.db") });
  t.after(() => {
    store.close();
    cleanupDir(dir);
  });
  store.indexDocuments({
    sessionId: "bench-sess",
    worktree: corpusRoot,
    kind: "directory",
    label: "context/lib",
    documents: docs
  });

  const novelQueries = [
    ["enableVersionedCompileCache", "compile cache"],
    ["computeWaterFillBudgets", "outline budget"],
    ["validateFetchTarget", "SSRF loopback"],
    ["smartCrushJson", "anomalies schema"],
    ["computeUnifiedDiff", "Myers shortest edit"],
    ["analyzeTranscriptCache", "cache_read_tokens"],
    ["extractMatchCenteredSnippet", "trigram RRF"],
    ["buildCliFilterRewrite", "shell injection"],
    ["redactSecrets", "sensitive file guard"],
    ["buildRepoHotspots", "import graph"]
  ];

  // Warmup
  store.search({ queries: ["ContextModeStore"], sessionId: "bench-sess", worktree: corpusRoot, limit: 5 });

  for (const queries of novelQueries) {
    const args = { queries, sessionId: "bench-sess", worktree: corpusRoot, limit: 5 };
    const mRes = store.search(args);
    const sRes = store._searchSql(args);
    assert.deepStrictEqual(mRes, sRes, `W3 parity mismatch for ${JSON.stringify(queries)}`);
  }
  assert.equal(store._ftsMirror.stats.delegations, 0, "zero delegations on W3 corpus queries");
  assert.ok(store._ftsMirror.stats.level0Hits >= novelQueries.length, "all W3 queries served via Level 0 hit");
});

test("Track C: cross-process SQLite coherence (DvBeforeContent, Level 1 skip on meta write, OwnWriteInvalidate)", (t) => {
  const dir = makeTmpDir();
  const dbPath = path.join(dir, "coherence.db");
  const storeA = new ContextModeStore({ dbPath });
  const storeB = new ContextModeStore({ dbPath });
  t.after(() => {
    storeA.close();
    storeB.close();
    cleanupDir(dir);
  });

  storeA.indexContent({
    sessionId: "coh-sess",
    worktree: dir,
    label: "initial.txt",
    content: "InitialDocTokenA is stored by connection A."
  });

  // Prime mirror on A
  const r0 = storeA.search({ queries: ["InitialDocTokenA"], sessionId: "coh-sess", worktree: dir });
  assert.equal(r0.returned, 1);
  assert.equal(storeA._ftsMirror.stats.level2Rebuilds, 1);

  // Repeat read -> Level 0 hit
  const r0Again = storeA.search({ queries: ["InitialDocTokenA"], sessionId: "coh-sess", worktree: dir });
  assert.equal(r0Again.returned, 1);
  assert.equal(storeA._ftsMirror.stats.level0Hits, 1);

  // Connection B writes ONLY to `meta` -> PRAGMA data_version increments, Level 1 MUST skip rebuild!
  storeB.setMeta("hook_heartbeat", JSON.stringify({ ts: Date.now() }));
  const rebuildsBeforeMeta = storeA._ftsMirror.stats.level2Rebuilds;
  const level1BeforeMeta = storeA._ftsMirror.stats.level1Skips;
  const rAfterMeta = storeA.search({ queries: ["InitialDocTokenA"], sessionId: "coh-sess", worktree: dir });
  assert.equal(rAfterMeta.returned, 1);
  assert.equal(storeA._ftsMirror.stats.level1Skips, level1BeforeMeta + 1, "Level 1 must skip rebuild on non-FTS meta write");
  assert.equal(storeA._ftsMirror.stats.level2Rebuilds, rebuildsBeforeMeta, "no Level 2 rebuild on meta-only write");

  // Connection B inserts new FTS rows -> Connection A MUST observe them immediately (DvBeforeContent)
  const bSrc = storeB.indexContent({
    sessionId: "coh-sess",
    worktree: dir,
    label: "from-b.txt",
    content: "CrossConnTokenB inserted by connection B."
  });
  const rAfterBInsert = storeA.search({ queries: ["CrossConnTokenB"], sessionId: "coh-sess", worktree: dir });
  assert.equal(rAfterBInsert.returned, 1, "Connection A must immediately observe Connection B insert");
  assert.equal(rAfterBInsert.hits[0].sourceId, bSrc.sourceId);

  // Connection B deletes FTS rows via purge -> Connection A MUST immediately stop seeing them
  storeB.purge({ scope: "session", sessionId: "coh-sess", vacuum: false });
  const rAfterBDelete = storeA.search({ queries: ["CrossConnTokenB"], sessionId: "coh-sess", worktree: dir });
  assert.equal(rAfterBDelete.returned, 0, "Connection A must immediately observe Connection B purge");

  // Connection A's OWN write -> OwnWriteInvalidate MUST make it immediately visible
  const aOwn = storeA.indexContent({
    sessionId: "coh-sess",
    worktree: dir,
    label: "own-write.txt",
    content: "OwnWriteTokenA99 written directly on connection A."
  });
  const rAfterOwn = storeA.search({ queries: ["OwnWriteTokenA99"], sessionId: "coh-sess", worktree: dir });
  assert.equal(rAfterOwn.returned, 1, "OwnWriteInvalidate must make Connection A's own insert immediately visible");
  assert.equal(rAfterOwn.hits[0].sourceId, aOwn.sourceId);

  // Direct raw SQL mutation on Connection A (like memory-bank.js) -> total_changes() catches it
  storeA.db.prepare("DELETE FROM chunks WHERE source_id = ?").run(aOwn.sourceId);
  storeA.db.prepare("DELETE FROM chunks_tri WHERE source_id = ?").run(aOwn.sourceId);
  storeA.db.prepare("DELETE FROM sources WHERE id = ?").run(aOwn.sourceId);
  const rAfterRawDel = storeA.search({ queries: ["OwnWriteTokenA99"], sessionId: "coh-sess", worktree: dir });
  assert.equal(rAfterRawDel.returned, 0, "raw same-connection SQL delete must be detected via total_changes()");
});

test("Track C: AccessTouchQueue coalesces accessed_ts, flushes synchronously on getStats/pruneStaleSources/close, and leaves no open timers keeping Node alive", (t) => {
  const dir = makeTmpDir();
  const dbPath = path.join(dir, "touch.db");
  const store = new ContextModeStore({ dbPath });
  let verifyDb = null;
  t.after(() => {
    try { store.close(); } catch {}
    try { verifyDb?.close(); } catch {}
    cleanupDir(dir);
  });

  const src1 = store.indexContent({
    sessionId: "touch-sess",
    worktree: dir,
    label: "touch1.txt",
    content: "TouchQueueTargetToken1 for accessed_ts verification."
  });
  const src2 = store.indexContent({
    sessionId: "touch-sess",
    worktree: dir,
    label: "touch2.txt",
    content: "TouchQueueTargetToken2 older sibling."
  });

  // Backdate src1 older than src2; then search src1 so its queued touch makes it NEWER before pruneStaleSources
  const olderTs = 1_600_000_000_000;
  const middleTs = 1_650_000_000_000;
  store.db.prepare("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(olderTs, src1.sourceId);
  store.db.prepare("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(middleTs, src2.sourceId);

  // Search queues accessed_ts asynchronously; pruneStaleSources({ maxSourcesPerSession: 1 }) must flush
  // synchronously so src1 survives and src2 is pruned!
  const hitRes = store.search({ queries: ["TouchQueueTargetToken1"], sessionId: "touch-sess", worktree: dir });
  assert.equal(hitRes.returned, 1);
  store.pruneStaleSources({ maxSourcesPerSession: 1, maxTotalSources: 10 });
  assert.equal(store.search({ queries: ["TouchQueueTargetToken1"], sessionId: "touch-sess", worktree: dir }).returned, 1);
  assert.equal(store.search({ queries: ["TouchQueueTargetToken2"], sessionId: "touch-sess", worktree: dir }).returned, 0);

  // Verify getStats() flushes synchronously
  store.db.prepare("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(olderTs, src1.sourceId);
  store.search({ queries: ["TouchQueueTargetToken1"], sessionId: "touch-sess", worktree: dir });
  store.getStats("touch-sess");
  const afterStats = store.db.prepare("SELECT accessed_ts FROM sources WHERE id = ?").get(src1.sourceId);
  assert.ok(afterStats.accessed_ts > olderTs, "accessed_ts must be updated after getStats() flush");

  // Re-backdate and verify close() flushes synchronously
  store.db.prepare("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(olderTs, src1.sourceId);
  store.search({ queries: ["TouchQueueTargetToken1"], sessionId: "touch-sess", worktree: dir });
  store.close();

  verifyDb = new DatabaseSync(dbPath);
  const afterClose = verifyDb.prepare("SELECT accessed_ts FROM sources WHERE id = ?").get(src1.sourceId);
  assert.ok(afterClose.accessed_ts > olderTs, "close() must flush accessed_ts synchronously before closing DB");
  verifyDb.close();
  verifyDb = null;

  // Subprocess check: unref'd timer must NEVER keep Node alive AND must produce 0 bytes stderr
  const storeUrl = new URL("../context/lib/store.js", import.meta.url).href;
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { ContextModeStore } from ${JSON.stringify(storeUrl)};
       const s = new ContextModeStore({ dbPath: ${JSON.stringify(dbPath)} });
       s.search({ queries: ["TouchQueueTargetToken1"], sessionId: "touch-sess", worktree: ${JSON.stringify(dir)} });
       s.close();`
    ],
    { encoding: "utf8", timeout: 5000 }
  );
  assert.equal(child.status, 0, `child exited with ${child.status}: ${child.stderr}`);
  assert.equal(child.stderr, "", "must emit exact 0 bytes stderr");
});

test("Track C: caller-supplied sourceId overwrite & Porter stemmer matches SQLite boundaries", (t) => {
  assert.equal(porterStem("ies"), "ie");
  assert.equal(porterStem("sses"), "sse");
  assert.equal(porterStem("eed"), "e");
  assert.equal(porterStem("feed"), "feed");
  assert.equal(porterStem("conformabli"), "conform");
  assert.equal(porterStem("archaeology"), "archaeolog");
  assert.equal(porterStem("a".repeat(61) + "ing"), "a".repeat(61));
  assert.equal(porterStem("a".repeat(62) + "ing"), "a".repeat(62) + "ing");

  const dir = makeTmpDir();
  const store = new ContextModeStore({ dbPath: path.join(dir, "fresh-id.db") });
  t.after(() => {
    store.close();
    cleanupDir(dir);
  });

  // Caller-supplied sourceId overwrites cleanly
  store.indexContent({
    sourceId: "fixed-id-1",
    sessionId: "s1",
    worktree: dir,
    label: "v1",
    content: "OldVersionUniqueToken111"
  });
  store.indexContent({
    sourceId: "fixed-id-1",
    sessionId: "s1",
    worktree: dir,
    label: "v2",
    content: "NewVersionUniqueToken222"
  });
  assert.equal(store.search({ queries: ["OldVersionUniqueToken111"], sessionId: "s1", worktree: dir }).returned, 0);
  assert.equal(store.search({ queries: ["NewVersionUniqueToken222"], sessionId: "s1", worktree: dir }).returned, 1);
});

test("Track C: MAX_MIRROR_BYTES overflow and diverged/missing chunks_tri fail-open cleanly to SQLite SQL", (t) => {
  const dir = makeTmpDir();
  const store = new ContextModeStore({ dbPath: path.join(dir, "failopen.db") });
  t.after(() => {
    store.close();
    cleanupDir(dir);
  });

  store.indexContent({
    sessionId: "fo-sess",
    worktree: dir,
    label: "big.txt",
    content: "OverflowFailOpenToken " + "x".repeat(300)
  });

  // Simulate exceeding MAX_MIRROR_BYTES cap -> mirror records overflow & delegates cleanly to SQL
  const mirror = store._getFtsMirror();
  mirror._maxMirrorBytes = 64;
  const res1 = store.search({ queries: ["OverflowFailOpenToken"], sessionId: "fo-sess", worktree: dir });
  assert.equal(res1.returned, 1, "overflow must fail-open cleanly to SQLite SQL");
  assert.equal(mirror.stats.overflowCount, 1);

  // Repeated search while DB unchanged must NOT retry-storm rebuild
  const res2 = store.search({ queries: ["OverflowFailOpenToken"], sessionId: "fo-sess", worktree: dir });
  assert.equal(res2.returned, 1);
  assert.equal(mirror.stats.overflowCount, 1, "must not retry-storm overflow while DB stamp unchanged");

  // Restore limit and verify diverged chunks_tri delegates cleanly without throwing
  mirror._maxMirrorBytes = MAX_MIRROR_BYTES;
  store.db.prepare("DELETE FROM chunks_tri").run();
  const res3 = store.search({ queries: ["OverflowFailOpenToken"], sessionId: "fo-sess", worktree: dir });
  assert.equal(res3.returned, 1, "diverged chunks_tri must fail-open cleanly to SQLite SQL");
});

test("interrogate regressions: empty-stem Porter tokens, tricky Unicode bodies, AccessTouchQueue rollback durability, and kill switch", (t) => {
  const dir = makeTmpDir();
  const store = new ContextModeStore({ dbPath: path.join(dir, "interrogate-fts.db") });
  t.after(() => {
    delete process.env.AGY_DART_DISABLE_FTS_MIRROR;
    store.close();
    cleanupDir(dir);
  });

  store.indexContent({
    sessionId: "ig-1",
    worktree: dir,
    label: "docA",
    content: "cache compile notes about the compile cache and flow"
  });
  store.indexContent({
    sessionId: "ig-1",
    worktree: dir,
    label: "docB",
    content: "hissing -5 ___ foo tokens"
  });

  // 1. Empty-stem Porter tokens (em-dash, underscore, arrow) must match SQLite _searchSql
  for (const q of ["cache — compile", "_ -5", "___ foo", "cache —", "cache → compile"]) {
    const args = { queries: [q], scope: "all", sessionId: "ig-1", worktree: dir };
    const got = store.search(args);
    const sql = store._searchSql(args);
    assert.deepStrictEqual(got, sql, `empty-stem query mismatch for ${JSON.stringify(q)}`);
  }

  // 2. AccessTouchQueue rollback durability (outer tx, savepoint rollback w/ outer commit, and timer retention)
  const sidRow = store.db.prepare("SELECT id, accessed_ts FROM sources LIMIT 1").get();
  const futureTs = Number(sidRow.accessed_ts) + 999999;
  store._accessTouchQueue.touch(sidRow.id, futureTs);
  assert.throws(() => {
    store._withWriteTx(() => {
      store._accessTouchQueue.touch(sidRow.id, futureTs + 1);
      store._accessTouchQueue.flush();
      throw new Error("boom rollback");
    });
  }, /boom rollback/);
  assert.equal(store._accessTouchQueue.hasPending(), true, "rolled-back tx must keep pending touches even after nested flush()");
  assert.ok(store._accessTouchQueue._timer, "rolled-back tx must keep flush timer armed");
  store._withWriteTx(() => {
    try {
      store._withWriteTx(() => {
        store._accessTouchQueue.touch(sidRow.id, futureTs + 2);
        store._accessTouchQueue.flush();
        throw new Error("inner savepoint fail");
      });
    } catch {}
  });
  assert.equal(store._accessTouchQueue.hasPending(), true, "rolled-back savepoint batch must not be confirmed by outer commit");
  store._accessTouchQueue.flush();
  const afterRow = store.db.prepare("SELECT accessed_ts FROM sources WHERE id = ?").get(sidRow.id);
  assert.equal(Number(afterRow.accessed_ts), futureTs + 2, "subsequent flush must persist surviving savepoint touch");

  // 3. Kill switch AGY_DART_DISABLE_FTS_MIRROR=1 still answers via SQLite SQL without touching mirror
  const hitsBeforeDisable = store._ftsMirror.stats.level0Hits;
  process.env.AGY_DART_DISABLE_FTS_MIRROR = "1";
  const disabledRes = store.search({ queries: ["compile"], scope: "all", sessionId: "ig-1", worktree: dir });
  assert.equal(disabledRes.returned, 1, "disabled mirror must still answer via SQLite SQL");
  assert.equal(store._ftsMirror.stats.level0Hits, hitsBeforeDisable, "disabled mirror must not serve Level 0 hits");
  delete process.env.AGY_DART_DISABLE_FTS_MIRROR;

  // 4. Tricky Unicode bodies (long s, final sigma, Cherokee) must match SQLite _searchSql
  for (const [label, body, queries] of [
    ["longs", "ſafe", ["SAFE", "safe"]],
    ["sigma", "ςίσ", ["σίσ"]],
    ["cherokee", "Ꭰ", ["ꭰ"]]
  ]) {
    const uDir = makeTmpDir();
    const uStore = new ContextModeStore({ dbPath: path.join(uDir, `${label}.db`) });
    try {
      const idx = uStore.indexContent({ sessionId: "u", worktree: uDir, label, content: body });
      for (const q of queries) {
        const args = { queries: [q], sourceId: idx.sourceId, scope: "all", sessionId: "u", worktree: uDir };
        assert.deepStrictEqual(uStore.search(args), uStore._searchSql(args), `tricky unicode body ${label} / ${q}`);
      }
    } finally {
      uStore.close();
      cleanupDir(uDir);
    }
  }
});

test("Track C: store.js lazy-loads fts/fts-mirror/checkpoints and security.js lazy-loads dns/net", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const { pathToFileURL } = await import("node:url");
  const dir = makeTmpDir();
  t.after(() => cleanupDir(dir));

  const storeUrl = pathToFileURL(path.resolve(process.cwd(), "context/lib/store.js")).href;
  const ftsUrl = pathToFileURL(path.resolve(process.cwd(), "context/lib/store/fts.js")).href;
  const cpUrl = pathToFileURL(path.resolve(process.cwd(), "context/lib/store/checkpoints.js")).href;
  const secUrl = pathToFileURL(path.resolve(process.cwd(), "context/lib/security.js")).href;
  const spyPath = path.join(dir, "spy.mjs");
  const dbPath = path.join(dir, "lazy.db");
  fs.writeFileSync(
    spyPath,
    `import module from "node:module";
globalThis.__loadedMods = [];
module.registerHooks({
  resolve(spec, ctx, next) {
    const res = next(spec, ctx);
    globalThis.__loadedMods.push(res.url || spec);
    return res;
  }
});\n`,
    "utf8"
  );
  const res = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(spyPath).href,
      "--input-type=module",
      "-e",
      `const { ContextModeStore } = await import(${JSON.stringify(storeUrl)});
       const { redactSecrets, validateFetchTarget } = await import(${JSON.stringify(secUrl)});
       const stubKeys = Object.getOwnPropertyNames(ContextModeStore.prototype)
         .filter((k) => ContextModeStore.prototype[k]?.name === "lazyStoreMethod")
         .sort();
       const s = new ContextModeStore({ dbPath: ${JSON.stringify(dbPath)}, hookMode: true });
       s.open();
       s.isPaused("s1");
       s.getCutoff("s1");
       s.isReadDedupEnabled("s1");
       redactSecrets("plain text");
       const before = [...globalThis.__loadedMods];
       s.indexContent({ sessionId: "s1", worktree: ${JSON.stringify(dir)}, label: "doc", content: "alpha beta gamma" });
       const found = s.search({ queries: ["alpha"], scope: "all", sessionId: "s1", worktree: ${JSON.stringify(dir)} });
       const cp = s.getSessionCheckpoint("s1");
       let ssrfBlocked = false;
       try { await validateFetchTarget("http://127.0.0.1/"); } catch { ssrfBlocked = true; }
       s.close();
       const { FtsMethods } = await import(${JSON.stringify(ftsUrl)});
       const { CheckpointMethods } = await import(${JSON.stringify(cpUrl)});
       const expectedLazy = [
         ...Object.getOwnPropertyNames(FtsMethods.prototype),
         ...Object.getOwnPropertyNames(CheckpointMethods.prototype)
       ].filter((k) => k !== "constructor").sort();
       console.log(JSON.stringify({ before, stubKeys, expectedLazy, returned: found.returned, hasCpFn: cp === null || typeof cp === "object", ssrfBlocked }));`
    ],
    { encoding: "utf8", windowsHide: true }
  );
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout.trim());
  assert.equal(out.before.some((u) => /store\/fts\.js|store\/fts-mirror\.js|store\/checkpoints\.js/.test(u)), false);
  assert.equal(out.before.some((u) => u === "node:dns" || u === "node:net"), false);
  assert.deepEqual(
    out.stubKeys,
    out.expectedLazy,
    "lazy prototype stubs must match FtsMethods + CheckpointMethods bidirectionally in a fresh process"
  );
  assert.equal(out.returned, 1, "lazy FTS methods must index and search normally");
  assert.equal(out.hasCpFn, true, "lazy checkpoint methods must work normally");
  assert.equal(out.ssrfBlocked, true, "lazy dns/net SSRF validation must still block loopback");
});


