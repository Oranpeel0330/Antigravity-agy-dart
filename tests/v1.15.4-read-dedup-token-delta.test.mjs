import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { ContextModeStore } from "../context/lib/store.js";
import { CURRENT_SCHEMA_USER_VERSION } from "../context/lib/store/schema.js";
import { formatEffectiveConfigLines, getConfigSnapshot, resetConfigCache } from "../context/lib/config.js";
import { createTools } from "../context/lib/tools.js";
import { extractTranscriptReadState, inspectTranscriptReadState } from "../context/lib/cache-analyzer.js";
import { evaluatePreToolPayload, updateSessionContextTokens } from "../hooks/pre-tool-use.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PRE_HOOK = path.join(ROOT, "hooks", "pre-tool-use.mjs");
const POST_HOOK = path.join(ROOT, "hooks", "post-tool-use.mjs");
const PRE_INV_HOOK = path.join(ROOT, "hooks", "pre-invocation.mjs");

function runHook(scriptPath, payload, dbPath, extraEnv = {}) {
  const isolatedCfg = path.join(path.dirname(dbPath), "isolated-config.json");
  const res = spawnSync(process.execPath, [scriptPath], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    windowsHide: true,
    env: {
      ...process.env,
      AGY_DART_DB_PATH: dbPath,
      AGY_DART_CONFIG_PATH: isolatedCfg,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      ...extraEnv
    }
  });
  assert.equal(res.status, 0, `Hook ${path.basename(scriptPath)} failed: ${res.stderr}`);
  assert.equal(res.stderr, "", `Hook ${path.basename(scriptPath)} emitted unexpected stderr: ${res.stderr}`);
  const out = (res.stdout || "").trim();
  return out ? JSON.parse(out) : {};
}

function makeMediumSource(tag, lines = 140) {
  return (
    Array.from(
      { length: lines },
      (_, i) => `export const ${tag}_${i + 1} = "token_delta_payload_${String(i + 1).padStart(4, "0")}_abcdef";`
    ).join("\n") + "\n"
  );
}

function writeJsonl(filePath, records) {
  fs.writeFileSync(filePath, records.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
}

test("v1.15.4-1: readDedupMaxDeltaTokens config defaults, env override, disable=0, doctor JSON & size cap", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1154-cfg-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");
  const cfgPath = path.join(tmpDir, "config.json");

  resetConfigCache();
  const defSnap = getConfigSnapshot({ configPath: cfgPath, env: {} });
  assert.equal(defSnap.values.readDedupMaxDeltaTokens, 50000);
  const defLines = formatEffectiveConfigLines(defSnap);
  assert.ok(
    defLines.some((l) => l.includes("Read dedup") && l.includes("maxDeltaTokens=50000")),
    `Expected maxDeltaTokens=50000 in formatEffectiveConfigLines:\n${defLines.join("\n")}`
  );

  const envOffSnap = getConfigSnapshot({
    configPath: cfgPath,
    env: { AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS: "0" }
  });
  assert.equal(envOffSnap.values.readDedupMaxDeltaTokens, 0);
  const offLines = formatEffectiveConfigLines(envOffSnap);
  assert.ok(offLines.some((l) => l.includes("Read dedup") && l.includes("maxDeltaTokens=off")));

  const envCustomSnap = getConfigSnapshot({
    configPath: cfgPath,
    env: { AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS: "75000" }
  });
  assert.equal(envCustomSnap.values.readDedupMaxDeltaTokens, 75000);

  // config.json override + upper clamping (> 2,000,000 -> 2,000,000)
  fs.writeFileSync(cfgPath, JSON.stringify({ readDedupMaxDeltaTokens: 64000 }), "utf8");
  resetConfigCache();
  const fileCfgSnap = getConfigSnapshot({ configPath: cfgPath, env: {} });
  assert.equal(fileCfgSnap.values.readDedupMaxDeltaTokens, 64000);
  assert.equal(fileCfgSnap.sources.readDedupMaxDeltaTokens, "config");

  const clampSnap = getConfigSnapshot({
    configPath: cfgPath,
    env: { AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS: "9999999" }
  });
  assert.equal(clampSnap.values.readDedupMaxDeltaTokens, 2000000);
  fs.rmSync(cfgPath, { force: true });
  resetConfigCache();

  const store = new ContextModeStore({ dbPath });
  store.open();
  const prevCfgEnv = process.env.AGY_DART_CONFIG_PATH;
  const prevTokEnv = process.env.AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  delete process.env.AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS;
  resetConfigCache();
  try {
    const tools = createTools({ store, getSessionId: () => "s-doc", getCwd: () => tmpDir });
    const doctorOut = await tools.ctx_doctor({ cwd: tmpDir });
    assert.deepEqual(doctorOut.readDedup, {
      enabled: true,
      minBytes: 4096,
      maxSteps: 40,
      maxTurns: 12,
      maxDeltaTokens: 50000
    });
    assert.ok(
      Buffer.byteLength(JSON.stringify(doctorOut), "utf8") <= 8400,
      "ctx_doctor serialized payload must remain strictly <= 8400 bytes"
    );
  } finally {
    if (prevCfgEnv === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfgEnv;
    if (prevTokEnv === undefined) delete process.env.AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS;
    else process.env.AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS = prevTokEnv;
    resetConfigCache();
    store.close();
  }
});

test("v1.15.4-2: legacy v155 DB upgrades cleanly to v156 adding read_context_tokens and warm open skips DDL", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1154-schema-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");

  // Bootstrap current DB, then downgrade file_reads table + user_version to simulate legacy v155
  const initStore = new ContextModeStore({ dbPath });
  initStore.open();
  const legacyFilePath = path.join(tmpDir, "legacy.js");
  const normLegacyPath = initStore._normalizeTrackPath(legacyFilePath);
  initStore.close();

  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("DROP TABLE file_reads;");
  rawDb.exec(`
    CREATE TABLE file_reads (
      session_id TEXT NOT NULL,
      file_path TEXT NOT NULL,
      start_line INTEGER NOT NULL,
      end_line INTEGER NOT NULL,
      mtime_ms REAL NOT NULL,
      file_size INTEGER NOT NULL,
      ctime_ms REAL,
      ino TEXT,
      byte_est INTEGER NOT NULL DEFAULT 0,
      read_ts INTEGER NOT NULL,
      bypass_armed INTEGER NOT NULL DEFAULT 0,
      read_step INTEGER,
      read_turn_seq INTEGER,
      PRIMARY KEY (session_id, file_path, start_line, end_line)
    );
    PRAGMA user_version = 155;
  `);
  rawDb
    .prepare(
      "INSERT INTO file_reads (session_id, file_path, start_line, end_line, mtime_ms, file_size, byte_est, read_ts, bypass_armed, read_step, read_turn_seq) VALUES (?, ?, 1, -1, 1000, 6000, 6000, ?, 0, 5, 2)"
    )
    .run("s-legacy", normLegacyPath, Date.now());
  rawDb.close();

  const upgraded = new ContextModeStore({ dbPath });
  upgraded.open();
  const cols = upgraded.db.prepare("PRAGMA table_info(file_reads)").all();
  assert.ok(cols.some((c) => c.name === "read_context_tokens"), "v155 upgrade must add read_context_tokens column");
  assert.equal(Number(upgraded.db.prepare("PRAGMA user_version").get().user_version), CURRENT_SCHEMA_USER_VERSION);
  assert.equal(CURRENT_SCHEMA_USER_VERSION, 156);

  // Legacy NULL read_context_tokens row still matches dedup without crashing even when currentContextTokens is huge
  const dup = upgraded.findDuplicateRead({
    sessionId: "s-legacy",
    filePath: legacyFilePath,
    mtimeMs: 1000,
    fileSize: 6000,
    currentContextTokens: 200000,
    maxDeltaTokens: 50000
  });
  assert.ok(dup, "Legacy row with NULL read_context_tokens must still match until step/turn/age decay");
  assert.equal(dup.read_context_tokens, null);
  upgraded.close();

  // Warm open at v156 must skip DDL completely
  const warm = new ContextModeStore({ dbPath, hookMode: true });
  let ddlBlocksRun = 0;
  const origRetry = warm._withBusyRetry.bind(warm);
  warm._withBusyRetry = (fn, maxAttempts) => {
    ddlBlocksRun += 1;
    return origRetry(fn, maxAttempts);
  };
  warm.open();
  assert.equal(ddlBlocksRun, 0, "Warm open at CURRENT_SCHEMA_USER_VERSION=156 must skip DDL");
  warm.close();
});

