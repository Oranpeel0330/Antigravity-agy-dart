import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  analyzeMultipleSessionsCache,
  analyzeTranscriptCache,
  deduplicateTranscriptSteps,
  extractLatestCompactionEvent,
  formatCacheDiagMarkdown,
  parseExplicitStepIndex,
  parseTranscriptLines,
  readTranscriptFullLight,
  renderHitRateAsciiTrend,
  resolveSiblingCompactTranscript
} from "../context/lib/cache-analyzer.js";
import { fetchDashboardHtml } from "./helpers/dashboard-html.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const BASE_MS = Date.parse("2026-12-03T10:00:00.000Z");
const isoAt = (sec) => new Date(BASE_MS + sec * 1000).toISOString();

function makeTurn(stepIndex, offsetSec, ctxTokens, cacheReadTokens, extra = {}) {
  const hasExplicitRead = cacheReadTokens !== undefined;
  const safeRead = typeof cacheReadTokens === "number" && Number.isFinite(cacheReadTokens) ? cacheReadTokens : 0;
  const inputTokens = Math.max(0, ctxTokens - safeRead);
  const step = {
    type: "PLANNER_RESPONSE",
    step_index: stepIndex,
    created_at: isoAt(offsetSec),
    model: "gemini-4-neon-xhigh",
    input_tokens: inputTokens,
    output_tokens: 200,
    ...extra
  };
  if (hasExplicitRead) {
    step.cache_read_tokens = cacheReadTokens;
  }
  return step;
}

function makeDashboardVm(html) {
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "Expected inline script in dashboard HTML");
  const mainScript = scriptMatch[1];
  const mockElements = new Map();
  const makeEl = (id) => {
    const classes = new Set();
    const el = {
      id,
      className: "",
      textContent: "",
      innerText: "",
      innerHTML: "",
      title: "",
      value: "",
      options: [],
      dataset: {},
      style: {},
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        contains: (c) => classes.has(c)
      }
    };
    mockElements.set(id, el);
    return el;
  };
  const sandbox = {
    window: { location: { search: "" }, addEventListener: () => {} },
    document: {
      documentElement: { lang: "en" },
      title: "",
      getElementById: (id) => mockElements.get(id) || makeEl(id),
      createElement: () => makeEl("tmp"),
      querySelectorAll: () => [],
      body: { appendChild: () => {}, removeChild: () => {} },
      execCommand: () => true
    },
    navigator: { language: "en-US" },
    URLSearchParams,
    Headers: class { set() {} has() { return false; } },
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    console: { error: () => {}, log: () => {} },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {}
  };
  vm.runInNewContext(mainScript, sandbox);
  return { sandbox, mockElements };
}

test("v1.13.4-1: deduplicateTranscriptSteps replaces same step_index in place, isolates subagents, and preserves unindexed steps", () => {
  const rawSteps = [
    // Draft line (cache_read=0, low input) followed by finalized line (cache_read=90000) for same step_index=1
    makeTurn(1, 0, 100000, 0, {
      tool_calls: [{ id: "tc-1", name: "run_command", args: { CommandLine: "npm test" } }]
    }),
    { type: "TOOL_RESULT", step_index: 2, tool_call_id: "tc-1", exit_code: 0, content: "Command exited with code 0.\nok" },
    makeTurn(1, 1, 100000, 90000, {
      tool_calls: [{ id: "tc-1", name: "run_command", args: { CommandLine: "npm test" } }]
    }),
    // Subagent step with the SAME step_index=1 must NOT overwrite primary step_index=1
    makeTurn(1, 5, 20000, 15000, { subagent: true, subagent_id: "sub-alpha" }),
    // Duplicate of sub-alpha step_index=1 DOES dedup within sub-alpha
    makeTurn(1, 6, 20000, 18000, { subagent: true, subagent_id: "sub-alpha" }),
    // Trailing empty-usage duplicate of primary step_index=3 preserves earlier usage
    makeTurn(3, 15, 110000, 100000),
    { type: "PLANNER_RESPONSE", step_index: 3, created_at: isoAt(16), model: "gemini-4-neon-xhigh", content: "final" },
    // Unindexed steps (no step_index) must NEVER be collapsed
    { type: "PLANNER_RESPONSE", created_at: isoAt(25), model: "gemini-4-neon-xhigh", input_tokens: 5000, cache_read_tokens: 105000 },
    { type: "PLANNER_RESPONSE", created_at: isoAt(35), model: "gemini-4-neon-xhigh", input_tokens: 5000, cache_read_tokens: 110000 },
    // Sibling TOOL_RESULT steps sharing a step_index with distinct tool_call_id must NOT be collapsed
    { type: "TOOL_RESULT", step_index: 10, tool_call_id: "tc-a", content: "a" },
    { type: "TOOL_RESULT", step_index: 10, tool_call_id: "tc-b", content: "b" }
  ];

  const dedup = deduplicateTranscriptSteps(rawSteps);
  assert.equal(dedup.duplicateStepCount, 3, "Expected 3 duplicates removed (primary s1, sub-alpha s1, primary s3)");
  assert.equal(dedup.steps.length, 8);
  // Primary step 1 stays at index 0 (right before TOOL_RESULT step 2) with finalized cache_read=90000
  assert.equal(dedup.steps[0].step_index, 1);
  assert.equal(dedup.steps[0].cache_read_tokens, 90000);
  assert.equal(dedup.steps[1].type, "TOOL_RESULT");
  // Subagent step 1 preserved with finalized cache_read=18000
  assert.equal(dedup.steps[2].subagent_id, "sub-alpha");
  assert.equal(dedup.steps[2].cache_read_tokens, 18000);
  // Primary step 3 preserved its usage despite empty trailing duplicate
  assert.equal(dedup.steps[3].step_index, 3);
  assert.equal(dedup.steps[3].cache_read_tokens, 100000);
  // Distinct tool_call_id TOOL_RESULTs preserved
  assert.equal(dedup.steps.filter((s) => s.step_index === 10).length, 2);

  // End-to-end analyzeTranscriptCache: draft 0-cache line does not drag down hit rate or break TOOL_RESULT attribution
  const diag = analyzeTranscriptCache(rawSteps, { nowMs: BASE_MS + 40_000 });
  assert.equal(diag.duplicateStepCount, 3);
  assert.equal(diag.turnsWithUsage, 5);
  assert.equal(diag.checkStatus.hasConfirmedResult, true, "In-place dedup preserves adjacent TOOL_RESULT check attribution");
  assert.equal(diag.checkStatus.latestCheck.outcome, "pass");
  const expectedCached = 90000 + 18000 + 100000 + 105000 + 110000;
  const expectedTotal = 100000 + 20000 + 110000 + 110000 + 115000;
  assert.equal(diag.cachedTokensTotal, expectedCached);
  assert.equal(diag.weightedHitRate, Number((expectedCached / expectedTotal).toFixed(4)));
});

