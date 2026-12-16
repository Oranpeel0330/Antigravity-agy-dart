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
  checkResolution,
  doesBatchPassResolveMissingFailure,
  doesPassResolveFailure,
  extractBatchCheckIdentities,
  extractCheckIdentity,
  extractFinalPipelineStage,
  isRealVerifyCommand,
  isRealGitCommitCommand,
  isSuccessfulGitCommitOutput
} from "../context/lib/check-identity.js";
import { ContextModeStore } from "../context/lib/store.js";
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

test("Issue #31-B2: Flag-changed CLI pass, broad suite after ad-hoc negative test, git commit, and multi-turn aging unblock delay_hot_cache without weakening real test isolation", (t) => {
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

  assert.equal(isRealGitCommitCommand('git commit -m "fix bug"'), true);
  assert.equal(isRealGitCommitCommand('git add -A && git commit -m "fix"'), true);
  assert.equal(isRealGitCommitCommand('git commit --dry-run -m "test"'), false);
  assert.equal(isRealGitCommitCommand('git commit -m "fix" || true'), false);
  assert.equal(isSuccessfulGitCommitOutput("[main 1a2b3c4] fix bug\n 1 file changed"), true);
  assert.equal(isSuccessfulGitCommitOutput("On branch main\nnothing to commit, working tree clean"), false);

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

  // 4. Transcript: clean `git commit` clears pre-commit failures & restores delay_hot_cache
  const commitSteps = [
    hotPlannerTurn(1, 0, [{ id: "f1", name: "run_command", args: { CommandLine: "npx vitest run tests/payment.test.ts" } }]),
    toolResult(2, "f1", "Command exited with code 1.\nAssertionError: boom", { status: "ERROR", exit_code: 1 }),
    hotPlannerTurn(3, 10, [{ id: "g1", name: "run_command", args: { CommandLine: 'git commit -m "fix payment"' } }]),
    toolResult(4, "g1", "Command exited with code 0.\n[main abc1234] fix payment\n 1 file changed", { exit_code: 0 })
  ];
  const diagCommit = analyzeTranscriptCache(commitSteps, { ttlSec: 300, nowMs: T0_MS + 20_000 });
  assert.equal(diagCommit.checkStatus.unresolvedFailures.length, 0);
  assert.equal(diagCommit.compactAdvice, "delay_hot_cache", "successful git commit must clear pre-commit failure");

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

  // 6. SQLite checkpoint parity: broad test pass & PostToolUse git commit clear zombie failures cleanly
  const root = makeTmpDir(t, "agy-issue31-b2-db-");
  const wsDir = path.join(root, "repo");
  fs.mkdirSync(wsDir, { recursive: true });
  const dbPath = path.join(root, "context.db");
  const convId = "conv-issue31-b2";

  const store = new ContextModeStore({ dbPath });
  store.open();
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
  let cp = store.getSessionCheckpoint(convId);
  assert.equal(cp.lastTest?.unresolvedFailures, undefined, "broad test pass must clear ad-hoc CLI failure in SQLite checkpoint");

  // Seed a real failure, then trigger PostToolUse for dry-run commit (must NOT clear) vs real commit (MUST clear)
  store.recordVerificationResult(convId, {
    kind: "test",
    command: "npx vitest run tests/payment.test.ts",
    passed: false,
    exitCode: 1,
    summary: "payment failed",
    worktree: wsDir
  });
  store.close();

  const postEnv = {
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_CONFIG_PATH: path.join(root, "nonexistent.json")
  };
  runHook(
    POST_TOOL_USE_HOOK,
    {
      conversationId: convId,
      cwd: wsDir,
      toolCall: { name: "run_command", args: { CommandLine: 'git commit --dry-run -m "dry"' } },
      toolResponse: { content: "Command exited with code 0.\nChanges to be committed:" }
    },
    postEnv
  );
  const storeAfterDry = new ContextModeStore({ dbPath });
  storeAfterDry.open();
  assert.equal(storeAfterDry.getSessionCheckpoint(convId).lastTest?.ok, false, "dry-run commit must not clear failure");
  storeAfterDry.close();

  runHook(
    POST_TOOL_USE_HOOK,
    {
      conversationId: convId,
      cwd: wsDir,
      toolCall: { name: "run_command", args: { CommandLine: 'git commit -m "fix payment"' } },
      toolResponse: { content: "Command exited with code 0.\n[main deadbee] fix payment\n 1 file changed" }
    },
    postEnv
  );
  const storeAfterCommit = new ContextModeStore({ dbPath });
  t.after(() => storeAfterCommit.close());
  storeAfterCommit.open();
  cp = storeAfterCommit.getSessionCheckpoint(convId);
  assert.equal(cp.lastTest?.ok, true, "real git commit must mark prior failure resolved in SQLite checkpoint");
  assert.equal(cp.lastTest?.unresolvedFailures, undefined);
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
    checkpoint: async () => (await resume()).sessionCheckpoint.lastTest,
    live: () => analyzeTranscriptCache(rows).checkStatus.unresolvedFailures,
    compact: () => anchor([...rows, { type: "USER_INPUT", step_index: rows.length, created_at: iso(rows.length), content: "/compact" }], false)
  };
}

const suites = Array.from({ length: 6 }, (_, i) => ({ name: "suite" + (i + 1), command: `node --test tests/t${i + 1}.test.js` }));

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
