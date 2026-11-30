import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { CONFIG_DEFAULTS, getConfigSnapshot, resetConfigCache } from "../context/lib/config.js";
import { ContextModeStore } from "../context/lib/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PRE_TOOL_HOOK = path.join(ROOT, "hooks", "pre-tool-use.mjs");

function runPreToolHook(payload, dbPath, extraEnv = {}) {
  const env = {
    ...process.env,
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_DISABLE_COMPILE_CACHE: "1",
    AGY_DART_CONFIG_PATH: extraEnv.AGY_DART_CONFIG_PATH || path.join(path.dirname(dbPath), "missing-cfg.json"),
    ...extraEnv
  };
  delete env.ANTIGRAVITY_CONVERSATION_ID;
  delete env.ANTIGRAVITY_PARENT_CONVERSATION_ID;
  delete env.ANTIGRAVITY_ROOT_CONVERSATION_ID;
  delete env.ANTIGRAVITY_SUBAGENT;
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  const res = spawnSync(process.execPath, [PRE_TOOL_HOOK], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    windowsHide: true,
    env
  });
  assert.equal(res.status, 0, `pre-tool-use exited ${res.status}: ${res.stderr}`);
  assert.equal(res.stderr, "", `pre-tool-use must keep stderr clean, got: ${res.stderr}`);
  return JSON.parse(res.stdout.trim() || "{}");
}

function makeMarkdownLines(count) {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    return n % 40 === 1
      ? `## Section ${Math.ceil(n / 40)} — Configuration & Operational Notes`
      : `Line ${String(n).padStart(4, "0")}: documentation prose describing module behavior and guardrails.`;
  }).join("\n") + "\n";
}

function makeSourceTsLines(count) {
  return Array.from(
    { length: count },
    (_, i) => `export function computeMetric${i}(input: number): number { return input + ${i}; }`
  ).join("\n") + "\n";
}