test("v1.13.4-2: cacheReadReported === false excluded from hit rate, savings, busts & waste (single, multi-session, ASCII, Markdown)", () => {
  // Mixed session: 2 high-hit reported turns + 1 unreported turn (300k input, no cache_read field)
  // Monotonic context growth (100k -> 300k [unreported] -> 310k [295k cached]) avoids an artificial shrink bust on turn 3.
  const mixedSteps = [
    makeTurn(1, 0, 100000, 90000),
    makeTurn(2, 20, 300000, undefined), // unreported
    makeTurn(3, 40, 310000, 295000)
  ];
  const dMixed = analyzeTranscriptCache(mixedSteps, { nowMs: BASE_MS + 50_000 });
  assert.equal(dMixed.turnsWithUsage, 3);
  assert.equal(dMixed.reportedCacheTurns, 2);
  assert.equal(dMixed.unreportedCacheTurns, 1);
  assert.equal(dMixed.unreportedCacheInputTokensTotal, 300000);
  assert.equal(dMixed.reportedInputTokensTotal, 410000);
  assert.equal(dMixed.bustCount, 0, "Unreported turn must NOT be counted as a cache bust");
  assert.equal(dMixed.wastedTokensTotal, 0, "Unreported turn must NOT inflate wastedTokensTotal");
  // Hit rate computed strictly over the 2 reported turns: (90k + 295k) / (100k + 310k) = 93.90% (NOT 54.23%!)
  assert.equal(dMixed.weightedHitRate, Number(((90000 + 295000) / 410000).toFixed(4)));
  assert.equal(dMixed.avgTurnHitRate, Number((((90000 / 100000) + (295000 / 310000)) / 2).toFixed(4)));
  assert.ok(dMixed.estimatedCostSavingsPct > 80, `Expected savings aligned with reported hit rate, got ${dMixed.estimatedCostSavingsPct}`);
  assert.equal(dMixed.recentTurns[1].cacheReadReported, false);
  assert.equal(dMixed.recentTurns[1].hitRate, null);
  assert.equal(dMixed.recentTurns[1].isBust, false);

  // ASCII trend renders '?' for unreported turn without pulling min down to 0%
  const trendMixed = renderHitRateAsciiTrend(dMixed.recentTurns);
  assert.ok(trendMixed);
  assert.equal(trendMixed.strip, "[#?#]");
  assert.ok(trendMixed.line.includes("min: 90.0%"), `Unexpected ASCII trend line: ${trendMixed.line}`);
  assert.ok(trendMixed.legend.includes("? unreported"));

  // All-unreported session: weightedHitRate=0, savings=0, busts=0, Markdown & ASCII show N/A
  const allUnrepSteps = [
    makeTurn(1, 0, 80000, undefined),
    makeTurn(2, 20, 95000, null)
  ];
  const dAllUnrep = analyzeTranscriptCache(allUnrepSteps, { nowMs: BASE_MS + 30_000 });
  assert.equal(dAllUnrep.turnsWithUsage, 2);
  assert.equal(dAllUnrep.reportedCacheTurns, 0);
  assert.equal(dAllUnrep.unreportedCacheTurns, 2);
  assert.equal(dAllUnrep.unreportedCacheInputTokensTotal, 175000);
  assert.equal(dAllUnrep.reportedInputTokensTotal, 0);
  assert.equal(dAllUnrep.weightedHitRate, 0);
  assert.equal(dAllUnrep.avgTurnHitRate, 0);
  assert.equal(dAllUnrep.estimatedCostSavingsPct, 0);
  assert.equal(dAllUnrep.bustCount, 0);

  const mdAllUnrep = formatCacheDiagMarkdown(dAllUnrep);
  assert.ok(mdAllUnrep.includes("| Weighted Prompt Cache hit rate | N/A (unreported) |"), mdAllUnrep);
  assert.ok(mdAllUnrep.includes("| Average turn hit rate | N/A (unreported) |"), mdAllUnrep);
  assert.ok(mdAllUnrep.includes("| Unreported cache-read turns (excluded from hit rate) | 2 (175,000 tokens) |"), mdAllUnrep);
  const trendAllUnrep = renderHitRateAsciiTrend(dAllUnrep.recentTurns);
  assert.equal(trendAllUnrep.strip, "[??]");
  assert.ok(trendAllUnrep.line.includes("last: N/A, min: N/A"), trendAllUnrep.line);

  // Multi-session aggregation excludes unreported input tokens from denominator
  const agg = analyzeMultipleSessionsCache([mixedSteps, allUnrepSteps], { nowMs: BASE_MS + 50_000 });
  assert.equal(agg.reportedCacheTurns, 2);
  assert.equal(agg.unreportedCacheTurns, 3);
  assert.equal(agg.unreportedCacheInputTokensTotal, 475000);
  assert.equal(agg.reportedInputTokensTotal, 410000);
  assert.equal(agg.weightedHitRate, dMixed.weightedHitRate);
  assert.equal(agg.bustCount, 0);
});

