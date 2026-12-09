import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import { ContextModeStore } from "../context/lib/store.js";
import { runTargets } from "../scripts/targets/index.mjs";
import {
  loadQuotaMarks,
  recordQuotaMark,
  setQuotaBaseline,
  withQuotaStateLock
} from "../scripts/quota-audit.mjs";
import { createPluginUpdater } from "../sidecars/dashboard/version-update.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const INSTALL_SCRIPT = path.join(ROOT, "scripts", "install.mjs");
const CLI_BIN = path.join(ROOT, "bin", "agy-dart.mjs");
const PRE_HOOK = path.join(ROOT, "hooks", "pre-tool-use.mjs");
const POST_HOOK = path.join(ROOT, "hooks", "post-tool-use.mjs");

test("project paths named after modes or commands stay scoped to that directory", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-project-args-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  for (const entry of [INSTALL_SCRIPT, CLI_BIN]) {
    for (const projectName of ["strict-8k", "install"]) {
      const result = spawnSync(process.execPath, [entry, "doctor", "--project", projectName, "--json"], {
        cwd, encoding: "utf8", windowsHide: true
      });
      const report = JSON.parse(result.stdout);
      assert.equal(report.installed, false);
      assert.equal(report.targetDir, path.join(cwd, projectName, ".agents", "plugins", "agy-dart"));
    }
  }
});

function runHookProcess(scriptPath, payload, dbPath, extraEnv = {}) {
  const res = spawnSync(process.execPath, [scriptPath], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    windowsHide: true,
    timeout: 10000,
    env: {
      ...process.env,
      AGY_DART_DB_PATH: dbPath,
      ...extraEnv
    }
  });
  assert.equal(res.status, 0, `Hook ${path.basename(scriptPath)} failed: ${res.stderr}`);
  const out = (res.stdout || "").trim();
  return out ? JSON.parse(out) : {};
}

function makeTarHeader(name, size, typeByte = 48) {
  const header = Buffer.alloc(512, 0);
  Buffer.from(name, "utf8").copy(header, 0, 0, 100);
  Buffer.from((typeByte === 53 ? 0o755 : 0o644).toString(8).padStart(7, "0") + "\0", "latin1").copy(header, 100);
  Buffer.from("0000000\0", "latin1").copy(header, 108);
  Buffer.from("0000000\0", "latin1").copy(header, 116);
  Buffer.from(size.toString(8).padStart(11, "0") + "\0", "latin1").copy(header, 124);
  Buffer.from("00000000000\0", "latin1").copy(header, 136);
  Buffer.from("        ", "latin1").copy(header, 148);
  header[156] = typeByte;
  Buffer.from("ustar\0", "latin1").copy(header, 257);
  Buffer.from("00", "latin1").copy(header, 263);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i];
  Buffer.from(sum.toString(8).padStart(6, "0") + "\0 ", "latin1").copy(header, 148);
  return header;
}

