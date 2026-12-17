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

function startDashboard(home, dbPath) {
  const child = spawn(process.execPath, [path.join(ROOT, "sidecars", "dashboard", "server.mjs")], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: {
      ...process.env, USERPROFILE: home, HOME: home, AGY_DART_DB_PATH: dbPath,
      ANTIGRAVITY_GEMINI_DIR: path.join(home, ".gemini"), AGY_DART_HOME: path.join(home, ".agy-dart"),
      AGY_DART_DISABLE_COMPILE_CACHE: "1", SIDECAR_FORCE_HTTP: "1", PORT: "0"
    }
  });
  const closed = new Promise(resolve => child.once("close", resolve));
  const port = new Promise((resolve, reject) => {
    let output = "", error = "";
    const timer = setTimeout(() => reject(new Error("Sidecar startup timed out")), 5000);
    child.stderr.on("data", chunk => { error = (error + chunk).slice(-4096); });
    child.stdout.on("data", chunk => {
      output = (output + chunk).slice(-4096);
      const match = output.match(/standalone server listening at http:\/\/127\.0\.0\.1:(\d+)\r?\n/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    child.once("error", reject);
    closed.then(code => {
      clearTimeout(timer);
      const reason = error.match(/\bE[A-Z_]{3,}\b/)?.[0] ?? "unknown";
      reject(new Error(`Sidecar exited prematurely: ${code} (${reason})`));
    });
  });
  return {
    port,
    async close() {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await closed;
    }
  };
}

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

  const dashboard = startDashboard(fakeHome, tmpDb);
  try {
    const port = await dashboard.port;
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
    await dashboard.close();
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

  const dashboard = startDashboard(fakeHome, tmpDb);
  try {
    const port = await dashboard.port;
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
    await dashboard.close();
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

  const dashboard = startDashboard(fakeHome, tmpDb);
  try {
    const port = await dashboard.port;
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
    await dashboard.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 });
  }
});

test("#31: sync and background checks only resolve failures in the same directory", () => {
  const cwd = os.tmpdir();
  const run = (id, dir, background, code) => {
    const args = { CommandLine: "npm test", [code ? "Cwd" : "cwd"]: dir };
    if (background) args.WaitMsBeforeAsync = 150;
    const planner = makeTurn(code ? 1 : 4, code ? 0 : 3, 100000, 96000, {
      cwd, tool_calls: [{ id, name: "run_command", args }]
    });
    const output = code ? "AssertionError: broken test" : "OK";
    if (!background) return [planner, { type: "TOOL_RESULT", tool_call_id: id, exit_code: code, content: output }];
    const task = "proj/task-" + id;
    return [planner, {
      type: "GENERIC", status: "RUNNING", tool_call_id: id,
      content: "Tool is running as a background task with task id: " + task
    }, {
      type: "SYSTEM_MESSAGE", source: "SYSTEM",
      content: `<SYSTEM_MESSAGE>\n[Message] sender=${task} content=Task id "${task}" finished with result:\n` +
        `Command exited with code ${code}.\n\nCommand output:\n${output}\n</SYSTEM_MESSAGE>`
    }];
  };
  for (const first of [false, true]) for (const second of [false, true]) {
    const check = (a, b) => analyzeTranscriptCache([
      ...run("first", a, first, 1), ...run("retry", b, second, 0)
    ], { workspaceCwd: cwd }).checkStatus;
    const separate = check(path.join(cwd, "a"), "b");
    assert.equal(separate.latestCheck.outcome, "pass");
    assert.equal(separate.unresolvedFailures.length, 1);
    assert.match(separate.latestRealFailure.errorExcerpt, /broken test/);
    assert.equal(check(path.join(cwd, "a"), "./a").unresolvedFailures.length, 0);
    assert.equal(check(undefined, cwd).unresolvedFailures.length, 0);
  }
  // A failure can arrive after a newer synchronous check has already passed.
  for (const dir of ["a", "b"]) {
    const [planner, launch, failure] = run("delayed", "a", true, 1);
    const { checkStatus } = analyzeTranscriptCache([
      planner, launch, ...run("other", dir, false, 0), failure
    ], { workspaceCwd: cwd });
    assert.equal(checkStatus.unresolvedFailures.length, dir === "a" ? 0 : 1);
  }
});