test("v1.13.4-3: readTranscriptFullLight scans >2 MiB multi-byte UTF-8 transcripts with exact tokens & enforces maxFileBytes cap", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1134-stream-"));
  try {
    const bigFile = path.join(tmpDir, "transcript_full.jsonl");
    const lines = [];
    // Build >2.2 MiB file with 20 warm early turns (95% hit) + huge CJK/Emoji GENERIC outputs crossing 64 KiB chunk boundaries + 4 late turns (1 bust)
    let step = 1;
    let sec = 0;
    const cjkPayload = "中文缓存测试🔥🚀".repeat(9000); // ~234 KB UTF-8 per GENERIC line
    for (let i = 0; i < 20; i++) {
      lines.push(JSON.stringify(makeTurn(step++, sec, 100000, i === 0 ? 0 : 95000)));
      sec += 10;
      if (i % 2 === 0) {
        lines.push(JSON.stringify({
          type: "GENERIC",
          step_index: step++,
          created_at: isoAt(sec),
          content: `${cjkPayload}_idx_${i}`
        }));
        sec += 2;
      }
    }
    // Tail turns including a bust
    lines.push(JSON.stringify(makeTurn(step++, sec + 20, 105000, 0)));
    lines.push(JSON.stringify(makeTurn(step++, sec + 40, 108000, 100000)));
    fs.writeFileSync(bigFile, lines.join("\n") + "\n", "utf8");

    const sz = fs.statSync(bigFile).size;
    assert.ok(sz > 2 * 1024 * 1024, `Expected >2 MiB fixture, got ${sz}`);

    const light = readTranscriptFullLight(bigFile);
    assert.equal(light.ok, true);
    assert.equal(light.reason, null);
    assert.ok(light.compactedLines >= 10, `Expected oversized GENERIC lines compacted, got ${light.compactedLines}`);
    assert.equal(light.skippedOversizedLines, 0);

    const fullSteps = fs.readFileSync(bigFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const dFull = analyzeTranscriptCache(fullSteps, { nowMs: BASE_MS + 1000_000 });
    const dLight = analyzeTranscriptCache(light.steps, { nowMs: BASE_MS + 1000_000 });
    assert.equal(dLight.turnsWithUsage, dFull.turnsWithUsage);
    assert.equal(dLight.cachedTokensTotal, dFull.cachedTokensTotal);
    assert.equal(dLight.uncachedInputTokensTotal, dFull.uncachedInputTokensTotal);
    assert.equal(dLight.weightedHitRate, dFull.weightedHitRate);
    assert.equal(dLight.bustCount, dFull.bustCount);

    // Enforces maxFileBytes cap cleanly
    const capped = readTranscriptFullLight(bigFile, { maxFileBytes: 1024 * 1024 });
    assert.equal(capped.ok, false);
    assert.equal(capped.reason, "exceeds_cap");
    assert.equal(capped.steps.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  }
});

test("v1.13.4-4: resolveSiblingCompactTranscript finds same-dir transcript.jsonl and rejects symlinks / non-full filenames", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1134-sib-"));
  try {
    const convDir = path.join(tmpDir, "conv-a");
    const otherDir = path.join(tmpDir, "conv-b");
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(otherDir, { recursive: true });

    const fullPath = path.join(convDir, "transcript_full.jsonl");
    const compactPath = path.join(convDir, "transcript.jsonl");
    fs.writeFileSync(fullPath, "{}\n", "utf8");
    fs.writeFileSync(compactPath, "{}\n", "utf8");

    const found = resolveSiblingCompactTranscript(fullPath);
    assert.ok(found && path.basename(found.path) === "transcript.jsonl");
    assert.equal(resolveSiblingCompactTranscript(compactPath), null, "Must only resolve siblings of transcript_full.jsonl");

    // Symlink escape rejection (skip if OS lacks symlink privilege)
    const symConvDir = path.join(tmpDir, "conv-sym");
    fs.mkdirSync(symConvDir, { recursive: true });
    const symFull = path.join(symConvDir, "transcript_full.jsonl");
    const outsideTarget = path.join(otherDir, "secret.jsonl");
    fs.writeFileSync(symFull, "{}\n", "utf8");
    fs.writeFileSync(outsideTarget, "{}\n", "utf8");
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideTarget, path.join(symConvDir, "transcript.jsonl"));
      symlinkCreated = true;
    } catch {
      // Windows without Developer Mode / elevation may disallow file symlinks
    }
    if (symlinkCreated) {
      assert.equal(resolveSiblingCompactTranscript(symFull), null, "Symlink transcript.jsonl must be rejected");
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  }
});