function buildTarGz(entries) {
  const blocks = [];
  for (const entry of entries) {
    const contentBuf = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content || "", "utf8");
    blocks.push(makeTarHeader(entry.name, contentBuf.length, 48));
    if (contentBuf.length > 0) {
      blocks.push(contentBuf);
      const pad = (512 - (contentBuf.length % 512)) % 512;
      if (pad) blocks.push(Buffer.alloc(pad, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}

function makeMockStreamRes(status, buffer, url = "") {
  let consumed = false;
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: { get: () => null },
    body: {
      cancel: async () => {},
      getReader: () => ({
        read: async () => {
          if (consumed) return { done: true, value: undefined };
          consumed = true;
          return { done: false, value: new Uint8Array(buffer) };
        },
        releaseLock: () => {}
      })
    }
  };
}

// ---------------------------------------------------------------------------
// 1. New P1 #5: --target <host> --help must print help without mutating host
// ---------------------------------------------------------------------------

test("v1.13.2 (P1 #5): install/uninstall --target codex|claude|dsh --help prints help, exits 0, acquires no lock, and leaves configs & runtime untouched; unknown flags & missing values fail before mutation", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1132-target-help-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  fs.mkdirSync(path.join(home, ".dsh", "profiles", "desktop"), { recursive: true });

  const codexCfg = path.join(home, ".codex", "config.toml");
  const claudeCfg = path.join(home, ".claude.json");
  const claudeSettings = path.join(home, ".claude", "settings.json");
  const dshPatch = path.join(home, ".dsh", "profiles", "desktop", "cordis.patch.yml");
  const runtimeDir = path.join(home, ".agy-dart", "runtime");
  const lockPath = path.join(home, ".agy-dart", "targets.lock");

  fs.writeFileSync(codexCfg, 'model = "o3"\n', "utf8");
  fs.writeFileSync(claudeCfg, '{"mcpServers":{}}\n', "utf8");
  fs.writeFileSync(claudeSettings, '{"hooks":{}}\n', "utf8");
  fs.writeFileSync(dshPatch, "[]\n", "utf8");

  await runTargets(ROOT, ["install", "--target", "codex,claude,dsh"], home);

  const snapshot = {
    codexCfg: fs.readFileSync(codexCfg, "utf8"),
    claudeCfg: fs.readFileSync(claudeCfg, "utf8"),
    claudeSettings: fs.readFileSync(claudeSettings, "utf8"),
    dshPatch: fs.readFileSync(dshPatch, "utf8"),
    codexReceipt: fs.readFileSync(path.join(home, ".agy-dart", "codex-install.json"), "utf8"),
    claudeReceipt: fs.readFileSync(path.join(home, ".agy-dart", "claude-install.json"), "utf8"),
    dshReceipt: fs.readFileSync(path.join(home, ".agy-dart", "dsh-install.json"), "utf8"),
    runtimeMarker: fs.readFileSync(path.join(runtimeDir, ".installed-files.json"), "utf8")
  };

  const assertUntouched = (label) => {
    assert.equal(fs.readFileSync(codexCfg, "utf8"), snapshot.codexCfg, `${label}: codex config changed`);
    assert.equal(fs.readFileSync(claudeCfg, "utf8"), snapshot.claudeCfg, `${label}: claude config changed`);
    assert.equal(fs.readFileSync(claudeSettings, "utf8"), snapshot.claudeSettings, `${label}: claude settings changed`);
    assert.equal(fs.readFileSync(dshPatch, "utf8"), snapshot.dshPatch, `${label}: dsh patch changed`);
    assert.equal(
      fs.readFileSync(path.join(home, ".agy-dart", "codex-install.json"), "utf8"),
      snapshot.codexReceipt,
      `${label}: codex receipt changed`
    );
    assert.equal(
      fs.readFileSync(path.join(home, ".agy-dart", "claude-install.json"), "utf8"),
      snapshot.claudeReceipt,
      `${label}: claude receipt changed`
    );
    assert.equal(
      fs.readFileSync(path.join(home, ".agy-dart", "dsh-install.json"), "utf8"),
      snapshot.dshReceipt,
      `${label}: dsh receipt changed`
    );
    assert.equal(fs.existsSync(runtimeDir), true, `${label}: shared runtime disappeared`);
    assert.equal(
      fs.readFileSync(path.join(runtimeDir, ".installed-files.json"), "utf8"),
      snapshot.runtimeMarker,
      `${label}: runtime marker changed`
    );
    assert.equal(fs.existsSync(lockPath), false, `${label}: targets.lock should not exist`);
  };

  const cliEnv = {
    ...process.env,
    HOME: home,
    USERPROFILE: home
  };

  // Help invocations via bin/agy-dart.mjs for codex, claude, dsh, =syntax, -h, and all
  const helpCmds = [
    ["uninstall", "--target", "codex", "--help"],
    ["uninstall", "--target", "claude", "-h"],
    ["uninstall", "--target", "dsh", "--help"],
    ["install", "--target=codex", "--help"],
    ["install", "--target", "all", "--help"],
    ["uninstall", "--help", "--target", "codex"]
  ];
  for (const argv of helpCmds) {
    const res = spawnSync(process.execPath, [CLI_BIN, ...argv], {
      env: cliEnv,
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000
    });
    assert.equal(res.status, 0, `${argv.join(" ")} must exit 0: ${res.stderr}`);
    assert.match(res.stdout, /--target <hosts>/, `${argv.join(" ")} must print multi-host help`);
    assertUntouched(argv.join(" "));
  }

  // Verify zero lock acquisition even if a live targets.lock exists when --help or invalid args are passed
  fs.writeFileSync(
    lockPath,
    JSON.stringify({ pid: process.pid, startedAt: Date.now(), token: "held-by-test", action: "install" }),
    "utf8"
  );
  try {
    // --help must succeed without touching or failing on targets.lock
    await runTargets(ROOT, ["uninstall", "--target", "codex", "--help"], home);
    // Unknown flags / stray positionals / agy-only flags / missing flag values must fail BEFORE lock check
    for (const [badArgv, expectedRe] of [
      [["uninstall", "--target", "codex", "--dry-run"], /Unknown option/i],
      [["uninstall", "--target", "claude", "--foo"], /Unknown option/i],
      [["install", "--target", "dsh", "stray-arg"], /Unexpected positional argument/i],
      [["uninstall", "--target", "codex", "--mode", "strict-8k"], /only supported for target 'agy'/i],
      [["uninstall", "--target", "--help"], /Missing value for --target/i],
      [["uninstall", "--target"], /Missing value for --target/i],
      [["uninstall", "--target", ""], /Invalid --target/i],
      [["uninstall", "--target", "codex,"], /empty host segment/i],
      [["install", "--target", "dsh", "--profile"], /Missing value for --profile/i],
      [["install", "--target", "dsh", "--profile", "--help"], /Missing value for --profile/i]
    ]) {
      await assert.rejects(
        runTargets(ROOT, badArgv, home),
        expectedRe,
        `${badArgv.join(" ")} must reject before lock/mutation`
      );
    }
  } finally {
    fs.rmSync(lockPath, { force: true });
  }
  assertUntouched("after held-lock help & validation checks");

  // Pure default agy help (no --target) delegates to scripts/install.mjs --help
  const agyHelp = spawnSync(process.execPath, [CLI_BIN, "install", "--help"], {
    env: cliEnv,
    encoding: "utf8",
    windowsHide: true,
    timeout: 10000
  });
  assert.equal(agyHelp.status, 0, agyHelp.stderr);
  assert.match(agyHelp.stdout, /agy-dart installer & doctor/i);
  assert.equal(fs.existsSync(path.join(home, ".gemini", "config", "plugins", "agy-dart")), false);
});

// ---------------------------------------------------------------------------
// 2. New P2 #6: Reject --project / --target with cutoff-changing --mode
// ---------------------------------------------------------------------------

test("v1.13.2 (P2 #6): --project and --target reject cutoff-changing modes (install & mode, including --mode= and 'mode --project <mode>'), while allowing default, no-read-hook & host-45k", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1132-scoped-mode-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  const isoHome = path.join(tmpDir, "home");
  const projDir = path.join(tmpDir, "proj");
  const customDir = path.join(tmpDir, "custom-plugin");
  const dbPath = path.join(tmpDir, "global.db");
  const cfgPath = path.join(tmpDir, "config.json");
  fs.mkdirSync(isoHome, { recursive: true });
  fs.mkdirSync(projDir, { recursive: true });

  const seedStore = new ContextModeStore({ dbPath });
  seedStore.setCutoff(46080, "lifetime", { source: "installer_default" });
  seedStore.close();

  const env = {
    ...process.env,
    HOME: isoHome,
    USERPROFILE: isoHome,
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_CONFIG_PATH: cfgPath
  };

  const getGlobalCutoff = () => {
    const s = new ContextModeStore({ dbPath });
    try {
      return s.getCutoff(null);
    } finally {
      s.close();
    }
  };

  // Cutoff-changing install combos must fail BEFORE copying files and leave DB at 46080
  for (const argv of [
    ["install", "--project", projDir, "--mode", "strict-8k"],
    ["install", "--project", projDir, "--mode=balanced-16k"],
    ["install", "--project", projDir, "--mode", "fast-32k"],
    ["install", "--target", customDir, "--mode", "strict-8k"]
  ]) {
    const res = spawnSync(process.execPath, [INSTALL_SCRIPT, ...argv], {
      env,
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000
    });
    assert.notEqual(res.status, 0, `${argv.join(" ")} must exit non-zero`);
    assert.match(res.stderr, /global SQLite read cutoff/i);
    assert.match(res.stderr, /AGY_DART_MAX_READ_BYTES/);
    assert.equal(getGlobalCutoff(), 46080, `${argv.join(" ")} must not modify global DB`);
  }
  assert.equal(
    fs.existsSync(path.join(projDir, ".agents", "plugins", "agy-dart")),
    false,
    "Rejected --project install must not copy plugin files"
  );
  assert.equal(fs.existsSync(customDir), false, "Rejected --target install must not create target dir");

  // Default --project install succeeds and keeps global DB unchanged
  const okProj = spawnSync(process.execPath, [INSTALL_SCRIPT, "install", "--project", projDir], {
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 20000
  });
  assert.equal(okProj.status, 0, `${okProj.stdout}\n${okProj.stderr}`);
  assert.equal(getGlobalCutoff(), 46080);

  // `mode strict-8k --project <dir>` AND `mode --project strict-8k` (cwd = projDir, testing parseArgs fix) must reject
  const rMode1 = spawnSync(process.execPath, [INSTALL_SCRIPT, "mode", "strict-8k", "--project", projDir], {
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 15000
  });
  assert.notEqual(rMode1.status, 0, "mode strict-8k --project must exit non-zero");
  assert.match(rMode1.stderr, /global SQLite read cutoff/i);
  assert.equal(getGlobalCutoff(), 46080);

  const rModeOrder = spawnSync(process.execPath, [INSTALL_SCRIPT, "mode", "--project", "strict-8k"], {
    cwd: projDir,
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 15000
  });
  assert.notEqual(rModeOrder.status, 0, "mode --project strict-8k must exit non-zero (not treat strict-8k as dir)");
  assert.match(rModeOrder.stderr, /global SQLite read cutoff/i);
  assert.equal(fs.existsSync(path.join(projDir, "strict-8k")), false, "strict-8k must not be treated as a directory");
  assert.equal(getGlobalCutoff(), 46080);

  // Change global DB to 8192, then verify --project --mode no-read-hook and host-45k succeed & preserve global DB 8192
  const customStore = new ContextModeStore({ dbPath });
  customStore.setCutoff(8192, "lifetime", { source: "user" });
  customStore.close();

  const rNoRead = spawnSync(process.execPath, [INSTALL_SCRIPT, "install", "--project", projDir, "--mode", "no-read-hook"], {
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 20000
  });
  assert.equal(rNoRead.status, 0, `${rNoRead.stdout}\n${rNoRead.stderr}`);
  const projHooksPath = path.join(projDir, ".agents", "plugins", "agy-dart", "hooks.json");
  const hooksNoRead = JSON.parse(fs.readFileSync(projHooksPath, "utf8"));
  assert.equal(hooksNoRead["agy-dart-lifecycle"].PreToolUse[0].matcher, "run_command");
  assert.equal(getGlobalCutoff(), 8192);

  const rHost45k = spawnSync(process.execPath, [INSTALL_SCRIPT, "mode", "--project", "host-45k"], {
    cwd: projDir,
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 15000
  });
  assert.equal(rHost45k.status, 0, `${rHost45k.stdout}\n${rHost45k.stderr}`);
  const hooksHost45k = JSON.parse(fs.readFileSync(projHooksPath, "utf8"));
  assert.equal(hooksHost45k["agy-dart-lifecycle"].PreToolUse[0].matcher, "run_command|read_file|view_file");
  assert.equal(getGlobalCutoff(), 8192);
});