test("v1.15.4-3: exact delta boundary (50000 deny vs 50001 allow), bypass_armed telemetry, negative drift safety & disable=0", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1154-bounds-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");
  const srcFile = path.join(tmpDir, "module.js");
  fs.writeFileSync(srcFile, makeMediumSource("mod"), "utf8");

  const conv = "conv-tok-bounds";
  // 1. Initial read at 30,000 tokens
  assert.equal(
    runHook(PRE_HOOK, { conversationId: conv, contextTokens: 30000, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: srcFile } } }, dbPath).decision,
    "allow"
  );

  // 2. Exact boundary delta = 50,000 (80,000 - 30,000 === 50,000) -> still Strike 1 deny
  const at50k = runHook(
    PRE_HOOK,
    { conversationId: conv, contextTokens: 80000, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: srcFile } } },
    dbPath
  );
  assert.equal(at50k.decision, "deny", "At delta === 50000, read-dedup must remain active");

  // 3. Strike 2 bypass at 90,000 (even past 50k delta, bypass_armed=1 must still match & record dedup_bypass!)
  const strike2 = runHook(
    PRE_HOOK,
    { conversationId: conv, contextTokens: 90000, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: srcFile } } },
    dbPath
  );
  assert.equal(strike2.decision, "allow", "Armed 2-strike bypass must succeed and re-anchor read_context_tokens=90000");

  const store = new ContextModeStore({ dbPath });
  store.open();
  const bypassEvent = store.db
    .prepare("SELECT kind, key FROM events WHERE key = 'dedup_bypass' ORDER BY seq DESC LIMIT 1")
    .get();
  assert.ok(bypassEvent, "Armed 2-strike bypass must still emit dedup_bypass telemetry");
  const rowAfterBypass = store.db
    .prepare("SELECT read_context_tokens, bypass_armed FROM file_reads WHERE session_id = ?")
    .get(conv);
  assert.equal(rowAfterBypass.read_context_tokens, 90000);
  assert.equal(rowAfterBypass.bypass_armed, 0);
  store.close();

  // 4. Minor negative drift (90,000 -> 86,000, e.g. model switch / stripped thinking) must NOT falsely expire dedup
  const driftDeny = runHook(
    PRE_HOOK,
    { conversationId: conv, contextTokens: 86000, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: srcFile } } },
    dbPath
  );
  assert.equal(driftDeny.decision, "deny", "Minor negative token drift must not falsely expire read-dedup");

  // Re-anchor cleanly via a second session to verify clean 50,001 expiry without bypass_armed
  const convExp = "conv-tok-expire";
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convExp, contextTokens: 30000, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: srcFile } } }, dbPath).decision,
    "allow"
  );
  const at50001 = runHook(
    PRE_HOOK,
    { conversationId: convExp, contextTokens: 80001, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: srcFile } } },
    dbPath
  );
  assert.equal(at50001.decision, "allow", "At delta === 50001 (> 50000), read-dedup must auto-expire and allow immediately");

  // 5. AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS=0 disables token-delta decay
  const convOff = "conv-tok-off";
  const offEnv = { AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS: "0" };
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convOff, contextTokens: 20000, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: srcFile } } }, dbPath, offEnv).decision,
    "allow"
  );
  const offDeny = runHook(
    PRE_HOOK,
    { conversationId: convOff, contextTokens: 180000, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: srcFile } } },
    dbPath,
    offEnv
  );
  assert.equal(offDeny.decision, "deny", "readDedupMaxDeltaTokens=0 must disable token-delta expiration");
});

