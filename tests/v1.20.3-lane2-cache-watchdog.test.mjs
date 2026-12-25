import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  analyzeTranscriptCache,
  computeCacheWarmth,
  extractStepTokenUsage,
  resolveModelProfile
} from "../context/lib/cache-analyzer.js";
import { computeStepCostUsd } from "../context/lib/cache/profiles.js";
import { deduplicateTranscriptSteps } from "../context/lib/cache/usage-normalizer.js";
import { simulateCachePolicies } from "../context/lib/cache-simulator.js";
import { normalizeConversationApiRecord } from "../context/lib/conversation-api.js";
import { auditSafetyMonitor } from "../context/lib/safety-monitor-audit.js";
import { ContextModeStore } from "../context/lib/store.js";
import {
  WATCHDOG_PHASES,
  WatchdogMonitor,
  readWatchdogLease,
  recordHookLeaseTransition,
  writeWatchdogLease
} from "../context/lib/watchdog.js";
import {
  clearConversationSummaryCache,
  lookupConversationSummary,
  readConversationParentId
} from "../context/lib/watchdog-summaries.js";
import { inspectLatestTurnInSteps } from "../context/lib/watchdog-transcript.js";
import {
  evaluateQuotaCalibration,
  scanQuotaTranscripts
} from "../scripts/quota-audit.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeJsonl(filePath, steps, mtimeMs = null) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, steps.map((s) => JSON.stringify(s)).join("\n") + "\n", "utf8");
  if (Number.isFinite(mtimeMs)) {
    const dt = new Date(mtimeMs);
    fs.utimesSync(filePath, dt, dt);
  }
}

// =============================================================================
// F-24: Time-gated resolveModelProfile(atMs) & per-step cross-model thinkingCostSharePct
// =============================================================================
test("F-24: cache-analyzer & cache-simulator pass step atMs to resolveModelProfile and price cross-model thinking per step", () => {
  const prePhase2Ms = Date.parse("2026-11-28T10:00:00Z"); // Carbon = $2.00/1M
  const postPhase2Ms = Date.parse("2026-12-02T10:00:00Z"); // Carbon = $4.00/1M

  const makeCarbonSteps = (baseMs) => [
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: new Date(baseMs).toISOString(),
      model: "gemini-4-carbon-high",
      input_tokens: 100_000,
      cache_read_tokens: 0,
      output_tokens: 500
    },
    {
      type: "PLANNER_RESPONSE",
      step_index: 2,
      created_at: new Date(baseMs + 30_000).toISOString(),
      model: "gemini-4-carbon-high",
      input_tokens: 10_000,
      cache_read_tokens: 100_000,
      output_tokens: 500
    }
  ];

  const preDiag = analyzeTranscriptCache(makeCarbonSteps(prePhase2Ms), { nowMs: postPhase2Ms });
  const postDiag = analyzeTranscriptCache(makeCarbonSteps(postPhase2Ms), { nowMs: postPhase2Ms });
  assert.equal(preDiag.modelProfile.inputPer1M, 2.0, "Pre-Phase-2 Carbon must resolve $2.00/1M");
  assert.equal(postDiag.modelProfile.inputPer1M, 4.0, "Post-Phase-2 Carbon must resolve $4.00/1M");
  assert.equal(
    Number((postDiag.estimatedInputCostUsd / preDiag.estimatedInputCostUsd).toFixed(2)),
    2.0,
    "Post-Phase-2 Carbon input cost must be 2x Pre-Phase-2"
  );

  const preSim = simulateCachePolicies([makeCarbonSteps(prePhase2Ms)], { keepaliveTailSec: 255 });
  const postSim = simulateCachePolicies([makeCarbonSteps(postPhase2Ms)], { keepaliveTailSec: 255 });
  assert.equal(
    Number((postSim.observed.estimatedInputCostUsd / preSim.observed.estimatedInputCostUsd).toFixed(2)),
    2.0,
    "Simulator observed cost must respect pre/post Phase-2 timestamp"
  );
  const preKa = preSim.policies.find((p) => p.id === "keepalive-1x");
  const postKa = postSim.policies.find((p) => p.id === "keepalive-1x");
  assert.ok(preKa && postKa);
  assert.ok(
    postKa.deltaUsdVsObserved > preKa.deltaUsdVsObserved * 1.8,
    `Post-Phase-2 Carbon ping cost (${postKa.deltaUsdVsObserved}) must be ~2x Pre-Phase-2 (${preKa.deltaUsdVsObserved})`
  );

  // Cross-model switching thinkingCostSharePct:
  // Step 1: claude-opus-4-6 ($5/1M in, $25/1M out): 100k in ($0.50), 100k thinking ($2.50) -> total $3.00, thinking $2.50
  // Step 2: gemini-2.5-flash-lite ($0.10/1M in, $0.40/1M out): 1,000k in ($0.10), 0 thinking -> total $0.10, thinking $0.00
  // True per-step thinking share = 2.50 / 3.10 = 80.6%
  // (Old collapsed-to-currentModel bug priced Step 1 at Flash-Lite: thinking = $0.04, input = $0.11 -> 26.7%!)
  const crossSteps = [
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: new Date(postPhase2Ms).toISOString(),
      model: "claude-opus-4-6",
      input_tokens: 100_000,
      cache_read_tokens: 0,
      output_tokens: 0,
      thinking_tokens: 100_000
    },
    {
      type: "PLANNER_RESPONSE",
      step_index: 2,
      created_at: new Date(postPhase2Ms + 20_000).toISOString(),
      model: "gemini-2.5-flash-lite",
      input_tokens: 1_000_000,
      cache_read_tokens: 0,
      output_tokens: 0,
      thinking_tokens: 0
    }
  ];
  const crossDiag = analyzeTranscriptCache(crossSteps, { nowMs: postPhase2Ms + 30_000 });
  assert.equal(crossDiag.thinkingCostSharePct, 80.6, `Expected 80.6% per-step thinking share, got ${crossDiag.thinkingCostSharePct}`);
});