// ---------------------------------------------------------------------------
// 3. New P2 #7: Plain reinstall & self-update preserve user's no-read-hook
// ---------------------------------------------------------------------------

test("v1.13.2 (P2 #7): plain reinstall preserves no-read-hook (both PreToolUse and PostToolUse), explicit --mode host-45k re-enables read hooks, and self-update maintains matcher parity", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1132-reinstall-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  const isoHome = path.join(tmpDir, "home");
  const dbPath = path.join(tmpDir, "global.db");
  const cfgPath = path.join(tmpDir, "config.json");
  fs.mkdirSync(isoHome, { recursive: true });
  const installedRoot = path.join(isoHome, ".gemini", "config", "plugins", "agy-dart");
  const hooksPath = path.join(installedRoot, "hooks.json");

  const env = {
    ...process.env,
    HOME: isoHome,
    USERPROFILE: isoHome,
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_CONFIG_PATH: cfgPath
  };

  // 1. Install with --mode no-read-hook
  const r1 = spawnSync(process.execPath, [INSTALL_SCRIPT, "install", "--mode", "no-read-hook", "--no-sync-hosts"], {
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 20000
  });
  assert.equal(r1.status, 0, `${r1.stdout}\n${r1.stderr}`);
  const h1 = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
  assert.equal(h1["agy-dart-lifecycle"].PreToolUse[0].matcher, "run_command");
  assert.equal(h1["agy-dart-lifecycle"].PostToolUse[0].matcher.includes("read_file"), false);
  assert.equal(h1["agy-dart-lifecycle"].PostToolUse[0].matcher.includes("view_file"), false);

  // Set a custom user cutoff to ensure plain reinstall does NOT clobber it either
  const s = new ContextModeStore({ dbPath });
  s.setCutoff(32768, "lifetime", { source: "user" });
  s.close();

  // 2. Plain reinstall (no --mode) MUST keep no-read-hook AND preserve custom cutoff
  const r2 = spawnSync(process.execPath, [INSTALL_SCRIPT, "install", "--no-sync-hosts"], {
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 20000
  });
  assert.equal(r2.status, 0, `${r2.stdout}\n${r2.stderr}`);
  const h2 = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
  assert.equal(h2["agy-dart-lifecycle"].PreToolUse[0].matcher, "run_command");
  assert.equal(h2["agy-dart-lifecycle"].PostToolUse[0].matcher.includes("read_file"), false);
  assert.equal(h2["agy-dart-lifecycle"].PostToolUse[0].matcher.includes("view_file"), false);
  const sCheck = new ContextModeStore({ dbPath });
  assert.equal(sCheck.getCutoff(null), 32768, "Plain reinstall preserving no-read-hook must keep custom user cutoff");
  sCheck.close();

  // 3. Explicit --mode host-45k re-enables both PreToolUse & PostToolUse read matchers
  const r3 = spawnSync(process.execPath, [INSTALL_SCRIPT, "install", "--mode", "host-45k", "--no-sync-hosts"], {
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 20000
  });
  assert.equal(r3.status, 0, `${r3.stdout}\n${r3.stderr}`);
  const h3 = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
  assert.equal(h3["agy-dart-lifecycle"].PreToolUse[0].matcher, "run_command|read_file|view_file");
  assert.equal(h3["agy-dart-lifecycle"].PostToolUse[0].matcher.includes("read_file|view_file"), true);

  // 4. Self-update (version-update.mjs) preserves no-read-hook on BOTH PreToolUse and PostToolUse
  const updPluginsDir = path.join(tmpDir, "project", ".agents", "plugins");
  const updRoot = path.join(updPluginsDir, "agy-dart");
  const updSidecar = path.join(updRoot, "sidecars", "dashboard");
  const runtimeFiles = [
    "plugin.json",
    "package.json",
    "mcp_config.json",
    "hooks.json",
    "hooks/stop.mjs",
    "sidecars/dashboard/sidecar.json",
    "sidecars/dashboard/server.mjs",
    "sidecars/dashboard/index.html",
    "scripts/install.mjs",
    "context/server.js",
    "fast/mcp-server.mjs"
  ];
  const repoHooksJson = fs.readFileSync(path.join(ROOT, "hooks.json"), "utf8");
  const makeEntries = (ver, hooksContent) => [
    { name: "package/plugin.json", content: JSON.stringify({ name: "agy-dart", version: ver }, null, 2) + "\n" },
    { name: "package/package.json", content: JSON.stringify({ name: "agy-dart", version: ver }, null, 2) + "\n" },
    { name: "package/mcp_config.json", content: JSON.stringify({ mcpServers: { fast: {}, context: {} } }) + "\n" },
    { name: "package/hooks.json", content: hooksContent },
    { name: "package/hooks/stop.mjs", content: `console.log(JSON.stringify({installed: "${ver}"}));` },
    {
      name: "package/sidecars/dashboard/sidecar.json",
      content: JSON.stringify({ command: "node", args: ["server.mjs"], restart_policy: "always" }) + "\n"
    },
    { name: "package/sidecars/dashboard/server.mjs", content: `// server v${ver}\n` },
    { name: "package/sidecars/dashboard/index.html", content: `<!-- ui v${ver} -->\n` },
    {
      name: "package/scripts/install.mjs",
      content: `export const RUNTIME_FILES = Object.freeze(${JSON.stringify(runtimeFiles)});\n`
    },
    { name: "package/context/server.js", content: `// context v${ver}\n` },
    { name: "package/fast/mcp-server.mjs", content: `// fast v${ver}\n` }
  ];
  // Seed installed v1.13.1 in no-read-hook mode
  for (const e of makeEntries("1.13.1", JSON.stringify(h1, null, 2) + "\n")) {
    const abs = path.join(updRoot, e.name.replace(/^package\//, ""));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, e.content, "utf8");
  }
  // Release archive v1.13.2 contains full hooks.json with read_file|view_file in both PreToolUse & PostToolUse
  const tgz = buildTarGz(makeEntries("1.13.2", repoHooksJson));
  const sha = crypto.createHash("sha256").update(tgz).digest("hex");
  const assetUrl = "https://github.com/zou172866/Antigravity-agy-dart/releases/download/v1.13.2/agy-dart-1.13.2.tgz";
  const update = createPluginUpdater({
    sidecarDirectory: updSidecar,
    pluginsDirectory: updPluginsDir,
    downloadOptions: {
      fetchImpl: async (url) => makeMockStreamRes(200, tgz, url)
    },
    checkVersion: async () => ({
      ok: true,
      status: "update",
      currentVersion: "1.13.1",
      latestVersion: "1.13.2",
      releaseTag: "v1.13.2",
      releaseUrl: "https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.13.2",
      assetName: "agy-dart-1.13.2.tgz",
      assetUrl,
      assetSha256: sha
    })
  });
  const updRes = await update("1.13.2");
  assert.equal(updRes.ok, true, JSON.stringify(updRes));
  const hooksAfterSelfUpd = JSON.parse(fs.readFileSync(path.join(updRoot, "hooks.json"), "utf8"));
  assert.equal(hooksAfterSelfUpd["agy-dart-lifecycle"].PreToolUse[0].matcher, "run_command");
  assert.equal(hooksAfterSelfUpd["agy-dart-lifecycle"].PostToolUse[0].matcher.includes("read_file"), false);
  assert.equal(hooksAfterSelfUpd["agy-dart-lifecycle"].PostToolUse[0].matcher.includes("view_file"), false);
  const hookEnv = { ...env };
  for (const key of ["PLUGIN_ROOT", "AGY_PLUGIN_ROOT", "ANTIGRAVITY_CONFIG_DIR", "GEMINI_CONFIG_DIR", "GEMINI_HOME"]) delete hookEnv[key];
  const stop = spawnSync(hooksAfterSelfUpd["agy-dart-lifecycle"].Stop[0].command, {
    shell: true, cwd: tmpDir, env: hookEnv, input: "{}", encoding: "utf8", windowsHide: true, timeout: 6000
  });
  assert.equal(stop.status, 0, stop.stderr);
  assert.deepEqual(JSON.parse(stop.stdout), { installed: "1.13.2" });
});

test("quota lock respects its deadline when directory permissions prevent creating a missing lock", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ro-quota-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "marks.json");
  const original = fs.openSync;
  let attempts = 0;
  t.mock.method(fs, "openSync", function (name, ...args) {
    if (name !== file + ".lock") return original.call(this, name, ...args);
    if (++attempts > 10) throw new Error("retried beyond the deadline");
    throw Object.assign(new Error("read-only directory"), { code: "EACCES" });
  });
  let clock = 0;
  assert.throws(() => withQuotaStateLock(file, () => assert.fail("lock was never acquired"), {
    now: () => clock += 10, timeoutMs: 25
  }), /Timed out waiting for quota state lock/);
  assert.ok(attempts >= 1 && attempts <= 3);
});

