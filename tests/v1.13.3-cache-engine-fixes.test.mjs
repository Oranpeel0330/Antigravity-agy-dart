import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import {
  analyzeTranscriptCache,
  estimateCalibratedTtl,
  isRealVerifyCommand,
  isStepCanceledResult
} from "../context/lib/cache-analyzer.js";
import {
  resolveModelPricing,
  resolveModelProfile
} from "../context/lib/cache/profiles.js";
import { simulateCachePolicies } from "../context/lib/cache-simulator.js";

test("H16 (cache-analyzer#1): REAL_VERIFY_STAGE_RE eliminates exponential ReDoS on 10 KB repeated -ExecutionPolicy and preserves verify-script matching", () => {
  const t0 = Date.parse("2026-12-02T10:00:00Z");
  const iso = (sec) => new Date(t0 + sec * 1000).toISOString();

  const makeCmdSteps = (cmd) => [
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: iso(0),
      model: "claude-sonnet-4-6",
      input_tokens: 12000,
      cache_read_tokens: 0,
      tool_calls: [{ id: "tc-1", name: "run_command", args: { CommandLine: cmd } }]
    },
    {
      type: "TOOL_RESULT",
      step_index: 2,
      tool_call_id: "tc-1",
      exit_code: 0,
      content: "Created At: 2026-12-02T10:00:00Z\nCompleted At: 2026-12-02T10:00:01Z\nCommand exited with code 0.\n\nCommand output:\nok"
    }
  ];

  // Warm up JIT once on a trivial command
  isRealVerifyCommand("pwsh -NoProfile echo warmup");
  analyzeTranscriptCache(makeCmdSteps(`pwsh -NoProfile echo ${"x".repeat(300)}`), { nowMs: t0 + 5000 });

  const measureMedianMs = (fn, runs = 5) => {
    const times = [];
    for (let i = 0; i < runs; i++) {
      const s = performance.now();
      fn();
      times.push(performance.now() - s);
    }
    times.sort((a, b) => a - b);
    return { median: times[Math.floor(times.length / 2)], max: times[times.length - 1] };
  };

  // 1. Adversarial 10 KB+ repeated -ExecutionPolicy payloads MUST finish in < 5ms (no exponential backtracking)
  const redosPayload1 = `pwsh ${"-ExecutionPolicy ".repeat(650)}echo done`;
  assert.ok(redosPayload1.length > 10000, `Expected >10KB payload, got ${redosPayload1.length}`);
  const direct1 = measureMedianMs(() => {
    assert.equal(isRealVerifyCommand(redosPayload1), false);
  });
  assert.ok(
    direct1.median < 5 && direct1.max < 50,
    `isRealVerifyCommand on 10 KB -ExecutionPolicy took median=${direct1.median.toFixed(2)}ms max=${direct1.max.toFixed(2)}ms (expected median < 5ms)`
  );

  let diagRedos1 = null;
  const full1 = measureMedianMs(() => {
    diagRedos1 = analyzeTranscriptCache(makeCmdSteps(redosPayload1), { nowMs: t0 + 5000 });
  }, 3);
  assert.ok(
    full1.median < 10 && full1.max < 100,
    `analyzeTranscriptCache on 10 KB -ExecutionPolicy took median=${full1.median.toFixed(2)}ms max=${full1.max.toFixed(2)}ms`
  );
  assert.equal(diagRedos1.checkStatus.hasConfirmedResult, false);

  const redosPayload2 = `powershell.exe ${"-ExecutionPolicy -NoProfile ".repeat(400)}nonverify.ps1`;
  assert.ok(redosPayload2.length > 10000);
  const direct2 = measureMedianMs(() => {
    assert.equal(isRealVerifyCommand(redosPayload2), false);
  });
  assert.ok(
    direct2.median < 5 && direct2.max < 50,
    `isRealVerifyCommand on 10 KB mixed flags took median=${direct2.median.toFixed(2)}ms max=${direct2.max.toFixed(2)}ms (expected median < 5ms)`
  );

  let diagRedos2 = null;
  const full2 = measureMedianMs(() => {
    diagRedos2 = analyzeTranscriptCache(makeCmdSteps(redosPayload2), { nowMs: t0 + 5000 });
  }, 3);
  assert.ok(
    full2.median < 10 && full2.max < 100,
    `analyzeTranscriptCache on 10 KB mixed flags took median=${full2.median.toFixed(2)}ms max=${full2.max.toFixed(2)}ms`
  );
  assert.equal(diagRedos2.checkStatus.hasConfirmedResult, false);

  // 2. Verify-script past the 2048-char truncation cap stays bounded and fast
  const cappedPayload = `pwsh ${"-NoProfile ".repeat(220)}scripts/verify-package.mjs`;
  assert.ok(cappedPayload.length > 2048);
  const direct3 = measureMedianMs(() => {
    assert.equal(isRealVerifyCommand(cappedPayload), false);
  });
  assert.ok(
    direct3.median < 5 && direct3.max < 50,
    `>2048-char verify command took median=${direct3.median.toFixed(2)}ms max=${direct3.max.toFixed(2)}ms`
  );
  const diagCapped = analyzeTranscriptCache(makeCmdSteps(cappedPayload), { nowMs: t0 + 5000 });
  assert.equal(diagCapped.checkStatus.hasConfirmedResult, false, "Stage matching must enforce <= 2048 char truncation cap");

  // 3. Legitimate verify script commands with flags & quoted Windows paths still match accurately
  for (const validCmd of [
    "pwsh -NoProfile -ExecutionPolicy Bypass scripts/verify-package.mjs",
    'powershell.exe -ExecutionPolicy Bypass -File "C:\\My Work\\repo\\scripts\\audit-cache.ps1"',
    "node scripts/check-all.mjs",
    "./scripts/test-smoke.sh"
  ]) {
    const d = analyzeTranscriptCache(makeCmdSteps(validCmd), { nowMs: t0 + 5000 });
    assert.equal(d.checkStatus.hasConfirmedResult, true, `Expected verify command to match: ${validCmd}`);
    assert.equal(d.checkStatus.latestCheck?.outcome, "pass", `Expected pass outcome for: ${validCmd}`);
  }

  // 4. Non-verify script under scripts/ is still rejected
  const nonVerify = analyzeTranscriptCache(makeCmdSteps("node scripts/install.mjs"), { nowMs: t0 + 5000 });
  assert.equal(nonVerify.checkStatus.hasConfirmedResult, false);
});