test("#31: only a matching completed retry can clear a check failure", () => {
  const run = (i, id) => makeTurn(i, i, 100000, 96000, {
    tool_calls: [{ id, name: "run_command", args: { CommandLine: "npm test" } }]
  });
  const remaining = (result, id = "retry") => analyzeTranscriptCache([
    run(1, "fail"), { type: "TOOL_RESULT", tool_call_id: "fail", exit_code: 1, content: "Error: broken" },
    run(3, id), { type: "TOOL_RESULT", ...result }
  ]).checkStatus.unresolvedFailures.length;
  assert.equal(remaining({ tool_call_id: "foreign", exit_code: 0, content: "OK" }), 1);
  assert.equal(remaining({ tool_call_id: "retry", status: "RUNNING", content: "Installing tests..." }), 1);
  assert.equal(remaining({ tool_call_id: "retry", content: "" }), 1);
  assert.equal(remaining({ tool_call_id: "retry", status: "FAILED", content: "stopped" }), 1);
  assert.equal(remaining({ content: "OK" }), 0);
  assert.equal(remaining({ tool_call_id: "retry", exit_code: 0 }, null), 0);
});

test("#31: reordered named results belong to their own call, including beside a legacy positional call", () => {
  const planner = makeTurn(1, 0, 100000, 96000, {
    tool_calls: [
      { name: "run_command", args: { CommandLine: "npm test" } },
      { id: "build", name: "run_command", args: { CommandLine: "npm run build" } }
    ]
  });
  const result = { type: "TOOL_RESULT", tool_call_id: "build", exit_code: 1, content: "Error: build failed" };
  const diag = rows => analyzeTranscriptCache([planner, ...rows]).checkStatus;
  assert.equal(diag([result]).latestCheck.command, "npm run build");
  planner.tool_calls[0].id = "test";
  const status = diag([result, { type: "TOOL_RESULT", tool_call_id: "test", exit_code: 0 }]);
  assert.equal(status.unresolvedFailures.length, 1);
  assert.equal(status.checksByKind.test.outcome, "pass");
  assert.equal(status.latestRealFailure.command, "npm run build");
});

for (const tool of ["run_command", "run_checks"]) {
  test(`#31: reordered ${tool} failure without an ID survives a sibling pass and compaction`, () => {
    const command = "npm test";
    const args = tool === "run_command" ? { CommandLine: command } : { commands: [{ name: "check", command }] };
    const calls = [
      { id: "t", name: tool, args },
      { id: "b", name: "run_command", args: { CommandLine: "npm run build" } }
    ];
    const pass = { type: "TOOL_RESULT", tool_call_id: "b", exit_code: 0, content: "OK" };
    const fail = { type: "TOOL_RESULT", tool_name: tool, status: "ERROR", exit_code: 1,
      content: (tool === "run_checks" ? "Checks: 0/1 passed, 1 failed\n\n## [FAIL (exit 1)] check\n$ npm test\n" : "") +
        "Error: checkout failed" };
    const anonymous = { type: "GENERIC", content: tool === "run_command"
      ? "Command exited with code 1.\n" + fail.content : fail.content };
    for (const rows of [[fail, pass], [pass, { ...fail, tool_call_id: "t" }], [pass, fail],
      [pass, { ...fail, tool_name: undefined }], [pass, anonymous]]) {
      const { checkStatus: status } = analyzeTranscriptCache([
        makeTurn(1, 0, 100000, 96000, { tool_calls: calls }), ...rows,
        { type: "CHECKPOINT", compacted: true }, makeTurn(5, 5, 5000, 0)
      ]);
      assert.equal(status.checksByKind.build.outcome, "pass");
      assert.equal(status.latestCheck.outcome, "fail");
      assert.deepEqual(status.unresolvedFailures.map(f => f.command), [command]);
      assert.match(status.latestRealFailure.errorExcerpt, /checkout failed/);
    }
  });
}

test("#31: other identified siblings can surround a displaced MCP check", () => {
  const calls = [
    { id: "t", name: "call_mcp_tool", args: { ToolName: "run_checks",
      Arguments: { commands: [{ name: "test", command: "npm test" }] } } },
    { id: "r", name: "read_file", args: { AbsolutePath: "a.js" } },
    { id: "b", name: "run_command", args: { CommandLine: "npm run build" } }
  ];
  const failed = { type: "TOOL_RESULT", toolName: "mcp_agy-dart_fast_run_checks",
    content: "Checks: 0/1 passed, 1 failed\n\n## [FAIL (exit 1)] test\n$ npm test\nError: checkout failed" };
  const status = analyzeTranscriptCache([
    makeTurn(1, 0, 100000, 96000, { tool_calls: calls }),
    { type: "TOOL_RESULT", call_id: "b", exit_code: 0, content: "OK" }, failed,
    { type: "TOOL_RESULT", toolCallId: "r", content: "file body" }
  ]).checkStatus;
  assert.deepEqual(status.unresolvedFailures.map(f => f.command), ["npm test"]);
  assert.equal(status.checksByKind.build.outcome, "pass");
});