test("installed Claude Read hooks confirm only successful deliveries across cancellation, failure and overlapping reads", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agy-claude-read-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
  await runTargets(ROOT, ["install", "--target", "claude"], home);
  const { hooks } = JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8"));
  const file = path.join(home, "notes.js");
  fs.writeFileSync(file, "export const value = 123;\n".repeat(100));
  const env = { ...process.env, HOME: home, USERPROFILE: home, AGY_DART_DB_PATH: path.join(home, "cache.db"),
    AGY_DART_CONFIG_PATH: path.join(home, "cfg.json") };
  fs.writeFileSync(env.AGY_DART_CONFIG_PATH, JSON.stringify({ readDedupMinBytes: 1, diffRead: true }));
  function dispatch(event, id, extra = {}) {
    const rule = hooks[event].find(({ matcher }) => new RegExp(`^(?:${matcher})$`).test("Read"));
    const payload = { hook_event_name: event, tool_use_id: id, session_id: "claude-ranges", cwd: home,
      tool_name: "Read", tool_input: { file_path: file }, ...extra };
    const res = spawnSync(rule.hooks[0].command, { shell: true, windowsHide: true, timeout: 6000,
      env, cwd: home, input: JSON.stringify(payload), encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout);
  }
  assert.deepEqual(dispatch("PreToolUse", undefined), {});
  assert.deepEqual(dispatch("PreToolUse", "cancel-no-callback"), {});
  assert.deepEqual(dispatch("PreToolUse", "failed"), {});
  dispatch("PostToolUseFailure", "failed", { error: "file unavailable" });
  assert.deepEqual(dispatch("PreToolUse", "success"), {});
  dispatch("PostToolUse", "success", { tool_response: { type: "text" } });
  dispatch("PostToolUseFailure", "cancel-no-callback", { is_interrupt: true });
  assert.match(dispatch("PreToolUse", "repeat").hookSpecificOutput.permissionDecisionReason, /read-dedup/);
});