test("v1.13.4-5: Sidecar /api/cache-diag eliminates >2 MiB tail distortion via compact_full & stream_full, preserves checkStatus, and renders tooltips in EN/ZH", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1134-sidecar-"));
  const fakeHome = path.join(tmpDir, "fake-home");
  const tmpDb = path.join(tmpDir, "context.db");

  const makeConvDir = (cid) => {
    const dir = path.join(fakeHome, ".gemini", "antigravity", "brain", cid, ".system_generated", "logs");
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };

  const now = Date.now();
  const relIso = (offsetSec) => new Date(now + offsetSec * 1000).toISOString();

  // Build a >2.2 MiB session where early 24 turns have 96% hit rate (~2.4M tokens)
  // and the final 2 turns have a bust + a passing npm test check result.
  // Tail-only 512 KiB would see only the trailing bust turns (~50% hit), while full session is >90%!
  const buildBigSessionLines = () => {
    const fullLines = [];
    const compactLines = [];
    let idx = 1;
    let t = -400;
    const bigPad = "X".repeat(120_000);
    for (let i = 0; i < 24; i++) {
      const turn = {
        type: "PLANNER_RESPONSE",
        step_index: idx++,
        created_at: relIso(t),
        model: "gemini-4-neon-xhigh",
        input_tokens: i === 0 ? 100000 : 4000,
        cache_read_tokens: i === 0 ? 0 : 96000,
        output_tokens: 150
      };
      fullLines.push(JSON.stringify(turn));
      compactLines.push(JSON.stringify(turn));
      t += 10;
      const genStepIdx = idx++;
      const genFull = {
        type: "GENERIC",
        step_index: genStepIdx,
        created_at: relIso(t),
        content: bigPad
      };
      const genCompact = {
        type: "GENERIC",
        step_index: genStepIdx,
        created_at: relIso(t),
        content: "truncated..."
      };
      fullLines.push(JSON.stringify(genFull));
      compactLines.push(JSON.stringify(genCompact));
      t += 2;
    }
    // Trailing bust turn (present in BOTH full and compact)
    const bustTurn = {
      type: "PLANNER_RESPONSE",
      step_index: idx++,
      created_at: relIso(-30),
      model: "gemini-4-neon-xhigh",
      input_tokens: 105000,
      cache_read_tokens: 0,
      output_tokens: 100,
      tool_calls: [{ id: "chk-1", name: "run_command", args: { CommandLine: "npm test" } }]
    };
    const chkFull = {
      type: "TOOL_RESULT",
      step_index: idx++,
      tool_call_id: "chk-1",
      exit_code: 0,
      content: "Command exited with code 0.\nAll tests passed."
    };
    // Simulate compact lagging by omitting the very last warm recovery turn & truncating chk content
    const recoveryTurn = {
      type: "PLANNER_RESPONSE",
      step_index: idx++,
      created_at: relIso(-10),
      model: "gemini-4-neon-xhigh",
      input_tokens: 5000,
      cache_read_tokens: 100000,
      output_tokens: 80
    };
    fullLines.push(JSON.stringify(bustTurn), JSON.stringify(chkFull), JSON.stringify(recoveryTurn));
    compactLines.push(JSON.stringify(bustTurn), JSON.stringify({ ...chkFull, content: "truncated" }));
    return { fullLines, compactLines };
  };

  // Conv 1: >2 MiB transcript_full.jsonl + sibling compact transcript.jsonl (lagging by 1 turn) -> compact_full
  const convCompact = "v1134-compact-full-conv";
  const dirCompact = makeConvDir(convCompact);
  const { fullLines, compactLines } = buildBigSessionLines();
  fs.writeFileSync(path.join(dirCompact, "transcript_full.jsonl"), fullLines.join("\n") + "\n", "utf8");
  fs.writeFileSync(path.join(dirCompact, "transcript.jsonl"), compactLines.join("\n") + "\n", "utf8");
  assert.ok(fs.statSync(path.join(dirCompact, "transcript_full.jsonl")).size > 2 * 1024 * 1024);

  // Conv 2: >2 MiB transcript_full.jsonl ONLY (no sibling transcript.jsonl) -> stream_full
  const convStream = "v1134-stream-full-conv";
  const dirStream = makeConvDir(convStream);
  fs.writeFileSync(path.join(dirStream, "transcript_full.jsonl"), fullLines.join("\n") + "\n", "utf8");

  // Conv 3: All-unreported session -> UI shows '--%' + EN/ZH tooltips
  const convUnrep = "v1134-all-unrep-conv";
  const dirUnrep = makeConvDir(convUnrep);
  fs.writeFileSync(
    path.join(dirUnrep, "transcript_full.jsonl"),
    [
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, created_at: relIso(-40), model: "gemini-4-neon-xhigh", input_tokens: 60000 }),
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 2, created_at: relIso(-20), model: "gemini-4-neon-xhigh", input_tokens: 72000 })
    ].join("\n") + "\n",
    "utf8"
  );

  // Reference exact full-session analysis
  const expectedFullDiag = analyzeTranscriptCache(
    fullLines.map((l) => JSON.parse(l)),
    { nowMs: now }
  );
  assert.ok(expectedFullDiag.weightedHitRate > 0.85, `Expected high full-session hit rate, got ${expectedFullDiag.weightedHitRate}`);

  const port = 41100 + Math.floor(Math.random() * 400);
  const serverProc = spawn(process.execPath, [path.join(ROOT, "sidecars", "dashboard", "server.mjs")], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: {
      ...process.env,
      USERPROFILE: fakeHome,
      HOME: fakeHome,
      AGY_DART_DB_PATH: tmpDb,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      SIDECAR_FORCE_HTTP: "1",
      PORT: String(port)
    }
  });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Sidecar startup timed out")), 5000);
      serverProc.stdout.on("data", (d) => {
        if (d.toString("utf8").includes("listening")) {
          clearTimeout(timer);
          resolve();
        }
      });
      serverProc.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Sidecar exited prematurely: ${code}`));
      });
    });

    const html = await fetchDashboardHtml(`http://127.0.0.1:${port}`);
    const token = html.match(/<meta name="agy-dart-token" content="([a-f0-9]+)">/i)?.[1];
    assert.ok(token);
    const postJson = async (body) =>
      (
        await fetch(`http://127.0.0.1:${port}/api/cache-diag`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Agy-Dart-Token": token },
          body: JSON.stringify(body)
        })
      ).json();

    // 1. compact_full matches exact full-session hit rate (including stitched trailing recovery turn) & preserves full checkStatus
    const kvCompact = await postJson({ scope: "conversation", conversationId: convCompact });
    assert.equal(kvCompact.ok, true);
    assert.equal(kvCompact.transcriptSampling?.mode, "compact_full");
    assert.equal(kvCompact.transcriptSampling?.isTailSampled, false);
    assert.equal(kvCompact.turnsWithUsage, expectedFullDiag.turnsWithUsage);
    assert.equal(kvCompact.weightedHitRate, expectedFullDiag.weightedHitRate);
    assert.equal(kvCompact.checkStatus?.hasConfirmedResult, true);
    assert.equal(kvCompact.checkStatus?.latestCheck?.outcome, "pass");

    // 2. stream_full (no sibling transcript.jsonl) also matches exact full-session hit rate
    const kvStream = await postJson({ scope: "conversation", conversationId: convStream });
    assert.equal(kvStream.ok, true);
    assert.equal(kvStream.transcriptSampling?.mode, "stream_full");
    assert.equal(kvStream.transcriptSampling?.isTailSampled, false);
    assert.equal(kvStream.turnsWithUsage, expectedFullDiag.turnsWithUsage);
    assert.equal(kvStream.weightedHitRate, expectedFullDiag.weightedHitRate);

    // 3. All-unreported conversation renders '--%' & clean EN/ZH tooltips in VM DOM
    const kvUnrep = await postJson({ scope: "conversation", conversationId: convUnrep });
    assert.equal(kvUnrep.unreportedCacheTurns, 2);
    assert.equal(kvUnrep.reportedCacheTurns, 0);
    assert.equal(kvUnrep.bustCount, 0);

    const { sandbox, mockElements } = makeDashboardVm(html);
    sandbox.setLanguage("en");
    sandbox.renderKvCacheCard(kvCompact);
    assert.ok(
      mockElements.get("kv-hit-rate").title.includes("full via compact transcript"),
      `EN compact_full tooltip: ${mockElements.get("kv-hit-rate").title}`
    );

    sandbox.renderKvCacheCard(kvUnrep);
    assert.equal(mockElements.get("kv-hit-rate").innerText, "--%");
    assert.ok(
      mockElements.get("kv-hit-rate").title.includes("all 2 usage turn(s) omitted cache-read telemetry"),
      `EN all-unreported hit-rate tooltip: ${mockElements.get("kv-hit-rate").title}`
    );
    assert.ok(mockElements.get("kv-turns-bars").innerHTML.includes("is-unreported"));

    sandbox.setLanguage("zh");
    assert.equal(mockElements.get("kv-hit-rate").innerText, "--%");
    assert.ok(
      mockElements.get("kv-hit-rate").title.includes("全部 2 轮均未上报缓存读数字段"),
      `ZH all-unreported hit-rate tooltip: ${mockElements.get("kv-hit-rate").title}`
    );
    assert.ok(mockElements.get("kv-bust-causes").innerHTML.includes("未上报 <strong>2</strong>"));
  } finally {
    try { serverProc.kill(); } catch {}
    await new Promise((resolve) => serverProc.once("close", resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 });
  }
});

