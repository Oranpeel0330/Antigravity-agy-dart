import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CONFIG_DEFAULTS, getConfigSnapshot, resetConfigCache } from "../context/lib/config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PRE_HOOK_PATH = path.join(ROOT, "hooks", "pre-tool-use.mjs");

// Explicit non-numeric null-default keys so any newly added nullable numeric key
// immediately fails the exhaustiveness guard below until registered in NUMERIC_ZERO_CONTRACTS.
const NON_NUMERIC_NULL_KEYS = Object.freeze([
  "dbPath",
  "defaultCwd",
  "compileCacheDir",
  "watermarkDesktopNotify",
  "safetyStatePath",
  "memoryDir"
]);

/**
 * Exhaustive zero-value semantic contract table for every numeric key in CONFIG_DEFAULTS
 * (all number-default keys + all null-default numeric keys).
 *
 * Categories:
 * - "zero"     : 0 is a first-class meaningful value (disable threshold / adaptive mode); source = env | config
 * - "clamp"    : 0 is accepted by parseNonNegativeInt then clamped to lower bound; source = env | config
 * - "fallback" : 0 is rejected by parsePositiveInt/parsePositiveNumber/parseRatio; falls back to default, source = "default"
 */
const NUMERIC_ZERO_CONTRACTS = Object.freeze([
  // Read dedup & diff-read
  { key: "readDedupMaxSteps", env: "AGY_DART_READ_DEDUP_MAX_STEPS", kind: "zero", expected: 0 },
  { key: "readDedupMaxTurns", env: "AGY_DART_READ_DEDUP_MAX_TURNS", kind: "zero", expected: 0 },
  { key: "readDedupMaxDeltaTokens", env: "AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS", kind: "zero", expected: 0 },
  { key: "readDedupMinBytes", env: "AGY_DART_READ_DEDUP_MIN_BYTES", kind: "zero", expected: 0 },
  { key: "diffReadMaxTurns", env: "AGY_DART_DIFF_READ_MAX_TURNS", kind: "fallback", expected: CONFIG_DEFAULTS.diffReadMaxTurns },
  { key: "diffReadMaxAgeMs", env: "AGY_DART_DIFF_READ_MAX_AGE_MS", kind: "fallback", expected: CONFIG_DEFAULTS.diffReadMaxAgeMs },

  // Read size & execution caps (includes null-default maxReadBytes & maxLineRange)
  { key: "maxReadBytes", env: "AGY_DART_MAX_READ_BYTES", legacyEnv: "CONTEXT_MODE_MAX_READ_BYTES", kind: "zero", expected: 0 },
  { key: "inlineOutlineMaxBytes", env: "AGY_DART_INLINE_OUTLINE_MAX_BYTES", kind: "zero", expected: 0 },
  { key: "noiseMaxReadBytes", env: "AGY_DART_NOISE_MAX_READ_BYTES", kind: "zero", expected: 0 },
  { key: "reviewMaxReadBytes", env: "AGY_DART_REVIEW_MAX_READ_BYTES", kind: "zero", expected: 0 },
  { key: "shellDumpMaxBytes", env: "AGY_DART_SHELL_DUMP_MAX_BYTES", kind: "zero", expected: 0 },
  { key: "maxLineRange", env: "AGY_DART_MAX_LINE_RANGE", legacyEnv: "CONTEXT_MODE_MAX_LINE_RANGE", kind: "fallback", expected: null },
  { key: "maxOutputBytes", env: "AGY_DART_MAX_OUTPUT_BYTES", legacyEnv: "CONTEXT_MODE_MAX_OUTPUT_BYTES", kind: "fallback", expected: CONFIG_DEFAULTS.maxOutputBytes },
  { key: "execTimeoutMs", env: "AGY_DART_EXEC_TIMEOUT_MS", kind: "fallback", expected: CONFIG_DEFAULTS.execTimeoutMs },

  // CLI filter & fast MCP caches
  { key: "cliFilterAsyncBypassMs", env: "AGY_DART_CLI_FILTER_ASYNC_BYPASS_MS", kind: "zero", expected: 0 },
  { key: "searchCacheTtlMs", env: "AGY_DART_SEARCH_CACHE_TTL_MS", kind: "zero", expected: 0 },

  // PreInvocation KV-cache watch & thresholds (includes 4 null-default numeric keys)
  { key: "thinkingBurnMinTokens", env: "AGY_DART_THINKING_BURN_MIN_TOKENS", kind: "fallback", expected: CONFIG_DEFAULTS.thinkingBurnMinTokens },
  { key: "thinkingBurnMinCostSharePct", env: "AGY_DART_THINKING_BURN_MIN_COST_SHARE_PCT", kind: "fallback", expected: CONFIG_DEFAULTS.thinkingBurnMinCostSharePct },
  { key: "postCompactAnchorMaxBytes", env: "AGY_DART_POST_COMPACT_ANCHOR_MAX_BYTES", kind: "fallback", expected: CONFIG_DEFAULTS.postCompactAnchorMaxBytes },
  { key: "highReasoningSoftCompactRatio", env: "AGY_DART_HIGH_REASONING_SOFT_COMPACT_RATIO", kind: "zero", expected: 0 },
  { key: "cacheTtlSec", env: "AGY_DART_CACHE_TTL_SEC", kind: "fallback", expected: null },
  { key: "windowTokens", env: "AGY_DART_WINDOW_TOKENS", kind: "fallback", expected: null },
  { key: "warnTokens", env: "AGY_DART_WARN_TOKENS", kind: "fallback", expected: null },
  { key: "criticalTokens", env: "AGY_DART_CRITICAL_TOKENS", kind: "fallback", expected: null },

  // Stall watchdog & host idle wakeup
  { key: "watchdogPollMs", env: "AGY_DART_WATCHDOG_POLL_MS", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogPollMs },
  { key: "watchdogSuspectRatio", env: "AGY_DART_WATCHDOG_SUSPECT_RATIO", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogSuspectRatio },
  { key: "watchdogLlmLowSec", env: "AGY_DART_WATCHDOG_LLM_LOW_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogLlmLowSec },
  { key: "watchdogLlmHighSec", env: "AGY_DART_WATCHDOG_LLM_HIGH_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogLlmHighSec },
  { key: "watchdogLlmMultimodalSec", env: "AGY_DART_WATCHDOG_LLM_MULTIMODAL_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogLlmMultimodalSec },
  { key: "watchdogLlmReasoningSec", env: "AGY_DART_WATCHDOG_LLM_REASONING_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogLlmReasoningSec },
  { key: "watchdogLlmCompoundSec", env: "AGY_DART_WATCHDOG_LLM_COMPOUND_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogLlmCompoundSec },
  { key: "watchdogToolCmdSec", env: "AGY_DART_WATCHDOG_TOOL_CMD_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogToolCmdSec },
  { key: "watchdogToolFastSec", env: "AGY_DART_WATCHDOG_TOOL_FAST_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogToolFastSec },
  { key: "watchdogSubagentSec", env: "AGY_DART_WATCHDOG_SUBAGENT_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogSubagentSec },
  { key: "watchdogNotifyCooldownSec", env: "AGY_DART_WATCHDOG_NOTIFY_COOLDOWN_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.watchdogNotifyCooldownSec },
  { key: "idleWakeupSpinCooldownSec", env: "AGY_DART_IDLE_WAKEUP_SPIN_COOLDOWN_SEC", kind: "clamp", expected: 60 },
  { key: "daemonAutoPromoteMinTimeoutSec", env: "AGY_DART_DAEMON_AUTO_PROMOTE_MIN_TIMEOUT_SEC", kind: "zero", expected: 0 },

  // TTL desktop notify & keepalive
  { key: "ttlNotifyLeadSec", env: "AGY_DART_TTL_NOTIFY_LEAD_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.ttlNotifyLeadSec },
  { key: "ttlNotifyMinTokens", env: "AGY_DART_TTL_NOTIFY_MIN_TOKENS", kind: "fallback", expected: CONFIG_DEFAULTS.ttlNotifyMinTokens },
  { key: "ttlKeepaliveMaxCount", env: "AGY_DART_TTL_KEEPALIVE_MAX_COUNT", kind: "zero", expected: 0 },
  { key: "ttlKeepaliveIntervalSec", env: "AGY_DART_TTL_KEEPALIVE_INTERVAL_SEC", kind: "zero", expected: 0 },
  { key: "ttlKeepaliveLeadSec", env: "AGY_DART_TTL_KEEPALIVE_LEAD_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.ttlKeepaliveLeadSec },
  { key: "ttlKeepaliveMinRemainSec", env: "AGY_DART_TTL_KEEPALIVE_MIN_REMAIN_SEC", kind: "zero", expected: 0 },
  { key: "ttlKeepaliveMinContextPct", env: "AGY_DART_TTL_KEEPALIVE_MIN_CONTEXT_PCT", kind: "zero", expected: 0 },
  { key: "ttlKeepaliveMinTokens", env: "AGY_DART_TTL_KEEPALIVE_MIN_TOKENS", kind: "zero", expected: 0 },

  // Safety monitor audit
  { key: "safetyWindowHours", env: "AGY_DART_SAFETY_WINDOW_HOURS", kind: "fallback", expected: CONFIG_DEFAULTS.safetyWindowHours },
  { key: "safetyPrecheckWarnCount", env: "AGY_DART_SAFETY_PRECHECK_WARN", kind: "fallback", expected: CONFIG_DEFAULTS.safetyPrecheckWarnCount },
  { key: "safetyPrecheckLimit", env: "AGY_DART_SAFETY_PRECHECK_LIMIT", kind: "fallback", expected: CONFIG_DEFAULTS.safetyPrecheckLimit },
  { key: "safetyHeavyBurstCount", env: "AGY_DART_SAFETY_HEAVY_BURST_COUNT", kind: "fallback", expected: CONFIG_DEFAULTS.safetyHeavyBurstCount },
  { key: "safetyHeavyBurstWindowMin", env: "AGY_DART_SAFETY_HEAVY_BURST_WINDOW_MIN", kind: "fallback", expected: CONFIG_DEFAULTS.safetyHeavyBurstWindowMin },
  { key: "safetyStickyCharThreshold", env: "AGY_DART_SAFETY_STICKY_CHARS", kind: "fallback", expected: CONFIG_DEFAULTS.safetyStickyCharThreshold },

  // Memory bank & remote notify
  { key: "memoryMaxIndexLines", env: "AGY_DART_MEMORY_MAX_INDEX_LINES", kind: "fallback", expected: CONFIG_DEFAULTS.memoryMaxIndexLines },
  { key: "memoryMaxTopicBytes", env: "AGY_DART_MEMORY_MAX_TOPIC_BYTES", kind: "fallback", expected: CONFIG_DEFAULTS.memoryMaxTopicBytes },
  { key: "remoteNotifyCooldownSec", env: "AGY_DART_REMOTE_NOTIFY_COOLDOWN_SEC", kind: "fallback", expected: CONFIG_DEFAULTS.remoteNotifyCooldownSec },
  { key: "remoteNotifyTimeoutMs", env: "AGY_DART_REMOTE_NOTIFY_TIMEOUT_MS", kind: "fallback", expected: CONFIG_DEFAULTS.remoteNotifyTimeoutMs }
]);

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanTmpDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

test("config zero-value contract 1: exhaustiveness guard covers every numeric and null-default numeric key in CONFIG_DEFAULTS", () => {
  const contractKeys = new Set();
  for (const row of NUMERIC_ZERO_CONTRACTS) {
    assert.equal(contractKeys.has(row.key), false, `Duplicate contract entry for ${row.key}`);
    assert.ok(Object.hasOwn(CONFIG_DEFAULTS, row.key), `Unknown key in contract table: ${row.key}`);
    contractKeys.add(row.key);
  }

  const nonNumericNullSet = new Set(NON_NUMERIC_NULL_KEYS);
  for (const k of nonNumericNullSet) {
    assert.ok(Object.hasOwn(CONFIG_DEFAULTS, k), `Unknown key in NON_NUMERIC_NULL_KEYS: ${k}`);
    assert.equal(CONFIG_DEFAULTS[k], null, `NON_NUMERIC_NULL_KEYS entry ${k} no longer defaults to null`);
    assert.equal(contractKeys.has(k), false, `Key ${k} must not appear in both contract and non-numeric null sets`);
  }

  const unregisteredNumeric = [];
  const unregisteredNull = [];
  for (const [k, defVal] of Object.entries(CONFIG_DEFAULTS)) {
    if (typeof defVal === "number") {
      if (!contractKeys.has(k)) unregisteredNumeric.push(k);
    } else if (defVal === null) {
      if (!contractKeys.has(k) && !nonNumericNullSet.has(k)) unregisteredNull.push(k);
    } else {
      assert.equal(contractKeys.has(k), false, `Non-numeric key ${k} must not be in NUMERIC_ZERO_CONTRACTS`);
    }
  }

  assert.deepEqual(
    unregisteredNumeric,
    [],
    `Every numeric key in CONFIG_DEFAULTS must be registered in NUMERIC_ZERO_CONTRACTS: missing ${unregisteredNumeric.join(", ")}`
  );
  assert.deepEqual(
    unregisteredNull,
    [],
    `Every null-default key in CONFIG_DEFAULTS must be classified in NUMERIC_ZERO_CONTRACTS or NON_NUMERIC_NULL_KEYS: missing ${unregisteredNull.join(", ")}`
  );
});

test("config zero-value contract 2: every numeric config key satisfies exact (value, source) semantics across env '0' and JSON 0 channels", (t) => {
  const tmpDir = makeTmpDir("agy-cfg-zero-");
  t.after(() => {
    resetConfigCache();
    cleanTmpDir(tmpDir);
  });

  const missingCfgPath = path.join(tmpDir, "nonexistent.json");

  for (const row of NUMERIC_ZERO_CONTRACTS) {
    const expectedEnvSource = row.kind === "fallback" ? "default" : "env";
    const expectedFileSource = row.kind === "fallback" ? "default" : "config";

    // Channel A: environment variable "0"
    resetConfigCache();
    const envSnap = getConfigSnapshot({
      fresh: true,
      configPath: missingCfgPath,
      env: { [row.env]: "0" }
    });
    assert.equal(
      envSnap.values[row.key],
      row.expected,
      `env ${row.env}="0" -> values.${row.key} expected ${row.expected}, got ${envSnap.values[row.key]}`
    );
    assert.equal(
      envSnap.sources[row.key],
      expectedEnvSource,
      `env ${row.env}="0" -> sources.${row.key} expected ${expectedEnvSource}, got ${envSnap.sources[row.key]}`
    );

    // Optional legacy env fallback channel (CONTEXT_MODE_*)
    if (row.legacyEnv) {
      resetConfigCache();
      const legacySnap = getConfigSnapshot({
        fresh: true,
        configPath: missingCfgPath,
        env: { [row.legacyEnv]: "0" }
      });
      assert.equal(
        legacySnap.values[row.key],
        row.expected,
        `legacy env ${row.legacyEnv}="0" -> values.${row.key} expected ${row.expected}, got ${legacySnap.values[row.key]}`
      );
      assert.equal(
        legacySnap.sources[row.key],
        expectedEnvSource,
        `legacy env ${row.legacyEnv}="0" -> sources.${row.key} expected ${expectedEnvSource}, got ${legacySnap.sources[row.key]}`
      );
    }

    // Channel B: JSON config file numeric 0
    const cfgPath = path.join(tmpDir, `cfg-${row.key}.json`);
    fs.writeFileSync(cfgPath, JSON.stringify({ [row.key]: 0 }), "utf8");
    resetConfigCache();
    const fileSnap = getConfigSnapshot({
      fresh: true,
      configPath: cfgPath,
      env: {}
    });
    assert.equal(
      fileSnap.values[row.key],
      row.expected,
      `file { ${row.key}: 0 } -> values.${row.key} expected ${row.expected}, got ${fileSnap.values[row.key]}`
    );
    assert.equal(
      fileSnap.sources[row.key],
      expectedFileSource,
      `file { ${row.key}: 0 } -> sources.${row.key} expected ${expectedFileSource}, got ${fileSnap.sources[row.key]}`
    );

    // Positive control for fallback rows: prove row.env / row.legacyEnv / JSON key are genuinely wired
    if (row.kind === "fallback") {
      resetConfigCache();
      const posEnvSnap = getConfigSnapshot({
        fresh: true,
        configPath: missingCfgPath,
        env: { [row.env]: "5" }
      });
      assert.equal(
        posEnvSnap.sources[row.key],
        "env",
        `positive control env ${row.env}="5" must resolve with source "env" (prevents typo masking)`
      );
      if (row.legacyEnv) {
        resetConfigCache();
        const posLegacySnap = getConfigSnapshot({
          fresh: true,
          configPath: missingCfgPath,
          env: { [row.legacyEnv]: "5" }
        });
        assert.equal(
          posLegacySnap.sources[row.key],
          "env",
          `positive control legacy env ${row.legacyEnv}="5" must resolve with source "env"`
        );
      }
      const posCfgPath = path.join(tmpDir, `cfg-pos-${row.key}.json`);
      fs.writeFileSync(posCfgPath, JSON.stringify({ [row.key]: 5 }), "utf8");
      resetConfigCache();
      const posFileSnap = getConfigSnapshot({
        fresh: true,
        configPath: posCfgPath,
        env: {}
      });
      assert.equal(
        posFileSnap.sources[row.key],
        "config",
        `positive control file { ${row.key}: 5 } must resolve with source "config"`
      );
    }
  }

  // Explicitly pin the 4 spotlight divergent branches highlighted in review:
  // 1. ttlKeepaliveIntervalSec = 0 -> 0 (adaptive/auto, non-default source)
  resetConfigCache();
  const kaAutoSnap = getConfigSnapshot({
    fresh: true,
    configPath: missingCfgPath,
    env: { AGY_DART_TTL_KEEPALIVE_INTERVAL_SEC: "0" }
  });
  assert.equal(kaAutoSnap.values.ttlKeepaliveIntervalSec, 0);
  assert.equal(kaAutoSnap.sources.ttlKeepaliveIntervalSec, "env");

  // 2. idleWakeupSpinCooldownSec = 0 -> clamped to 60 (non-default source)
  resetConfigCache();
  const spinClampSnap = getConfigSnapshot({
    fresh: true,
    configPath: missingCfgPath,
    env: { AGY_DART_IDLE_WAKEUP_SPIN_COOLDOWN_SEC: "0" }
  });
  assert.equal(spinClampSnap.values.idleWakeupSpinCooldownSec, 60);
  assert.equal(spinClampSnap.sources.idleWakeupSpinCooldownSec, "env");

  // 3. Positive-only fallback sample: execTimeoutMs = 0 ignores 0 -> default 120000
  resetConfigCache();
  const posFallbackSnap = getConfigSnapshot({
    fresh: true,
    configPath: missingCfgPath,
    env: { AGY_DART_EXEC_TIMEOUT_MS: "0" }
  });
  assert.equal(posFallbackSnap.values.execTimeoutMs, 120000);
  assert.equal(posFallbackSnap.sources.execTimeoutMs, "default");

  // 4. Env "0" takes precedence over a non-zero file value on zero-allowing keys (e.g. readDedupMinBytes)
  const overrideCfg = path.join(tmpDir, "override-read-dedup.json");
  fs.writeFileSync(overrideCfg, JSON.stringify({ readDedupMinBytes: 8192 }), "utf8");
  resetConfigCache();
  const envOverridesFileSnap = getConfigSnapshot({
    fresh: true,
    configPath: overrideCfg,
    env: { AGY_DART_READ_DEDUP_MIN_BYTES: "0" }
  });
  assert.equal(envOverridesFileSnap.values.readDedupMinBytes, 0);
  assert.equal(envOverridesFileSnap.sources.readDedupMinBytes, "env");
});

test("config zero-value contract 3: readDedupMinBytes = 0 cancels minimum slice threshold in pre-tool-use.mjs consumer", (t) => {
  const tmpDir = makeTmpDir("agy-cfg-dedup-zero-");
  t.after(() => {
    resetConfigCache();
    cleanTmpDir(tmpDir);
  });

  // Small 180-byte file (< default 4096 readDedupMinBytes threshold)
  const smallFile = path.join(tmpDir, "tiny-module.js");
  fs.writeFileSync(
    smallFile,
    "export function add(a, b) {\n  return a + b;\n}\nexport function mul(a, b) {\n  return a * b;\n}\n",
    "utf8"
  );
  assert.ok(fs.statSync(smallFile).size > 0 && fs.statSync(smallFile).size < 4096);

  const runPreRead = ({ dbPath, cfgPath, convId, envExtra = {} }) => {
    const env = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith("AGY_DART_") || k.startsWith("CONTEXT_MODE_")) continue;
      env[k] = v;
    }
    env.AGY_DART_DB_PATH = dbPath;
    env.AGY_DART_CONFIG_PATH = cfgPath;
    env.AGY_DART_DISABLE_COMPILE_CACHE = "1";
    Object.assign(env, envExtra);

    const payload = {
      conversationId: convId,
      cwd: tmpDir,
      toolCall: { name: "read_file", args: { Path: smallFile } }
    };
    const res = spawnSync(process.execPath, [PRE_HOOK_PATH], {
      cwd: ROOT,
      input: JSON.stringify(payload),
      env,
      encoding: "utf8",
      timeout: 10000,
      windowsHide: true
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr, "");
    return JSON.parse(res.stdout.trim());
  };

  // Baseline: default readDedupMinBytes (4096) does NOT deduplicate a tiny 95-byte file on 2nd read
  const defaultCfg = path.join(tmpDir, "default.json");
  fs.writeFileSync(defaultCfg, JSON.stringify({ readHook: true, readDedup: true }), "utf8");
  const defaultDb = path.join(tmpDir, "default.db");
  assert.equal(runPreRead({ dbPath: defaultDb, cfgPath: defaultCfg, convId: "conv-small-default" }).decision, "allow");
  assert.equal(
    runPreRead({ dbPath: defaultDb, cfgPath: defaultCfg, convId: "conv-small-default" }).decision,
    "allow",
    "Default readDedupMinBytes=4096 must NOT deduplicate files smaller than 4096 bytes"
  );

  // Channel 1 (JSON file 0): readDedupMinBytes = 0 cancels threshold -> 2nd read IS deduplicated
  const zeroFileCfg = path.join(tmpDir, "zero-file.json");
  fs.writeFileSync(zeroFileCfg, JSON.stringify({ readHook: true, readDedup: true, readDedupMinBytes: 0 }), "utf8");
  const zeroFileDb = path.join(tmpDir, "zero-file.db");
  assert.equal(runPreRead({ dbPath: zeroFileDb, cfgPath: zeroFileCfg, convId: "conv-small-zero-file" }).decision, "allow");
  const secondFileRead = runPreRead({ dbPath: zeroFileDb, cfgPath: zeroFileCfg, convId: "conv-small-zero-file" });
  assert.equal(secondFileRead.decision, "deny", "JSON readDedupMinBytes=0 must enable dedup on tiny files");
  assert.match(secondFileRead.reason || "", /already read|unchanged|dedup/i);

  // Channel 2 (env "0"): AGY_DART_READ_DEDUP_MIN_BYTES="0" overrides default -> 2nd read IS deduplicated
  const zeroEnvDb = path.join(tmpDir, "zero-env.db");
  const envExtra = { AGY_DART_READ_DEDUP_MIN_BYTES: "0" };
  assert.equal(runPreRead({ dbPath: zeroEnvDb, cfgPath: defaultCfg, convId: "conv-small-zero-env", envExtra }).decision, "allow");
  const secondEnvRead = runPreRead({ dbPath: zeroEnvDb, cfgPath: defaultCfg, convId: "conv-small-zero-env", envExtra });
  assert.equal(secondEnvRead.decision, "deny", "ENV AGY_DART_READ_DEDUP_MIN_BYTES='0' must enable dedup on tiny files");
  assert.match(secondEnvRead.reason || "", /already read|unchanged|dedup/i);
});