// ---------------------------------------------------------------------------
// 4. New P2 #8: Cancelled read dispatched via real hooks.json invalidates dedup
// ---------------------------------------------------------------------------

test("v1.13.2 (P2 #8): real hooks.json & installer-generated hooks.json dispatch PostToolUse for read_file/view_file, invalidating cancelled/failed reads while preserving successful read dedup", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1132-cancel-read-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  const dbPath = path.join(tmpDir, "ctx.db");
  const customInstallDir = path.join(tmpDir, "installed-plugin");
  const insRes = spawnSync(process.execPath, [INSTALL_SCRIPT, "install", "--target", customInstallDir], {
    env: { ...process.env, AGY_DART_DB_PATH: dbPath },
    encoding: "utf8",
    windowsHide: true,
    timeout: 20000
  });
  assert.equal(insRes.status, 0, `${insRes.stdout}\n${insRes.stderr}`);

  const repoHooks = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks.json"), "utf8"));
  const installedHooks = JSON.parse(fs.readFileSync(path.join(customInstallDir, "hooks.json"), "utf8"));
  const repoPostMatcher = new RegExp(`^(?:${repoHooks["agy-dart-lifecycle"].PostToolUse[0].matcher})$`);
  const installedPostMatcher = new RegExp(`^(?:${installedHooks["agy-dart-lifecycle"].PostToolUse[0].matcher})$`);

  for (const [label, re] of [
    ["repo hooks.json", repoPostMatcher],
    ["installed hooks.json", installedPostMatcher]
  ]) {
    assert.equal(re.test("read_file"), true, `${label} PostToolUse must match read_file`);
    assert.equal(re.test("view_file"), true, `${label} PostToolUse must match view_file`);
    assert.equal(re.test("mcp_agy-dart_fast_read_slices"), false, `${label} must NOT match read_slices`);
    assert.equal(re.test("mcp_agy-dart_fast_batch_search"), false, `${label} must NOT match batch_search`);
  }

  // Create an ~9 KiB JS file (>4 KiB read-dedup threshold)
  const targetJs = path.join(tmpDir, "sample.js");
  const content = Array.from(
    { length: 160 },
    (_, i) => `export const item_${i + 1} = "payload_line_${String(i + 1).padStart(4, "0")}_abcdefghij";`
  ).join("\n") + "\n";
  assert.ok(Buffer.byteLength(content, "utf8") >= 8000, "Fixture file should be >= 8 KiB");
  fs.writeFileSync(targetJs, content, "utf8");

  const dispatchPostIfMatched = (matcherRe, payload) => {
    const toolName = payload.toolCall?.name || payload.tool_name || "";
    assert.equal(matcherRe.test(toolName), true, `Expected PostToolUse matcher to match '${toolName}'`);
    return runHookProcess(POST_HOOK, payload, dbPath);
  };

  // Case A: US spelling `canceled: true` dispatched via repo hooks.json
  const convA = "cancel-us-spelling";
  assert.equal(
    runHookProcess(PRE_HOOK, { conversationId: convA, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: targetJs } } }, dbPath).decision,
    "allow"
  );
  dispatchPostIfMatched(repoPostMatcher, {
    conversationId: convA,
    cwd: tmpDir,
    canceled: true,
    toolCall: { name: "read_file", args: { Path: targetJs } }
  });
  assert.equal(
    runHookProcess(PRE_HOOK, { conversationId: convA, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: targetJs } } }, dbPath).decision,
    "allow",
    "Retry after canceled read_file must be allowed without read-dedup"
  );

  // Case B: nested `toolResponse.error` dispatched via installed hooks.json
  const convB = "cancel-nested-error";
  assert.equal(
    runHookProcess(PRE_HOOK, { conversationId: convB, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: targetJs } } }, dbPath).decision,
    "allow"
  );
  dispatchPostIfMatched(installedPostMatcher, {
    conversationId: convB,
    cwd: tmpDir,
    toolResponse: { error: "USER_CANCELED" },
    toolCall: { name: "read_file", args: { Path: targetJs } }
  });
  assert.equal(
    runHookProcess(PRE_HOOK, { conversationId: convB, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: targetJs } } }, dbPath).decision,
    "allow",
    "Retry after nested toolResponse.error must be allowed"
  );

  // Case C: view_file with camelCase `absolutePath`, boolean `StartLine: true` (must be ignored!), and nested `result.status: "USER_CANCELED"`
  const convC = "cancel-view-file";
  assert.equal(
    runHookProcess(PRE_HOOK, { conversationId: convC, cwd: tmpDir, toolCall: { name: "view_file", args: { AbsolutePath: targetJs } } }, dbPath).decision,
    "allow"
  );
  dispatchPostIfMatched(installedPostMatcher, {
    conversationId: convC,
    cwd: tmpDir,
    result: { status: "USER_CANCELED" },
    toolCall: { name: "view_file", args: { absolutePath: targetJs, StartLine: true } }
  });
  assert.equal(
    runHookProcess(PRE_HOOK, { conversationId: convC, cwd: tmpDir, toolCall: { name: "view_file", args: { AbsolutePath: targetJs } } }, dbPath).decision,
    "allow",
    "Retry after cancelled view_file (with absolutePath & boolean StartLine) must be allowed"
  );

  // Case D: nested `toolOutput: { isCanceled: true }` and `tool_response: { status: "denied" }`
  const convD = "cancel-denied";
  assert.equal(
    runHookProcess(PRE_HOOK, { conversationId: convD, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: targetJs } } }, dbPath).decision,
    "allow"
  );
  dispatchPostIfMatched(repoPostMatcher, {
    conversationId: convD,
    cwd: tmpDir,
    toolOutput: { isCanceled: true },
    toolCall: { name: "read_file", args: { Path: targetJs } }
  });
  assert.equal(
    runHookProcess(PRE_HOOK, { conversationId: convD, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: targetJs } } }, dbPath).decision,
    "allow"
  );

  // Case E: Successful read_file dispatched via PostToolUse MUST keep read-dedup active on retry!
  const convOk = "success-keeps-dedup";
  assert.equal(
    runHookProcess(PRE_HOOK, { conversationId: convOk, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: targetJs } } }, dbPath).decision,
    "allow"
  );
  dispatchPostIfMatched(installedPostMatcher, {
    conversationId: convOk,
    cwd: tmpDir,
    toolResponse: { status: "ok", content: [{ type: "text", text: "export const canceled = 'not an error';" }] },
    toolCall: { name: "read_file", args: { Path: targetJs } }
  });
  const retryAfterSuccess = runHookProcess(
    PRE_HOOK,
    { conversationId: convOk, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: targetJs } } },
    dbPath
  );
  assert.equal(retryAfterSuccess.decision, "deny", "Successful read must still trigger read-dedup on immediate repeat");
  assert.match(retryAfterSuccess.reason, /read-dedup/);
});

