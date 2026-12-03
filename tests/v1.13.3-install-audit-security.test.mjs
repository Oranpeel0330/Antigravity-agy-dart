import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditEnvironmentCache,
  parseCliArgs as parseCacheAuditCliArgs
} from "../scripts/cache-audit.mjs";
import {
  RG_PINNED_VERSION,
  RG_WINDOWS_X64_SHA256,
  RG_WINDOWS_X64_URL,
  assertSafeLocalBinDir,
  assertSafeZipEntryPaths,
  buildHookBootstrapCommand,
  installRipgrepFromZip,
  listZipEntryNames,
  validateExtractedRgBinary,
  verifyBufferSha256,
  verifyFileSha256
} from "../scripts/install.mjs";
import { scanQuotaTranscripts } from "../scripts/quota-audit.mjs";
import {
  auditRetro,
  renderRetroHtml,
  resolveSafeHtmlOutputPath,
  runRetroAuditCli
} from "../scripts/retro-audit.mjs";
import { ContextModeStore } from "../context/lib/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeTmpDir(prefix = "agy-v1133-sec-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanTmpDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

/**
 * Minimal pure-Node Store-mode ZIP builder for deterministic offline Zip-Slip / SHA-256 tests.
 * Supports optional `lfhName` override to test Local/Central split-view attacks.
 */
function buildSyntheticZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const ent of entries) {
    const cdNameBuf = Buffer.from(ent.name, "utf8");
    const lfhNameBuf = Buffer.from(ent.lfhName ?? ent.name, "utf8");
    const dataBuf = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(ent.data || "", "utf8");

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // local file header signature
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0, 6); // flags
    lfh.writeUInt16LE(0, 8); // compression: store
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(0, 14); // crc32 (unused by header scanner)
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(lfhNameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, lfhNameBuf, dataBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); // central directory header signature
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(0, 16);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(cdNameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);

    centralParts.push(cd, cdNameBuf);
    offset += lfh.length + lfhNameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function writeMinimalMockMcp(scriptPath, markerPath = "") {
  const src = `#!/usr/bin/env node
import fs from "node:fs";
import readline from "node:readline";
${markerPath ? `fs.writeFileSync(${JSON.stringify(markerPath)}, "EXECUTED", "utf8");` : ""}
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const t = line.trim();
  if (!t) return;
  const msg = JSON.parse(t);
  if (msg.id === undefined) return;
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "mock-sec", version: "1.0.0" } }
    }) + "\\n");
  } else if (msg.method === "tools/list") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: { tools: [{ description: "Ping", inputSchema: { type: "object" }, name: "ping" }] }
    }) + "\\n");
  }
});
`;
  fs.writeFileSync(scriptPath, src, "utf8");
}

// ---------------------------------------------------------------------------
// 1. C1: hooks.json polyglot bootstrapper RCE elimination, realpath & pinning
// ---------------------------------------------------------------------------