test("v1.15.4-4: Turn-0 PreInvocation backfill anchors Turn-0 reads without falsely resetting older rows", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1154-turn0-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");
  const txPath = path.join(tmpDir, "transcript.jsonl");
  const fileA = path.join(tmpDir, "turn0.js");
  const fileOld = path.join(tmpDir, "ancient.js");
  fs.writeFileSync(fileA, makeMediumSource("turn0"), "utf8");
  fs.writeFileSync(fileOld, makeMediumSource("ancient"), "utf8");

  const conv = "conv-turn0-backfill";
  // Turn 0: transcript has only USER_INPUT (no PLANNER_RESPONSE usage yet)
  writeJsonl(txPath, [{ type: "USER_INPUT", step_index: 0, content: "inspect turn0.js" }]);
  runHook(PRE_INV_HOOK, { conversationId: conv, cwd: tmpDir, transcriptPath: txPath, lastUserInput: "inspect turn0.js", invocationNum: 0 }, dbPath);

  // Turn 0 read_file -> records read_context_tokens = NULL (0 cache-analyzer import on Antigravity allow path)
  assert.equal(
    runHook(PRE_HOOK, { conversationId: conv, stepIdx: 1, cwd: tmpDir, transcriptPath: txPath, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );

  // Also seed an ancient legacy row (read_turn_seq = 0, read_context_tokens = NULL) after advancing turns
  const store = new ContextModeStore({ dbPath });
  store.open();
  const turn0RowBefore = store.db
    .prepare("SELECT read_turn_seq, read_context_tokens FROM file_reads WHERE session_id = ?")
    .get(conv);
  assert.equal(turn0RowBefore.read_turn_seq, 1);
  assert.equal(turn0RowBefore.read_context_tokens, null);
  store.close();

  // Turn 0 continuation PreInvocation #2: PLANNER_RESPONSE #1 arrives at 28,000 tokens -> backfills fileA!
  writeJsonl(txPath, [
    { type: "USER_INPUT", step_index: 0, content: "inspect turn0.js" },
    { type: "PLANNER_RESPONSE", step_index: 1, model: "claude-sonnet-4-6", usage: { input_tokens: 28000, output_tokens: 120 } }
  ]);
  runHook(PRE_INV_HOOK, { conversationId: conv, cwd: tmpDir, transcriptPath: txPath, lastUserInput: "inspect turn0.js", invocationNum: 1 }, dbPath);

  const store2 = new ContextModeStore({ dbPath });
  store2.open();
  const turn0RowAfter = store2.db
    .prepare("SELECT read_turn_seq, read_context_tokens FROM file_reads WHERE session_id = ?")
    .get(conv);
  assert.equal(turn0RowAfter.read_context_tokens, 28000, "PreInvocation #2 must backfill Turn-0 read_context_tokens=28000");
  assert.equal(store2.getConversationContextTokens(conv), 28000);

  // Insert an old legacy row at read_turn_seq = 0 (now 3 turns behind after next PreInvocation -> turnSeq 3)
  const stOld = fs.statSync(fileOld);
  store2.recordFileRead({
    sessionId: conv,
    filePath: fileOld,
    mtimeMs: stOld.mtimeMs,
    fileSize: stOld.size,
    ctimeMs: stOld.ctimeMs,
    ino: stOld.ino,
    byteEst: stOld.size,
    stepIdx: 0,
    turnSeq: 0,
    contextTokens: null
  });
  store2.close();

  // Next PreInvocation (turnSeq becomes 3, backfillMinTurnSeq = 2): context grows to 82,000 (+54k over 28k)
  writeJsonl(txPath, [
    { type: "USER_INPUT", step_index: 0, content: "inspect turn0.js" },
    { type: "PLANNER_RESPONSE", step_index: 1, model: "claude-sonnet-4-6", usage: { input_tokens: 28000, output_tokens: 120 } },
    { type: "PLANNER_RESPONSE", step_index: 4, model: "claude-sonnet-4-6", usage: { input_tokens: 82000, output_tokens: 300 } }
  ]);
  runHook(PRE_INV_HOOK, { conversationId: conv, cwd: tmpDir, transcriptPath: txPath, lastUserInput: "continue", invocationNum: 0 }, dbPath);

  const store3 = new ContextModeStore({ dbPath });
  store3.open();
  const ancientRow = store3.db
    .prepare("SELECT read_context_tokens FROM file_reads WHERE session_id = ? AND file_path = ?")
    .get(conv, store3._normalizeTrackPath(fileOld));
  assert.equal(ancientRow.read_context_tokens, null, "Older NULL row (read_turn_seq < currentTurnSeq - 1) must NOT be falsely reset");
  store3.close();

  // Re-reading fileA now (82,000 - 28,000 = 54,000 > 50,000) auto-expires immediately on fast path
  assert.equal(
    runHook(PRE_HOOK, { conversationId: conv, stepIdx: 5, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow",
    "Backfilled Turn-0 read must auto-expire once context grows >50k"
  );
});

test("v1.15.4-5: compaction boundaries (/compact without shrink, explicit_compaction_step, step_rollback, ctx_resume) never poison post-compaction baselines", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1154-compact-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");
  const fileA = path.join(tmpDir, "comp.js");
  fs.writeFileSync(fileA, makeMediumSource("comp"), "utf8");

  // (a) Small /compact (no detectContextShrink) must clear pre-compact tokens AND resume tracking on subsequent turns
  const convA = "conv-small-compact";
  const txA = path.join(tmpDir, "tx-a.jsonl");
  writeJsonl(txA, [
    { type: "PLANNER_RESPONSE", step_index: 1, model: "claude-sonnet-4-6", usage: { input_tokens: 9000, output_tokens: 100 } },
    { type: "USER_INPUT", step_index: 2, content: "/compact" }
  ]);
  const stateAtCompact = extractTranscriptReadState([
    { type: "PLANNER_RESPONSE", step_index: 1, model: "claude-sonnet-4-6", usage: { input_tokens: 9000, output_tokens: 100 } },
    { type: "USER_INPUT", step_index: 2, content: "/compact" }
  ]);
  assert.equal(stateAtCompact.compactionEvent?.kind, "slash_compact");
  assert.equal(stateAtCompact.latestContextTokens, 0, "slash_compact must reset latestContextTokens to 0 until post-compact response");

  // Subsequent normal turn after small /compact (no shrink event, so latestCompactionEvent stays slash_compact in tail)
  writeJsonl(txA, [
    { type: "PLANNER_RESPONSE", step_index: 1, model: "claude-sonnet-4-6", usage: { input_tokens: 9000, output_tokens: 100 } },
    { type: "USER_INPUT", step_index: 2, content: "/compact" },
    { type: "PLANNER_RESPONSE", step_index: 3, model: "claude-sonnet-4-6", usage: { input_tokens: 11000, output_tokens: 100 } }
  ]);
  runHook(PRE_INV_HOOK, { conversationId: convA, cwd: tmpDir, transcriptPath: txA, lastUserInput: "keep going", invocationNum: 0 }, dbPath);
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convA, stepIdx: 4, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );
  // Context grows to 65,000 (+54k over 11k) while /compact is still in tail
  writeJsonl(txA, [
    { type: "PLANNER_RESPONSE", step_index: 1, model: "claude-sonnet-4-6", usage: { input_tokens: 9000, output_tokens: 100 } },
    { type: "USER_INPUT", step_index: 2, content: "/compact" },
    { type: "PLANNER_RESPONSE", step_index: 3, model: "claude-sonnet-4-6", usage: { input_tokens: 11000, output_tokens: 100 } },
    { type: "PLANNER_RESPONSE", step_index: 5, model: "claude-sonnet-4-6", usage: { input_tokens: 65000, output_tokens: 200 } }
  ]);
  runHook(PRE_INV_HOOK, { conversationId: convA, cwd: tmpDir, transcriptPath: txA, lastUserInput: "next", invocationNum: 0 }, dbPath);
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convA, stepIdx: 6, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow",
    "Token tracking must NOT stay permanently disabled after a non-shrinking /compact"
  );

  // (b) explicit_compaction_step (with explicit step_index, no subsequent PLANNER_RESPONSE yet) clears stale 150k conv_ctx_tokens
  const convB = "conv-explicit-compact";
  const txB = path.join(tmpDir, "tx-b.jsonl");
  writeJsonl(txB, [
    { type: "PLANNER_RESPONSE", step_index: 5, model: "claude-sonnet-4-6", usage: { input_tokens: 150000, output_tokens: 200 } }
  ]);
  runHook(PRE_INV_HOOK, { conversationId: convB, cwd: tmpDir, transcriptPath: txB, lastUserInput: "work", invocationNum: 0 }, dbPath);
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convB, stepIdx: 6, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );
  // Explicit compaction checkpoint appended before next PLANNER_RESPONSE
  writeJsonl(txB, [
    { type: "PLANNER_RESPONSE", step_index: 5, model: "claude-sonnet-4-6", usage: { input_tokens: 150000, output_tokens: 200 } },
    { type: "CONTEXT_COMPACTION", step_index: 7, content: "Conversation compacted." }
  ]);
  runHook(PRE_INV_HOOK, { conversationId: convB, cwd: tmpDir, transcriptPath: txB, lastUserInput: "continue", invocationNum: 0 }, dbPath);
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convB, stepIdx: 8, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );
  const store = new ContextModeStore({ dbPath });
  store.open();
  assert.equal(store.getConversationContextTokens(convB), 0, "explicit_compaction_step must clear stale pre-compact 150k conv_ctx_tokens");
  const rowB = store.db.prepare("SELECT read_context_tokens FROM file_reads WHERE session_id = ?").get(convB);
  assert.equal(rowB.read_context_tokens, null, "Post-compaction read before next PLANNER_RESPONSE must NOT inherit stale 150k baseline");

  // (c) step_rollback inside PreToolUse resets local & DB conv_ctx_tokens before 1b writes new row
  const convC = "conv-step-rb";
  store.setConversationContextTokens(convC, 140000);
  store.close();
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convC, stepIdx: 50, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );
  // Force slow path via step rollback (stepIdx 10 < 50)
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convC, stepIdx: 10, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );
  const storeC = new ContextModeStore({ dbPath });
  storeC.open();
  const rowC = storeC.db.prepare("SELECT read_context_tokens FROM file_reads WHERE session_id = ?").get(convC);
  assert.equal(rowC.read_context_tokens, null, "step_rollback must clear local convCtxTokens before 1b writes post-rollback read");
  assert.equal(storeC.getConversationContextTokens(convC), 0);

  // (d) ctx_resume via PostToolUse clears conv_ctx_tokens alongside file_reads
  const convD = "conv-ctx-resume";
  storeC.setConversationContextTokens(convD, 120000);
  storeC.close();
  runHook(
    POST_HOOK,
    { conversationId: convD, cwd: tmpDir, toolCall: { name: "call_mcp_tool", args: { ServerName: "agy-dart_context", ToolName: "ctx_resume", Arguments: {} } } },
    dbPath
  );
  const storeD = new ContextModeStore({ dbPath });
  storeD.open();
  assert.equal(storeD.getConversationContextTokens(convD), 0, "ctx_resume must clear conv_ctx_tokens");
  storeD.close();
});

