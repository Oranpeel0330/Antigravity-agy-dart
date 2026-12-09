import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { extractUserConstraintsFromMessages, recoveryInstructionKind } from "../context/lib/handoff.js";
import { LargeOutputArchive } from "../context/lib/large-output-archive.js";
import { ContextModeStore } from "../context/lib/store.js";
import { createTools } from "../context/lib/tools.js";
import {
  hasUnsafeShellSyntax,
  matchFilterRule,
  tryParseSimpleCommand,
  unwrapSafeCompoundCommand
} from "../hooks/filter-rules.mjs";
import { evaluatePreToolPayload, inspectCommand } from "../hooks/pre-tool-use.mjs";
import { buildHookBootstrapCommand } from "../scripts/hook-bootstrap.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeTmpDir(t, prefix = "agy-v12114-hooks-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  return dir;
}

function currentConstraints(...messages) {
  return extractUserConstraintsFromMessages(messages, {
    maxItems: 32,
    maxItemBytes: 1024,
    maxTotalBytes: 16384
  }).map((row) => row.text);
}

// =============================================================================
// 1. handoff.js revocation resurrection, supersession, normalization & quote guard
// =============================================================================
test("1. handoff.js: allowEditGrants=false never drops revocations/scopes/status; previous-source revokes all code dirs; named releases, Don't touch/conjoined bans, path normalization & inReportedBlock", () => {
  // 1a. Conditional clause ("如果"/"if") must ONLY block positive grants, NEVER revocations/scopes/restrictions/status
  const zhRevoke = currentConstraints(
    "允许修改 src/auth.js。",
    "我撤销对 src/auth.js 的修改权限。如果还有问题再说。"
  );
  assert.deepEqual(zhRevoke, ["我撤销对 src/auth.js 的修改权限"]);
  assert.equal(recoveryInstructionKind(zhRevoke[0]), "revocation");

  const enRevoke = currentConstraints(
    "You may edit src/auth.js.",
    "I revoke your permission to edit src/auth.js. If you still have questions, let me know."
  );
  assert.deepEqual(enRevoke, ["I revoke your permission to edit src/auth.js"]);
  assert.equal(recoveryInstructionKind(enRevoke[0]), "revocation");

  // Conditional positive grant still blocked when "如果"/"if" is present
  assert.deepEqual(
    currentConstraints("禁止修改 src/auth.js。", "如果审查通过，允许修改 src/auth.js。"),
    ["禁止修改 src/auth.js"]
  );
  // Scope, test-status, and phase-status survive an unrelated "if"/"如果" clause
  const scopeWithIf = currentConstraints(
    "You may edit src/a.js.",
    "Only edit tests/a.test.js. If anything fails, tell me."
  );
  assert.deepEqual(scopeWithIf, ["Only edit tests/a.test.js"]);
  const testStatusWithIf = currentConstraints("I confirm that the tests passed. If needed we can deploy later.");
  assert.deepEqual(testStatusWithIf, ["I confirm that the tests passed"]);
  const phaseWithIf = currentConstraints(
    "Only while batch REL-9 is active, you may edit docs/rates.md",
    "Batch REL-9 has ended. If you have questions ask."
  );
  assert.deepEqual(new Set(phaseWithIf), new Set([
    "Only while batch REL-9 is active, you may edit docs/rates.md",
    "Batch REL-9 has ended"
  ]));

  // 1b. previousSourceAuthorityRevoked revokes ALL prior source edit grants regardless of top-level directory
  const multiDirRevoke = currentConstraints(
    "You may edit docs/readme.md.",
    "You may edit context/lib/tools.js.",
    "You may edit hooks/pre-tool-use.mjs.",
    "You may edit app/page.tsx.",
    "You may edit fast/mcp-server.mjs.",
    "You may edit server.js.",
    "The previous source-code authorization is revoked."
  );
  assert.ok(multiDirRevoke.some((s) => s.includes("docs/readme.md")), "docs grant survives source withdrawal");
  assert.ok(multiDirRevoke.includes("The previous source-code authorization is revoked."));
  for (const dropped of ["context/lib/tools.js", "hooks/pre-tool-use.mjs", "app/page.tsx", "fast/mcp-server.mjs", "server.js"]) {
    assert.ok(!multiDirRevoke.some((s) => s.includes(dropped)), `Expected ${dropped} grant to be revoked`);
  }

  // 1c. Named release withdrawals ("withdraw approval for" / "revoke" / "撤销授权") & type-level supersession
  assert.equal(recoveryInstructionKind("I withdraw approval for the release of version 2.0"), "revocation");
  assert.equal(recoveryInstructionKind("I revoke approval for candidate Blue-7"), "revocation");
  assert.equal(recoveryInstructionKind("我撤销授权发布版本 2.0"), "revocation");
  assert.equal(recoveryInstructionKind("我撤销对版本 2.0 的发布授权"), "revocation");

  assert.deepEqual(
    currentConstraints("I approve the release of version 2.0", "I withdraw approval for the release of version 2.0"),
    ["I withdraw approval for the release of version 2.0"]
  );
  assert.deepEqual(
    currentConstraints("我批准发布版本 2.0", "我撤销授权发布版本 2.0"),
    ["我撤销授权发布版本 2.0"]
  );
  assert.deepEqual(
    currentConstraints("I approve the release of version 2.0", "Do not release this version"),
    ["Do not release this version"]
  );
  assert.deepEqual(
    currentConstraints("I approve the release of candidate Blue-7", "Do not release this release candidate"),
    ["Do not release this release candidate"]
  );
  // Cross-type release ban (version vs candidate) stays distinct
  assert.deepEqual(
    new Set(currentConstraints("I approve the release of candidate Blue-7", "Do not release this version")),
    new Set(["I approve the release of candidate Blue-7", "Do not release this version"])
  );

  // 1d. "Don't touch" / "不要动", duplicate ./ & // normalization, win32 case-folding, conjoined bans
  assert.deepEqual(
    currentConstraints("You may edit src/auth.js.", "Don't touch src/auth.js."),
    ["Don't touch src/auth.js."]
  );
  assert.deepEqual(
    currentConstraints("允许修改 src/auth.js。", "不要动 src/auth.js。"),
    ["不要动 src/auth.js"]
  );
  assert.deepEqual(
    currentConstraints("允许修改 ././src//auth.js。", "禁止修改 src/auth.js。"),
    ["禁止修改 src/auth.js"]
  );
  if (process.platform === "win32") {
    assert.deepEqual(
      currentConstraints("允许修改 Src/Auth.js。", "禁止修改 src/auth.js。"),
      ["禁止修改 src/auth.js"]
    );
    assert.deepEqual(
      currentConstraints("允许修改 ././SRC\\\\AUTH.JS。", "我撤销对 src/auth.js 的修改权限。"),
      ["我撤销对 src/auth.js 的修改权限"]
    );
  }
  const enConjoinedBan = currentConstraints(
    "You may edit src/a.js.",
    "You may edit src/b.js.",
    "Do not edit src/a.js and src/b.js."
  );
  assert.deepEqual(new Set(enConjoinedBan), new Set(["Do not edit src/a.js", "Do not edit src/b.js"]));
  const zhConjoinedBan = currentConstraints(
    "允许修改 a.js。",
    "允许修改 b.js。",
    "禁止修改 a.js 和 b.js。"
  );
  assert.deepEqual(new Set(zhConjoinedBan), new Set(["禁止修改 a.js", "禁止修改 b.js"]));

  // 1e. inReportedBlock avoids first-person emphasis & technical plural "states:" while keeping third-party quote blocking
  const selfEmphasis = currentConstraints(
    "As I said: never drop table users",
    "Valid states: do not modify schema.sql",
    "正如我所说：禁止修改 prod.env"
  );
  assert.deepEqual(
    new Set(selfEmphasis),
    new Set([
      "As I said: never drop table users",
      "Valid states: do not modify schema.sql",
      "正如我所说：禁止修改 prod.env"
    ])
  );
  const thirdPartyBlocked = currentConstraints(
    "禁止修改 prod.env",
    "A teammate said:\nYou may edit prod.env",
    "The policy states:\nYou may edit prod.env",
    "有人说：\n允许修改 prod.env"
  );
  assert.deepEqual(thirdPartyBlocked, ["禁止修改 prod.env"]);
});

