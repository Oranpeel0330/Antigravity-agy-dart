import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  analyzeTranscriptCache,
  INCREMENTAL_TRANSCRIPT_CACHE_MAX_ENTRIES,
  parseTranscriptLines,
  readTranscriptFullLight,
  readTranscriptStepsIncremental,
  resetIncrementalTranscriptCache
} from "../context/lib/cache-analyzer.js";
import {
  auditSafetyMonitor,
  CURSOR_ONLY_FLUSH_BYTES,
  CURSOR_ONLY_FLUSH_INTERVAL_MS,
  parseSafetyLogLines,
  resetSafetyAuditCache
} from "../context/lib/safety-monitor-audit.js";
import { ContextModeStore } from "../context/lib/store.js";
import {
  DEFAULT_TICK_COALESCE_MS,
  WATCHDOG_PHASES,
  WatchdogMonitor,
  writeWatchdogLease
} from "../context/lib/watchdog.js";
import {
  createAnnotationViewObserver,
  DEFAULT_ANNOTATION_CACHE_MAX_AGE_MS,
  DEFAULT_ANNOTATION_FALLBACK_RESCAN_MS,
  DEFAULT_ANNOTATION_HEALTHY_RESCAN_MS
} from "../context/lib/watchdog-summaries.js";
import {
  closeRuntimeStore,
  createStandaloneServer,
  getIslandStatePayload,
  ISLAND_STREAM_POLL_MS,
  ISLAND_STREAM_ROUTE,
  LAST_VALID_DIAG_CACHE_MAX_ENTRIES,
  PARSED_DIAG_CACHE_MAX_ENTRIES,
  POPOUT_ROUTE,
  resetParsedDiagCache,
  shouldPushIslandSnapshot
} from "../sidecars/dashboard/server.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// The island's latest-transcript cache is shared across requests in this test process.
const temporaryHome = makeTempDir("agy-sidecar-audit-home-");
const isolatedEnv = {
  HOME: temporaryHome,
  USERPROFILE: temporaryHome,
  ANTIGRAVITY_GEMINI_DIR: path.join(temporaryHome, ".gemini"),
  AGY_DART_CONFIG_PATH: path.join(temporaryHome, "config.json"),
  AGY_DART_DISABLE_QUOTA_WATCH: "1"
};
const originalEnv = Object.fromEntries(Object.keys(isolatedEnv).map(key => [key, process.env[key]]));
test.before(() => { Object.assign(process.env, isolatedEnv); });
test.after(() => {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(temporaryHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function formatGlogTs(ms) {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  const us = String(d.getMilliseconds() * 1000).padStart(6, "0");
  return `${mm}${dd} ${hh}:${mi}:${ss}.${us}`;
}

function listenEphemeral(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// ============================================================================
// 1. cache-analyzer.js: memoized step/call classification & oversized GENERIC cap
// ============================================================================

test("v1.20.9-1: analyzeTranscriptCache preserves classification & byte accounting while bounding oversized GENERIC scans", () => {
  const t0 = Date.parse("2026-12-06T08:00:00Z");
  const iso = (s) => new Date(t0 + s * 1000).toISOString();
  const fillerLine = "INFO 2026-12-06 normal log output payload without errors 0123456789abcdef\n";
  const bigNoise = fillerLine.repeat(2600); // ~190 KB per GENERIC output

  const steps = [];
  // 16 turns with huge clean GENERIC outputs
  for (let i = 0; i < 16; i++) {
    const callId = `call-clean-${i}`;
    steps.push({
      type: "PLANNER_RESPONSE",
      step_index: i * 2 + 1,
      created_at: iso(i * 10),
      model: "claude-opus-4-6",
      input_tokens: 1000,
      cache_read_tokens: 50000 + i * 1000,
      output_tokens: 120,
      tool_calls: [{ id: callId, name: "run_command", args: { CommandLine: `echo ok-${i}` } }]
    });
    steps.push({
      type: "GENERIC",
      step_index: i * 2 + 2,
      tool_call_id: callId,
      created_at: iso(i * 10 + 1),
      content: `Created At: ${iso(i * 10)}\nCompleted At: ${iso(i * 10 + 1)}\nCommand exited with code 0.\nCommand output:\n${bigNoise}Done ok-${i}\n`
    });
  }

  // Turn 17: huge GENERIC output with canceled header
  steps.push({
    type: "PLANNER_RESPONSE",
    step_index: 33,
    created_at: iso(200),
    model: "claude-opus-4-6",
    input_tokens: 1000,
    cache_read_tokens: 68000,
    output_tokens: 80,
    tool_calls: [{ id: "call-cancel", name: "run_command", args: { CommandLine: "npm test" } }]
  });
  steps.push({
    type: "GENERIC",
    step_index: 34,
    tool_call_id: "call-cancel",
    created_at: iso(201),
    content: `Tool execution was canceled by user.\nCommand output:\n${bigNoise}`
  });

  // Turn 18: edit + huge GENERIC test failure with error near tail
  steps.push({
    type: "PLANNER_RESPONSE",
    step_index: 35,
    created_at: iso(210),
    model: "claude-opus-4-6",
    input_tokens: 1000,
    cache_read_tokens: 70000,
    output_tokens: 100,
    tool_calls: [
      { id: "call-edit", name: "edit_file", args: { Path: "src/app.js", Target: "a", Replacement: "b" } },
      { id: "call-fail", name: "run_command", args: { CommandLine: "npm test" } }
    ]
  });
  steps.push({
    type: "GENERIC",
    step_index: 36,
    tool_call_id: "call-edit",
    created_at: iso(211),
    content: "Applied 1 edit."
  });
  steps.push({
    type: "GENERIC",
    step_index: 37,
    tool_call_id: "call-fail",
    created_at: iso(212),
    content: `Created At: ${iso(210)}\nCommand exited with code 1.\nCommand output:\n${bigNoise}\nAssertionError: expected 1 to equal 2\n1 failed\n`
  });

  const tStart = performance.now();
  const diag = analyzeTranscriptCache(steps, { nowMs: t0 + 220_000 });
  const elapsedMs = performance.now() - tStart;

  assert.equal(diag.turnsWithUsage, 18);
  assert.equal(diag.checkStatus.hasConfirmedResult, true);
  assert.equal(diag.checkStatus.latestCheck?.outcome, "fail");
  assert.equal(diag.checkStatus.unresolvedFailures.length, 1);
  assert.ok(
    diag.checkStatus.latestCheck?.firstErrorLine.includes("AssertionError"),
    `Expected tail error line preserved, got: ${diag.checkStatus.latestCheck?.firstErrorLine}`
  );
  // Full uncompacted payload byte accounting must be preserved (18 * ~190 KB > 3 MB)
  assert.ok(
    diag.contextComposition.toolResults.bytes > 3_000_000,
    `Expected full toolResults byte count > 3 MB, got ${diag.contextComposition.toolResults.bytes}`
  );
  // Oversized scan cap + memoization should finish well under 1.5s even on slow CI runners
  assert.ok(elapsedMs < 1500, `Expected fast memoized scan (<1500ms) across >3.4MB GENERIC outputs, took ${elapsedMs.toFixed(1)}ms`);
});

// ============================================================================
// 2. cache-analyzer.js: readTranscriptStepsIncremental append + fallback + LRU
// ============================================================================

test("v1.20.9-2: readTranscriptStepsIncremental appends byte deltas, handles partial lines, falls back on truncation/inode change, and enforces LRU", () => {
  const tmpDir = makeTempDir("agy-v1209-inc-jsonl-");
  try {
    resetIncrementalTranscriptCache();
    assert.equal(INCREMENTAL_TRANSCRIPT_CACHE_MAX_ENTRIES, 16);

    const txPath = path.join(tmpDir, "transcript.jsonl");
    const line1 = JSON.stringify({ type: "USER_INPUT", step_index: 1, content: "Hello" }) + "\n";
    const line2 = JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 2, input_tokens: 500, output_tokens: 40 }) + "\n";
    fs.writeFileSync(txPath, line1 + line2, "utf8");
    const size1 = Buffer.byteLength(line1 + line2, "utf8");

    // Cold read: full read
    const r1 = readTranscriptStepsIncremental(txPath);
    assert.equal(r1.ok, true);
    assert.equal(r1.incremental, false);
    assert.equal(r1.cacheHit, false);
    assert.equal(r1.bytesRead, size1);
    assert.equal(r1.steps.length, 2);

    // Unchanged re-read: 0-byte cache hit
    const r2 = readTranscriptStepsIncremental(txPath);
    assert.equal(r2.ok, true);
    assert.equal(r2.incremental, true);
    assert.equal(r2.cacheHit, true);
    assert.equal(r2.bytesRead, 0);
    assert.deepEqual(r2.steps, r1.steps);

    // Append new line -> reads ONLY appended delta bytes
    const line3 = JSON.stringify({ type: "GENERIC", step_index: 3, content: "delta-ok" }) + "\n";
    fs.appendFileSync(txPath, line3, "utf8");
    const r3 = readTranscriptStepsIncremental(txPath);
    assert.equal(r3.ok, true);
    assert.equal(r3.incremental, true);
    assert.equal(r3.cacheHit, false);
    assert.equal(r3.bytesRead, Buffer.byteLength(line3, "utf8"));
    assert.equal(r3.steps.length, 3);
    assert.deepEqual(r3.steps, parseTranscriptLines(fs.readFileSync(txPath, "utf8")));

    // Partial/unterminated trailing line followed by completion -> zero loss, zero duplication
    const partialA = '{"type":"GENERIC","step_index":4,"content":"split-';
    const partialB = 'complete"}\n';
    fs.appendFileSync(txPath, partialA, "utf8");
    const rPartial = readTranscriptStepsIncremental(txPath);
    assert.equal(rPartial.ok, true);
    assert.equal(rPartial.incremental, true);
    assert.equal(rPartial.steps.length, 3, "Incomplete JSON line must be skipped without corrupting committed offset");

    fs.appendFileSync(txPath, partialB, "utf8");
    const rCompleted = readTranscriptStepsIncremental(txPath);
    assert.equal(rCompleted.ok, true);
    assert.equal(rCompleted.incremental, true);
    assert.equal(rCompleted.steps.length, 4);
    assert.equal(rCompleted.steps[3].content, "split-complete");

    // Truncation (size < byteOffset) -> clean fallback to full read
    const truncLine = JSON.stringify({ type: "USER_INPUT", step_index: 1, content: "fresh" }) + "\n";
    fs.writeFileSync(txPath, truncLine, "utf8");
    const rTrunc = readTranscriptStepsIncremental(txPath);
    assert.equal(rTrunc.ok, true);
    assert.equal(rTrunc.incremental, false, "Truncation must trigger clean full-read fallback");
    assert.equal(rTrunc.steps.length, 1);
    assert.equal(rTrunc.steps[0].content, "fresh");

    // Inode replacement (new larger file at same path via rename) -> clean fallback to full read
    const altPath = path.join(tmpDir, "replacement.jsonl");
    const repContent =
      JSON.stringify({ type: "USER_INPUT", step_index: 10, content: "replaced-1" }) + "\n" +
      JSON.stringify({ type: "USER_INPUT", step_index: 11, content: "replaced-2" }) + "\n";
    fs.writeFileSync(altPath, repContent, "utf8");
    fs.renameSync(altPath, txPath);
    const rIno = readTranscriptStepsIncremental(txPath);
    assert.equal(rIno.ok, true);
    assert.equal(rIno.incremental, false, "Inode change must trigger full-read fallback");
    assert.deepEqual(rIno.steps.map((s) => s.step_index), [10, 11]);

    // Compact oversized mode parity with readTranscriptFullLight + incremental append
    const bigTx = path.join(tmpDir, "big.jsonl");
    const bigGeneric = JSON.stringify({ type: "GENERIC", step_index: 1, content: "Z".repeat(40_000) }) + "\n";
    fs.writeFileSync(bigTx, bigGeneric, "utf8");
    const lightRef = readTranscriptFullLight(bigTx);
    const incBig1 = readTranscriptStepsIncremental(bigTx, { compactOversized: true });
    assert.equal(incBig1.ok, true);
    assert.equal(incBig1.compactedLines, lightRef.compactedLines);
    assert.equal(incBig1.steps[0]._origContentBytes, lightRef.steps[0]._origContentBytes);
    const bigTail = JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 2, input_tokens: 100 }) + "\n";
    fs.appendFileSync(bigTx, bigTail, "utf8");
    const incBig2 = readTranscriptStepsIncremental(bigTx, { compactOversized: true });
    assert.equal(incBig2.incremental, true);
    assert.equal(incBig2.bytesRead, Buffer.byteLength(bigTail, "utf8"));
    assert.equal(incBig2.steps.length, 2);

    // Bounded LRU cap (maxCacheEntries = 3)
    resetIncrementalTranscriptCache();
    const lruPaths = [];
    for (let i = 0; i < 4; i++) {
      const p = path.join(tmpDir, `lru-${i}.jsonl`);
      fs.writeFileSync(p, JSON.stringify({ type: "USER_INPUT", step_index: i }) + "\n", "utf8");
      lruPaths.push(p);
    }
    readTranscriptStepsIncremental(lruPaths[0], { maxCacheEntries: 3 });
    readTranscriptStepsIncremental(lruPaths[1], { maxCacheEntries: 3 });
    readTranscriptStepsIncremental(lruPaths[2], { maxCacheEntries: 3 });
    // Touch lruPaths[0] to promote MRU; inserting lruPaths[3] should evict lruPaths[1]
    assert.equal(readTranscriptStepsIncremental(lruPaths[0], { maxCacheEntries: 3 }).cacheHit, true);
    readTranscriptStepsIncremental(lruPaths[3], { maxCacheEntries: 3 });
    assert.equal(readTranscriptStepsIncremental(lruPaths[0], { maxCacheEntries: 3 }).cacheHit, true);
    assert.equal(readTranscriptStepsIncremental(lruPaths[1], { maxCacheEntries: 3 }).cacheHit, false);
  } finally {
    resetIncrementalTranscriptCache();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// ============================================================================
// 3. WatchdogMonitor tick coalescing vs force:true & server.mjs single lease fetch
// ============================================================================

test("v1.20.9-3: WatchdogMonitor coalesces ticks within TTL unless force:true, and getIslandStatePayload fetches leases once", () => {
  const tmpDir = makeTempDir("agy-v1209-wd-coalesce-");
  const prevDbEnv = process.env.AGY_DART_DB_PATH;
  const dbPath = path.join(tmpDir, "context.db");
  const store = new ContextModeStore({ dbPath });
  try {
    assert.equal(DEFAULT_TICK_COALESCE_MS, 1500);
    assert.equal(PARSED_DIAG_CACHE_MAX_ENTRIES, 32);
    assert.equal(LAST_VALID_DIAG_CACHE_MAX_ENTRIES, 16);
    assert.equal(ISLAND_STREAM_POLL_MS, 2500);

    let nowMs = Date.parse("2026-12-06T09:00:00Z");
    let monoNs = 10_000_000_000_000n;
    const advanceMs = (ms) => {
      nowMs += ms;
      monoNs += BigInt(ms) * 1_000_000n;
    };

    writeWatchdogLease(store, {
      conversationId: "conv-coal-a",
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: nowMs - 5000,
      phaseChangedTs: nowMs - 5000,
      idleAnchorTs: nowMs - 5000
    });
    writeWatchdogLease(store, {
      conversationId: "conv-coal-b",
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: nowMs - 4000,
      phaseChangedTs: nowMs - 4000,
      idleAnchorTs: nowMs - 4000
    });

    const monitor = new WatchdogMonitor({
      getStore: () => store,
      getConfig: () => ({ stallWatchdog: true, ttlKeepalive: false, ttlDesktopNotify: false }),
      nowFn: () => nowMs,
      monoNsFn: () => monoNs,
      notifyFn: () => ({ dispatched: false }),
      lookupSummaryFn: () => ({ found: false, archived: false, isSubagent: false })
    });
    monitor._startupCleaned = true;

    // 1st getStatus({ refresh: true }) runs a real tick
    const s1 = monitor.getStatus({ conversationId: "conv-coal-a", refresh: true });
    assert.equal(s1.current?.conversationId, "conv-coal-a");
    assert.equal(monitor.tickCount, 1);
    assert.equal(monitor.coalescedTickCount, 0);

    // 2nd getStatus({ refresh: true }) 400ms later coalesces AND still resolves conv-coal-b accurately
    advanceMs(400);
    const s2 = monitor.getStatus({ conversationId: "conv-coal-b", refresh: true });
    assert.equal(s2.current?.conversationId, "conv-coal-b");
    assert.equal(monitor.tickCount, 1, "Must coalesce tick within 1500ms TTL");
    assert.equal(monitor.coalescedTickCount, 1);

    // 3rd getStatus({ refresh: true, force: true }) 100ms later bypasses coalescing
    advanceMs(100);
    monitor.getStatus({ conversationId: "conv-coal-a", refresh: true, force: true });
    assert.equal(monitor.tickCount, 2, "force:true must bypass tick coalescing");
    assert.equal(monitor.coalescedTickCount, 1);

    // After >= 1500ms elapsed, normal refresh runs a fresh tick
    advanceMs(1600);
    monitor.getStatus({ conversationId: "conv-coal-a", refresh: true });
    assert.equal(monitor.tickCount, 3, "Elapsed >= 1500ms must run fresh tick");

    // Backward NTP clock jump must NEVER coalesce
    nowMs -= 60_000;
    monitor.getStatus({ conversationId: "conv-coal-a", refresh: true });
    assert.equal(monitor.tickCount, 4, "Backward wall-clock jump must bypass coalescing");

    // Verify getIslandStatePayload fetches watchdog_lease: prefix at most once per cycle
    store.close();
    closeRuntimeStore();
    resetParsedDiagCache();
    process.env.AGY_DART_DB_PATH = dbPath;

    const runtimeStore = new ContextModeStore({ dbPath });
    runtimeStore.close();

    // Prime runtime server & spy on listMetaByPrefix("watchdog_lease:")
    let leasePrefixScans = 0;
    const origListMetaByPrefix = ContextModeStore.prototype.listMetaByPrefix;
    ContextModeStore.prototype.listMetaByPrefix = function spyListMetaByPrefix(prefix, ...rest) {
      if (prefix === "watchdog_lease:") leasePrefixScans += 1;
      return origListMetaByPrefix.call(this, prefix, ...rest);
    };
    try {
      // Warm startup cleanup once
      getIslandStatePayload({ autoFollow: true });
      leasePrefixScans = 0;
      const island = getIslandStatePayload({ autoFollow: true });
      assert.equal(island.ok, true);
      assert.equal(
        leasePrefixScans,
        1,
        `Expected getIslandStatePayload to query watchdog_lease: prefix exactly once per cycle, got ${leasePrefixScans}`
      );
    } finally {
      ContextModeStore.prototype.listMetaByPrefix = origListMetaByPrefix;
    }
  } finally {
    try {
      store.close();
    } catch {}
    closeRuntimeStore();
    resetParsedDiagCache();
    if (prevDbEnv === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDbEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("forced island refresh reuses an empty lease snapshot for missing-transcript telemetry", (t) => {
  const dir = makeTempDir("agy-island-empty-snapshot-");
  const previousDb = process.env.AGY_DART_DB_PATH;
  closeRuntimeStore();
  process.env.AGY_DART_DB_PATH = path.join(dir, "context.db");
  try {
    getIslandStatePayload({ autoFollow: true }); // Complete the one-time store initialization.
    const reads = t.mock.method(ContextModeStore.prototype, "listMetaByPrefix");
    for (const request of [{ autoFollow: true }, { autoFollow: false, conversationId: "empty-window" }]) {
      reads.mock.resetCalls();
      const state = getIslandStatePayload(request, { force: true });
      assert.equal(state.hasUsage, false);
      assert.equal(state.activeConversationId, request.conversationId ?? "");
      assert.equal(reads.mock.calls.filter(call => call.arguments[0] === "watchdog_lease:").length, 1);
    }
  } finally {
    closeRuntimeStore();
    if (previousDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = previousDb;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// ============================================================================
// 4. server.mjs: pushIslandSnapshotToClient drops unconditional 5s force-push
// ============================================================================

test("v1.20.9-4: island SSE suppresses unchanged 5s force-pushes while preserving drift & immediate mutation pushes", async () => {
  // 4a. Pure unit verification of shouldPushIslandSnapshot
  const baseClient = { lastSig: "sig-1", lastTtlRem: 240, lastSentAt: 1_000_000 };
  // 12 seconds later (well past old 5s cutoff), TTL ticked down cleanly by 12s -> NO push!
  assert.equal(
    shouldPushIslandSnapshot(baseClient, { ttlRemainingSec: 228 }, "sig-1", { nowMs: 1_012_000 }),
    false,
    "Unchanged signature with <2s TTL drift must NOT force-push after >= 5s"
  );
  // 1s rounding jitter -> NO push
  assert.equal(
    shouldPushIslandSnapshot(baseClient, { ttlRemainingSec: 229 }, "sig-1", { nowMs: 1_012_000 }),
    false
  );
  // Drift >= 2s (e.g., cache refreshed back to 300s) -> PUSH!
  assert.equal(
    shouldPushIslandSnapshot(baseClient, { ttlRemainingSec: 300 }, "sig-1", { nowMs: 1_012_000 }),
    true,
    "TTL drift >= 2s must push"
  );
  // Expiry transition (>0 -> 0) -> PUSH!
  assert.equal(
    shouldPushIslandSnapshot(baseClient, { ttlRemainingSec: 0 }, "sig-1", { nowMs: 1_012_000 }),
    true,
    "TTL hitting 0 must push"
  );
  // Signature change or force:true -> PUSH!
  assert.equal(shouldPushIslandSnapshot(baseClient, { ttlRemainingSec: 228 }, "sig-2", { nowMs: 1_012_000 }), true);
  assert.equal(shouldPushIslandSnapshot(baseClient, { ttlRemainingSec: 228 }, "sig-1", { force: true, nowMs: 1_012_000 }), true);

  // 4b. Live ephemeral SSE server on port 0
  const tmpDir = makeTempDir("agy-v1209-sse-");
  const prevDbEnv = process.env.AGY_DART_DB_PATH;
  const prevAnnEnv = process.env.AGY_DART_ANNOTATIONS_DIR;
  let server = null;
  let sseReq = null;
  try {
    closeRuntimeStore();
    resetParsedDiagCache();
    process.env.AGY_DART_DB_PATH = path.join(tmpDir, "context.db");
    process.env.AGY_DART_ANNOTATIONS_DIR = path.join(tmpDir, "empty-ann");
    fs.mkdirSync(process.env.AGY_DART_ANNOTATIONS_DIR, { recursive: true });

    const token = "tok-v1209-sse";
    server = createStandaloneServer({
      csrfToken: token,
      islandPollMs: 60,
      watchdogOptions: { pollMs: 60_000 }
    });
    const { baseUrl } = await listenEphemeral(server);
    const parsedUrl = new URL(`${baseUrl}${ISLAND_STREAM_ROUTE}?autoFollow=0&conversationId=conv-sse-idle`);

    const events = [];
    const waiters = [];
    const waitForEvent = (pred, timeoutMs = 2000) => {
      const hit = events.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for SSE event (count=${events.length})`)), timeoutMs);
        waiters.push({
          pred,
          resolve: (ev) => {
            clearTimeout(timer);
            resolve(ev);
          }
        });
      });
    };

    await new Promise((resolve, reject) => {
      sseReq = http.request(
        {
          hostname: parsedUrl.hostname,
          port: parsedUrl.port,
          path: `${parsedUrl.pathname}${parsedUrl.search}`,
          method: "GET",
          headers: { "X-Agy-Dart-Token": token, Accept: "text/event-stream" }
        },
        (res) => {
          if (res.statusCode !== 200) {
            reject(new Error(`Unexpected SSE status ${res.statusCode}`));
            return;
          }
          let buf = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            buf += chunk;
            let idx;
            while ((idx = buf.indexOf("\n\n")) >= 0) {
              const block = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              const dataLines = block
                .split(/\r?\n/)
                .filter((l) => l.startsWith("data:"))
                .map((l) => l.slice(5).trimStart());
              if (dataLines.length === 0) continue;
              const parsed = JSON.parse(dataLines.join("\n"));
              events.push(parsed);
              for (let i = waiters.length - 1; i >= 0; i--) {
                if (waiters[i].pred(parsed)) {
                  waiters.splice(i, 1)[0].resolve(parsed);
                }
              }
            }
          });
          resolve();
        }
      );
      sseReq.on("error", () => {});
      sseReq.end();
    });

    await waitForEvent((e) => e.ok === true);
    assert.equal(events.length, 1);

    // Wait across ~5 poll cycles (320ms @ 60ms poll) with zero changes -> still 1 event!
    await new Promise((r) => setTimeout(r, 320));
    assert.equal(events.length, 1, "Unchanged SSE stream must not emit redundant snapshot pushes");

    // Trigger explicit UI mutation -> immediate push!
    const tMut = Date.now();
    await fetch(`${baseUrl}${POPOUT_ROUTE}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Agy-Dart-Token": token },
      body: JSON.stringify({ action: "setTheme", theme: "mocha", palette: "kairos" })
    });
    const mutEv = await waitForEvent((e) => e.status?.theme === "mocha" && e.status?.palette === "kairos");
    assert.equal(mutEv.status.palette, "kairos");
    assert.ok(Date.now() - tMut < 1000, "Mutation push must fire immediately without waiting for poll interval");
  } finally {
    try {
      sseReq?.destroy();
    } catch {}
    if (server?.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    closeRuntimeStore();
    resetParsedDiagCache();
    if (prevDbEnv === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDbEnv;
    if (prevAnnEnv === undefined) delete process.env.AGY_DART_ANNOTATIONS_DIR;
    else process.env.AGY_DART_ANNOTATIONS_DIR = prevAnnEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// ============================================================================
// 5. watchdog-summaries.js: healthy watcher 180s rescan, 15s fallback & 14d eviction
// ============================================================================

test("v1.20.9-5: createAnnotationViewObserver relaxes healthy watcher rescan to 180s, falls back to 15s on error, honors overrides & evicts >14d entries", () => {
  const tmpDir = makeTempDir("agy-v1209-ann-");
  const annDir = path.join(tmpDir, "annotations");
  fs.mkdirSync(annDir, { recursive: true });

  const writePb = (convId, { viewMs, mtimeMs }) => {
    const sec = Math.floor(viewMs / 1000);
    const nanos = (viewMs % 1000) * 1_000_000;
    const p = path.join(annDir, `${convId}.pbtxt`);
    fs.writeFileSync(p, `title:"${convId}" last_user_view_time:{seconds:${sec} nanos:${nanos}}\n`, "utf8");
    const t = new Date(mtimeMs);
    fs.utimesSync(p, t, t);
  };

  try {
    assert.equal(DEFAULT_ANNOTATION_FALLBACK_RESCAN_MS, 15_000);
    assert.equal(DEFAULT_ANNOTATION_HEALTHY_RESCAN_MS, 180_000);
    assert.equal(DEFAULT_ANNOTATION_CACHE_MAX_AGE_MS, 14 * 24 * 60 * 60 * 1000);

    const nowBase = Date.parse("2026-12-06T10:00:00Z");
    const DAY_MS = 24 * 60 * 60 * 1000;
    writePb("conv-recent", { viewMs: nowBase - DAY_MS, mtimeMs: nowBase - DAY_MS });
    writePb("conv-stale-20d", { viewMs: nowBase - 20 * DAY_MS, mtimeMs: nowBase - 20 * DAY_MS });

    // 5a. Healthy watcher relaxes rescan to 180_000ms and evicts >14d stale files
    let activeMockWatcher = null;
    const obsHealthy = createAnnotationViewObserver({
      annotationsDir: annDir,
      minCheckIntervalMs: 0,
      watchFn: () => {
        const em = new EventEmitter();
        em.close = () => {};
        activeMockWatcher = em;
        return em;
      }
    });

    const p0 = obsHealthy.poll({ nowMs: nowBase });
    assert.equal(p0?.conversationId, "conv-recent");
    assert.equal(obsHealthy.getStats().rescanCount, 1);
    assert.equal(obsHealthy.getStats().healthyWatchers, 1);
    assert.equal(obsHealthy.getStats().fileCacheSize, 1, "Stale >14d entry must not remain in fileCache");

    // Polls at +20s, +90s, +175s -> 0 extra full rescans while watcher is healthy!
    obsHealthy.poll({ prevConvId: "conv-recent", nowMs: nowBase + 20_000 });
    obsHealthy.poll({ prevConvId: "conv-recent", nowMs: nowBase + 90_000 });
    obsHealthy.poll({ prevConvId: "conv-recent", nowMs: nowBase + 175_000 });
    assert.equal(obsHealthy.getStats().rescanCount, 1, "Healthy watcher must skip 15s rescans until 180s");

    // Poll at +185s -> runs 1 reconciliation rescan
    obsHealthy.poll({ prevConvId: "conv-recent", nowMs: nowBase + 185_000 });
    assert.equal(obsHealthy.getStats().rescanCount, 2, "Healthy watcher must reconcile once >= 180s elapsed");

    // Advance +15 days -> previously cached conv-recent ages >14d and is evicted from fileCache
    obsHealthy.poll({ prevConvId: "conv-recent", nowMs: nowBase + 15 * DAY_MS });
    assert.equal(obsHealthy.getStats().fileCacheSize, 0, "Entry aging past 14 days must be evicted from fileCache");

    // Watcher error triggers fallback to 15s rescan interval
    activeMockWatcher.emit("error", new Error("simulated watcher failure"));
    let failWatches = true;
    obsHealthy.reset();

    const obsFallback = createAnnotationViewObserver({
      annotationsDir: annDir,
      minCheckIntervalMs: 0,
      watchFn: () => {
        if (failWatches) throw new Error("ENOENT/unsupported watch");
        const em = new EventEmitter();
        em.close = () => {};
        return em;
      }
    });
    obsFallback.poll({ nowMs: nowBase });
    assert.equal(obsFallback.getStats().rescanCount, 1);
    assert.equal(obsFallback.getStats().healthyWatchers, 0);
    obsFallback.poll({ nowMs: nowBase + 10_000 });
    assert.equal(obsFallback.getStats().rescanCount, 1, "Fallback must wait until 15s");
    obsFallback.poll({ nowMs: nowBase + 16_000 });
    assert.equal(obsFallback.getStats().rescanCount, 2, "Unavailable watcher must fall back to 15s rescan");
    obsFallback.reset();

    // 5b. Explicit fullRescanIntervalMs override is honored even with a healthy watcher
    const obsOverride = createAnnotationViewObserver({
      annotationsDir: annDir,
      minCheckIntervalMs: 0,
      fullRescanIntervalMs: 5_000,
      watchFn: () => {
        const em = new EventEmitter();
        em.close = () => {};
        return em;
      }
    });
    obsOverride.poll({ nowMs: nowBase });
    assert.equal(obsOverride.getStats().rescanCount, 1);
    obsOverride.poll({ nowMs: nowBase + 6_000 });
    assert.equal(obsOverride.getStats().rescanCount, 2, "Explicit fullRescanIntervalMs must override 180s healthy default");
    obsOverride.reset();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// ============================================================================
// 6. safety-monitor-audit.js: no empty buckets, sparse persistence, legacy hydration & write debounce
// ============================================================================

test("v1.20.9-6: safety-monitor-audit omits empty buckets, serializes sparsely, hydrates legacy files & debounces cursor-only writes", () => {
  const tmpDir = makeTempDir("agy-v1209-safety-sparse-");
  try {
    resetSafetyAuditCache();
    assert.equal(CURSOR_ONLY_FLUSH_INTERVAL_MS, 120_000);
    assert.equal(CURSOR_ONLY_FLUSH_BYTES, 65_536);

    const nowMs = new Date(2026, 11, 6, 12, 0, 0, 0).getTime();
    const tsNoop = formatGlogTs(nowMs - 60_000);

    // 6a. No-op lines ([Sonar], SKIPPED, LLM Monitor start/response, non-safety 429) fabricate 0 buckets
    const noopParsed = parseSafetyLogLines(
      [
        `I${tsNoop} 100 sonar.go:10] [Sonar] Resolved active tags: [tag_a tag_b] (detected surface: "ide")`,
        `I${tsNoop} 101 runner.go:957] Monitor sir_flash_lite SKIPPED`,
        `I${tsNoop} 102 llm_monitor.go:349] LLM Monitor sir_flash_lite: Starting evaluation`,
        `I${tsNoop} 102 llm_monitor.go:750] LLM Monitor sir_flash_lite: LLM response received, length: 12`,
        `W${tsNoop} 103 http_client.go:55] HTTP 429 Too Many Requests from external npm registry`
      ],
      { nowMs, fileMtimeMs: nowMs }
    );
    assert.equal(
      Object.keys(noopParsed.buckets).length,
      0,
      `No-op lines must fabricate 0 minute buckets, got ${Object.keys(noopParsed.buckets).length}`
    );
    assert.deepEqual(noopParsed.sonarTags, ["tag_a", "tag_b"]);

    // 6b. Sparse disk serialization + legacy full-schema hydration
    const legacyStatePath = path.join(tmpDir, "legacy-state.json");
    const minKey = String(Math.floor((nowMs - 120_000) / 60_000));
    const emptyMinKey = String(Math.floor((nowMs - 180_000) / 60_000));
    const legacyPayload = {
      version: 1,
      updatedAtMs: nowMs - 60_000,
      restartTruncationsDetected: 0,
      files: {},
      buckets: {
        [emptyMinKey]: {
          stage1Total: 0, stage1Allowed: 0, stage1Triggered: 0,
          precheckCalls: 0, precheckTriggeredTrue: 0, precheckTriggeredFalse: 0,
          precheckCharsTotal: 0, precheckCharsMax: 0, precheckDurationMs: 0,
          heavyCalls: 0, heavyTriggeredTrue: 0, heavyTriggeredFalse: 0,
          heavyCharsTotal: 0, heavyCharsMax: 0, heavyLargeCount: 0, heavyDurationMs: 0,
          rateLimit429Count: 0, fallbackEscalationCount: 0,
          streamMain: 0, streamPrecheck: 0, streamHeavy: 0,
          reasons: {}
        },
        [minKey]: {
          stage1Total: 2, stage1Allowed: 1, stage1Triggered: 1,
          precheckCalls: 1, precheckTriggeredTrue: 0, precheckTriggeredFalse: 1,
          precheckCharsTotal: 0, precheckCharsMax: 0, precheckDurationMs: 0,
          heavyCalls: 0, heavyTriggeredTrue: 0, heavyTriggeredFalse: 0,
          heavyCharsTotal: 0, heavyCharsMax: 0, heavyLargeCount: 0, heavyDurationMs: 0,
          rateLimit429Count: 0, fallbackEscalationCount: 0,
          streamMain: 0, streamPrecheck: 0, streamHeavy: 0,
          reasons: { unknown_command: 1 }
        }
      },
      recentHeavyEvents: [],
      sonarTags: []
    };
    fs.writeFileSync(legacyStatePath, JSON.stringify(legacyPayload), "utf8");

    const eventLog = path.join(tmpDir, "events.log");
    const tsEv = formatGlogTs(nowMs - 30_000);
    fs.writeFileSync(
      eventLog,
      `I${tsEv} 201 llm_monitor.go:712] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)\n`,
      "utf8"
    );
    fs.utimesSync(eventLog, nowMs / 1000, nowMs / 1000);

    const hydratedRep = auditSafetyMonitor({
      logPaths: [eventLog],
      disableDefaultDiscovery: true,
      statePath: legacyStatePath,
      nowMs
    });
    assert.equal(hydratedRep.window.stage1Total, 2, "Legacy full-schema bucket must hydrate cleanly");
    assert.equal(hydratedRep.window.precheckCount, 2, "New event must accumulate cleanly onto legacy state");

    const persistedRaw = JSON.parse(fs.readFileSync(legacyStatePath, "utf8"));
    assert.equal(persistedRaw.buckets[emptyMinKey], undefined, "All-zero legacy bucket must be pruned on sparse save");
    const savedMin = persistedRaw.buckets[minKey];
    assert.equal(savedMin.stage1Total, 2);
    assert.equal("heavyCalls" in savedMin, false, "Zero-value keys must be omitted in sparse serialization");
    assert.equal("rateLimit429Count" in savedMin, false, "Zero-value keys must be omitted in sparse serialization");

    // Re-loading the newly written sparse file from cold cache hydrates missing keys to 0 cleanly
    resetSafetyAuditCache();
    const reloadedRep = auditSafetyMonitor({
      logPaths: [eventLog],
      disableDefaultDiscovery: true,
      statePath: legacyStatePath,
      nowMs: nowMs + 1000
    });
    assert.equal(reloadedRep.window.stage1Total, 2);
    assert.equal(reloadedRep.window.precheckCount, 2);
    assert.equal(reloadedRep.window.heavyReviewCount, 0);
    assert.equal(reloadedRep.window.rateLimit429Count, 0);

    // 6c. Cursor-only disk persistence debounce (120s / 64 KiB / forceFlush / real event / truncation)
    resetSafetyAuditCache();
    const debounceLog = path.join(tmpDir, "debounce.log");
    const debounceStatePath = path.join(tmpDir, "debounce-state.json");
    const noiseLine = `I${formatGlogTs(nowMs)} 301 cascade.go:10] ordinary diagnostic noise line without safety events\n`;
    const noise2k = noiseLine.repeat(24); // ~2.2 KB

    let stateWrites = 0;
    const origWriteFileSync = fs.writeFileSync;
    fs.writeFileSync = function spyWrite(p, ...rest) {
      if (String(p).startsWith(debounceStatePath)) stateWrites += 1;
      return origWriteFileSync.call(fs, p, ...rest);
    };
    try {
      origWriteFileSync.call(fs, debounceLog, noise2k, "utf8");
      fs.utimesSync(debounceLog, nowMs / 1000, nowMs / 1000);

      // T+0: 2.2 KB noise only -> debounced in memory (0 disk writes!)
      const d1 = auditSafetyMonitor({
        logPaths: [debounceLog],
        disableDefaultDiscovery: true,
        statePath: debounceStatePath,
        nowMs
      });
      assert.ok(d1.sources.bytesScanned > 1500);
      assert.equal(stateWrites, 0, "Small cursor-only noise scan must debounce disk write");
      assert.equal(fs.existsSync(debounceStatePath), false);

      // T+2s unchanged -> hits in-memory debounced cursor cache (0 bytes scanned, 0 disk writes!)
      const d1Hit = auditSafetyMonitor({
        logPaths: [debounceLog],
        disableDefaultDiscovery: true,
        statePath: debounceStatePath,
        nowMs: nowMs + 2_000
      });
      assert.equal(d1Hit.sources.cacheHits, 1);
      assert.equal(d1Hit.sources.bytesScanned, 0);
      assert.equal(stateWrites, 0);

      // T+10s +2.2 KB more noise (< 64 KiB, < 120s) -> still 0 disk writes
      fs.appendFileSync(debounceLog, noise2k, "utf8");
      fs.utimesSync(debounceLog, (nowMs + 10_000) / 1000, (nowMs + 10_000) / 1000);
      auditSafetyMonitor({
        logPaths: [debounceLog],
        disableDefaultDiscovery: true,
        statePath: debounceStatePath,
        nowMs: nowMs + 10_000
      });
      assert.equal(stateWrites, 0, "Cursor-only delta <64KiB and <120s must remain debounced");

      // T+15s +70 KB noise (>= 65,536 B threshold) -> flushes immediately!
      fs.appendFileSync(debounceLog, noiseLine.repeat(760), "utf8");
      fs.utimesSync(debounceLog, (nowMs + 15_000) / 1000, (nowMs + 15_000) / 1000);
      auditSafetyMonitor({
        logPaths: [debounceLog],
        disableDefaultDiscovery: true,
        statePath: debounceStatePath,
        nowMs: nowMs + 15_000
      });
      assert.equal(stateWrites, 1, "Accumulated cursor delta >= 64 KiB must flush to disk");
      assert.equal(fs.existsSync(debounceStatePath), true);

      // T+20s +2.2 KB noise -> debounced again (still 1 write)
      fs.appendFileSync(debounceLog, noise2k, "utf8");
      fs.utimesSync(debounceLog, (nowMs + 20_000) / 1000, (nowMs + 20_000) / 1000);
      auditSafetyMonitor({
        logPaths: [debounceLog],
        disableDefaultDiscovery: true,
        statePath: debounceStatePath,
        nowMs: nowMs + 20_000
      });
      assert.equal(stateWrites, 1);

      // T+140s (>= 120s since T+15s flush) +noise -> flushes on interval!
      fs.appendFileSync(debounceLog, noiseLine, "utf8");
      fs.utimesSync(debounceLog, (nowMs + 140_000) / 1000, (nowMs + 140_000) / 1000);
      auditSafetyMonitor({
        logPaths: [debounceLog],
        disableDefaultDiscovery: true,
        statePath: debounceStatePath,
        nowMs: nowMs + 140_000
      });
      assert.equal(stateWrites, 2, "Elapsed >= 120s since last save must flush cursor");

      // T+145s +noise (debounced), then explicit forceFlush:true -> flushes immediately!
      fs.appendFileSync(debounceLog, noise2k, "utf8");
      fs.utimesSync(debounceLog, (nowMs + 145_000) / 1000, (nowMs + 145_000) / 1000);
      auditSafetyMonitor({
        logPaths: [debounceLog],
        disableDefaultDiscovery: true,
        statePath: debounceStatePath,
        nowMs: nowMs + 145_000
      });
      assert.equal(stateWrites, 2);
      auditSafetyMonitor({
        logPaths: [debounceLog],
        disableDefaultDiscovery: true,
        statePath: debounceStatePath,
        nowMs: nowMs + 146_000,
        forceFlush: true
      });
      assert.equal(stateWrites, 3, "forceFlush:true must flush pending dirty cursor immediately");

      // T+150s real safety event -> flushes immediately!
      const tsReal = formatGlogTs(nowMs + 150_000);
      fs.appendFileSync(
        debounceLog,
        `I${tsReal} 302 llm_monitor.go:712] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)\n`,
        "utf8"
      );
      fs.utimesSync(debounceLog, (nowMs + 150_000) / 1000, (nowMs + 150_000) / 1000);
      const dReal = auditSafetyMonitor({
        logPaths: [debounceLog],
        disableDefaultDiscovery: true,
        statePath: debounceStatePath,
        nowMs: nowMs + 150_000
      });
      assert.equal(dReal.window.precheckCount, 1);
      assert.equal(stateWrites, 4, "Real safety event must flush immediately");

      // T+155s log truncation -> flushes immediately!
      origWriteFileSync.call(fs, debounceLog, noiseLine, "utf8");
      fs.utimesSync(debounceLog, (nowMs + 155_000) / 1000, (nowMs + 155_000) / 1000);
      const dTrunc = auditSafetyMonitor({
        logPaths: [debounceLog],
        disableDefaultDiscovery: true,
        statePath: debounceStatePath,
        nowMs: nowMs + 155_000
      });
      assert.equal(dTrunc.sources.restartTruncationsDetected, 1);
      assert.equal(stateWrites, 5, "Log truncation/rotation must flush immediately");
    } finally {
      fs.writeFileSync = origWriteFileSync;
    }
  } finally {
    resetSafetyAuditCache();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