// =============================================================================
// F-25: OpenAI inclusive reasoning_tokens normalization & zero double-counting
// =============================================================================
test("F-25: OpenAI inclusive reasoning_tokens subtracted without double-counting while preserving legacy fixtures", () => {
  // 1. Real OpenAI Chat Completions inclusive payload: completion_tokens=2300 includes reasoning_tokens=1800
  const oaiChat = extractStepTokenUsage({
    model: "gpt-5",
    usage: {
      prompt_tokens: 60_000,
      prompt_tokens_details: { cached_tokens: 45_000 },
      completion_tokens: 2300,
      completion_tokens_details: { reasoning_tokens: 1800 }
    }
  });
  assert.equal(oaiChat.outputTokens, 500);
  assert.equal(oaiChat.thinkingTokens, 1800);
  const oaiCost = computeStepCostUsd(oaiChat, "gpt-5", Date.parse("2026-12-02T10:00:00Z"));
  // gpt-5: $1.25/1M in, $0.125/1M cache read, $10/1M out
  // in: 15k * 1.25/1e6 = 0.01875; cache: 45k * 0.125/1e6 = 0.005625; out(500+1800=2300): 2300 * 10/1e6 = 0.023
  assert.equal(Number(oaiCost.totalUsd.toFixed(6)), 0.047375);
  assert.equal(Number(oaiCost.thinkingUsd.toFixed(6)), 0.018);

  // 2. Real OpenAI Responses API inclusive payload: output_tokens=2300 includes output_tokens_details.reasoning_tokens=1800
  const oaiResp = extractStepTokenUsage({
    model: "o3",
    usage: {
      input_tokens: 10_000,
      input_tokens_details: { cached_tokens: 8_000 },
      output_tokens: 2300,
      output_tokens_details: { reasoning_tokens: 1800 }
    }
  });
  assert.equal(oaiResp.outputTokens, 500);
  assert.equal(oaiResp.thinkingTokens, 1800);

  // 3. Pure-reasoning OpenAI turn: completion_tokens === reasoning_tokens -> outputTokens=0
  const oaiPure = extractStepTokenUsage({
    model: "gpt-5.4",
    usage: {
      prompt_tokens: 10_000,
      completion_tokens: 1800,
      completion_tokens_details: { reasoning_tokens: 1800 }
    }
  });
  assert.equal(oaiPure.outputTokens, 0);
  assert.equal(oaiPure.thinkingTokens, 1800);

  // 4. Legacy disjoint fixtures MUST NOT be altered
  const legacyGpt = extractStepTokenUsage({
    model: "gpt-5",
    usage: {
      prompt_tokens: 60_000,
      prompt_tokens_details: { cached_tokens: 45_000 },
      completion_tokens: 500,
      completion_tokens_details: { reasoning_tokens: 1800 }
    }
  });
  assert.equal(legacyGpt.outputTokens, 500);
  assert.equal(legacyGpt.thinkingTokens, 1800);

  const claudeNotSubtracted = extractStepTokenUsage({
    model: "claude-sonnet-4",
    usage: {
      input_tokens: 500,
      cache_read_input_tokens: 12_000,
      output_tokens: 2300,
      output_tokens_details: { reasoning_tokens: 1800 }
    }
  });
  assert.equal(claudeNotSubtracted.outputTokens, 2300);
  assert.equal(claudeNotSubtracted.thinkingTokens, 1800);

  // B6: Helium codenames (standalone / underscore / bracket / paren) are explicit non-OpenAI models
  for (const model of ["helium-high", "helium_high", "helium[1m]", "helium(high)"]) {
    const heliumNotSubtracted = extractStepTokenUsage({
      model,
      usage: {
        prompt_tokens: 10_000,
        completion_tokens: 2300,
        completion_tokens_details: { reasoning_tokens: 1800 }
      }
    });
    assert.equal(heliumNotSubtracted.outputTokens, 2300, model);
    assert.equal(heliumNotSubtracted.thinkingTokens, 1800, model);
  }

  // 5. Direct computeStepCostUsd with outputIncludesThinking flag avoids double counting
  const directInc = computeStepCostUsd(
    { inputTokens: 0, cacheReadTokens: 0, outputTokens: 2300, thinkingTokens: 1800, outputIncludesThinking: true },
    "gpt-5",
    Date.parse("2026-12-02T10:00:00Z")
  );
  assert.equal(Number(directInc.totalUsd.toFixed(6)), 0.023);

  // 6. quota-audit scanQuotaTranscripts reports total completion tokens = 2300 (not 4100!)
  const tmpDir = makeTmpDir("agy-f25-qa-");
  try {
    const brainRoot = path.join(tmpDir, "brain");
    const ts = Date.parse("2026-12-02T10:00:00Z");
    writeJsonl(
      path.join(brainRoot, "oai-conv-1", "transcript.jsonl"),
      [
        { step_index: 0, type: "USER_INPUT", created_at: new Date(ts).toISOString(), content: "hi" },
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          created_at: new Date(ts + 1000).toISOString(),
          model: "gpt-5",
          usage: {
            prompt_tokens: 60_000,
            prompt_tokens_details: { cached_tokens: 45_000 },
            completion_tokens: 2300,
            completion_tokens_details: { reasoning_tokens: 1800 }
          }
        }
      ],
      ts + 2000
    );
    const scan = scanQuotaTranscripts({
      brainRoots: [brainRoot],
      windowStartMs: ts - 60_000,
      windowEndMs: ts + 60_000
    });
    assert.equal(scan.totalOutputTokens, 2300);
    assert.equal(scan.totalThinkingTokens, 1800);
    assert.equal(scan.totalUsd1x, 0.0474);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// =============================================================================
// F-26: preservePrevUsage preserves Claude Code step.message.usage
// =============================================================================
test("F-26: deduplicateTranscriptSteps preserves Claude Code step.message.usage on streaming duplicate finalizer", () => {
  const steps = [
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: "2026-12-02T10:00:00.000Z",
      model: "claude-sonnet-4-6",
      message: {
        role: "assistant",
        model: "claude-sonnet-4-6",
        content: [],
        usage: {
          input_tokens: 1_000,
          cache_read_input_tokens: 50_000,
          cache_creation_input_tokens: 2_000,
          output_tokens: 12
        }
      }
    },
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: "2026-12-02T10:00:02.000Z",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "Final assistant answer" }],
        usage: {
          input_tokens: 0,
          output_tokens: 320
        }
      }
    }
  ];

  const { steps: deduped, duplicateStepCount } = deduplicateTranscriptSteps(steps);
  assert.equal(duplicateStepCount, 1);
  assert.equal(deduped.length, 1);
  const usage = extractStepTokenUsage(deduped[0]);
  assert.equal(usage.inputTokens, 1_000);
  assert.equal(usage.cacheReadTokens, 50_000);
  assert.equal(usage.cacheCreationTokens, 2_000);
  assert.equal(usage.contextTokens, 53_000);
  assert.equal(usage.outputTokens, 320, "Output-only finalizer output_tokens must be preserved");
  assert.deepEqual(deduped[0].message.content, [{ type: "text", text: "Final assistant answer" }]);

  // Also ensure zeroed duplicate message.usage cannot convert an unreported turn into reported 0% bust
  const unreportedSteps = [
    { type: "PLANNER_RESPONSE", step_index: 2, input_tokens: 20_000, output_tokens: 10 },
    {
      type: "PLANNER_RESPONSE",
      step_index: 2,
      message: { content: "done", usage: { input_tokens: 0, cache_read_input_tokens: 0 } }
    }
  ];
  const { steps: unrepDeduped } = deduplicateTranscriptSteps(unreportedSteps);
  const unrepUsage = extractStepTokenUsage(unrepDeduped[0]);
  assert.equal(unrepUsage.contextTokens, 20_000);
  assert.equal(unrepUsage.cacheReadReported, false);
});