test("v1.15.4-6: slow-path per-row token expiry (Antigravity & Claude Code assistant + isSidechain isolation)", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1154-slowpath-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");
  const fileA = path.join(tmpDir, "old_file.js");
  const fileB = path.join(tmpDir, "fresh_file.js");
  fs.writeFileSync(fileA, makeMediumSource("oldf"), "utf8");
  fs.writeFileSync(fileB, makeMediumSource("freshf"), "utf8");

  // Part 1: Antigravity slow-path refresh without PreInvocation — per-row expiry keeps newer file deduplicated
  const convAgy = "conv-slow-agy";
  const txAgy = path.join(tmpDir, "agy-tx.jsonl");
  const store = new ContextModeStore({ dbPath });
  store.open();
  store.setConversationContextTokens(convAgy, 30000);
  store.close();
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convAgy, stepIdx: 1, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );
  const store2 = new ContextModeStore({ dbPath });
  store2.open();
  store2.setConversationContextTokens(convAgy, 60000);
  store2.close();
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convAgy, stepIdx: 2, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileB } } }, dbPath).decision,
    "allow"
  );

  // Transcript grows to 85,000 without calling PreInvocation (DB still has 60,000)
  writeJsonl(txAgy, [
    { type: "PLANNER_RESPONSE", step_index: 1, model: "claude-sonnet-4-6", usage: { input_tokens: 30000, output_tokens: 100 } },
    { type: "PLANNER_RESPONSE", step_index: 2, model: "claude-sonnet-4-6", usage: { input_tokens: 60000, output_tokens: 100 } },
    { type: "PLANNER_RESPONSE", step_index: 3, model: "claude-sonnet-4-6", usage: { input_tokens: 85000, output_tokens: 150 } }
  ]);
  // Re-reading fileA hits slow path (60k - 30k <= 50k on fast path, then slow path sees 85k -> 55k > 50k -> ALLOW!)
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convAgy, stepIdx: 4, cwd: tmpDir, transcriptPath: txAgy, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow",
    "Slow path transcript refresh must expire stale fileA (85k - 30k = 55k > 50k)"
  );
  // Re-reading fileB (85k - 60k = 25k <= 50k) must STILL deny Strike 1 (per-row expiry, NOT full session wipe)
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convAgy, stepIdx: 5, cwd: tmpDir, transcriptPath: txAgy, toolCall: { name: "read_file", args: { Path: fileB } } }, dbPath).decision,
    "deny",
    "Per-row token expiry on fileA must preserve dedup for fresher fileB (85k - 60k = 25k <= 50k)"
  );

  // Part 2: Claude Code `Read` bridge + `type: "assistant"` (`message.usage`) + `isSidechain: true` isolation
  const convClaude = "conv-claude-tok";
  const txClaude = path.join(tmpDir, "claude-tx.jsonl");
  writeJsonl(txClaude, [
    {
      type: "assistant",
      message: { usage: { input_tokens: 1000, cache_read_input_tokens: 25000, cache_creation_input_tokens: 4000, output_tokens: 80 } }
    },
    {
      type: "assistant",
      isSidechain: true,
      message: { usage: { input_tokens: 99999, output_tokens: 50 } }
    }
  ]);
  const claudeState = inspectTranscriptReadState(txClaude);
  assert.equal(claudeState.latestContextTokens, 30000, "Claude sidechain usage must not overwrite primary assistant contextTokens");

  // Read #1 via Claude Code bridge (PreToolUse + PostToolUse confirmation)
  const cPre1 = runHook(
    PRE_HOOK,
    { hook_event_name: "PreToolUse", session_id: convClaude, cwd: tmpDir, transcript_path: txClaude, tool_name: "Read", tool_use_id: "tu_1", tool_input: { file_path: fileA } },
    dbPath
  );
  assert.notEqual(cPre1.hookSpecificOutput?.permissionDecision, "deny");
  runHook(
    POST_HOOK,
    { hook_event_name: "PostToolUse", session_id: convClaude, cwd: tmpDir, transcript_path: txClaude, tool_name: "Read", tool_use_id: "tu_1", tool_input: { file_path: fileA }, tool_response: "ok" },
    dbPath
  );

  // Read #2 at same 30,000 -> Claude Code dedup denies Strike 1
  const cPre2 = runHook(
    PRE_HOOK,
    { hook_event_name: "PreToolUse", session_id: convClaude, cwd: tmpDir, transcript_path: txClaude, tool_name: "Read", tool_use_id: "tu_2", tool_input: { file_path: fileA } },
    dbPath
  );
  assert.equal(cPre2.hookSpecificOutput?.permissionDecision, "deny", "Claude Read unchanged at same token count must deny Strike 1");

  // Confirm with a fresh fileB at 30,000, then grow Claude transcript to 85,000 primary (+ trailing sidechain 12,000)
  runHook(
    PRE_HOOK,
    { hook_event_name: "PreToolUse", session_id: convClaude, cwd: tmpDir, transcript_path: txClaude, tool_name: "Read", tool_use_id: "tu_3", tool_input: { file_path: fileB } },
    dbPath
  );
  runHook(
    POST_HOOK,
    { hook_event_name: "PostToolUse", session_id: convClaude, cwd: tmpDir, transcript_path: txClaude, tool_name: "Read", tool_use_id: "tu_3", tool_input: { file_path: fileB }, tool_response: "ok" },
    dbPath
  );
  writeJsonl(txClaude, [
    {
      type: "assistant",
      message: { usage: { input_tokens: 1000, cache_read_input_tokens: 25000, cache_creation_input_tokens: 4000, output_tokens: 80 } }
    },
    {
      type: "assistant",
      message: { usage: { input_tokens: 5000, cache_read_input_tokens: 75000, cache_creation_input_tokens: 5000, output_tokens: 120 } }
    },
    {
      type: "assistant",
      isSidechain: true,
      message: { usage: { input_tokens: 12000, output_tokens: 30 } }
    }
  ]);
  const cPre4 = runHook(
    PRE_HOOK,
    { hook_event_name: "PreToolUse", session_id: convClaude, cwd: tmpDir, transcript_path: txClaude, tool_name: "Read", tool_use_id: "tu_4", tool_input: { file_path: fileB } },
    dbPath
  );
  assert.notEqual(
    cPre4.hookSpecificOutput?.permissionDecision,
    "deny",
    "Claude Read must auto-expire when primary assistant tokens grow by >50k (ignoring trailing sidechain)"
  );
});