test("v1.10.8-head-1: readGuardHeadOverwrite defaults to false and honors config.json & env precedence", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1108-cfg-"));
  try {
    assert.equal(CONFIG_DEFAULTS.readGuardHeadOverwrite, false);

    const cfgPath = path.join(tmpDir, "config.json");
    resetConfigCache();
    const defSnap = getConfigSnapshot({ configPath: cfgPath, env: {}, fresh: true });
    assert.equal(defSnap.values.readGuardHeadOverwrite, false);
    assert.equal(defSnap.sources.readGuardHeadOverwrite, "default");

    fs.writeFileSync(cfgPath, JSON.stringify({ readGuardHeadOverwrite: true }), "utf8");
    resetConfigCache();
    const fileSnap = getConfigSnapshot({ configPath: cfgPath, env: {}, fresh: true });
    assert.equal(fileSnap.values.readGuardHeadOverwrite, true);
    assert.equal(fileSnap.sources.readGuardHeadOverwrite, "config");

    resetConfigCache();
    const envDisableSnap = getConfigSnapshot({
      configPath: cfgPath,
      env: { AGY_DART_READ_GUARD_HEAD_OVERWRITE: "0" },
      fresh: true
    });
    assert.equal(envDisableSnap.values.readGuardHeadOverwrite, false);
    assert.equal(envDisableSnap.sources.readGuardHeadOverwrite, "env");

    resetConfigCache();
    const envDisableFlagSnap = getConfigSnapshot({
      configPath: cfgPath,
      env: { AGY_DART_DISABLE_READ_GUARD_HEAD_OVERWRITE: "1" },
      fresh: true
    });
    assert.equal(envDisableFlagSnap.values.readGuardHeadOverwrite, false);
    assert.equal(envDisableFlagSnap.sources.readGuardHeadOverwrite, "env");
  } finally {
    resetConfigCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.10.8-head-2: default off preserves deny; opt-in rewrites medium .md/.json/.txt, preserves key casing & syncs read cache", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1108-head-ok-"));
  const dbPath = path.join(tmpDir, "context.db");
  try {
    const mdFile = path.join(tmpDir, "guide.md");
    fs.writeFileSync(mdFile, makeMarkdownLines(820), "utf8");
    const mdSize = fs.statSync(mdFile).size;
    assert.ok(mdSize > 46080 && mdSize <= 120 * 1024, `Expected 45 KiB < mdSize <= 120 KiB, got ${mdSize}`);

    const jsonFile = path.join(tmpDir, "settings.json");
    const jsonObj = Object.fromEntries(
      Array.from({ length: 1200 }, (_, i) => [`setting_key_${String(i).padStart(4, "0")}`, `value_entry_${i}_abcdefgh`])
    );
    fs.writeFileSync(jsonFile, JSON.stringify(jsonObj, null, 2) + "\n", "utf8");
    const jsonSize = fs.statSync(jsonFile).size;
    assert.ok(jsonSize > 46080 && jsonSize <= 120 * 1024, `Expected 45 KiB < jsonSize <= 120 KiB, got ${jsonSize}`);

    const plainNoOutline = path.join(tmpDir, "notes.custom");
    fs.writeFileSync(
      plainNoOutline,
      Array.from({ length: 900 }, (_, i) => `plain custom text record number ${i} with descriptive text body`).join("\n") + "\n",
      "utf8"
    );

    // 1. Default config (readGuardHeadOverwrite=false) -> preserves deny
    const defVerdict = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-default-off", toolCall: { name: "read_file", args: { Path: mdFile } } },
      dbPath
    );
    assert.equal(defVerdict.decision, "deny");
    assert.equal(defVerdict.overwrite, undefined);

    // 2. Opt-in via env -> 60 KB .md unbounded read triggers allow + overwrite { StartLine: 1, EndLine: 250 }
    const optInEnv = { AGY_DART_READ_GUARD_HEAD_OVERWRITE: "1" };
    const mdConv = "conv-opt-in-md";
    const mdV1 = runPreToolHook(
      { cwd: tmpDir, conversationId: mdConv, toolCall: { name: "read_file", args: { Path: mdFile } } },
      dbPath,
      optInEnv
    );
    assert.equal(mdV1.decision, "allow");
    assert.deepEqual(mdV1.overwrite, { StartLine: 1, EndLine: 250 });

    // 3. Verify read cache recorded truncated endLine=250 (NOT full/720):
    //    - Next page StartLine: 251, EndLine: 500 must be ALLOWED (no false dedup!)
    //    - Exact re-read StartLine: 1, EndLine: 250 must be DENIED by read-dedup!
    const store = new ContextModeStore({ dbPath });
    try {
      const prior = store.getPriorReadSummary(mdConv, mdFile);
      assert.equal(prior.hasPrior, true);
      assert.equal(prior.maxEndLine, 250, "DB file_reads must store truncated effectiveEndLine=250");
    } finally {
      store.close();
    }

    const mdPage2 = runPreToolHook(
      {
        cwd: tmpDir,
        conversationId: mdConv,
        toolCall: { name: "read_file", args: { Path: mdFile, StartLine: 251, EndLine: 500 } }
      },
      dbPath,
      optInEnv
    );
    assert.equal(mdPage2.decision, "allow", "Next page 251-500 must NOT be falsely blocked by read-dedup");
    assert.equal(mdPage2.overwrite, undefined);

    const mdDup1 = runPreToolHook(
      {
        cwd: tmpDir,
        conversationId: mdConv,
        toolCall: { name: "read_file", args: { Path: mdFile, StartLine: 1, EndLine: 250 } }
      },
      dbPath,
      optInEnv
    );
    assert.equal(mdDup1.decision, "deny", "Exact re-read of 1-250 must hit read-dedup");
    assert.match(mdDup1.reason, /read-dedup/i);

    // 4. Lowercase / snake_case key casing preservation + non-1 StartLine
    const camelVerdict = runPreToolHook(
      {
        cwd: tmpDir,
        conversationId: "conv-casing-camel",
        toolCall: { name: "read_file", args: { path: jsonFile, startLine: 10 } }
      },
      dbPath,
      optInEnv
    );
    assert.equal(camelVerdict.decision, "allow");
    assert.deepEqual(camelVerdict.overwrite, { startLine: 10, endLine: 259 });

    const snakeVerdict = runPreToolHook(
      {
        cwd: tmpDir,
        conversationId: "conv-casing-snake",
        toolCall: { name: "read_file", args: { path: plainNoOutline, start_line: 20 } }
      },
      dbPath,
      optInEnv
    );
    assert.equal(snakeVerdict.decision, "allow");
    assert.deepEqual(snakeVerdict.overwrite, { start_line: 20, end_line: 269 });

    // 5. Respects explicit maxLineRange smaller than 250
    const cfgPath = path.join(tmpDir, "config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ readGuardHeadOverwrite: true, maxLineRange: 100 }), "utf8");
    const cappedVerdict = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-capped-range", toolCall: { name: "read_file", args: { Path: mdFile } } },
      dbPath,
      { AGY_DART_CONFIG_PATH: cfgPath }
    );
    assert.equal(cappedVerdict.decision, "allow");
    assert.deepEqual(cappedVerdict.overwrite, { StartLine: 1, EndLine: 100 });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.10.8-head-3: safety exclusions keep deny for source with outlines, >120 KiB files, Tier 1 noise, sensitive files & non-native hosts", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1108-head-deny-"));
  const dbPath = path.join(tmpDir, "context.db");
  const optInEnv = { AGY_DART_READ_GUARD_HEAD_OVERWRITE: "1" };

  try {
    // 1. 60 KB TypeScript file WITH symbol outline -> MUST stay deny + free inline outline
    const mediumTs = path.join(tmpDir, "service.ts");
    fs.writeFileSync(mediumTs, makeSourceTsLines(900), "utf8");
    const medTsSize = fs.statSync(mediumTs).size;
    assert.ok(medTsSize > 46080 && medTsSize <= 120 * 1024);
    const vMedTs = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-med-ts", toolCall: { name: "read_file", args: { Path: mediumTs } } },
      dbPath,
      optInEnv
    );
    assert.equal(vMedTs.decision, "deny", "Medium source code with symbols must keep deny + outline");
    assert.match(vMedTs.reason, /\[L\d+/);

    // 2. 150 KB source & 150 KB markdown (> 120 KiB) -> MUST stay deny
    const bigTs = path.join(tmpDir, "big.ts");
    fs.writeFileSync(bigTs, makeSourceTsLines(2400), "utf8");
    assert.ok(fs.statSync(bigTs).size > 150 * 1024);
    const vBigTs = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-big-ts", toolCall: { name: "read_file", args: { Path: bigTs } } },
      dbPath,
      optInEnv
    );
    assert.equal(vBigTs.decision, "deny");

    const bigMd = path.join(tmpDir, "big.md");
    fs.writeFileSync(bigMd, makeMarkdownLines(2100), "utf8");
    assert.ok(fs.statSync(bigMd).size > 150 * 1024);
    const vBigMd = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-big-md", toolCall: { name: "read_file", args: { Path: bigMd } } },
      dbPath,
      optInEnv
    );
    assert.equal(vBigMd.decision, "deny", "> 120 KiB markdown must stay deny");

    // 3. Tier 1 noise: package-lock.json, server.log, minified JSON -> MUST stay deny
    const lockFile = path.join(tmpDir, "package-lock.json");
    fs.writeFileSync(
      lockFile,
      "{\n" + Array.from({ length: 3000 }, (_, i) => `  "pkg-${String(i).padStart(4, "0")}": "1.0.0",`).join("\n") + '\n  "z": "1"\n}\n',
      "utf8"
    );
    const lockSize = fs.statSync(lockFile).size;
    assert.ok(lockSize > 46080 && lockSize <= 120 * 1024, `Expected 45 KiB < lockSize <= 120 KiB, got ${lockSize}`);
    const vLock = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-lock", toolCall: { name: "read_file", args: { Path: lockFile } } },
      dbPath,
      optInEnv
    );
    assert.equal(vLock.decision, "deny", "Tier 1 lockfile must stay deny");

    const logFile = path.join(tmpDir, "server.log");
    fs.writeFileSync(logFile, Array.from({ length: 1300 }, (_, i) => `2026-11-30 INFO request ${String(i).padStart(4, "0")} completed cleanly`).join("\n") + "\n", "utf8");
    const logSize = fs.statSync(logFile).size;
    assert.ok(logSize > 46080 && logSize <= 120 * 1024, `Expected 45 KiB < logSize <= 120 KiB, got ${logSize}`);
    const vLog = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-log", toolCall: { name: "read_file", args: { Path: logFile } } },
      dbPath,
      optInEnv
    );
    assert.equal(vLog.decision, "deny", "Tier 1 .log must stay deny");

    const minJson = path.join(tmpDir, "minified.json");
    fs.writeFileSync(minJson, JSON.stringify({ items: Array.from({ length: 2600 }, (_, i) => `item_${i}_payload_data`) }), "utf8");
    const minSize = fs.statSync(minJson).size;
    assert.ok(minSize > 46080 && minSize <= 120 * 1024, `Expected 45 KiB < minSize <= 120 KiB, got ${minSize}`);
    const vMin = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-min", toolCall: { name: "read_file", args: { Path: minJson } } },
      dbPath,
      optInEnv
    );
    assert.equal(vMin.decision, "deny", "Minified single-line JSON must stay deny");

    // 4. Sensitive .env and credentials.json (even with default sensitiveFileGuard=off AND with deny) -> MUST stay deny
    const envFile = path.join(tmpDir, ".env");
    fs.writeFileSync(envFile, Array.from({ length: 1400 }, (_, i) => `APP_CONFIG_ITEM_${i}=value_placeholder_${i}_xyz`).join("\n") + "\n", "utf8");
    const envSize = fs.statSync(envFile).size;
    assert.ok(envSize > 46080 && envSize <= 120 * 1024, `Expected 45 KiB < envSize <= 120 KiB, got ${envSize}`);
    const vEnvOff = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-env-off", toolCall: { name: "read_file", args: { Path: envFile } } },
      dbPath,
      optInEnv
    );
    assert.equal(vEnvOff.decision, "deny", "Sensitive .env must never auto-overwrite even if sensitiveFileGuard=off");

    const vEnvDeny = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-env-deny", toolCall: { name: "read_file", args: { Path: envFile } } },
      dbPath,
      { ...optInEnv, AGY_DART_SENSITIVE_FILE_GUARD: "deny" }
    );
    assert.equal(vEnvDeny.decision, "deny");
    assert.match(vEnvDeny.reason, /sensitive-file/i);

    const credJson = path.join(tmpDir, "credentials.json");
    fs.writeFileSync(
      credJson,
      JSON.stringify(Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`cred_${String(i).padStart(4, "0")}`, `placeholder_${i}_abcdef`])), null, 2) + "\n",
      "utf8"
    );
    const credSize = fs.statSync(credJson).size;
    assert.ok(credSize > 46080 && credSize <= 120 * 1024, `Expected 45 KiB < credSize <= 120 KiB, got ${credSize}`);
    const vCred = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-cred", toolCall: { name: "read_file", args: { Path: credJson } } },
      dbPath,
      optInEnv
    );
    assert.equal(vCred.decision, "deny", "credentials.json must never auto-overwrite");

    // 5. view_file & Claude Code bridge Read -> MUST stay deny (never emit StartLine/EndLine overwrite)
    const mdFile = path.join(tmpDir, "doc.md");
    fs.writeFileSync(mdFile, makeMarkdownLines(820), "utf8");

    const vViewFile = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-view", toolCall: { name: "view_file", args: { AbsolutePath: mdFile } } },
      dbPath,
      optInEnv
    );
    assert.equal(vViewFile.decision, "deny", "view_file must not trigger StartLine/EndLine head overwrite");

    const vClaudeBridge = runPreToolHook(
      {
        cwd: tmpDir,
        hook_event_name: "PreToolUse",
        session_id: "claude-sess-1",
        tool_name: "Read",
        tool_input: { file_path: mdFile }
      },
      dbPath,
      optInEnv
    );
    assert.equal(vClaudeBridge.hookSpecificOutput?.permissionDecision, "deny");
    assert.equal(vClaudeBridge.hookSpecificOutput?.updatedInput, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.10.8-head-4: repeated unbounded reads hit 2-strike read-dedup, byte-cap clamps long-line/16KB overwrites & symlink to .ts stays denied", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1108-head-reg-"));
  const dbPath = path.join(tmpDir, "context.db");
  const optInEnv = { AGY_DART_READ_GUARD_HEAD_OVERWRITE: "1" };

  try {
    const mdFile = path.join(tmpDir, "guide.md");
    fs.writeFileSync(mdFile, makeMarkdownLines(820), "utf8");

    // 1. Repeated identical unbounded calls must hit 2-strike read-dedup instead of looping forever
    const convLoop = "conv-unbounded-dedup";
    const call1 = runPreToolHook(
      { cwd: tmpDir, conversationId: convLoop, toolCall: { name: "read_file", args: { Path: mdFile } } },
      dbPath,
      optInEnv
    );
    assert.equal(call1.decision, "allow");
    assert.deepEqual(call1.overwrite, { StartLine: 1, EndLine: 250 });

    const call2 = runPreToolHook(
      { cwd: tmpDir, conversationId: convLoop, toolCall: { name: "read_file", args: { Path: mdFile } } },
      dbPath,
      optInEnv
    );
    assert.equal(call2.decision, "deny", "Second identical unbounded read must be caught by read-dedup");
    assert.match(call2.reason, /read-dedup/i);

    const call3 = runPreToolHook(
      { cwd: tmpDir, conversationId: convLoop, toolCall: { name: "read_file", args: { Path: mdFile } } },
      dbPath,
      optInEnv
    );
    assert.equal(call3.decision, "allow", "Strike-2 retry after read-dedup must be allowed with head overwrite");
    assert.deepEqual(call3.overwrite, { StartLine: 1, EndLine: 250 });

    // 2. Low maxReadBytes (16 KB) clamps EndLine strictly within 16 KB byte budget
    const lowCapVerdict = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-low-cap", toolCall: { name: "read_file", args: { Path: mdFile } } },
      dbPath,
      { ...optInEnv, AGY_DART_MAX_READ_BYTES: "16384" }
    );
    assert.equal(lowCapVerdict.decision, "allow");
    assert.equal(lowCapVerdict.overwrite.StartLine, 1);
    assert.ok(lowCapVerdict.overwrite.EndLine > 10 && lowCapVerdict.overwrite.EndLine < 250, `Expected EndLine clamped < 250 under 16 KB cap, got ${lowCapVerdict.overwrite.EndLine}`);
    const lowCapBytes = Buffer.byteLength(
      fs.readFileSync(mdFile, "utf8").split("\n").slice(0, lowCapVerdict.overwrite.EndLine).join("\n") + "\n",
      "utf8"
    );
    assert.ok(lowCapBytes <= 16384, `Overwritten slice (${lowCapBytes} B) must stay <= 16384 B`);

    // 3. Long-paragraph markdown (300 B/line, ~90 KB) clamps EndLine strictly within 45 KiB host cap
    const longLineMd = path.join(tmpDir, "long-paragraphs.md");
    fs.writeFileSync(
      longLineMd,
      Array.from({ length: 300 }, (_, i) => `Paragraph ${String(i + 1).padStart(3, "0")}: ${"word ".repeat(58)}`).join("\n") + "\n",
      "utf8"
    );
    const longSize = fs.statSync(longLineMd).size;
    assert.ok(longSize > 46080 && longSize <= 120 * 1024);
    const longVerdict = runPreToolHook(
      { cwd: tmpDir, conversationId: "conv-long-md", toolCall: { name: "read_file", args: { Path: longLineMd } } },
      dbPath,
      optInEnv
    );
    assert.equal(longVerdict.decision, "allow");
    assert.equal(longVerdict.overwrite.StartLine, 1);
    assert.ok(longVerdict.overwrite.EndLine < 250, `Expected EndLine clamped < 250 for 300 B/line doc, got ${longVerdict.overwrite.EndLine}`);
    const longSliceBytes = Buffer.byteLength(
      fs.readFileSync(longLineMd, "utf8").split("\n").slice(0, longVerdict.overwrite.EndLine).join("\n") + "\n",
      "utf8"
    );
    assert.ok(longSliceBytes <= 46080, `Overwritten slice (${longSliceBytes} B) must stay <= 46080 B`);

    // 4. Symlink with non-code extension pointing to a TypeScript file with symbols must stay denied
    const targetTs = path.join(tmpDir, "real-service.ts");
    fs.writeFileSync(targetTs, makeSourceTsLines(900), "utf8");
    const symCustom = path.join(tmpDir, "alias.custom");
    let symlinkCreated = false;
    try {
      fs.symlinkSync(targetTs, symCustom, "file");
      symlinkCreated = true;
    } catch {
      // Skip symlink assertion on unprivileged Windows environments without SeCreateSymbolicLinkPrivilege
    }
    if (symlinkCreated) {
      const symVerdict = runPreToolHook(
        { cwd: tmpDir, conversationId: "conv-sym-ts", toolCall: { name: "read_file", args: { Path: symCustom } } },
        dbPath,
        optInEnv
      );
      assert.equal(symVerdict.decision, "deny", "Symlink to .ts source with symbols must NOT bypass outline deny");
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