// ---------------------------------------------------------------------------
// 5. New P2 #17: Concurrent quota-audit RMW preserves existing + both pools
// ---------------------------------------------------------------------------

test("v1.13.2 (P2 #17): concurrent multi-process quota-audit.mjs preserves existing state and both Gemini & Claude/GPT pool records, reclaims stale locks, and fails cleanly on lock timeout or corrupt state", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1132-quota-race-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  const statePath = path.join(tmpDir, "quota-marks.json");
  const brainRoot = path.join(tmpDir, "brain");
  const cfgDir = path.join(tmpDir, "cfg");
  const wsDir = path.join(tmpDir, "ws");
  fs.mkdirSync(brainRoot, { recursive: true });
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.mkdirSync(wsDir, { recursive: true });

  // Seed existing mark & baseline before concurrent writers start
  const t0 = Date.parse("2026-12-01T08:00:00Z");
  setQuotaBaseline("all", 6.5, { statePath, nowMs: t0 });
  recordQuotaMark(95, { statePath, pool: "all", note: "seed-existing", nowMs: t0 });

  // Spawn 4 concurrent child processes: 2 CLI invocations (gemini & claude-gpt) + 2 direct API workers
  const spawnAsync = (args) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, args, {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
      child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
      child.on("error", reject);
      child.on("close", (code) => resolve({ status: code, stdout, stderr }));
    });

  const quotaScript = path.join(ROOT, "scripts", "quota-audit.mjs");
  const commonCliArgs = [
    quotaScript,
    "--brain-root",
    brainRoot,
    "--workspace",
    wsDir,
    "--config-dir",
    cfgDir,
    "--state-path",
    statePath,
    "--no-safety",
    "--json"
  ];

  // Tightly race 2 full CLI commands (Gemini + Claude/GPT) and 4 direct recordQuotaMark worker bursts
  const workerScript = `
    import { recordQuotaMark, setQuotaBaseline } from ${JSON.stringify(new URL("../scripts/quota-audit.mjs", import.meta.url).href)};
    const [statePath, pool, pct, note, baseVal] = process.argv.slice(1);
    for (let i = 0; i < 3; i++) {
      recordQuotaMark(Number(pct) - i, { statePath, pool, note: note + "-" + i });
    }
    if (baseVal) {
      setQuotaBaseline(pool, Number(baseVal), { statePath });
    }
  `;

  const results = await Promise.all([
    spawnAsync([...commonCliArgs, "--mark-gemini", "88", "--note", "cli-gemini"]),
    spawnAsync([...commonCliArgs, "--mark-claude-gpt", "77", "--note", "cli-claude-gpt"]),
    spawnAsync(["--input-type=module", "-e", workerScript, statePath, "gemini", "84", "worker-g", "12.5"]),
    spawnAsync(["--input-type=module", "-e", workerScript, statePath, "claude-gpt", "72", "worker-c", "2.25"])
  ]);

  for (const [idx, r] of results.entries()) {
    assert.equal(r.status, 0, `Concurrent writer #${idx} failed: ${r.stderr || r.stdout}`);
  }

  const finalState = loadQuotaMarks(statePath);
  assert.equal(finalState.baselines.all?.usdPerPct, 6.5, "Original baseline must be preserved");
  assert.equal(finalState.baselines.gemini?.usdPerPct, 12.5, "Gemini baseline must be preserved");
  assert.equal(finalState.baselines["claude-gpt"]?.usdPerPct, 2.25, "Claude/GPT baseline must be preserved");

  const notes = new Set(finalState.marks.map((m) => `${m.pool}:${m.note}:${m.remainingPct}`));
  assert.equal(notes.has("all:seed-existing:95"), true, "Original seed mark must survive concurrent writes");
  assert.equal(notes.has("gemini:cli-gemini:88"), true, "CLI Gemini mark must survive concurrent writes");
  assert.equal(notes.has("claude-gpt:cli-claude-gpt:77"), true, "CLI Claude/GPT mark must survive concurrent writes");
  for (let i = 0; i < 3; i++) {
    assert.equal(notes.has(`gemini:worker-g-${i}:${84 - i}`), true, `Missing gemini worker mark ${i}`);
    assert.equal(notes.has(`claude-gpt:worker-c-${i}:${72 - i}`), true, `Missing claude-gpt worker mark ${i}`);
  }
  assert.equal(finalState.marks.length, 9, `Expected all 9 marks (1 seed + 2 CLI + 6 worker), got ${finalState.marks.length}`);
  assert.equal(fs.existsSync(`${statePath}.lock`), false, "Lock file must be cleaned up after completion");

  // Unit check: dead-PID stale lock is reclaimed safely
  const lockPath = `${statePath}.lock`;
  fs.writeFileSync(
    lockPath,
    JSON.stringify({ pid: 999998, startedAt: Date.now() - 60000, token: "dead-stale-tok" }),
    "utf8"
  );
  const reclaimed = withQuotaStateLock(
    statePath,
    () => "reclaimed-ok",
    { timeoutMs: 500, staleMs: 15000, probePid: () => "dead" }
  );
  assert.equal(reclaimed, "reclaimed-ok");
  assert.equal(fs.existsSync(lockPath), false);

  // Unit check: live active lock causes explicit timeout error (never proceeds unlocked)
  const liveLockPayload = JSON.stringify({ pid: 424242, startedAt: Date.now(), token: "live-holder-tok" });
  fs.writeFileSync(lockPath, liveLockPayload, "utf8");
  try {
    let fnRan = false;
    assert.throws(
      () =>
        withQuotaStateLock(
          statePath,
          () => {
            fnRan = true;
          },
          { timeoutMs: 80, staleMs: 15000, probePid: () => "alive" }
        ),
      /Timed out waiting for quota state lock.*PID 424242/i
    );
    assert.equal(fnRan, false, "Callback must NOT execute on lock timeout");
    assert.equal(fs.readFileSync(lockPath, "utf8"), liveLockPayload, "Live lock must remain intact");
  } finally {
    fs.rmSync(lockPath, { force: true });
  }

  // Unit check: loadQuotaMarks throws on corrupt JSON instead of silently returning empty store
  const corruptPath = path.join(tmpDir, "corrupt-marks.json");
  fs.writeFileSync(corruptPath, "{broken-json", "utf8");
  assert.throws(() => loadQuotaMarks(corruptPath), SyntaxError);
  assert.throws(() => recordQuotaMark(50, { statePath: corruptPath }), SyntaxError);
  assert.equal(fs.readFileSync(corruptPath, "utf8"), "{broken-json", "Corrupt file must not be wiped by RMW");
});