test("v1.15.4-7: updateSessionContextTokens preserves 0-SQLite discipline when requireExistingDb=true", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1154-0sqlite-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "missing.db");
  const cfgPath = path.join(tmpDir, "missing-cfg.json");
  const smallFile = path.join(tmpDir, "small.js");
  fs.writeFileSync(smallFile, "export const x = 1;\n", "utf8");

  const prevDbEnv = process.env.AGY_DART_DB_PATH;
  const prevCfgEnv = process.env.AGY_DART_CONFIG_PATH;
  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  resetConfigCache();
  try {
    // Even if store class isn't loaded yet or DB does not exist, requireExistingDb: true MUST NOT create DB
    assert.equal(updateSessionContextTokens("s-empty", 45000, { requireExistingDb: true }), 0);
    assert.equal(fs.existsSync(dbPath), false, "requireExistingDb=true must preserve 0-SQLite discipline");

    // Trigger a real >4KB read via evaluatePreToolPayload so DB is created and store class is loaded
    const bigFile = path.join(tmpDir, "big.js");
    fs.writeFileSync(bigFile, makeMediumSource("big"), "utf8");
    const res = await evaluatePreToolPayload({
      conversationId: "s-live",
      cwd: tmpDir,
      toolCall: { name: "read_file", args: { Path: bigFile } }
    });
    assert.equal(res.verdict.decision, "allow");
    assert.equal(fs.existsSync(dbPath), true);

    assert.equal(updateSessionContextTokens("s-live", 45000, { requireExistingDb: true, backfillMinTurnSeq: 0 }), 45000);
    assert.equal(updateSessionContextTokens("s-live", true), 0, "Boolean must not coerce to 1 token");
    assert.equal(updateSessionContextTokens("", 45000), 0);

    const store = new ContextModeStore({ dbPath });
    store.open();
    assert.equal(store.getConversationContextTokens("s-live"), 45000);
    const row = store.db.prepare("SELECT read_context_tokens FROM file_reads WHERE session_id = ?").get("s-live");
    assert.equal(row.read_context_tokens, 45000, "backfillMinTurnSeq=0 must backfill NULL row");
    store.close();
  } finally {
    if (prevDbEnv === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDbEnv;
    if (prevCfgEnv === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfgEnv;
    resetConfigCache();
  }
});

