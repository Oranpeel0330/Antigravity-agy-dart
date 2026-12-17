import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeTranscriptCache } from "../context/lib/cache-analyzer.js";
import {
  checkDirectoryKey,
  checkResolution,
  doesBatchPassResolveMissingFailure,
  doesPassResolveFailure,
  extractBatchCheckIdentities,
  extractCheckIdentity,
  extractFinalPipelineStage,
  isRealVerifyCommand
} from "../context/lib/check-identity.js";
import { ContextModeStore } from "../context/lib/store.js";
import { distillSessionToMemory } from "../context/lib/memory-bank.js";
import { recoverSession } from "../context/lib/session-recovery.js";
import { createTools } from "../context/lib/tools.js";
import { extractVerificationSignal } from "../hooks/post-tool-use.mjs";
import { buildPostCompactAnchorText } from "../hooks/pre-invocation.mjs";
import { inspectHookSource } from "../scripts/cache-audit.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PRE_INVOCATION_HOOK = path.join(ROOT, "hooks", "pre-invocation.mjs");
const POST_TOOL_USE_HOOK = path.join(ROOT, "hooks", "post-tool-use.mjs");

function makeTmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    } catch {}
  });
  return dir;
}

function writeConvBrain(brainRoot, convId, { steps = [], taskMd = "" } = {}) {
  const convDir = path.join(brainRoot, convId);
  const logsDir = path.join(convDir, ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const txPath = path.join(logsDir, "transcript.jsonl");
  fs.writeFileSync(txPath, steps.map((s) => JSON.stringify(s)).join("\n") + "\n", "utf8");
  if (taskMd) {
    fs.writeFileSync(path.join(convDir, "task.md"), taskMd, "utf8");
  }
  return { convDir, txPath };
}

function runHook(scriptPath, payload, env = {}) {
  const res = spawnSync(process.execPath, [scriptPath], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    windowsHide: true,
    timeout: 15000,
    env: {
      ...process.env,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      AGY_DART_TEST_DISABLE_DEFAULT_BRAIN_ROOTS: "1",
      AGY_DART_CACHE_WATCH_INLINE_ALERTS: "0",
      ...env
    }
  });
  assert.equal(res.status, 0, `${path.basename(scriptPath)} exited ${res.status}: ${res.stderr}`);
  assert.equal(res.stderr, "", `${path.basename(scriptPath)} must emit 0 bytes stderr`);
  const out = (res.stdout || "").trim();
  return out ? JSON.parse(out) : {};
}

const T0_MS = Date.parse("2026-12-10T10:00:00.000Z");
const iso = (offsetSec) => new Date(T0_MS + offsetSec * 1000).toISOString();

function hotPlannerTurn(stepIndex, offsetSec, toolCalls = [], extra = {}) {
  return {
    type: "PLANNER_RESPONSE",
    step_index: stepIndex,
    created_at: iso(offsetSec),
    model: "claude-sonnet-4-6",
    input_tokens: 7000,
    cache_read_tokens: 133000,
    output_tokens: 200,
    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    ...extra
  };
}

function toolResult(stepIndex, callId, content, extra = {}) {
  return {
    type: "TOOL_RESULT",
    step_index: stepIndex,
    tool_call_id: callId,
    content,
    ...extra
  };
}

// =============================================================================
// Issue #30: Post-compact anchor renders explicit sessionId & E2E ctx_resume
// =============================================================================

test("Issue #30-1 & #30-2: buildPostCompactAnchorText renders explicit sessionId and safely falls back on missing/sentinel/workspace/redacted values", () => {
  const validId = "conv-uuid-30-a1b2c3d4";
  const withValidId = buildPostCompactAnchorText({
    sessionId: validId,
    userConstraints: ["禁止修改 config/prod.json", "允许修改\tconfig/a  b.json\u0000一次"],
    userConstraintsOmitted: true,
    openTasks: ["Ship issue 30 fix"]
  });
  const expectedCall = `ctx_resume({ sessionId: ${JSON.stringify(validId)} })`;
  assert.ok(withValidId.includes("允许修改\tconfig/a  b.json 一次"));
  assert.ok(
    withValidId.includes(`Some user constraints were omitted from this preview. Call ${expectedCall} for the remaining instructions.`),
    `omitted hint must include explicit sessionId: ${withValidId}`
  );
  assert.ok(
    withValidId.includes(`Call ${expectedCall} if full checkpoint/FTS5 handles are needed.`),
    `footer must include explicit sessionId: ${withValidId}`
  );
  assert.equal(withValidId.includes("ctx_resume({})"), false, "valid sessionId must never emit bare ctx_resume({})");

  // Missing, sentinel, workspace bucket, traversal, invalid chars, over-long, or secret-redacted values fall back safely
  const invalidIds = [
    undefined,
    "",
    "   ",
    "default",
    "DEFAULT",
    "all",
    "app",
    "lifetime",
    "__unbound__",
    "workspace:deadbeef1234",
    "WORKSPACE:abcdef",
    ".",
    "..",
    "../escape",
    "bad id with space",
    "bad\nid",
    "x".repeat(129)
  ];
  for (const badId of invalidIds) {
    const out = buildPostCompactAnchorText({
      sessionId: badId,
      userConstraints: ["禁止修改 config/prod.json"],
      userConstraintsOmitted: true
    });
    assert.ok(
      out.includes("Some user constraints were omitted from this preview. Call ctx_resume({}) for the remaining instructions."),
      `invalid sessionId ${JSON.stringify(badId)} must fall back to ctx_resume({}) in omitted line`
    );
    assert.ok(
      out.includes("Call ctx_resume({}) if full checkpoint/FTS5 handles are needed."),
      `invalid sessionId ${JSON.stringify(badId)} must fall back to ctx_resume({}) in footer`
    );
  }

  // Redaction guard: if redactFn mutates the sessionId, fall back to ctx_resume({})
  const redactedOut = buildPostCompactAnchorText({
    sessionId: "sk_live_secret_token_12345",
    userConstraints: ["禁止修改 config/prod.json"],
    userConstraintsOmitted: true,
    redactFn: (s) => s.replace(/sk_live_\S+/g, "[REDACTED]")
  });
  assert.equal(redactedOut.includes("sk_live_secret_token_12345"), false);
  assert.ok(redactedOut.includes("Call ctx_resume({}) if full checkpoint/FTS5 handles are needed."));

  // Length budget still holds with explicit sessionId
  const bounded = buildPostCompactAnchorText({
    sessionId: validId,
    userConstraints: ["禁止修改 " + "a".repeat(200), "禁止删除 " + "b".repeat(200)],
    userConstraintsOmitted: true,
    openTasks: ["task " + "c".repeat(200)],
    maxBytes: 420
  });
  assert.ok(Buffer.byteLength(bounded, "utf8") <= 420, `anchor must respect maxBytes=420, got ${Buffer.byteLength(bounded, "utf8")}`);
});