test("v1.13.4-6: Hardening regressions (zeroed-usage dedup, falsy metadata, compaction parity, multi-session unreported weighting, stale compact + subagent gap, pre-tail checkStatus)", async () => {
  // 1. Zeroed trailing usage must NOT overwrite prior positive input_tokens; falsy created_at/model & omitted tool_calls preserve prior metadata
  const zeroedSteps = [
    makeTurn(1, 0, 100000, 90000, {
      model: "claude-sonnet-4-6",
      tool_calls: [{ id: "t1", name: "read_file", args: { Path: "a.js" } }]
    }),
    { type: "PLANNER_RESPONSE", step_index: 1, input_tokens: 0, output_tokens: 0, created_at: "", model: null }
  ];
  const dZeroed = analyzeTranscriptCache(zeroedSteps, { nowMs: BASE_MS + 10_000 });
  assert.equal(dZeroed.currentContextTokens, 100000, "Zeroed duplicate must preserve prior 10k input + 90k cache_read");
  assert.equal(dZeroed.weightedHitRate, 0.9, "Hit rate must stay 90%, not inflate to 100%");
  assert.equal(dZeroed.currentModel, "claude-sonnet-4-6", "Null model on duplicate must preserve prior model");

  const falsyMetaSteps = [
    makeTurn(1, 0, 100000, 0, {
      model: "claude-sonnet-4-6",
      tool_calls: [{ id: "t1", name: "run_command", args: { CommandLine: "npm test" } }]
    }),
    { type: "TOOL_RESULT", step_index: 2, tool_call_id: "t1", exit_code: 0, content: "Command exited with code 0.\nok" },
    { type: "PLANNER_RESPONSE", step_index: 1, input_tokens: 10000, cache_read_tokens: 90000, output_tokens: 100, created_at: "", model: null }
  ];
  const dFalsyMeta = analyzeTranscriptCache(falsyMetaSteps, { nowMs: BASE_MS + 10_000 });
  assert.equal(dFalsyMeta.currentModel, "claude-sonnet-4-6");
  assert.equal(dFalsyMeta.lastPlannerAt, isoAt(0));
  assert.equal(dFalsyMeta.checkStatus.hasConfirmedResult, true, "Finalized usage-only duplicate must preserve tool_calls for TOOL_RESULT matching");

  // 2. extractLatestCompactionEvent parity with analyzeTranscriptCache on unreported shrink & streaming draft dedup
  const unrepShrinkSteps = [
    makeTurn(1, 0, 200000, 180000),
    makeTurn(2, 20, 50000, undefined)
  ];
  assert.equal(analyzeTranscriptCache(unrepShrinkSteps).latestCompactionEvent?.kind, "context_shrink");
  assert.equal(extractLatestCompactionEvent(unrepShrinkSteps)?.kind, "context_shrink");

  const draftNoCompactSteps = [
    makeTurn(1, 0, 100000, 90000),
    makeTurn(2, 20, 5000, 0),
    makeTurn(2, 21, 105000, 100000)
  ];
  assert.equal(analyzeTranscriptCache(draftNoCompactSteps).latestCompactionEvent, null);
  assert.equal(extractLatestCompactionEvent(draftNoCompactSteps), null);

  // 3. Multi-session unreported turns (with cache_creation or different model discount) must NOT skew effectiveDiscountRate or estimatedCostSavingsPct
  const claudeGood = [
    { type: "PLANNER_RESPONSE", step_index: 1, created_at: isoAt(0), model: "claude-sonnet-4-6", usage: { input_tokens: 10000, cache_read_input_tokens: 90000 } },
    { type: "PLANNER_RESPONSE", step_index: 2, created_at: isoAt(20), model: "claude-sonnet-4-6", usage: { input_tokens: 10000, cache_read_input_tokens: 90000 } }
  ];
  const unrepWithWrite = [
    { type: "PLANNER_RESPONSE", step_index: 1, created_at: isoAt(40), model: "claude-sonnet-4-6", usage: { input_tokens: 1000, cache_creation_input_tokens: 50000 } }
  ];
  const unrepGem25 = [
    { type: "PLANNER_RESPONSE", step_index: 1, created_at: isoAt(60), model: "gemini-2.5-pro", input_tokens: 500000 }
  ];
  const dBase = analyzeMultipleSessionsCache([claudeGood], { nowMs: BASE_MS + 100_000 });
  const dWithUnrep = analyzeMultipleSessionsCache([claudeGood, unrepWithWrite, unrepGem25], { nowMs: BASE_MS + 100_000 });
  assert.equal(dWithUnrep.cacheDiscountRate, dBase.cacheDiscountRate, "Unreported gemini-2.5-pro session must not drag down cacheDiscountRate");
  assert.equal(dWithUnrep.estimatedCostSavingsPct, dBase.estimatedCostSavingsPct, "Unreported cache_creation/gemini sessions must not skew estimatedCostSavingsPct");
  assert.equal(dWithUnrep.weightedHitRate, dBase.weightedHitRate);

  // 4. Live Sidecar checks: (a) stale compact + trailing subagent step_index=1 falls back to stream_full;
  //    (b) stream_full preserves pre-tail unresolved test failure when tail only has a passing lint check
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1134-hard-"));
  const fakeHome = path.join(tmpDir, "fake-home");
  const tmpDb = path.join(tmpDir, "context.db");
  const now = Date.now();
  const relIso = (offsetSec) => new Date(now + offsetSec * 1000).toISOString();

  const convGap = "v1134-stale-sub-conv";
  const dirGap = path.join(fakeHome, ".gemini", "antigravity", "brain", convGap, ".system_generated", "logs");
  fs.mkdirSync(dirGap, { recursive: true });
  const bigPad = "P".repeat(130_000);
  const gapFullLines = [];
  let gIdx = 1;
  let gT = -500;
  for (let i = 0; i < 20; i++) {
    gapFullLines.push(JSON.stringify({
      type: "PLANNER_RESPONSE",
      step_index: gIdx++,
      created_at: relIso(gT),
      model: "gemini-4-neon-xhigh",
      input_tokens: i === 0 ? 100000 : 4000,
      cache_read_tokens: i === 0 ? 0 : 96000,
      output_tokens: 100
    }));
    gT += 10;
    gapFullLines.push(JSON.stringify({ type: "GENERIC", step_index: gIdx++, created_at: relIso(gT), content: bigPad }));
    gT += 2;
  }
  // Subagent step with step_index=1 at the very end of transcript_full.jsonl
  gapFullLines.push(JSON.stringify({
    type: "PLANNER_RESPONSE",
    step_index: 1,
    subagent: true,
    subagent_id: "sub-tail",
    created_at: relIso(-5),
    model: "gemini-4-neon-xhigh",
    input_tokens: 2000,
    cache_read_tokens: 18000,
    output_tokens: 50
  }));
  fs.writeFileSync(path.join(dirGap, "transcript_full.jsonl"), gapFullLines.join("\n") + "\n", "utf8");
  // Stale sibling compact stopped at step 2 (long before tail window!)
  fs.writeFileSync(path.join(dirGap, "transcript.jsonl"), gapFullLines.slice(0, 2).join("\n") + "\n", "utf8");

  const convCheck = "v1134-pretail-check-conv";
  const dirCheck = path.join(fakeHome, ".gemini", "antigravity", "brain", convCheck, ".system_generated", "logs");
  fs.mkdirSync(dirCheck, { recursive: true });
  const chkLines = [
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: relIso(-500),
      model: "gemini-4-neon-xhigh",
      input_tokens: 100000,
      cache_read_tokens: 0,
      output_tokens: 100,
      tool_calls: [{ id: "fail-test", name: "run_command", args: { CommandLine: "npm test" } }]
    }),
    JSON.stringify({
      type: "TOOL_RESULT",
      step_index: 2,
      tool_call_id: "fail-test",
      exit_code: 1,
      status: "ERROR",
      content: "Command exited with code 1.\nAssertionError: broken test"
    })
  ];
  let cIdx = 3;
  let cT = -480;
  for (let i = 0; i < 20; i++) {
    chkLines.push(JSON.stringify({
      type: "PLANNER_RESPONSE",
      step_index: cIdx++,
      created_at: relIso(cT),
      model: "gemini-4-neon-xhigh",
      input_tokens: 4000,
      cache_read_tokens: 96000,
      output_tokens: 80
    }));
    cT += 10;
    chkLines.push(JSON.stringify({ type: "GENERIC", step_index: cIdx++, created_at: relIso(cT), content: bigPad }));
    cT += 2;
  }
  // Trailing lint pass (different check kind than earlier failing npm test)
  chkLines.push(
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      step_index: cIdx++,
      created_at: relIso(-10),
      model: "gemini-4-neon-xhigh",
      input_tokens: 4000,
      cache_read_tokens: 96000,
      output_tokens: 80,
      tool_calls: [{ id: "pass-lint", name: "run_command", args: { CommandLine: "npm run lint" } }]
    }),
    JSON.stringify({
      type: "TOOL_RESULT",
      step_index: cIdx++,
      tool_call_id: "pass-lint",
      exit_code: 0,
      content: "Command exited with code 0.\nLint clean"
    })
  );
  fs.writeFileSync(path.join(dirCheck, "transcript_full.jsonl"), chkLines.join("\n") + "\n", "utf8");

  const port = 41500 + Math.floor(Math.random() * 400);
  const serverProc = spawn(process.execPath, [path.join(ROOT, "sidecars", "dashboard", "server.mjs")], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: {
      ...process.env,
      USERPROFILE: fakeHome,
      HOME: fakeHome,
      AGY_DART_DB_PATH: tmpDb,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      SIDECAR_FORCE_HTTP: "1",
      PORT: String(port)
    }
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Sidecar startup timed out")), 5000);
      serverProc.stdout.on("data", (d) => {
        if (d.toString("utf8").includes("listening")) {
          clearTimeout(timer);
          resolve();
        }
      });
      serverProc.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Sidecar exited prematurely: ${code}`));
      });
    });
    const html = await fetchDashboardHtml(`http://127.0.0.1:${port}`);
    const token = html.match(/<meta name="agy-dart-token" content="([a-f0-9]+)">/i)?.[1];
    assert.ok(token);
    const postJson = async (body) =>
      (
        await fetch(`http://127.0.0.1:${port}/api/cache-diag`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Agy-Dart-Token": token },
          body: JSON.stringify(body)
        })
      ).json();

    const kvGap = await postJson({ scope: "conversation", conversationId: convGap });
    assert.equal(kvGap.transcriptSampling?.mode, "stream_full", "Stale compact must fall back to stream_full despite trailing subagent step_index=1");
    assert.equal(kvGap.turnsWithUsage, 21, "All 20 primary turns + 1 subagent turn must be counted");

    const kvChk = await postJson({ scope: "conversation", conversationId: convCheck });
    assert.equal(kvChk.transcriptSampling?.mode, "stream_full");
    assert.equal(kvChk.checkStatus?.unresolvedFailures?.length, 1, "Pre-tail unresolved npm test failure must survive tail lint pass overlay");
    assert.equal(kvChk.checkStatus?.checksByKind?.test?.outcome, "fail");
    assert.equal(kvChk.checkStatus?.checksByKind?.build?.outcome, "pass");
    assert.equal(kvChk.checkStatus?.latestCheck?.outcome, "pass");
  } finally {
    try { serverProc.kill(); } catch {}
    await new Promise((resolve) => serverProc.once("close", resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 });
  }
});