test("v1.15.4-8: parallel out-of-order stepIdx across files or non-overlapping slices MUST NOT wipe session reads or conv_ctx_tokens", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1154-parallel-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");
  const fileA = path.join(tmpDir, "par_a.js");
  const fileB = path.join(tmpDir, "par_b.js");
  fs.writeFileSync(fileA, makeMediumSource("para", 160), "utf8");
  fs.writeFileSync(fileB, makeMediumSource("parb", 160), "utf8");

  const conv = "conv-par-step-race";
  const store = new ContextModeStore({ dbPath });
  store.open();
  store.setConversationContextTokens(conv, 42000);
  store.close();

  // Simulate parallel read_file(fileB, stepIdx=11) completing before read_file(fileA, stepIdx=10)
  assert.equal(
    runHook(PRE_HOOK, { conversationId: conv, stepIdx: 11, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileB } } }, dbPath).decision,
    "allow"
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: conv, stepIdx: 10, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );

  // Neither fileB's dedup entry nor conv_ctx_tokens may be wiped by fileA @ stepIdx=10!
  const store2 = new ContextModeStore({ dbPath });
  store2.open();
  assert.equal(store2.getConversationContextTokens(conv), 42000, "Out-of-order parallel fileA@10 must NOT clear conv_ctx_tokens");
  store2.close();
  assert.equal(
    runHook(PRE_HOOK, { conversationId: conv, stepIdx: 12, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileB } } }, dbPath).decision,
    "deny",
    "fileB@11 must remain deduplicated after parallel fileA@10"
  );

  // Parallel non-overlapping slices of the SAME file (lines 81-160 @ stepIdx=21 before lines 1-80 @ stepIdx=20)
  const convSlice = "conv-par-slice-race";
  const store3 = new ContextModeStore({ dbPath });
  store3.open();
  store3.setConversationContextTokens(convSlice, 55000);
  store3.close();
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convSlice, stepIdx: 21, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA, StartLine: 81, EndLine: 160 } } }, dbPath).decision,
    "allow"
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convSlice, stepIdx: 20, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA, StartLine: 1, EndLine: 80 } } }, dbPath).decision,
    "allow"
  );
  const store4 = new ContextModeStore({ dbPath });
  store4.open();
  assert.equal(store4.getConversationContextTokens(convSlice), 55000, "Non-overlapping same-file parallel slices must NOT clear conv_ctx_tokens");
  store4.close();
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convSlice, stepIdx: 22, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA, StartLine: 81, EndLine: 160 } } }, dbPath).decision,
    "deny",
    "Non-overlapping slice 81-160@21 must stay deduplicated after parallel 1-80@20"
  );
});

