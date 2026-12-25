import test from "node:test";
import assert from "node:assert/strict";
import { analyzeTranscriptCache, extractTranscriptReadState, isSubagentStep } from "../context/lib/cache-analyzer.js";

const nowMs = Date.parse("2026-12-10T10:00:00Z");
const main = (tokens, extra = {}) => ({
  type: "PLANNER_RESPONSE", model: "gemini-pro-orchestrator",
  input_tokens: tokens, cache_read_tokens: 0, output_tokens: 12, ...extra
});
const worker = (tokens, extra = {}) => main(tokens, {
  isSubagent: true, model: "claude-sonnet-4-5", ...extra
});
function analyze(...rows) {
  return analyzeTranscriptCache(rows.map((row, i) => ({
    step_index: i, created_at: new Date(nowMs - 60000 + i * 10000).toISOString(), ...row
  })), { nowMs });
}

test("Helium uses the Gemini window without borrowing a Swarm worker's budget (#49, #46)", () => {
  for (const effort of ["medium", "high", "xhigh"]) {
    const root = main(255488, { model: "gemini-helium-" + effort });
    for (const result of [analyze(root), analyze(root, worker(375069, { model: "gemini-neon-high", maxTokenLimit: 1000000 }))]) {
      assert.equal(result.modelProfile.windowTokens, 512000);
      assert.equal(result.currentContextTokens, 255488);
      assert.equal(result.watermark, "ok");
      assert.equal(result.compactionCount, 0);
    }
  }
  const helium = main(10000, { model: "gemini-helium-high" });
  assert.equal(analyze({ ...helium, maxTokenLimit: 320000 }).modelProfile.windowTokens, 320000);
  assert.equal(analyze(main(10000, { model: "gemini-helium-1m" })).modelProfile.windowTokens, 1000000);
  assert.equal(analyze(main(10000, { model: "gemini-heliumx" })).modelProfile.windowTokens, 200000);

  // B6: bracket/paren suffixes on Gemini 4 codenames must match gemini-4-1m / gemini-4-512k
  const carbon1m = analyze(main(10000, { model: "google/carbon[1m]" }));
  assert.equal(carbon1m.modelProfile.id, "gemini-4-1m");
  assert.equal(carbon1m.modelProfile.windowTokens, 1000000);
  const helium1mBracket = analyze(main(10000, { model: "gemini-helium[1m]" }));
  assert.equal(helium1mBracket.modelProfile.id, "gemini-4-1m");
  assert.equal(helium1mBracket.modelProfile.windowTokens, 1000000);
  const heliumParen = analyze(main(10000, { model: "gemini-helium(high)" }));
  assert.equal(heliumParen.modelProfile.id, "gemini-4-512k");
  assert.equal(heliumParen.modelProfile.windowTokens, 512000);
});

test("Orchestrator: worker usage counts towards totals but never replaces the active context", () => {
  const root = main(138000);
  const child = worker(8400);
  const before = analyze(root);
  const mixed = analyze(root, child);
  assert.equal(mixed.currentContextTokens, 138000);
  assert.equal(mixed.currentModel, root.model);
  assert.equal(mixed.modelProfile.windowTokens, before.modelProfile.windowTokens);
  assert.equal(mixed.lastPlannerAt, before.lastPlannerAt);
  assert.equal(mixed.ttlRemainingSec, before.ttlRemainingSec);
  assert.equal(mixed.compactionCount, 0);
  assert.equal(mixed.subagentBreakdown.subagentTurns, 1);
  assert.equal(mixed.turnsWithUsage, 2);
  assert.equal(mixed.uncachedInputTokensTotal, 146400);
  assert.equal(mixed.outputTokensTotal, 24);
  assert.ok(Math.abs(mixed.estimatedInputCostUsd - before.estimatedInputCostUsd - analyze(child).estimatedInputCostUsd) < 1e-6);
  assert.equal(analyze(root, child, main(139000)).currentContextTokens, 139000);
});