test("an interrupted runtime upgrade restores old files and doctor detects mixed runtime bytes", t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agy-install-rollback-"));
  t.after(() => fs.rmSync(home, {recursive:true, force:true, maxRetries:4}));
  const target = path.join(home,"plugin");
  const env = {...process.env,HOME:home,USERPROFILE:home,AGY_DART_HOME:path.join(home,"state"),AGY_DART_DB_PATH:path.join(home,"local.db")};
  const run = (args,...flags) => spawnSync(process.execPath,[...flags,INSTALL_SCRIPT,...args,"--target",target],{env,encoding:"utf8",windowsHide:true});
  fs.mkdirSync(target);
  const manifest=path.join(target,"plugin.json");
  const old=JSON.stringify({name:"agy-dart",version:"0.1.0"});
  fs.writeFileSync(manifest,old);
  const pkg=path.join(target,"package.json");
  fs.writeFileSync(pkg,old);
  const shim=path.join(home,"fault.cjs");
  fs.writeFileSync(shim,`const fs=require('node:fs').promises;const rename=fs.rename;fs.rename=async(a,b)=>{if(b.endsWith('mcp-server.mjs')) throw Error('simulated busy destination');return rename(a,b);};`);
  const failed=run(["install"],"--require",shim);
  assert.notEqual(failed.status,0);
  assert.match(failed.stderr,/simulated busy destination/);
  assert.equal(fs.readFileSync(pkg,"utf8"),old);
  assert.equal(fs.readFileSync(manifest,"utf8"),old);
  const retry=run(["install"]);
  assert.equal(retry.status,0,retry.stderr);
  fs.appendFileSync(path.join(target,"context/lib/read-history.js"),"\n// altered runtime\n");
  const doctor=run(["doctor","--json"]);
  assert.notEqual(doctor.status,0);
  assert.deepEqual(JSON.parse(doctor.stdout).integrityIssues,["context/lib/read-history.js"]);
});
