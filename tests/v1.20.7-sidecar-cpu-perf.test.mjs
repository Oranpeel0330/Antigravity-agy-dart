import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { getConfigStatCount, resetConfigCache } from "../context/lib/config.js";
import { discoverSafetyLogSources } from "../context/lib/safety-monitor-audit.js";
import { redactSecrets } from "../context/lib/security.js";
import { ContextModeStore } from "../context/lib/store.js";
import {
  listWatchdogLeases,
  normalizeWatchdogLease,
  sanitizeWatchdogText,
  WATCHDOG_PHASES,
  WatchdogMonitor,
  writeWatchdogLease
} from "../context/lib/watchdog.js";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

// ============================================================================
// 1. Bug #1a: redactSecrets regex reuse + extraPatterns WeakMap + batch config stat
// ============================================================================

test("v1.20.7-1: redactSecrets reuses precompiled regexes cleanly and listWatchdogLeases checks config once per batch", () => {
  const tmpDir = makeTempDir("agy-v1207-redact-");
  const prevConfigPath = process.env.AGY_DART_CONFIG_PATH;
  const cfgPath = path.join(tmpDir, "config.json");
  fs.writeFileSync(cfgPath, JSON.stringify({ secretRedaction: true }), "utf8");
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  resetConfigCache();

  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  try {
    // 1a. Repeated calls with built-in global regexes must have zero lastIndex residue
    const sample1 = "first sk-ant-1234567890abcdefghij1234 and second sk-ant-zzzzzzzzzzzzzzzzzzzz9999";
    const sample2 = "ghp_1234567890abcdefghijklmnopqrstuvwxyz token plus AIzaSyA123456789012345678901234567890";
    for (let i = 0; i < 5; i++) {
      const r1 = redactSecrets(sample1);
      assert.equal(r1.redactedCount, 2, `call #${i} must redact both Anthropic keys`);
      assert.equal(r1.text.includes("sk-ant-"), false);
      assert.deepEqual(r1.matchedKinds, ["ANTHROPIC_KEY"]);

      const r2 = redactSecrets(sample2);
      assert.equal(r2.redactedCount, 2, `call #${i} must redact both GitHub & Google tokens`);
      assert.equal(r2.text.includes("ghp_"), false);
      assert.equal(r2.text.includes("AIza"), false);
    }

    // 1b. Non-global extraPatterns must redact all matches across calls without mutating caller RegExp
    const callerRe = /MYSECRET-[0-9]{4}/;
    assert.equal(callerRe.flags.includes("g"), false);
    const extraPatterns = [{ kind: "CUSTOM_MYSECRET", re: callerRe, replace: () => "[REDACTED:MY]" }];
    for (let i = 0; i < 3; i++) {
      const r = redactSecrets("a=MYSECRET-1111 b=MYSECRET-2222", { extraPatterns, enabled: true });
      assert.equal(r.text, "a=[REDACTED:MY] b=[REDACTED:MY]");
      assert.equal(r.redactedCount, 2);
      assert.deepEqual(r.matchedKinds, ["CUSTOM_MYSECRET"]);
      assert.equal(callerRe.flags.includes("g"), false, "Caller RegExp flags must not be mutated");
      assert.equal(callerRe.lastIndex, 0, "Caller RegExp lastIndex must not be mutated");
    }

    // 1c. options.enabled skips config stat lookup completely
    const statsBeforeOpts = getConfigStatCount();
    const skipped = redactSecrets("sk-ant-1234567890abcdefghij1234", { enabled: false });
    assert.equal(skipped.redactedCount, 0);
    assert.equal(skipped.text.includes("sk-ant-"), true);
    const forcedByEnabled = redactSecrets("sk-ant-1234567890abcdefghij1234", { enabled: true });
    assert.equal(forcedByEnabled.redactedCount, 1);
    assert.equal(getConfigStatCount() - statsBeforeOpts, 0, "options.enabled must avoid config stat lookups");

    // 1d. sanitizeWatchdogText("") short-circuits with 0 config stats
    const statsBeforeEmpty = getConfigStatCount();
    assert.equal(sanitizeWatchdogText("", 200), "");
    assert.equal(sanitizeWatchdogText(null, 200), "");
    assert.equal(getConfigStatCount() - statsBeforeEmpty, 0, "Empty sanitizeWatchdogText must do 0 config stats");

    // 1e. Direct normalizeWatchdogLease checks config at most once even with 5 text fields + pendingSlowCalls
    const statsBeforeNorm = getConfigStatCount();
    const normSingle = normalizeWatchdogLease({
      conversationId: "conv-single",
      phase: WATCHDOG_PHASES.TOOL_RUNNING,
      lastUserInput: "key sk-ant-1234567890abcdefghij1234",
      activeTool: "run_command",
      activeToolKind: "sync_cmd",
      activeToolCallId: "call-1",
      activeToolSummary: "npm test",
      pendingSlowCalls: [
        {
          id: "call-1",
          activeTool: "run_command",
          activeToolKind: "sync_cmd",
          activeToolSummary: "token ghp_1234567890abcdefghijklmnopqrstuvwxyz",
          phaseChangedTs: 1_700_000_000_000
        }
      ],
      workspaceLabel: "agy-dart",
      convTitle: "Fix CPU",
      stopReason: "END_TURN",
      updatedTs: 1_700_000_000_000
    });
    assert.equal(getConfigStatCount() - statsBeforeNorm, 1, "Single normalizeWatchdogLease must stat config once");
    assert.equal(normSingle.lastUserInput.includes("sk-ant-"), false);
    assert.equal(normSingle.pendingSlowCalls[0].activeToolSummary.includes("ghp_"), false);

    // 1f. Batch listWatchdogLeases across 60 populated leases must stat config at most once total
    const now = Date.parse("2026-12-06T06:00:00Z");
    for (let i = 0; i < 60; i++) {
      const id = `conv-batch-${String(i).padStart(3, "0")}`;
      store.setMeta(
        `watchdog_lease:${id}`,
        JSON.stringify({
          conversationId: id,
          phase: WATCHDOG_PHASES.IDLE,
          lastUserInput: i === 0 ? "secret sk-ant-1234567890abcdefghij1234" : `prompt ${i}`,
          activeToolSummary: `summary ${i}`,
          workspaceLabel: "agy-dart",
          convTitle: `Title ${i}`,
          stopReason: "NO_TOOL_CALL",
          updatedTs: now - i * 1000
        })
      );
    }

    const statsBeforeBatch = getConfigStatCount();
    const leases = listWatchdogLeases(store);
    const batchStatDelta = getConfigStatCount() - statsBeforeBatch;
    assert.equal(leases.length, 60);
    assert.ok(batchStatDelta <= 1, `Batch listWatchdogLeases(60) must stat config <= 1 time, got ${batchStatDelta}`);
    assert.equal(leases[0].lastUserInput.includes("sk-ant-"), false, "Secrets inside batch leases must still be redacted");

    // Fallback path (store without listMetaByPrefix) must also work via index range query
    const statsBeforeFallback = getConfigStatCount();
    const fallbackLeases = listWatchdogLeases({ db: store.db });
    assert.equal(fallbackLeases.length, 60);
    assert.ok(getConfigStatCount() - statsBeforeFallback <= 1);
  } finally {
    store.close();
    if (prevConfigPath === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevConfigPath;
    resetConfigCache();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// ============================================================================
// 2. Bug #1b: listMetaByPrefix / deleteMetaByPrefix exact prefix + index SEARCH
// ============================================================================

test("v1.20.7-2: listMetaByPrefix & deleteMetaByPrefix enforce exact prefix boundaries and hit primary-key index", () => {
  const tmpDir = makeTempDir("agy-v1207-meta-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  try {
    store.setMeta("watchdog_lease:a", "1");
    store.setMeta("watchdog_lease:b", "2");
    store.setMeta("watchdog_lease;boundary", "3");
    store.setMeta("WATCHDOG_LEASE:upper", "4");
    store.setMeta("foo%bar", "5");
    store.setMeta("fooXbar", "6");
    store.setMeta("foo_bar", "7");
    store.setMeta("fooYbar", "8");
    store.setMeta("中文:one", "9");
    store.setMeta("中文:two", "10");
    store.setMeta("中A:other", "11");

    // Exact ASCII prefix with colon boundary and case sensitivity
    assert.deepEqual(
      store.listMetaByPrefix("watchdog_lease:").map((r) => r.key),
      ["watchdog_lease:a", "watchdog_lease:b"]
    );
    // Literal `%` and `_` must not act as SQL wildcards
    assert.deepEqual(
      store.listMetaByPrefix("foo%").map((r) => r.key),
      ["foo%bar"]
    );
    assert.deepEqual(
      store.listMetaByPrefix("foo_").map((r) => r.key),
      ["foo_bar"]
    );
    // Non-ASCII terminal char fallback
    assert.deepEqual(
      store.listMetaByPrefix("中文").map((r) => r.key),
      ["中文:one", "中文:two"]
    );

    // Verify SQLite EXPLAIN QUERY PLAN uses primary-key index SEARCH (never full table SCAN)
    const upper = store._getMetaAsciiPrefixUpperBound("watchdog_lease:");
    assert.equal(upper, "watchdog_lease;");
    const plan = store.db
      .prepare("EXPLAIN QUERY PLAN SELECT key, value FROM meta WHERE key >= ? AND key < ? ORDER BY key ASC")
      .all("watchdog_lease:", upper);
    const planText = plan.map((r) => String(r.detail || "")).join(" | ");
    assert.match(planText, /SEARCH\s+meta\s+USING\s+(?:INDEX|PRIMARY KEY)/i, `Expected index SEARCH, got: ${planText}`);
    assert.equal(/\bSCAN\s+meta\b/i.test(planText), false, `Must not full-scan meta: ${planText}`);

    // deleteMetaByPrefix exact ASCII and non-ASCII
    assert.equal(store.deleteMetaByPrefix("foo%"), 1);
    assert.equal(store.getMeta("foo%bar", null), null);
    assert.equal(store.getMeta("fooXbar", null), "6");

    assert.equal(store.deleteMetaByPrefix("watchdog_lease:"), 2);
    assert.equal(store.getMeta("watchdog_lease;boundary", null), "3");
    assert.equal(store.getMeta("WATCHDOG_LEASE:upper", null), "4");

    assert.equal(store.deleteMetaByPrefix("中文"), 2);
    assert.equal(store.getMeta("中A:other", null), "11");
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// ============================================================================
// 3. Bug #2: discoverSafetyLogSources bounded lstatSync + small-dir mtime order
// ============================================================================

test("v1.20.7-3: discoverSafetyLogSources caps lstatSync on huge cli_logs_dir while preserving small-dir mtime ordering", () => {
  const tmpDir = makeTempDir("agy-v1207-safety-");
  const origLstatSync = fs.lstatSync;
  try {
    const nowMs = Date.parse("2026-12-06T06:00:00Z");

    // 3a. Large cli_logs_dir (320 timestamped cli-*.log + noise files)
    const bigHome = path.join(tmpDir, "big-home");
    const bigAppData = path.join(tmpDir, "big-appdata");
    const cliLogDir = path.join(bigHome, ".gemini", "antigravity-cli", "log");
    fs.mkdirSync(cliLogDir, { recursive: true });
    fs.mkdirSync(path.join(bigAppData, "Antigravity", "logs"), { recursive: true });

    const createdNames = [];
    for (let i = 0; i < 320; i++) {
      const hour = String(Math.floor(i / 60)).padStart(2, "0");
      const min = String(i % 60).padStart(2, "0");
      const name = `cli-20261206_${hour}${min}00.log`;
      createdNames.push(name);
      const full = path.join(cliLogDir, name);
      fs.writeFileSync(full, "log\n", "utf8");
      const mtimeSec = (nowMs - (320 - i) * 1000) / 1000;
      fs.utimesSync(full, mtimeSec, mtimeSec);
    }
    // Duplicate cli.log and non-matching files that must be skipped
    fs.writeFileSync(path.join(bigHome, ".gemini", "antigravity-cli", "cli.log"), "dup\n", "utf8");
    fs.writeFileSync(path.join(cliLogDir, "main.log"), "skip\n", "utf8");
    fs.writeFileSync(path.join(cliLogDir, "random.log"), "skip\n", "utf8");

    let lstatCalls = 0;
    fs.lstatSync = function spyLstat(...args) {
      lstatCalls += 1;
      return origLstatSync.apply(fs, args);
    };

    const bigRes = discoverSafetyLogSources({
      platform: "win32",
      homeDir: bigHome,
      env: { USERPROFILE: bigHome, APPDATA: bigAppData },
      nowMs,
      maxFiles: 24
    });

    assert.equal(bigRes.files.length, 24);
    const expectedNewest24 = createdNames.slice(-24).reverse();
    assert.deepEqual(
      bigRes.files.map((f) => path.basename(f.path)),
      expectedNewest24,
      "Must return the 24 newest cli-*.log files"
    );
    assert.ok(
      lstatCalls <= 115,
      `Expected bounded lstatSync calls (<= 115) for 320 cli logs, got ${lstatCalls}`
    );

    // 3b. Small cli_logs_dir (<= 96 files) must still honor true mtimeMs even when filename timestamp is older
    const smallHome = path.join(tmpDir, "small-home");
    const smallCliDir = path.join(smallHome, ".gemini", "antigravity-cli", "log");
    fs.mkdirSync(smallCliDir, { recursive: true });
    const oldNameNewMtime = path.join(smallCliDir, "cli-20261101_000000.log");
    const newNameOldMtime = path.join(smallCliDir, "cli-20261206_055900.log");
    fs.writeFileSync(oldNameNewMtime, "fresh-mtime\n", "utf8");
    fs.writeFileSync(newNameOldMtime, "older-mtime\n", "utf8");
    fs.utimesSync(oldNameNewMtime, nowMs / 1000, nowMs / 1000);
    fs.utimesSync(newNameOldMtime, (nowMs - 3600_000) / 1000, (nowMs - 3600_000) / 1000);

    lstatCalls = 0;
    const smallRes = discoverSafetyLogSources({
      platform: "win32",
      homeDir: smallHome,
      env: { USERPROFILE: smallHome, APPDATA: path.join(tmpDir, "small-appdata") },
      nowMs,
      maxFiles: 24
    });
    assert.deepEqual(
      smallRes.files.map((f) => path.basename(f.path)),
      ["cli-20261101_000000.log", "cli-20261206_055900.log"],
      "Small cli_logs_dir must preserve true mtimeMs descending order"
    );
    assert.ok(lstatCalls <= 15, `Small dir should avoid duplicate lstatSync, got ${lstatCalls}`);
  } finally {
    fs.lstatSync = origLstatSync;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// ============================================================================
// 4. Bug #3: WatchdogMonitor tiered _convApiCache TTL + wakeup + negative cache
// ============================================================================

test("v1.20.7-4: WatchdogMonitor applies tiered _convApiCache TTLs, wakeup reset, and F-31 negative cache contract", async () => {
  const tmpDir = makeTempDir("agy-v1207-wd-ttl-");
  const prevConfigPath = process.env.AGY_DART_CONFIG_PATH;
  const cfgPath = path.join(tmpDir, "config.json");
  fs.writeFileSync(cfgPath, JSON.stringify({ stallWatchdog: true }), "utf8");
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  resetConfigCache();

  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "context.db") });
  try {
    let nowMs = Date.parse("2026-12-06T06:00:00Z");
    let monoNs = 1_000_000_000_000n;
    const apiCounts = new Map();
    const apiResponses = new Map();

    const bump = (id) => apiCounts.set(id, (apiCounts.get(id) || 0) + 1);
    const getCount = (id) => apiCounts.get(id) || 0;

    const monitor = new WatchdogMonitor({
      getStore: () => store,
      getConfig: () => ({ stallWatchdog: true, ttlKeepalive: false, ttlDesktopNotify: false }),
      nowFn: () => nowMs,
      monoNsFn: () => monoNs,
      notifyFn: () => ({ dispatched: false }),
      lookupSummaryFn: () => ({ found: false, archived: false, isSubagent: false }),
      fetchConversationFn: async (cid) => {
        bump(cid);
        const factory = apiResponses.get(cid);
        return typeof factory === "function"
          ? factory()
          : { ok: true, found: true, id: cid, archived: false, isSubagent: false };
      }
    });
    monitor._startupCleaned = true;

    const advance = (ms) => {
      nowMs += ms;
      monoNs += BigInt(ms) * 1_000_000n;
    };

    // Seed leases spanning all tiers:
    // A. Stale IDLE (15 min old) -> 120s positive TTL
    writeWatchdogLease(store, {
      conversationId: "conv-stale-idle",
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: nowMs - 15 * 60_000,
      phaseChangedTs: nowMs - 15 * 60_000,
      idleAnchorTs: nowMs - 15 * 60_000
    });
    // B. Old IDLE (90 min old) -> 600s positive TTL; later wakes up to LLM_INFLIGHT
    writeWatchdogLease(store, {
      conversationId: "conv-old-idle-wake",
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: nowMs - 90 * 60_000,
      phaseChangedTs: nowMs - 90 * 60_000,
      idleAnchorTs: nowMs - 90 * 60_000
    });
    // C. Archived conversation (recent IDLE) -> 300s stable TTL
    apiResponses.set("conv-archived", () => ({
      ok: true,
      found: true,
      id: "conv-archived",
      archived: true,
      isSubagent: false
    }));
    writeWatchdogLease(store, {
      conversationId: "conv-archived",
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: nowMs - 60_000,
      phaseChangedTs: nowMs - 60_000,
      idleAnchorTs: nowMs - 60_000
    });
    // D. Recent IDLE (4.5 min old) failing API -> 10s negative TTL (F-31 contract)
    apiResponses.set("conv-recent-neg", () => ({ ok: false, error: "timeout" }));
    writeWatchdogLease(store, {
      conversationId: "conv-recent-neg",
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: nowMs - 270_000,
      phaseChangedTs: nowMs - 270_000,
      idleAnchorTs: nowMs - 270_000
    });
    // E. Stale IDLE (15 min old) failing API -> 120s negative TTL
    apiResponses.set("conv-stale-neg", () => ({ ok: false, error: "timeout" }));
    writeWatchdogLease(store, {
      conversationId: "conv-stale-neg",
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: nowMs - 15 * 60_000,
      phaseChangedTs: nowMs - 15 * 60_000,
      idleAnchorTs: nowMs - 15 * 60_000
    });

    // Initial tick populates all 5 caches once
    monitor.tick();
    await flushMicrotasks();
    assert.equal(getCount("conv-stale-idle"), 1);
    assert.equal(getCount("conv-old-idle-wake"), 1);
    assert.equal(getCount("conv-archived"), 1);
    assert.equal(getCount("conv-recent-neg"), 1);
    assert.equal(getCount("conv-stale-neg"), 1);

    // Advance 11s: ONLY recent IDLE negative cache (10s TTL) should expire & retry
    advance(11_000);
    monitor.tick();
    await flushMicrotasks();
    assert.equal(getCount("conv-recent-neg"), 2, "Recent IDLE (<10 min) negative cache must expire after 10s");
    assert.equal(getCount("conv-stale-neg"), 1, "Stale IDLE (>=10 min) negative cache must hold for 120s");
    assert.equal(getCount("conv-stale-idle"), 1, "Stale IDLE (5-60 min) must hold for 120s");
    assert.equal(getCount("conv-old-idle-wake"), 1, "Old IDLE (>=60 min) must hold for 600s");
    assert.equal(getCount("conv-archived"), 1, "Archived conversation must hold for 300s");

    // Advance +9s (total 20s >= 15s) and wake up conv-old-idle-wake to LLM_INFLIGHT -> immediate wakeup refresh!
    advance(9_000);
    writeWatchdogLease(store, {
      conversationId: "conv-old-idle-wake",
      phase: WATCHDOG_PHASES.LLM_INFLIGHT,
      subphase: "thinking",
      startedTs: nowMs,
      phaseChangedTs: nowMs,
      updatedTs: nowMs,
      lastHeartbeatTs: nowMs
    });
    monitor.tick();
    await flushMicrotasks();
    assert.equal(
      getCount("conv-old-idle-wake"),
      2,
      "Waking an old IDLE lease to LLM_INFLIGHT must immediately restore 15s polling"
    );
    // Others still within their extended TTLs (total elapsed = 20s)
    assert.equal(getCount("conv-stale-idle"), 1);
    assert.equal(getCount("conv-stale-neg"), 1);
    assert.equal(getCount("conv-archived"), 1);

    // Put conv-old-idle-wake back to old IDLE for clean subsequent assertions and verify 2m / 5m boundaries
    writeWatchdogLease(store, {
      conversationId: "conv-old-idle-wake",
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      updatedTs: nowMs - 90 * 60_000,
      phaseChangedTs: nowMs - 90 * 60_000,
      idleAnchorTs: nowMs - 90 * 60_000
    });
    // Advance +95s (total 115s < 120s): stale IDLE and archived still cached
    advance(95_000);
    monitor.tick();
    await flushMicrotasks();
    assert.equal(getCount("conv-stale-idle"), 1, "Stale IDLE must not refetch before 120s");
    assert.equal(getCount("conv-stale-neg"), 1, "Stale IDLE negative cache must not refetch before 120s");
    assert.equal(getCount("conv-archived"), 1, "Archived must not refetch before 300s");

    // Advance +10s (total 125s >= 120s): stale IDLE positive & negative expire, archived still cached (< 300s)
    advance(10_000);
    monitor.tick();
    await flushMicrotasks();
    assert.equal(getCount("conv-stale-idle"), 2, "Stale IDLE must refresh after 120s");
    assert.equal(getCount("conv-stale-neg"), 2, "Stale IDLE negative cache must refresh after 120s");
    assert.equal(getCount("conv-archived"), 1, "Archived must stay cached at 125s (< 300s)");

    // Advance +180s (total 305s >= 300s): archived expires and refreshes
    advance(180_000);
    monitor.tick();
    await flushMicrotasks();
    assert.equal(getCount("conv-archived"), 2, "Archived must refresh after 300s");

    // Confirmed non-Battle subagent gets 300s TTL, while force: true unconditionally penetrates cache
    apiResponses.set("conv-confirmed-sub", () => ({
      ok: true,
      found: true,
      id: "conv-confirmed-sub",
      parentConversationId: "conv-parent-root",
      isSubagent: true,
      archived: false
    }));
    await monitor.syncConversationApiStatus("conv-confirmed-sub", { store });
    assert.equal(getCount("conv-confirmed-sub"), 1);
    advance(60_000);
    await monitor.syncConversationApiStatus("conv-confirmed-sub", { store });
    assert.equal(getCount("conv-confirmed-sub"), 1, "Confirmed non-Battle subagent must stay cached for 300s");
    await monitor.syncConversationApiStatus("conv-confirmed-sub", { store, force: true });
    assert.equal(getCount("conv-confirmed-sub"), 2, "force: true must bypass cache unconditionally");
  } finally {
    store.close();
    if (prevConfigPath === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevConfigPath;
    resetConfigCache();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