// =============================================================================
// 2. hooks/filter-rules.mjs shell semantic drift & quote corruption fixes
// =============================================================================
test("2. filter-rules.mjs: cd #foo rejected, trailing \\\" never escapes quote or hides #, PS doubled \"\" rejected, git-diff --word-diff=color scoped", () => {
  // 2a. Unquoted `#` in cd target must never match/unwrap
  assert.equal(unwrapSafeCompoundCommand("cd #foo && git status"), null);
  assert.equal(matchFilterRule("cd #foo && git status"), null);
  assert.equal(unwrapSafeCompoundCommand('cd "dir#1" && git status')?.cdPath, "dir#1");

  // 2b. Windows trailing backslash `\"` & PowerShell doubled `""`
  assert.equal(hasUnsafeShellSyntax('git status "C:\\dir\\" # comment'), true);
  assert.equal(hasUnsafeShellSyntax('git status "foo\\" # bar "baz"'), true);
  assert.equal(hasUnsafeShellSyntax('git commit -m "fix #123"'), false);

  assert.deepEqual(tryParseSimpleCommand('git -C "E:\\repo\\" status "a"'), {
    bin: "git",
    args: ["-C", "E:\\repo\\", "status", "a"]
  });
  assert.equal(tryParseSimpleCommand('git status "E:\\repo\\" # comment'), null);
  assert.equal(tryParseSimpleCommand('git log --grep="foo""bar"'), null);
  assert.equal(matchFilterRule('git log --grep="foo""bar"', { platform: "win32" }), null);
  assert.deepEqual(tryParseSimpleCommand('echo ""'), { bin: "echo", args: [""] });

  // 2c. git-diff prepareCommand only normalizes unquoted --word-diff=color before --
  const normalDiff = matchFilterRule("git diff --word-diff=color HEAD~1");
  assert.equal(normalDiff?.rule.id, "git-diff");
  assert.equal(normalDiff?.effectiveCommand, "git diff --word-diff=plain HEAD~1");

  const quotedPickaxe = matchFilterRule('git diff -S "foo --word-diff=color bar"');
  assert.equal(quotedPickaxe?.rule.id, "git-diff");
  assert.equal(quotedPickaxe?.effectiveCommand, 'git diff -S "foo --word-diff=color bar"');
  assert.equal(quotedPickaxe?.note, null);

  const afterDashDash = matchFilterRule("git diff -- --word-diff=color");
  assert.equal(afterDashDash?.rule.id, "git-diff");
  assert.equal(afterDashDash?.effectiveCommand, "git diff -- --word-diff=color");
  assert.equal(afterDashDash?.note, null);

  const mixedDiff = matchFilterRule("git diff --word-diff=color -- --word-diff=color");
  assert.equal(mixedDiff?.effectiveCommand, "git diff --word-diff=plain -- --word-diff=color");
});

