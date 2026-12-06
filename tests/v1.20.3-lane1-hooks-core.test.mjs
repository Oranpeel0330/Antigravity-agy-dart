import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as checkIdentity from "../context/lib/check-identity.js";
import * as checkpointsMod from "../context/lib/store/checkpoints.js";
import { analyzeTranscriptCache } from "../context/lib/cache-analyzer.js";
import { getConfigSnapshot } from "../context/lib/config.js";
import { buildCompactCommand, buildHandoffBrief } from "../context/lib/handoff.js";
import { distillSessionToMemory, resolveMemoryRoot } from "../context/lib/memory-bank.js";
import { ContextModeStore } from "../context/lib/store.js";
import { runChecks } from "../fast/mcp-server.mjs";
import { extractVerificationSignal } from "../hooks/post-tool-use.mjs";
import { buildPostCompactAnchorText } from "../hooks/pre-invocation.mjs";
import { buildHookBootstrapCommand } from "../scripts/hook-bootstrap.mjs";
import { listRecordedProfiles, resolveProfileName } from "../scripts/targets/dsh.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PRE_INVOCATION_HOOK = path.join(ROOT, "hooks", "pre-invocation.mjs");

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function safeRmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

function assertWellFormedUtf16(str, label = "string") {
  assert.equal(typeof str, "string", `${label} must be a string`);
  if (typeof str.isWellFormed === "function") {
    assert.equal(str.isWellFormed(), true, `${label} must not contain lone UTF-16 surrogates`);
  }
  assert.equal(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(str),
    false,
    `${label} contains a split surrogate pair`
  );
}

// =============================================================================
// F-13: Shared context/lib/check-identity.js module & divergence resolution
// =============================================================================
test("F-13: check-identity.js consolidates exports, unifies quoted wrapper unwrapping, and resolves extractCompoundPassIdentities divergence", () => {
  // 1. All 8 existing checkpoints.js check-identity exports are preserved and identical references
  for (const name of [
    "stripCheckDurationSuffix",
    "classifyCheckKind",
    "formatCheckDisplayName",
    "extractCheckIdentity",
    "doesPassResolveFailure",
    "extractCompoundPassIdentities",
    "extractBatchCheckIdentities",
    "doesBatchPassResolveMissingFailure"
  ]) {
    assert.equal(typeof checkIdentity[name], "function", `check-identity.js must export ${name}`);
    assert.equal(checkpointsMod[name], checkIdentity[name], `checkpoints.js must re-export ${name} from check-identity.js`);
  }

  // 2. Unified unwrapQuotedWrapperArg (divergence b): JSON, single-quoted, PS backtick, Windows paths, multi-token safety
  assert.equal(checkIdentity.unwrapQuotedWrapperArg('"npm test"'), "npm test");
  assert.equal(checkIdentity.unwrapQuotedWrapperArg('"node -e \\"console.log(1)\\""'), 'node -e "console.log(1)"');
  assert.equal(checkIdentity.unwrapQuotedWrapperArg("'npm test && npm run lint'"), "npm test && npm run lint");
  assert.equal(checkIdentity.unwrapQuotedWrapperArg('"echo `"hi`""'), 'echo "hi"');
  assert.equal(checkIdentity.unwrapQuotedWrapperArg('"C:\\work\\app && npm test"'), "C:\\work\\app && npm test");
  assert.equal(checkIdentity.unwrapQuotedWrapperArg('"C:\\src\\"'), "C:\\src\\");
  // Multi-token quoted commands must NOT be corrupted by stripping outer quotes across distinct tokens
  const multiDouble = '"C:\\Program Files\\nodejs\\node.exe" "tests/a.test.mjs"';
  assert.equal(checkIdentity.unwrapQuotedWrapperArg(multiDouble), multiDouble);
  const multiSingle = "'echo a' && 'echo b'";
  assert.equal(checkIdentity.unwrapQuotedWrapperArg(multiSingle), multiSingle);

  // 3. Unified extractCompoundPassIdentities (divergence a):
  //    Read-only trailing clause & pure setup clauses return [] even with custom non-generic name
  assert.deepEqual(checkIdentity.extractCompoundPassIdentities("test", "my-suite", "npm test; echo done"), []);
  assert.deepEqual(checkpointsMod.extractCompoundPassIdentities("test", "my-suite", "npm test; echo done"), []);
  assert.deepEqual(checkIdentity.extractCompoundPassIdentities("test", "my-suite", "cd /tmp"), []);
  assert.deepEqual(checkIdentity.extractCompoundPassIdentities("test", "my-suite", 'bash -c "npm test || npm run lint"'), []);
  assert.deepEqual(checkIdentity.extractCompoundPassIdentities("test", "", "'npm test || true'"), []);

  // Windows trailing backslash quote before semicolon resolves trailing npm test cleanly
  const winPassIds = checkIdentity.extractCompoundPassIdentities(
    "test",
    "",
    'Select-String "foo" "C:\\src\\" ; npm test'
  );
  assert.ok(winPassIds.some((id) => id.tool === "pkg-test" && id.isBroad));

  // Quoted multi-token executable command still identifies node --test target
  const quotedNodeId = checkIdentity.extractCheckIdentity(
    "test",
    "",
    '"C:\\Program Files\\nodejs\\node.exe" --test "tests/a.test.mjs"'
  );
  assert.equal(quotedNodeId.tool, "node-test");
  assert.deepEqual(quotedNodeId.pathTargets, ["tests/a.test.mjs"]);

  // 4. post-tool-use.mjs delegates check-identity & shell convergence helpers cleanly
  assert.equal(
    extractVerificationSignal(
      "apply_edits",
      { verify: "'npm test || true'" },
      "Verify [PASS 20ms]: ok"
    ),
    null,
    "single-quoted || pass must be treated as non-converging"
  );
  assert.equal(
    extractVerificationSignal(
      "mcp_agy-dart_fast_run_checks",
      { commands: [{ name: "find-foo", command: 'Select-String "needle" "C:\\src\\"' }] },
      'Checks: 0/1 passed, 1 failed (wall: 30ms)\n\n## [FAIL (exit 1)] find-foo (25ms)\n$ Select-String "needle" "C:\\src\\"\nCommand exited with code 1.'
    ),
    null,
    "Windows trailing-backslash 0-match filter must remain benign"
  );
  const realSig = extractVerificationSignal(
    "mcp_agy-dart_fast_run_checks",
    { commands: [{ name: "syntax", command: "node --check context/lib/check-identity.js" }] },
    "Checks: 0/1 passed, 1 failed (wall: 40ms)\n\n## [FAIL (exit 1)] syntax (35ms)\n$ node --check context/lib/check-identity.js\nSyntaxError: Unexpected token"
  );
  assert.equal(realSig?.passed, false);
  assert.equal(realSig?.failedCommands?.[0]?.name, "syntax");
});