test("H17 (cache-analyzer#4): isStepCanceledResult matches only trusted headers and never swallows read-only inspect results or real test failures", () => {
  const t0 = Date.parse("2026-12-02T10:10:00Z");
  const iso = (sec) => new Date(t0 + sec * 1000).toISOString();

  // 1. Failing test command (non-zero exit_code + "Request was aborted" in test assertion body) MUST record failure & oscillation
  const failingTestSteps = [
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: iso(0),
      model: "claude-sonnet-4-6",
      input_tokens: 15000,
      cache_read_tokens: 0,
      tool_calls: [{ id: "e1", name: "edit_file", args: { Path: "src/net.js" } }]
    },
    { type: "TOOL_RESULT", step_index: 2, tool_call_id: "e1", content: "Edited src/net.js" },
    {
      type: "PLANNER_RESPONSE",
      step_index: 3,
      created_at: iso(10),
      model: "claude-sonnet-4-6",
      input_tokens: 2000,
      cache_read_tokens: 15000,
      tool_calls: [{ id: "t1", name: "run_command", args: { CommandLine: "node --test tests/net.test.mjs" } }]
    },
    {
      type: "TOOL_RESULT",
      step_index: 4,
      tool_call_id: "t1",
      exit_code: 1,
      content: [
        "Created At: 2026-12-02T10:10:10Z",
        "Completed At: 2026-12-02T10:10:11Z",
        "Command exited with code 1.",
        "",
        "Command output:",
        "AssertionError: expected 'Request was aborted' to equal 'OK'",
        "1 failed"
      ].join("\n")
    },
    {
      type: "PLANNER_RESPONSE",
      step_index: 5,
      created_at: iso(20),
      model: "claude-sonnet-4-6",
      input_tokens: 2000,
      cache_read_tokens: 17000,
      tool_calls: [{ id: "e2", name: "edit_file", args: { Path: "src/net.js" } }]
    },
    { type: "TOOL_RESULT", step_index: 6, tool_call_id: "e2", content: "Edited src/net.js" },
    {
      type: "PLANNER_RESPONSE",
      step_index: 7,
      created_at: iso(30),
      model: "claude-sonnet-4-6",
      input_tokens: 2000,
      cache_read_tokens: 19000,
      tool_calls: [{ id: "t2", name: "run_command", args: { CommandLine: "node --test tests/net.test.mjs" } }]
    },
    {
      type: "TOOL_RESULT",
      step_index: 8,
      tool_call_id: "t2",
      exit_code: 1,
      content: "AssertionError: Request was aborted\n    at tests/net.test.mjs:10:5\n1 failed"
    }
  ];
  const dFail = analyzeTranscriptCache(failingTestSteps, { nowMs: t0 + 35000 });
  assert.equal(dFail.checkStatus.unresolvedFailures.length, 1, "Failing test mentioning 'Request was aborted' must NOT be swallowed as canceled");
  assert.equal(dFail.checkStatus.latestCheck?.outcome, "fail");
  assert.equal(dFail.loopWatch.editFailOscillations, 2, "Repeated edit->fail must be tracked as oscillation");
  assert.equal(dFail.inToolLoop, true);

  // 2. Failing test WITHOUT explicit exit_code and WITHOUT harness header, line 1 has AssertionError + "Request was aborted"
  const plainBodyFailSteps = [
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: iso(0),
      model: "claude-sonnet-4-6",
      input_tokens: 10000,
      cache_read_tokens: 0,
      tool_calls: [{ id: "t1", name: "run_command", args: { CommandLine: "node --test tests/abort.test.mjs" } }]
    },
    {
      type: "TOOL_RESULT",
      step_index: 2,
      tool_call_id: "t1",
      content: "AssertionError: Request was aborted\n    at tests/abort.test.mjs:14:7\n1 failed"
    }
  ];
  const dPlainFail = analyzeTranscriptCache(plainBodyFailSteps, { nowMs: t0 + 5000 });
  assert.equal(dPlainFail.checkStatus.unresolvedFailures.length, 1);
  assert.equal(dPlainFail.checkStatus.latestCheck?.outcome, "fail");
  assert.equal(dPlainFail.inToolLoop, true);

  // 3. Read-only inspect tools (read_file / grep_search) containing cancel phrases MUST NOT mark turn aborted or clear inToolLoop
  for (const roTool of ["read_file", "grep_search"]) {
    const roSteps = [
      {
        type: "PLANNER_RESPONSE",
        step_index: 1,
        created_at: iso(0),
        model: "claude-sonnet-4-6",
        input_tokens: 10000,
        cache_read_tokens: 0,
        tool_calls: [{ id: "r1", name: roTool, args: { Path: "src/cancel.js" } }]
      },
      {
        type: "TOOL_RESULT",
        step_index: 2,
        tool_call_id: "r1",
        content: "// operation canceled\nTool execution was canceled\nconst err = 'Request was aborted';"
      }
    ];
    const dRo = analyzeTranscriptCache(roSteps, { nowMs: t0 + 5000 });
    assert.equal(dRo.inToolLoop, true, `${roTool} returning cancel prose must NOT pollute inToolLoop`);
  }

  // 4. Genuine trusted-header cancellations (both standalone harness line & header before Command output) STILL cancel cleanly
  const trustedCancel1 = analyzeTranscriptCache(
    [
      {
        type: "PLANNER_RESPONSE",
        step_index: 1,
        created_at: iso(0),
        model: "claude-sonnet-4-6",
        input_tokens: 10000,
        cache_read_tokens: 0,
        tool_calls: [{ id: "a1", name: "apply_edits", args: { edits: [{ path: "src/a.js", hunks: [] }] } }]
      },
      {
        type: "TOOL_RESULT",
        step_index: 2,
        tool_call_id: "a1",
        status: "ERROR",
        content: "Tool execution was canceled"
      }
    ],
    { nowMs: t0 + 5000 }
  );
  assert.equal(trustedCancel1.inToolLoop, false);

  const trustedCancel2 = analyzeTranscriptCache(
    [
      {
        type: "PLANNER_RESPONSE",
        step_index: 1,
        created_at: iso(0),
        model: "claude-sonnet-4-6",
        input_tokens: 10000,
        cache_read_tokens: 0,
        tool_calls: [{ id: "c1", name: "run_command", args: { CommandLine: "node --test tests/slow.test.mjs" } }]
      },
      {
        type: "TOOL_RESULT",
        step_index: 2,
        tool_call_id: "c1",
        content: "Created At: 2026-12-02T10:10:00Z\nCommand was canceled\n\nCommand output:\nrunning test 1..."
      }
    ],
    { nowMs: t0 + 5000 }
  );
  assert.equal(trustedCancel2.inToolLoop, false);
  assert.equal(trustedCancel2.checkStatus.unresolvedFailures.length, 0);

  // 5. Structured abort flag on read_file still cancels
  const structuredCancel = analyzeTranscriptCache(
    [
      {
        type: "PLANNER_RESPONSE",
        step_index: 1,
        created_at: iso(0),
        model: "claude-sonnet-4-6",
        input_tokens: 10000,
        cache_read_tokens: 0,
        tool_calls: [{ id: "r1", name: "read_file", args: { Path: "src/big.js" } }]
      },
      {
        type: "TOOL_RESULT",
        step_index: 2,
        tool_call_id: "r1",
        status: "CANCELED",
        content: ""
      }
    ],
    { nowMs: t0 + 5000 }
  );
  assert.equal(structuredCancel.inToolLoop, false);

  // 6. Direct unit assertions on isStepCanceledResult(step, bareTool)
  assert.equal(isStepCanceledResult({ content: "Tool execution was canceled" }, "read_file"), false);
  assert.equal(isStepCanceledResult({ content: "Tool execution was canceled" }, "grep_search"), false);
  assert.equal(isStepCanceledResult({ exit_code: 1, content: "Tool execution was canceled" }, "run_command"), false);
  assert.equal(
    isStepCanceledResult(
      { content: "Created At: 2026-12-02T00:00:00Z\nCommand exited with code 1.\n\nCommand output:\nRequest was aborted" },
      "run_command"
    ),
    false
  );
  assert.equal(
    isStepCanceledResult(
      { content: "AssertionError: Request was aborted\n  at foo.test.mjs:1:1" },
      "run_command"
    ),
    false
  );
  assert.equal(isStepCanceledResult({ content: "Tool execution was canceled" }, "apply_edits"), true);
  assert.equal(isStepCanceledResult({ aborted: true, content: "// code" }, "read_file"), true);
});