test("v1.15.4-9: pruneByTtl cleans expired conv_ctx_tokens/ctx_tx_stat keys and diagnostics.html renders maxDeltaTokens", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1154-prune-ui-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");

  // Part 1: pruneByTtl removes expired conv_ctx_tokens:* and ctx_tx_stat:* while keeping fresh ones
  const store = new ContextModeStore({ dbPath });
  store.open();
  const staleTs = Date.now() - 10 * 24 * 3600 * 1000;
  const freshTs = Date.now();
  const upsert = store.db.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  );
  upsert.run("conv_ctx_tokens:stale-sess", JSON.stringify({ v: "45000", ts: staleTs }));
  upsert.run("ctx_tx_stat:stale-sess", JSON.stringify({ v: "123:456:/tmp/tx", ts: staleTs }));
  upsert.run("conv_ctx_tokens:fresh-sess", JSON.stringify({ v: "62000", ts: freshTs }));
  upsert.run("ctx_tx_stat:fresh-sess", JSON.stringify({ v: "999:888:/tmp/tx2", ts: freshTs }));
  store.pruneByTtl({ maxAgeDays: 1 });
  assert.equal(store.getMeta("conv_ctx_tokens:stale-sess", null), null, "Expired conv_ctx_tokens must be pruned by pruneByTtl");
  assert.equal(store.getMeta("ctx_tx_stat:stale-sess", null), null, "Expired ctx_tx_stat must be pruned by pruneByTtl");
  assert.equal(store.getConversationContextTokens("fresh-sess"), 62000, "Fresh conv_ctx_tokens must survive pruneByTtl");
  assert.ok(store.getMeta("ctx_tx_stat:fresh-sess", null), "Fresh ctx_tx_stat must survive pruneByTtl");
  store.close();

  // Part 2: diagnostics.html VM renders both ` / 50,000 tok` and ` / tok off` in renderDoctor
  const html = fs.readFileSync(path.join(ROOT, "context", "ui", "diagnostics.html"), "utf8");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "diagnostics.html must contain inline script");

  const makeNode = (tag) => {
    const node = {
      tagName: String(tag || "div").toUpperCase(),
      className: "",
      textContent: "",
      children: [],
      style: { setProperty() {} },
      setAttribute() {},
      addEventListener() {},
      appendChild(c) {
        this.children.push(c);
        return c;
      },
      getBoundingClientRect() {
        return { height: 240 };
      }
    };
    Object.defineProperty(node, "firstChild", { get: () => node.children[0] || null });
    node.removeChild = (c) => {
      const idx = node.children.indexOf(c);
      if (idx >= 0) node.children.splice(idx, 1);
    };
    return node;
  };
  const collectText = (n) => [n.textContent || "", ...(n.children || []).map(collectText)].filter(Boolean).join(" ");

  const rootEl = makeNode("div");
  const docEl = makeNode("html");
  docEl.dataset = {};
  const listeners = new Map();
  const mockParent = { postMessage() {} };
  const ctx = vm.createContext({
    window: {
      parent: mockParent,
      addEventListener(evt, fn) {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      removeEventListener() {}
    },
    document: {
      documentElement: docEl,
      getElementById: (id) => (id === "root" ? rootEl : null),
      createElement: (tag) => makeNode(tag)
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: (fn) => {
      fn();
      return 1;
    },
    setTimeout: () => 1,
    clearTimeout() {},
    Map,
    Set,
    Promise,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Math,
    JSON,
    Error,
    RegExp
  });
  vm.runInContext(scriptMatch[1], ctx);

  const sendDoctor = (maxDeltaTokens) => {
    for (const fn of listeners.get("message") || []) {
      fn({
        source: mockParent,
        data: {
          jsonrpc: "2.0",
          method: "ui/notifications/tool-result",
          params: {
            structuredContent: {
              kind: "ctx_doctor",
              doctor: { status: "HEALTHY", allOk: true, dbSizeBytes: 4096, walSizeBytes: 0, totalSources: 1, totalEvents: 1, totalChunksIndexed: 1 },
              features: { cliFilterEnabled: true, readDedupEnabled: true },
              readGuard: { mode: "soft", sourceCutoffBytes: 46080, sourceCutoffSource: "default" },
              readDedup: { enabled: true, minBytes: 4096, maxSteps: 40, maxTurns: 12, maxDeltaTokens },
              safetyMonitor: { status: "ok", severity: "none" },
              config: { loaded: false, overrides: {} },
              projectFilters: { exists: false },
              runtimes: { node: process.version, platform: process.platform, arch: process.arch }
            }
          }
        }
      });
    }
  };

  sendDoctor(50000);
  await new Promise((r) => setImmediate(r));
  const txt50k = collectText(rootEl);
  assert.ok(txt50k.includes("max 40 steps / 12 turns / 50,000 tok"), `Expected 50,000 tok in doctor UI, got:\n${txt50k}`);

  sendDoctor(0);
  await new Promise((r) => setImmediate(r));
  const txtOff = collectText(rootEl);
  assert.ok(txtOff.includes("max 40 steps / 12 turns / tok off"), `Expected tok off in doctor UI, got:\n${txtOff}`);
});