test("#31: displaced results cannot lend unrelated successes to a failed check", () => {
  const check = { id: "retry", name: "run_command", args: { CommandLine: "npm test" } };
  const build = { id: "b", name: "run_command", args: { CommandLine: "npm run build" } };
  const passed = { type: "TOOL_RESULT", tool_call_id: "b", exit_code: 0, content: "OK" };
  const remaining = (...rows) => analyzeTranscriptCache([
    makeTurn(1, 0, 100000, 96000, { tool_calls: [{ ...check, id: "original" }] }),
    { type: "TOOL_RESULT", tool_call_id: "original", exit_code: 1, content: "Error: checkout failed" },
    makeTurn(3, 2, 100000, 96000, { tool_calls: [check, build] }), passed, ...rows
  ]).checkStatus.unresolvedFailures.length;
  const ok = { type: "TOOL_RESULT", exit_code: 0, content: "OK" };
  assert.equal(remaining({ ...ok, tool_call_id: "foreign" }), 1);
  assert.equal(remaining({ ...ok, tool_name: "read_file" }), 1);
  assert.equal(remaining({ type: "GENERIC", content: "note" }), 1);
  assert.equal(remaining(passed, ok), 1);
  assert.equal(remaining({ ...ok, status: "CANCELED" }), 1);
  assert.equal(remaining(ok), 0);
});

test("#31: displaced background launch retains its command through completion", () => {
  const task = "proj/task-check";
  const status = analyzeTranscriptCache([
    makeTurn(1, 0, 100000, 96000, { tool_calls: [
      { id: "t", name: "run_command", args: { CommandLine: "npm test", WaitMsBeforeAsync: 150 } },
      { id: "b", name: "run_command", args: { CommandLine: "npm run build" } }
    ] }),
    { type: "TOOL_RESULT", tool_call_id: "b", exit_code: 0, content: "OK" },
    { type: "GENERIC", tool_name: "run_command", status: "RUNNING",
      content: "Tool is running as a background task with task id: " + task },
    { type: "SYSTEM_MESSAGE", source: "SYSTEM", content:
      `<SYSTEM_MESSAGE>\n[Message] sender=${task} content=Task id "${task}" finished with result:\n` +
      "Command exited with code 1.\n\nCommand output:\nError: checkout failed\n</SYSTEM_MESSAGE>" }
  ]).checkStatus;
  assert.deepEqual(status.unresolvedFailures.map(f => f.command), ["npm test"]);
  assert.match(status.latestRealFailure.errorExcerpt, /checkout failed/);
});

test("#31: inline verification retains its receipt time and next turn boundary", () => {
  const receipts = [];
  analyzeTranscriptCache([
    makeTurn(1, 0, 100000, 96000, { tool_calls: [
      { name: "apply_edits", args: { edits: [{ path: "a.js" }], verify: "npm test" } }
    ] }),
    { type: "GENERIC", created_at: isoAt(1), content: "Verify [FAIL exit 1] `npm test`: AssertionError" },
    makeTurn(3, 2, 100000, 96000)
  ], { onCheckFailure: (_, receipt) => receipts.push(receipt) });
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0]?.at, isoAt(1));
  assert.equal(receipts[0]?.nextTurnAt, isoAt(2));
});