test("v1.13.4-7: review regressions (compacted byte attribution, boundary stitch dedup, output-only & zeroed unreported dedup, strict step_index, checkStatus fail-precedence)", async () => {
  // 1. parseExplicitStepIndex strict integer validation
  assert.equal(parseExplicitStepIndex({ step_index: 0 }), 0);
  assert.equal(parseExplicitStepIndex({ step_index: " 42 " }), 42);
  assert.equal(parseExplicitStepIndex({ step_index: "   " }), null);
  assert.equal(parseExplicitStepIndex({ step_index: [] }), null);
  assert.equal(parseExplicitStepIndex({ step_index: 1.5 }), null);
  assert.equal(parseExplicitStepIndex({ step_index: -3 }), null);
  assert.equal(parseExplicitStepIndex({ step_index: true }), null);

  // 2. Output-only trailing finalizer chunk must preserve prompt/cache usage and keep output_tokens
  const outOnlyRes = deduplicateTranscriptSteps([
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: isoAt(0),
      model: "claude-sonnet-4-6",
      input_tokens: 10000,
      cache_read_tokens: 90000,
      output_tokens: 0
    },
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      output_tokens: 120,
      content: "final answer"
    }
  ]);
  assert.equal(outOnlyRes.steps.length, 1);
  assert.equal(outOnlyRes.duplicateStepCount, 1);
  assert.equal(outOnlyRes.steps[0].content, "final answer");
  assert.equal(outOnlyRes.steps[0].output_tokens, 120);
  const outOnlyDiag = analyzeTranscriptCache(outOnlyRes.steps);
  assert.equal(outOnlyDiag.turnsWithUsage, 1);
  assert.equal(outOnlyDiag.cachedTokensTotal, 90000);
  assert.equal(outOnlyDiag.weightedHitRate, 0.9);

  // 3. Zeroed trailing duplicate after an unreported turn must NOT inject cache_read_tokens: 0
  const zeroUnrepDiag = analyzeTranscriptCache([
    makeTurn(1, 0, 100000, 90000),
    {
      type: "PLANNER_RESPONSE",
      step_index: 2,
      created_at: isoAt(20),
      model: "gemini-4-neon-xhigh",
      input_tokens: 110000,
      output_tokens: 200
    },
    {
      type: "PLANNER_RESPONSE",
      step_index: 2,
      input_tokens: 0,
      cache_read_tokens: 0,
      output_tokens: 0,
      content: "trailing metadata"
    }
  ]);
  assert.equal(zeroUnrepDiag.turnsWithUsage, 2);
  assert.equal(zeroUnrepDiag.reportedCacheTurns, 1);
  assert.equal(zeroUnrepDiag.unreportedCacheTurns, 1);
  assert.equal(zeroUnrepDiag.bustCount, 0);
  assert.equal(zeroUnrepDiag.weightedHitRate, 0.9);

  // 4. Anonymous subagent steps must not collide across runs; agent_name="main" + agent="worker" stays isolated
  const subIsoRes = deduplicateTranscriptSteps([
    { type: "PLANNER_RESPONSE", step_index: 1, subagent: true, input_tokens: 5000, cache_read_tokens: 0 },
    { type: "PLANNER_RESPONSE", step_index: 1, subagent: true, input_tokens: 6000, cache_read_tokens: 0 },
    { type: "PLANNER_RESPONSE", step_index: 1, input_tokens: 10000, cache_read_tokens: 90000 },
    { type: "PLANNER_RESPONSE", step_index: 1, agent_name: "main", agent: "worker", input_tokens: 4000, cache_read_tokens: 0 }
  ]);
  assert.equal(subIsoRes.steps.length, 4, "Anonymous subagents and agent='worker' must never overwrite each other or primary");
  assert.equal(subIsoRes.duplicateStepCount, 0);

  // 5. readTranscriptFullLight preserves original byte/token size for compacted GENERIC/TOOL_RESULT
  //    so contextComposition and parallelTools attribution match full parse.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1134-rev-"));
  const fakeHome = path.join(tmpDir, "home");
  const tmpDb = path.join(tmpDir, "ctx.db");
  const logsRoot = path.join(fakeHome, ".gemini", "antigravity", "brain");
  const nowMs = Date.now();
  const relIso = (deltaSec) => new Date(nowMs + deltaSec * 1000).toISOString();

  const streamFile = path.join(tmpDir, "stream_attr.jsonl");
  const smallPayload = "s".repeat(10 * 1024);
  const largePayload = "L".repeat(200 * 1024);
  const streamLines = [
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: relIso(-120),
      model: "gemini-4-neon-xhigh",
      input_tokens: 20000,
      cache_read_tokens: 80000,
      output_tokens: 100,
      tool_calls: [
        { id: "c-small", name: "read_file", args: { Path: "small.txt" } },
        { id: "c-large", name: "run_command", args: { CommandLine: "cat huge.log" } }
      ]
    }),
    JSON.stringify({ type: "TOOL_RESULT", step_index: 2, tool_call_id: "c-small", tool_name: "read_file", content: smallPayload }),
    JSON.stringify({ type: "TOOL_RESULT", step_index: 3, tool_call_id: "c-large", tool_name: "run_command", content: largePayload }),
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      step_index: 4,
      created_at: relIso(-100),
      model: "gemini-4-neon-xhigh",
      input_tokens: 60000,
      cache_read_tokens: 100000,
      output_tokens: 100
    })
  ];
  fs.writeFileSync(streamFile, streamLines.join("\n") + "\n", "utf8");
  const fullSteps = parseTranscriptLines(fs.readFileSync(streamFile, "utf8"));
  const fullAttrDiag = analyzeTranscriptCache(fullSteps);
  const lightRes = readTranscriptFullLight(streamFile, { maxToolResultLineBytes: 32768 });
  assert.equal(lightRes.ok, true);
  assert.equal(lightRes.compactedLines, 1);
  const lightAttrDiag = analyzeTranscriptCache(lightRes.steps);
  assert.equal(lightAttrDiag.contextComposition.toolResults.bytes, fullAttrDiag.contextComposition.toolResults.bytes);
  assert.equal(lightAttrDiag.contextComposition.toolResults.estTokens, fullAttrDiag.contextComposition.toolResults.estTokens);
  assert.equal(lightAttrDiag.topContextDeltas[0]?.tool, "run_command", "200 KB compacted tool must remain dominantTrigger over 10 KB tool");
  assert.equal(lightAttrDiag.topContextDeltas[0]?.parallelTools?.[0]?.tool, "run_command");
  assert.ok(lightAttrDiag.topContextDeltas[0]?.parallelTools?.[0]?.sharePct >= 90);

  // Oversized single GENERIC line (> maxSingleLineBytes) emits a metadata/size stub instead of vanishing
  const oversizedFile = path.join(tmpDir, "oversized_single.jsonl");
  fs.writeFileSync(
    oversizedFile,
    [
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, created_at: relIso(-60), input_tokens: 10000, cache_read_tokens: 90000, output_tokens: 50 }),
      JSON.stringify({ type: "GENERIC", step_index: 2, tool_call_id: "ov-1", content: "X".repeat(20000) })
    ].join("\n") + "\n",
    "utf8"
  );
  const ovRes = readTranscriptFullLight(oversizedFile, { maxSingleLineBytes: 8192 });
  assert.equal(ovRes.ok, true);
  assert.equal(ovRes.skippedOversizedLines, 1);
  assert.equal(ovRes.steps.length, 2, "Oversized GENERIC line should emit a lightweight stub preserving step order");
  assert.equal(ovRes.steps[1]._oversizedStub, true);
  assert.equal(ovRes.steps[1].tool_call_id, "ov-1");
  assert.ok(ovRes.steps[1]._origPayloadBytes >= 20000);

  // 6. Sidecar stitching & checkStatus regressions:
  //    (a) Unindexed (timestamps-only) transcript ending at same maxTsMs must NOT double-count final turn
  //    (b) Indexed transcript ending on un-ID'd GENERIC must NOT duplicate boundary step or inflate duplicateStepCount
  //    (c) Indexless & timestampless stale compact must fall back to stream_full
  //    (d) Pre-tail specific test failure + narrower tail test pass must preserve checksByKind.test="fail";
  //        broad tail `npm test` pass must clear pre-tail specific test failure.
  const bigPad = "P".repeat(120 * 1024);

  // (a) Unindexed timestamps-only
  const convUnindexed = "rev-unindexed-ts";
  const dirUnindexed = path.join(logsRoot, convUnindexed, ".system_generated", "logs");
  fs.mkdirSync(dirUnindexed, { recursive: true });
  const unidxFull = [];
  const unidxCompact = [];
  let tSec = -600;
  for (let i = 0; i < 20; i++) {
    const p = JSON.stringify({
      type: "PLANNER_RESPONSE",
      created_at: relIso(tSec),
      model: "gemini-4-neon-xhigh",
      input_tokens: 10000,
      cache_read_tokens: 90000,
      output_tokens: 80
    });
    unidxFull.push(p);
    unidxCompact.push(p);
    tSec += 10;
    if (i < 19) {
      unidxFull.push(JSON.stringify({ type: "GENERIC", created_at: relIso(tSec), content: bigPad }));
      unidxCompact.push(JSON.stringify({ type: "GENERIC", created_at: relIso(tSec), content: "short" }));
      tSec += 2;
    }
  }
  fs.writeFileSync(path.join(dirUnindexed, "transcript_full.jsonl"), unidxFull.join("\n") + "\n", "utf8");
  fs.writeFileSync(path.join(dirUnindexed, "transcript.jsonl"), unidxCompact.join("\n") + "\n", "utf8");

  // (b) Indexed ending on GENERIC without tool_call_id
  const convEndGen = "rev-end-generic";
  const dirEndGen = path.join(logsRoot, convEndGen, ".system_generated", "logs");
  fs.mkdirSync(dirEndGen, { recursive: true });
  const endGenFull = [];
  const endGenCompact = [];
  let gIdx = 1;
  tSec = -600;
  for (let i = 0; i < 20; i++) {
    const p = JSON.stringify({
      type: "PLANNER_RESPONSE",
      step_index: gIdx++,
      created_at: relIso(tSec),
      model: "gemini-4-neon-xhigh",
      input_tokens: 10000,
      cache_read_tokens: 90000,
      output_tokens: 80
    });
    endGenFull.push(p);
    endGenCompact.push(p);
    tSec += 10;
    const gFull = JSON.stringify({ type: "GENERIC", step_index: gIdx, created_at: relIso(tSec), content: bigPad });
    const gCompact = JSON.stringify({ type: "GENERIC", step_index: gIdx, created_at: relIso(tSec), content: "short" });
    gIdx += 1;
    endGenFull.push(gFull);
    endGenCompact.push(gCompact);
    tSec += 2;
  }
  fs.writeFileSync(path.join(dirEndGen, "transcript_full.jsonl"), endGenFull.join("\n") + "\n", "utf8");
  fs.writeFileSync(path.join(dirEndGen, "transcript.jsonl"), endGenCompact.join("\n") + "\n", "utf8");

  // (c) Indexless & timestampless stale compact
  const convNoAnchor = "rev-no-anchor";
  const dirNoAnchor = path.join(logsRoot, convNoAnchor, ".system_generated", "logs");
  fs.mkdirSync(dirNoAnchor, { recursive: true });
  fs.writeFileSync(path.join(dirNoAnchor, "transcript_full.jsonl"), endGenFull.join("\n") + "\n", "utf8");
  fs.writeFileSync(
    path.join(dirNoAnchor, "transcript.jsonl"),
    JSON.stringify({ type: "PLANNER_RESPONSE", input_tokens: 10000, cache_read_tokens: 0, output_tokens: 50 }) + "\n",
    "utf8"
  );

  // (d1) Narrower tail test pass must NOT overwrite checksByKind.test="fail" when pre-tail test failure persists
  const convFailPrec = "rev-fail-prec";
  const dirFailPrec = path.join(logsRoot, convFailPrec, ".system_generated", "logs");
  fs.mkdirSync(dirFailPrec, { recursive: true });
  const fpLines = [
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: relIso(-700),
      model: "gemini-4-neon-xhigh",
      input_tokens: 10000,
      cache_read_tokens: 0,
      output_tokens: 80,
      tool_calls: [{ id: "f-foo", name: "run_command", args: { CommandLine: "node --test tests/foo.test.mjs" } }]
    }),
    JSON.stringify({
      type: "TOOL_RESULT",
      step_index: 2,
      tool_call_id: "f-foo",
      exit_code: 1,
      status: "ERROR",
      content: "Command exited with code 1.\nAssertionError: foo failed"
    })
  ];
  let fpIdx = 3;
  let fpT = -650;
  for (let i = 0; i < 20; i++) {
    fpLines.push(JSON.stringify({ type: "PLANNER_RESPONSE", step_index: fpIdx++, created_at: relIso(fpT), model: "gemini-4-neon-xhigh", input_tokens: 5000, cache_read_tokens: 95000, output_tokens: 80 }));
    fpT += 10;
    fpLines.push(JSON.stringify({ type: "GENERIC", step_index: fpIdx++, created_at: relIso(fpT), content: bigPad }));
    fpT += 2;
  }
  const fpNarrowTail = [
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      step_index: fpIdx++,
      created_at: relIso(-20),
      model: "gemini-4-neon-xhigh",
      input_tokens: 5000,
      cache_read_tokens: 95000,
      output_tokens: 80,
      tool_calls: [{ id: "p-bar", name: "run_command", args: { CommandLine: "node --test tests/bar.test.mjs" } }]
    }),
    JSON.stringify({
      type: "TOOL_RESULT",
      step_index: fpIdx++,
      tool_call_id: "p-bar",
      exit_code: 0,
      content: "Command exited with code 0.\nbar ok"
    })
  ];
  fs.writeFileSync(path.join(dirFailPrec, "transcript_full.jsonl"), [...fpLines, ...fpNarrowTail].join("\n") + "\n", "utf8");

  const port = 41900 + Math.floor(Math.random() * 400);
  const serverProc = spawn(process.execPath, [path.join(ROOT, "sidecars", "dashboard", "server.mjs")], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: {
      ...process.env,
      USERPROFILE: fakeHome,
      HOME: fakeHome,
      AGY_DART_DB_PATH: tmpDb,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      SIDECAR_FORCE_HTTP: "1",
      PORT: String(port)
    }
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Sidecar startup timed out")), 5000);
      serverProc.stdout.on("data", (d) => {
        if (d.toString("utf8").includes("listening")) {
          clearTimeout(timer);
          resolve();
        }
      });
      serverProc.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Sidecar exited prematurely: ${code}`));
      });
    });
    const html = await fetchDashboardHtml(`http://127.0.0.1:${port}`);
    const token = html.match(/<meta name="agy-dart-token" content="([a-f0-9]+)">/i)?.[1];
    assert.ok(token);
    const postJson = async (body) =>
      (
        await fetch(`http://127.0.0.1:${port}/api/cache-diag`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Agy-Dart-Token": token },
          body: JSON.stringify(body)
        })
      ).json();

    const kvUnidx = await postJson({ scope: "conversation", conversationId: convUnindexed });
    assert.equal(kvUnidx.transcriptSampling?.mode, "compact_full");
    assert.equal(kvUnidx.turnsWithUsage, 20, "Unindexed transcript ending at maxTsMs must not double-count final turn");

    const kvEndGen = await postJson({ scope: "conversation", conversationId: convEndGen });
    assert.equal(kvEndGen.transcriptSampling?.mode, "compact_full");
    assert.equal(kvEndGen.turnsWithUsage, 20);
    assert.equal(kvEndGen.duplicateStepCount, 0, "Clean transcript must not have synthetic duplicateStepCount from boundary stitching");

    const kvNoAnchor = await postJson({ scope: "conversation", conversationId: convNoAnchor });
    assert.equal(kvNoAnchor.transcriptSampling?.mode, "stream_full", "Unverifiable indexless/timestampless compact sibling must fall back to stream_full");
    assert.equal(kvNoAnchor.turnsWithUsage, 20);

    const kvFp = await postJson({ scope: "conversation", conversationId: convFailPrec });
    assert.equal(kvFp.transcriptSampling?.mode, "stream_full");
    assert.equal(kvFp.checkStatus?.unresolvedFailures?.length, 1);
    assert.equal(kvFp.checkStatus?.checksByKind?.test?.outcome, "fail", "Narrower tail pass must not mask unresolved pre-tail test failure in checksByKind");
  } finally {
    try { serverProc.kill(); } catch {}
    await new Promise((resolve) => serverProc.once("close", resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 });
  }
});