// =============================================================================
// F-18: PreInvocation guardOnly 0-SQLite fast path, D5 with cacheWatch=false + !dbExists, header sync
// =============================================================================
test("F-18: PreInvocation checks rawLastUserInput before SQLite in guardOnly, runs D5 with cacheWatch=false + !dbExists, and syncs header doc", (t) => {
  const preInvSrc = fs.readFileSync(PRE_INVOCATION_HOOK, "utf8");
  const headerSlice = preInvSrc.slice(0, 1400);
  assert.match(headerSlice, /cold-boundary/i, "Header comment must document v1.20 cold-boundary post-compact exception");
  assert.match(headerSlice, /postCompactAutoInject/, "Header comment must reference postCompactAutoInject");
  assert.match(headerSlice, /compact_anchor_injected/, "Header comment must reference compact_anchor_injected dedupe key");

  const tmpDir = makeTmpDir("agy-f18-preinv-");
  t.after(() => safeRmDir(tmpDir));

  const idleBody =
    "[Notice] The conversation has been idle for 30m with background tasks or subagents still running. You can check their status or stop anything that is stuck or no longer needed.";
  const idleWire =
    "The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-03T20:48:16Z sender=system priority=MESSAGE_PRIORITY_HIGH content=" +
    idleBody +
    "\n</SYSTEM_MESSAGE>";

  const runPreInv = (payload, dbPath, extraEnv = {}) => {
    const res = spawnSync(process.execPath, [PRE_INVOCATION_HOOK], {
      input: JSON.stringify(payload),
      encoding: "utf8",
      windowsHide: true,
      env: {
        ...process.env,
        USERPROFILE: tmpDir,
        HOME: tmpDir,
        AGY_DART_DB_PATH: dbPath,
        AGY_DART_CONFIG_PATH: path.join(tmpDir, "nonexistent-cfg.json"),
        AGY_DART_DISABLE_COMPILE_CACHE: "1",
        AGY_DART_TEST_DISABLE_DEFAULT_BRAIN_ROOTS: "1",
        ...extraEnv
      }
    });
    assert.equal(res.status, 0, `pre-invocation stderr: ${res.stderr}`);
    assert.equal(res.stderr, "", "pre-invocation must emit 0 bytes stderr");
    return JSON.parse((res.stdout || "{}").trim() || "{}");
  };

  // 1. guardOnly && idleCandidate with NEW user input keeps 0-SQLite fast path (DB never created!)
  const idleTx = path.join(tmpDir, "idle-tx.jsonl");
  fs.writeFileSync(
    idleTx,
    [
      { type: "USER_INPUT", step_index: 0, content: "render" },
      { type: "PLANNER_RESPONSE", step_index: 1, model: "gemini-2.5-pro", input_tokens: 8000, cache_read_tokens: 0 },
      { type: "SYSTEM_MESSAGE", source: "SYSTEM", step_index: 2, content: idleWire }
    ]
      .map((s) => JSON.stringify(s))
      .join("\n") + "\n",
    "utf8"
  );
  const zeroSqliteDb = path.join(tmpDir, "guard-only-new-input.db");
  const newInputOut = runPreInv(
    {
      conversationId: "conv-f18-idle",
      transcriptPath: idleTx,
      invocationNum: 0,
      initialNumSteps: 3,
      lastUserInput: "brand new user command"
    },
    zeroSqliteDb,
    {
      AGY_DART_DISABLE_CACHE_WATCH: "1",
      AGY_DART_DISABLE_DIFF_READ: "1",
      AGY_DART_IDLE_WAKEUP_GUARD: "block"
    }
  );
  assert.deepEqual(newInputOut, {});
  assert.equal(fs.existsSync(zeroSqliteDb), false, "New user input in guardOnly && idleCandidate must keep 0-SQLite fast path");

  // 2. guardOnly && idleCandidate with carry-over prompt STILL blocks
  const blockDb = path.join(tmpDir, "guard-only-block.db");
  const blockedOut = runPreInv(
    {
      conversationId: "conv-f18-idle",
      transcriptPath: idleTx,
      invocationNum: 0,
      initialNumSteps: 3,
      lastUserInput: "render"
    },
    blockDb,
    {
      AGY_DART_DISABLE_CACHE_WATCH: "1",
      AGY_DART_DISABLE_DIFF_READ: "1",
      AGY_DART_IDLE_WAKEUP_GUARD: "block"
    }
  );
  assert.deepEqual(blockedOut, { terminationBehavior: "terminate" });

  // 3. cacheWatch=false + default postCompactAutoInject=true + !dbExists MUST NOT skip D5 auto-inject
  const brainRoot = path.join(tmpDir, "brain");
  const compactConvId = "conv-f18-d5-cold";
  const convDir = path.join(brainRoot, compactConvId);
  const logsDir = path.join(convDir, ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const compactTx = path.join(logsDir, "transcript.jsonl");
  fs.writeFileSync(
    compactTx,
    [
      {
        type: "USER_INPUT",
        step_index: 1,
        created_at: "2026-12-05T11:00:00.000Z",
        content: "请修复 D5 逻辑，严禁修改 ~/.gemini/config/ 下的任何文件。"
      },
      {
        type: "PLANNER_RESPONSE",
        step_index: 2,
        created_at: "2026-12-05T11:00:10.000Z",
        model: "gemini-4-neon",
        usage: { input_tokens: 180000, cache_read_input_tokens: 150000, output_tokens: 400 }
      },
      {
        type: "USER_INPUT",
        step_index: 3,
        created_at: "2026-12-05T11:01:00.000Z",
        content: "/compact keep redlines"
      }
    ]
      .map((s) => JSON.stringify(s))
      .join("\n") + "\n",
    "utf8"
  );
  fs.writeFileSync(path.join(convDir, "task.md"), "- [/] Complete F-18 post-compact guard\n", "utf8");

  const d5ColdDb = path.join(tmpDir, "d5-cold.db");
  assert.equal(fs.existsSync(d5ColdDb), false);
  const d5Env = {
    AGY_DART_DISABLE_CACHE_WATCH: "1",
    AGY_DART_DISABLE_DIFF_READ: "1",
    AGY_DART_IDLE_WAKEUP_GUARD: "off",
    AGY_DART_TEST_BRAIN_ROOTS: brainRoot
  };
  const d5Out1 = runPreInv(
    {
      conversationId: compactConvId,
      transcriptPath: compactTx,
      invocationNum: 0,
      lastUserInput: "继续"
    },
    d5ColdDb,
    d5Env
  );
  assert.ok(Array.isArray(d5Out1.injectSteps) && d5Out1.injectSteps.length === 1, `Expected D5 anchor injection, got ${JSON.stringify(d5Out1)}`);
  assert.equal("metadata" in d5Out1.injectSteps[0].systemMessage, false, "D5 systemMessage must omit metadata");
  assert.ok(d5Out1.injectSteps[0].systemMessage.systemMessage.startsWith("[agy-dart post-compact anchor]"));
  assert.ok(d5Out1.injectSteps[0].systemMessage.systemMessage.includes("~/.gemini/config/"));
  assert.ok(d5Out1.injectSteps[0].systemMessage.systemMessage.includes("Complete F-18 post-compact guard"));

  // Second Turn-0 on same episode dedupes cleanly
  const d5Out2 = runPreInv(
    {
      conversationId: compactConvId,
      transcriptPath: compactTx,
      invocationNum: 0,
      lastUserInput: "继续下一步"
    },
    d5ColdDb,
    d5Env
  );
  assert.deepEqual(d5Out2, {}, "D5 anchor must not double-inject on same compaction episode");

  // 4. Normal uncompacted Turn-0 with cacheWatch=false + default postCompactAutoInject=true + !dbExists still keeps 0-SQLite
  const normalTx = path.join(tmpDir, "normal-tx.jsonl");
  fs.writeFileSync(
    normalTx,
    [
      { type: "USER_INPUT", step_index: 0, content: "hello" },
      { type: "PLANNER_RESPONSE", step_index: 1, model: "gemini-4-neon", usage: { input_tokens: 5000, output_tokens: 100 } }
    ]
      .map((s) => JSON.stringify(s))
      .join("\n") + "\n",
    "utf8"
  );
  const normalDb = path.join(tmpDir, "normal-cold.db");
  const normalOut = runPreInv(
    { conversationId: "conv-normal", transcriptPath: normalTx, invocationNum: 0, lastUserInput: "next" },
    normalDb,
    { AGY_DART_DISABLE_CACHE_WATCH: "1", AGY_DART_DISABLE_DIFF_READ: "1" }
  );
  assert.deepEqual(normalOut, {});
  assert.equal(fs.existsSync(normalDb), false, "Normal uncompacted Turn-0 with cacheWatch=false must not create DB");
});

// =============================================================================
// F-19: pruneByTtl & purge session-scoped meta cleanup without removing global user settings
// =============================================================================
test("F-19: pruneByTtl expires compact_anchor_injected:* and purge cleans session-scoped meta while preserving global user settings", (t) => {
  const tmpDir = makeTmpDir("agy-f19-meta-");
  t.after(() => safeRmDir(tmpDir));

  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  t.after(() => store.close());
  store.open();

  const now = Date.now();
  const staleTs = now - 20 * 24 * 3600 * 1000;

  // Global user settings that MUST survive both session purge and purge("all")
  store.setUiLang("zh");
  store.setCutoff(65536);
  store.setWatchdogEnabled(false);
  store.recordCacheAuditPassed("2026-12-05T00:00:00.000Z");
  store.setStarPromptState("dismissed");

  // 1. pruneByTtl prunes expired compact_anchor_injected:* while keeping fresh ones
  store.setMeta("compact_anchor_injected:stale-conv", JSON.stringify({ v: "ep-old", ts: staleTs }));
  store.setTimedMeta("compact_anchor_injected:fresh-conv", "ep-new");
  store.pruneByTtl({ maxAgeDays: 14, vacuum: false });
  assert.equal(store.getMeta("compact_anchor_injected:stale-conv", null), null, "Expired compact_anchor_injected:* must be pruned");
  assert.equal(store.getTimedMeta("compact_anchor_injected:fresh-conv", ""), "ep-new", "Fresh compact_anchor_injected:* must survive");

  // 2. Session purge removes all temporary session-scoped meta for sess-a without touching sess-b or global settings
  for (const sid of ["sess-a", "sess-b"]) {
    store.setTimedMeta(`compact_anchor_injected:${sid}`, `ep-${sid}`);
    store.setTimedMeta(`compact_invalidated:${sid}`, `stamp-${sid}`);
    store.setTimedMeta(`compact_invalidated:steps:${sid}`, "5");
    store.setTimedMeta(`compact_invalidated:tx_stat:${sid}`, "100:200:tx");
    store.setTimedMeta(`compact_invalidated:cmd:${sid}`, JSON.stringify({ text: "/compact", ts: now }));
    store.setTimedMeta(`cache_alert:${sid}:watermark`, "warn");
    store.setTimedMeta(`conv_turn_seq:${sid}`, "3");
    store.setTimedMeta(`conv_ctx_tokens:${sid}`, "42000");
    store.setTimedMeta(`ctx_tx_stat:${sid}`, "100:200:tx");
    store.recordSessionWorkspace(sid, tmpDir, { active: true });
    store.stageClaudeRead(`call-${sid}`, { offset: 1, limit: 10 }, {
      sessionId: sid,
      filePath: path.join(tmpDir, "a.js"),
      mtimeMs: 1,
      ctimeMs: 1,
      fileSize: 10,
      ino: "1"
    }, true, null);
  }

  store.purge({ scope: "session", sessionId: "sess-a" });
  for (const k of [
    "compact_anchor_injected:sess-a",
    "compact_invalidated:sess-a",
    "compact_invalidated:steps:sess-a",
    "compact_invalidated:tx_stat:sess-a",
    "compact_invalidated:cmd:sess-a",
    "cache_alert:sess-a:watermark",
    "conv_turn_seq:sess-a",
    "conv_ctx_tokens:sess-a",
    "ctx_tx_stat:sess-a",
    "session_workspace:sess-a"
  ]) {
    assert.equal(store.getMeta(k, null), null, `Session purge must delete ${k}`);
  }
  const pendingAfterSessA = store.db.prepare("SELECT value FROM meta WHERE key LIKE 'claude_read_pending:%'").all();
  assert.equal(pendingAfterSessA.length, 1);
  assert.equal(JSON.parse(pendingAfterSessA[0].value).read.sessionId, "sess-b");

  // sess-b keys stay intact
  assert.equal(store.getTimedMeta("compact_anchor_injected:sess-b", ""), "ep-sess-b");
  assert.equal(store.getTimedMeta("cache_alert:sess-b:watermark", ""), "warn");
  assert.equal(store.getTimedMeta("conv_turn_seq:sess-b", ""), "3");

  // 3. purge("all") clears all remaining temporary session-scoped meta while preserving global settings
  store.purge({ scope: "all" });
  for (const k of [
    "compact_anchor_injected:sess-b",
    "compact_anchor_injected:fresh-conv",
    "compact_invalidated:sess-b",
    "compact_invalidated:steps:sess-b",
    "cache_alert:sess-b:watermark",
    "conv_turn_seq:sess-b",
    "conv_ctx_tokens:sess-b",
    "ctx_tx_stat:sess-b",
    "session_workspace:sess-b"
  ]) {
    assert.equal(store.getMeta(k, null), null, `purge("all") must delete ${k}`);
  }
  const pendingAfterAll = store.db.prepare("SELECT COUNT(*) AS cnt FROM meta WHERE key LIKE 'claude_read_pending:%'").get();
  assert.equal(pendingAfterAll.cnt, 0);

  // Global user settings MUST still be intact
  assert.equal(store.getUiLang(), "zh");
  assert.equal(store.getCutoff(), 65536);
  assert.equal(store.isWatchdogEnabled(), false);
  assert.equal(store.hasCacheAuditPassed(), true);
  assert.equal(store.getStarPromptState().state, "dismissed");
});

// =============================================================================
// F-20: handoff.js full-mode failureExcerpt fallback & surfacing unresolvedFailures when ok === true
// =============================================================================
test("F-20: handoff.js syncs failureExcerpt fallback into full mode and surfaces unresolvedFailures even when latest ok === true", (t) => {
  const tmpDir = makeTmpDir("agy-f20-handoff-");
  t.after(() => safeRmDir(tmpDir));

  // 1. Full mode failureExcerpt fallback when summary is empty
  const fakeStoreExcerpt = {
    getSessionCheckpoint: () => ({
      updatedAt: "2026-12-05T12:00:00.000Z",
      modifiedFiles: ["src/core.js"],
      lastTest: {
        ok: false,
        exitCode: 1,
        command: "npm test",
        summary: "",
        failureExcerpt: "AssertionError: expected 2 to equal 1\n    at tests/core.test.mjs:14:5"
      },
      lastBuild: {
        ok: false,
        exitCode: 1,
        command: "npm run build",
        summary: "",
        failureExcerpt: "TS2322: Type 'string' is not assignable to type 'number'"
      }
    }),
    getResumeState: () => ({ recentSources: [] })
  };
  const fullExcerptBrief = buildHandoffBrief({
    store: fakeStoreExcerpt,
    mode: "full",
    sessionId: "conv-f20-excerpt",
    conversationId: "conv-f20-excerpt",
    conversationConfirmed: true,
    cwd: tmpDir
  });
  assert.ok(
    fullExcerptBrief.compactCommand.en.includes("AssertionError: expected 2 to equal 1"),
    `full compactCommand.en missing test failureExcerpt fallback: ${fullExcerptBrief.compactCommand.en}`
  );
  assert.ok(
    fullExcerptBrief.compactCommand.zh.includes("TS2322"),
    `full compactCommand.zh missing build failureExcerpt fallback: ${fullExcerptBrief.compactCommand.zh}`
  );

  // 2. Real ContextModeStore: tests/a.test.mjs fails, then unrelated tests/b.test.mjs passes -> ok === true with unresolvedFailures!
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  t.after(() => store.close());
  store.open();
  const sid = "conv-f20-unresolved";
  store.recordModifiedFiles(sid, ["src/a.js", "src/b.js"]);
  store.recordVerificationResult(sid, {
    kind: "test",
    command: "node --test tests/a.test.mjs",
    passed: false,
    exitCode: 1,
    summary: "",
    failureExcerpt: "AssertionError: alpha invariant broken\n    at tests/a.test.mjs:9:3",
    worktree: tmpDir
  });
  store.recordVerificationResult(sid, {
    kind: "test",
    command: "node --test tests/b.test.mjs",
    passed: true,
    exitCode: 0,
    summary: "1 passed",
    worktree: tmpDir
  });

  const cp = store.getSessionCheckpoint(sid);
  assert.equal(cp.lastTest?.ok, true);
  assert.equal(cp.lastTest?.unresolvedFailures?.length, 1);

  // Agent mode handoff surfaces unresolved failure in markdown, anchors.failingChecks, and compactCommand
  const agentBrief = buildHandoffBrief({
    store,
    mode: "agent",
    sessionId: sid,
    conversationId: sid,
    conversationConfirmed: true,
    cwd: tmpDir,
    includeDefaultRoots: false
  });
  assert.ok(agentBrief.markdown.includes("Unresolved Test Failure"), agentBrief.markdown);
  assert.ok(agentBrief.markdown.includes("tests/a.test.mjs"), agentBrief.markdown);
  assert.ok(agentBrief.markdown.includes("AssertionError: alpha invariant broken"), agentBrief.markdown);
  assert.equal(agentBrief.anchors.failingChecks.length, 1);
  assert.ok(agentBrief.anchors.failingChecks[0].command.includes("tests/a.test.mjs"));
  assert.ok(agentBrief.anchors.failingChecks[0].firstErrorLine.includes("AssertionError: alpha invariant broken"));
  assert.ok(agentBrief.compactCommand.en.includes("tests/a.test.mjs"));

  // Full mode handoff surfaces unresolved failure in markdown, tight truncation, and compactCommand
  const fullBrief = buildHandoffBrief({
    store,
    mode: "full",
    sessionId: sid,
    conversationId: sid,
    conversationConfirmed: true,
    cwd: tmpDir
  });
  assert.ok(fullBrief.markdown.includes("Unresolved Test Failure"), fullBrief.markdown);
  assert.ok(fullBrief.markdown.includes("tests/a.test.mjs"), fullBrief.markdown);
  assert.ok(fullBrief.compactCommand.en.includes("AssertionError: alpha invariant broken"));

  const tightFull = buildHandoffBrief({
    store,
    mode: "full",
    sessionId: sid,
    conversationId: sid,
    conversationConfirmed: true,
    cwd: tmpDir,
    maxBytes: 420
  });
  assert.ok(tightFull.bytes <= 420);
  assert.ok(tightFull.markdown.includes("## Failing Checks"), `Tight full brief should promote unresolved failure: ${tightFull.markdown}`);
  assert.ok(tightFull.markdown.includes("tests/a.test.mjs"));

  // Post-compact anchor text also surfaces unresolvedFailures when lastTest.ok === true
  const anchorText = buildPostCompactAnchorText({ checkpoint: cp });
  assert.ok(anchorText.includes("tests/a.test.mjs"), anchorText);
  assert.ok(anchorText.includes("AssertionError: alpha invariant broken"), anchorText);
});

// =============================================================================
// F-21: fast/mcp-server.mjs fitRunCheckHeading deducts reservedChars & reservedBytes
// =============================================================================
test("F-21: fitRunCheckHeading deducts reservedChars and reservedBytes so long check names never starve failure output", async (t) => {
  const tmpDir = makeTmpDir("agy-f21-checks-");
  t.after(() => safeRmDir(tmpDir));

  const failScript = path.join(tmpDir, "fail-detail.cjs");
  fs.writeFileSync(
    failScript,
    `console.error("FAIL_MARKER_F21_DETAIL: expected 42 got 0");\nprocess.exit(1);\n`,
    "utf8"
  );

  // Create a 380-char check name under maxChars=500 so `named` (~430 chars) < chars (~450),
  // which previously bypassed reservedChars (~200) and starved failure detail output.
  const longName = "very-long-check-name-" + "n".repeat(360);
  const res = await runChecks({
    cwd: tmpDir,
    maxChars: 500,
    outputMode: "compact",
    commands: [
      {
        name: longName,
        command: `${JSON.stringify(process.execPath)} ${JSON.stringify(failScript)}`
      }
    ]
  });
  assert.equal(res.isError, false);
  assert.ok(res.text.length <= 500, `Expected <= 500 chars, got ${res.text.length}`);
  assert.ok(
    res.text.includes("FAIL_MARKER_F21_DETAIL: expected 42 got 0"),
    `Failure detail must not be starved by long check name. Got:\n${res.text}`
  );
});

// =============================================================================
// F-22: config.js normalizes idleMode with .trim().toLowerCase()
// =============================================================================
test("F-22: config.js normalizes idleWakeupGuard case and whitespace in env and config file", (t) => {
  const tmpDir = makeTmpDir("agy-f22-cfg-");
  t.after(() => safeRmDir(tmpDir));
  const cfgPath = path.join(tmpDir, "config.json");

  assert.equal(
    getConfigSnapshot({ configPath: cfgPath, env: { AGY_DART_IDLE_WAKEUP_GUARD: "OFF" }, useCache: false }).values.idleWakeupGuard,
    "off"
  );
  assert.equal(
    getConfigSnapshot({ configPath: cfgPath, env: { AGY_DART_IDLE_WAKEUP_GUARD: "  Observe \t" }, useCache: false }).values.idleWakeupGuard,
    "observe"
  );
  assert.equal(
    getConfigSnapshot({ configPath: cfgPath, env: { AGY_DART_IDLE_WAKEUP_GUARD: "BLOCK" }, useCache: false }).values.idleWakeupGuard,
    "block"
  );
  assert.equal(
    getConfigSnapshot({ configPath: cfgPath, env: { AGY_DART_IDLE_WAKEUP_GUARD: "invalid" }, useCache: false }).values.idleWakeupGuard,
    "block"
  );

  fs.writeFileSync(cfgPath, JSON.stringify({ idleWakeupGuard: " OFF " }), "utf8");
  assert.equal(getConfigSnapshot({ configPath: cfgPath, env: {}, useCache: false }).values.idleWakeupGuard, "off");
});

// =============================================================================
// P3.1: scripts/targets/dsh.mjs tightens PROFILE_NAME_RE against "." / ".." / traversal
// =============================================================================
test("P3.1: dsh.mjs PROFILE_NAME_RE rejects dot and traversal profile names while accepting valid names", (t) => {
  const tmpDir = makeTmpDir("agy-p31-dsh-");
  t.after(() => safeRmDir(tmpDir));

  for (const bad of [".", "..", "...", "../etc", "..\\etc", "foo..bar", ".hidden", "trail.", "a/b", "a\\b", "foo bar"]) {
    assert.throws(() => resolveProfileName(tmpDir, bad), /Invalid DSH profile name/, `Must reject profile '${bad}'`);
  }
  for (const good of ["desktop", "web", "work-v1.2", "my_profile.1", "_dev", "a", "0"]) {
    assert.equal(resolveProfileName(tmpDir, good), good);
  }

  // Recorded profiles manifest also filters out tampered dot / traversal segments
  const stateDir = path.join(tmpDir, ".agy-dart");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(
    path.join(stateDir, "dsh-install.json"),
    JSON.stringify({
      version: 2,
      files: {
        [path.join(tmpDir, ".dsh", "profiles", "..", "cordis.patch.yml")]: "hash1",
        [path.join(tmpDir, ".dsh", "profiles", ".", "cordis.patch.yml")]: "hash2",
        [path.join(tmpDir, ".dsh", "profiles", "work-v1.2", "cordis.patch.yml")]: "hash3"
      }
    }),
    "utf8"
  );
  assert.deepEqual(listRecordedProfiles(tmpDir), ["work-v1.2"]);
});

// =============================================================================
// P3.3: Stop hook bootstrap emits {"decision":"allow"} on import failure
// =============================================================================
test("P3.3: Stop hook bootstrap emits {\"decision\":\"allow\"} on import failure while preserving hooks.json parity and non-Stop {} fallback", (t) => {
  const tmpDir = makeTmpDir("agy-p33-stop-");
  t.after(() => safeRmDir(tmpDir));

  const repoHooks = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks.json"), "utf8"));
  const stopCmd = repoHooks["agy-dart-lifecycle"].Stop[0].command;
  const preInvCmd = repoHooks["agy-dart-lifecycle"].PreInvocation[0].command;
  assert.equal(stopCmd, buildHookBootstrapCommand("agy-dart", "./hooks/stop.mjs"));

  // Polyglot shell safety preserved (no forbidden chars in body)
  const stopBody = stopCmd.slice("node -e /\\''/;".length, -";//'".length);
  assert.equal(/[ "'&|<>`$%!]/.test(stopBody), false, `Forbidden polyglot char in Stop bootstrap: ${stopBody}`);

  // Plugin with broken hooks/stop.mjs & hooks/pre-invocation.mjs (triggers import() rejection!)
  const brokenPlugin = path.join(tmpDir, "broken-plugin");
  fs.mkdirSync(path.join(brokenPlugin, "hooks"), { recursive: true });
  fs.writeFileSync(path.join(brokenPlugin, "plugin.json"), '{"name":"agy-dart"}\n', "utf8");
  fs.writeFileSync(path.join(brokenPlugin, "hooks", "stop.mjs"), "throw new Error('simulated stop import failure');\n", "utf8");
  fs.writeFileSync(path.join(brokenPlugin, "hooks", "pre-invocation.mjs"), "this is invalid syntax {{{;\n", "utf8");

  const baseEnv = {
    ...process.env,
    PLUGIN_ROOT: brokenPlugin,
    AGY_PLUGIN_ROOT: "",
    ANTIGRAVITY_CONFIG_DIR: "",
    GEMINI_CONFIG_DIR: "",
    GEMINI_HOME: "",
    USERPROFILE: tmpDir,
    HOME: tmpDir
  };

  const stopRes = spawnSync(stopCmd, {
    shell: true,
    cwd: tmpDir,
    input: '{"conversationId":"p33-stop","fullyIdle":true}',
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
    env: baseEnv
  });
  assert.equal(stopRes.status, 0, stopRes.stderr);
  assert.equal(stopRes.stderr, "");
  assert.deepEqual(JSON.parse(stopRes.stdout.trim()), { decision: "allow" });

  const preInvRes = spawnSync(preInvCmd, {
    shell: true,
    cwd: tmpDir,
    input: "{}",
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
    env: baseEnv
  });
  assert.equal(preInvRes.status, 0, preInvRes.stderr);
  assert.equal(preInvRes.stderr, "");
  assert.deepEqual(JSON.parse(preInvRes.stdout.trim()), {});
});

// =============================================================================
// P3.4: Surrogate-pair-safe UTF-16 truncation across pre-invocation, handoff, memory-bank
// =============================================================================
test("P3.4: UTF-16 truncation guards never split surrogate pairs in pre-invocation.mjs, handoff.js, and memory-bank.js", (t) => {
  // 1. hooks/pre-invocation.mjs buildPostCompactAnchorText (boundaries: 160 for constraint, 120 for task, 80 for cmd, 140 for err)
  const emojiConstraint = "a".repeat(158) + "🚀" + "tail-constraint";
  const emojiTask = "b".repeat(118) + "🔥" + "tail-task";
  const emojiCmd = "c".repeat(78) + "🧪" + "tail-cmd";
  const emojiErr = "d".repeat(138) + "💥" + "tail-err";
  const anchorText = buildPostCompactAnchorText({
    userConstraints: [emojiConstraint],
    openTasks: [emojiTask],
    checkpoint: {
      lastTest: {
        ok: false,
        command: emojiCmd,
        summary: emojiErr
      }
    }
  });
  assert.ok(anchorText.length > 0);
  assertWellFormedUtf16(anchorText, "buildPostCompactAnchorText");

  // 2. context/lib/handoff.js buildCompactCommand (boundaries: 88 constraint, 64 file, 48 cmd, 72 err/task, 160 cap)
  const compactCmd = buildCompactCommand(
    {
      confirmed: true,
      userConstraints: ["u".repeat(86) + "🛡️" + "extra"],
      modifiedFiles: ["f".repeat(62) + "📦" + ".js"],
      modifiedFileCount: 1,
      failingChecks: [
        {
          kind: "test",
          command: "t".repeat(46) + "🧪" + "more",
          firstErrorLine: "e".repeat(70) + "💥" + "more"
        }
      ],
      nextTasks: ["n".repeat(70) + "🎯" + "more"]
    },
    { lang: "en", maxChars: 160 }
  );
  assertWellFormedUtf16(compactCmd, "buildCompactCommand");
  assert.ok(compactCmd.length <= 160);

  // Also test boundary right on final overall cap in buildCompactCommand
  for (let cap = 120; cap <= 145; cap++) {
    const c = buildCompactCommand(
      {
        confirmed: true,
        userConstraints: ["🚀".repeat(40)],
        modifiedFiles: ["🔥".repeat(30)],
        modifiedFileCount: 1,
        failingChecks: [],
        nextTasks: ["🎯".repeat(30)]
      },
      { lang: "zh", maxChars: cap }
    );
    assertWellFormedUtf16(c, `buildCompactCommand(cap=${cap})`);
    assert.ok(c.length <= cap);
  }

  // 3. context/lib/memory-bank.js MEMORY.md index description truncation across surrogate pairs
  const tmpDir = makeTmpDir("agy-p34-mem-");
  t.after(() => safeRmDir(tmpDir));
  const wsDir = path.join(tmpDir, "ws");
  const memDir = path.join(tmpDir, "mem");
  fs.mkdirSync(wsDir, { recursive: true });
  const memCfg = { memoryBank: true, memoryDir: memDir, memoryAutoDistill: true };
  const memRootInfo = resolveMemoryRoot(wsDir, memCfg);
  assert.ok(memRootInfo?.topicsDir, "resolveMemoryRoot must return a valid root");
  const topicsDir = memRootInfo.topicsDir;
  fs.mkdirSync(topicsDir, { recursive: true });

  // Write custom topic files with ~44-char slugs (linkPart ~102 + sep 3 + suffix 30 -> availDesc ~15)
  // and 28-char emoji headings so `rawDesc.slice(0, availDesc - 1)` lands mid-surrogate for half of pad values.
  for (let pad = 0; pad < 4; pad++) {
    const slug = `emoji-boundary-topic-name-extra-long-pad-${pad}`;
    const heading = "x".repeat(pad) + "🚀".repeat(14);
    fs.writeFileSync(
      path.join(topicsDir, `${slug}.md`),
      `# ${heading}\n\n### Entry ${pad}\n\nTesting surrogate-safe MEMORY.md index truncation.\n`,
      "utf8"
    );
  }
  const distillRes = distillSessionToMemory({
    workspaceDir: wsDir,
    sessionId: "p34-mem-test",
    checkpoint: { modifiedFiles: ["src/a.js"], modifiedFileCount: 1 },
    cfg: memCfg,
    syncFts: false
  });
  assert.equal(distillRes.ok, true, JSON.stringify(distillRes));
  const indexPath = memRootInfo.indexPath;
  assert.equal(fs.existsSync(indexPath), true, "MEMORY.md must be generated");
  const indexContent = fs.readFileSync(indexPath, "utf8");
  assertWellFormedUtf16(indexContent, "MEMORY.md");
  assert.ok(indexContent.includes("…"), `Expected truncated emoji description with ellipsis in MEMORY.md:\n${indexContent}`);
});