test("#31: full, streamed and compact diagnostics agree on positional results and long failures", async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dashboard-results-"));
  const dashboard = startDashboard(home, path.join(home, "context.db"));
  try {
    const url = `http://127.0.0.1:${await dashboard.port}`;
    const token = (await fetchDashboardHtml(url)).match(/<meta name="agy-dart-token" content="([a-f0-9]+)">/i)?.[1];
    assert.ok(token);
    const pay = "node --test tests/pay.js";
    const check = { id: "pay", name: "run_command", args: { CommandLine: pay, Cwd: home } };
    const read = id => ({ id, name: "read_file", args: { AbsolutePath: path.join(home, id + ".js") } });
    const cases = ["pair", "explicit-exit", "few-lines", "pass", "stub",
      "middle", "middle-reordered", "middle-exit", "middle-success", "middle-body-zero", "middle-fake-header", "middle-header-error", "middle-header-zero",
      "generic-missing", "generic-truncated", "generic-parallel", "generic-conflict"];
    for (const name of cases) {
      const rows = [];
      const add = row => rows.push({ ...row, step_index: rows.length + 1, created_at: isoAt(rows.length) });
      const turn = (...tool_calls) => add(makeTurn(1, 0, 100000, 96000, { cwd: home, tool_calls }));
      const generic = name.startsWith("generic");
      const middle = name.startsWith("middle");
      const ok = name === "pass" || name === "middle-success" || name === "middle-header-zero";
      if (!generic) {
        const reordered = name === "middle-reordered";
        if (reordered) {
          turn(check, { id: "build", name: "run_command", args: { CommandLine: "npm run build" } });
          add({ type: "TOOL_RESULT", tool_call_id: "build", exit_code: 0, content: "OK" });
        } else turn(check);
        const header = name === "middle-body-zero" ? "Command output:\nCommand exited with code 0.\n" :
          name === "middle-fake-header" ? "log begins\nCommand exited with code 0.\n\nCommand output:\n" :
          name.startsWith("middle-header") ? `Command exited with code ${ok ? 0 : 1}.\n\nCommand output:\n` : "";
        // Cover both the stream preview gap and the middle of the raw command log.
        add({
          type: "TOOL_RESULT", tool_call_id: reordered ? undefined : check.id, status: name === "middle-header-error" ? "SUCCESS" : "DONE",
          ...(name.endsWith("-exit") ? { exit_code: 1 } : name === "middle-success" ? { exit_code: 0 } : {}),
          content: header + "x".repeat(middle ? 18000 : 3300) + "\n" +
            (name === "pass" ? "0 failures" : ok ? "AssertionError: caught expected exception" : "AssertionError: payment failed") +
            "\n" + (middle ? "y".repeat(18000) : name === "few-lines" ? "y".repeat(33000) : "ok other test 2\n".repeat(2020))
        });
        if (name === "stub") {
          // A retry above the single-line limit cannot prove the original failure was fixed.
          turn({ ...check, id: "retry" });
          add({ type: "TOOL_RESULT", tool_call_id: "retry", content: "AssertionError: retry failed\n" + "z".repeat(2 ** 21) });
        }
      }
      for (let i = 0; i < 20; i++) {
        turn();
        add({ type: "GENERIC", content: "p".repeat(120 * 1024) });
      }
      add({ type: "CHECKPOINT", compacted: true, content: "# Resuming from a compaction" });
      if (generic) {
        turn({ ...check, id: "other", args: { CommandLine: "node --test tests/other.js", Cwd: home } });
        add({ type: "TOOL_RESULT", tool_call_id: "other", status: "DONE", exit_code: 0, content: "OK" });
        if (name === "generic-parallel") {
          turn(read("a"), check);
          add({ type: "TOOL_RESULT", status: "DONE", content: "source text" });
        } else {
          turn(check);
        }
        add({ type: "GENERIC", status: "DONE", exit_code: 1, content: "Error: payment failed" });
      } else {
        turn(read("a"), read("b"));
        add({ type: "TOOL_RESULT", status: "DONE", content: "read a" });
        add({ type: "TOOL_RESULT", status: "DONE", content: "read b" });
      }
      turn();
      const full = analyzeTranscriptCache(rows);
      assert.equal(full.checkStatus.latestCheck.outcome, ok ? "pass" : "fail");
      assert.equal(full.checkStatus.latestCheck.command, pay);
      if (!ok) assert.match(full.checkStatus.latestCheck.firstErrorLine, /failed/);
      for (const mode of name === "stub" ? ["stream_full"] : ["compact_full", "stream_full"]) {
        await t.test(name + " " + mode, async () => {
          const conversationId = `dashboard-results-${name}-${mode}`;
          const logs = path.join(home, ".gemini", "antigravity", "brain", conversationId, ".system_generated", "logs");
          fs.mkdirSync(logs, { recursive: true });
          const write = (file, steps) =>
            fs.writeFileSync(path.join(logs, file), steps.map(row => JSON.stringify(row)).join("\n") + "\n");
          write("transcript_full.jsonl", rows);
          if (mode === "compact_full") {
            const compact = rows.map(row => row.type === "GENERIC" ? { ...row, content: "" } : row);
            if (name === "generic-truncated") {
              compact[compact.length - 2] = { type: "GENERIC", status: "DONE", content: "truncated" };
            } else if (name === "generic-conflict") {
              // No positional match across an intervening, unrelated turn.
              compact[compact.length - 2] = makeTurn(999, 999, 100000, 96000, { tool_calls: [read("other")] });
            } else {
              const count = generic && name !== "generic-parallel" ? 1 : 2;
              compact.splice(-1 - count, count);
            }
            write("transcript.jsonl", compact);
          }
          const response = await fetch(url + "/api/cache-diag", {
            method: "POST", headers: { "Content-Type": "application/json", "X-Agy-Dart-Token": token },
            body: JSON.stringify({ scope: "conversation", conversationId })
          });
          const diag = await response.json();
          assert.equal(diag.turnsWithUsage, full.turnsWithUsage);
          const { latestCheck, unresolvedFailures } = diag.checkStatus;
          assert.equal(latestCheck.command, pay);
          assert.equal(latestCheck.outcome, full.checkStatus.latestCheck.outcome);
          assert.deepEqual(unresolvedFailures.map(f => f.checkKey), full.checkStatus.unresolvedFailures.map(f => f.checkKey));
          if (!ok && name !== "stub") {
            assert.equal(latestCheck.firstErrorLine, full.checkStatus.latestCheck.firstErrorLine);
            assert.match(latestCheck.errorExcerpt, /payment failed/);
          }
          assert.equal(diag.transcriptSampling.mode, name === "generic-conflict" ? "stream_full" : mode);
        });
      }
    }
  } finally {
    await dashboard.close();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 });
  }
});