test("H18 (cache-submodules#6): Single-source-of-truth pricing eliminates drift between resolveModelProfile and resolveModelPricing across all model families", () => {
  const phase2Ms = Date.parse("2026-12-02T00:00:00Z");
  const prePhase2Ms = Date.parse("2026-11-28T00:00:00Z");

  const cases = [
    // Claude 4.x
    { model: "claude-opus-4-6", atMs: phase2Ms, id: "claude-200k", win: 200000, inP: 5.0, disc: 0.90, readP: 0.5, outP: 25.0, w5: 1.25, w1h: 2.0 },
    { model: "claude_opus_4_6_thinking", atMs: phase2Ms, id: "claude-200k", win: 200000, inP: 5.0, disc: 0.90, readP: 0.5, outP: 25.0, w5: 1.25, w1h: 2.0 },
    { model: "claude-sonnet-4-6", atMs: phase2Ms, id: "claude-200k", win: 200000, inP: 3.0, disc: 0.90, readP: 0.3, outP: 15.0, w5: 1.25, w1h: 2.0 },
    { model: "claude-haiku-4-5", atMs: phase2Ms, id: "claude-200k", win: 200000, inP: 1.0, disc: 0.90, readP: 0.1, outP: 5.0, w5: 1.25, w1h: 2.0 },
    // Claude 5.x & Orchestrator Opus (restores claude-200k/1m profile & 1.25x/2.0x write multipliers!)
    { model: "claude-opus-5-5-high", atMs: phase2Ms, id: "claude-200k", win: 200000, inP: 4.0, disc: 0.95, readP: 0.2, outP: 20.0, w5: 1.25, w1h: 2.0 },
    { model: "orchestrator-opus-5-5", atMs: phase2Ms, id: "claude-200k", win: 200000, inP: 4.0, disc: 0.95, readP: 0.2, outP: 20.0, w5: 1.25, w1h: 2.0 },
    { model: "orchestrator-opus-5-5-1m", atMs: phase2Ms, id: "claude-1m", win: 1000000, inP: 4.0, disc: 0.95, readP: 0.2, outP: 20.0, w5: 1.25, w1h: 2.0 },
    { model: "claude-fable-5-2", atMs: phase2Ms, id: "claude-200k", win: 200000, inP: 8.0, disc: 0.975, readP: 0.2, outP: 40.0, w5: 1.25, w1h: 2.0 },
    { model: "claude-sonnet-5-5", atMs: phase2Ms, id: "claude-200k", win: 200000, inP: 2.0, disc: 0.95, readP: 0.1, outP: 10.0, w5: 1.25, w1h: 2.0 },
    { model: "claude-haiku-5-5", atMs: phase2Ms, id: "claude-200k", win: 200000, inP: 0.1, disc: 0.90, readP: 0.01, outP: 0.5, w5: 1.25, w1h: 2.0 },
    // Gemini 4 & Antigravity codenames (512k, 95% discount)
    { model: "gemini-4-neon-xhigh", atMs: phase2Ms, id: "gemini-4-512k", win: 512000, inP: 3.0, disc: 0.95, readP: 0.15, outP: 15.0, w5: 1.0, w1h: 1.0 },
    { model: "gemini-4-carbon-high", atMs: phase2Ms, id: "gemini-4-512k", win: 512000, inP: 4.0, disc: 0.95, readP: 0.2, outP: 20.0, w5: 1.0, w1h: 1.0 },
    { model: "gemini-4-carbon-high", atMs: prePhase2Ms, id: "gemini-4-512k", win: 512000, inP: 2.0, disc: 0.95, readP: 0.1, outP: 10.0, w5: 1.0, w1h: 1.0 },
    { model: "argon", atMs: phase2Ms, id: "gemini-4-512k", win: 512000, inP: 4.0, disc: 0.95, readP: 0.2, outP: 20.0, w5: 1.0, w1h: 1.0 },
    { model: "gemini-pro-orchestrator", atMs: phase2Ms, id: "gemini-4-512k", win: 512000, inP: 4.0, disc: 0.95, readP: 0.2, outP: 20.0, w5: 1.0, w1h: 1.0 },
    { model: "gemini-pro-orchestrator", atMs: prePhase2Ms, id: "gemini-4-512k", win: 512000, inP: 2.0, disc: 0.95, readP: 0.1, outP: 10.0, w5: 1.0, w1h: 1.0 },
    { model: "gemini-4-hydrogen", atMs: phase2Ms, id: "gemini-4-512k", win: 512000, inP: 1.5, disc: 0.95, readP: 0.075, outP: 7.5, w5: 1.0, w1h: 1.0 },
    { model: "gemini-flash-worker-agy", atMs: phase2Ms, id: "gemini-4-512k", win: 512000, inP: 1.5, disc: 0.95, readP: 0.075, outP: 7.5, w5: 1.0, w1h: 1.0 },
    { model: "gemini-4-helix", atMs: phase2Ms, id: "gemini-4-512k", win: 512000, inP: 0.3, disc: 0.95, readP: 0.015, outP: 2.5, w5: 1.0, w1h: 1.0 },
    // Gemini 3.x / 2.5 Flash & Pro
    { model: "gemini-3.5-flash", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 1.5, disc: 0.90, readP: 0.15, outP: 9.0, w5: 1.0, w1h: 1.0 },
    { model: "gemini-3.5-flash-lite", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 0.3, disc: 0.90, readP: 0.03, outP: 2.5, w5: 1.0, w1h: 1.0 },
    { model: "gemini-3.6-flash", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 0.75, disc: 0.90, readP: 0.075, outP: 3.75, w5: 1.0, w1h: 1.0 },
    { model: "gemini-3.7-flash-low", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 0.3, disc: 0.90, readP: 0.03, outP: 2.5, w5: 1.0, w1h: 1.0 },
    { model: "gemini-3.8-flash (low)", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 0.3, disc: 0.90, readP: 0.03, outP: 2.5, w5: 1.0, w1h: 1.0 },
    // Word-boundary guard: "flow"/"slow" must NOT falsely match "low" tier!
    { model: "gemini-3.8-flash-flow", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 0.75, disc: 0.90, readP: 0.075, outP: 3.75, w5: 1.0, w1h: 1.0 },
    { model: "gemini-3.8-flash-slow", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 0.75, disc: 0.90, readP: 0.075, outP: 3.75, w5: 1.0, w1h: 1.0 },
    // Generic Flash preserved < $1.00
    { model: "gemini-2.5-flash", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 0.3, disc: 0.90, readP: 0.03, outP: 2.5, w5: 1.0, w1h: 1.0 },
    { model: "gemini-3-flash", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 0.3, disc: 0.90, readP: 0.03, outP: 1.5, w5: 1.0, w1h: 1.0 },
    { model: "gemini-4-flash", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 0.3, disc: 0.90, readP: 0.03, outP: 1.5, w5: 1.0, w1h: 1.0 },
    { model: "gemini-flash-latest", atMs: phase2Ms, id: "gemini-flash-1m", win: 1000000, inP: 0.3, disc: 0.90, readP: 0.03, outP: 1.5, w5: 1.0, w1h: 1.0 },
    // Gemini 2.5 Pro unified to 75% discount ($0.3125/1M)
    { model: "gemini-2.5-pro", atMs: phase2Ms, id: "gemini-2.5-1m", win: 1000000, inP: 1.25, disc: 0.75, readP: 0.3125, outP: 10.0, w5: 1.0, w1h: 1.0 },
    // GPT-5.4 vs other GPT-5
    { model: "gpt-5.4", atMs: phase2Ms, id: "gpt-5-400k", win: 400000, inP: 2.5, disc: 0.90, readP: 0.25, outP: 15.0, w5: 1.0, w1h: 1.0 },
    { model: "gpt-5.2", atMs: phase2Ms, id: "gpt-5-400k", win: 400000, inP: 1.25, disc: 0.90, readP: 0.125, outP: 10.0, w5: 1.0, w1h: 1.0 }
  ];

  for (const c of cases) {
    const prof = resolveModelProfile(c.model, { atMs: c.atMs });
    const price = resolveModelPricing(c.model, c.atMs);
    assert.equal(prof.id, c.id, `${c.model} profile id`);
    assert.equal(prof.windowTokens, c.win, `${c.model} windowTokens`);
    assert.equal(prof.inputPer1M, c.inP, `${c.model} profile inputPer1M`);
    assert.equal(prof.cacheDiscountRate, c.disc, `${c.model} profile cacheDiscountRate`);
    assert.equal(prof.cacheWriteMultiplier, c.w5, `${c.model} profile cacheWriteMultiplier`);
    assert.equal(prof.cacheWrite1hMultiplier, c.w1h, `${c.model} profile cacheWrite1hMultiplier`);

    assert.equal(price.inputPer1M, c.inP, `${c.model} pricing inputPer1M`);
    assert.equal(price.cacheReadPer1M, c.readP, `${c.model} pricing cacheReadPer1M`);
    assert.equal(price.outputPer1M, c.outP, `${c.model} pricing outputPer1M`);
    assert.equal(price.cacheWriteMultiplier, c.w5, `${c.model} pricing cacheWriteMultiplier`);
    assert.equal(price.cacheWrite1hMultiplier, c.w1h, `${c.model} pricing cacheWrite1hMultiplier`);

    // Zero-drift invariant between resolveModelProfile & resolveModelPricing
    assert.equal(prof.inputPer1M, price.inputPer1M, `${c.model} inputPer1M drift`);
    assert.ok(
      Math.abs(prof.inputPer1M * (1 - prof.cacheDiscountRate) - price.cacheReadPer1M) < 1e-9,
      `${c.model} cacheReadPer1M drift: profile=${prof.inputPer1M * (1 - prof.cacheDiscountRate)} vs pricing=${price.cacheReadPer1M}`
    );
    assert.equal(prof.cacheWriteMultiplier, price.cacheWriteMultiplier, `${c.model} write5m drift`);
    assert.equal(prof.cacheWrite1hMultiplier, price.cacheWrite1hMultiplier, `${c.model} write1h drift`);
  }
});