test("Orchestrator: worker limits and watermarks stay local even with the same model", () => {
  const root = main(6000, { maxTokenLimit: 512000, maxOutputTokens: 8192 });
  const child = main(477000, { source: "SUBAGENT", maxTokenLimit: 1000000, maxOutputTokens: 16384 });
  const mixed = analyze(root, child, worker(0));
  assert.equal(mixed.currentContextTokens, 6000);
  assert.equal(mixed.modelProfile.windowTokens, 512000);
  assert.equal(mixed.modelProfile.reservedOutputTokens, 8192);
  assert.equal(mixed.watermark, "ok");
  assert.equal(mixed.lastPlannerAt, analyze(root).lastPlannerAt);
  assert.equal(analyze(child, main(6000)).modelProfile.windowTokens, 512000);
  assert.equal(analyze(child).modelProfile.windowTokens, 1000000);
  assert.equal(analyze(child).currentContextTokens, 477000);
});

test("Orchestrator: named primary and explicitly tagged child remain distinct", () => {
  const root = main(138000, { agent: "orchestrator" });
  const child = worker(8400, { agent_name: "orchestrator" });
  const mixed = analyze(root, child);
  assert.equal(mixed.subagentBreakdown.primaryTurns, 1);
  assert.equal(mixed.subagentBreakdown.subagentTurns, 1);
  assert.equal(mixed.currentContextTokens, 138000);
  assert.equal(mixed.compactionCount, 0);
  assert.equal(extractTranscriptReadState([root, child]).latestContextTokens, 138000);
  assert.equal(isSubagentStep(main(1, { agent_name: "Orchestrator", subagentId: "child" })), true);
  assert.equal(isSubagentStep({ type: "USER_INPUT", agent: "orchestrator" }), true);
});

test("Orchestrator: a worker cannot end or mask a real primary compaction", () => {
  const root = main(155000);
  const child = worker(8400);
  const compact = { type: "USER_INPUT", content: "/compact" };
  const after = main(4500);
  const pending = analyze(root, compact, child);
  assert.equal(pending.currentContextTokens, analyze(root, compact).currentContextTokens);
  for (const rows of [[root, compact, child, after], [root, child, after]]) {
    const result = analyze(...rows, worker(42000));
    assert.equal(result.currentContextTokens, 4500);
    assert.equal(result.compactionCount, 1);
    assert.equal(result.latestCompactionEvent.prevCtxTokens, 155000);
    assert.equal(result.latestCompactionEvent.currCtxTokens, 4500);
  }
});

test("#46: Swarm usage is counted without replacing the primary context or inventing a compaction", () => {
  const root = main(260000, { agent: "orchestrator", maxTokenLimit: 512000 });
  const next = main(262000);
  for (const marker of [
    { isSwarmWorker: true }, { common: { swarmWorker: true } }, { metadata: { is_swarm_worker: true } },
    { swarm: { isWorker: true } }, { swarm: { role: "worker" } }, { role: "swarm-worker" },
    { swarmRole: "worker" }, { agentName: "worker" }
  ]) {
    for (const tokens of [8100, 470000]) {
      const child = main(tokens, { ...marker, model: "gemini-4-helium" });
      const during = analyze(root, child);
      assert.equal(during.currentContextTokens, 260000, JSON.stringify(marker));
      assert.equal(during.watermark, "ok");
      assert.equal(during.currentModel, root.model);
      assert.equal(during.uncachedInputTokensTotal, 260000 + tokens);
      assert.equal(during.subagentBreakdown.subagentTurns, 1);
      assert.equal(extractTranscriptReadState([root, child]).latestContextTokens, 260000);
      assert.equal(analyze(root, child, next).compactionCount, 0);
      assert.equal(extractTranscriptReadState([root, child, next]).compactionEvent, null);
    }
  }
});

test("#46: equal step numbers preserve both owners, and a worker alone keeps its context", () => {
  const parent = main(260000, { step_index: 1, swarm: { role: "coordinator" } });
  const child = main(470000, { step_index: 1, isSwarmWorker: true });
  for (const rows of [[parent, child], [child, parent]]) {
    const result = analyze(...rows);
    assert.equal(result.currentContextTokens, 260000);
    assert.equal(result.uncachedInputTokensTotal, 730000);
    assert.equal(result.turnsWithUsage, 2);
  }
  assert.equal(analyze(child).currentContextTokens, 470000);
  assert.equal(isSubagentStep(main(1, { role: "coordinator", isSwarmWorker: false })), false);
  assert.equal(isSubagentStep(main(1, { model: "gemini-flash-worker-agy", content: "isSwarmWorker" })), false);
});