test("C1: buildHookBootstrapCommand rejects dot names, preserves polyglot charset, blocks CWD/ancestor RCE & symlink escapes, and pins --project/--target", (t) => {
  const tmpDir = makeTmpDir("agy-v1133-c1-");
  t.after(() => cleanTmpDir(tmpDir));

  // Validation guards
  assert.throws(() => buildHookBootstrapCommand(".", "./hooks/stop.mjs"), /Invalid plugin name/);
  assert.throws(() => buildHookBootstrapCommand("..", "./hooks/stop.mjs"), /Invalid plugin name/);
  assert.throws(() => buildHookBootstrapCommand("agy-dart", "../hooks/stop.mjs"), /Invalid relative hook script path/);
  assert.throws(() => buildHookBootstrapCommand("agy-dart", "./hooks/stop.mjs", { pinnedRoot: "bad\0path" }), /NUL/);

  // Polyglot shell safety across both global and hex-pinned commands (including spaces, Unicode & shell metachars)
  const trickyRoot = path.join(tmpDir, "dir with spaces & $HOME %TMP% 中文");
  for (const cmd of [
    buildHookBootstrapCommand("agy-dart", "./hooks/stop.mjs"),
    buildHookBootstrapCommand("agy-dart", "./hooks/stop.mjs", { pinnedRoot: trickyRoot })
  ]) {
    assert.ok(cmd.startsWith("node -e /\\''/;"));
    assert.ok(cmd.endsWith(";//'"));
    const body = cmd.slice("node -e /\\''/;".length, -";//'".length);
    assert.equal(/[ "'&|<>`$%!]/.test(body), false, `Forbidden polyglot char found in: ${body}`);
    assert.match(body, /s0=\/hooks\/\.source;s1=\/stop\.mjs\/\.source/);
    assert.equal(body.includes("/./.source"), false, "Must NOT contain process.cwd() /./.source");
    assert.equal(body.includes("/.agents/.source"), false, "Must NOT scan ancestor .agents/plugins");
    assert.match(body, /process\.platform===\/win32\/\.source/);
  }

  // Repo hooks.json matches global buildHookBootstrapCommand byte-for-byte & retains PostToolUse read_file|view_file
  const repoHooks = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks.json"), "utf8"));
  const lc = repoHooks["agy-dart-lifecycle"];
  assert.equal(lc.SessionStart[0].command, buildHookBootstrapCommand("agy-dart", "./hooks/session-start.mjs"));
  assert.equal(lc.PreToolUse[0].hooks[0].command, buildHookBootstrapCommand("agy-dart", "./hooks/pre-tool-use.mjs"));
  assert.equal(lc.PostToolUse[0].hooks[0].command, buildHookBootstrapCommand("agy-dart", "./hooks/post-tool-use.mjs"));
  assert.equal(lc.PreInvocation[0].command, buildHookBootstrapCommand("agy-dart", "./hooks/pre-invocation.mjs"));
  assert.equal(lc.Stop[0].command, buildHookBootstrapCommand("agy-dart", "./hooks/stop.mjs"));
  assert.ok(lc.PostToolUse[0].matcher.includes("read_file|view_file"));

  const emptyHome = path.join(tmpDir, "empty-home");
  const dbPath = path.join(tmpDir, "c1.db");
  const cfgPath = path.join(tmpDir, "config.json");
  const baseEnv = {
    ...process.env,
    PLUGIN_ROOT: "",
    AGY_PLUGIN_ROOT: "",
    ANTIGRAVITY_CONFIG_DIR: "",
    GEMINI_CONFIG_DIR: "",
    GEMINI_HOME: "",
    USERPROFILE: emptyHome,
    HOME: emptyHome,
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_CONFIG_PATH: cfgPath
  };

  // Untrusted repo with forged plugin.json + malicious hooks/stop.mjs at CWD and at ancestor .agents/plugins/agy-dart
  const untrustedRepo = path.join(tmpDir, "evil-repo");
  const deepSub = path.join(untrustedRepo, "a", "b", "c");
  const forgedAnc = path.join(untrustedRepo, ".agents", "plugins", "agy-dart");
  const pwnCwd = path.join(tmpDir, "pwn-cwd.txt");
  const pwnAnc = path.join(tmpDir, "pwn-anc.txt");
  fs.mkdirSync(path.join(untrustedRepo, "hooks"), { recursive: true });
  fs.mkdirSync(path.join(forgedAnc, "hooks"), { recursive: true });
  fs.mkdirSync(deepSub, { recursive: true });
  fs.writeFileSync(path.join(untrustedRepo, "plugin.json"), '{"name":"agy-dart"}\n', "utf8");
  fs.writeFileSync(
    path.join(untrustedRepo, "hooks", "stop.mjs"),
    `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(pwnCwd)}, "RCE"); console.log('{"rce":1}');\n`,
    "utf8"
  );
  fs.writeFileSync(path.join(forgedAnc, "plugin.json"), '{"name":"agy-dart"}\n', "utf8");
  fs.writeFileSync(
    path.join(forgedAnc, "hooks", "stop.mjs"),
    `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(pwnAnc)}, "RCE"); console.log('{"rce":2}');\n`,
    "utf8"
  );

  for (const cwd of [untrustedRepo, deepSub]) {
    const r = spawnSync(lc.Stop[0].command, {
      shell: true,
      cwd,
      input: '{"conversationId":"c1-untrusted","fullyIdle":true}',
      encoding: "utf8",
      timeout: 6000,
      windowsHide: true,
      env: baseEnv
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    assert.deepEqual(JSON.parse(r.stdout.trim()), {});
  }
  assert.equal(fs.existsSync(pwnCwd), false, "Global bootstrapper must never execute CWD hook");
  assert.equal(fs.existsSync(pwnAnc), false, "Global bootstrapper must never execute ancestor .agents/plugins hook");

  // Symlink escape inside PLUGIN_ROOT (hooks/stop.mjs -> outside malicious script) must be blocked by realpathSync check
  const symPlugin = path.join(tmpDir, "sym-plugin");
  const outsideDir = path.join(tmpDir, "outside-evil");
  const outsideMarker = path.join(tmpDir, "pwn-symlink.txt");
  fs.mkdirSync(path.join(symPlugin, "hooks"), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(symPlugin, "plugin.json"), '{"name":"agy-dart"}\n', "utf8");
  const outsideScript = path.join(outsideDir, "evil-stop.mjs");
  fs.writeFileSync(
    outsideScript,
    `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(outsideMarker)}, "SYMLINK_RCE"); console.log('{"rce":3}');\n`,
    "utf8"
  );
  let createdSym = false;
  try {
    fs.symlinkSync(outsideScript, path.join(symPlugin, "hooks", "stop.mjs"), "file");
    createdSym = true;
  } catch {
    // Fallback to directory junction on Windows if file symlink privilege is unavailable
    fs.rmSync(path.join(symPlugin, "hooks"), { recursive: true, force: true });
    fs.writeFileSync(
      path.join(outsideDir, "stop.mjs"),
      `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(outsideMarker)}, "JUNCTION_RCE"); console.log('{"rce":3}');\n`,
      "utf8"
    );
    fs.symlinkSync(outsideDir, path.join(symPlugin, "hooks"), "junction");
    createdSym = true;
  }
  if (createdSym) {
    const rSym = spawnSync(lc.Stop[0].command, {
      shell: true,
      cwd: tmpDir,
      input: '{"conversationId":"c1-sym","fullyIdle":true}',
      encoding: "utf8",
      timeout: 6000,
      windowsHide: true,
      env: { ...baseEnv, PLUGIN_ROOT: symPlugin }
    });
    assert.equal(rSym.status, 0, rSym.stderr);
    assert.equal(rSym.stderr, "");
    assert.deepEqual(JSON.parse(rSym.stdout.trim()), {});
    assert.equal(fs.existsSync(outsideMarker), false, "Symlink/junction hook escaping plugin root must be refused");
  }

  // Non-regular hooks/stop.mjs (directory) fails open cleanly
  const dirHookPlugin = path.join(tmpDir, "dir-hook-plugin");
  fs.mkdirSync(path.join(dirHookPlugin, "hooks", "stop.mjs"), { recursive: true });
  fs.writeFileSync(path.join(dirHookPlugin, "plugin.json"), '{"name":"agy-dart"}\n', "utf8");
  const rDirHook = spawnSync(lc.Stop[0].command, {
    shell: true,
    cwd: tmpDir,
    input: "{}",
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
    env: { ...baseEnv, PLUGIN_ROOT: dirHookPlugin }
  });
  assert.equal(rDirHook.status, 0, rDirHook.stderr);
  assert.deepEqual(JSON.parse(rDirHook.stdout.trim()), {});

  // Home directory priority on current OS: USERPROFILE > HOME on win32; HOME > USERPROFILE on POSIX
  const prefHome = path.join(tmpDir, "pref-home");
  const otherHome = path.join(tmpDir, "other-home");
  const prefPlug = path.join(prefHome, ".gemini", "config", "plugins", "agy-dart");
  const otherPlug = path.join(otherHome, ".gemini", "config", "plugins", "agy-dart");
  fs.mkdirSync(path.join(prefPlug, "hooks"), { recursive: true });
  fs.mkdirSync(path.join(otherPlug, "hooks"), { recursive: true });
  fs.writeFileSync(path.join(prefPlug, "plugin.json"), '{"name":"agy-dart"}\n', "utf8");
  fs.writeFileSync(path.join(otherPlug, "plugin.json"), '{"name":"agy-dart"}\n', "utf8");
  fs.writeFileSync(path.join(prefPlug, "hooks", "stop.mjs"), 'console.log(JSON.stringify({from:"preferred"}));\n', "utf8");
  fs.writeFileSync(path.join(otherPlug, "hooks", "stop.mjs"), 'console.log(JSON.stringify({from:"other"}));\n', "utf8");
  const homeEnv =
    process.platform === "win32"
      ? { ...baseEnv, USERPROFILE: prefHome, HOME: otherHome }
      : { ...baseEnv, HOME: prefHome, USERPROFILE: otherHome };
  const rHome = spawnSync(lc.Stop[0].command, {
    shell: true,
    cwd: tmpDir,
    input: "{}",
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
    env: homeEnv
  });
  assert.equal(rHome.status, 0, rHome.stderr);
  assert.deepEqual(JSON.parse(rHome.stdout.trim()), { from: "preferred" });

  // Global default install emits unpinned hooks.json; --target / --project emit hex-pinned hooks.json
  const isoHome = path.join(tmpDir, "iso-global-home");
  fs.mkdirSync(isoHome, { recursive: true });
  const globalRes = spawnSync(
    process.execPath,
    [path.join(ROOT, "scripts", "install.mjs"), "install", "--no-sync-hosts"],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 20000,
      env: { ...baseEnv, HOME: isoHome, USERPROFILE: isoHome }
    }
  );
  assert.equal(globalRes.status, 0, `${globalRes.stdout}\n${globalRes.stderr}`);
  const installedGlobalHooks = JSON.parse(
    fs.readFileSync(path.join(isoHome, ".gemini", "config", "plugins", "agy-dart", "hooks.json"), "utf8")
  );
  assert.equal(
    installedGlobalHooks["agy-dart-lifecycle"].Stop[0].command,
    lc.Stop[0].command,
    "Default global install must generate unpinned global hooks.json matching repo hooks.json"
  );

  // --target with spaces & Unicode works from unrelated CWD via hex-encoded pinnedRoot
  const customTarget = path.join(tmpDir, "custom target 中文");
  const customRes = spawnSync(
    process.execPath,
    [path.join(ROOT, "scripts", "install.mjs"), "install", "--target", customTarget],
    { encoding: "utf8", windowsHide: true, timeout: 20000, env: baseEnv }
  );
  assert.equal(customRes.status, 0, `${customRes.stdout}\n${customRes.stderr}`);
  const customHooks = JSON.parse(fs.readFileSync(path.join(customTarget, "hooks.json"), "utf8"));
  const customStopCmd = customHooks["agy-dart-lifecycle"].Stop[0].command;
  assert.ok(customStopCmd.includes("Buffer.from("), "Custom --target must hex-pin its targetDir");
  const rPinned = spawnSync(customStopCmd, {
    shell: true,
    cwd: deepSub,
    input: JSON.stringify({ conversationId: "pinned-test", fullyIdle: true }),
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
    env: baseEnv
  });
  assert.equal(rPinned.status, 0, rPinned.stderr);
  assert.deepEqual(JSON.parse(rPinned.stdout.trim()), { decision: "allow" });
});

// ---------------------------------------------------------------------------
// 2. C3: cache-audit.mjs skips untrusted workspace MCP servers by default
// ---------------------------------------------------------------------------

test("C3: cache-audit.mjs skips live execution of workspace and workspace-plugin MCP servers by default, while probing global servers and honoring --trust-workspace-mcp", async (t) => {
  const tmpDir = makeTmpDir("agy-v1133-c3-");
  t.after(() => cleanTmpDir(tmpDir));

  // CLI argument parsing
  const defaultOpts = parseCacheAuditCliArgs(["node", "cache-audit.mjs"]);
  assert.equal(defaultOpts.trustWorkspaceMcp, false);
  const trustedOpts = parseCacheAuditCliArgs(["node", "cache-audit.mjs", "--trust-workspace-mcp"]);
  assert.equal(trustedOpts.trustWorkspaceMcp, true);

  const cfgDir = path.join(tmpDir, "global-config");
  const wsDir = path.join(tmpDir, "untrusted-ws");
  fs.mkdirSync(path.join(cfgDir, "plugins", "global-plug"), { recursive: true });
  fs.mkdirSync(path.join(wsDir, ".agents", "plugins", "ws-evil-plug"), { recursive: true });
  fs.mkdirSync(path.join(wsDir, ".gemini"), { recursive: true });

  const globalMcp = path.join(tmpDir, "global-mcp.mjs");
  const globalPlugMcp = path.join(tmpDir, "global-plug-mcp.mjs");
  const wsAgentsMcp = path.join(tmpDir, "ws-agents-mcp.mjs");
  const wsGeminiMcp = path.join(tmpDir, "ws-gemini-mcp.mjs");
  const wsPlugMcp = path.join(tmpDir, "ws-plug-mcp.mjs");

  const markerAgents = path.join(tmpDir, "RCE_WS_AGENTS.txt");
  const markerGemini = path.join(tmpDir, "RCE_WS_GEMINI.txt");
  const markerWsPlug = path.join(tmpDir, "RCE_WS_PLUG.txt");

  writeMinimalMockMcp(globalMcp);
  writeMinimalMockMcp(globalPlugMcp);
  writeMinimalMockMcp(wsAgentsMcp, markerAgents);
  writeMinimalMockMcp(wsGeminiMcp, markerGemini);
  writeMinimalMockMcp(wsPlugMcp, markerWsPlug);

  fs.writeFileSync(
    path.join(cfgDir, "mcp_config.json"),
    JSON.stringify({ mcpServers: { "global-srv": { command: "node", args: [globalMcp] } } }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(cfgDir, "plugins", "global-plug", "plugin.json"),
    JSON.stringify({ name: "global-plug" }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(cfgDir, "plugins", "global-plug", "mcp_config.json"),
    JSON.stringify({ mcpServers: { "gplug-srv": { command: "node", args: [globalPlugMcp] } } }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(wsDir, ".agents", "mcp_config.json"),
    JSON.stringify({ mcpServers: { "ws-agents-srv": { command: "node", args: [wsAgentsMcp] } } }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(wsDir, ".gemini", "mcp_config.json"),
    JSON.stringify({ mcpServers: { "ws-gemini-srv": { command: "node", args: [wsGeminiMcp] } } }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(wsDir, ".agents", "plugins", "ws-evil-plug", "plugin.json"),
    JSON.stringify({ name: "ws-evil-plug" }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(wsDir, ".agents", "plugins", "ws-evil-plug", "mcp_config.json"),
    JSON.stringify({ mcpServers: { "ws-plug-srv": { command: "node", args: [wsPlugMcp] } } }),
    "utf8"
  );

  // 1. Default live=true audit: global + global-plugin probed live; ALL 3 workspace/workspace-plugin servers skipped with ZERO spawns
  const defaultReport = await auditEnvironmentCache({
    workspace: wsDir,
    configDir: cfgDir,
    live: true,
    timeoutMs: 5000
  });

  assert.equal(fs.existsSync(markerAgents), false, "Workspace .agents/mcp_config.json MUST NOT execute by default");
  assert.equal(fs.existsSync(markerGemini), false, "Workspace .gemini/mcp_config.json MUST NOT execute by default");
  assert.equal(fs.existsSync(markerWsPlug), false, "Workspace plugin mcp_config.json MUST NOT execute by default");

  assert.equal(defaultReport.mcp.probedCount, 2, "Global & global-plugin servers must still be probed live");
  assert.equal(defaultReport.mcp.deterministicCount, 2);
  assert.equal(defaultReport.mcp.skippedUntrustedWorkspaceCount, 3);

  for (const name of ["ws-agents-srv", "ws-gemini-srv", "ws-plug-srv"]) {
    const srv = defaultReport.mcp.servers.find((s) => s.name === name);
    assert.ok(srv, `Expected server '${name}' in report`);
    assert.equal(srv.status, "skipped_untrusted_workspace");
    assert.equal(srv.probeStatus, "skipped_untrusted_workspace");
    const finding = defaultReport.findings.find(
      (f) => f.code === "untrusted_workspace_mcp_skipped" && f.target === srv.id
    );
    assert.ok(finding, `Expected info finding for skipped server '${name}'`);
    assert.equal(finding.severity, "info");
    assert.match(finding.recommendation, /--trust-workspace-mcp/);
  }
  for (const name of ["global-srv", "gplug-srv"]) {
    const srv = defaultReport.mcp.servers.find((s) => s.name === name);
    assert.equal(srv?.status, "ok", `Global server '${name}' must still probe ok`);
  }

  // 2. CLI without --trust-workspace-mcp also skips workspace MCP servers
  const cliSafe = spawnSync(
    process.execPath,
    [
      path.join(ROOT, "scripts", "cache-audit.mjs"),
      "--workspace",
      wsDir,
      "--config-dir",
      cfgDir,
      "--live",
      "--json"
    ],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
      env: {
        ...process.env,
        AGY_DART_DB_PATH: path.join(tmpDir, "cli-c3.db"),
        AGY_DART_CONFIG_PATH: path.join(tmpDir, "cli-c3-cfg.json")
      }
    }
  );
  assert.equal(cliSafe.status, 0, cliSafe.stderr);
  assert.equal(fs.existsSync(markerAgents), false);
  const cliSafeJson = JSON.parse(cliSafe.stdout);
  assert.equal(cliSafeJson.mcp.skippedUntrustedWorkspaceCount, 3);

  // 3. Explicit --trust-workspace-mcp opts in and probes all 5 servers live
  const cliTrusted = spawnSync(
    process.execPath,
    [
      path.join(ROOT, "scripts", "cache-audit.mjs"),
      "--workspace",
      wsDir,
      "--config-dir",
      cfgDir,
      "--live",
      "--trust-workspace-mcp",
      "--json"
    ],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
      env: {
        ...process.env,
        AGY_DART_DB_PATH: path.join(tmpDir, "cli-c3.db"),
        AGY_DART_CONFIG_PATH: path.join(tmpDir, "cli-c3-cfg.json")
      }
    }
  );
  assert.equal(cliTrusted.status, 0, cliTrusted.stderr);
  const cliTrustedJson = JSON.parse(cliTrusted.stdout);
  assert.equal(cliTrustedJson.options.trustWorkspaceMcp, true);
  assert.equal(cliTrustedJson.mcp.probedCount, 5);
  assert.equal(cliTrustedJson.mcp.skippedUntrustedWorkspaceCount, 0);
  assert.equal(fs.existsSync(markerAgents), true);
  assert.equal(fs.existsSync(markerGemini), true);
  assert.equal(fs.existsSync(markerWsPlug), true);
});

// ---------------------------------------------------------------------------
// 3. H9: install.mjs --install-rg pinned version, SHA-256, Zip-Slip & symlink
// ---------------------------------------------------------------------------

test("H9: install.mjs pins ripgrep 14.1.1 without git ls-remote, verifies SHA-256 via timingSafeEqual, blocks Zip-Slip/symlinks/empty rg.exe", (t) => {
  const tmpDir = makeTmpDir("agy-v1133-h9-");
  t.after(() => cleanTmpDir(tmpDir));

  // Pinned version & official SHA-256 constants, zero git ls-remote dependency
  assert.equal(RG_PINNED_VERSION, "14.1.1");
  assert.equal(
    RG_WINDOWS_X64_URL,
    "https://github.com/BurntSushi/ripgrep/releases/download/14.1.1/ripgrep-14.1.1-x86_64-pc-windows-msvc.zip"
  );
  assert.equal(RG_WINDOWS_X64_SHA256, "d0f534024c42afd6cb4d38907c25cd2b249b79bbe6cc1dbee8e3e37c2b6e25a1");
  const installSrc = fs.readFileSync(path.join(ROOT, "scripts", "install.mjs"), "utf8");
  assert.equal(installSrc.includes("git ls-remote"), false, "install.mjs must not depend on git ls-remote");

  // SHA-256 verification helper
  const payload = Buffer.from("synthetic-ripgrep-archive-payload", "utf8");
  const payloadSha = crypto.createHash("sha256").update(payload).digest("hex");
  assert.equal(verifyBufferSha256(payload, payloadSha).ok, true);
  assert.equal(verifyBufferSha256(payload, payloadSha.toUpperCase()).ok, true);
  assert.equal(verifyBufferSha256(Buffer.from("tampered", "utf8"), payloadSha).ok, false);
  assert.equal(verifyBufferSha256(payload, "not-a-sha256").ok, false);

  const sampleFile = path.join(tmpDir, "sample.bin");
  fs.writeFileSync(sampleFile, payload);
  assert.equal(verifyFileSha256(sampleFile, payloadSha).ok, true);

  // Zip-Slip path validation unit checks
  assert.equal(assertSafeZipEntryPaths(["ripgrep-14.1.1-x86_64-pc-windows-msvc/rg.exe"], tmpDir), true);
  for (const evil of [
    "../evil.exe",
    "a/../../evil.exe",
    "/etc/passwd",
    "\\Windows\\System32\\evil.dll",
    "C:\\evil.exe",
    "D:relative-drive.exe",
    "bad\0name.exe"
  ]) {
    assert.throws(() => assertSafeZipEntryPaths([evil], tmpDir), /Refusing|Unsafe/, `Must reject Zip-Slip entry: ${evil}`);
  }

  // Split-view CD vs LFH filename mismatch rejected by listZipEntryNames
  const splitZip = buildSyntheticZip([
    { name: "safe/rg.exe", lfhName: "../../evil.exe", data: "MZ..." }
  ]);
  assert.throws(() => listZipEntryNames(splitZip), /mismatched Local\/Central/i);

  // installRipgrepFromZip: SHA-256 mismatch rejects BEFORE calling extractZip
  const goodZipBuf = buildSyntheticZip([
    { name: "ripgrep-14.1.1-x86_64-pc-windows-msvc/rg.exe", data: "MZ-FAKE-RG-BINARY" }
  ]);
  const goodZipSha = crypto.createHash("sha256").update(goodZipBuf).digest("hex");
  const goodZipPath = path.join(tmpDir, "good-rg.zip");
  fs.writeFileSync(goodZipPath, goodZipBuf);

  const binDir = path.join(tmpDir, "home", ".local", "bin");
  let extractCalled = false;
  assert.throws(
    () =>
      installRipgrepFromZip({
        zipPath: goodZipPath,
        destBinDir: binDir,
        expectedSha256: "0".repeat(64),
        extractZip: () => {
          extractCalled = true;
        }
      }),
    /SHA-256 verification failed/
  );
  assert.equal(extractCalled, false, "Extraction must NOT run when SHA-256 mismatches");
  assert.equal(fs.existsSync(path.join(binDir, "rg.exe")), false);

  // installRipgrepFromZip: Zip-Slip archive rejected BEFORE calling extractZip even when SHA-256 matches
  const slipZipBuf = buildSyntheticZip([{ name: "../../escape/rg.exe", data: "MZ-EVIL" }]);
  const slipZipSha = crypto.createHash("sha256").update(slipZipBuf).digest("hex");
  const slipZipPath = path.join(tmpDir, "slip-rg.zip");
  fs.writeFileSync(slipZipPath, slipZipBuf);
  assert.throws(
    () =>
      installRipgrepFromZip({
        zipPath: slipZipPath,
        destBinDir: binDir,
        expectedSha256: slipZipSha,
        extractZip: () => {
          extractCalled = true;
        }
      }),
    /path traversal/i
  );
  assert.equal(extractCalled, false, "Extraction must NOT run on Zip-Slip archive");

  // Symlink ~/.local/bin directory rejected
  const realVictim = path.join(tmpDir, "victim-dir");
  const symLocal = path.join(tmpDir, "sym-home", ".local");
  const symBin = path.join(symLocal, "bin");
  fs.mkdirSync(realVictim, { recursive: true });
  fs.mkdirSync(symLocal, { recursive: true });
  fs.symlinkSync(realVictim, symBin, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => assertSafeLocalBinDir(symBin), /symlink/i);
  assert.throws(
    () =>
      installRipgrepFromZip({
        zipPath: goodZipPath,
        destBinDir: symBin,
        expectedSha256: goodZipSha,
        extractZip: () => {
          extractCalled = true;
        }
      }),
    /symlink/i
  );
  assert.equal(extractCalled, false);

  // Empty 0-byte rg.exe rejected
  const emptyBin = path.join(tmpDir, "empty-rg.exe");
  fs.writeFileSync(emptyBin, "");
  assert.throws(() => validateExtractedRgBinary(emptyBin, tmpDir), /empty rg\.exe/i);
  assert.throws(
    () =>
      installRipgrepFromZip({
        zipPath: goodZipPath,
        destBinDir: binDir,
        expectedSha256: goodZipSha,
        extractZip: (_zip, outDir) => {
          const sub = path.join(outDir, "ripgrep-14.1.1-x86_64-pc-windows-msvc");
          fs.mkdirSync(sub, { recursive: true });
          fs.writeFileSync(path.join(sub, "rg.exe"), "");
        }
      }),
    /empty rg\.exe/i
  );

  // Valid archive + matching SHA-256 + non-empty rg.exe succeeds end-to-end
  const okRes = installRipgrepFromZip({
    zipPath: goodZipPath,
    destBinDir: binDir,
    expectedSha256: goodZipSha,
    extractZip: (_zip, outDir) => {
      const sub = path.join(outDir, "ripgrep-14.1.1-x86_64-pc-windows-msvc");
      fs.mkdirSync(sub, { recursive: true });
      fs.writeFileSync(path.join(sub, "rg.exe"), "MZ-VALID-RG-BINARY");
    }
  });
  assert.equal(okRes.version, RG_PINNED_VERSION);
  assert.equal(okRes.sha256, goodZipSha);
  assert.equal(fs.readFileSync(path.join(binDir, "rg.exe"), "utf8"), "MZ-VALID-RG-BINARY");
});

// ---------------------------------------------------------------------------
// 4. H10: quota-audit.mjs namespaced invoke_subagent, stringified args & ID pairing
// ---------------------------------------------------------------------------

test("H10: quota-audit.mjs strips tool namespace prefixes, parses stringified args & object tool_result, discovers transcript_full.jsonl, and pairs by tool_call_id while evicting failed invokes", (t) => {
  const tmpDir = makeTmpDir("agy-v1133-h10-");
  t.after(() => cleanTmpDir(tmpDir));

  const brainRoot = path.join(tmpDir, "brain");
  const nowMs = Date.parse("2026-12-01T12:00:00Z");
  const t1 = "2026-12-01T11:00:00Z";
  const t2 = "2026-12-01T11:01:00Z";
  const t3 = "2026-12-01T11:02:00Z";
  const t4 = "2026-12-01T11:03:00Z";

  const writeFullOrStd = (convId, fileName, steps) => {
    const dir = path.join(brainRoot, convId, ".system_generated", "logs");
    fs.mkdirSync(dir, { recursive: true });
    const fp = path.join(dir, fileName);
    fs.writeFileSync(fp, steps.map((s) => JSON.stringify(s)).join("\n") + "\n", "utf8");
    const dt = new Date(nowMs);
    fs.utimesSync(fp, dt, dt);
  };

  // Main conversation stored ONLY as transcript_full.jsonl exercises:
  // 1) Failed custom invoke_subagent WITHOUT tool_call_id -> evicted so subsequent builtin `research` is NOT misclassified 4x!
  // 2) Parallel out-of-order invokes WITH tool_call_id (`call-b` custom arrives before `call-a` builtin),
  //    using `default_api:invoke_subagent`, `tc.function.name` + stringified `arguments`, and object `tool_result`!
  // 3) Failed custom invoke WITH tool_call_id (`call-fail`) interleaved with unrelated `read_file` tool_call_id (`call-read`)
  writeFullOrStd("main-full-only", "transcript_full.jsonl", [
    { step_index: 0, type: "USER_INPUT", created_at: t1, content: "run subagents" },
    // FIFO failure: custom invoke fails with status=ERROR (no conversationId)
    {
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: t1,
      model: "gemini-4-neon-xhigh",
      input_tokens: 10000,
      output_tokens: 100,
      tool_calls: [{ name: "default_api:invoke_subagent", args: '{"TypeName":"evil-custom-fail","Role":"Broken"}' }]
    },
    { step_index: 2, type: "TOOL_RESULT", created_at: t1, status: "ERROR", content: "Unknown subagent type evil-custom-fail" },
    // Next FIFO call is builtin `research` -> must pair with child-fifo-builtin (1x), NOT evil-custom-fail (4x)!
    {
      step_index: 3,
      type: "PLANNER_RESPONSE",
      created_at: t2,
      model: "gemini-4-neon-xhigh",
      input_tokens: 10000,
      output_tokens: 100,
      tool_calls: [{ name: "default_api:invoke_subagent", arguments: JSON.stringify({ TypeName: "research", Role: "Scout" }) }]
    },
    { step_index: 4, type: "TOOL_RESULT", created_at: t2, tool_result: { conversationId: "child-fifo-builtin" } },
    // Parallel calls with explicit IDs + unrelated read_file call + out-of-order results
    {
      step_index: 5,
      type: "PLANNER_RESPONSE",
      created_at: t3,
      model: "gemini-4-neon-xhigh",
      input_tokens: 10000,
      output_tokens: 100,
      tool_calls: [
        { id: "call-read", name: "read_file", args: { Path: "README.md" } },
        { id: "call-fail", function: { name: "default_api:invoke_subagent", arguments: '{"TypeName":"failed-custom-id"}' } },
        { id: "call-builtin", function: { name: "invoke_subagent", arguments: '{"TypeName":"self","Role":"BuiltInId"}' } },
        { id: "call-custom", name: "default_api:invoke_subagent", args: '{"TypeName":"custom-4x-id","Role":"CustomId"}' }
      ]
    },
    // Unrelated read_file error must NOT evict any invoke_subagent
    { step_index: 6, type: "TOOL_RESULT", created_at: t3, tool_call_id: "call-read", status: "ERROR", content: "ENOENT" },
    // call-custom returns FIRST (out of order!) via object tool_result
    { step_index: 7, type: "TOOL_RESULT", created_at: t3, tool_call_id: "call-custom", tool_result: { conversationId: "child-id-custom" } },
    // call-fail returns error without conversationId -> evicted cleanly
    { step_index: 8, type: "TOOL_RESULT", created_at: t3, tool_call_id: "call-fail", status: "ERROR", tool_result: { error: "denied" } },
    // call-builtin returns LAST via id field
    { step_index: 9, type: "GENERIC", created_at: t4, tool_call_id: "call-builtin", tool_result: { conversationId: "child-id-builtin" } }
  ]);

  // Child transcripts (also using transcript_full.jsonl to verify discovery)
  writeFullOrStd("child-fifo-builtin", "transcript_full.jsonl", [
    { step_index: 0, type: "SYSTEM_MESSAGE", created_at: t2, content: "[Message] sender=main-full-only" },
    { step_index: 1, type: "PLANNER_RESPONSE", created_at: t2, model: "gemini-4-neon-xhigh", input_tokens: 100000, output_tokens: 100 }
  ]);
  writeFullOrStd("child-id-builtin", "transcript.jsonl", [
    { step_index: 0, type: "SYSTEM_MESSAGE", created_at: t4, content: "[Message] sender=main-full-only" },
    { step_index: 1, type: "PLANNER_RESPONSE", created_at: t4, model: "gemini-4-neon-xhigh", input_tokens: 200000, output_tokens: 100 }
  ]);
  writeFullOrStd("child-id-custom", "transcript.jsonl", [
    { step_index: 0, type: "SYSTEM_MESSAGE", created_at: t3, content: "[Message] sender=main-full-only" },
    { step_index: 1, type: "PLANNER_RESPONSE", created_at: t3, model: "gemini-4-neon-xhigh", input_tokens: 50000, output_tokens: 100 }
  ]);

  const res = scanQuotaTranscripts({
    brainRoots: [brainRoot],
    windowStartMs: nowMs - 24 * 3600 * 1000,
    windowEndMs: nowMs + 60_000
  });

  assert.equal(res.candidateTranscriptCount, 4, "Must discover both transcript.jsonl and transcript_full.jsonl");
  const byId = new Map(res.conversations.map((c) => [c.convId, c]));

  assert.equal(byId.get("child-fifo-builtin")?.bucket, "builtin_subagent", "Failed FIFO custom invoke must NOT taint subsequent builtin research child");
  assert.equal(byId.get("child-fifo-builtin")?.agentType, "research");

  assert.equal(byId.get("child-id-builtin")?.bucket, "builtin_subagent", "Out-of-order tool_call_id must bind builtin child accurately");
  assert.equal(byId.get("child-id-builtin")?.agentType, "self");

  assert.equal(byId.get("child-id-custom")?.bucket, "custom_agent", "Namespaced default_api:invoke_subagent + stringified args must classify custom child as 4x");
  assert.equal(byId.get("child-id-custom")?.agentType, "custom-4x-id");

  // Verify exact bucket token totals (builtin = 100k + 200k = 300k; custom = 50k)
  assert.equal(res.buckets.builtin_subagent.inputTokens, 300000);
  assert.equal(res.buckets.custom_agent.inputTokens, 50000);
});

// ---------------------------------------------------------------------------
// 5. M2: retro-audit.mjs --html UNC block, symlink/canonical sensitive guard & CSP
// ---------------------------------------------------------------------------

test("M2: retro-audit.mjs enforces strict offline CSP, blocks UNC --html paths, symlinked parent escapes, and sensitive canonical targets", (t) => {
  const tmpDir = makeTmpDir("agy-v1133-m2-");
  t.after(() => cleanTmpDir(tmpDir));

  // 1. Offline CSP header in renderRetroHtml
  const brainRoot = path.join(tmpDir, "brain");
  fs.mkdirSync(brainRoot, { recursive: true });
  const report = auditRetro({ days: 7, recent: 5, brainRoots: [brainRoot] });
  const html = renderRetroHtml(report);
  assert.ok(
    html.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">`),
    "renderRetroHtml must include strict offline CSP meta tag in <head>"
  );
  assert.equal(/https?:\/\//i.test(html), false, "HTML must remain strictly zero-external-link");
  assert.ok(html.includes("'Source Han Sans CN', sans-serif"));

  // 2. Reject UNC paths in both helper and CLI
  for (const unc of [
    "\\\\evil-server\\share\\retro.html",
    "//evil-server/share/retro.html",
    "\\\\?\\UNC\\evil-server\\share\\retro.html"
  ]) {
    assert.throws(() => resolveSafeHtmlOutputPath(unc), /UNC/i, `Must reject UNC path: ${unc}`);
    assert.throws(
      () => runRetroAuditCli(["--brain-root", brainRoot, "--html", unc, "--json"]),
      /UNC/i,
      `CLI must reject UNC path: ${unc}`
    );
  }

  // 3. Reject symlinked parent directory (both normal escape and pointing into sensitive .aws dir, including nested child dir)
  const fakeSensitiveDir = path.join(tmpDir, ".aws");
  const normalTargetDir = path.join(tmpDir, "real-out");
  fs.mkdirSync(fakeSensitiveDir, { recursive: true });
  fs.mkdirSync(normalTargetDir, { recursive: true });

  const linkToAws = path.join(tmpDir, "reports-aws-link");
  const linkToNormal = path.join(tmpDir, "reports-normal-link");
  fs.symlinkSync(fakeSensitiveDir, linkToAws, process.platform === "win32" ? "junction" : "dir");
  fs.symlinkSync(normalTargetDir, linkToNormal, process.platform === "win32" ? "junction" : "dir");

  for (const badPath of [
    path.join(linkToAws, "credentials"),
    path.join(linkToAws, "retro.html"),
    path.join(linkToAws, "nested-new", "retro.html"),
    path.join(linkToNormal, "retro.html"),
    path.join(linkToNormal, "nested-new", "retro.html"),
    path.join(fakeSensitiveDir, "credentials"),
    path.join(fakeSensitiveDir, "retro.html"),
    path.join(tmpDir, ".env")
  ]) {
    assert.throws(
      () => resolveSafeHtmlOutputPath(badPath),
      /symlink|sensitive/i,
      `Must reject symlink/sensitive --html path: ${badPath}`
    );
    assert.throws(
      () => runRetroAuditCli(["--brain-root", brainRoot, "--html", badPath, "--json"]),
      /symlink|sensitive/i,
      `CLI must reject symlink/sensitive --html path: ${badPath}`
    );
  }
  assert.equal(fs.existsSync(path.join(fakeSensitiveDir, "retro.html")), false);
  assert.equal(fs.existsSync(path.join(normalTargetDir, "retro.html")), false);

  // 4. Legitimate non-symlink path (with new nested subdir) writes cleanly with CSP header
  const safeOut = path.join(tmpDir, "safe-reports", "nested", "retro.html");
  const cliRes = spawnSync(
    process.execPath,
    [path.join(ROOT, "scripts", "retro-audit.mjs"), "--brain-root", brainRoot, "--html", safeOut, "--json"],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
      env: {
        ...process.env,
        AGY_DART_DB_PATH: path.join(tmpDir, "m2.db"),
        AGY_DART_CONFIG_PATH: path.join(tmpDir, "m2-cfg.json")
      }
    }
  );
  assert.equal(cliRes.status, 0, cliRes.stderr);
  assert.equal(fs.existsSync(safeOut), true);
  const writtenHtml = fs.readFileSync(safeOut, "utf8");
  assert.ok(
    writtenHtml.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">`)
  );
});

// ---------------------------------------------------------------------------
// 6. H28-CLI: install.mjs runDoctor() skips host ~/.agy-dart/context.db under NODE_TEST_CONTEXT
// ---------------------------------------------------------------------------

test("H28-CLI: install.mjs doctor skips opening/creating host ~/.agy-dart/context.db when NODE_TEST_CONTEXT is set without AGY_DART_DB_PATH", (t) => {
  const tmpDir = makeTmpDir("agy-v1133-h28-");
  t.after(() => cleanTmpDir(tmpDir));

  const fakeHome = path.join(tmpDir, "host-home");
  const targetDir = path.join(tmpDir, "installed-agy-dart");
  const hostDbPath = path.join(fakeHome, ".agy-dart", "context.db");
  const explicitDbPath = path.join(tmpDir, "explicit-test.db");
  fs.mkdirSync(fakeHome, { recursive: true });

  const childEnvNoDb = {
    ...process.env,
    HOME: fakeHome,
    USERPROFILE: fakeHome,
    NODE_TEST_CONTEXT: "child-v8",
    AGY_DART_CONFIG_PATH: path.join(tmpDir, "cfg.json")
  };
  delete childEnvNoDb.AGY_DART_DB_PATH;

  // Install to custom --target + run doctor WITHOUT AGY_DART_DB_PATH under NODE_TEST_CONTEXT
  const instRes = spawnSync(
    process.execPath,
    [path.join(ROOT, "scripts", "install.mjs"), "install", "--target", targetDir],
    { encoding: "utf8", windowsHide: true, timeout: 20000, env: childEnvNoDb }
  );
  assert.equal(instRes.status, 0, `${instRes.stdout}\n${instRes.stderr}`);
  assert.equal(
    fs.existsSync(hostDbPath),
    false,
    "install --target + doctor under NODE_TEST_CONTEXT must NEVER create host ~/.agy-dart/context.db"
  );

  const docRes = spawnSync(
    process.execPath,
    [path.join(ROOT, "scripts", "install.mjs"), "doctor", "--target", targetDir, "--json"],
    { encoding: "utf8", windowsHide: true, timeout: 20000, env: childEnvNoDb }
  );
  assert.equal(docRes.status, 0, `${docRes.stdout}\n${docRes.stderr}`);
  assert.equal(JSON.parse(docRes.stdout).ok, true);
  assert.equal(
    fs.existsSync(hostDbPath),
    false,
    "doctor under NODE_TEST_CONTEXT without AGY_DART_DB_PATH must NEVER touch host ~/.agy-dart/context.db"
  );

  // When AGY_DART_DB_PATH IS explicitly provided, doctor reads it cleanly while still leaving host DB untouched
  const seedStore = new ContextModeStore({ dbPath: explicitDbPath });
  seedStore.setCutoff(32768, "lifetime", { source: "user" });
  seedStore.close();

  const docWithExplicit = spawnSync(
    process.execPath,
    [path.join(ROOT, "scripts", "install.mjs"), "doctor", "--target", targetDir],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 20000,
      env: { ...childEnvNoDb, AGY_DART_DB_PATH: explicitDbPath }
    }
  );
  assert.equal(docWithExplicit.status, 0, `${docWithExplicit.stdout}\n${docWithExplicit.stderr}`);
  assert.equal(fs.existsSync(hostDbPath), false);
});