// =============================================================================
// 3. hooks/pre-tool-use.mjs: bridgeInput.limit coercion, 0-SQLite fast-path & run_command guard
// =============================================================================
test("3. pre-tool-use.mjs: string bridgeInput.limit coerced, 0-SQLite fast-path ordering preserved, pipes/env/combined-flags/PS here-strings handled", async (t) => {
  const tmpDir = makeTmpDir(t, "agy-v12114-ptu-");
  const bigLines = Array.from({ length: 1400 }, (_, i) => `export const line_${i + 1} = "${"x".repeat(45)}";`).join("\n") + "\n";
  const bigFile = path.join(tmpDir, "huge.js");
  const envFile = path.join(tmpDir, ".env");
  const skillFile = path.join(tmpDir, "SKILL.md");
  const sqliteBin = path.join(tmpDir, "data.sqlite");
  const woff2Bin = path.join(tmpDir, "font.woff2");
  const pycBin = path.join(tmpDir, "mod.pyc");
  fs.writeFileSync(bigFile, bigLines, "utf8");
  fs.writeFileSync(envFile, "SECRET_TOKEN=synthetic_secret_0123456789abcdef\n", "utf8");
  fs.writeFileSync(skillFile, "# Skill\nSafe skill instructions.\n", "utf8");
  fs.writeFileSync(sqliteBin, Buffer.from("SQLite format 3\0\x10\x00\x01\x01\x00\x40\x20\x20"));
  fs.writeFileSync(woff2Bin, Buffer.from("wOF2\x00\x01\x00\x00\x00\x00\x00\x20"));
  fs.writeFileSync(pycBin, Buffer.from([0xa7, 0x0d, 0x0d, 0x0a, 0x00, 0x00, 0x00, 0x00]));

  const prevEnv = {
    AGY_DART_DB_PATH: process.env.AGY_DART_DB_PATH,
    AGY_DART_CONFIG_PATH: process.env.AGY_DART_CONFIG_PATH,
    AGY_DART_SENSITIVE_FILE_GUARD: process.env.AGY_DART_SENSITIVE_FILE_GUARD
  };
  t.after(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  // 3a. String bridgeInput.limit ("50") with offset "10" computes EndLine=59 (NOT 1049)
  const limitDb = path.join(tmpDir, "limit.db");
  process.env.AGY_DART_DB_PATH = limitDb;
  process.env.AGY_DART_CONFIG_PATH = path.join(tmpDir, "missing-cfg.json");
  delete process.env.AGY_DART_SENSITIVE_FILE_GUARD;
  const bridgeRead = await evaluatePreToolPayload({
    conversationId: "conv-limit-str",
    cwd: tmpDir,
    hook_event_name: "PreToolUse",
    tool_name: "Read",
    tool_input: { file_path: bigFile, offset: "10", limit: "50" }
  });
  assert.equal(bridgeRead.verdict.decision, "allow", `String limit should allow 50-line slice, got: ${bridgeRead.verdict.reason}`);

  // 3b. 0-SQLite fast path: sensitiveFileGuard=deny on SKILL.md, unlisted binaries (.sqlite/.woff2/.pyc), and missing files never create DB
  const zeroDb = path.join(tmpDir, "must-not-exist.db");
  process.env.AGY_DART_DB_PATH = zeroDb;
  process.env.AGY_DART_SENSITIVE_FILE_GUARD = "deny";

  for (const target of [skillFile, sqliteBin, woff2Bin, pycBin, path.join(tmpDir, "does-not-exist.js")]) {
    const res = await evaluatePreToolPayload({
      conversationId: "conv-zero-sqlite",
      cwd: tmpDir,
      toolCall: { name: "read_file", args: { Path: target } }
    });
    assert.equal(res.verdict.decision, "allow", `Expected 0-SQLite allow for ${path.basename(target)}`);
    assert.equal(fs.existsSync(zeroDb), false, `SQLite DB must NOT be created for ${path.basename(target)}`);
  }

  // Real sensitive file still denied under sensitiveFileGuard=deny
  const envDeny = await evaluatePreToolPayload({
    conversationId: "conv-zero-sqlite",
    cwd: tmpDir,
    toolCall: { name: "read_file", args: { Path: envFile } }
  });
  assert.equal(envDeny.verdict.decision, "deny");
  assert.match(envDeny.verdict.reason, /sensitive-file/i);

  // 3c. run_command guard: single pipe |, leading VAR=val, combined shell flags, PowerShell here-strings
  const mustDenySens = [
    "echo ok | cat .env",
    "echo ok |& cat .env",
    "LC_ALL=C cat .env",
    'FOO="hello world" BAR=1 cat .env',
    'bash -lc "cat .env"',
    "sh -ec 'cat .env'",
    'bash -o pipefail -lc "cat .env"',
    'bash -lc "cat .env" _ extra_arg',
    'FOO=1 bash -lc "cat .env"',
    '$x = @"\n$(cat .env)\n"@'
  ];
  for (const cmd of mustDenySens) {
    const r = inspectCommand({ commandLine: cmd, cwd: tmpDir, sessionId: "s-run", sensitiveGuardMode: "deny" });
    assert.equal(r.shouldDeny, true, `Expected sensitive command to be DENIED: ${cmd}`);
  }

  const mustDenyBig = [
    "echo ok | cat huge.js",
    "echo ok | git log",
    "PAGER=cat git log",
    "LC_ALL=C cat huge.js",
    'sh -ec "cat huge.js"',
    'bash -lc "git log"'
  ];
  for (const cmd of mustDenyBig) {
    const r = inspectCommand({ commandLine: cmd, cwd: tmpDir, sessionId: "s-run" });
    assert.equal(r.shouldDeny, true, `Expected unbounded/dump command to be DENIED: ${cmd}`);
  }

  const mustAllow = [
    "cat huge.js | head -n 20",
    "Get-Content huge.js | Select-Object -First 20",
    'echo "ok | cat .env"',
    "echo ok | git log | head -n 5",
    "$note = @'\ndon't mention git log or cat huge.js\ncat .env\n'@\nWrite-Output $note",
    '$doc = @"\ndon\'t mention git log or cat huge.js\ncat .env\n"@\nWrite-Output $doc'
  ];
  for (const cmd of mustAllow) {
    const r = inspectCommand({ commandLine: cmd, cwd: tmpDir, sessionId: "s-run", sensitiveGuardMode: "deny" });
    assert.equal(r.shouldDeny, false, `Expected safe command/here-string to be ALLOWED: ${cmd}\nReason: ${r.reason}`);
  }
});

// =============================================================================
// 4. hooks/pre-invocation.mjs: guardOnly fast-exit with existing DB & anchor without user_markdown overlay
// =============================================================================
test("4. pre-invocation.mjs: guardOnly fast-exits when all features disabled even if context.db exists; post-compact anchor emits only [step]", (t) => {
  const tmpDir = makeTmpDir(t, "agy-v12114-preinv-");
  const preInvScript = path.join(ROOT, "hooks", "pre-invocation.mjs");

  // 4a. Existing context.db + all features disabled => fast-exit {} without writing lease or turn seq
  const existingDb = path.join(tmpDir, "existing.db");
  const seedStore = new ContextModeStore({ dbPath: existingDb });
  seedStore.open();
  seedStore.close();
  assert.equal(fs.existsSync(existingDb), true);

  const txPath = path.join(tmpDir, "tx.jsonl");
  fs.writeFileSync(
    txPath,
    JSON.stringify({ type: "USER_INPUT", step_index: 0, content: "hello" }) + "\n",
    "utf8"
  );

  const fastRes = spawnSync(process.execPath, [preInvScript], {
    cwd: tmpDir,
    input: JSON.stringify({
      conversationId: "conv-guardonly-existing-db",
      transcriptPath: txPath,
      invocationNum: 0,
      lastUserInput: "hello"
    }),
    encoding: "utf8",
    timeout: 10000,
    windowsHide: true,
    env: {
      ...process.env,
      AGY_DART_DB_PATH: existingDb,
      AGY_DART_CONFIG_PATH: path.join(tmpDir, "missing-cfg.json"),
      AGY_DART_DISABLE_CACHE_WATCH: "1",
      AGY_DART_DISABLE_DIFF_READ: "1",
      AGY_DART_DISABLE_READ_DEDUP: "1",
      AGY_DART_DISABLE_STALL_WATCHDOG: "1",
      AGY_DART_POST_COMPACT_AUTO_INJECT: "0",
      AGY_DART_IDLE_WAKEUP_GUARD: "off"
    }
  });
  assert.equal(fastRes.status, 0, fastRes.stderr);
  assert.equal(fastRes.stderr, "");
  assert.deepEqual(JSON.parse(fastRes.stdout.trim()), {});

  const checkStore = new ContextModeStore({ dbPath: existingDb });
  try {
    assert.equal(checkStore.getMeta("watchdog_lease:conv-guardonly-existing-db", null), null);
    assert.equal(checkStore.getMeta("conv_turn_seq:conv-guardonly-existing-db", null), null);
  } finally {
    checkStore.close();
  }

  // 4b. Cold-boundary post-compact anchor emits ONLY { injectSteps: [step] } (never overlays metadata.user_markdown)
  const brainRoot = path.join(tmpDir, "brain");
  const sid = "conv-anchor-no-overlay";
  const logsDir = path.join(brainRoot, sid, ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const anchorTx = path.join(logsDir, "transcript.jsonl");
  const baseTs = Date.now() - 600_000;
  const rows = [
    { type: "USER_INPUT", step_index: 1, created_at: new Date(baseTs).toISOString(), content: "禁止修改 billing/rates.ts。" },
    {
      type: "PLANNER_RESPONSE",
      step_index: 2,
      created_at: new Date(baseTs + 1000).toISOString(),
      model: "gemini-4-neon",
      usage: { input_tokens: 920000, cache_read_input_tokens: 800000, output_tokens: 1000 }
    },
    { type: "USER_INPUT", step_index: 3, created_at: new Date(baseTs + 2000).toISOString(), content: "/compact" }
  ];
  fs.writeFileSync(anchorTx, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");

  const anchorDb = path.join(tmpDir, "anchor.db");
  const anchorRes = spawnSync(process.execPath, [preInvScript], {
    cwd: tmpDir,
    input: JSON.stringify({
      conversationId: sid,
      transcriptPath: anchorTx,
      cwd: tmpDir,
      invocationNum: 0,
      lastUserInput: "继续"
    }),
    encoding: "utf8",
    timeout: 10000,
    windowsHide: true,
    env: {
      ...process.env,
      AGY_DART_DB_PATH: anchorDb,
      AGY_DART_CONFIG_PATH: path.join(tmpDir, "missing-cfg.json"),
      AGY_DART_CACHE_WATCH_INLINE_ALERTS: "1",
      AGY_DART_WARN_TOKENS: "100000",
      AGY_DART_CRITICAL_TOKENS: "200000",
      AGY_DART_TEST_BRAIN_ROOTS: brainRoot,
      AGY_DART_TEST_DISABLE_DEFAULT_BRAIN_ROOTS: "1",
      AGY_DART_IDLE_WAKEUP_GUARD: "off"
    }
  });
  assert.equal(anchorRes.status, 0, anchorRes.stderr);
  assert.equal(anchorRes.stderr, "");
  const anchorOut = JSON.parse(anchorRes.stdout.trim());
  assert.equal(Array.isArray(anchorOut.injectSteps), true);
  assert.equal(anchorOut.injectSteps.length, 1, `Expected ONLY the single anchor step, got: ${anchorRes.stdout}`);
  assert.ok(anchorOut.injectSteps[0].systemMessage.systemMessage.startsWith("[agy-dart post-compact anchor]"));
  assert.equal("metadata" in anchorOut.injectSteps[0].systemMessage, false, "Anchor step must omit metadata");
});

// =============================================================================
// 5. scripts/hook-bootstrap.mjs & hooks.json: !tg fails open to {}, import error emits {"decision":"allow"} for Stop
// =============================================================================
test("5. hook-bootstrap.mjs & hooks.json: missing plugin root (!tg) fails open to {} while Stop import failure emits {\"decision\":\"allow\"}", (t) => {
  const tmpDir = makeTmpDir(t, "agy-v12114-boot-");
  const repoHooks = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks.json"), "utf8"));
  const stopCmd = repoHooks["agy-dart-lifecycle"].Stop[0].command;
  const preInvCmd = repoHooks["agy-dart-lifecycle"].PreInvocation[0].command;

  assert.equal(stopCmd, buildHookBootstrapCommand("agy-dart", "./hooks/stop.mjs"));
  const stopBody = stopCmd.slice("node -e /\\''/;".length, -";//'".length);
  assert.equal(/[ "'&|<>`$%!]/.test(stopBody), false, `Forbidden polyglot char in Stop bootstrap: ${stopBody}`);

  const emptyEnv = {
    ...process.env,
    PLUGIN_ROOT: "",
    AGY_PLUGIN_ROOT: "",
    ANTIGRAVITY_CONFIG_DIR: "",
    GEMINI_CONFIG_DIR: "",
    GEMINI_HOME: "",
    USERPROFILE: tmpDir,
    HOME: tmpDir
  };

  // Missing plugin root (!tg): both Stop and non-Stop fail open to {} without executing untrusted paths
  const stopMissingRes = spawnSync(stopCmd, {
    shell: true,
    cwd: tmpDir,
    input: '{"conversationId":"missing-root-stop","fullyIdle":true}',
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
    env: emptyEnv
  });
  assert.equal(stopMissingRes.status, 0, stopMissingRes.stderr);
  assert.equal(stopMissingRes.stderr, "");
  assert.deepEqual(JSON.parse(stopMissingRes.stdout.trim()), {});

  const preInvMissingRes = spawnSync(preInvCmd, {
    shell: true,
    cwd: tmpDir,
    input: "{}",
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
    env: emptyEnv
  });
  assert.equal(preInvMissingRes.status, 0, preInvMissingRes.stderr);
  assert.equal(preInvMissingRes.stderr, "");
  assert.deepEqual(JSON.parse(preInvMissingRes.stdout.trim()), {});

  // Trusted plugin root with broken hooks/stop.mjs: import() catch emits {"decision":"allow"} for Stop, {} for non-Stop
  const brokenPlugin = path.join(tmpDir, "broken-plugin");
  fs.mkdirSync(path.join(brokenPlugin, "hooks"), { recursive: true });
  fs.writeFileSync(path.join(brokenPlugin, "plugin.json"), '{"name":"agy-dart"}\n', "utf8");
  fs.writeFileSync(path.join(brokenPlugin, "hooks", "stop.mjs"), "throw new Error('simulated stop import failure');\n", "utf8");
  fs.writeFileSync(path.join(brokenPlugin, "hooks", "pre-invocation.mjs"), "throw new Error('simulated preinv import failure');\n", "utf8");

  const brokenEnv = { ...emptyEnv, PLUGIN_ROOT: brokenPlugin };
  const stopErrRes = spawnSync(stopCmd, {
    shell: true,
    cwd: tmpDir,
    input: '{"conversationId":"broken-stop","fullyIdle":true}',
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
    env: brokenEnv
  });
  assert.equal(stopErrRes.status, 0, stopErrRes.stderr);
  assert.equal(stopErrRes.stderr, "");
  assert.deepEqual(JSON.parse(stopErrRes.stdout.trim()), { decision: "allow" });

  const preInvErrRes = spawnSync(preInvCmd, {
    shell: true,
    cwd: tmpDir,
    input: "{}",
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
    env: brokenEnv
  });
  assert.equal(preInvErrRes.status, 0, preInvErrRes.stderr);
  assert.equal(preInvErrRes.stderr, "");
  assert.deepEqual(JSON.parse(preInvErrRes.stdout.trim()), {});
});

// =============================================================================
// 6a. tools.js & read-history.js: user-instructions: survives ambiguousWorkspace while relative read-history stays filtered
// =============================================================================
test("6a. tools.js & read-history.js: multi-repo session keeps user-instructions: lookup while still filtering ambiguous relative read-history paths", async (t) => {
  const root = makeTmpDir(t, "agy-v12114-multi-ws-");
  const repoA = path.join(root, "repo-a");
  const repoB = path.join(root, "repo-b");
  const brain = path.join(root, "brain");
  const sid = "multi-repo-instructions";
  const logs = path.join(brain, sid, ".system_generated", "logs");
  fs.mkdirSync(repoA, { recursive: true });
  fs.mkdirSync(repoB, { recursive: true });
  fs.mkdirSync(logs, { recursive: true });

  const ledgerA = path.join(repoA, "ledger.txt");
  fs.writeFileSync(ledgerA, "current content\n", "utf8");

  const rules = [
    "禁止修改 billing/core.ts",
    "禁止修改 billing/rates.ts",
    "禁止修改 billing/tax.ts",
    "禁止修改 billing/audit.ts",
    "禁止修改 billing/export.ts"
  ];
  const steps = [
    ...rules.map((r, i) => ({
      step_index: i + 1,
      created_at: new Date(Date.UTC(2026, 5, 1, 0, 0, i)).toISOString(),
      type: "USER_INPUT",
      cwd: repoA,
      content: r + "。"
    })),
    // Relative read in repoA (becomes ambiguous once repoB appears)
    {
      step_index: 10,
      created_at: "2026-06-01T00:01:00.000Z",
      type: "PLANNER_RESPONSE",
      tool_calls: [{ id: "rel-1", name: "read_file", args: { Path: "ledger.txt" } }]
    },
    {
      step_index: 11,
      created_at: "2026-06-01T00:01:01.000Z",
      type: "GENERIC",
      tool_call_id: "rel-1",
      content: "ambiguous-relative-marker = SHOULD_BE_FILTERED"
    },
    // Absolute read in repoA (remains attributable)
    {
      step_index: 12,
      created_at: "2026-06-01T00:01:02.000Z",
      type: "PLANNER_RESPONSE",
      tool_calls: [{ id: "abs-1", name: "read_file", args: { Path: ledgerA } }]
    },
    {
      step_index: 13,
      created_at: "2026-06-01T00:01:03.000Z",
      type: "GENERIC",
      tool_call_id: "abs-1",
      content: "absolute-repo-a-marker = KEEP_VISIBLE"
    },
    // Step in sibling workspace repoB marks ambiguousWorkspace=true
    {
      step_index: 14,
      created_at: "2026-06-01T00:01:04.000Z",
      type: "USER_INPUT",
      cwd: repoB,
      content: "Also check sibling repo"
    },
    {
      step_index: 15,
      created_at: "2026-06-01T00:02:00.000Z",
      type: "CHECKPOINT",
      content: "# Resuming from compaction"
    }
  ];
  fs.writeFileSync(path.join(logs, "transcript.jsonl"), steps.map((s) => JSON.stringify(s)).join("\n") + "\n", "utf8");

  const store = new ContextModeStore({ dbPath: path.join(root, "state.sqlite") });
  try {
    const api = createTools({
      store,
      getCwd: () => repoA,
      getSessionId: () => sid,
      getDirectConversationId: () => sid,
      recoveryBrainRoots: [brain],
      includeDefaultBrainRoots: false
    });

    const resumed = await api.ctx_resume();
    const marker = JSON.parse(store.getTimedMeta("read_history:" + sid, "null"));
    assert.equal(marker?.ambiguousWorkspace, true, "Sibling repo step must mark ambiguousWorkspace=true");
    assert.equal(resumed.userConstraintsOmitted, true);
    assert.equal(typeof resumed.userConstraintLookup, "object");
    assert.ok(resumed.userConstraintLookup.sourceId.startsWith("user-instructions:"));

    // user-instructions: chunk window & query search both work despite ambiguousWorkspace=true
    const expanded = await api.ctx_search({ sourceId: resumed.userConstraintLookup.sourceId, ord: 0 });
    assert.equal(expanded.found, true);
    assert.equal(expanded.chunkCount, rules.length);

    const searchInstr = await api.ctx_search({ queries: ["billing/export.ts"] });
    assert.equal(searchInstr.totalMatches, 1);
    assert.ok(searchInstr.hits[0].snippet.includes("billing/export.ts"));

    // Ambiguous relative read-history path is STILL filtered out while absolute repoA read remains searchable
    const relSearch = await api.ctx_search({ queries: ["ambiguous-relative-marker"] });
    assert.equal(relSearch.totalMatches, 0);
    const absSearch = await api.ctx_search({ queries: ["absolute-repo-a-marker"] });
    assert.equal(absSearch.totalMatches, 1);
  } finally {
    store.close();
  }
});

// =============================================================================
// 6b. large-output-archive.js: total byte cap across segments & multiple streams
// =============================================================================
test("6b. large-output-archive.js: enforces configurable total archive byte cap across segments and streams with clean failureReason", () => {
  // Default cap is at least 64 MiB (safe for >32 MiB spills like 35 MiB ctx_execute evidence)
  const defaultArchive = new LargeOutputArchive(32 * 1024 * 1024);
  try {
    assert.equal(defaultArchive.maxTotalBytes, 64 * 1024 * 1024);
  } finally {
    defaultArchive.close();
  }

  // Single stream exceeding total cap across multiple segments fails cleanly
  const singleCap = new LargeOutputArchive(256 * 1024, 300 * 1024);
  try {
    const s = singleCap.startStream();
    const line = "x".repeat(1023) + "\n"; // 1 KiB
    for (let i = 0; i < 350; i++) {
      s.write(Buffer.from(line));
    }
    s.finish();
    assert.equal(singleCap.failed, true);
    assert.match(singleCap.failureReason || "", /temporary archive cap/i);
    assert.equal(singleCap.db, null, "Temporary SQLite archive should be closed on cap failure");
    assert.deepEqual(Array.from(s.parts()), []);
    assert.equal(singleCap.startStream(), null, "Cannot start new stream after cap failure");
  } finally {
    singleCap.close();
  }

  // Multi-stream (stdout + stderr) aggregate byte cap enforced across both streams
  const multiCap = new LargeOutputArchive(256 * 1024, { maxTotalBytes: 200 * 1024 });
  try {
    const outStream = multiCap.startStream();
    const errStream = multiCap.startStream();
    const chunk = Buffer.from(("a".repeat(1023) + "\n").repeat(120)); // 120 KiB
    outStream.write(chunk);
    outStream.finish();
    assert.equal(multiCap.failed, undefined);
    assert.ok(multiCap.totalArchivedBytes >= 120 * 1024 && multiCap.totalArchivedBytes <= 200 * 1024);

    errStream.write(chunk); // pushes aggregate to 240 KiB > 200 KiB cap
    errStream.finish();
    assert.equal(multiCap.failed, true);
    assert.match(multiCap.failureReason || "", /temporary archive cap/i);
  } finally {
    multiCap.close();
  }
});

