import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { extractSessionRecoveryAnchors } from "../context/lib/handoff.js";
import { prepareReadHistory } from "../context/lib/read-history.js";
import { ContextModeStore } from "../context/lib/store.js";
import { createTools, fetchUrlText } from "../context/lib/tools.js";
import { normalizePowerShellExecCommand } from "../hooks/cli-filter.mjs";
import { classifyFileTier, evaluatePreToolPayload } from "../hooks/pre-tool-use.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeTmpDir(t, prefix = "agy-v12114-w2-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  return dir;
}

// =============================================================================
// 1. Symlink tier symmetry in hooks/pre-tool-use.mjs
// =============================================================================
test("1. pre-tool-use.mjs: symlink tier symmetry blocks AGENTS.md->huge.log, fake.png->big.js, and x.diff->big.js", async (t) => {
  const tmpDir = makeTmpDir(t, "agy-w2-symlink-");
  const dbPath = path.join(tmpDir, "context.db");
  const cfgPath = path.join(tmpDir, "missing-cfg.json");

  const hugeLog = path.join(tmpDir, "huge.log");
  const bigJs = path.join(tmpDir, "big.js");
  const realDiff = path.join(tmpDir, "real.diff");
  const realAgents = path.join(tmpDir, "real-dir", "AGENTS.md");
  fs.mkdirSync(path.dirname(realAgents), { recursive: true });
  fs.writeFileSync(hugeLog, "2026-12-09 INFO verbose log line payload\n".repeat(700), "utf8"); // ~28 KB > 16 KB noise limit
  fs.writeFileSync(bigJs, Array.from({ length: 1200 }, (_, i) => `export const v_${i} = "${"a".repeat(45)}";`).join("\n") + "\n", "utf8"); // ~72 KB > 45 KiB source limit, < 128 KB review limit
  fs.writeFileSync(realDiff, Array.from({ length: 1000 }, (_, i) => `+export const d_${i} = "${"b".repeat(45)}";`).join("\n") + "\n", "utf8"); // ~60 KB <= 128 KB review limit
  fs.writeFileSync(realAgents, "# Agents Guide\n".repeat(1500), "utf8"); // ~22 KB real AGENTS.md

  const prevEnv = {
    AGY_DART_DB_PATH: process.env.AGY_DART_DB_PATH,
    AGY_DART_CONFIG_PATH: process.env.AGY_DART_CONFIG_PATH,
    AGY_DART_MAX_READ_BYTES: process.env.AGY_DART_MAX_READ_BYTES,
    AGY_DART_SENSITIVE_FILE_GUARD: process.env.AGY_DART_SENSITIVE_FILE_GUARD
  };
  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  process.env.AGY_DART_MAX_READ_BYTES = "46080";
  delete process.env.AGY_DART_SENSITIVE_FILE_GUARD;
  t.after(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  // Real regular AGENTS.md and real 60 KB .diff stay allowed
  const okAgents = await evaluatePreToolPayload({
    conversationId: "w2-sym-ok",
    cwd: tmpDir,
    toolCall: { name: "read_file", args: { Path: realAgents } }
  });
  assert.equal(okAgents.verdict.decision, "allow", "Real AGENTS.md must remain Tier-0 allowed");

  const okDiff = await evaluatePreToolPayload({
    conversationId: "w2-sym-ok",
    cwd: tmpDir,
    toolCall: { name: "read_file", args: { Path: realDiff } }
  });
  assert.equal(okDiff.verdict.decision, "allow", "Real 60 KB .diff must remain Tier-3 allowed");

  const symAgents = path.join(tmpDir, "AGENTS.md");
  const symPng = path.join(tmpDir, "fake.png");
  const symDiff = path.join(tmpDir, "x.diff");

  let createdRealSymlinks = false;
  try {
    fs.symlinkSync(hugeLog, symAgents, "file");
    fs.symlinkSync(bigJs, symPng, "file");
    fs.symlinkSync(bigJs, symDiff, "file");
    createdRealSymlinks = true;
  } catch {
    // Fallback if OS disallows unprivileged symlinks: create alias files & mock fs.realpathSync
    fs.copyFileSync(hugeLog, symAgents);
    fs.copyFileSync(bigJs, symPng);
    fs.copyFileSync(bigJs, symDiff);
    const origRealpath = fs.realpathSync;
    const redirectMap = new Map([
      [path.resolve(symAgents).toLowerCase(), hugeLog],
      [path.resolve(symPng).toLowerCase(), bigJs],
      [path.resolve(symDiff).toLowerCase(), bigJs]
    ]);
    t.mock.method(fs, "realpathSync", (p, ...rest) => {
      const hit = redirectMap.get(path.resolve(String(p)).toLowerCase());
      if (hit) return hit;
      return origRealpath.call(fs, p, ...rest);
    });
  }

  // Tier-3 check: x.diff -> big.js must classify as source (NOT review)
  const tier = classifyFileTier(symDiff, ".diff", fs.statSync(symDiff).size);
  assert.equal(tier.tier, "source", `Symlink x.diff -> big.js must not receive Tier-3 review (realSymlinks=${createdRealSymlinks})`);

  // All 3 symlink spoofs MUST be denied by size guards
  const denyAgents = await evaluatePreToolPayload({
    conversationId: "w2-sym-deny-1",
    cwd: tmpDir,
    toolCall: { name: "read_file", args: { Path: symAgents } }
  });
  assert.equal(denyAgents.verdict.decision, "deny", "Symlink AGENTS.md -> huge.log must NOT bypass Tier-0 / noise guard");

  const denyPng = await evaluatePreToolPayload({
    conversationId: "w2-sym-deny-2",
    cwd: tmpDir,
    toolCall: { name: "read_file", args: { Path: symPng } }
  });
  assert.equal(denyPng.verdict.decision, "deny", "Symlink fake.png -> big.js must NOT bypass binary Tier-0 guard");

  const denyDiff = await evaluatePreToolPayload({
    conversationId: "w2-sym-deny-3",
    cwd: tmpDir,
    toolCall: { name: "read_file", args: { Path: symDiff } }
  });
  assert.equal(denyDiff.verdict.decision, "deny", "Symlink x.diff -> big.js (>45 KiB) must NOT bypass Tier-2 source guard via Tier-3");
});

// =============================================================================
// 2. PowerShell quoted executable fallback in hooks/cli-filter.mjs
// =============================================================================
test("2. cli-filter.mjs: PowerShell fallback prepends '& ' for quoted executable paths and executes .cmd with exact exit code", (t) => {
  assert.equal(normalizePowerShellExecCommand('"./scripts/build.cmd"'), '& "./scripts/build.cmd"');
  assert.equal(normalizePowerShellExecCommand('"./scripts/build.cmd" --fast'), '& "./scripts/build.cmd" --fast');
  assert.equal(normalizePowerShellExecCommand("'./scripts/build.cmd' arg1"), "& './scripts/build.cmd' arg1");
  assert.equal(normalizePowerShellExecCommand("npm test"), "npm test");
  assert.equal(normalizePowerShellExecCommand('& "./scripts/build.cmd"'), '& "./scripts/build.cmd"');

  if (process.platform !== "win32") return;

  const tmpDir = makeTmpDir(t, "agy-w2-clifilter-");
  const scriptsDir = path.join(tmpDir, "scripts");
  fs.mkdirSync(scriptsDir, { recursive: true });
  const okCmd = path.join(scriptsDir, "build.cmd");
  const failCmd = path.join(scriptsDir, "fail.cmd");
  fs.writeFileSync(okCmd, "@echo off\r\necho QUOTED_CMD_EXECUTED_OK %1\r\nexit /b 0\r\n", "utf8");
  fs.writeFileSync(failCmd, "@echo off\r\necho QUOTED_CMD_FAIL_DIAG\r\nexit /b 3\r\n", "utf8");

  const cliFilterPath = path.join(ROOT, "hooks", "cli-filter.mjs");
  const dbPath = path.join(tmpDir, "cli.db");
  const baseEnv = {
    ...process.env,
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_CONFIG_PATH: path.join(tmpDir, "missing-cfg.json")
  };

  const okCmdB64 = `b:${Buffer.from('"./scripts/build.cmd" alpha', "utf8").toString("base64url")}`;
  const okRes = spawnSync(
    process.execPath,
    [cliFilterPath, "--rule", "build-lint", "--session", "w2-ps-quoted", "--b64", okCmdB64],
    { cwd: tmpDir, encoding: "utf8", timeout: 15000, windowsHide: true, env: baseEnv }
  );
  assert.equal(okRes.status, 0, `stderr=${okRes.stderr} stdout=${okRes.stdout}`);
  assert.equal(okRes.stderr, "");
  assert.ok(okRes.stdout.includes("QUOTED_CMD_EXECUTED_OK alpha"), `Expected quoted .cmd to execute, got: ${okRes.stdout}`);

  const failCmdB64 = `b:${Buffer.from("'./scripts/fail.cmd'", "utf8").toString("base64url")}`;
  const failRes = spawnSync(
    process.execPath,
    [cliFilterPath, "--rule", "build-lint", "--session", "w2-ps-quoted", "--b64", failCmdB64],
    { cwd: tmpDir, encoding: "utf8", timeout: 15000, windowsHide: true, env: baseEnv }
  );
  assert.equal(failRes.status, 3, `Expected quoted failing .cmd to preserve exit code 3, got ${failRes.status} (stdout=${failRes.stdout})`);
  assert.equal(failRes.stderr, "");
  assert.ok(failRes.stdout.includes("QUOTED_CMD_FAIL_DIAG"), `Expected diagnostic output, got: ${failRes.stdout}`);
});

// =============================================================================
// 3a. pre-invocation.mjs: 2nd+ compaction tolerates append-only transcript growth
// =============================================================================
test("3a. pre-invocation.mjs: 2nd compaction delivers anchor despite append-only transcript growth during scan, while truncation still aborts", (t) => {
  const tmpDir = makeTmpDir(t, "agy-w2-preinv-grow-");
  const brainRoot = path.join(tmpDir, "brain");
  const sid = "conv-w2-second-compact";
  const logsDir = path.join(brainRoot, sid, ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const txPath = path.join(logsDir, "transcript.jsonl");
  const dbPath = path.join(tmpDir, "state.db");
  const preInvScript = path.join(ROOT, "hooks", "pre-invocation.mjs");

  const t0 = Date.now() - 120_000;
  const rows1 = [
    { type: "USER_INPUT", step_index: 1, created_at: new Date(t0).toISOString(), content: "禁止修改 billing/rates.ts。" },
    {
      type: "PLANNER_RESPONSE",
      step_index: 2,
      created_at: new Date(t0 + 1000).toISOString(),
      model: "gemini-4-neon",
      usage: { input_tokens: 180000, cache_read_input_tokens: 120000, output_tokens: 500 }
    },
    { type: "USER_INPUT", step_index: 3, created_at: new Date(t0 + 2000).toISOString(), content: "/compact" },
    { type: "CHECKPOINT", step_index: 4, created_at: new Date(t0 + 3000).toISOString(), content: "# Compaction 1" }
  ];
  fs.writeFileSync(txPath, rows1.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");

  const baseEnv = {
    ...process.env,
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_CONFIG_PATH: path.join(tmpDir, "missing-cfg.json"),
    AGY_DART_CACHE_WATCH_INLINE_ALERTS: "0",
    AGY_DART_TEST_BRAIN_ROOTS: brainRoot,
    AGY_DART_TEST_DISABLE_DEFAULT_BRAIN_ROOTS: "1",
    AGY_DART_IDLE_WAKEUP_GUARD: "off"
  };

  // Compaction #1 seeds `previous` marker in SQLite
  const r1 = spawnSync(process.execPath, [preInvScript], {
    cwd: tmpDir,
    input: JSON.stringify({ conversationId: sid, transcriptPath: txPath, cwd: tmpDir, invocationNum: 0, lastUserInput: "继续1" }),
    encoding: "utf8",
    timeout: 10000,
    windowsHide: true,
    env: baseEnv
  });
  assert.equal(r1.status, 0, r1.stderr);
  assert.equal(r1.stderr, "");
  const out1 = JSON.parse(r1.stdout.trim());
  assert.equal(out1.injectSteps?.length, 1);
  assert.ok(out1.injectSteps[0].systemMessage.systemMessage.includes("billing/rates.ts"));

  // Compaction #2 appended to transcript.jsonl
  const rows2 = [
    { type: "USER_INPUT", step_index: 5, created_at: new Date(t0 + 10000).toISOString(), content: "继续处理。" },
    {
      type: "PLANNER_RESPONSE",
      step_index: 6,
      created_at: new Date(t0 + 11000).toISOString(),
      model: "gemini-4-neon",
      usage: { input_tokens: 190000, cache_read_input_tokens: 130000, output_tokens: 500 }
    },
    { type: "USER_INPUT", step_index: 7, created_at: new Date(t0 + 12000).toISOString(), content: "/compact" },
    { type: "CHECKPOINT", step_index: 8, created_at: new Date(t0 + 13000).toISOString(), content: "# Compaction 2" }
  ];
  fs.appendFileSync(txPath, rows2.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");

  // Preload appends an extra host line to transcript.jsonl between initial statSync and tx commit statSync
  const growPreload = path.join(tmpDir, "append-mid-scan.mjs");
  fs.writeFileSync(
    growPreload,
    [
      'import fs from "node:fs";',
      `const target = ${JSON.stringify(txPath)};`,
      "const origStat = fs.statSync;",
      "let seen = 0;",
      "fs.statSync = function(p, ...args) {",
      "  const res = origStat.call(fs, p, ...args);",
      "  if (typeof p === 'string' && p === target) {",
      "    seen += 1;",
      "    if (seen === 1) {",
      '      fs.appendFileSync(target, JSON.stringify({ type: "SYSTEM_MESSAGE", step_index: 9, content: "host flush" }) + "\\n", "utf8");',
      "    }",
      "  }",
      "  return res;",
      "};"
    ].join("\n"),
    "utf8"
  );

  const r2 = spawnSync(process.execPath, ["--import", pathToFileURL(growPreload).href, preInvScript], {
    cwd: tmpDir,
    input: JSON.stringify({ conversationId: sid, transcriptPath: txPath, cwd: tmpDir, invocationNum: 0, lastUserInput: "继续2" }),
    encoding: "utf8",
    timeout: 10000,
    windowsHide: true,
    env: baseEnv
  });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(r2.stderr, "");
  const out2 = JSON.parse(r2.stdout.trim());
  assert.equal(out2.injectSteps?.length, 1, `2nd compaction must still deliver anchor on append-only growth, got: ${r2.stdout}`);
  assert.ok(out2.injectSteps[0].systemMessage.systemMessage.includes("billing/rates.ts"));

  // Compaction #3 where file shrinks mid-scan (truncation) MUST still abort cleanly
  const rows3 = [
    { type: "USER_INPUT", step_index: 10, created_at: new Date(t0 + 20000).toISOString(), content: "/compact" },
    { type: "CHECKPOINT", step_index: 11, created_at: new Date(t0 + 21000).toISOString(), content: "# Compaction 3" }
  ];
  fs.appendFileSync(txPath, rows3.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");

  const shrinkPreload = path.join(tmpDir, "shrink-mid-scan.mjs");
  fs.writeFileSync(
    shrinkPreload,
    [
      'import fs from "node:fs";',
      `const target = ${JSON.stringify(txPath)};`,
      "const origStat = fs.statSync;",
      "let seen = 0;",
      "fs.statSync = function(p, ...args) {",
      "  const res = origStat.call(fs, p, ...args);",
      "  if (typeof p === 'string' && p === target) {",
      "    seen += 1;",
      "    if (seen === 1) {",
      "      fs.truncateSync(target, Math.max(10, res.size - 120));",
      "    }",
      "  }",
      "  return res;",
      "};"
    ].join("\n"),
    "utf8"
  );

  const r3 = spawnSync(process.execPath, ["--import", pathToFileURL(shrinkPreload).href, preInvScript], {
    cwd: tmpDir,
    input: JSON.stringify({ conversationId: sid, transcriptPath: txPath, cwd: tmpDir, invocationNum: 0, lastUserInput: "继续3" }),
    encoding: "utf8",
    timeout: 10000,
    windowsHide: true,
    env: baseEnv
  });
  assert.equal(r3.status, 0, r3.stderr);
  assert.equal(r3.stderr, "");
  assert.deepEqual(JSON.parse(r3.stdout.trim()), {}, "Truncated transcript mid-scan must abort anchor delivery");
});

// =============================================================================
// 3b. handoff.js: transcript_full.jsonl first when overlapping tail + CJK preview starvation fix
// =============================================================================
test("3b. handoff.js: avoids double-scanning overlapping transcript_full tail and prevents CJK preview starvation", (t) => {
  const brainRoot = makeTmpDir(t, "agy-w2-handoff-");

  // Part 1: Overlapping transcript_full.jsonl (~10.5 MiB) + transcript.jsonl (~9 MiB) > 16 MiB combined
  const sidFull = "w2-full-first";
  const logsFull = path.join(brainRoot, sidFull, ".system_generated", "logs");
  fs.mkdirSync(logsFull, { recursive: true });
  const earlyRule = "禁止修改 core/billing.ts";
  const padStep = JSON.stringify({ type: "TOOL_RESULT", content: "p".repeat(64 * 1024) }) + "\n"; // ~64 KiB
  const lastStep = JSON.stringify({ type: "USER_INPUT", step_index: 500, content: "继续核对状态。" }) + "\n";

  // 160 * 64 KiB = ~10 MiB tail (shared by both files) + 20 * 64 KiB = ~1.25 MiB earlier in full
  const sharedTail = padStep.repeat(145) + lastStep; // ~9.3 MiB
  const fullContent =
    JSON.stringify({ type: "USER_INPUT", step_index: 1, content: earlyRule + "。" }) + "\n" +
    padStep.repeat(20) +
    sharedTail; // ~10.6 MiB (total combined ~19.9 MiB > 16 MiB cap!)
  fs.writeFileSync(path.join(logsFull, "transcript_full.jsonl"), fullContent, "utf8");
  fs.writeFileSync(path.join(logsFull, "transcript.jsonl"), sharedTail, "utf8");

  const fullRec = extractSessionRecoveryAnchors(sidFull, {
    brainRoots: [brainRoot],
    includeDefaultRoots: false,
    constraintDetail: true
  });
  assert.equal(fullRec.userConstraintsIncomplete, undefined, "Must NOT exhaust 16 MiB scan budget re-scanning overlapping tail");
  assert.deepEqual(fullRec.userConstraints, [earlyRule]);
  assert.deepEqual(fullRec.fullUserConstraints, [earlyRule]);

  // Part 2: CJK preview starvation — 4 newer rules > 140 UTF-8 bytes must NOT starve an older concise rule
  const sidCjk = "w2-cjk-preview";
  const logsCjk = path.join(brainRoot, sidCjk, ".system_generated", "logs");
  fs.mkdirSync(logsCjk, { recursive: true });
  const concise = "禁止修改 config/prod.json";
  const longCjkRules = Array.from({ length: 4 }, (_, i) =>
    `禁止修改第${i + 1}阶段核心财务结算模块中的历史归档配置表结构以及所有下游同步脚本和外部接口默认参数文件_${i}.json`
  );
  for (const r of longCjkRules) {
    assert.ok(Buffer.byteLength(r, "utf8") > 140, `Expected CJK rule > 140 bytes, got ${Buffer.byteLength(r, "utf8")}`);
  }
  const cjkRows = [concise, ...longCjkRules].map((c, idx) =>
    JSON.stringify({ type: "USER_INPUT", step_index: idx + 1, content: c + "。" })
  );
  fs.writeFileSync(path.join(logsCjk, "transcript.jsonl"), cjkRows.join("\n") + "\n", "utf8");

  const preview = extractSessionRecoveryAnchors(sidCjk, {
    brainRoots: [brainRoot],
    includeDefaultRoots: false,
    constraintDetail: false
  });
  assert.deepEqual(preview.userConstraints, [concise], "Older concise renderable constraint must survive 4 newer >140B CJK rules");
  assert.equal(preview.userConstraintsOmitted, true);
});

// =============================================================================
// 3c. read-history.js: default_api:/call.function.name, Partial read header, bounded maxScanBytes
// =============================================================================
test("3c. read-history.js: supports default_api:/call.function.name, Partial read header, and configurable bounded maxScanBytes", async (t) => {
  const root = makeTmpDir(t, "agy-w2-readhist-");
  const cwd = path.join(root, "repo");
  const brain = path.join(root, "brain");
  const sid = "w2-read-history";
  const logs = path.join(brain, sid, ".system_generated", "logs");
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(logs, { recursive: true });
  const ledger = path.join(cwd, "ledger.txt");
  fs.writeFileSync(ledger, "current ledger\n", "utf8");

  const partialReply = [
    "Created At: 2026-06-01T00:00:01Z",
    "Completed At: 2026-06-01T00:00:02Z",
    "Partial read (lines 1-40 of 200). Showing bytes 0-46080 of 92000 in this line range, truncated at the 46080-byte limit.",
    "1: PARTIAL_HEADER_MARKER_ALPHA = 99"
  ].join("\n");

  const steps = [
    {
      step_index: 1,
      created_at: "2026-06-01T00:00:01Z",
      type: "PLANNER_RESPONSE",
      tool_calls: [{ function: { name: "default_api:read_file", arguments: JSON.stringify({ Path: ledger }) } }]
    },
    {
      step_index: 2,
      created_at: "2026-06-01T00:00:02Z",
      type: "GENERIC",
      source: "MODEL",
      status: "DONE",
      content: partialReply
    },
    {
      step_index: 3,
      created_at: "2026-06-01T00:00:03Z",
      type: "PLANNER_RESPONSE",
      tool_calls: [
        {
          id: "mcp-1",
          function: {
            name: "default_api:call_mcp_tool",
            arguments: JSON.stringify({
              ServerName: "agy-dart_fast",
              ToolName: "read_slices",
              Arguments: { lineRanges: ["ledger.txt:1-2"] }
            })
          }
        }
      ]
    },
    {
      step_index: 4,
      created_at: "2026-06-01T00:00:04Z",
      type: "GENERIC",
      tool_call_id: "mcp-1",
      tool_name: "default_api:call_mcp_tool",
      content: "## Slice: ledger.txt (2 lines)\n--- L1-L2 (of 2) ---\n1: DEFAULT_API_MCP_SLICE_BETA = 42"
    },
    {
      step_index: 5,
      created_at: "2026-06-01T00:01:00Z",
      type: "CHECKPOINT",
      content: "# Compaction"
    }
  ];
  fs.writeFileSync(path.join(logs, "transcript.jsonl"), steps.map((s) => JSON.stringify(s)).join("\n") + "\n", "utf8");

  const store = new ContextModeStore({ dbPath: path.join(root, "state.sqlite") });
  try {
    const api = createTools({
      store,
      getCwd: () => cwd,
      getSessionId: () => sid,
      getDirectConversationId: () => sid,
      recoveryBrainRoots: [brain],
      includeDefaultBrainRoots: false
    });
    const resumed = await api.ctx_resume();
    assert.match(resumed.hint || "", /ctx_search/);

    const hitPartial = await api.ctx_search({ queries: ["PARTIAL_HEADER_MARKER_ALPHA"] });
    assert.equal(hitPartial.totalMatches, 1, "Partial read header + default_api:read_file via call.function.name must be recovered");
    const hitMcp = await api.ctx_search({ queries: ["DEFAULT_API_MCP_SLICE_BETA"] });
    assert.equal(hitMcp.totalMatches, 1, "default_api:call_mcp_tool via call.function.name must be recovered");

    // Bounded maxScanBytes: skips early read outside tail scan window while recovering recent read with exact offsets
    const sidBudget = "w2-scan-budget";
    const logsBudget = path.join(brain, sidBudget, ".system_generated", "logs");
    fs.mkdirSync(logsBudget, { recursive: true });
    const filler = Array.from({ length: 40 }, (_, i) => ({
      step_index: i + 10,
      created_at: new Date(Date.UTC(2026, 5, 1, 0, 1, i)).toISOString(),
      type: "TOOL_RESULT",
      content: "f".repeat(1200)
    }));
    const budgetSteps = [
      {
        step_index: 1,
        created_at: "2026-06-01T00:00:01Z",
        type: "PLANNER_RESPONSE",
        tool_calls: [{ id: "old-1", name: "read_file", args: { Path: ledger } }]
      },
      {
        step_index: 2,
        created_at: "2026-06-01T00:00:02Z",
        type: "GENERIC",
        tool_call_id: "old-1",
        content: "EARLY_OUTSIDE_BUDGET_TOKEN"
      },
      ...filler,
      {
        step_index: 100,
        created_at: "2026-06-01T00:05:00Z",
        type: "PLANNER_RESPONSE",
        tool_calls: [{ id: "new-1", name: "read_file", args: { Path: ledger } }]
      },
      {
        step_index: 101,
        created_at: "2026-06-01T00:05:01Z",
        type: "GENERIC",
        tool_call_id: "new-1",
        content: "RECENT_INSIDE_BUDGET_TOKEN"
      },
      {
        step_index: 102,
        created_at: "2026-06-01T00:06:00Z",
        type: "CHECKPOINT",
        content: "# Compaction"
      }
    ];
    fs.writeFileSync(
      path.join(logsBudget, "transcript.jsonl"),
      budgetSteps.map((s) => JSON.stringify(s)).join("\n") + "\n",
      "utf8"
    );

    const hasHist = await prepareReadHistory(store, {
      conversationId: sidBudget,
      cwd,
      brainRoots: [brain],
      includeDefaultRoots: false,
      maxScanBytes: 12 * 1024
    });
    assert.equal(hasHist, true);
    const budgetApi = createTools({
      store,
      getCwd: () => cwd,
      getSessionId: () => sidBudget,
      getDirectConversationId: () => sidBudget,
      recoveryBrainRoots: [brain],
      includeDefaultBrainRoots: false
    });
    const earlyRes = await budgetApi.ctx_search({ queries: ["EARLY_OUTSIDE_BUDGET_TOKEN"] });
    assert.equal(earlyRes.totalMatches, 0, "Reads outside bounded maxScanBytes tail must not be scanned");
    const recentRes = await budgetApi.ctx_search({ queries: ["RECENT_INSIDE_BUDGET_TOKEN"] });
    assert.equal(recentRes.totalMatches, 1, "Reads inside bounded maxScanBytes tail must verify byte offsets cleanly");
  } finally {
    store.close();
  }
});

// =============================================================================
// 4. URL binary guard in context/lib/tools.js (fetchUrlText & ctx_index)
// =============================================================================
test("4. tools.js fetchUrlText: rejects binary Content-Type headers and NUL bytes in first 8 KiB before FTS5 indexing", async (t) => {
  const tmpDir = makeTmpDir(t, "agy-w2-urlbin-");
  const server = http.createServer((req, res) => {
    const url = req.url || "/";
    if (url === "/img") {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      return;
    }
    if (url === "/audio") {
      res.writeHead(200, { "Content-Type": "audio/mpeg; charset=binary" });
      res.end("fake audio");
      return;
    }
    if (url === "/video") {
      res.writeHead(200, { "Content-Type": "video/mp4" });
      res.end("fake video");
      return;
    }
    if (url === "/font") {
      res.writeHead(200, { "Content-Type": "font/woff2" });
      res.end("wOF2");
      return;
    }
    if (url === "/octet") {
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end("raw bytes");
      return;
    }
    if (url === "/pdf") {
      res.writeHead(200, { "Content-Type": "application/pdf" });
      res.end("%PDF-1.7");
      return;
    }
    if (url === "/zip") {
      res.writeHead(200, { "Content-Type": "application/zip" });
      res.end("PK\x03\x04");
      return;
    }
    if (url === "/wasm") {
      res.writeHead(200, { "Content-Type": "application/wasm" });
      res.end("\x00asm");
      return;
    }
    if (url === "/nul-mislabeled") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.write(Buffer.from("looks like text at start\n".repeat(100)));
      res.end(Buffer.from([0x61, 0x00, 0x62, 0x0a])); // NUL byte well inside first 8 KiB
      return;
    }
    if (url === "/ok-text") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("VALID_INDEXABLE_URL_TEXT_CONTENT\n");
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(() => resolve())));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  for (const route of ["/img", "/audio", "/video", "/font", "/octet", "/pdf", "/zip", "/wasm"]) {
    await assert.rejects(
      () => fetchUrlText(`${base}${route}`, { allowPrivate: true }),
      /Refusing to index binary URL content \(Content-Type:/i,
      `Must reject binary Content-Type for ${route}`
    );
  }

  await assert.rejects(
    () => fetchUrlText(`${base}/nul-mislabeled`, { allowPrivate: true }),
    /Refusing to index binary URL content \(NUL byte/i,
    "Must reject mislabeled text/plain containing NUL byte within first 8 KiB"
  );

  const okBody = await fetchUrlText(`${base}/ok-text`, { allowPrivate: true });
  assert.equal(okBody, "VALID_INDEXABLE_URL_TEXT_CONTENT\n");

  // Verify ctx_index refuses binary URL without creating any FTS5 source
  const prevAllowPriv = process.env.AGY_DART_ALLOW_PRIVATE_URLS;
  process.env.AGY_DART_ALLOW_PRIVATE_URLS = "1";
  t.after(() => {
    if (prevAllowPriv === undefined) delete process.env.AGY_DART_ALLOW_PRIVATE_URLS;
    else process.env.AGY_DART_ALLOW_PRIVATE_URLS = prevAllowPriv;
  });

  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "url.db") });
  try {
    const tools = createTools({ store, getCwd: () => tmpDir, getSessionId: () => "w2-url-bin" });
    await assert.rejects(
      () => tools.ctx_index({ url: `${base}/pdf` }),
      /Refusing to index binary URL content/i
    );
    await assert.rejects(
      () => tools.ctx_index({ url: `${base}/nul-mislabeled` }),
      /Refusing to index binary URL content/i
    );
    const statsBefore = store.getStats("w2-url-bin");
    assert.equal(statsBefore.sourcesCount, 0, "Rejected binary URLs must not index any source into FTS5");

    const indexedOk = await tools.ctx_index({ url: `${base}/ok-text` });
    assert.ok(indexedOk.sourceId);
  } finally {
    store.close();
  }
});