test("#46: the first visible workers never define a mixed transcript's compaction boundary", () => {
  const a = worker(32000, { subagent_id: "worker-a" });
  const b = main(16000, { isSwarmWorker: true });
  const parent = [main(44000), main(46000)];
  for (const childStep of [b, { type: "CHECKPOINT", isSwarmWorker: true },
    { type: "USER_INPUT", content: "/compact", isSwarmWorker: true }]) {
    const rows = [a, childStep, ...parent];
    const diag = analyze(...rows);
    assert.equal(diag.compactionCount, 0);
    assert.equal(diag.latestCompactionEvent, null);
    assert.deepEqual(extractTranscriptReadState(rows), { compactionEvent: null, latestContextTokens: 46000 });
    const compacted = [...rows, main(6000)];
    assert.equal(analyze(...compacted).compactionCount, 1);
    assert.equal(extractTranscriptReadState(compacted).compactionEvent.prevCtxTokens, 46000);
  }
  const solo = [main(32000, { isSwarmWorker: true }), b];
  assert.equal(analyze(...solo).compactionCount, 1);
  assert.equal(extractTranscriptReadState(solo).compactionEvent.prevCtxTokens, 32000);
});

test("#46: an independent Swarm worker keeps its failure without settling another session's check", () => {
  const check = (id, tokens, exit, marker = {}) => [
    main(tokens, { ...marker, tool_calls: [{ id, name: "run_command",
      args: { CommandLine: "node --test tests/payments.test.js" } }] }),
    { ...marker, type: "TOOL_RESULT", tool_call_id: id, exit_code: exit,
      content: exit ? "AssertionError: balance mismatch\n1 failed" : "1 passed" }
  ];
  const child = { isSwarmWorker: true, conversationId: "worker" };
  const failed = check("w", 30000, 1, child);
  const solo = analyze(...failed);
  assert.equal(solo.checkStatus.latestCheck?.outcome, "fail");
  assert.equal(solo.checkStatus.unresolvedFailures.length, 1);
  assert.equal(solo.subagentBreakdown.subagentTurns, 1);
  const unrelated = check("b", 12000, 0, { ...child, conversationId: "other" });
  const scoped = analyzeTranscriptCache([...failed, ...unrelated], { nowMs, conversationId: "worker" });
  assert.equal(scoped.compactionCount, 0);
  assert.equal(scoped.checkStatus.latestCheck?.outcome, "fail");
  assert.equal(analyze(...failed, ...check("retry", 31000, 0, child)).checkStatus.unresolvedFailures.length, 0);
  assert.equal(analyze(...failed, ...check("p", 40000, 0)).checkStatus.latestCheck.outcome, "pass");
  for (const tokens of [40000, 0]) {
    const mixed = analyze(...check("p", tokens, 1), ...check("w", 30000, 0, child));
    assert.equal(mixed.checkStatus.latestCheck.outcome, "fail");
    assert.equal(mixed.checkStatus.unresolvedFailures.length, 1);
  }
});

test("#46: a sampled worker needs matching session evidence before it can clear caches or settle a check", () => {
  const marker = { isSwarmWorker: true, conversationId: "job-a" };
  const rows = [
    main(30000, marker),
    { type: "CHECKPOINT", ...marker },
    main(5000, { ...marker, tool_calls: [{ id: "a", name: "run_command", args: { CommandLine: "node --test" } }] }),
    { type: "TOOL_RESULT", tool_call_id: "a", exit_code: 1, content: "AssertionError: balance mismatch", ...marker }
  ];
  const inspect = conversationId => analyzeTranscriptCache(rows, { nowMs, isTailSlice: true, conversationId });
  const self = inspect("job-a");
  assert.equal(self.currentContextTokens, 5000);
  assert.equal(self.compactionCount, 1);
  assert.equal(self.checkStatus.latestCheck?.outcome, "fail");
  const other = inspect("job-b");
  assert.equal(other.compactionCount, 0);
  assert.equal(other.checkStatus.latestCheck, null);
});