test("#46: Swarm round trip preserves read and diff caches until an actual primary compact", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-swarm-"));
  let db;
  t.after(() => {
    db?.close();
    fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
  });
  const dbPath = path.join(cwd, "context.db");
  const transcriptPath = path.join(cwd, "transcript.jsonl");
  const file = path.join(cwd, "sample.js");
  const body = makeMediumSource("swarm", 180);
  fs.writeFileSync(file, body);
  const conversationId = "swarm-read-cache";
  const payload = { cwd, conversationId, transcriptPath };
  const env = { AGY_DART_ENABLE_DIFF_READ: "1", AGY_DART_WATCHDOG_ENABLED: "0" };
  const rows = [{ type: "PLANNER_RESPONSE", step_index: 1, model: "gemini-4-neon", input_tokens: 260000 }];
  writeJsonl(transcriptPath, rows);
  const read = runHook(PRE_HOOK, {
    ...payload, stepIdx: 1, toolCall: { name: "read_file", args: { Path: file } }
  }, dbPath, env);
  assert.equal(read.decision, "allow");
  db = new DatabaseSync(dbPath, { readOnly: true });
  const counts = () => ["file_reads", "file_snapshots"].map(table =>
    db.prepare("SELECT COUNT(*) AS n FROM " + table + " WHERE session_id = ?").get(conversationId).n);
  const advance = (step) => {
    rows.push({ step_index: rows.length + 1, ...step });
    writeJsonl(transcriptPath, rows);
    runHook(PRE_INV_HOOK, { ...payload, invocationNum: rows.length - 1 }, dbPath, env);
    return counts();
  };
  assert.deepEqual(counts(), [1, 1]);
  assert.deepEqual(advance({ type: "PLANNER_RESPONSE", model: "gemini-4-helium", isSwarmWorker: true, input_tokens: 470000 }), [1, 1]);
  assert.deepEqual(advance({ type: "PLANNER_RESPONSE", model: "gemini-4-neon", input_tokens: 262000 }), [1, 1]);
  // A large output pushes the earlier primary turn outside the first 128 KiB.
  rows.push(
    { type: "GENERIC", step_index: 4, content: "x".repeat(150000) },
    { type: "PLANNER_RESPONSE", step_index: 5, subagent_id: "worker-a", input_tokens: 32000 }
  );
  assert.deepEqual(advance({ type: "PLANNER_RESPONSE", isSwarmWorker: true, input_tokens: 16000 }), [1, 1]);
  rows.push({ type: "PLANNER_RESPONSE", step_index: 7, input_tokens: 264000 });
  assert.deepEqual(advance({ type: "PLANNER_RESPONSE", input_tokens: 266000 }), [1, 1]);
  assert.deepEqual(advance({ type: "USER_INPUT", content: "/compact" }), [0, 0]);
  assert.equal(fs.readFileSync(file, "utf8"), body);

  const solo = { isSwarmWorker: true, conversationId };
  writeJsonl(transcriptPath, [
    { type: "GENERIC", content: "x".repeat(2 * 1024 * 1024) },
    { type: "PLANNER_RESPONSE", input_tokens: 30000, ...solo },
    { type: "CHECKPOINT", ...solo },
    { type: "PLANNER_RESPONSE", input_tokens: 5000, ...solo }
  ]);
  assert.equal(inspectTranscriptReadState(transcriptPath, { conversationId }).latestContextTokens, 5000);
  assert.equal(inspectTranscriptReadState(transcriptPath, { conversationId: "other" }).compactionEvent, null);
});

test("#46: Swarm accounting markers do not revoke the session's own pre-compact read history", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-worker-history-"));
  const sid = "worker-history";
  const brain = path.join(root, "brain");
  const logs = path.join(brain, sid, ".system_generated", "logs");
  fs.mkdirSync(logs, { recursive: true });
  const store = new ContextModeStore({ dbPath: path.join(root, "store.db") });
  t.after(() => {
    store.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const body = "invoice-review = A";
  writeJsonl(path.join(logs, "transcript.jsonl"), [
    { type: "PLANNER_RESPONSE", tool_calls: [{ id: "r", name: "read_file", args: { Path: "ledger.txt" } }] },
    { type: "GENERIC", tool_call_id: "r", content: body },
    { type: "CHECKPOINT" }
  ].map(step => ({ ...step, conversationId: sid, isSwarmWorker: true })));
  const api = createTools({ store, getCwd: () => root, getSessionId: () => sid,
    getDirectConversationId: () => sid, recoveryBrainRoots: [brain], includeDefaultBrainRoots: false });
  await api.ctx_resume();
  const { hits } = await api.ctx_search({ queries: ["invoice-review"] });
  assert.deepEqual(hits.map(hit => hit.snippet), [body]);
});
