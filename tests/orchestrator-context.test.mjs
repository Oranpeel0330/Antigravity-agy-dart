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
