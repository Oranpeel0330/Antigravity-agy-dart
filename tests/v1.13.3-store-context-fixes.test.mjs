import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { ContextModeStore } from "../context/lib/store.js";
import { formatCheckDisplayName, extractBatchCheckIdentities } from "../context/lib/store/checkpoints.js";
import { normalizeWorktreePathForMatch } from "../context/lib/store/fts.js";
import { truncateUtf8Bytes } from "../context/lib/store/schema.js";
import { buildSafeChildEnv, executeCode, hasEmbeddedProxyCredentials } from "../context/lib/executor.js";
import { redactSecrets } from "../context/lib/security.js";
import { buildHandoffBrief } from "../context/lib/handoff.js";
import {
  auditMemoryBank,
  consolidateMemoryBankDeterministic,
  formatMemoryFileWithHeader
} from "../context/lib/memory-bank.js";
import { resetConfigCache } from "../context/lib/config.js";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 40 });
  } catch {}
}

function hasLoneSurrogate(str) {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function withIsolatedEnv(t, tmpDir, configObj = null) {
  const savedDb = process.env.AGY_DART_DB_PATH;
  const savedCfg = process.env.AGY_DART_CONFIG_PATH;
  const dbPath = path.join(tmpDir, "isolated-context.db");
  const cfgPath = path.join(tmpDir, "isolated-config.json");
  fs.writeFileSync(cfgPath, JSON.stringify(configObj || {}), "utf8");
  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  resetConfigCache();
  t.after(() => {
    if (savedDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = savedDb;
    if (savedCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = savedCfg;
    resetConfigCache();
  });
  return { dbPath, cfgPath };
}

test("H11 (store-core#1): mixed run_checks routes cross-kind failures by fcKind and passes resolve unresolvedFailures across both slots", (t) => {
  const tmpDir = makeTempDir("agy-v1133-h11-");
  const { dbPath } = withIsolatedEnv(t, tmpDir);
  const store = new ContextModeStore({ dbPath });
  t.after(() => {
    store.close();
    rmSafe(tmpDir);
  });

  // 1. Mixed run_checks batch (kind:"test"): unit PASSES, lint (build) FAILS -> routes lint to lastBuild, keeps lastTest clean PASS
  const sid1 = "conv-h11-mixed-partial";
  store.recordVerificationResult(sid1, {
    kind: "test",
    ruleId: "run_checks",
    command: "npm test, npm run lint",
    passed: false,
    exitCode: 1,
    summary: "Checks: 1/2 passed, 1 failed",
    failureExcerpt: "eslint error: no-unused-vars",
    batchCommands: [
      { name: "unit", command: "npm test" },
      { name: "lint", command: "npm run lint" }
    ],
    passedCommands: [{ name: "unit", command: "npm test" }],
    failedCommands: [{ name: "lint", command: "npm run lint" }],
    batchTotalCount: 2,
    worktree: tmpDir
  });

  let cp1 = store.getSessionCheckpoint(sid1);
  assert.equal(cp1.lastTest?.ok, true, "Passing test in mixed batch must not leave lastTest failed");
  assert.equal(cp1.lastTest?.unresolvedFailures, undefined);
  assert.equal(cp1.lastBuild?.ok, false, "Build/lint failure in mixed batch must route to lastBuild");
  assert.equal(cp1.lastBuild?.unresolvedFailures?.length, 1);
  assert.equal(cp1.lastBuild?.unresolvedFailures?.[0]?.kind, "build");
  assert.equal(cp1.lastBuild?.unresolvedFailures?.[0]?.command, "npm run lint");

  // Passing npm run lint (kind:"build") clears lastBuild cleanly
  store.recordVerificationResult(sid1, {
    kind: "build",
    command: "npm run lint",
    passed: true,
    exitCode: 0,
    summary: "lint ok",
    worktree: tmpDir
  });
  cp1 = store.getSessionCheckpoint(sid1);
  assert.equal(cp1.lastBuild?.ok, true);
  assert.equal(cp1.lastBuild?.unresolvedFailures, undefined);
  assert.equal(cp1.lastTest?.ok, true);

  // 2. Mixed run_checks batch where BOTH unit (test) and lint (build) FAIL -> split across slots independently
  const sid2 = "conv-h11-mixed-both-fail";
  store.recordVerificationResult(sid2, {
    kind: "test",
    ruleId: "run_checks",
    command: "npm test, npm run lint",
    passed: false,
    exitCode: 1,
    summary: "Checks: 0/2 passed, 2 failed",
    failureExcerpt: "AssertionError & eslint error",
    failedCommands: [
      { name: "unit", command: "npm test" },
      { name: "lint", command: "npm run lint" }
    ],
    batchTotalCount: 2,
    worktree: tmpDir
  });
  let cp2 = store.getSessionCheckpoint(sid2);
  assert.equal(cp2.lastTest?.unresolvedFailures?.length, 1);
  assert.equal(cp2.lastTest?.unresolvedFailures?.[0]?.kind, "test");
  assert.equal(cp2.lastBuild?.unresolvedFailures?.length, 1);
  assert.equal(cp2.lastBuild?.unresolvedFailures?.[0]?.kind, "build");

  // Passing lint clears lastBuild while keeping lastTest failed
  store.recordVerificationResult(sid2, {
    kind: "build",
    command: "npm run lint",
    passed: true,
    exitCode: 0,
    summary: "lint ok",
    worktree: tmpDir
  });
  cp2 = store.getSessionCheckpoint(sid2);
  assert.equal(cp2.lastBuild?.ok, true);
  assert.equal(cp2.lastBuild?.unresolvedFailures, undefined);
  assert.equal(cp2.lastTest?.ok, false);
  assert.equal(cp2.lastTest?.unresolvedFailures?.length, 1);

  // 3. Legacy cross-slot deadlock in SQLite: last_test_json ALREADY holds a kind:"build" failure -> passing build resolves it!
  const sidLegacy = "conv-h11-legacy-deadlock";
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  store.open();
  store.db
    .prepare(
      "INSERT INTO session_checkpoints (session_id, worktree, modified_files_json, last_test_json, last_build_json, updated_ts, updated_at) VALUES (?, ?, '[]', ?, NULL, ?, ?)"
    )
    .run(
      sidLegacy,
      tmpDir,
      JSON.stringify({
        command: "npm test, npm run lint",
        ruleId: "run_checks",
        ok: false,
        outcome: "fail",
        exitCode: 1,
        summary: "Checks: 1/2 passed, 1 failed",
        failureExcerpt: "eslint failure",
        unresolvedFailures: [
          {
            command: "npm run lint",
            name: "lint",
            kind: "build",
            checkKey: "build:pkg-script:script:lint",
            exitCode: 1,
            summary: "lint failed",
            failureExcerpt: "eslint failure",
            missingDetails: false,
            at: nowIso
          }
        ],
        at: nowIso
      }),
      now,
      nowIso
    );

  store.recordVerificationResult(sidLegacy, {
    kind: "build",
    command: "npm run lint",
    passed: true,
    exitCode: 0,
    summary: "lint passed",
    worktree: tmpDir
  });
  const cpLegacy = store.getSessionCheckpoint(sidLegacy);
  assert.equal(cpLegacy.lastBuild?.ok, true);
  assert.equal(cpLegacy.lastTest?.unresolvedFailures, undefined, "Cross-slot pass must resolve legacy build failure trapped in lastTest");
  assert.equal(cpLegacy.lastTest?.ok, true, "Cleared legacy fail slot must not remain ok:false and resurrect on next read");

  // 4. Compound command (&&) pass resolves BOTH lastTest and lastBuild slots simultaneously
  const sidCompound = "conv-h11-compound";
  store.recordVerificationResult(sidCompound, {
    kind: "build",
    command: "npm run build",
    passed: false,
    exitCode: 2,
    summary: "build failed",
    failureExcerpt: "error TS2322",
    worktree: tmpDir
  });
  store.recordVerificationResult(sidCompound, {
    kind: "test",
    command: "npm test",
    passed: false,
    exitCode: 1,
    summary: "test failed",
    failureExcerpt: "AssertionError: boom",
    worktree: tmpDir
  });
  store.recordVerificationResult(sidCompound, {
    kind: "test",
    command: "npm run build && npm test",
    passed: true,
    exitCode: 0,
    summary: "compound build+test ok",
    worktree: tmpDir
  });
  const cpCompound = store.getSessionCheckpoint(sidCompound);
  assert.equal(cpCompound.lastTest?.ok, true);
  assert.equal(cpCompound.lastTest?.unresolvedFailures, undefined);
  assert.equal(cpCompound.lastBuild?.ok, true, "Compound && pass must also resolve failed lastBuild");
  assert.equal(cpCompound.lastBuild?.unresolvedFailures, undefined);

  // 5. Mixed run_checks PASS (kind:"test") resolves failures in BOTH lastTest and lastBuild
  const sidBatchPass = "conv-h11-mixed-batch-pass";
  store.recordVerificationResult(sidBatchPass, {
    kind: "build",
    command: "npm run lint",
    passed: false,
    exitCode: 1,
    summary: "lint failed",
    worktree: tmpDir
  });
  store.recordVerificationResult(sidBatchPass, {
    kind: "test",
    command: "npm test",
    passed: false,
    exitCode: 1,
    summary: "test failed",
    worktree: tmpDir
  });
  store.recordVerificationResult(sidBatchPass, {
    kind: "test",
    ruleId: "run_checks",
    command: "npm test, npm run lint",
    passed: true,
    exitCode: 0,
    batchCommands: [
      { name: "unit", command: "npm test" },
      { name: "lint", command: "npm run lint" }
    ],
    passedCommands: [
      { name: "unit", command: "npm test" },
      { name: "lint", command: "npm run lint" }
    ],
    batchTotalCount: 2,
    summary: "Checks: 2/2 passed",
    worktree: tmpDir
  });
  const cpBatchPass = store.getSessionCheckpoint(sidBatchPass);
  assert.equal(cpBatchPass.lastTest?.ok, true);
  assert.equal(cpBatchPass.lastTest?.unresolvedFailures, undefined);
  assert.equal(cpBatchPass.lastBuild?.ok, true, "Mixed run_checks pass must resolve failed lastBuild too");
  assert.equal(cpBatchPass.lastBuild?.unresolvedFailures, undefined);
});

test("H12 (store-core#5 residual): getSessionCheckpoint returns worktree (including merged root+child) and honors sinceTs for sid==='app'", (t) => {
  const tmpDir = makeTempDir("agy-v1133-h12-");
  const { dbPath } = withIsolatedEnv(t, tmpDir);
  const store = new ContextModeStore({ dbPath });
  t.after(() => {
    store.close();
    rmSafe(tmpDir);
  });

  // 1. Empty checkpoint includes worktree: ""
  const emptyCp = store.getSessionCheckpoint("nonexistent-sid");
  assert.equal(emptyCp.worktree, "");

  // 2. Single row checkpoint exposes recorded worktree
  const wsPrimary = path.join(tmpDir, "repo-primary");
  store.recordModifiedFiles("conv-h12-single", [path.join(wsPrimary, "src", "a.js")], {
    worktree: wsPrimary,
    tool: "edit_file"
  });
  const singleCp = store.getSessionCheckpoint("conv-h12-single");
  assert.equal(singleCp.worktree, wsPrimary);

  // 3. Merged root + child prefers non-empty worktree and newer non-empty worktree
  const rootSid = "conv-h12-root";
  const childSid = "conv-h12-child";
  const wsOld = path.join(tmpDir, "ws-old");
  const wsNew = path.join(tmpDir, "ws-new");
  const baseTs = Date.now();
  store.setMeta(
    `watchdog_lease:${rootSid}`,
    JSON.stringify({ v: 1, conversationId: rootSid, rootSessionId: rootSid, isSubagent: false, updatedTs: baseTs })
  );
  store.setMeta(
    `watchdog_lease:${childSid}`,
    JSON.stringify({ v: 1, conversationId: childSid, rootSessionId: rootSid, parentConversationId: rootSid, isSubagent: true, updatedTs: baseTs })
  );

  // Root has non-empty worktree, newer child has empty worktree -> falls back to root's non-empty worktree
  store.db
    .prepare(
      "INSERT INTO session_checkpoints (session_id, worktree, modified_files_json, last_test_json, last_build_json, updated_ts, updated_at) VALUES (?, ?, '[\"a.js\"]', NULL, NULL, ?, ?)"
    )
    .run(rootSid, wsOld, baseTs - 2000, new Date(baseTs - 2000).toISOString());
  store.db
    .prepare(
      "INSERT INTO session_checkpoints (session_id, worktree, modified_files_json, last_test_json, last_build_json, updated_ts, updated_at) VALUES (?, ?, '[\"b.js\"]', NULL, NULL, ?, ?)"
    )
    .run(childSid, "", baseTs - 1000, new Date(baseTs - 1000).toISOString());

  assert.equal(store.getSessionCheckpoint(childSid).worktree, wsOld, "Must prefer non-empty worktree when newer row has empty worktree");

  // Update child to have a newer non-empty worktree -> prefers newer wsNew
  store.db
    .prepare("UPDATE session_checkpoints SET worktree = ?, updated_ts = ?, updated_at = ? WHERE session_id = ?")
    .run(wsNew, baseTs + 1000, new Date(baseTs + 1000).toISOString(), childSid);
  assert.equal(store.getSessionCheckpoint(childSid).worktree, wsNew, "Must prefer newer non-empty worktree when merging two rows");

  // 4. sid === "app" respects optional { sinceTs } to filter prior launch cycles
  const cutoffTs = baseTs + 50_000;
  const staleAppCp = store.getSessionCheckpoint("app", { sinceTs: cutoffTs });
  assert.equal(staleAppCp.worktree, "");
  assert.deepEqual(staleAppCp.modifiedFiles, []);
  assert.equal(staleAppCp.updatedAt, null);

  // getResumeState("app", 5, { sinceTs }) propagates sinceTs to sessionCheckpoint too
  const staleResume = store.getResumeState("app", 5, { sinceTs: cutoffTs });
  assert.equal(staleResume.sessionCheckpoint.updatedAt, null);

  // Without sinceTs (or with scope "all"), historical checkpoints remain visible
  assert.equal(store.getSessionCheckpoint("app").worktree, wsNew);
  assert.equal(store.getSessionCheckpoint("all", { sinceTs: cutoffTs }).worktree, wsNew);

  // Insert a fresh checkpoint at cutoffTs + 1000 -> visible under sid === "app" with sinceTs: cutoffTs
  const wsFresh = path.join(tmpDir, "ws-fresh");
  store.db
    .prepare(
      "INSERT INTO session_checkpoints (session_id, worktree, modified_files_json, last_test_json, last_build_json, updated_ts, updated_at) VALUES (?, ?, '[\"fresh.js\"]', NULL, NULL, ?, ?)"
    )
    .run("conv-h12-fresh", wsFresh, cutoffTs + 1000, new Date(cutoffTs + 1000).toISOString());

  const freshAppCp = store.getSessionCheckpoint("app", { sinceTs: cutoffTs });
  assert.equal(freshAppCp.worktree, wsFresh);
  assert.deepEqual(freshAppCp.modifiedFiles, ["fresh.js"]);
});

test("H13 (store-core#7): fts.js worktree matching is case/slash/trailing-slash insensitive on Windows across indexContent(dedup), search, origin_session_id & adoptLegacyWorkspaceData", (t) => {
  const tmpDir = makeTempDir("agy-v1133-h13-");
  const { dbPath } = withIsolatedEnv(t, tmpDir);
  const store = new ContextModeStore({ dbPath });
  t.after(() => {
    store.close();
    rmSafe(tmpDir);
  });

  // 1. Unit tests for normalizeWorktreePathForMatch on both win32 and linux
  assert.equal(normalizeWorktreePathForMatch("E:\\Work\\Agy-Dart\\", "win32"), "e:/work/agy-dart");
  assert.equal(normalizeWorktreePathForMatch("e:/WORK/agy-dart///", "win32"), "e:/work/agy-dart");
  assert.equal(normalizeWorktreePathForMatch("C:\\", "win32"), "c:");
  assert.equal(normalizeWorktreePathForMatch("c:/", "win32"), "c:");
  assert.equal(normalizeWorktreePathForMatch("E:\\Äpfel\\Repo\\", "win32"), "e:/Äpfel/repo");
  assert.equal(normalizeWorktreePathForMatch("/tmp/Repo/", "linux"), "/tmp/Repo");
  assert.equal(normalizeWorktreePathForMatch("/tmp/repo", "linux"), "/tmp/repo");
  assert.equal(normalizeWorktreePathForMatch("/", "linux"), "/");

  const wtCanonical = path.join(tmpDir, "MixedCaseProj");
  const wtVariantA =
    process.platform === "win32"
      ? `${wtCanonical.replace(/^[a-zA-Z]:/, (m) => m.toUpperCase()).replace(/\//g, "\\")}\\`
      : `${wtCanonical}/`;
  const wtVariantB =
    process.platform === "win32"
      ? wtCanonical.replace(/^[a-zA-Z]:/, (m) => m.toLowerCase()).replace(/\\/g, "/").toLowerCase()
      : wtCanonical;

  // 2. indexContent with historical unnormalized worktree + dedup:true with variant worktree
  const idx1 = store.indexContent({
    sessionId: "sess-h13-dedup",
    worktree: wtVariantA,
    kind: "file",
    label: "notes.md",
    content: "h13uniqueportertoken h13subtrigramneedle",
    dedup: true
  });
  assert.equal(idx1.deduplicated, false);

  const idx2 = store.indexContent({
    sessionId: "sess-h13-dedup",
    worktree: wtVariantB,
    kind: "file",
    label: "notes-dup.md",
    content: "h13uniqueportertoken h13subtrigramneedle",
    dedup: true
  });
  assert.equal(idx2.deduplicated, true, "dedup:true must match across worktree case/slash/trailing-slash variants");
  assert.equal(idx2.sourceId, idx1.sourceId);

  // 3. search(scope:"worktree") hits via both Porter and Trigram across variant worktree
  const hitPorter = store.search({
    queries: ["h13uniqueportertoken"],
    scope: "worktree",
    worktree: wtVariantB,
    sessionId: "other-session"
  });
  assert.equal(hitPorter.hits.length, 1);
  assert.equal(hitPorter.hits[0].sourceId, idx1.sourceId);

  const hitTrigram = store.search({
    queries: ["subtrigramnee"],
    scope: "worktree",
    worktree: wtVariantB,
    sessionId: "other-session"
  });
  assert.equal(hitTrigram.hits.length, 1);
  assert.equal(hitTrigram.hits[0].sourceId, idx1.sourceId);

  // 4. origin_session_id fallback under anonymous workspace:* session matches variant worktree
  const anonSid = "workspace:h13test123456";
  const claimedSrc = store.indexContent({
    sessionId: anonSid,
    worktree: wtVariantA,
    kind: "execution",
    label: "claimed.log",
    content: "h13originfallbacktoken h13origintrigramneedle"
  });
  store.db
    .prepare("UPDATE sources SET session_id = ?, origin_session_id = ? WHERE id = ?")
    .run("real-owner-conv", anonSid, claimedSrc.sourceId);
  store.db.prepare("UPDATE chunks SET session_id = ? WHERE source_id = ?").run("real-owner-conv", claimedSrc.sourceId);
  store.db.prepare("UPDATE chunks_tri SET session_id = ? WHERE source_id = ?").run("real-owner-conv", claimedSrc.sourceId);

  const originPorter = store.search({
    queries: ["h13originfallbacktoken"],
    scope: "session",
    sessionId: anonSid,
    worktree: wtVariantB
  });
  assert.equal(originPorter.hits.length, 1, "origin_session_id Porter fallback must match variant worktree");

  const originTri = store.search({
    queries: ["origintrigramnee"],
    scope: "session",
    sessionId: anonSid,
    worktree: wtVariantB
  });
  assert.equal(originTri.hits.length, 1, "origin_session_id Trigram fallback must match variant worktree");

  // 5. adoptLegacyWorkspaceData migrates default-session sources/chunks/chunks_tri/events across variant worktree
  const legacySrc = store.indexContent({
    sessionId: "default",
    worktree: wtVariantA,
    kind: "file",
    label: "legacy.log",
    content: "h13legacyadopttoken h13legacytrigramneedle"
  });
  const legacyEv = store.recordEvent({
    sessionId: "default",
    worktree: wtVariantA,
    kind: "tool",
    tool: "ctx_index",
    body: "legacy event"
  });
  const targetAnonSid = "workspace:adopted-h13";
  store.adoptLegacyWorkspaceData(wtVariantB, targetAnonSid);

  const srcRow = store.db.prepare("SELECT session_id FROM sources WHERE id = ?").get(legacySrc.sourceId);
  const chkRow = store.db.prepare("SELECT session_id FROM chunks WHERE source_id = ? LIMIT 1").get(legacySrc.sourceId);
  const triRow = store.db.prepare("SELECT session_id FROM chunks_tri WHERE source_id = ? LIMIT 1").get(legacySrc.sourceId);
  const evRow = store.db.prepare("SELECT session_id FROM events WHERE seq = ?").get(legacyEv.seq);
  assert.equal(srcRow?.session_id, targetAnonSid);
  assert.equal(chkRow?.session_id, targetAnonSid);
  assert.equal(triRow?.session_id, targetAnonSid);
  assert.equal(evRow?.session_id, targetAnonSid);
});

test("M3 (store-core#8): schema.truncateUtf8Bytes and checkpoints.js consistently use truncateUtf8Safe without lone surrogates or stripping valid U+FFFD", (t) => {
  const tmpDir = makeTempDir("agy-v1133-m3-");
  const { dbPath } = withIsolatedEnv(t, tmpDir);
  const store = new ContextModeStore({ dbPath });
  t.after(() => {
    store.close();
    rmSafe(tmpDir);
  });

  // 1. schema.truncateUtf8Bytes preserves legitimate trailing U+FFFD and sanitizes lone surrogates
  assert.equal(truncateUtf8Bytes("abc\uFFFDxyz", 6), "abc\uFFFD");
  assert.equal(truncateUtf8Bytes("abc\uFFFDxyz", 5), "abc");
  const loneFixed = truncateUtf8Bytes("ok\uD83D", 10);
  assert.equal(hasLoneSurrogate(loneFixed), false, "truncateUtf8Bytes must never pass through lone surrogates");
  for (let cap = 0; cap <= 20; cap += 1) {
    const out = truncateUtf8Bytes("中文🚀边界\uFFFD测试", cap);
    assert.ok(Buffer.byteLength(out, "utf8") <= cap);
    assert.equal(hasLoneSurrogate(out), false);
  }

  // 2. formatCheckDisplayName with surrogate pair straddling index 79..80 produces valid UTF-8 <= 80 bytes
  const emojiName = `${"a".repeat(79)}🚀extra`;
  const disp = formatCheckDisplayName(emojiName, "");
  assert.ok(Buffer.byteLength(disp, "utf8") <= 80);
  assert.equal(hasLoneSurrogate(disp), false);
  assert.equal(disp, "a".repeat(79));

  // 3. extractBatchCheckIdentities & recordVerificationResult never emit lone surrogates and keep byte caps
  const emojiCmd = `node --test ${"测".repeat(50)}🚀${"x".repeat(200)}`;
  const emojiSummary = `${"s".repeat(219)}🚀tail`;
  const batch = extractBatchCheckIdentities([{ name: `${"n".repeat(59)}🚀x`, command: `${"c".repeat(119)}🚀y` }]);
  assert.ok(Buffer.byteLength(batch.batchCommands[0].name, "utf8") <= 60);
  assert.ok(Buffer.byteLength(batch.batchCommands[0].command, "utf8") <= 120);
  assert.equal(hasLoneSurrogate(batch.batchCommands[0].name), false);
  assert.equal(hasLoneSurrogate(batch.batchCommands[0].command), false);

  store.recordVerificationResult("conv-m3-utf8", {
    kind: "test",
    ruleId: "run_checks",
    command: emojiCmd,
    passed: false,
    exitCode: 1,
    summary: emojiSummary,
    failureExcerpt: `Error: ${"b".repeat(490)}\uFFFDTAIL_OVERFLOW`,
    failedCommands: [{ name: `${"f".repeat(79)}🚀end`, command: `${"k".repeat(511)}🚀end` }],
    worktree: tmpDir
  });
  const cp = store.getSessionCheckpoint("conv-m3-utf8");
  assert.ok(Buffer.byteLength(cp.lastTest.command, "utf8") <= 140);
  assert.ok(Buffer.byteLength(cp.lastTest.summary, "utf8") <= 220);
  assert.equal(hasLoneSurrogate(cp.lastTest.command), false);
  assert.equal(hasLoneSurrogate(cp.lastTest.summary), false);
  assert.ok(cp.lastTest.failureExcerpt.endsWith("\uFFFD") && Buffer.byteLength(cp.lastTest.failureExcerpt, "utf8") === 500);
  const uf = cp.lastTest.unresolvedFailures[0];
  assert.ok(Buffer.byteLength(uf.name, "utf8") <= 80);
  assert.ok(Buffer.byteLength(uf.command, "utf8") <= 512);
  assert.equal(hasLoneSurrogate(uf.name), false);
  assert.equal(hasLoneSurrogate(uf.command), false);
});

test("H14 (context-core#2): Windows inline cmd/bat preserves quotes, executes via temp .cmd with safeArgs passthrough, rejects NUL, and cleans temp files", async (t) => {
  const tmpDir = makeTempDir("agy-v1133-h14-");
  withIsolatedEnv(t, tmpDir);
  t.after(() => rmSafe(tmpDir));

  // NUL rejection works cross-platform
  const nulRes = await executeCode({
    language: "cmd",
    code: "echo ok\0injected",
    cwd: tmpDir
  });
  assert.equal(nulRes.ok, false);
  assert.match(nulRes.stderr, /NUL/i);
  assert.equal(nulRes.rawBytes, 0);
  assert.equal(nulRes.capturedBytes, 0);
  assert.equal(nulRes.truncated, false);

  if (process.platform !== "win32") return;

  const listTmpCmdFiles = () =>
    fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(`agy-dart-cmd-${process.pid}-`) && f.endsWith(".cmd"));
  const beforeTmp = new Set(listTmpCmdFiles());

  // 1. Quotes in echo "hello world"
  const rEcho = await executeCode({
    language: "cmd",
    code: 'echo "hello world"',
    cwd: tmpDir
  });
  assert.equal(rEcho.ok, true, rEcho.stderr);
  assert.equal(rEcho.stdout.trim(), '"hello world"');
  assert.equal(typeof rEcho.rawBytes, "number");
  assert.equal(typeof rEcho.capturedBytes, "number");
  assert.equal(rEcho.truncated, false);

  // 2. Quotes in if exist "C:\Windows"
  const rIf = await executeCode({
    language: "cmd",
    code: 'if exist "C:\\Windows" echo WIN_DIR_EXISTS',
    cwd: tmpDir
  });
  assert.equal(rIf.ok, true, rIf.stderr);
  assert.equal(rIf.stdout.trim(), "WIN_DIR_EXISTS");

  const loop = await executeCode({ language: "cmd", code: "for %i in (one two) do @echo %i", cwd: tmpDir });
  assert.equal(loop.exitCode, 0, loop.stderr);
  assert.deepEqual(loop.stdout.trim().split(/\r?\n/), ["one", "two"]);
  const trailingNewline = await executeCode({ language: "cmd", code: "for %i in (done) do @echo %i\r\n", cwd: tmpDir });
  assert.equal(trailingNewline.exitCode, 0, trailingNewline.stderr);
  assert.equal(trailingNewline.stdout.trim(), "done");

  // 3. Quotes in set "A=1"
  const rSet = await executeCode({
    language: "cmd",
    code: 'set "A=1"\necho A=%A%',
    cwd: tmpDir
  });
  assert.equal(rSet.ok, true, rSet.stderr);
  assert.equal(rSet.stdout.trim(), "A=1");

  // 4. Inline bat with safeArgs passthrough and metacharacter safety
  const rArgs = await executeCode({
    language: "bat",
    code: "echo A1=%1 A2=%~2",
    args: ["foo & echo CMD_PWNED", "bar baz"],
    cwd: tmpDir
  });
  assert.equal(rArgs.ok, true, rArgs.stderr);
  assert.ok(rArgs.stdout.includes('A1="foo & echo CMD_PWNED"'), `Unexpected stdout: ${rArgs.stdout}`);
  assert.ok(rArgs.stdout.includes("A2=bar baz"), `Unexpected stdout: ${rArgs.stdout}`);
  assert.equal(/\r?\nCMD_PWNED\r?\n/.test(rArgs.stdout), false, "Metacharacter in safeArgs must not execute");

  // 5. Invalid double quote in args rejected cleanly
  const rBadArg = await executeCode({
    language: "cmd",
    code: "echo %1",
    args: ['bad"quote'],
    cwd: tmpDir
  });
  assert.equal(rBadArg.ok, false);
  assert.match(rBadArg.stderr, /Invalid script file path or argument/i);

  // 6. Non-zero exit code preserved & temp file cleaned up in finally
  const rExit = await executeCode({
    language: "cmd",
    code: "exit /b 7",
    cwd: tmpDir
  });
  assert.equal(rExit.ok, false);
  assert.equal(rExit.exitCode, 7);

  const afterTmp = listTmpCmdFiles().filter((f) => !beforeTmp.has(f));
  assert.deepEqual(afterTmp, [], `Temporary .cmd files leaked in tmpdir: ${JSON.stringify(afterTmp)}`);
});

test("keepalive eligibility refreshes when the host restores an opted-in conversation", (t) => {
  const tmp = makeTempDir("agy-review-keepalive-");
  const { dbPath } = withIsolatedEnv(t, tmp);
  const previousPath = process.env.AGY_DART_SUMMARY_DB_PATH;
  const summaryPath = path.join(tmp, "conversation_summaries.db");
  process.env.AGY_DART_SUMMARY_DB_PATH = summaryPath;
  const host = new DatabaseSync(summaryPath);
  const store = new ContextModeStore({ dbPath });
  t.after(() => {
    store.close();
    host.close();
    if (previousPath === undefined) delete process.env.AGY_DART_SUMMARY_DB_PATH;
    else process.env.AGY_DART_SUMMARY_DB_PATH = previousPath;
    rmSafe(tmp);
  });
  host.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY, title TEXT, parent_conversation_id TEXT,
      nesting_depth INTEGER, agent_name TEXT, killed INTEGER, archived INTEGER
    );
    INSERT INTO conversation_summaries VALUES ('restored-conv', 'Main', '', 0, '', 0, 1);
  `);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  store.setTtlKeepaliveState("restored-conv", { enabled: true });
  const active = () => store.hasAnyExplicitTtlKeepaliveEnabled({ globalOff: true });
  assert.equal(active(), false);
  host.exec("UPDATE conversation_summaries SET archived = 0");
  now += 15_001;
  assert.equal(active(), true);
  host.exec("UPDATE conversation_summaries SET archived = 1");
  now += 15_001;
  assert.equal(active(), false);
});

test("M4 (context-core#6): redactSecrets scrubs HTTP/HTTPS/SOCKS URL credentials and buildSafeChildEnv filters credentialed proxy env vars unless allowlisted", async (t) => {
  const tmpDir = makeTempDir("agy-v1133-m4-");
  const { cfgPath } = withIsolatedEnv(t, tmpDir, {});
  t.after(() => rmSafe(tmpDir));

  // 1. redactSecrets covers http, https, socks, socks4, socks4a, socks5, socks5h
  const sample = [
    "http://alice:S3cr3tA@proxy.corp:8080",
    "https://bob:S3cr3tB@proxy.corp:8443/path",
    "socks://u1:Pass1@10.0.0.1:1080",
    "socks4://u2:Pass2@10.0.0.2:1080",
    "socks4a://u3:Pass3@10.0.0.3:1080",
    "socks5://u4:Pass4@10.0.0.4:1080",
    "socks5h://u5:Pass5@10.0.0.5:1080",
    "plain=http://proxy.corp:8080",
    "emailInPath=https://example.com/u/alice@example.com",
    "placeholder=http://user:changeme@proxy.corp:8080",
    "db=postgres://admin:DbSecret99@db.internal:5432/app"
  ].join("\n");

  const red = redactSecrets(sample, { force: true });
  assert.ok(red.text.includes("http://alice:[REDACTED:URL_PASS]@proxy.corp:8080"));
  assert.ok(red.text.includes("https://bob:[REDACTED:URL_PASS]@proxy.corp:8443/path"));
  assert.ok(red.text.includes("socks://u1:[REDACTED:URL_PASS]@10.0.0.1:1080"));
  assert.ok(red.text.includes("socks4://u2:[REDACTED:URL_PASS]@10.0.0.2:1080"));
  assert.ok(red.text.includes("socks4a://u3:[REDACTED:URL_PASS]@10.0.0.3:1080"));
  assert.ok(red.text.includes("socks5://u4:[REDACTED:URL_PASS]@10.0.0.4:1080"));
  assert.ok(red.text.includes("socks5h://u5:[REDACTED:URL_PASS]@10.0.0.5:1080"));
  assert.ok(red.text.includes("plain=http://proxy.corp:8080"));
  assert.ok(red.text.includes("emailInPath=https://example.com/u/alice@example.com"));
  assert.ok(red.text.includes("placeholder=http://user:changeme@proxy.corp:8080"));
  assert.ok(red.text.includes("db=postgres://admin:[REDACTED:DB_PASS]@db.internal:5432/app"));
  for (const leak of ["S3cr3tA", "S3cr3tB", "Pass1", "Pass2", "Pass3", "Pass4", "Pass5", "DbSecret99"]) {
    assert.equal(red.text.includes(leak), false, `Secret leaked: ${leak}`);
  }

  // Idempotency check
  const red2 = redactSecrets(red.text, { force: true });
  assert.equal(red2.redactedCount, 0);
  assert.equal(red2.text, red.text);

  // 2. hasEmbeddedProxyCredentials & buildSafeChildEnv filtering
  assert.equal(hasEmbeddedProxyCredentials("http://proxy.corp:8080"), false);
  assert.equal(hasEmbeddedProxyCredentials("socks5h://127.0.0.1:1080"), false);
  assert.equal(hasEmbeddedProxyCredentials("http://proxy.corp:8080/a@b"), false);
  assert.equal(hasEmbeddedProxyCredentials("http://alice:secret@proxy.corp:8080"), true);
  assert.equal(hasEmbeddedProxyCredentials("socks5h://u:p@127.0.0.1:1080"), true);
  assert.equal(hasEmbeddedProxyCredentials("alice:secret@proxy.corp:8080"), true);

  const syntheticBaseEnv = {
    PATH: process.env.PATH || "",
    HTTP_PROXY: "http://proxy.corp:8080",
    HTTPS_PROXY: "https://alice:TopSecret@proxy.corp:8443",
    ALL_PROXY: "socks5h://bob:SocksSecret@127.0.0.1:1080",
    http_proxy: "http://carol:LowerSecret@proxy.corp:8080",
    https_proxy: "http://plain-lower-proxy:8080",
    NO_PROXY: "localhost,127.0.0.1"
  };

  const defaultFiltered = buildSafeChildEnv(syntheticBaseEnv, { allowlist: [] });
  assert.equal(defaultFiltered.HTTP_PROXY, "http://proxy.corp:8080");
  assert.equal(defaultFiltered.https_proxy, "http://plain-lower-proxy:8080");
  assert.equal(defaultFiltered.NO_PROXY, "localhost,127.0.0.1");
  assert.equal(defaultFiltered.HTTPS_PROXY, undefined, "Credentialed HTTPS_PROXY must be stripped by default");
  assert.equal(defaultFiltered.ALL_PROXY, undefined, "Credentialed ALL_PROXY must be stripped by default");
  assert.equal(defaultFiltered.http_proxy, undefined, "Credentialed lowercase http_proxy must be stripped by default");

  // Explicit execEnvAllowlist re-enables specific proxy variable
  fs.writeFileSync(cfgPath, JSON.stringify({ execEnvAllowlist: ["HTTPS_PROXY"] }), "utf8");
  resetConfigCache();
  const explicitlyAllowed = buildSafeChildEnv(syntheticBaseEnv);
  assert.equal(explicitlyAllowed.HTTPS_PROXY, "https://alice:TopSecret@proxy.corp:8443");
  assert.equal(explicitlyAllowed.ALL_PROXY, undefined);

  // 3. End-to-end executeCode does not leak credentialed HTTPS_PROXY from process.env while preserving plain HTTP_PROXY
  fs.writeFileSync(cfgPath, JSON.stringify({}), "utf8");
  resetConfigCache();
  const prevHttp = process.env.HTTP_PROXY;
  const prevHttps = process.env.HTTPS_PROXY;
  try {
    process.env.HTTP_PROXY = "http://plain.proxy.corp:8080";
    process.env.HTTPS_PROXY = "https://alice:TopSecret@proxy.corp:8443";
    const childRes = await executeCode({
      language: "nodejs",
      code: "console.log(JSON.stringify({ http: process.env.HTTP_PROXY || null, https: process.env.HTTPS_PROXY || null }));",
      cwd: tmpDir
    });
    assert.equal(childRes.ok, true, childRes.stderr);
    assert.deepEqual(JSON.parse(childRes.stdout.trim()), {
      http: "http://plain.proxy.corp:8080",
      https: null
    });
  } finally {
    if (prevHttp === undefined) delete process.env.HTTP_PROXY;
    else process.env.HTTP_PROXY = prevHttp;
    if (prevHttps === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = prevHttps;
  }
});

test("M5 (handoff-memory#8): handoff.js normalizes control chars before redactSecrets and runs final whole-document redaction in agent mode", (t) => {
  const tmpDir = makeTempDir("agy-v1133-m5-");
  const { dbPath } = withIsolatedEnv(t, tmpDir, { secretRedaction: true });
  const brainRoot = path.join(tmpDir, "brain");
  const convId = "conv-m5-control-smuggle";
  const logDir = path.join(brainRoot, convId, ".system_generated", "logs");
  fs.mkdirSync(logDir, { recursive: true });

  const store = new ContextModeStore({ dbPath });
  t.after(() => {
    store.close();
    rmSafe(tmpDir);
  });

  const bearerSecret = "BearerSmuggleToken_0123456789ABCDEF";
  const apiSecret = "ApiKeySmuggleSecret_9876543210XYZ";
  const proxySecret = "ProxyGitLeakPass_424242";

  // Seed transcript & task.md with control-character smuggling between header/key and secret
  fs.writeFileSync(
    path.join(logDir, "transcript.jsonl"),
    JSON.stringify({
      type: "USER_INPUT",
      step_index: 1,
      created_at: "2026-12-01T10:00:00.000Z",
      user_input: `<USER_REQUEST>Debug header Authorization:\x07Bearer\x0b${bearerSecret} and do not leak.</USER_REQUEST>`
    }) + "\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(brainRoot, convId, "task.md"),
    `- [/] Rotate\x01API_KEY=\x02${apiSecret} before deploy\n`,
    "utf8"
  );

  // Seed checkpoint directly with raw unredacted control-char-smuggled failureExcerpt
  const now = Date.now();
  store.open();
  store.db
    .prepare(
      "INSERT INTO session_checkpoints (session_id, worktree, modified_files_json, last_test_json, last_build_json, updated_ts, updated_at) VALUES (?, ?, '[]', ?, NULL, ?, ?)"
    )
    .run(
      convId,
      tmpDir,
      JSON.stringify({
        command: `curl -H "Authorization:\x07Bearer ${bearerSecret}"`,
        ruleId: "test",
        ok: false,
        outcome: "fail",
        exitCode: 1,
        summary: `fail\x00API_KEY=${apiSecret}`,
        failureExcerpt: `Error: Authorization:\x07Bearer ${bearerSecret}\nenv\x00API_KEY=${apiSecret}`,
        at: new Date(now).toISOString()
      }),
      now,
      new Date(now).toISOString()
    );

  // Inject a secret through gitExecFn (diffStat & recent commit) to verify final whole-document redaction backstop in agent mode
  const fakeGitExec = (args) => {
    const joined = Array.isArray(args) ? args.join(" ") : "";
    if (joined.includes("status") && joined.includes("--porcelain=v1")) {
      return { status: 0, stdout: "## main\0 M config/proxy.txt\0", stderr: "" };
    }
    if (joined.includes("diff") && joined.includes("--stat")) {
      return { status: 0, stdout: ` config/https://ops:${proxySecret}@proxy.corp:8443 | 2 +-\n 1 file changed\n`, stderr: "" };
    }
    if (joined.includes("log")) {
      return { status: 0, stdout: `abcdef1234567890abcdef1234567890abcdef12\tfix proxy https://ops:${proxySecret}@proxy.corp:8443\n`, stderr: "" };
    }
    return { status: 0, stdout: "", stderr: "" };
  };

  const brief = buildHandoffBrief({
    store,
    mode: "agent",
    scope: "conversation",
    conversationId: convId,
    conversationConfirmed: true,
    sessionId: convId,
    cwd: tmpDir,
    brainRoots: [brainRoot],
    gitExecFn: fakeGitExec,
    maxBytes: 6000
  });

  assert.equal(brief.markdown.includes(bearerSecret), false, `Control-char smuggled Bearer token leaked:\n${brief.markdown}`);
  assert.equal(brief.markdown.includes(apiSecret), false, `Control-char smuggled API_KEY leaked:\n${brief.markdown}`);
  assert.equal(brief.markdown.includes(proxySecret), false, `Proxy secret in git output must be redacted by final agent-mode backstop:\n${brief.markdown}`);
  assert.ok(brief.markdown.includes("[REDACTED:BEARER_TOKEN]"));
  assert.ok(brief.markdown.includes("[REDACTED:SECRET]"));
  assert.ok(brief.markdown.includes("[REDACTED:URL_PASS]"));
  assert.ok(Buffer.byteLength(brief.markdown, "utf8") <= 6000);
});