test("H19 (cache-submodules#1): estimateCalibratedTtl inverted branch never inflates TTL from cold misses above L and enforces 3600s implicit cap", () => {
  const geminiProfile = resolveModelProfile("gemini-4-carbon-high");
  const nowMs = Date.parse("2026-12-02T12:00:00Z");

  // 1. Sub-trigger L (310 <= 330) + inverted cold miss + recent 3h cold miss -> MUST fall back to 300s profileTtl (not 10740s!)
  const subTriggerInv = estimateCalibratedTtl(geminiProfile, {
    historyRecord: {
      v: 1,
      profileId: "gemini-4-512k",
      warm: [{ gapSec: 310, atMs: nowMs - 3600_000, conv: "c1" }],
      cold: [
        { gapSec: 300, atMs: nowMs - 3000_000, conv: "c2" },
        { gapSec: 10800, atMs: nowMs - 60_000, conv: "c3" }
      ],
      updatedTs: nowMs
    },
    nowMs
  });
  assert.equal(subTriggerInv.ttlSec, 300);
  assert.equal(subTriggerInv.ttlSource, "profile");

  // 2. Stale (>7d) warm hit + recent 3h cold miss (lRec === null in 7d window) -> MUST fall back to 300s profileTtl
  const staleWarmInv = estimateCalibratedTtl(geminiProfile, {
    historyRecord: {
      v: 1,
      profileId: "gemini-4-512k",
      warm: [{ gapSec: 1200, atMs: nowMs - 10 * 86400_000, conv: "old-w" }],
      cold: [
        { gapSec: 900, atMs: nowMs - 10 * 86400_000, conv: "old-c" },
        { gapSec: 10800, atMs: nowMs - 60_000, conv: "new-c" }
      ],
      updatedTs: nowMs
    },
    nowMs
  });
  assert.equal(staleWarmInv.ttlSec, 300);
  assert.equal(staleWarmInv.ttlSource, "profile");

  // 3. Recent warm 600s + short cold 360s + newer 2h/3h cold misses (half-split leaves lRec=null, capU=7200 > L) -> MUST fall back to 300s (never 7140s!)
  const recentLongColdInv = estimateCalibratedTtl(geminiProfile, {
    historyRecord: {
      v: 1,
      profileId: "gemini-4-512k",
      warm: [{ gapSec: 600, atMs: nowMs - 7200_000, conv: "c1" }],
      cold: [
        { gapSec: 360, atMs: nowMs - 6000_000, conv: "c2" },
        { gapSec: 7200, atMs: nowMs - 1200_000, conv: "c3" },
        { gapSec: 10800, atMs: nowMs - 60_000, conv: "c4" }
      ],
      updatedTs: nowMs
    },
    nowMs
  });
  assert.equal(recentLongColdInv.ttlSec, 300);
  assert.equal(recentLongColdInv.ttlSource, "profile");

  // 4. Genuine downward convergence (L=840 > 330, capU=540 < L) still converges to 480s, and non-60-multiple capU=510 clamps <= capU - 60 (450s)
  const downward540 = estimateCalibratedTtl(geminiProfile, {
    historyRecord: {
      v: 1,
      profileId: "gemini-4-512k",
      warm: [{ gapSec: 840, atMs: nowMs - 3600_000, conv: "w1" }],
      cold: [{ gapSec: 540, atMs: nowMs - 60_000, conv: "c1" }],
      updatedTs: nowMs
    },
    nowMs
  });
  assert.equal(downward540.ttlSec, 480);
  assert.equal(downward540.ttlSource, "empirical");

  const downward510 = estimateCalibratedTtl(geminiProfile, {
    historyRecord: {
      v: 1,
      profileId: "gemini-4-512k",
      warm: [{ gapSec: 840, atMs: nowMs - 3600_000, conv: "w1" }],
      cold: [{ gapSec: 510, atMs: nowMs - 60_000, conv: "c1" }],
      updatedTs: nowMs
    },
    nowMs
  });
  assert.ok(downward510.ttlSec >= 300 && downward510.ttlSec <= 450, `Expected in [300, 450], got ${downward510.ttlSec}`);

  // 5. Non-extended-1h model (gemini-4-512k) ALWAYS enforces TTL_IMPLICIT_MAX_CAP_SEC (3600s) across ALL branches
  const nonInvHugeCold = estimateCalibratedTtl(geminiProfile, {
    historyRecord: {
      v: 1,
      profileId: "gemini-4-512k",
      warm: [{ gapSec: 600, atMs: nowMs - 120_000, conv: "w1" }],
      cold: [{ gapSec: 14400, atMs: nowMs - 60_000, conv: "c1" }],
      updatedTs: nowMs
    },
    nowMs
  });
  assert.ok(nonInvHugeCold.ttlSec <= 3600, `Expected <= 3600s cap on L < U branch, got ${nonInvHugeCold.ttlSec}`);

  const invRecHugeCold = estimateCalibratedTtl(geminiProfile, {
    historyRecord: {
      v: 1,
      profileId: "gemini-4-512k",
      warm: [{ gapSec: 600, atMs: nowMs - 120_000, conv: "w1" }],
      cold: [
        { gapSec: 300, atMs: nowMs - 7200_000, conv: "old-c" },
        { gapSec: 14400, atMs: nowMs - 60_000, conv: "new-c" }
      ],
      updatedTs: nowMs
    },
    nowMs
  });
  assert.ok(invRecHugeCold.ttlSec <= 3600, `Expected <= 3600s cap on lRec < uRec recovery branch, got ${invRecHugeCold.ttlSec}`);

  const invStillHuge = estimateCalibratedTtl(geminiProfile, {
    historyRecord: {
      v: 1,
      profileId: "gemini-4-512k",
      warm: [
        { gapSec: 5000, atMs: nowMs - 7200_000, conv: "w1" },
        { gapSec: 5000, atMs: nowMs - 120_000, conv: "w2" }
      ],
      cold: [
        { gapSec: 4500, atMs: nowMs - 3600_000, conv: "c1" },
        { gapSec: 4500, atMs: nowMs - 60_000, conv: "c2" }
      ],
      updatedTs: nowMs
    },
    nowMs
  });
  assert.equal(invStillHuge.ttlSec, 3600);
});