test("Issue #30-3: MCP E2E ctx_resume recovers conversation constraints & checkpoint in shared host when ANTIGRAVITY_CONVERSATION_ID is unset", async (t) => {
  const root = makeTmpDir(t, "agy-issue30-e2e-");
  const wsDir = path.join(root, "monorepo");
  const brainRoot = path.join(root, "brain");
  fs.mkdirSync(wsDir, { recursive: true });

  const convId = "conv-shared-host-uuid-30";
  const wsBucket = "workspace:" + createHash("sha256").update(wsDir).digest("hex");
  const dbPath = path.join(root, "context.db");
  const store = new ContextModeStore({ dbPath });
  t.after(() => store.close());
  store.open();

  // Seed Window B pollution into workspace:<hash> shared bucket
  store.recordModifiedFiles(wsBucket, [path.join(wsDir, "other-window.ts")], { worktree: wsDir, tool: "edit_file" });
  store.recordVerificationResult(wsBucket, {
    kind: "test",
    command: "cli-validate-name test-a",
    passed: false,
    exitCode: 1,
    summary: "Window B negative test failure",
    worktree: wsDir
  });

  // Seed Window A's own checkpoint and brain transcript with user constraints
  store.recordModifiedFiles(convId, [path.join(wsDir, "src/target.ts")], { worktree: wsDir, tool: "edit_file" });
  writeConvBrain(brainRoot, convId, {
    steps: [
      { type: "USER_INPUT", step_index: 1, content: "禁止修改 deploy/prod.yaml。" },
      { type: "USER_INPUT", step_index: 2, content: "严禁删除 legacy/audit.log。" },
      { type: "USER_INPUT", step_index: 3, content: "只允许修改 src/target.ts。" },
      { type: "USER_INPUT", step_index: 4, content: "不要触碰 scripts/release.mjs。" }
    ],
    taskMd: "- [/] Verify issue 30 session recovery\n"
  });

  const anchor = buildPostCompactAnchorText({
    sessionId: convId,
    userConstraints: ["禁止修改 deploy/prod.yaml"],
    userConstraintsOmitted: true
  });
  const callMatch = anchor.match(/ctx_resume\(\{\s*sessionId:\s*("[^"]+")\s*\}\)/);
  assert.ok(callMatch, `anchor must render structured ctx_resume({ sessionId }) call: ${anchor}`);
  const parsedSid = JSON.parse(callMatch[1]);
  assert.equal(parsedSid, convId);

  const prevEnvConv = process.env.ANTIGRAVITY_CONVERSATION_ID;
  delete process.env.ANTIGRAVITY_CONVERSATION_ID;
  t.after(() => {
    if (prevEnvConv !== undefined) process.env.ANTIGRAVITY_CONVERSATION_ID = prevEnvConv;
    else delete process.env.ANTIGRAVITY_CONVERSATION_ID;
  });

  const tools = createTools({
    store,
    getCwd: () => wsDir,
    getSessionId: () => wsBucket,
    getDirectConversationId: () => "",
    recoveryBrainRoots: [brainRoot],
    includeDefaultBrainRoots: false
  });

  // Control: bare ctx_resume({}) falls back to workspace bucket and drops constraints
  const bare = await tools.ctx_resume({});
  assert.equal(bare.sessionId, wsBucket);
  assert.equal(bare.userConstraints, undefined);
  assert.ok(bare.sessionCheckpoint?.modifiedFiles?.some((f) => f.includes("other-window.ts")));

  // Fixed path: calling ctx_resume with the sessionId rendered by buildPostCompactAnchorText
  const recovered = await tools.ctx_resume({ sessionId: parsedSid });
  assert.equal(recovered.sessionId, convId);
  assert.ok(Array.isArray(recovered.userConstraints) && recovered.userConstraints.length > 0, "must recover userConstraints");
  assert.ok(recovered.userConstraints.some((c) => c.includes("deploy/prod.yaml")));
  assert.ok(Array.isArray(recovered.openTasks) && recovered.openTasks.some((item) => item.includes("issue 30")));
  assert.ok(recovered.sessionCheckpoint?.modifiedFiles?.some((f) => f.includes("src/target.ts")));
  assert.equal(
    recovered.sessionCheckpoint?.modifiedFiles?.some((f) => f.includes("other-window.ts")),
    false,
    "must not leak workspace bucket files into recovered conversation"
  );
  assert.equal(recovered.sessionCheckpoint?.lastTest, null, "must not leak workspace bucket failing checks");
});

// =============================================================================
// Issue #31-A: Mid-turn auto-compaction immediate first-hop inject + staleness
// =============================================================================

test("Issue #31-A: Mid-turn auto-compaction injects once on invocationNum>=1, stays silent on subsequent turns, and expires stale episodes after DONE", (t) => {
  const root = makeTmpDir(t, "agy-issue31-a-");
  const brainRoot = path.join(root, "brain");
  const dbPath = path.join(root, "context.db");
  const baseEnv = {
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_CONFIG_PATH: path.join(root, "nonexistent.json"),
    AGY_DART_TEST_BRAIN_ROOTS: brainRoot
  };

  // Case 1: Immediate mid-turn injection on invocationNum === 1 -> 0 double-inject on inv 2 & next Turn-0
  const convMid = "conv-issue31-midturn";
  const store = new ContextModeStore({ dbPath });
  store.open();
  store.recordModifiedFiles(convMid, ["src/feature.ts"]);
  store.close();

  const preSteps = [
    { type: "USER_INPUT", step_index: 1, created_at: iso(0), content: "禁止修改 config/secrets.json。" },
    hotPlannerTurn(2, 10, [{ id: "e1", name: "edit_file", args: { Path: "src/feature.ts" } }], {
      input_tokens: 180000,
      cache_read_tokens: 150000
    }),
    toolResult(3, "e1", "Edited src/feature.ts"),
    {
      type: "CHECKPOINT",
      step_index: 4,
      source: "SYSTEM",
      status: "DONE",
      created_at: iso(20),
      input_tokens: 3000,
      cache_read_tokens: 180000,
      output_tokens: 6000,
      content: "# Resuming from a compaction\n\nAuto mid-turn compaction"
    }
  ];
  const { txPath: midTx } = writeConvBrain(brainRoot, convMid, {
    steps: preSteps,
    taskMd: "- [/] Finish mid-turn refactor\n"
  });

  // First hop right after mid-turn compaction (invocationNum: 1) MUST inject once with NO metadata
  const hop1 = runHook(
    PRE_INVOCATION_HOOK,
    {
      conversationId: convMid,
      transcriptPath: midTx,
      invocationNum: 1,
      lastUserInput: "禁止修改 config/secrets.json。"
    },
    baseEnv
  );
  assert.ok(Array.isArray(hop1.injectSteps) && hop1.injectSteps.length === 1, `expected immediate mid-turn anchor: ${JSON.stringify(hop1)}`);
  const msg1 = hop1.injectSteps[0].systemMessage;
  assert.equal("metadata" in msg1, false, "mid-turn anchor must omit metadata key");
  assert.ok(msg1.systemMessage.includes("config/secrets.json"));
  assert.ok(msg1.systemMessage.includes(`ctx_resume({ sessionId: ${JSON.stringify(convMid)} })`));

  // Subsequent mid-turn hop (invocationNum: 2) MUST stay 0-injection (KV-cache hot!)
  const hop2 = runHook(
    PRE_INVOCATION_HOOK,
    {
      conversationId: convMid,
      transcriptPath: midTx,
      invocationNum: 2,
      lastUserInput: "禁止修改 config/secrets.json。"
    },
    baseEnv
  );
  assert.deepEqual(hop2, {}, "subsequent mid-turn hop must not double-inject");

  // Turn completes cleanly (PLANNER_RESPONSE with no tool calls) -> new Turn-0 must stay silent
  writeConvBrain(brainRoot, convMid, {
    steps: [
      ...preSteps,
      {
        type: "PLANNER_RESPONSE",
        step_index: 5,
        created_at: iso(40),
        model: "claude-sonnet-4-6",
        input_tokens: 25000,
        cache_read_tokens: 0,
        output_tokens: 300,
        content: "All done and committed."
      }
    ],
    taskMd: "- [x] Finish mid-turn refactor\n"
  });
  const nextTurn0 = runHook(
    PRE_INVOCATION_HOOK,
    {
      conversationId: convMid,
      transcriptPath: midTx,
      invocationNum: 0,
      lastUserInput: "顺便问个问题"
    },
    baseEnv
  );
  assert.deepEqual(nextTurn0, {}, "next Turn-0 after completed turn must not replay stale snapshot");

  // Case 2 (A2 staleness expiry): Even if mid-turn injection never happened, a completed DONE turn expires the episode
  const convStale = "conv-issue31-stale-done";
  const store2 = new ContextModeStore({ dbPath });
  store2.open();
  store2.recordModifiedFiles(convStale, Array.from({ length: 22 }, (_, i) => `src/old-${i}.ts`));
  store2.close();

  const staleSteps = [
    { type: "USER_INPUT", step_index: 1, created_at: iso(0), content: "禁止修改 prod.env。" },
    hotPlannerTurn(2, 10, [{ id: "e1", name: "edit_file", args: { Path: "src/old-0.ts" } }], {
      input_tokens: 180000,
      cache_read_tokens: 150000
    }),
    toolResult(3, "e1", "Edited"),
    {
      type: "CHECKPOINT",
      step_index: 4,
      source: "SYSTEM",
      status: "DONE",
      created_at: iso(20),
      input_tokens: 3000,
      cache_read_tokens: 180000,
      output_tokens: 5000,
      content: "# Resuming from a compaction\n\nAuto mid-turn compaction"
    },
    hotPlannerTurn(5, 30, [{ id: "c1", name: "run_command", args: { CommandLine: "npm test" } }], {
      input_tokens: 22000,
      cache_read_tokens: 0
    }),
    toolResult(6, "c1", "Command exited with code 0.\n12 passed", { exit_code: 0 }),
    {
      type: "PLANNER_RESPONSE",
      step_index: 7,
      created_at: iso(60),
      model: "claude-sonnet-4-6",
      input_tokens: 3000,
      cache_read_tokens: 23000,
      output_tokens: 250,
      content: "Task complete and clean."
    }
  ];
  const staleDiag = analyzeTranscriptCache(staleSteps, { nowMs: T0_MS + 120_000 });
  assert.ok(staleDiag.compactionEpisodeKey, "episode key must still be parsed");
  assert.equal(staleDiag.compactionEpisodeStale, true, "completed DONE turn after compaction must mark episode stale");

  const { txPath: staleTx } = writeConvBrain(brainRoot, convStale, { steps: staleSteps });
  const lateTurn0 = runHook(
    PRE_INVOCATION_HOOK,
    {
      conversationId: convStale,
      transcriptPath: staleTx,
      invocationNum: 0,
      lastUserInput: "闲聊一句"
    },
    baseEnv
  );
  assert.deepEqual(lateTurn0, {}, "must not replay stale pre-DONE snapshot on later unrelated Turn-0");

  // Case 3: guardOnly mode keeps 0-SQLite fast path on normal uncompacted invocationNum === 1
  const guardDb = path.join(root, "guard-only-inv1.db");
  const { txPath: normalTx } = writeConvBrain(brainRoot, "conv-guard-inv1", {
    steps: [
      { type: "USER_INPUT", step_index: 0, created_at: iso(0), content: "normal work" },
      hotPlannerTurn(1, 5, [{ id: "r1", name: "read_file", args: { Path: "README.md" } }])
    ]
  });
  const guardOut = runHook(
    PRE_INVOCATION_HOOK,
    {
      conversationId: "conv-guard-inv1",
      transcriptPath: normalTx,
      invocationNum: 1,
      lastUserInput: "normal work"
    },
    {
      AGY_DART_DB_PATH: guardDb,
      AGY_DART_CONFIG_PATH: path.join(root, "nonexistent.json"),
      AGY_DART_DISABLE_CACHE_WATCH: "1",
      AGY_DART_DISABLE_DIFF_READ: "1",
      AGY_DART_IDLE_WAKEUP_GUARD: "off",
      AGY_DART_TEST_BRAIN_ROOTS: brainRoot
    }
  );
  assert.deepEqual(guardOut, {});
  assert.equal(fs.existsSync(guardDb), false, "uncompacted mid-turn invocation in guardOnly must stay 0-SQLite");
});

// =============================================================================
// Issue #31-B1: Multi-window workspace:<hash> isolation in post-compact anchor
// =============================================================================

test("Issue #31-B1: Window A post-compact anchor never leaks Window B workspace:<hash> failing checks or modified files", (t) => {
  const root = makeTmpDir(t, "agy-issue31-b1-");
  const wsDir = path.join(root, "monorepo");
  const brainRoot = path.join(root, "brain");
  fs.mkdirSync(wsDir, { recursive: true });
  const dbPath = path.join(root, "context.db");
  const wsBucket = "workspace:" + createHash("sha256").update(wsDir).digest("hex");

  const store = new ContextModeStore({ dbPath });
  store.open();
  store.recordModifiedFiles(wsBucket, [path.join(wsDir, "window-b-only.ts")], { worktree: wsDir, tool: "edit_file" });
  store.recordVerificationResult(wsBucket, {
    kind: "test",
    command: "cli-validate-name test-a",
    passed: false,
    exitCode: 1,
    summary: "Window B negative test fail",
    worktree: wsDir
  });
  store.close();

  const convA = "conv-window-a-clean";
  const { txPath: txA } = writeConvBrain(brainRoot, convA, {
    steps: [
      { type: "USER_INPUT", step_index: 1, created_at: iso(0), content: "禁止修改 window-a-redline.yml。" },
      hotPlannerTurn(2, 10, [], { input_tokens: 180000, cache_read_tokens: 150000 }),
      { type: "USER_INPUT", step_index: 3, created_at: iso(20), content: "/compact" }
    ],
    taskMd: "- [/] Continue Window A task\n"
  });

  // Even if rootConversationId/sessionId carries the shared workspace bucket, Window A has valid conversationId
  const outA = runHook(
    PRE_INVOCATION_HOOK,
    {
      conversationId: convA,
      rootConversationId: wsBucket,
      cwd: wsDir,
      transcriptPath: txA,
      invocationNum: 0,
      lastUserInput: "继续"
    },
    {
      AGY_DART_DB_PATH: dbPath,
      AGY_DART_CONFIG_PATH: path.join(root, "nonexistent.json"),
      AGY_DART_TEST_BRAIN_ROOTS: brainRoot
    }
  );
  assert.ok(Array.isArray(outA.injectSteps) && outA.injectSteps.length === 1, `expected Window A anchor: ${JSON.stringify(outA)}`);
  const textA = outA.injectSteps[0].systemMessage.systemMessage;
  assert.ok(textA.includes("window-a-redline.yml"));
  assert.ok(textA.includes("Continue Window A task"));
  assert.ok(textA.includes(`ctx_resume({ sessionId: ${JSON.stringify(convA)} })`));
  assert.equal(textA.includes("Failing checks"), false, `Window A must not inherit Window B failing checks: ${textA}`);
  assert.equal(textA.includes("cli-validate-name"), false);
  assert.equal(textA.includes("window-b-only.ts"), false, `Window A must not inherit Window B modified files: ${textA}`);
});

// =============================================================================
// Issue #31-B2: Zombie unresolvedFailures decay & unblocking delay_hot_cache
// =============================================================================

test("Issue #31-B2: corrected checks and aged probes unblock delay_hot_cache without treating a commit as a passing test", (t) => {
  // 1. Check-identity parity: `cli-check --flag old` -> `cli-check --flag new` resolves, while distinct file targets stay isolated
  const idOld = extractCheckIdentity("check", "cli-check", "cli-check --flag old");
  const idNew = extractCheckIdentity("check", "cli-check", "cli-check --flag new");
  assert.equal(doesPassResolveFailure(idNew, idOld), true, "changed CLI flag value must resolve prior same-tool failure");

  const idFileA = extractCheckIdentity("check", "cli-check", "cli-check --flag old src/a.ts");
  const idFileB = extractCheckIdentity("check", "cli-check", "cli-check --flag new src/b.ts");
  assert.equal(doesPassResolveFailure(idFileB, idFileA), false, "distinct file targets must still stay isolated");

  const idNodeOld = extractCheckIdentity("check", "", "node scripts/check.mjs --flag old");
  const idNodeNew = extractCheckIdentity("check", "", "node scripts/check.mjs --flag new");
  assert.equal(doesPassResolveFailure(idNodeNew, idNodeOld), true);

  // 2. Transcript: failing `cli-check --flag old` -> passing `cli-check --flag new` clears unresolvedFailures & allows delay_hot_cache
  const flagSteps = [
    hotPlannerTurn(1, 0, [
      { id: "c1", name: "mcp_agy-dart_fast_run_checks", args: { commands: [{ name: "cli-check", command: "cli-check --flag old" }] } }
    ]),
    toolResult(2, "c1", "Checks: 0/1 passed, 1 failed (wall: 50ms)\n\n## [FAIL (exit 1)] cli-check (45ms)\n$ cli-check --flag old\nUnknown flag value: old"),
    hotPlannerTurn(3, 10, [
      { id: "c2", name: "mcp_agy-dart_fast_run_checks", args: { commands: [{ name: "cli-check", command: "cli-check --flag new" }] } }
    ]),
    toolResult(4, "c2", "Checks: 1/1 passed (wall: 45ms)\n\n- [PASS 40ms] cli-check (`cli-check --flag new`): ok")
  ];
  const diagFlag = analyzeTranscriptCache(flagSteps, { ttlSec: 300, nowMs: T0_MS + 20_000 });
  assert.equal(diagFlag.checkStatus.unresolvedFailures.length, 0);
  assert.equal(diagFlag.compactAdvice, "delay_hot_cache", "corrected CLI flag pass must restore delay_hot_cache");

  // 3. Transcript: intentional negative test `cli-validate-name test-a` -> broad suite `npx vitest run` clears zombie & restores delay_hot_cache
  const negThenSuiteSteps = [
    hotPlannerTurn(1, 0, [
      { id: "n1", name: "mcp_agy-dart_fast_run_checks", args: { commands: [{ name: "validate-name", command: "cli-validate-name test-a" }] } }
    ]),
    toolResult(2, "n1", "Checks: 0/1 passed, 1 failed (wall: 30ms)\n\n## [FAIL (exit 1)] validate-name (28ms)\n$ cli-validate-name test-a\nRejected invalid name: test-a"),
    hotPlannerTurn(3, 10, [{ id: "s1", name: "run_command", args: { CommandLine: "npx vitest run" } }]),
    toolResult(4, "s1", "Command exited with code 0.\n\nCommand output:\n42 passed", { exit_code: 0 })
  ];
  const diagNegSuite = analyzeTranscriptCache(negThenSuiteSteps, { ttlSec: 300, nowMs: T0_MS + 20_000 });
  assert.equal(diagNegSuite.checkStatus.unresolvedFailures.length, 0);
  assert.equal(diagNegSuite.compactAdvice, "delay_hot_cache", "broad test suite pass must clear ad-hoc negative test zombie");

  // 4. A commit is not evidence that a failed test ran again.
  const commitSteps = [
    hotPlannerTurn(1, 0, [{ id: "f1", name: "run_command", args: { CommandLine: "npx vitest run tests/payment.test.ts" } }]),
    toolResult(2, "f1", "Command exited with code 1.\nAssertionError: boom", { status: "ERROR", exit_code: 1 }),
    hotPlannerTurn(3, 10, [{ id: "g1", name: "run_command", args: { CommandLine: 'git commit -m "docs" -- README.md' } }]),
    toolResult(4, "g1", "Command exited with code 0.\n[main abc1234] docs\n 1 file changed", { exit_code: 0 })
  ];
  const diagCommit = analyzeTranscriptCache(commitSteps, { ttlSec: 300, nowMs: T0_MS + 20_000 });
  assert.equal(diagCommit.checkStatus.unresolvedFailures.length, 1);
  assert.equal(diagCommit.checkStatus.latestRealFailure.command, "npx vitest run tests/payment.test.ts");
  assert.equal(diagCommit.checkStatus.latestCheck.outcome, "fail");
  assert.notEqual(diagCommit.compactAdvice, "delay_hot_cache");

  // 5. Transcript: multi-turn natural aging without recurrence unblocks delay_hot_cache
  const agedSteps = [
    { type: "USER_INPUT", step_index: 0, created_at: iso(0), content: "turn 1" },
    hotPlannerTurn(1, 5, [
      { id: "n1", name: "mcp_agy-dart_fast_run_checks", args: { commands: [{ name: "neg-probe", command: "cli-validate-name test-a" }] } }
    ]),
    toolResult(2, "n1", "Checks: 0/1 passed, 1 failed (wall: 30ms)\n\n## [FAIL (exit 1)] neg-probe (28ms)\n$ cli-validate-name test-a\nRejected"),
    hotPlannerTurn(3, 10, []),
    { type: "USER_INPUT", step_index: 4, created_at: iso(15), content: "turn 2" },
    hotPlannerTurn(5, 20, []),
    { type: "USER_INPUT", step_index: 6, created_at: iso(25), content: "turn 3" },
    hotPlannerTurn(7, 30, [])
  ];
  const diagAged = analyzeTranscriptCache(agedSteps, { ttlSec: 300, nowMs: T0_MS + 40_000 });
  assert.equal(diagAged.checkStatus.unresolvedFailures.length, 0);
  assert.equal(diagAged.compactAdvice, "delay_hot_cache", "aged ad-hoc failure across >=2 completed turns must not freeze delay_hot_cache");

  // 6. SQLite uses the same resolution rule for a broad test pass.
  const { store, convId, brainRoot } = recoveryFixture(t);
  const wsDir = path.dirname(brainRoot);
  store.recordVerificationResult(convId, {
    kind: "test",
    ruleId: "run_checks",
    command: "cli-validate-name test-a",
    passed: false,
    exitCode: 1,
    failedCommands: [{ name: "validate-name", command: "cli-validate-name test-a" }],
    summary: "Checks: 0/1 passed, 1 failed",
    worktree: wsDir
  });
  store.recordVerificationResult(convId, {
    kind: "test",
    ruleId: "test-runner",
    command: "npx vitest run",
    passed: true,
    exitCode: 0,
    summary: "42 passed",
    worktree: wsDir
  });
  const cp = store.getSessionCheckpoint(convId);
  assert.equal(cp.lastTest?.unresolvedFailures, undefined, "broad test pass must clear ad-hoc CLI failure in SQLite checkpoint");
});

test("Issue #31: commits preserve the original failure and a timed-out build's prior failure across restart", async t => {
  const { store, convId, brainRoot, resume } = recoveryFixture(t);
  const wsDir = path.dirname(brainRoot);
  const dbPath = path.join(wsDir, "test.db");
  store.recordVerificationResult(convId, {
    kind: "test",
    command: "npx vitest run tests/payment.test.ts",
    passed: false,
    exitCode: 1,
    summary: "payment failed",
    failureExcerpt: "PAYMENT_FAILED",
    worktree: wsDir
  });
  const build = { kind: "build", command: "npm run build", passed: false, worktree: wsDir };
  store.recordVerificationResult(convId, { ...build, exitCode: 2, failureExcerpt: "BUILD_FAILED" });
  store.recordVerificationResult(convId, { ...build, timedOut: true, outcome: "timeout" });
  const before = store.getSessionCheckpoint(convId);
  assert.equal(before.lastTest.ok, false);
  assert.equal(before.lastBuild.previousFailure.exitCode, 2);

  const postEnv = {
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_CONFIG_PATH: path.join(wsDir, "nonexistent.json")
  };
  for (const [command, content] of [
    ['git commit --dry-run -m "dry"', "Command exited with code 0.\nChanges to be committed:"],
    ['git commit -m "failed"', "Command exited with code 1.\nnothing to commit"],
    ['git commit -m "docs" -- README.md', "Command exited with code 0.\n[main deadbee] docs\n 1 file changed"]
  ]) {
    store.close();
    runHook(POST_TOOL_USE_HOOK, {
      conversationId: convId, cwd: wsDir,
      toolCall: { name: "run_command", args: { CommandLine: command } },
      toolResponse: { content }
    }, postEnv);
    store.open();
    const after = store.getSessionCheckpoint(convId);
    assert.deepEqual(after.lastTest, before.lastTest, command);
    assert.deepEqual(after.lastBuild, before.lastBuild, command);
  }
  const recovered = (await resume()).sessionCheckpoint;
  assert.equal(recovered.lastTest.exitCode, 1);
  assert.equal(recovered.lastBuild.previousFailure.exitCode, 2);
});

// A real check result lands in SQLite after the planner launches the command,
// before the next user turn. Anchor both clocks to the same synthetic session.
test("Command stage detection preserves long arguments, quoted pipes and trailing verification", () => {
  const arg = "路径😀".repeat(1800);
  const plain = `echo "${arg}"`;
  const quoted = `echo "${arg}|npm test"`;
  for (const cmd of [plain, quoted]) {
    assert.equal(extractFinalPipelineStage("  " + cmd + "  "), cmd);
    assert.equal(isRealVerifyCommand(cmd), false);
    assert.equal(extractFinalPipelineStage(cmd + " | rg ok"), "rg ok");
    assert.equal(isRealVerifyCommand(cmd + " && npm test"), true);
  }
  assert.equal(extractFinalPipelineStage(" \t "), "");
  assert.equal(extractFinalPipelineStage("npm test || echo fallback"), "echo fallback");
});

function recoveryFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-issue31-recovery-"));
  const brainRoot = path.join(root, "brain");
  const dbPath = path.join(root, "test.db");
  const convId = "conv-aged-probe";
  const store = new ContextModeStore({ dbPath });
  t.after(() => {
    // Windows keeps the database locked until the connection is closed.
    store.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  });
  store.open();
  const cmd = "cli-validate-name test-a";
  const record = (offset, fields = {}) => {
    const clock = t.mock.method(Date, "now", () => T0_MS + offset * 1000);
    try {
      store.recordVerificationResult(convId, {
        kind: "test", command: "neg-probe", ruleId: "run_checks", passed: false, exitCode: 1,
        summary: "Checks: 0/1 passed, 1 failed", failedCommands: [{ name: "neg-probe", command: cmd }],
        ...fields
      });
    } finally { clock.mock.restore(); }
  };
  const steps = [
    { type: "USER_INPUT", step_index: 0, created_at: iso(0), content: "禁止修改 prod.yml。" },
    hotPlannerTurn(1, 5, [{ id: "n", name: "mcp_agy-dart_fast_run_checks", args: { commands: [{ name: "neg-probe", command: cmd }] } }]),
    toolResult(2, "n", "Checks: 0/1 passed, 1 failed (wall: 30ms)\n\n## [FAIL (exit 1)] neg-probe (28ms)\n$ " + cmd + "\nRejected"),
    hotPlannerTurn(3, 10),
    { type: "USER_INPUT", step_index: 4, created_at: iso(15), content: "second turn" },
    hotPlannerTurn(5, 20),
    { type: "USER_INPUT", step_index: 6, created_at: iso(25), content: "third turn" },
    hotPlannerTurn(7, 30)
  ];
  const tools = createTools({
    store, getCwd: () => root, getSessionId: () => convId, getDirectConversationId: () => "",
    recoveryBrainRoots: [brainRoot], includeDefaultBrainRoots: false
  });
  const write = (rows) => writeConvBrain(brainRoot, convId, { steps: rows, taskMd: "- [/] Keep an open task\n" }).txPath;
  const anchor = (rows, auto, full = false) => {
    let transcriptPath = write(rows);
    if (full) {
      const copy = path.join(path.dirname(transcriptPath), "transcript_full.jsonl");
      fs.copyFileSync(transcriptPath, copy);
      transcriptPath = copy;
    }
    const out = runHook(PRE_INVOCATION_HOOK, {
      conversationId: convId, cwd: root, transcriptPath, invocationNum: auto ? 1 : 0, lastUserInput: "continue"
    }, { AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: path.join(root, "test.json"), AGY_DART_TEST_BRAIN_ROOTS: brainRoot });
    assert.equal(out.injectSteps?.length, 1);
    return out.injectSteps[0].systemMessage.systemMessage;
  };
  return { store, convId, brainRoot, cmd, steps, record, write, anchor, resume: () => tools.ctx_resume({ sessionId: convId }) };
}

test("Issue #31: manual and automatic compaction plus ctx_resume agree on aged probes without erasing evidence", async (t) => {
  for (const auto of [false, true]) {
    const { store, convId, steps, record, anchor, resume } = recoveryFixture(t);
    store.recordModifiedFiles(convId, ["keep.ts"]);
    record(6);
    const before = store.getSessionCheckpoint(convId);
    assert.equal(before.lastTest.unresolvedFailures.length, 1);
    const episode = auto ? [
      { type: "USER_INPUT", step_index: 8, created_at: iso(35), content: "continue" },
      hotPlannerTurn(9, 40, [{ id: "r", name: "read_file", args: { Path: "keep.ts" } }]),
      toolResult(10, "r", "OK"),
      { type: "CHECKPOINT", step_index: 11, source: "SYSTEM", status: "DONE", created_at: iso(45),
        input_tokens: 3000, cache_read_tokens: 180000, output_tokens: 6000, content: "# Resuming from a compaction\n\nAuto mid-turn compaction" }
    ] : [{ type: "USER_INPUT", step_index: 8, created_at: iso(35), content: "/compact" }];
    const msg = anchor([...steps, ...episode], auto, auto);
    assert.doesNotMatch(msg, /Failing checks|neg-probe|cli-validate-name/);
    for (const term of ["prod.yml", "keep.ts", "Keep an open task", convId]) assert.ok(msg.includes(term), term);
    const result = await resume();
    assert.equal(result.sessionCheckpoint.lastTest, null);
    assert.ok(result.userConstraints.some(x => x.includes("prod.yml")));
    assert.ok(result.openTasks.some(x => x.includes("Keep an open task")));
    assert.deepEqual(store.getSessionCheckpoint(convId), before);
  }
});

test("Issue #31: recognize the verified brain root alias but never another conversation or root", (t) => {
  const { store, convId, brainRoot, steps, record, write } = recoveryFixture(t);
  record(6);
  const original = store.getSessionCheckpoint(convId);
  const compact = write(steps);
  const alias = path.join(path.dirname(brainRoot), "brain-alias");
  fs.symlinkSync(brainRoot, alias, process.platform === "win32" ? "junction" : "dir");
  const view = transcriptPath => recoverSession(convId, {
    store, checkpoint: original, checkpointSessionId: convId, transcriptPath,
    brainRoots: [alias], includeDefaultRoots: false
  }).checkpoint.lastTest;
  assert.equal(view(path.join(alias, path.relative(brainRoot, compact))), null);
  assert.equal(view(fs.realpathSync.native(compact)), null);
  const other = writeConvBrain(alias, "conv-unrelated", { steps }).txPath;
  const foreign = writeConvBrain(path.join(path.dirname(brainRoot), "another-brain"), convId, { steps }).txPath;
  for (const pathToReject of [other, foreign]) assert.deepEqual(view(pathToReject), original.lastTest);
  assert.deepEqual(store.getSessionCheckpoint(convId), original);
});

test("Issue #31: both transcript copies must confirm the same expired probe before resume hides it", async (t) => {
  const { steps, record, write, resume, store, convId } = recoveryFixture(t);
  record(6);
  const original = store.getSessionCheckpoint(convId);
  const compact = write(steps);
  const full = path.join(path.dirname(compact), "transcript_full.jsonl");
  const body = fs.readFileSync(compact, "utf8");
  for (const other of [body.replaceAll("test-a", "test-b"), body + '{"type":"TOOL_RESULT",']) {
    fs.writeFileSync(full, other);
    assert.equal((await resume()).sessionCheckpoint.lastTest.ok, false);
  }
  fs.writeFileSync(full, body);
  assert.equal((await resume()).sessionCheckpoint.lastTest, null);
  assert.deepEqual(store.getSessionCheckpoint(convId), original);
});

test("Issue #31: retain genuine failures when a newer probe expires and keep accurate unresolved counts", async (t) => {
  const { steps, record, write, resume, anchor } = recoveryFixture(t);
  const cmd = "npx vitest run tests/payment.test.ts";
  record(1, { command: "gradle build", kind: "build", ruleId: "gradle" });
  record(2, { command: cmd, ruleId: "test-runner", summary: "payment failure" });
  record(6);
  const msg = anchor([...steps, { type: "USER_INPUT", step_index: 8, created_at: iso(35), content: "/compact" }], false);
  assert.match(msg, /payment\.test\.ts/);
  assert.match(msg, /gradle build/);
  assert.doesNotMatch(msg, /neg-probe|cli-validate-name/);
  write(steps);
  const cp = (await resume()).sessionCheckpoint;
  assert.equal(cp.lastTest.ok, false);
  assert.equal(cp.lastTest.command, cmd);
  assert.equal(cp.lastTest.unresolvedCount, 1);
  assert.equal(cp.lastBuild.ok, false);
  record(37, { ruleId: "test-runner", command: "node --test other.test.js", passed: true, exitCode: 0, summary: "OK" });
  const next = (await resume()).sessionCheckpoint.lastTest;
  assert.equal(next.ok, true);
  assert.equal(next.unresolvedCount, 1);
  assert.equal(next.unresolvedFailures[0].command, cmd);
});

test("Issue #31: missing evidence, incomplete turns, newer retries, timeouts and missing details are never silently dropped", async (t) => {
  const { steps, record, write, resume, cmd } = recoveryFixture(t);
  record(6);
  const read = async () => (await resume()).sessionCheckpoint.lastTest;
  const original = await read();
  assert.equal(original.ok, false);
  for (const rows of [steps.slice(3), steps.slice(0, 7), steps.map((s, i) => i === 4 ? { ...s, created_at: undefined } : s)]) {
    write(rows);
    assert.deepEqual(await read(), original);
  }
  const tx = write(steps);
  fs.appendFileSync(tx, '{"type":"TOOL_RESULT",');
  assert.deepEqual(await read(), original);
  write(steps);
  record(36);
  assert.equal((await read()).unresolvedFailures[0].command, cmd);
  record(37, { timedOut: true, outcome: "timeout" });
  assert.equal((await read()).timedOut, true);
  record(38, { missingDetails: true, missingFailureCount: 1 });
  assert.equal((await read()).missingDetails, true);
});

test("Issue #31: unfamiliar suites, changed arguments and incomplete batches are not expired as probes", async (t) => {
  const { steps, record, write, resume, cmd } = recoveryFixture(t);
  for (const command of ["flutter test", "dart test", "node tests/payment.test.mjs", "company-ci run"]) {
    const rows = JSON.parse(JSON.stringify(steps).replaceAll(cmd, command).replaceAll("neg-probe", "unit-test"));
    assert.equal(analyzeTranscriptCache(rows).checkStatus.unresolvedFailures.length, 1, command);
  }
  assert.equal(analyzeTranscriptCache(steps.slice(0, 7)).checkStatus.unresolvedFailures.length, 1);
  write(steps);
  record(6, { failedCommands: [{ name: "neg-probe", command: cmd + " --flag new" }] });
  assert.equal((await resume()).sessionCheckpoint.lastTest.ok, false);
  record(7, { summary: "Checks: 0/2 passed, 2 failed" });
  assert.equal((await resume()).sessionCheckpoint.lastTest.ok, false);
});

test("Issue #31: passing an unrelated suite does not erase a failed language suite or standalone script", async (t) => {
  for (const command of ["dart test", "flutter test", "node tests/payment.test.mjs"]) {
    const { record, resume, steps, write, cmd } = recoveryFixture(t);
    const rows = JSON.parse(JSON.stringify(steps).replaceAll(cmd, command));
    rows.push(
      hotPlannerTurn(8, 35, [{ id: "v", name: "run_checks", args: { commands: [{ name: "suite", command: "npx vitest run" }] } }]),
      toolResult(9, "v", "Checks: 1/1 passed (wall: 30ms)\n\n## [PASS] suite (28ms)\n$ npx vitest run\nOK")
    );
    write(rows);
    assert.equal(analyzeTranscriptCache(rows).checkStatus.unresolvedFailures[0]?.command, command);
    record(6, { command, ruleId: "test-runner", summary: "true failure" });
    for (const pass of ["npx vitest run", "npm test"]) {
      record(36, { command: pass, passed: true, ruleId: "test-runner", exitCode: 0, summary: "OK" });
      assert.equal((await resume()).sessionCheckpoint.lastTest.unresolvedFailures?.[0].command, command);
    }
    record(38, { command, ruleId: "test-runner", passed: true, exitCode: 0, summary: "OK" });
    assert.equal((await resume()).sessionCheckpoint.lastTest.unresolvedFailures, undefined);
  }
});

test("Recovery 05: negative-payment is a real failing test after two turns, including unknown runners", async (t) => {
  for (const command of ["python tests/payment_negative.py", "bundle exec rspec spec/payment_spec.rb"]) {
    const { steps, cmd, record, anchor, resume } = recoveryFixture(t);
    const rows = JSON.parse(JSON.stringify(steps).replaceAll(cmd, command).replaceAll("neg-probe", "negative-payment"));
    rows[2].content = rows[2].content.replace("Rejected", "AssertionError: payment");
    const signal = extractVerificationSignal("run_checks", rows[1].tool_calls[0].args, rows[2].content);
    assert.equal(signal?.passed, false);
    record(6, signal);
    rows.push({ type: "USER_INPUT", step_index: 8, created_at: iso(35), content: "/compact" });
    const text = anchor(rows, false);
    const slot = (await resume()).sessionCheckpoint.lastTest;
    assert.equal(slot?.unresolvedFailures?.[0]?.command, command);
    assert.match(text, /Failing checks:.*negative-payment/);
    assert.equal(analyzeTranscriptCache(rows).checkStatus.unresolvedFailures[0]?.command, command);
  }
});

// Feed identical receipts into the live transcript and the post-tool SQLite path.
function verificationReplay(t) {
  const { store, convId, write, resume, anchor, brainRoot } = recoveryFixture(t);
  const cwd = path.dirname(brainRoot);
  const rows = [{ type: "USER_INPUT", step_index: 0, created_at: iso(0), content: "Run tests" }];
  const run = (commands, passed, shown = commands.length, count = commands.length) => {
    const n = rows.length, id = "run-" + n, args = { commands, cwd };
    const header = passed ? `Checks: ${count}/${count} passed` : `Checks: 0/${count} passed, ${count} failed`;
    const content = [header + " (wall: 30ms)", ...commands.slice(0, shown).map(c =>
      `## [${passed ? "PASS" : "FAIL (exit 1)"}] ${c.name} (28ms)\n$ ${c.command}\n${passed ? "OK" : "AssertionError"}`
    )].join("\n\n");
    const signal = extractVerificationSignal("run_checks", args, content);
    assert.equal(signal?.passed, passed);
    store.recordVerificationResult(convId, signal);
    rows.push(hotPlannerTurn(n, n, [{ id, name: "run_checks", args }]), toolResult(n + 1, id, content));
    write(rows);
  };
  return {
    cwd, run,
    reopen: () => { store.close(); store.open(); },
    checkpoint: async () => (await resume()).sessionCheckpoint.lastTest,
    live: () => analyzeTranscriptCache(rows).checkStatus.unresolvedFailures,
    compact: () => anchor([...rows, { type: "USER_INPUT", step_index: rows.length, created_at: iso(rows.length), content: "/compact" }], false)
  };
}

const suites = Array.from({ length: 6 }, (_, i) => ({ name: "suite" + (i + 1), command: `node --test tests/t${i + 1}.test.js` }));

test("Issue #31: a partial retry followed by a commit keeps the other failure in both compaction paths", async t => {
  for (const auto of [false, true]) {
    const { store, convId, brainRoot, anchor, resume } = recoveryFixture(t);
    const cwd = path.dirname(brainRoot);
    const env = { AGY_DART_DB_PATH: path.join(cwd, "test.db"), AGY_DART_CONFIG_PATH: path.join(cwd, "test.json") };
    const rows = [{ type: "USER_INPUT", step_index: 0, created_at: iso(0), content: "Run tests" }];
    const deliver = (name, args, content) => {
      const n = rows.length, id = "c" + n;
      runHook(POST_TOOL_USE_HOOK, {
        conversationId: convId, cwd, toolCall: { id, name, args }, toolResponse: { content }
      }, env);
      rows.push(hotPlannerTurn(n, n, [{ id, name, args }]), toolResult(n + 1, id, content));
    };
    const [a, b] = suites;
    const retry = c => deliver("run_checks", { cwd, commands: [c] },
      `Checks: 1/1 passed\n\n## [PASS] ${c.name}\n$ ${c.command}\nOK`);
    deliver("run_checks", { cwd, commands: [a, b] },
      `Checks: 0/2 passed, 2 failed\n\n## [FAIL (exit 1)] ${a.name}\n$ ${a.command}\nError: A_FAILED\n\n` +
      `## [FAIL (exit 2)] ${b.name}\n$ ${b.command}\nError: B_FAILED`);
    retry(a);
    const before = store.getSessionCheckpoint(convId).lastTest;
    assert.equal(before.ok, true);
    assert.equal(before.unresolvedCount, 1);
    assert.equal(before.unresolvedFailures[0].exitCode, 2);
    assert.match(before.unresolvedFailures[0].failureExcerpt, /B_FAILED/);
    deliver("run_command", { CommandLine: 'git add README.md && git commit -m "docs"' },
      "Command exited with code 0.\n[main abcdef0] docs\n 1 file changed");
    const boundary = auto
      ? { type: "CHECKPOINT", source: "SYSTEM", status: "DONE", input_tokens: 3000, cache_read_tokens: 180000,
          output_tokens: 6000, content: "# Resuming from a compaction\n\nAuto mid-turn compaction" }
      : { type: "USER_INPUT", content: "/compact" };
    rows.push({ ...boundary, step_index: rows.length, created_at: iso(12) });
    const msg = anchor(rows, auto);
    assert.match(msg, /Failing checks:.*t2\.test\.js/);
    assert.doesNotMatch(msg, /Failing checks:.*t1\.test\.js/);
    assert.deepEqual(store.getSessionCheckpoint(convId).lastTest, before);
    const recovered = (await resume()).sessionCheckpoint.lastTest;
    assert.equal(recovered.unresolvedCount, 1);
    assert.equal(recovered.unresolvedFailures[0].command, b.command);
    assert.equal(recovered.unresolvedFailures[0].exitCode, 2);
    assert.match(recovered.unresolvedFailures[0].failureExcerpt, /B_FAILED/);
    const pending = () => analyzeTranscriptCache(rows, { workspaceCwd: cwd }).checkStatus.unresolvedFailures;
    assert.deepEqual(pending().map(f => f.command), [b.command]);
    retry(b);
    assert.equal(pending().length, 0);
    assert.equal((await resume()).sessionCheckpoint.lastTest.unresolvedCount ?? 0, 0);
  }
});

async function verifyIndependentSelections(t, failed, other) {
  const { run, checkpoint, live, compact, reopen } = verificationReplay(t);
  const item = command => ({ name: "payment", command });
  run([item(failed)], false);
  const original = (await checkpoint()).unresolvedFailures[0];
  assert.equal(original.command, failed);
  reopen();
  run([item(other)], true);
  assert.deepEqual(live().map(f => f.command), [failed], other);
  assert.match(compact(), /Failing checks:/);
  const resumed = await checkpoint();
  assert.equal(resumed.unresolvedCount, 1);
  assert.deepEqual(resumed.unresolvedFailures, [original]);
  run([item(failed)], true);
  assert.deepEqual(live(), []);
  assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
}

for (const [failed, other] of [
  ["npm run test:API", "npm run test:api"],
  ["npx playwright test --config=mobile.ts e2e/pay.spec.ts", "npx playwright test --config desktop.ts e2e/pay.spec.ts"],
  ["pytest -c staging.ini tests/pay.py", "pytest -c prod.ini tests/pay.py"],
  ["npx vitest run --environment jsdom tests/pay.js", "npx vitest run --environment=node tests/pay.js"],
  ["npm test -- --environment jsdom", "npm test"]
]) {
  test("#31 only the original script or configuration clears " + failed, async t => {
    await verifyIndependentSelections(t, failed, other);
  });
}

test("#31 a stored pre-upgrade key cannot erase the script case or test configuration", () => {
  const id = command => extractCheckIdentity("test", "payment", command);
  for (const [command, checkKey, other, retry] of [
    ["npm run test:API", "test:pkg-script:script:test:api", "npm run test:api", "npm run-script test:API"],
    ["npx playwright test -c mobile.ts e2e/pay.spec.ts", "test:playwright:e2e/pay.spec.ts",
      "npx playwright test e2e/pay.spec.ts", "npx playwright test --config=mobile.ts e2e/pay.spec.ts"],
    ["pytest -c staging.ini tests/pay.py", "test:pytest:tests/pay.py", "pytest tests/pay.py", "pytest -c=staging.ini tests/pay.py"],
    // v1.22.6 hashed the case-sensitive filter but still omitted the configuration.
    ["pytest -c staging.ini tests/pay.py -k premium",
      "test:pytest:selection:9148f31262db87c1e71bf935e5e339a5c67f11bd17d1473499efaf20b21aaeb9",
      "pytest tests/pay.py -k premium", "pytest -c staging.ini tests/pay.py -k premium"],
    ["npx vitest run --environment Custom tests/pay.js", "test:vitest:tests/pay.js",
      "npx vitest run --environment custom tests/pay.js", "npx vitest run --environment=Custom tests/pay.js"]
  ]) {
    const old = { kind: "test", name: "payment", command, checkKey };
    assert.equal(checkResolution([id(other)])(old), false, other);
    assert.equal(checkResolution([id(retry)])(old), true, retry);
    const batch = { batchKeys: [checkKey], batchCommands: [old], batchTotalCount: 1, _scopedBatch: true };
    assert.equal(doesBatchPassResolveMissingFailure([id(other)], batch), false, other);
    assert.equal(doesBatchPassResolveMissingFailure([id(retry)], batch), true, retry);
  }
});

test("#31 distinct paths with a common suffix survive compaction and resolve independently", async t => {
  const local = "node --test tests/pay.test.js";
  const nested = "node --test packages/app/tests/pay.test.js";
  await verifyIndependentSelections(t, nested, local);
  await verifyIndependentSelections(t, local, nested);
  await verifyIndependentSelections(t, nested, "node --test pay.test.js");
  await verifyIndependentSelections(t, "pytest app/tests/pay.py::test_user", "pytest tests/pay.py::test_user");
});

test("#31 case-sensitive test filters identify different tests even in the same file", async t => {
  const cmd = pattern => `node --test --test-name-pattern=${pattern} tests/payment.js`;
  await verifyIndependentSelections(t, cmd("ADMIN"), cmd("admin"));
  await verifyIndependentSelections(t, cmd("admin"), cmd("ADMIN"));
  await verifyIndependentSelections(t, "pytest tests/pay.py::test_ADMIN", "pytest tests/pay.py::test_admin");
});

test("#31 Node shards and Vitest discovery options preserve independent failures after compaction", async t => {
  for (const option of ["--test-shard", "--dir", "--root", "--config"]) {
    const pair = option === "--test-shard"
      ? ["1/2", "2/2"].map(v => `node --test --test-shard=${v} a.test.js b.test.js`)
      : ["a", "b"].map(v => `npx vitest run ${option} packages/${v}${option === "--config" ? "/vitest.config.ts" : ""}`);
    await verifyIndependentSelections(t, ...pair);
  }
});

test("#31 Vitest aliases retry the same case-sensitive name in either direction", async t => {
  const { run, checkpoint, live } = verificationReplay(t);
  const item = arg => ({ name: "payment", command: "npx vitest run " + arg + " tests/pay.test.js" });
  for (const [a, b] of [["-t ADMIN", "--testNamePattern=ADMIN"], ["--testNamePattern ADMIN", "-t ADMIN"]]) {
    run([item(a)], false);
    run([item("-t admin")], true);
    assert.equal((await checkpoint()).unresolvedCount, 1);
    run([item(b)], true);
    assert.deepEqual(live(), []);
    assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
  }
});

test("#31 package wrappers keep forwarded test scopes and the selected package directory", () => {
  for (const args of ["npm test -- --test-shard=@/2 a.js b.js", "pnpm test --config packages/@/vitest.config.ts",
    "npm test -- --dir packages/@", "npm --prefix packages/@ test", "pnpm --dir=packages/@ test"]) {
    const id = value => extractCheckIdentity("test", "pay", args.replace("@", value));
    assert.equal(doesPassResolveFailure(id(2), id(1)), false, args);
    assert.equal(doesPassResolveFailure(id(1), id(1)), true, args);
  }
});

const paymentCases = ["checkout_alpha", "checkout_bravo"];
function paymentChecks(prefix) {
  return paymentCases.map(id => ({ name: "payment", command:
    `node --test --test-name-pattern="common|${prefix}|${id}" tests/pay.js` }));
}

test("#31 compacted long selectors remain distinguishable and only exact retries resolve them", async t => {
  const { run, checkpoint, live, compact } = verificationReplay(t);
  const checks = paymentChecks("支付🚀".repeat(90));
  for (const c of checks) run([c], false);
  run([suites[0]], true);
  assert.match(compact(), /Failing checks:/);
  const failures = (await checkpoint()).unresolvedFailures;
  assert.equal(failures.length, 2);
  assert.equal(new Set(failures.map(f => f.command)).size, 2);
  for (const id of paymentCases) {
    const entry = failures.find(f => f.command.includes(id));
    assert.ok(entry, id);
    assert.doesNotMatch(entry.command, /\uFFFD/);
    assert.ok(Buffer.byteLength(entry.command) <= 512);
    assert.match(entry.command, /…/);
    assert.doesNotMatch(entry.checkKey, /checkout_/);
  }
  run([checks[0]], true);
  assert.equal(live().length, 1);
  assert.match((await checkpoint()).unresolvedFailures[0].command, /checkout_bravo/);
  run([checks[1]], true);
  assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
});

test("#31 memory uses failure identity before abbreviating two equal-error commands", async t => {
  const { run, checkpoint, cwd } = verificationReplay(t);
  for (const c of paymentChecks("suite".repeat(18))) run([c], false);
  run([suites[0]], true);
  const lastTest = await checkpoint();
  assert.equal(lastTest.unresolvedCount, 2);
  const cfg = { memoryBank: true, memoryAutoDistill: true, memoryDir: path.join(cwd, "mem") };
  for (let i = 0; i < 2; i++) {
    const result = distillSessionToMemory({ workspaceDir: cwd, cfg, checkpoint: { lastTest },
      conversationId: "long-name", syncFts: false });
    assert.ok(result.ok);
    const body = fs.readFileSync(path.join(cfg.memoryDir, "topics", "pitfalls.md"), "utf8");
    assert.equal(body.match(/^### /gm)?.length, 2);
    for (const id of paymentCases) assert.ok(body.includes(id), id);
  }
});

test("#31 a suite or partial retry must cover the failed workspaces and projects", async t => {
  const { run, checkpoint, live } = verificationReplay(t);
  const job = command => [{ name: "check", command }];
  for (const [failed, partial, complete = failed] of [
    ["npm -w packages/api test", "npm test"],
    ["pnpm --filter api test", "pnpm test"],
    ["npm -w api -w web test", "npm -w api test", "npm -w web -w api test"],
    ["npx vitest run --project api --project web", "npx vitest run --project api"],
    ["cargo test -p api", "cargo test"]
  ]) {
    run(job(failed), false);
    run(job(partial), true);
    assert.equal((await checkpoint()).unresolvedCount, 1, partial);
    assert.deepEqual(live().map(f => f.command), [failed]);
    run(job(complete), true);
    assert.equal((await checkpoint()).unresolvedCount ?? 0, 0, complete);
    assert.deepEqual(live(), []);
  }
});

test("#31 file-wide retries cover abbreviated test names only in the same file and scope", async t => {
  const { run, checkpoint, live } = verificationReplay(t);
  const command = cmd => [{ name: "payment", command: cmd }];
  for (const [suite, filter] of [
    ["node --test", "--test-name-pattern="],
    ["npx vitest run --config child.ts", "-t "]
  ]) {
    const selected = suite + " " + filter + "x".repeat(560) + " tests/pay.js";
    run(command(selected), false);
    for (const other of [suite + " tests/other.js", suite + " " + filter + "other tests/pay.js",
      "npx vitest run --config other.ts tests/pay.js"]) {
      run(command(other), true);
      const slot = await checkpoint();
      assert.equal(slot.unresolvedCount, 1, other);
      assert.doesNotMatch(JSON.stringify(slot), /_fileScope|_identity|x{500}/);
      assert.equal(live().length, 1);
    }
    run(command(suite + " tests/pay.js"), true);
    assert.deepEqual(live(), []);
    assert.equal((await checkpoint()).unresolvedCount ?? 0, 0, selected);
  }
});

test("#31 compact notices keep short Unicode selectors and the total byte budget", async t => {
  const { run, compact } = verificationReplay(t);
  for (const id of ["支付已完成", "支付已取消"]) {
    run([{ name: "pay", command: `node --test --test-name-pattern=${id} tests/订单结算/付款流程.test.js` }], false);
  }
  const notice = compact();
  assert.match(notice, /支付已完成/);
  assert.match(notice, /支付已取消/);
  assert.ok(Buffer.byteLength(notice) <= 1500);
});

test("#31 a verified inline legacy retry consumes the original receipt just like run_checks", async t => {
  const prefix = "suite".repeat(105);
  const [item] = paymentChecks(prefix);
  const verify = item.command;
  const { convId, brainRoot, cwd, write, resume } = seedOldFailure(t, {
    name: verify.slice(0, 80), command: verify.slice(0, 512), exitCode: 1, ruleId: "apply_edits_verify",
    checkKey: `test:node-test:filter:common|${prefix}|checkout_alpha|tests/pay.js`
  });
  const call = verify => ({ id: "edit", name: "apply_edits", args: { cwd, verify } });
  write([hotPlannerTurn(1, 19, [call(verify)]),
    toolResult(2, "edit", "Verify [FAIL]: Error: payment", { created_at: iso(20.1) }),
    { type: "CHECKPOINT", step_index: 3, compacted: true, created_at: iso(21) }]);
  const pass = cmd => runHook(POST_TOOL_USE_HOOK, {
    conversationId: convId, cwd, toolCall: call(cmd), toolResponse: { content: "Verify [PASS]: OK" }
  }, { AGY_DART_DB_PATH: path.join(cwd, "test.db"), AGY_DART_CONFIG_PATH: path.join(cwd, "test.json"),
    AGY_DART_TEST_BRAIN_ROOTS: brainRoot });
  const pending = async () => (await resume()).sessionCheckpoint.lastTest;
  assert.match((await pending()).unresolvedFailures[0].command, /checkout_alpha/);
  pass(verify.replace("alpha", "ALPHA"));
  assert.equal((await pending()).unresolvedCount, 1);
  pass(verify);
  assert.equal((await pending()).unresolvedCount ?? 0, 0);
});

test("#31 a short file retry resolves an old clipped selector only with a matching receipt", async t => {
  const prefix = "suite".repeat(105);
  const [item] = paymentChecks(prefix);
  const { cwd, write, retry, resume } = seedOldFailure(t, {
    name: item.name, command: item.command.slice(0, 512), exitCode: 1,
    checkKey: `test:node-test:filter:common|${prefix}|checkout_alpha|tests/pay.js`
  });
  const file = [{ name: item.name, command: "node --test tests/pay.js" }];
  const pending = async () => (await resume()).sessionCheckpoint.lastTest.unresolvedCount ?? 0;
  retry(file);
  assert.equal(await pending(), 1);
  write([hotPlannerTurn(1, 19, [{ id: "orig", name: "run_checks", args: { cwd, commands: [item] } }]),
    toolResult(2, "orig", "Checks: 0/1 passed, 1 failed\n\n## [FAIL (exit 1)] payment\n$ " +
      item.command + "\nError: checkout_alpha", { created_at: iso(20.1) })]);
  retry(file);
  assert.equal(await pending(), 0);
});

test("#31 a clipped old single check cannot be replaced by a default-scope retry", async t => {
  const files = Array.from({ length: 25 }, (_, i) => `tests/checkout/part-${i}.test.js`);
  const root = { name: "check", command: "npm test -- " + files.join(" ") };
  const child = { name: "check", command: "npm --prefix child test -- " + files.join(" ") };
  const { cwd, write, retry, resume } = seedOldFailure(t, {
    name: child.name, command: child.command.slice(0, 512), exitCode: 1,
    checkKey: "test:pkg-test:" + files.slice().sort().join("|")
  });
  const pending = async () => (await resume()).sessionCheckpoint.lastTest.unresolvedCount ?? 0;
  retry([root], "Checks: 0/1 passed, 1 failed\n\n## [FAIL (exit 1)] check\n$ " + root.command + "\nError: root");
  assert.equal(await pending(), 2);
  retry([root]);
  assert.equal(await pending(), 1);
  write([hotPlannerTurn(1, 19, [{ id: "orig", name: "run_checks", args: { cwd, commands: [child] } }]),
    toolResult(2, "orig", "Checks: 0/1 passed, 1 failed\n\n## [FAIL (exit 1)] check\n$ " + child.command +
      "\nError: child", { created_at: iso(20.1) })]);
  retry([child]);
  assert.equal(await pending(), 0);
});

test("#31 a clipped v1.22.5 selector needs its original receipt before a retry can resolve it", async t => {
  const { store, convId, brainRoot, write, resume } = recoveryFixture(t);
  const cwd = path.dirname(brainRoot);
  const prefix = "suite".repeat(105);
  const checks = paymentChecks(prefix);
  const rows = [];
  const args = item => ({ cwd, commands: [item] });
  const receipt = (item, ok) => (ok ? "Checks: 1/1 passed" : "Checks: 0/1 passed, 1 failed") +
    "\n\n## [" + (ok ? "PASS" : "FAIL (exit 1)") + "] payment\n$ " + item.command + "\n" + (ok ? "OK" : "Error: payment");
  const legacy = checks.map((item, index) => {
    const n = rows.length + 1, id = String(n);
    rows.push(hotPlannerTurn(n, n, [{ id, name: "run_checks", args: args(item) }]), toolResult(n + 1, id, receipt(item, false)));
    return { kind: "test", name: "payment", command: item.command.slice(0, 512), exitCode: 1,
      checkKey: `test:node-test:filter:common|${prefix}|${paymentCases[index]}|tests/pay.js`, at: iso(n + 1) };
  });
  store.recordModifiedFiles(convId, ["a.js"], { worktree: cwd });
  store.db.prepare("UPDATE session_checkpoints SET last_test_json=? WHERE session_id=?").run(JSON.stringify({
    ruleId: "run_checks", ok: false, ...legacy[1], unresolvedFailures: legacy
  }), convId);
  const retry = (item) => runHook(POST_TOOL_USE_HOOK, {
    conversationId: convId, cwd, toolCall: { name: "run_checks", args: args(item) }, toolResponse: { content: receipt(item, true) }
  }, { AGY_DART_DB_PATH: path.join(cwd, "test.db"), AGY_DART_CONFIG_PATH: path.join(cwd, "test.json"),
    AGY_DART_TEST_BRAIN_ROOTS: brainRoot });
  const count = () => store.getSessionCheckpoint(convId).lastTest.unresolvedCount ?? 0;
  retry(checks[0]);
  assert.equal(count(), 2, "missing original receipt");
  const conflict = { ...checks[0], command: checks[0].command.replace("alpha", "ALPHA") };
  write([...rows, hotPlannerTurn(5, 5, [{ id: "other", name: "run_checks", args: args(conflict) }]),
    toolResult(6, "other", receipt(conflict, false))]);
  retry(checks[0]);
  assert.equal(count(), 2, "contradictory originals");
  write(rows);
  const recovered = (await resume()).sessionCheckpoint.lastTest.unresolvedFailures;
  for (const id of paymentCases) assert.ok(recovered.some(f => f.command.includes(id)), id);
  const cfg = { memoryBank: true, memoryAutoDistill: true, memoryDir: path.join(cwd, "old-memory") };
  const distilled = distillSessionToMemory({ store, workspaceDir: cwd, cfg, conversationId: convId,
    sessionId: convId, brainRoots: [brainRoot], syncFts: false });
  assert.ok(distilled.ok);
  const body = fs.readFileSync(path.join(cfg.memoryDir, "topics", "pitfalls.md"), "utf8");
  for (const id of paymentCases) assert.ok(body.includes(id), "memory needs " + id);
  assert.equal(count(), 2, "reading recovered evidence must not change the ledger");
  retry(conflict);
  assert.equal(count(), 2, "lossy legacy key is insufficient");
  retry(checks[0]);
  assert.equal(count(), 1);
  retry(checks[1]);
  assert.equal(count(), 0);
  assert.equal((await resume()).sessionCheckpoint.lastTest.unresolvedCount ?? 0, 0);
});

function seedOldFailure(t, fields) {
  const fixture = recoveryFixture(t);
  const { store, convId, brainRoot } = fixture;
  const cwd = path.dirname(brainRoot);
  store.recordModifiedFiles(convId, ["a.js"], { worktree: cwd });
  const failure = { kind: "test", at: iso(20), ...(typeof fields === "function" ? fields(cwd) : fields) };
  store.db.prepare("UPDATE session_checkpoints SET last_test_json=? WHERE session_id=?")
    .run(JSON.stringify({ ruleId: "run_checks", ok: false, ...failure, unresolvedFailures: [failure] }), convId);
  const retry = (commands, content = `Checks: ${commands.length}/${commands.length} passed`, id) => runHook(POST_TOOL_USE_HOOK, {
    conversationId: convId, cwd, toolCall: { id, name: "run_checks", args: { cwd, commands } },
    toolResponse: { content }
  }, { AGY_DART_DB_PATH: path.join(cwd, "test.db"), AGY_DART_CONFIG_PATH: path.join(cwd, "test.json"),
    AGY_DART_TEST_BRAIN_ROOTS: brainRoot });
  return { ...fixture, cwd, retry };
}

test("#31 an earlier receipt cannot supply a missing v1.22.5 selector after compaction", async t => {
  const prefix = "suite".repeat(105);
  const [earlier] = paymentChecks(prefix);
  const { store, convId, brainRoot, cwd, write, resume, retry } = seedOldFailure(t, {
    name: "payment", command: earlier.command.slice(0, 512), exitCode: 1, failureExcerpt: "Error: checkout_ALPHA",
    checkKey: `test:node-test:filter:common|${prefix}|checkout_alpha|tests/pay.js`
  });
  const call = id => ({ id, name: "run_checks", args: { cwd, commands: [earlier] } });
  const rows = [hotPlannerTurn(1, 1, [call("old")]), toolResult(2, "old",
    "Checks: 0/1 passed, 1 failed\n\n## [FAIL (exit 1)] payment\n$ " + earlier.command + "\nError: checkout_alpha",
    { created_at: iso(2) }), hotPlannerTurn(3, 4, [call("fixed")]), toolResult(4, "fixed", "Checks: 1/1 passed")];
  const compact = { type: "CHECKPOINT", step_index: 5, compacted: true, created_at: iso(21) };
  const untimed = [rows[0], { ...rows[1], created_at: undefined }];
  for (const history of [rows, rows.slice(0, 2), [...rows.slice(0, 2), hotPlannerTurn(3, 20.5)],
    [...untimed, hotPlannerTurn(3, 4)], [...untimed, ...rows.slice(2)]]) {
    const file = write([...history, compact]);
    if (history[1].created_at === undefined) {
      fs.writeFileSync(path.join(path.dirname(file), "transcript_full.jsonl"), untimed.map(r => JSON.stringify(r)).join("\n") + "\n");
    }
    const pending = (await resume()).sessionCheckpoint.lastTest.unresolvedFailures;
    assert.doesNotMatch(pending[0].command, /checkout_alpha/);
    assert.match(pending[0].failureExcerpt, /checkout_ALPHA/);
  }
  const cfg = { memoryBank: true, memoryAutoDistill: true, memoryDir: path.join(cwd, "mem") };
  distillSessionToMemory({ store, workspaceDir: cwd, cfg, conversationId: convId, sessionId: convId,
    brainRoots: [brainRoot], syncFts: false });
  const memory = fs.readFileSync(path.join(cfg.memoryDir, "topics", "pitfalls.md"), "utf8");
  assert.doesNotMatch(memory, /checkout_alpha/);
  assert.match(memory, /checkout_ALPHA/);
  retry([earlier]);
  assert.equal((await resume()).sessionCheckpoint.lastTest.unresolvedCount, 1);
});

for (const [reason, resultAt, stored, resolves] of [
  ["conflicting cause", 19.76, "Error: checkout_ALPHA", false],
  ["untimed conflict", null, "Error: checkout_ALPHA", false],
  ["overlapping conflict", 20.005, "Error: checkout_ALPHA", false],
  ["generic setup failure", 19.76, "Error: failed during setup", false],
  ["untimed setup failure", null, "Error: failed during setup", false],
  ["corroborated delayed hook", 19.96, "Error: checkout_alpha", true]
]) {
  test("#31 rapid legacy failures, " + reason, async t => {
    const prefix = "suite".repeat(105);
    const [earlier] = paymentChecks(prefix);
    const prior = stored.replace("ALPHA", "alpha");
    const { store, convId, brainRoot, cwd, write, resume, retry } = seedOldFailure(t, {
      name: "payment", command: earlier.command.slice(0, 512), exitCode: 1, failureExcerpt: stored,
      checkKey: `test:node-test:filter:common|${prefix}|checkout_alpha|tests/pay.js`
    });
    write([hotPlannerTurn(1, 19, [{ id: "prev", name: "run_checks", args: { cwd, commands: [earlier] } }]),
      toolResult(2, "prev", "Checks: 0/1 passed, 1 failed\n\n## [FAIL (exit 1)] payment\n$ " +
        earlier.command + "\n" + prior, { created_at: resultAt === null ? undefined : iso(resultAt) }),
      { type: "CHECKPOINT", step_index: 3, compacted: true, created_at: iso(21) }]);
    const cfg = { memoryBank: true, memoryAutoDistill: true, memoryDir: path.join(cwd, "mem") };
    distillSessionToMemory({ store, workspaceDir: cwd, cfg, conversationId: convId, sessionId: convId,
      brainRoots: [brainRoot], syncFts: false });
    const memory = fs.readFileSync(path.join(cfg.memoryDir, "topics", "pitfalls.md"), "utf8");
    if (!resolves) assert.doesNotMatch(memory, /checkout_alpha/);
    assert.ok(memory.includes(stored));
    retry([earlier]);
    assert.equal(store.getSessionCheckpoint(convId).lastTest.unresolvedCount ?? 0, resolves ? 0 : 1);
    for (let i = 0; i < 2; i++) {
      const pending = (await resume()).sessionCheckpoint.lastTest.unresolvedFailures ?? [];
      assert.equal(pending.length, resolves ? 0 : 1);
      if (resolves) continue;
      assert.equal(pending[0].failureExcerpt, stored);
      assert.doesNotMatch(pending[0].command, /checkout_alpha/);
    }
  });
}

function oldBatch(t, commands, batchKeys) {
  const fixture = seedOldFailure(t, {
    missingDetails: true, missingFailureCount: 2, batchTotalCount: 2, batchKeys,
    command: "alpha, bravo", checkKey: "run_checks:missing:" + batchKeys.join(","),
    batchCommands: commands.map(c => ({ ...c, command: c.command.slice(0, 120).trim() }))
  });
  const { cwd, write } = fixture;
  write([hotPlannerTurn(1, 19, [{ id: "first", name: "run_checks", args: { cwd, commands } }]),
    toolResult(2, "first", "Checks: 0/2 passed, 2 failed", { created_at: iso(19.95) }),
    { type: "CHECKPOINT", step_index: 3, compacted: true, created_at: iso(21) }]);
  return fixture;
}

for (const length of [0, 147]) test(`#31 a default failure must not overwrite a v1.22.5 child batch (padding ${length})`, async t => {
  const files = ["alpha", "bravo"].map(name => ({ name, file: "tests/" + "q".repeat(length) + name + ".js" }));
  const suite = flags => files.map(({ name, file }) => ({ name, command: "npm " + flags + "test -- " + file }));
  const child = suite("--prefix child "), root = suite("");
  const { store, convId, resume, retry } = oldBatch(t, child, files.map(f => "test:pkg-test:" + f.file));
  const count = async expected => {
    assert.equal(store.getSessionCheckpoint(convId).lastTest.unresolvedCount ?? 0, expected);
    for (let i = 0; i < 2; i++) {
      const slot = (await resume()).sessionCheckpoint.lastTest;
      assert.equal(slot.unresolvedCount ?? 0, expected);
      assert.doesNotMatch(JSON.stringify(slot), /_scopedBatch|_batchIdentities/);
      if (expected) assert.match(JSON.stringify(slot.unresolvedFailures), /--prefix child/);
    }
  };
  await count(2);
  for (let i = 0; i < 2; i++) {
    retry(root, "Checks: 0/2 passed, 2 failed");
    await count(4);
  }
  retry(root);
  await count(2);
  retry(child);
  await count(0);
});

test("#31 a default failure must not overwrite a v1.22.6 batch with a different configuration", async t => {
  const names = ["alpha", "bravo"];
  const suite = flags => names.map(name => ({ name, command: "pytest " + flags + "tests/" + name + ".py" }));
  const batchKeys = names.map(name => "test:pytest:tests/" + name + ".py");
  const staging = suite("-c staging.ini "), defaults = suite("");
  const { retry, resume } = seedOldFailure(t, {
    missingDetails: true, missingFailureCount: 2, batchTotalCount: 2, _scopedBatch: true,
    command: "alpha, bravo", checkKey: "run_checks:missing:" + batchKeys.join(","), batchKeys, batchCommands: staging
  });
  const pending = async () => (await resume()).sessionCheckpoint.lastTest.unresolvedCount ?? 0;
  assert.equal(await pending(), 2);
  retry(defaults, "Checks: 0/2 passed, 2 failed");
  assert.equal(await pending(), 4);
  retry(defaults);
  assert.equal(await pending(), 2);
  retry(staging);
  assert.equal(await pending(), 0);
});

// v1.22.6 sorted the directory keys, but kept command previews in call order
// without their directories. Two old keys can share a suffix after an upgrade.
function mixedDirectoryBatch(t, selected, plain, suffix) {
  const commands = [{ name: "alpha", command: selected, cwd: "foo" },
    { name: "bravo", command: plain, cwd: "bar" }];
  const fixture = seedOldFailure(t, cwd => {
    const batchKeys = commands.map(c => checkDirectoryKey(c.cwd, cwd) + suffix).sort();
    return { command: "alpha, bravo", missingDetails: true, missingFailureCount: 2,
      batchTotalCount: 2, _scopedBatch: true, checkKey: "run_checks:missing:" + batchKeys.join(","),
      batchKeys, batchCommands: commands.map(({ name, command }) => ({ name, command: command.slice(0, 120) })) };
  });
  const turn = (list, id, at) => [
    hotPlannerTurn(id, 19, [{ id, name: "run_checks", args: { cwd: fixture.cwd, commands: list } }], { created_at: at }),
    toolResult(id + 1, id, "Checks: 0/2 passed, 2 failed", { created_at: at })
  ];
  const count = async () => (await fixture.resume()).sessionCheckpoint.lastTest.unresolvedCount ?? 0;
  return { ...fixture, count, commands, turn, defaults: commands.map(c => ({ ...c, command: plain })) };
}

for (const [selected, plain, suffix] of [
  ["pytest -c a.ini x.py", "pytest x.py", "test:pytest:x.py"],
  // The selected command is 117, 121 or 148 ASCII bytes. The old display
  // truncates neither command, just the selected one, or both respectively.
  ...[92, 96, 123].map(n => {
    const target = "tests/" + "x".repeat(n) + ".py";
    return ["pytest -c a.ini " + target, "pytest " + target, "test:pytest:" + target];
  }),
  ["npm run test:API", "npm run test:api", "test:pkg-script:script:test:api"]
]) {
  test("#31 mixed directory upgrade preserves the selected failure until the original batch passes: " + selected, async t => {
    const { commands, defaults, write, turn, retry, count, store } = mixedDirectoryBatch(t, selected, plain, suffix);
    write([...turn(commands, 1, iso(19)), { type: "CHECKPOINT", step_index: 3, compacted: true }]);
    retry(defaults);
    store.close(); store.open();
    assert.equal(await count(), 2);
    retry(commands.toReversed());
    assert.equal(await count(), 0);
  });
}

test("#31 mixed directory upgrade recognizes an exact retry recorded without timestamps", async t => {
  const { commands, write, turn, cwd, retry, count } =
    mixedDirectoryBatch(t, "pytest -c a.ini x.py", "pytest x.py", "test:pytest:x.py");
  write([...turn(commands, 1), { type: "CHECKPOINT", step_index: 3, compacted: true },
    hotPlannerTurn(4, 21, [{ id: 4, name: "run_checks", args: { cwd, commands } }], { created_at: undefined }),
    toolResult(5, 4, "Checks: 2/2 passed")]);
  retry(commands, undefined, 4);
  assert.equal(await count(), 0);
});

test("#31 mixed directory upgrade ignores a settled older attempt and the current retry itself", async t => {
  const { commands, write, turn, cwd, retry, count } =
    mixedDirectoryBatch(t, "pytest -c a.ini x.py", "pytest x.py", "test:pytest:x.py");
  const swapped = commands.map((c, i) => ({ ...c, cwd: commands[1 - i].cwd }));
  const pass = id => [
    hotPlannerTurn(id, 21, [{ id, name: "run_checks", args: { cwd, commands: swapped } }], { created_at: undefined }),
    toolResult(id + 1, id, "Checks: 2/2 passed")
  ];
  write([...turn(swapped, 1), ...pass(3), ...pass(5)]);
  retry(swapped, undefined, 5);
  assert.equal(await count(), 2);
});

test("#31 mixed directory upgrade cannot use the incoming failure to identify a missing earlier receipt", async t => {
  const { commands, write, turn, retry, count } =
    mixedDirectoryBatch(t, "pytest -c a.ini x.py", "pytest x.py", "test:pytest:x.py");
  const swapped = commands.map((c, i) => ({ ...c, cwd: commands[1 - i].cwd }));
  write(turn(swapped, 1));
  retry(swapped, "Checks: 0/2 passed, 2 failed", 1);
  assert.equal(await count(), 4);
});

test("#31 mixed directory upgrade does not borrow another folder's command without a unique receipt", async t => {
  const { commands, defaults, write, turn, retry, count } =
    mixedDirectoryBatch(t, "pytest -c a.ini x.py", "pytest x.py", "test:pytest:x.py");
  retry(defaults);
  assert.equal(await count(), 2);
  const swapped = commands.map((c, i) => ({ ...c, cwd: commands[1 - i].cwd }));
  write([...turn(commands, 1), ...turn(swapped, 3)]);
  retry(commands);
  assert.equal(await count(), 2);
  retry(defaults, "Checks: 0/2 passed, 2 failed");
  assert.equal(await count(), 4);
  retry(defaults);
  assert.equal(await count(), 2);
});

test("#31 a repeated long default batch with a proven v1.22.5 receipt is only counted once", async t => {
  const commands = ["alpha", "bravo"].map(name => ({ name, command: "npm test -- tests/" + "q".repeat(147) + name + ".js" }));
  const { retry, resume } = oldBatch(t, commands, commands.map(c => c.command.replace("npm test -- ", "test:pkg-test:")));
  retry(commands, "Checks: 0/2 passed, 2 failed");
  assert.equal((await resume()).sessionCheckpoint.lastTest.unresolvedCount, 2);
  retry(commands);
  assert.equal((await resume()).sessionCheckpoint.lastTest.unresolvedCount ?? 0, 0);
});

test("#31 root and child ledgers keep uncertain and scoped batches separate before hiding private markers", t => {
  const { store, convId, brainRoot } = recoveryFixture(t);
  const cwd = path.dirname(brainRoot), child = "child-31";
  const commands = ["alpha", "bravo"].map(name => ({ name, command: "npm test -- tests/" + "q".repeat(147) + name + ".js" }));
  const signal = extractVerificationSignal("run_checks", { commands, cwd }, "Checks: 0/2 passed, 2 failed");
  store.recordVerificationResult(convId, { ...signal, worktree: cwd });
  const old = store.getSessionCheckpoint(convId).lastTest;
  for (const item of old.unresolvedFailures) {
    for (const c of item.batchCommands) c.command = c.command.replace("npm ", "npm --prefix child ").slice(0, 120);
  }
  store.recordModifiedFiles(child, ["a.js"], { worktree: cwd });
  store.db.prepare("UPDATE session_checkpoints SET last_test_json=? WHERE session_id=?").run(JSON.stringify(old), child);
  store.setMeta("watchdog_lease:" + child, JSON.stringify({ v: 1, conversationId: child, rootSessionId: convId,
    parentConversationId: convId, isSubagent: true, updatedTs: Date.now() }));
  assert.equal(store.resolveRootSessionId(child), convId);
  const merged = store.getSessionCheckpoint(child).lastTest;
  assert.equal(merged.unresolvedCount, 4);
  assert.doesNotMatch(JSON.stringify(merged), /_scopedBatch|_batchIdentities/);
});

test("#31 old batch preview trimmed at byte 120 still resolves on a proven exact retry", async t => {
  const start = "npx vitest run --config packages/".padEnd(109, "x") + "/config.ts";
  assert.equal(start.length, 119);
  const commands = ["alpha", "bravo"].map(name => ({ name, command: start + " tests/" + name + ".js" }));
  const { retry, resume } = oldBatch(t, commands, commands.map(c => "test:vitest:tests/" + c.name + ".js"));
  retry(commands);
  assert.equal((await resume()).sessionCheckpoint.lastTest.unresolvedCount ?? 0, 0);
});

test("#31 a delayed old batch cannot borrow a hidden directory flag from a prior result", async t => {
  const start = "npx vitest run --config packages/".padEnd(109, "x") + "/config.ts";
  const commands = ["alpha", "bravo"].map(name => ({ name, command: start + " --dir a tests/" + name + ".js" }));
  const { retry, resume } = oldBatch(t, commands, commands.map(c => "test:vitest:tests/" + c.name + ".js"));
  retry(commands);
  assert.equal((await resume()).sessionCheckpoint.lastTest.unresolvedCount, 2);
});

test("#31 v1.22.5 missing batch details require the original configuration, even past byte 120", async t => {
  const files = ["alpha", "bravo"];
  const suite = flag => files.map(name => ({ name, command: `npx vitest run ${flag}tests/${name}.js` }));
  const commands = suite(`--config packages/${"x".repeat(180)}/a/config.ts `);
  const batchKeys = files.map(name => "test:vitest:tests/" + name + ".js");
  const { cwd, write, retry, resume } = seedOldFailure(t, {
    missingDetails: true, missingFailureCount: 2, batchTotalCount: 2, batchKeys,
    command: "alpha, bravo", checkKey: "run_checks:missing:" + batchKeys.join(","),
    batchCommands: commands.map(c => ({ ...c, command: c.command.slice(0, 120) }))
  });
  const remaining = async () => (await resume()).sessionCheckpoint.lastTest.unresolvedCount ?? 0;
  retry(suite(""));
  assert.equal(await remaining(), 2, "no transcript must not allow the default config to pass");
  const call = id => ({ id, name: "run_checks", args: { cwd, commands } });
  const original = [hotPlannerTurn(1, 19, [call("batch")]),
    toolResult(2, "batch", "Checks: 0/2 passed, 2 failed", { created_at: iso(19.95) }),
    { type: "CHECKPOINT", step_index: 3, compacted: true, created_at: iso(21) }];
  write(original);
  retry(suite(""));
  assert.equal(await remaining(), 2);
  write([hotPlannerTurn(0, 1, [call("first")]),
    toolResult(1, "first", "Checks: 0/2 passed, 2 failed", { created_at: iso(2) }),
    ...original, hotPlannerTurn(4, 24, [call("retry")]), toolResult(5, "retry", "Checks: 2/2 passed")]
    .map((row, i) => ({ ...row, step_index: i + 1 })));
  retry(commands);
  assert.equal(await remaining(), 0, "proven original scope can resolve after restart");
});

test("#31 current missing batches accept exact retries offline, including mixed short and long commands", async t => {
  const { run, checkpoint } = verificationReplay(t);
  const long = "packages/" + "x".repeat(180);
  for (const commands of [
    ["npm test", "npx vitest run --config " + long + "/config.ts tests/pay.js"],
    ["npx vitest run " + long + "/pay.js"]
  ]) {
    const checks = commands.map((command, n) => ({ name: "job" + n, command }));
    run(checks, false, 0);
    const snapshot = await checkpoint();
    assert.equal(snapshot.unresolvedCount, checks.length);
    assert.doesNotMatch(JSON.stringify(snapshot), /_scopedBatch|_batchIdentities/);
    run(checks, true);
    assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
  }
});

test("#31 same prefix and suffix cannot collapse different middle selectors", async t => {
  const { run, compact, checkpoint } = verificationReplay(t);
  const pair = ["ADMIN", "admin"].map(id => paymentChecks("a".repeat(550) + id + "b".repeat(550))[0]);
  run(pair, false);
  const entries = (await checkpoint()).unresolvedFailures;
  assert.equal(entries.length, 2);
  assert.notEqual(entries[0].command, entries[1].command);
  assert.match(compact(), /2 unresolved/);
  run([pair[0]], true);
  assert.equal((await checkpoint()).unresolvedCount, 1);
  run([pair[1]], true);
  assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
});

test("#31 a full legacy command proves its original selector, a lossy key alone does not", () => {
  const command = "node --test --test-name-pattern=ADMIN tests/payment.js";
  const key = "test:node-test:filter:admin|tests/payment.js";
  const entry = { kind: "test", name: "payment", command, checkKey: key };
  const batch = { batchKeys: [key], batchCommands: [entry], batchTotalCount: 1 };
  for (const [cmd, expected] of [
    [command.replace("ADMIN", "admin"), false],
    [command.replace("name-pattern", "skip-pattern"), false],
    [command.replace("=ADMIN", " ADMIN"), true],
    ["node --test tests/payment.js", true]
  ]) {
    const passes = [extractCheckIdentity("test", "payment", cmd)];
    assert.equal(checkResolution(passes)(entry), expected, cmd);
    assert.equal(doesBatchPassResolveMissingFailure(passes, batch), expected, cmd);
  }
  const passes = [extractCheckIdentity("test", "payment", command)];
  assert.equal(doesBatchPassResolveMissingFailure(passes, { ...batch, batchCommands: [] }), false);
  assert.equal(checkResolution(passes)({ ...entry, command: command + " ".repeat(512) }), false);
});

test("#31 repeating a v1.22.5 failure after upgrade replaces its evidence only once", t => {
  const { store, convId } = recoveryFixture(t);
  const command = "node --test --test-name-pattern=ADMIN tests/payment.js";
  const record = exitCode => store.recordVerificationResult(convId, {
    kind: "test", command, passed: false, exitCode, failureExcerpt: "Error: failed " + exitCode
  });
  record(1);
  const prior = store.getSessionCheckpoint(convId).lastTest;
  prior.checkKey = prior.unresolvedFailures[0].checkKey = "test:node-test:filter:admin|tests/payment.js";
  store.db.prepare("UPDATE session_checkpoints SET last_test_json=? WHERE session_id=?")
    .run(JSON.stringify(prior), convId);
  record(2);
  const latest = store.getSessionCheckpoint(convId).lastTest;
  assert.equal(latest.unresolvedCount, 1);
  assert.equal(latest.unresolvedFailures[0].exitCode, 2);
});

test("#31 two simultaneous failures keep independent evidence through partial retries", async t => {
  const { run, live, checkpoint } = verificationReplay(t);
  const checks = ["ADMIN", "admin"].map(pattern => ({
    name: "payment", command: `node --test --test-name-pattern=${pattern} tests/payment.js`
  }));
  run(checks, false);
  assert.equal((await checkpoint()).unresolvedCount, 2);
  assert.equal(live().length, 2);
  run([checks[1]], true);
  assert.deepEqual((await checkpoint()).unresolvedFailures.map(f => f.command), [checks[0].command]);
  assert.deepEqual(live().map(f => f.command), [checks[0].command]);
  run([checks[0]], true);
  assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
});

test("#31 stored pitfalls distinguish case-sensitive selections even with the same error", t => {
  const root = makeTmpDir(t, "agy-pitfall-selection-");
  const workspaceDir = path.join(root, "app");
  fs.mkdirSync(workspaceDir);
  const failures = ["ADMIN", "admin"].map(pattern => {
    const command = `node --test --test-name-pattern=${pattern} tests/payment.js`;
    return { command, checkKey: extractCheckIdentity("test", "", command).checkKey,
      exitCode: 1, failureExcerpt: "Error: payment" };
  });
  for (const ok of [false, true]) {
    const cfg = { memoryBank: true, memoryAutoDistill: true, memoryDir: path.join(root, "mem-" + ok) };
    const lastTest = { ok, ...(ok ? { command: "lint" } : failures[0]), unresolvedFailures: failures };
    const result = distillSessionToMemory({ workspaceDir, cfg, checkpoint: { lastTest },
      conversationId: "case-sensitive", syncFts: false });
    assert.ok(result.ok);
    const body = fs.readFileSync(path.join(cfg.memoryDir, "topics", "pitfalls.md"), "utf8");
    for (const f of failures) assert.ok(body.includes(f.command), f.command);
  }
});

test("Recovery 08: a five-item preview never discards the sixth failure from the checkpoint", async (t) => {
  const { run, checkpoint, live, compact } = verificationReplay(t);
  run(suites, false);
  const first = await checkpoint();
  run(suites.slice(0, 5), true);
  const retry = await checkpoint();
  assert.equal(first.unresolvedCount, 6);
  assert.equal(retry.ok, true);
  assert.equal(retry.unresolvedCount, 1);
  assert.equal(retry.unresolvedFailures[0].command, suites[5].command);
  assert.deepEqual(live().map(f => f.command), [suites[5].command]);
  assert.match(compact(), /Failing checks:.*t6\.test\.js/);
  run([suites[5]], true);
  assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
});

test("Recovery 09: missing details and known failures coexist until the original batch passes", async (t) => {
  const { run, checkpoint, live, compact } = verificationReplay(t);
  const pair = suites.slice(0, 2);
  run(pair, false, 1);
  const first = await checkpoint();
  run([pair[0]], true);
  const retry = await checkpoint();
  assert.equal(first.unresolvedCount, 2);
  assert.ok(first.unresolvedFailures.some(f => f.command === pair[0].command));
  assert.equal(retry.unresolvedCount, 1);
  for (const open of [retry.unresolvedFailures, live()]) {
    assert.equal(open[0]?.missingDetails, true);
    assert.equal(open[0]?.missingFailureCount, 1);
  }
  assert.match(compact(), /Failing checks:/);
  run(pair, true);
  assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
  assert.deepEqual(live(), []);
});

test("Recovery 10: matching commands in different run_checks directories are independent", async (t) => {
  const { run, checkpoint, live, compact, cwd } = verificationReplay(t);
  const [a, b] = ["packages/A", "packages/B"].map(dir => {
    fs.mkdirSync(path.join(cwd, dir), { recursive: true });
    return { ...suites[0], cwd: dir };
  });
  run([a], false);
  run([b], true);
  assert.equal((await checkpoint()).unresolvedCount, 1);
  assert.equal(live().length, 1);
  assert.match(compact(), /Failing checks:.*t1\.test\.js/);
  run([{ ...a, cwd: "./packages/A/." }], true);
  assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
  assert.deepEqual(live(), []);
});

test("Recovery: a full twelve-check batch survives another batch and partial retries", async (t) => {
  const { run, checkpoint, live } = verificationReplay(t);
  const full = [...suites, ...suites.map(c => ({ ...c, cwd: "packages/sub" }))];
  const extra = [{ name: "extra", command: "node --test tests/extra.test.js" }];
  run(full, false);
  run(extra, false);
  assert.equal((await checkpoint()).unresolvedCount, 13);
  assert.equal(live().length, 13);
  run(full.slice(0, 11), true);
  const pending = await checkpoint();
  assert.equal(pending.unresolvedCount, 2);
  const keys = failures => failures.map(x => x.checkKey).sort();
  assert.deepEqual(keys(pending.unresolvedFailures), keys(live()));
  run(extra, true);
  run([full[11]], true);
  assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
  assert.deepEqual(live(), []);
});

test("Recovery: multiple missing members count independently and require their own scoped batch", async (t) => {
  const { run, checkpoint, live } = verificationReplay(t);
  const batch = cwd => suites.slice(0, 3).map(c => ({ ...c, cwd }));
  const a = batch("packages/A"), b = batch("packages/B");
  run(a, false, 1);
  run(b, false, 0);
  assert.equal((await checkpoint()).unresolvedCount, 6);
  run([a[0]], true);
  assert.equal((await checkpoint()).unresolvedCount, 5);
  run(b, true);
  const pending = await checkpoint();
  assert.equal(pending.unresolvedCount, 2);
  assert.equal(pending.unresolvedFailures[0].missingFailureCount, 2);
  assert.equal(live()[0].missingFailureCount, 2);
  run(a, true);
  assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
  assert.deepEqual(live(), []);
});

test("Recovery: a partial receipt with duplicate labels and commands cannot identify its directory", async (t) => {
  const { run, checkpoint, live } = verificationReplay(t);
  const pair = ["packages/A", "packages/B"].map(cwd => ({ ...suites[0], cwd }));
  run(pair, false, 1);
  run([pair[0]], true);
  const pending = await checkpoint();
  assert.equal(pending.unresolvedCount, 2);
  for (const open of [pending.unresolvedFailures, live()]) {
    assert.equal(open.length, 1);
    assert.equal(open[0].missingDetails, true);
    assert.equal(open[0].missingFailureCount, 2);
  }
  run(pair, true);
  assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
  assert.deepEqual(live(), []);
});

test("Recovery: only a successful header covering every requested check can substitute for omitted pass blocks", async (t) => {
  for (const [duplicate, shown] of [[true, 2], [true, 1], [false, 1]]) {
    const { run, checkpoint, live } = verificationReplay(t);
    const pair = ["packages/A", "packages/B"].map((cwd, i) => ({ ...suites[duplicate ? 0 : i], cwd }));
    run(pair, false, shown);
    run(pair, true, 1, 1);
    const expected = duplicate ? 2 : 1;
    const count = () => live().reduce((n, f) => n + (f.missingFailureCount || 1), 0);
    assert.equal((await checkpoint()).unresolvedCount, expected);
    assert.equal(count(), expected);
    run(pair, true, 1, 2);
    assert.equal((await checkpoint()).unresolvedCount ?? 0, 0);
    assert.equal(count(), 0);
  }
});

test("Recovery: Fast single strings and JSON arrays keep their original directory", (t) => {
  const { store, convId, brainRoot } = recoveryFixture(t);
  const ws = path.dirname(brainRoot);
  const command = suites[0].command;
  const rows = [];
  for (const [dir, commands, passed, expected] of [
    ["A", command, false, 1], ["B", command, true, 1], ["A", JSON.stringify([command]), true, 0],
    ["B", [command], false, 1], ["A", [command], true, 1], ["B", command, true, 0]
  ]) {
    const n = rows.length + 1;
    const args = { cwd: path.join(ws, dir), commands };
    const header = passed ? "Checks: 1/1 passed" : "Checks: 0/1 passed, 1 failed";
    const content = header + "\n\n## [" + (passed ? "PASS" : "FAIL (exit 1)") + "] check-1\n$ " + command + "\nresult";
    store.recordVerificationResult(convId, { ...extractVerificationSignal("run_checks", args, content, ws), worktree: ws });
    rows.push(hotPlannerTurn(n, n, [{ id: String(n), name: "run_checks", args }]), toolResult(n + 1, String(n), content));
    assert.equal(store.getSessionCheckpoint(convId).lastTest.unresolvedCount ?? 0, expected);
    assert.equal(analyzeTranscriptCache(rows, { workspaceCwd: ws }).checkStatus.unresolvedFailures.length, expected);
  }
});

test("Recovery: switching the host workspace preserves failures until the original root passes", (t) => {
  const { store, convId, brainRoot } = recoveryFixture(t);
  const root = path.dirname(brainRoot);
  const [a, b] = ["A", "B"].map(d => path.join(root, d));
  const rows = [];
  const execute = (cwd, passed, remaining) => {
    fs.mkdirSync(cwd, { recursive: true });
    const args = { cwd, commands: [suites[0]] };
    const header = passed ? "Checks: 1/1 passed" : "Checks: 0/1 passed, 1 failed";
    const content = header + "\n\n## [" + (passed ? "PASS" : "FAIL (exit 1)") + "] suite1\n$ " + suites[0].command + "\nresult";
    runHook(POST_TOOL_USE_HOOK, {
      conversationId: convId, cwd, toolCall: { name: "run_checks", args }, toolResponse: { content: [{ text: content }] }
    }, { AGY_DART_DB_PATH: path.join(root, "test.db"), AGY_DART_CONFIG_PATH: path.join(root, "test.json") });
    const n = rows.length + 1;
    rows.push(hotPlannerTurn(n, n, [{ id: String(n), name: "run_checks", args }]), toolResult(n + 1, String(n), content));
    const persisted = store.getSessionCheckpoint(convId).lastTest;
    const live = analyzeTranscriptCache(rows, { workspaceCwd: cwd }).checkStatus.unresolvedFailures;
    assert.equal(persisted.unresolvedCount ?? 0, remaining);
    assert.equal(live.length, remaining);
    const keys = failures => (failures || []).map(x => x.checkKey).sort();
    assert.deepEqual(keys(persisted.unresolvedFailures), keys(live));
  };
  execute(a, false, 1);
  execute(b, true, 1);
  execute(a, true, 0);
  execute(b, false, 1);
  execute(a, false, 2);
  execute(b, true, 1);
  execute(a, true, 0);
});

test("Recovery: the post-tool process retains scoped identities when redacting a mixed receipt", (t) => {
  const { store, convId, brainRoot } = recoveryFixture(t);
  const cwd = path.dirname(brainRoot);
  const env = { AGY_DART_DB_PATH: path.join(cwd, "test.db"), AGY_DART_CONFIG_PATH: path.join(cwd, "test.json") };
  const [a, b] = ["packages/A", "packages/B"].map(dir => ({ ...suites[0], cwd: dir }));
  const fail = "## [FAIL (exit 1)] suite1\n$ " + a.command + "\nAssertionError";
  const pass = "## [PASS] suite1\n$ " + b.command + "\nOK";
  const execute = (commands, content) => runHook(POST_TOOL_USE_HOOK, {
    conversationId: convId, cwd,
    toolCall: { name: "run_checks", args: { cwd, commands } },
    toolResponse: { content }
  }, env);
  const status = () => store.getSessionCheckpoint(convId).lastTest;
  execute([a, b], "Checks: 1/2 passed, 1 failed\n\n" + fail + "\n\n" + pass);
  assert.equal(status().unresolvedCount, 1);
  execute([b], "Checks: 1/1 passed\n\n" + pass);
  assert.equal(status().unresolvedCount, 1);
  assert.ok(!JSON.stringify(status()).includes("packages"));
  execute([{ ...a, cwd: path.join(cwd, a.cwd) }], "Checks: 1/1 passed\n\n" + pass);
  assert.equal(status().unresolvedCount ?? 0, 0);

  // Simulate a pre-upgrade row that only carries a top-level workspace.
  const legacy = { ...suites[0], kind: "test", checkKey: extractCheckIdentity("test", a.name, a.command).checkKey };
  const seed = ws => store.db.prepare("UPDATE session_checkpoints SET last_test_json=?, worktree=? WHERE session_id=?")
    .run(JSON.stringify({ ok: false, ruleId: "run_checks", unresolvedFailures: [legacy] }), ws, convId);
  seed(cwd);
  store.recordModifiedFiles(convId, ["other.ts"], { worktree: path.join(cwd, a.cwd) });
  execute([a], "Checks: 1/1 passed\n\n" + pass);
  assert.equal(status().unresolvedCount, 1);
  execute([suites[0]], "Checks: 1/1 passed\n\n" + pass);
  assert.equal(status().unresolvedCount ?? 0, 0);
  seed("");
  for (let i = 0; i < 2; i++) {
    execute([suites[0]], "Checks: 1/1 passed\n\n" + pass);
    assert.equal(status().unresolvedCount, 1, "an unknown old directory cannot acquire a later workspace");
  }
});

test("Issue #31: a filtered Dart or Flutter pass cannot resolve an unrelated test", () => {
  for (const tool of ["dart", "flutter"]) {
    const id = args => extractCheckIdentity("test", "", tool + " test " + args);
    const failure = id("integration_test/payment_test.dart");
    const legacy = { kind: "test", command: tool + " test --name=old", checkKey: "test:" + tool + ":test" };
    assert.equal(checkResolution([id("")])(legacy), false);
    assert.equal(checkResolution([id("--name=old")])(legacy), true);
    assert.equal(doesPassResolveFailure(id("test/a.dart"), id("test/b.dart")), false);
    assert.equal(doesPassResolveFailure(id("test/a.dart"), id("integration_test/test/a.dart")), false);
    assert.equal(doesPassResolveFailure(id("test/a.dart"), id("a.dart")), false);
    assert.equal(doesPassResolveFailure(id("test/a.dart"), id("")), false);
    assert.equal(doesPassResolveFailure(id(""), id("test/b.dart")), true);
    assert.equal(doesPassResolveFailure(id(""), failure), false);
    for (const args of ["--name=smoke", "-N smoke", "--exclude-tags=slow", "--shard-index=1", "--new-filter=one"]) {
      assert.equal(doesPassResolveFailure(id(args), failure), false);
      assert.equal(doesPassResolveFailure(id(args), id("--name=other")), false);
      assert.equal(doesPassResolveFailure(id(args), id(args)), true);
    }
    for (const flag of ["-N", "--name", "--new-filter"]) {
      const selected = id(flag + ' "CaseSensitiveSelector" test/example.dart');
      assert.doesNotMatch(JSON.stringify(selected), /CaseSensitiveSelector/i);
      assert.equal(doesPassResolveFailure(id(flag + " casesensitiveselector test/example.dart"), selected), false);
    }
  }
});

test("Issue #31: a batch needs the original selection, not a command prefix or a count", (t) => {
  const { record, store, convId } = recoveryFixture(t);
  const full = "flutter test --name=" + "x".repeat(550) + "private";
  const pass = command => extractCheckIdentity("test", "", command);
  const { batchKeys, batchCommands } = extractBatchCheckIdentities([full]);
  const missing = { batchKeys, batchCommands, batchTotalCount: 1 };
  assert.equal(doesBatchPassResolveMissingFailure([pass(full.slice(0, 120))], missing), false);
  assert.equal(doesBatchPassResolveMissingFailure([pass(full)], missing), true);
  assert.equal(doesBatchPassResolveMissingFailure([pass("npm test")], { batchTotalCount: 1 }), false);
  const pair = extractBatchCheckIdentities(['dart test -N "x y"', 'dart test -N "x  y"']);
  assert.equal(pair.identities.length, 2);
  record(6, { command: full, ruleId: "test-runner", summary: "failed" });
  for (const command of [full.slice(0, 512), full]) {
    record(36, { command, ruleId: "test-runner", passed: true, exitCode: 0, summary: "OK" });
    const left = store.getSessionCheckpoint(convId).lastTest.unresolvedFailures;
    assert.equal(left?.length ?? 0, command === full ? 0 : 1);
  }
});

test("Issue #31: transcript and SQLite match the full target, not a plausible clipped command", (t) => {
  const { record, store, convId } = recoveryFixture(t);
  const rows = [];
  const full = "node --test tests/" + "p".repeat(520) + "/payment.test.mjs";
  const check = (command, passed, remaining) => {
    const n = rows.length + 1;
    const commands = [{ name: "unit", command }];
    const summary = passed ? "Checks: 1/1 passed" : "Checks: 0/1 passed, 1 failed";
    rows.push(hotPlannerTurn(n, n, [{ id: "r" + n, name: "run_checks", args: { commands } }]),
      toolResult(n + 1, "r" + n, summary + "\n\n## [" + (passed ? "PASS" : "FAIL (exit 1)") + "] unit\n$ " + command + "\nresult"));
    record(n + 1, { command, summary, passed, exitCode: passed ? 0 : 1, batchCommands: commands,
      passedCommands: passed ? commands : [], failedCommands: passed ? [] : commands });
    const keys = list => (list || []).map(x => x.checkKey);
    const persisted = keys(store.getSessionCheckpoint(convId).lastTest.unresolvedFailures);
    const live = keys(analyzeTranscriptCache(rows).checkStatus.unresolvedFailures);
    assert.equal(live.length, remaining);
    assert.deepEqual(persisted, live);
  };
  check(full, false, 1);
  check(full.slice(0, 512), true, 1);
  check(full, true, 0);
});

test("Issue #31: an equal-size batch cannot substitute a different target for an unknown failed member", (t) => {
  const { record, store, convId } = recoveryFixture(t);
  const known = [{ name: "payments", command: "node --test tests/payment.test.mjs" }];
  const different = [...known, { name: "orders", command: "node --test tests/orders.test.mjs" }];
  const summary = "Checks: 0/2 passed, 2 failed";
  const replay = [
    hotPlannerTurn(1, 1, [{ id: "a", name: "run_checks", args: { commands: known } }]),
    toolResult(2, "a", summary),
    hotPlannerTurn(3, 3, [{ id: "b", name: "run_checks", args: { commands: different } }]),
    toolResult(4, "b", "Checks: 2/2 passed")
  ];
  record(2, { summary, missingDetails: true, missingFailureCount: 2, batchTotalCount: 2, batchCommands: known, failedCommands: [] });
  record(4, { passed: true, exitCode: 0, failedCommands: [], summary: "Checks: 2/2 passed", batchCommands: different });
  assert.equal(analyzeTranscriptCache(replay).checkStatus.unresolvedFailures[0]?.missingDetails, true);
  assert.equal(store.getSessionCheckpoint(convId).lastTest.unresolvedFailures?.[0]?.missingDetails, true);
});

test("Issue #31: only two distinct completed human turns can retire an explicit probe", (t) => {
  const { steps } = recoveryFixture(t);
  for (const [index, override] of [
    [4, { content: "[agy-dart TTL Keepalive] idle" }],
    [4, { content: "/compact" }],
    [4, { created_at: undefined }],
    [4, { created_at: iso(5) }],
    [5, { status: "ERROR" }],
    [5, { status: "CANCELED" }],
    [6, { created_at: iso(15) }],
    [6, hotPlannerTurn(6, 25)]
  ]) {
    const agedChecks = new Map();
    const rows = steps.map((step, i) => i === index ? { ...step, ...override } : step);
    const diag = analyzeTranscriptCache(rows, { agedChecks });
    assert.equal(diag.checkStatus.unresolvedFailures.length, 1, JSON.stringify(override));
    assert.equal(agedChecks.size, 0);
  }
  const agedChecks = new Map();
  const result = analyzeTranscriptCache(steps, { agedChecks });
  assert.equal(result.checkStatus.unresolvedFailures.length, 0);
  assert.equal(agedChecks.size, 1);
  assert.ok(!Object.hasOwn(result, "agedChecks"));
});

test("Issue #31: an unfamiliar check survives unrelated passes in the transcript and checkpoint", (t) => {
  const { steps, cmd, store, convId, record } = recoveryFixture(t);
  const command = "company-ci run";
  const rows = JSON.parse(JSON.stringify(steps).replaceAll(cmd, command).replaceAll("neg-probe", "unit-test"));
  rows.push(
    hotPlannerTurn(8, 35, [{ id: "v", name: "run_command", args: { CommandLine: "npm test" } }]),
    toolResult(9, "v", "Command exited with code 0.\n42 passed", { exit_code: 0 })
  );
  assert.equal(analyzeTranscriptCache(rows).checkStatus.unresolvedFailures[0]?.command, command);
  record(6, { failedCommands: [{ name: "unit-test", command }] });
  record(36, { command: "npm test", passed: true, ruleId: "test-runner", exitCode: 0, summary: "OK" });
  assert.equal(store.getSessionCheckpoint(convId).lastTest.unresolvedFailures?.[0]?.command, command);
});

test("Structural cache-audit gate: hooks/pre-invocation.mjs remains cold-boundary safe with zero mid-session dynamic systemMessage", () => {
  const src = fs.readFileSync(PRE_INVOCATION_HOOK, "utf8");
  const res = inspectHookSource(src, ".mjs");
  assert.equal(res.writesNonEmptySystemMessage, false);
  assert.equal(res.uiOnlySafe, true);
  assert.equal(res.postCompactColdBoundarySafe, true);
  assert.equal(res.injectsDynamicSystemMessage, false);
});