test("H15 (handoff-memory#4): memory-bank audit and prune never treat protocol/version/branch/domain tokens as stalePaths or evict_dead_paths", (t) => {
  const tmpDir = makeTempDir("agy-v1133-h15-");
  withIsolatedEnv(t, tmpDir);
  t.after(() => rmSafe(tmpDir));

  const ws = path.join(tmpDir, "repo");
  const memDir = path.join(ws, "mem");
  const topicsDir = path.join(memDir, "topics");
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.mkdirSync(topicsDir, { recursive: true });
  fs.writeFileSync(path.join(ws, "src", "alive.js"), "export const ok = true;\n", "utf8");

  const fixedNow = () => Date.parse("2026-12-01T12:00:00Z");
  const decisionsBody = [
    "# Topic: decisions",
    "",
    "<!-- agy-dart:auto-entries -->",
    "",
    "### 2026-11-30 · Protocol and Runtime Versions",
    "<!-- entry:111111111111 -->",
    "- Upgrade proxy to `HTTP/1.1`, enforce `TLS/1.3`, disable `SSL/3.0`, and target `Node/22.14`.",
    "",
    "### 2026-11-30 · Release Branch and API Host",
    "<!-- entry:222222222222 -->",
    "- Cut `release/v1.13.1` from `origin/main.stable`, call `api.example.com/v2.0` and `api.example.com/v2/users.json` (`v2/schema.json`).",
    "",
    "### 2026-11-30 · Truly Dead Source File",
    "<!-- entry:333333333333 -->",
    "- Legacy helper in `src/truly-deleted.js` was removed."
  ].join("\n");

  const decisionsPath = path.join(topicsDir, "decisions.md");
  fs.writeFileSync(
    decisionsPath,
    formatMemoryFileWithHeader(decisionsBody, { rev: 1, workspaceSlug: "repo" }),
    "utf8"
  );

  // 1. auditMemoryBank flags ONLY `src/truly-deleted.js`, ZERO protocol/version/branch/domain tokens
  const report = auditMemoryBank({
    workspaceDir: ws,
    cfg: { memoryBank: true, memoryDir: memDir },
    nowFn: fixedNow
  });
  assert.equal(report.ok, true);
  assert.deepEqual(
    report.stalePaths.map((p) => p.path),
    ["src/truly-deleted.js"],
    `Unexpected stalePaths: ${JSON.stringify(report.stalePaths)}`
  );

  // 2. consolidateMemoryBankDeterministic evicts ONLY the truly-deleted entry and keeps protocol/version/branch/domain entries
  const pruneRes = consolidateMemoryBankDeterministic({
    workspaceDir: ws,
    cfg: { memoryBank: true, memoryDir: memDir },
    dryRun: false,
    syncFts: false,
    nowFn: fixedNow
  });
  assert.equal(pruneRes.ok, true);
  assert.equal(pruneRes.removedCount, 1);

  const afterText = fs.readFileSync(decisionsPath, "utf8");
  assert.ok(afterText.includes("Protocol and Runtime Versions"), "HTTP/1.1, TLS/1.3, Node/22.14 entry must NOT be evicted");
  assert.ok(afterText.includes("Release Branch and API Host"), "release/v1.13.1, origin/..., api.example.com/... entry must NOT be evicted");
  assert.equal(afterText.includes("Truly Dead Source File"), false, "Truly dead repo file entry must still be evicted");
});