test("H20 (cache-submodules#3): replayTtlPolicy evaluates write multipliers per turn and preserves real 5m/1h fee differential on simplified schemas", () => {
  const t0 = Date.parse("2026-12-02T11:00:00Z");
  const iso = (sec) => new Date(t0 + sec * 1000).toISOString();
  const byId = (rep, id) => {
    const p = rep.policies.find((x) => x.id === id);
    assert.ok(p, `Missing policy ${id}`);
    return p;
  };

  // 1. Claude -> Gemini model-switch session with explicit cache_creation_input_tokens on Turn 1:
  //    ttl-5m MUST NOT erase Turn 1's 1.25x Claude write surcharge (0% delta vs observed, no phantom -10.2% savings!)
  const claudeToGemini = [
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: iso(0),
      model: "claude-sonnet-4-6",
      usage: { input_tokens: 2000, cache_creation_input_tokens: 100000, cache_read_input_tokens: 0, output_tokens: 200 }
    },
    {
      type: "PLANNER_RESPONSE",
      step_index: 2,
      created_at: iso(30),
      model: "gemini-4-neon",
      input_tokens: 105000,
      cache_read_tokens: 0,
      output_tokens: 200
    },
    {
      type: "PLANNER_RESPONSE",
      step_index: 3,
      created_at: iso(60),
      model: "gemini-4-neon",
      input_tokens: 5000,
      cache_read_tokens: 105000,
      output_tokens: 200
    }
  ];
  const repSwitch = simulateCachePolicies([claudeToGemini]);
  const obsSwitch = byId(repSwitch, "observed");
  const ttl5mSwitch = byId(repSwitch, "ttl-5m");
  const ttl1hSwitch = byId(repSwitch, "ttl-1h");

  assert.equal(ttl5mSwitch.projectedInputCostUsd, obsSwitch.projectedInputCostUsd, "Claude->Gemini ttl-5m must preserve Turn 1 1.25x Claude write cost");
  assert.equal(ttl5mSwitch.deltaUsdVsObserved, 0);
  assert.equal(ttl5mSwitch.deltaPctVsObserved, 0);
  assert.ok(ttl5mSwitch.notes.includes("1.25x write"), `Expected per-turn maxWriteMultUsed 1.25x in notes, got: ${ttl5mSwitch.notes}`);

  // Turn 1 100k Claude write moves from 1.25x -> 2.0x (+0.75 * 100k * $3/1M = +$0.2250), Gemini turns stay 1.0x
  assert.equal(Number((ttl1hSwitch.projectedInputCostUsd - ttl5mSwitch.projectedInputCostUsd).toFixed(4)), 0.225);
  assert.ok(ttl1hSwitch.notes.includes("2.00x write"), `Expected per-turn maxWriteMultUsed 2.00x in notes, got: ${ttl1hSwitch.notes}`);

  // 2. Gemini -> Claude model-switch session: Turn 1 Gemini stays 1.0x implicit, Turn 2 Claude gets 1.25x/2.0x
  const geminiToClaude = [
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: iso(0),
      model: "gemini-4-neon",
      input_tokens: 100000,
      cache_read_tokens: 0,
      output_tokens: 200
    },
    {
      type: "PLANNER_RESPONSE",
      step_index: 2,
      created_at: iso(30),
      model: "claude-sonnet-4-6",
      usage: { input_tokens: 2000, cache_creation_input_tokens: 100000, cache_read_input_tokens: 0, output_tokens: 200 }
    }
  ];
  const repRev = simulateCachePolicies([geminiToClaude]);
  assert.equal(byId(repRev, "ttl-5m").deltaUsdVsObserved, 0);
  assert.equal(byId(repRev, "ttl-5m").deltaPctVsObserved, 0);
  assert.equal(
    Number((byId(repRev, "ttl-1h").projectedInputCostUsd - byId(repRev, "ttl-5m").projectedInputCostUsd).toFixed(4)),
    0.225
  );

  // 3. Simplified-schema Claude (!hasExplicitCacheCreation) observed on 1h TTL (tObsWrite = 2.0) with fast cadence:
  //    ttl-1h stays 0% delta vs observed, while ttl-5m MUST preserve the 1.25/2.0 (0.625x) write savings (NOT flattened to 1.0x!)
  const simplified1hBursty = [
    { type: "PLANNER_RESPONSE", step_index: 1, created_at: iso(0), model: "claude-sonnet-4-6", input_tokens: 100000, cache_read_tokens: 0 },
    { type: "PLANNER_RESPONSE", step_index: 2, created_at: iso(20), model: "claude-sonnet-4-6", input_tokens: 10000, cache_read_tokens: 100000 },
    { type: "PLANNER_RESPONSE", step_index: 3, created_at: iso(40), model: "claude-sonnet-4-6", input_tokens: 10000, cache_read_tokens: 110000 }
  ];
  const repSimp1h = simulateCachePolicies([simplified1hBursty], { ttlSec: 3600 });
  const simp1hObs = byId(repSimp1h, "observed");
  const simp1h5m = byId(repSimp1h, "ttl-5m");
  const simp1h1h = byId(repSimp1h, "ttl-1h");

  assert.equal(simp1h1h.deltaUsdVsObserved, 0, "Replaying observed 1h tier must have 0% bias");
  assert.equal(simp1h1h.deltaPctVsObserved, 0);
  assert.ok(
    simp1h5m.projectedInputCostUsd < simp1h1h.projectedInputCostUsd,
    `5m TTL ($${simp1h5m.projectedInputCostUsd}) must be strictly cheaper than 1h TTL ($${simp1h1h.projectedInputCostUsd}) on bursty simplified-schema Claude`
  );
  // Exact math: 120k writes * (1.25/2.0 = 0.625) + 210k reads * 0.1 = 96k equiv * $3/1M = $0.2880 vs $0.4230 observed
  assert.equal(simp1hObs.projectedInputCostUsd, 0.423);
  assert.equal(simp1h5m.projectedInputCostUsd, 0.288);
  assert.equal(repSimp1h.recommendedPolicy, "ttl-5m");

  // 4. Simplified-schema Claude observed on 5m TTL (tObsWrite = 1.25) with fast cadence:
  //    ttl-5m stays 0% delta vs observed, while ttl-1h applies exact 2.0/1.25 (1.6x) write surcharge
  const repSimp5m = simulateCachePolicies([simplified1hBursty]);
  const simp5m5m = byId(repSimp5m, "ttl-5m");
  const simp5m1h = byId(repSimp5m, "ttl-1h");
  assert.equal(simp5m5m.deltaUsdVsObserved, 0);
  assert.equal(simp5m5m.deltaPctVsObserved, 0);
  // Exact math: 120k writes * (2.0/1.25 = 1.6) + 210k reads * 0.1 = 213k equiv * $3/1M = $0.6390
  assert.equal(simp5m1h.projectedInputCostUsd, 0.639);
});