test("#31: large dashboard transcripts preserve settled scopes through repeated compaction", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dashboard-scopes-"));
  const dashboard = startDashboard(home, path.join(home, "context.db"));
  try {
    const url = `http://127.0.0.1:${await dashboard.port}`;
    const token = (await fetchDashboardHtml(url)).match(/<meta name="agy-dart-token" content="([a-f0-9]+)">/i)?.[1];
    assert.ok(token);
    const pay = "node --test tests/pay.js";
    const byName = name => `node --test --test-name-pattern=${"q".repeat(145)}${name} tests/pay.js`;
    const cases = [
      ["cwd", [["a", pay]], ["b", pay], 1],
      ["filter", [["a", byName("ADMIN")]], ["a", byName("admin")], 1],
      ["mixed", [["a", pay], ["b", pay]], ["b", pay], 1],
      ["retry", [["a", byName("ADMIN")]], ["a", byName("ADMIN")], 0],
      ["sparse", [["a", pay]], ["a", pay], 0],
      ["unindexed", [], ["a", pay], 1],
      ["unindexed-kept", [], ["a", pay], 1],
      ["time-only", [], ["a", pay], 1],
      ["raw-time-only", [], ["a", pay], 1],
      ["iso-format", [], ["a", pay], 1],
      ["unindexed-sparse", [], ["a", pay], 1],
      ["idless-sparse", [], ["a", pay], 1],
      ["idless-truncated", [], ["a", pay], 1],
      ["idless-parallel-sparse", [], ["a", pay], 1],
      ["idless-same-step", [], ["a", pay], 1],
      ["idless-conflict", [], ["a", pay], 1],
      ["file", [["a", byName("ADMIN")], ["a", byName("admin")]], ["a", pay], 0]
    ];
    for (const [name, failures, retry, expected] of cases) {
      await t.test(name, async () => {
        const rows = [];
        const add = row => rows.push({ ...row, step_index: rows.length + 1, created_at: isoAt(rows.length) });
        const run = ([dir, command], ok) => {
          const id = "call-" + rows.length;
          const commands = [{ name: "pay", command, cwd: path.join(home, dir) }];
          add(makeTurn(1, 0, 100000, 96000, {
            tool_calls: [{ id, name: "run_checks", args: { cwd: home, commands } }]
          }));
          add({
            type: "TOOL_RESULT", tool_call_id: id,
            content: (ok ? "Checks: 1/1 passed" : "Checks: 0/1 passed, 1 failed") +
              `\n\n## [${ok ? "PASS" : "FAIL (exit 1)"}] pay\n$ ${command}\n${ok ? "OK" : "Error: payment failed"}`
          });
        };
        for (const failure of failures) run(failure, false);
        for (let i = 0; i < 2; i++) {
          for (let j = 0; j < 10; j++) {
            add(makeTurn(1, 0, 100000, 96000));
            add({ type: "GENERIC", content: "p".repeat(120 * 1024) });
          }
          add({ type: "CHECKPOINT", compacted: true, content: "# Resuming from a compaction" });
        }
        const lastFails = failures.length === 0;
        if (lastFails) run(["a", "node --test tests/other.js"], true);
        run(retry, !lastFails);
        if (name.startsWith("idless-")) delete rows.at(-1).tool_call_id;
        if (name === "idless-parallel-sparse") {
          const [planner, result] = rows.splice(-2);
          rows.at(-2).tool_calls.push(planner.tool_calls[0]);
          add(result);
        }
        if (name === "iso-format" || name === "raw-time-only") delete rows.at(-2).step_index;
        if (name === "iso-format") rows.at(-2).created_at = "2026-10-25T10:00:00.000Z";
        if (name.startsWith("unindexed")) {
          delete rows.at(-2).step_index;
          delete rows.at(-2).created_at;
        }
        add(makeTurn(1, 0, 100000, 96000));
        const keys = status => status.unresolvedFailures.map(rec => rec.checkKey).sort();
        const fullDiag = analyzeTranscriptCache(rows, { workspaceCwd: home });
        const full = fullDiag.checkStatus;
        assert.equal(keys(full).length, expected);
        for (const mode of ["stream_full", "compact_full"]) {
          const conversationId = `dashboard-scopes-${name}-${mode}`;
          const logs = path.join(home, ".gemini", "antigravity", "brain", conversationId, ".system_generated", "logs");
          fs.mkdirSync(logs, { recursive: true });
          const write = (file, steps) =>
            fs.writeFileSync(path.join(logs, file), steps.map(row => JSON.stringify(row)).join("\n") + "\n");
          write("transcript_full.jsonl", rows);
          if (mode === "compact_full") {
            const compact = rows.map(row => row.type === "GENERIC" ? { ...row, content: "" } : row);
            // A compact sibling can lack the command arguments and outcome of
            // a recent check, even when its last usage turn is current.
            if (name !== "idless-parallel-sparse" && name !== "unindexed-kept") {
              compact[compact.length - 3] = { ...compact.at(-3), tool_calls: [] };
            }
            if (name === "time-only") delete compact.at(-3).step_index;
            if (name === "raw-time-only") compact.at(-3).step_index = compact.length - 2;
            if (name === "iso-format") compact.at(-3).created_at = rows.at(-3).created_at.replace(".000Z", "Z");
            if (name.endsWith("sparse")) compact.splice(-2, 1);
            else compact[compact.length - 2] = { ...compact.at(-2), content: "truncated" };
            if (name === "idless-truncated") delete compact.at(-2).step_index;
            if (name === "idless-same-step" || name === "idless-conflict") compact.at(-2).tool_call_id = "unrelated";
            if (name === "idless-conflict") delete compact.at(-2).step_index;
            write("transcript.jsonl", compact);
          }
          const response = await fetch(url + "/api/cache-diag", {
            method: "POST", headers: { "Content-Type": "application/json", "X-Agy-Dart-Token": token },
            body: JSON.stringify({ scope: "conversation", conversationId })
          });
          const diag = await response.json();
          assert.equal(diag.transcriptSampling?.mode, name === "idless-conflict" ? "stream_full" : mode);
          assert.equal(diag.turnsWithUsage, rows.filter(row => row.type === "PLANNER_RESPONSE").length);
          assert.equal(diag.reportedInputTokensTotal, fullDiag.reportedInputTokensTotal);
          assert.deepEqual(keys(diag.checkStatus), keys(full), mode);
          assert.equal(diag.checkStatus.checksByKind.test.outcome, expected ? "fail" : "pass");
          assert.equal(diag.checkStatus.latestCheck.outcome, lastFails ? "fail" : "pass");
          if (name.startsWith("idless-")) {
            assert.equal(diag.checkStatus.latestCheck.command, pay);
            assert.match(diag.checkStatus.latestCheck.errorExcerpt, /payment failed/);
          }
          if (name === "filter") {
            assert.match(diag.checkStatus.latestRealFailure.command, /ADMIN tests\/pay\.js$/);
            assert.match(diag.checkStatus.latestCheck.command, /admin tests\/pay\.js$/);
            assert.ok(Buffer.byteLength(diag.checkStatus.latestRealFailure.command) <= 140);
          }
        }
      });
    }
  } finally {
    await dashboard.close();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 });
  }
});