// =============================================================================
// F-27: safety-monitor-audit skipFirstPartial reset & deleted statePath cache invalidation
// =============================================================================
test("F-27: safety-monitor-audit resets skipFirstPartial after oversized first chunk and drops memoryStateCache on deleted statePath", () => {
  const tmpDir = makeTmpDir("agy-f27-safety-");
  try {
    const nowMs = Date.parse("2026-12-02T10:05:00Z");
    const logPath = path.join(tmpDir, "language_server.log");
    const statePath = path.join(tmpDir, "safety-state.json");

    // Part 1: Cold scan lands mid-file inside an oversized first partial line (> maxPendingLineBytes)
    // spanning multiple read chunks, followed immediately by a valid safety monitor line.
    // The valid line MUST NOT be dropped by a stale skipFirstPartial flag.
    const logDt = new Date(nowMs - 60_000);
    const pad2 = (n) => String(n).padStart(2, "0");
    const glogStamp = `I${pad2(logDt.getMonth() + 1)}${pad2(logDt.getDate())} ${pad2(logDt.getHours())}:${pad2(logDt.getMinutes())}:${pad2(logDt.getSeconds())}.000000`;
    const validLine =
      `${glogStamp} 12345 safety.go:42] Monitor agy_tool_safety FINISHED: triggered=true, reason="unknown_command", duration=1.5ms\n`;
    const prefixPad = "A".repeat(4000) + "\n";
    const oversizedPartial = "X".repeat(6000) + "\n";
    fs.writeFileSync(logPath, prefixPad + oversizedPartial + validLine, "utf8");
    fs.utimesSync(logPath, new Date(nowMs), new Date(nowMs));

    // maxColdScanBytes=5500 starts mid-way inside `oversizedPartial` (>4096 bytes before first \n)
    // so chunk 1 (4096B) triggers oversizedSkipActive (> maxPendingLineBytes=512), then chunk 2 ends it + has validLine
    const rOversized = auditSafetyMonitor({
      logPaths: [logPath],
      disableDefaultDiscovery: true,
      persistState: false,
      nowMs,
      maxColdScanBytes: 5500,
      maxPendingLineBytes: 512,
      readChunkBytes: 4096
    });
    assert.equal(
      rOversized.window.stage1Triggered,
      1,
      `Valid line right after truncated oversized first chunk must be processed, got stage1Triggered=${rOversized.window.stage1Triggered}`
    );

    // Part 2: External deletion of persisted statePath must NOT resurrect stale offsets from memoryStateCache
    const smallLog = path.join(tmpDir, "small.log");
    fs.writeFileSync(smallLog, validLine, "utf8");
    fs.utimesSync(smallLog, new Date(nowMs), new Date(nowMs));

    const firstRun = auditSafetyMonitor({
      logPaths: [smallLog],
      disableDefaultDiscovery: true,
      statePath,
      nowMs
    });
    assert.equal(firstRun.window.stage1Triggered, 1);
    assert.equal(firstRun.sources.cacheHits, 0);
    assert.ok(fs.existsSync(statePath));

    // Cached second run hits cache
    const cachedRun = auditSafetyMonitor({
      logPaths: [smallLog],
      disableDefaultDiscovery: true,
      statePath,
      nowMs
    });
    assert.equal(cachedRun.sources.cacheHits, 1);

    // Externally delete statePath -> next run must rescan from offset 0 (NOT return stale cacheHit=1)
    fs.unlinkSync(statePath);
    const afterDelete = auditSafetyMonitor({
      logPaths: [smallLog],
      disableDefaultDiscovery: true,
      statePath,
      nowMs
    });
    assert.equal(afterDelete.sources.cacheHits, 0, "Deleted state file must invalidate memoryStateCache");
    assert.ok(afterDelete.sources.bytesScanned > 0, "Deleted state file must rescan log from offset 0");
    assert.equal(afterDelete.window.stage1Triggered, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// =============================================================================
// F-28: Battle Mode branch not misclassified with expiresTs=Infinity + self-heal cache invalidation
// =============================================================================
test("F-28: Battle Mode branches avoid subagent misclassification & Infinity cache poisoning and recover on self-heal", async () => {
  // 1. conversation-api.js normalizeConversationApiRecord
  const battleWithFlag = normalizeConversationApiRecord({
    id: "battle-fork-B",
    metadata: { rootConversationId: "battle-root-A", isBattleMode: true },
    annotations: { title: "Branch B" },
    state: { runState: "RUN_STATE_IDLE" }
  });
  assert.equal(battleWithFlag.isBattleMode, true);
  assert.equal(battleWithFlag.isSubagent, false);

  const battleWithoutFlag = normalizeConversationApiRecord({
    id: "battle-fork-B",
    metadata: { rootConversationId: "battle-root-A" },
    annotations: { title: "Branch B" },
    state: { runState: "RUN_STATE_IDLE" }
  });
  assert.equal(battleWithoutFlag.isSubagent, false, "Distinct rootConversationId alone must not mark Battle Mode branch as subagent");

  const battleChildSubagent = normalizeConversationApiRecord({
    id: "battle-worker-C",
    metadata: { rootConversationId: "battle-root-A", parentConversationId: "battle-fork-B", isBattleMode: true },
    state: { runState: "RUN_STATE_RUNNING" }
  });
  assert.equal(battleChildSubagent.isSubagent, true, "Real child subagent with parentConversationId inside Battle Mode must stay isSubagent=true");

  // 2. WatchdogMonitor legacy root-only lease does not pin expiresTs=Infinity and clears on self-heal
  const tmpDir = makeTmpDir("agy-f28-wd-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  try {
    const now = Date.parse("2026-12-02T10:00:00Z");
    writeWatchdogLease(store, {
      conversationId: "battle-fork-B",
      rootSessionId: "battle-root-A",
      parentConversationId: "",
      isSubagent: true,
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: now
    });

    const monitor = new WatchdogMonitor({
      getStore: () => store,
      nowFn: () => now,
      lookupSummaryFn: () => ({ found: false, isSubagent: false, archived: false }),
      fetchConversationFn: async (cid) => ({
        ok: true,
        found: true,
        id: cid,
        rootConversationId: "battle-root-A",
        parentConversationId: "",
        isBattleMode: true,
        isSubagent: false,
        archived: false
      })
    });

    // Legacy lease observed before self-heal: must NOT pin expiresTs = Infinity
    assert.equal(monitor._isConversationSubagent(store, "battle-fork-B"), true);
    const cachedLegacy = monitor._subagentIdentityCache.get("battle-fork-B");
    assert.ok(cachedLegacy, "Expected subagent cache entry");
    assert.equal(
      Number.isFinite(cachedLegacy.expiresTs),
      true,
      `Legacy root-only lease must NOT cache expiresTs=Infinity, got ${cachedLegacy.expiresTs}`
    );

    // Self-heal via Battle Mode hook (recordHookLeaseTransition with isBattleMode: true)
    recordHookLeaseTransition(
      store,
      "PreInvocation",
      { conversationId: "battle-fork-B", rootConversationId: "battle-root-A", isBattleMode: true, cwd: tmpDir },
      { nowMs: now }
    );
    const healed = readWatchdogLease(store, "battle-fork-B");
    assert.equal(healed.isSubagent, false);
    assert.equal(healed.rootSessionId, "battle-fork-B");

    // Watchdog must immediately invalidate _subagentIdentityCache on self-heal recovery (even at identical nowMs!)
    assert.equal(
      monitor._isConversationSubagent(store, "battle-fork-B", healed),
      false,
      "Self-healed Battle Mode lease must immediately recover from stale _subagentIdentityCache"
    );

    // Sync via GetConversation API with root-only isSubagent=true payload must also never pin Infinity
    const rootOnlyMon = new WatchdogMonitor({
      getStore: () => store,
      nowFn: () => now,
      lookupSummaryFn: () => ({ found: false, isSubagent: false, archived: false }),
      fetchConversationFn: async (cid) => ({
        ok: true,
        found: true,
        id: cid,
        rootConversationId: "battle-root-A",
        parentConversationId: "",
        isSubagent: true,
        archived: false
      })
    });
    await rootOnlyMon.syncConversationApiStatus("conv-root-only-api", { store });
    const apiCached = rootOnlyMon._subagentIdentityCache.get("conv-root-only-api");
    assert.ok(apiCached);
    assert.equal(Number.isFinite(apiCached.expiresTs), true, "Root-only API response must not cache expiresTs=Infinity");
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// =============================================================================
// F-29: Tier-3 delayed cold-miss circuit breaker runs before usedCount >= maxCount
// =============================================================================
test("F-29: Keepalive Tier-3 delayed cold-miss breaker triggers under default ttlKeepaliveMaxCount=1", () => {
  const tmpDir = makeTmpDir("agy-f29-ka-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  try {
    const t0 = Date.parse("2026-12-02T10:00:00Z");
    const sentAt = t0 - 100_000;
    const stopAt = t0 - 95_000;
    const txPath = path.join(tmpDir, "ka-cold.jsonl");

    // Late-flushed keepalive round 1/1 with cache_read_tokens: 0
    writeJsonl(
      txPath,
      [
        { step_index: 1, type: "USER_INPUT", created_at: new Date(sentAt - 200_000).toISOString(), content: "work" },
        {
          step_index: 2,
          type: "PLANNER_RESPONSE",
          created_at: new Date(sentAt - 190_000).toISOString(),
          model: "claude-sonnet-4-6",
          input_tokens: 90_000,
          cache_read_tokens: 0,
          output_tokens: 100
        },
        {
          step_index: 3,
          type: "SYSTEM_MESSAGE",
          created_at: new Date(sentAt + 100).toISOString(),
          content: "[agy-dart TTL Keepalive 1/1] Reply OK only."
        },
        {
          step_index: 4,
          type: "PLANNER_RESPONSE",
          created_at: new Date(sentAt + 1000).toISOString(),
          model: "claude-sonnet-4-6",
          input_tokens: 90_100,
          cache_read_tokens: 0,
          output_tokens: 2,
          content: "OK"
        }
      ],
      stopAt + 5000
    );

    const convId = "conv-f29-default-max1";
    writeWatchdogLease(store, {
      conversationId: convId,
      rootSessionId: convId,
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      stopReason: "NO_TOOL_CALL",
      model: "claude-sonnet-4-6",
      contextTokens: 90_100,
      cacheTtlSec: 300,
      transcriptPath: txPath,
      cacheOriginTs: sentAt + 1000,
      idleAnchorTs: stopAt,
      phaseChangedTs: stopAt,
      updatedTs: stopAt
    });
    store.setTtlKeepaliveState(convId, {
      enabled: true,
      maxCount: 1,
      usedCount: 1,
      lastIdleAnchorTs: sentAt - 10_000,
      lastSentTs: sentAt,
      lastAttemptTs: sentAt,
      pendingAck: false,
      inKeepaliveTurn: false,
      lastDispatchId: "ka_r1_f29",
      lastDispatchMode: "auto",
      pendingColdCheckId: "ka_r1_f29",
      lastColdCheckUsed: 0,
      coldMissTripped: false,
      updatedTs: stopAt
    });

    const recordedTrips = [];
    const origRecord = store.recordKeepaliveColdTrip.bind(store);
    store.recordKeepaliveColdTrip = (pid, ts) => {
      recordedTrips.push({ pid, ts });
      return origRecord(pid, ts);
    };

    const notifications = [];
    const monitor = new WatchdogMonitor({
      getStore: () => store,
      getConfig: () => ({
        stallWatchdog: true,
        ttlKeepalive: true,
        ttlKeepaliveMaxCount: 1,
        ttlKeepaliveLeadSec: 60,
        ttlDesktopNotify: true,
        ttlNotifyLeadSec: 250
      }),
      nowFn: () => t0,
      monoNsFn: () => 50_000_000_000n,
      keepaliveSendFn: async () => ({ ok: true }),
      notifyFn: (n) => {
        notifications.push(n);
        return { dispatched: true };
      },
      lookupSummaryFn: () => ({ found: false, isSubagent: false, archived: false })
    });

    monitor.tick();

    const afterKa = store.getTtlKeepaliveState(convId);
    assert.equal(afterKa.coldMissTripped, true, "Tier-3 breaker must trip coldMissTripped even when usedCount === maxCount === 1");
    assert.equal(afterKa.pendingColdCheckId, "");
    assert.equal(afterKa.lastColdCheckedId, "ka_r1_f29");
    assert.equal(recordedTrips.length, 1, "Cold trip must be recorded for cross-session short-cliff detection");
    assert.equal(
      notifications.some((n) => /Limit \(1\/1\)|自动续温已满/.test(n.title)),
      false,
      "Cold-tripped round must NOT trigger false Auto-Keepalive Limit (1/1) exhausted popup"
    );
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// =============================================================================
// F-31: 0-statSync in pure idle _evaluateIdleTtlNotifications + GetConversation negative cache
// =============================================================================
test("F-31: idle _evaluateIdleTtlNotifications performs 0 fs.statSync and GetConversation failure is negatively cached", async (t) => {
  const tmpDir = makeTmpDir("agy-f31-idle-");
  const agRoot = path.join(tmpDir, "antigravity");
  const brainDir = path.join(agRoot, "brain", "conv-idle-f31", ".system_generated", "logs");
  const annDir = path.join(agRoot, "annotations");
  fs.mkdirSync(brainDir, { recursive: true });
  fs.mkdirSync(annDir, { recursive: true });

  const sumDbPath = path.join(agRoot, "conversation_summaries.db");
  const sumDb = new DatabaseSync(sumDbPath);
  sumDb.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT,
      workspace_uris TEXT,
      parent_conversation_id TEXT,
      nesting_depth INTEGER,
      agent_name TEXT,
      killed INTEGER,
      archived INTEGER
    );
  `);
  sumDb
    .prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run("conv-idle-f31", "Idle Feature", "", "", 0, "", 0, 0);
  sumDb.close();
  fs.writeFileSync(path.join(annDir, "conv-idle-f31.pbtxt"), "archived: false\n", "utf8");

  const txPath = path.join(brainDir, "transcript.jsonl");
  writeJsonl(txPath, [{ step_index: 0, type: "USER_INPUT", content: "hello" }]);

  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  const origStatSync = fs.statSync;
  t.after(() => {
    fs.statSync = origStatSync;
    clearConversationSummaryCache();
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  clearConversationSummaryCache();
  let nowMs = Date.parse("2026-12-02T10:00:00Z");
  let monoNs = 1_000_000_000_000n;
  // Idle with 30s remaining (inside 60s ttlNotifyLeadSec)
  writeWatchdogLease(store, {
    conversationId: "conv-idle-f31",
    rootSessionId: "conv-idle-f31",
    phase: WATCHDOG_PHASES.IDLE,
    subphase: "stopped",
    stopReason: "NO_TOOL_CALL",
    contextTokens: 90_000,
    cacheTtlSec: 300,
    transcriptPath: txPath,
    cacheOriginTs: nowMs - 270_000,
    idleAnchorTs: nowMs - 270_000,
    phaseChangedTs: nowMs - 270_000,
    updatedTs: nowMs - 270_000
  });

  // Mark keepalive exhausted so _evaluateIdleTtlNotifications ACTUALLY reaches
  // _isConversationKilled, _isConversationArchived, and _enrichNotificationLeaseIdentity!
  store.setTtlKeepaliveState("conv-idle-f31", {
    enabled: true,
    maxCount: 1,
    usedCount: 1,
    lastIdleAnchorTs: nowMs - 500_000,
    lastSentTs: nowMs - 400_000,
    lastAttemptTs: nowMs - 400_000,
    pendingAck: false,
    inKeepaliveTurn: false,
    coldMissTripped: false,
    updatedTs: nowMs - 400_000
  });

  let apiFetchCount = 0;
  const dispatchedNotices = [];
  const monitor = new WatchdogMonitor({
    getStore: () => store,
    getConfig: () => ({
      stallWatchdog: true,
      ttlKeepalive: true,
      ttlKeepaliveMaxCount: 1,
      ttlDesktopNotify: true,
      ttlNotifyLeadSec: 60
    }),
    nowFn: () => nowMs,
    monoNsFn: () => monoNs,
    notifyFn: (n) => {
      dispatchedNotices.push(n);
      return { dispatched: true };
    },
    fetchConversationFn: async () => {
      apiFetchCount += 1;
      return { ok: false, error: "timeout" };
    }
  });

  const nonConfigStatTargets = [];
  fs.statSync = function spyStatSync(target, ...rest) {
    const str = String(target || "");
    if (!str.toLowerCase().endsWith("config.json")) {
      nonConfigStatTargets.push(str);
    }
    return origStatSync.call(fs, target, ...rest);
  };

  // Run 5 consecutive idle ticks spaced 1s apart (within 10s negative cache TTL)
  for (let i = 0; i < 5; i++) {
    nowMs += 1_000;
    monoNs += 1_000_000_000n;
    monitor.tick();
    await new Promise((r) => setImmediate(r));
  }

  assert.equal(dispatchedNotices.length, 1, "TTL expiring notification should dispatch cleanly");
  assert.deepEqual(
    nonConfigStatTargets,
    [],
    `Pure idle _evaluateIdleTtlNotifications must invoke 0 non-config fs.statSync, got: ${nonConfigStatTargets.join(", ")}`
  );
  assert.equal(monitor.statSyncCount, 0, "monitor.statSyncCount must stay 0 during pure idle");
  assert.equal(apiFetchCount, 1, `GetConversation failure must be negatively cached across idle ticks, got ${apiFetchCount} calls`);

  // Advance past 10s negative cache TTL -> retries cleanly once
  nowMs += 11_000;
  monoNs += 11_000_000_000n;
  monitor.tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(apiFetchCount, 2, "Expired negative cache must allow retry");
  assert.deepEqual(nonConfigStatTargets, [], "Retry tick during pure idle must still invoke 0 non-config fs.statSync");
});

// =============================================================================
// F-32: SUBAGENT_BG parallel read_file preservation, empty tool_calls: [], SQLITE_BUSY parent no negative cache
// =============================================================================
test("F-32: SUBAGENT_BG resists parallel read_file downgrade, empty tool_calls:[] stops backward scan, SQLITE_BUSY does not negative-cache parent", () => {
  const tmpDir = makeTmpDir("agy-f32-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  try {
    // 1. watchdog-lease-core: parallel read_file must NOT downgrade 1200s SUBAGENT_BG to 90s TOOL_RUNNING
    const t0 = Date.parse("2026-12-02T10:00:00Z");
    const bgLease = recordHookLeaseTransition(
      store,
      "PreToolUse",
      {
        conversationId: "conv-bg-parallel",
        toolCall: { id: "call-sub-1", name: "invoke_subagent", args: { Prompt: "run audit" } }
      },
      { nowMs: t0 }
    );
    assert.equal(bgLease.phase, WATCHDOG_PHASES.SUBAGENT_BG);
    assert.equal(bgLease.activeTool, "invoke_subagent");

    const afterParallelRead = recordHookLeaseTransition(
      store,
      "PreToolUse",
      {
        conversationId: "conv-bg-parallel",
        toolCall: { id: "call-read-1", name: "read_file", args: { Path: "a.js" } }
      },
      { nowMs: t0 + 100 }
    );
    assert.equal(
      afterParallelRead.phase,
      WATCHDOG_PHASES.SUBAGENT_BG,
      "Parallel read_file must NOT downgrade SUBAGENT_BG lease to TOOL_RUNNING"
    );
    assert.equal(afterParallelRead.activeTool, "invoke_subagent");

    // Parallel fast MCP PostToolUse must also preserve SUBAGENT_BG
    const afterFastPost = recordHookLeaseTransition(
      store,
      "PostToolUse",
      {
        conversationId: "conv-bg-parallel",
        toolCall: { id: "call-mcp-1", name: "ctx_search", args: { query: "foo" } }
      },
      { nowMs: t0 + 200 }
    );
    assert.equal(afterFastPost.phase, WATCHDOG_PHASES.SUBAGENT_BG);

    // 2. watchdog-transcript: empty `tool_calls: []` must NOT be treated as active tool calls
    const txSteps = [
      {
        step_index: 1,
        type: "SYSTEM_MESSAGE",
        created_at: "2026-12-02T09:50:00.000Z",
        content: "[agy-dart TTL Keepalive 1/3] Reply OK"
      },
      {
        step_index: 2,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-02T09:50:02.000Z",
        input_tokens: 50_000,
        cache_read_tokens: 45_000,
        output_tokens: 2,
        tool_calls: [],
        content: "OK"
      },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-02T09:55:00.000Z",
        input_tokens: 52_000,
        cache_read_tokens: 48_000,
        output_tokens: 120,
        tool_calls: [],
        content: "Standalone final turn"
      }
    ];
    const latestInfo = inspectLatestTurnInSteps(txSteps);
    assert.equal(latestInfo.hasPlanner, true);
    assert.equal(
      latestInfo.precededByKeepalivePrompt,
      false,
      "Empty tool_calls:[] on prior PLANNER_RESPONSE must break backward scan so older keepalive prompt is not misattributed"
    );

    // 3. watchdog-summaries: transient SQLITE_BUSY in readConversationParentId must NOT negative-cache
    const errState = { hadError: false };
    const busyDbMock = {
      prepare() {
        return {
          get() {
            const err = new Error("SQLITE_BUSY: database is locked");
            err.code = "SQLITE_BUSY";
            throw err;
          }
        };
      }
    };
    assert.equal(readConversationParentId(busyDbMock, "child-busy", "", errState), "");
    assert.equal(errState.hadError, true, "SQLITE_BUSY must flag errorState.hadError=true");

    // Non-busy missing-table error must NOT flag hadError
    const missingTableState = { hadError: false };
    const noTableMock = {
      prepare() {
        return {
          get() {
            throw new Error("no such table: conversation_parents");
          }
        };
      }
    };
    assert.equal(readConversationParentId(noTableMock, "child-notable", "", missingTableState), "");
    assert.equal(missingTableState.hadError, false);

    // End-to-end DB lock check: when conversation_parents query cannot complete cleanly, summary lookup must not negative-cache
    const agRoot = path.join(tmpDir, "ag-busy");
    fs.mkdirSync(agRoot, { recursive: true });
    const sumDbPath = path.join(agRoot, "conversation_summaries.db");
    const dbInit = new DatabaseSync(sumDbPath);
    dbInit.exec(`
      CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, workspace_uris TEXT);
      CREATE TABLE conversation_parents (conversation_id TEXT PRIMARY KEY, parent_id TEXT);
      INSERT INTO conversation_parents VALUES ('child-lock-1', 'parent-lock-1');
    `);
    dbInit.close();

    clearConversationSummaryCache();
    // Hold an exclusive write lock so the read times out with SQLITE_BUSY
    const locker = new DatabaseSync(sumDbPath);
    locker.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; INSERT INTO conversation_summaries VALUES ('other', 't', '');");
    const duringLock = lookupConversationSummary("child-lock-1", {
      summaryDbPath: sumDbPath,
      allowDefaultDb: false,
      maxWaitMs: 30
    });
    assert.equal(duringLock.parentConversationId, "");
    locker.exec("COMMIT;");
    locker.close();

    // Immediately after lock release (same timestamp, no cache clear): must NOT have negative-cached the busy miss!
    const afterUnlock = lookupConversationSummary("child-lock-1", {
      summaryDbPath: sumDbPath,
      allowDefaultDb: false,
      maxWaitMs: 250
    });
    assert.equal(afterUnlock.parentConversationId, "parent-lock-1");
    assert.equal(afterUnlock.isSubagent, true);
  } finally {
    clearConversationSummaryCache();
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// =============================================================================
// F-33: benchmark.mjs zero-arg/malformed guard, quota-audit fixes, cache-simulator alignment
// =============================================================================
test("F-33: benchmark guards zero-arg/malformed calls; quota-audit hit-rate/dedup/#1890-prewindow/reset-boundary; simulator alignment", () => {
  const tmpDir = makeTmpDir("agy-f33-");
  try {
    // 1. fast/benchmark.mjs: zero-arg and malformed tool call arguments on context-growth turn must not throw TypeError
    const benchTx = path.join(tmpDir, "bench-zero-arg.jsonl");
    const t0 = Date.parse("2026-12-02T10:00:00Z");
    writeJsonl(benchTx, [
      { step_index: 0, type: "USER_INPUT", created_at: new Date(t0).toISOString(), content: "check accounts" },
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: new Date(t0 + 1000).toISOString(),
        model: "claude-sonnet-4-6",
        input_tokens: 10_000,
        cache_read_tokens: 0,
        output_tokens: 50,
        tool_calls: [{ name: "list_plugin_accounts" }]
      },
      { step_index: 2, type: "GENERIC", content: "ok" },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: new Date(t0 + 2000).toISOString(),
        model: "claude-sonnet-4-6",
        input_tokens: 5_000,
        cache_read_tokens: 10_000,
        output_tokens: 60,
        tool_calls: [{ name: "list_plugin_accounts" }] // growth = +5000 with zero args!
      },
      { step_index: 4, type: "GENERIC", content: "ok" },
      {
        step_index: 5,
        type: "PLANNER_RESPONSE",
        created_at: new Date(t0 + 3000).toISOString(),
        model: "claude-sonnet-4-6",
        input_tokens: 8_000,
        cache_read_tokens: 15_000,
        output_tokens: 70,
        tool_calls: [{ name: "run_command", arguments: "{malformed json" }] // growth = +8000 with malformed args!
      }
    ]);
    const benchRes = spawnSync(
      process.execPath,
      [path.join(ROOT, "fast", "benchmark.mjs"), "analyze", "--json", benchTx],
      { encoding: "utf8", windowsHide: true }
    );
    assert.equal(benchRes.status, 0, `benchmark.mjs must not crash on zero-arg/malformed calls: ${benchRes.stderr}`);
    const benchJson = JSON.parse(benchRes.stdout);
    assert.ok(benchJson.topContextGrowth.length >= 2);
    assert.equal(benchJson.topContextGrowth[0].parameters, "");

    // 2. scripts/quota-audit.mjs:
    //    (a) cacheCreationTokens included in hit-rate denominator
    //    (b) deduplicateTranscriptSteps prevents streaming duplicate 2x billing
    //    (c) #1890 custom-agent lineage preserved when parent transcript mtimeMs predates window
    const brainRoot = path.join(tmpDir, "brain");
    const winStart = Date.parse("2026-12-02T09:00:00Z");
    const winEnd = Date.parse("2026-12-02T11:00:00Z");
    const parentOldMs = Date.parse("2026-11-30T08:00:00Z"); // 49h before windowStartMs!

    // Parent went idle 2 days before windowStartMs, after spawning custom agent `my-custom-auditor`
    writeJsonl(
      path.join(brainRoot, "old-parent-0001", "transcript.jsonl"),
      [
        { step_index: 0, type: "USER_INPUT", created_at: new Date(parentOldMs).toISOString(), content: "audit repo" },
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          created_at: new Date(parentOldMs + 1000).toISOString(),
          model: "claude-sonnet-4-6",
          input_tokens: 10_000,
          cache_read_tokens: 0,
          output_tokens: 100,
          tool_calls: [{ name: "invoke_subagent", args: { TypeName: '"my-custom-auditor"', Role: '"Auditor"' } }]
        },
        {
          step_index: 2,
          type: "GENERIC",
          created_at: new Date(parentOldMs + 2000).toISOString(),
          content: 'Created subagent:\n{"conversationId":"in-window-child-0002"}'
        }
      ],
      parentOldMs + 5000
    );

    // Child runs INSIDE window with cache_creation_tokens AND a duplicate streaming step_index:1!
    writeJsonl(
      path.join(brainRoot, "in-window-child-0002", "transcript.jsonl"),
      [
        {
          step_index: 0,
          type: "SYSTEM_MESSAGE",
          created_at: new Date(winStart + 60_000).toISOString(),
          content: "[Message] sender=old-parent-0001 content=run checks"
        },
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          created_at: new Date(winStart + 120_000).toISOString(),
          model: "claude-sonnet-4-6",
          usage: {
            input_tokens: 10_000,
            cache_read_input_tokens: 50_000,
            cache_creation_input_tokens: 40_000,
            output_tokens: 50
          }
        },
        // Streaming finalizer duplicate with same step_index=1 (must be deduplicated, NOT double-counted!)
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          created_at: new Date(winStart + 122_000).toISOString(),
          model: "claude-sonnet-4-6",
          usage: {
            input_tokens: 10_000,
            cache_read_input_tokens: 50_000,
            cache_creation_input_tokens: 40_000,
            output_tokens: 200
          }
        }
      ],
      winStart + 130_000
    );

    const qaScan = scanQuotaTranscripts({
      brainRoots: [brainRoot],
      windowStartMs: winStart,
      windowEndMs: winEnd
    });
    // Dedup check: only 1 step counted (not 2!)
    assert.equal(qaScan.totalSteps, 1, "Duplicate step_index must be deduplicated in quota-audit");
    assert.equal(qaScan.totalInputTokens, 10_000);
    assert.equal(qaScan.totalCacheReadTokens, 50_000);
    assert.equal(qaScan.totalCacheCreationTokens, 40_000);
    // Hit rate denominator MUST include cacheCreationTokens: 50k / (10k + 50k + 40k) = 50.0% (NOT 83.3%!)
    assert.equal(qaScan.overallCacheHitPct, 50);
    assert.equal(qaScan.conversations[0].cacheHitPct, 50);
    assert.equal(qaScan.modelBreakdown[0].cacheHitPct, 50);
    // #1890 pre-window parent lineage check: child MUST be classified under custom_agent (4x)!
    assert.equal(qaScan.buckets.custom_agent.conversationCount, 1);
    assert.equal(qaScan.conversations[0].bucket, "custom_agent");
    assert.equal(qaScan.conversations[0].isCustomLineage, true);
    assert.equal(qaScan.conversations[0].agentType, "my-custom-auditor");

    // 2(d). Quota calibration lookback stops at weekly reset boundary when two equal points occur after reset
    const marksAfterResetEqual = [
      { tsMs: Date.parse("2026-11-24T10:00:00Z"), remainingPct: 95, pool: "all" },
      { tsMs: Date.parse("2026-11-25T10:00:00Z"), remainingPct: 80, pool: "all" },
      // Weekly reset occurred here (80 -> 90)!
      { tsMs: Date.parse("2026-12-01T10:00:00Z"), remainingPct: 90, pool: "all" },
      { tsMs: Date.parse("2026-12-02T10:00:00Z"), remainingPct: 90, pool: "all" }
    ];
    const cal = evaluateQuotaCalibration(marksAfterResetEqual, { brainRoots: [brainRoot] });
    assert.equal(
      cal.status,
      "no_quota_drop_yet",
      `Lookback must stop at weekly reset boundary (80->90) and NOT pair pre-reset 95% with post-reset 90%, got ${cal.status}`
    );

    // 3. context/lib/cache-simulator.js: align extractSessionTrace and observed replay accounting
    //    (dedup streaming duplicates + unreported cache-read telemetry + keepalive SYSTEM_MESSAGE)
    const simBase = Date.parse("2026-12-02T10:00:00Z");
    const simSteps = [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: new Date(simBase).toISOString(),
        model: "claude-sonnet-4-6",
        input_tokens: 20_000,
        cache_read_tokens: 0,
        output_tokens: 20
      },
      // Streaming duplicate of step 1 (must be deduplicated in BOTH observedDiag and extractSessionTrace!)
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: new Date(simBase + 500).toISOString(),
        model: "claude-sonnet-4-6",
        input_tokens: 20_000,
        cache_read_tokens: 0,
        output_tokens: 150
      },
      {
        step_index: 2,
        type: "SYSTEM_MESSAGE",
        created_at: new Date(simBase + 20_000).toISOString(),
        content: "[agy-dart TTL Keepalive 1/3] Reply OK"
      },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: new Date(simBase + 30_000).toISOString(),
        model: "claude-sonnet-4-6",
        input_tokens: 4_000,
        cache_read_tokens: 20_000,
        output_tokens: 100
      },
      // Unreported cache-read turn (omits cache_read_tokens -> must NOT count as bust or distort hit rate)
      {
        step_index: 4,
        type: "PLANNER_RESPONSE",
        created_at: new Date(simBase + 60_000).toISOString(),
        model: "claude-sonnet-4-6",
        input_tokens: 28_000,
        output_tokens: 100
      }
    ];
    const simReport = simulateCachePolicies([simSteps]);
    const obs = simReport.policies.find((p) => p.id === "observed");
    const ttl5m = simReport.policies.find((p) => p.id === "ttl-5m");
    assert.equal(obs.projectedBusts, 0);
    assert.equal(ttl5m.projectedBusts, 0, "Unreported cache-read turn must not be fabricated as a bust in replayTtlPolicy");
    assert.equal(obs.projectedHitRate, simReport.observed.weightedHitRate, "observedPolicy hit rate must match observed.weightedHitRate");
    assert.equal(ttl5m.projectedHitRate, obs.projectedHitRate, "Deduplicated ttl-5m hit rate must match observed");
    assert.equal(ttl5m.deltaPctVsObserved, 0, `Deduplicated 0-bust trace must show 0% delta for ttl-5m, got ${ttl5m.deltaPctVsObserved}%`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// =============================================================================
// P3.6: computeCacheWarmth sanitizes explicit criticalTokens: null / 0 / NaN
// =============================================================================
test("P3.6: computeCacheWarmth sanitizes explicit criticalTokens: null so 0 >= null never evaluates true", () => {
  const withNull = computeCacheWarmth({ currentContextTokens: 0, criticalTokens: null });
  assert.equal(withNull.cacheTemperature, "cold");
  assert.equal(withNull.compactAdvice, "none", "0 >= null must NEVER trigger critical_compact");

  const withZero = computeCacheWarmth({ currentContextTokens: 10_000, criticalTokens: 0 });
  assert.equal(withZero.compactAdvice, "none");

  const withNaN = computeCacheWarmth({ currentContextTokens: 10_000, criticalTokens: Number.NaN });
  assert.equal(withNaN.compactAdvice, "none");

  const aboveDefault = computeCacheWarmth({ currentContextTokens: 165_000, criticalTokens: null });
  assert.equal(aboveDefault.compactAdvice, "critical_compact", "Invalid criticalTokens must fall back to CONTEXT_CRITICAL_TOKENS (160k)");

  const sanityProfile = resolveModelProfile("claude-sonnet-4-6");
  assert.equal(sanityProfile.criticalTokens, 160_000);
});
