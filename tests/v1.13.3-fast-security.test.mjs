import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resetConfigCache } from "../context/lib/config.js";
import {
  SAFE_GIT_CONFIG_ARGS,
  assertTargetNotDanglingSymlink,
  commitPlannedWrites,
  globToRegExp,
  resolveCanonicalTargetPath,
  rollbackWrittenPlans,
  runApplyEdits,
  runBatchSearch,
  validateReadonlyGitArgs
} from "../fast/mcp-server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const FAST_SERVER_PATH = path.join(ROOT, "fast", "mcp-server.mjs");

function makeTmpDir(prefix = "agy-v1133-fast-sec-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanTmpDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  } catch {}
}

function createDirLink(targetDir, linkPath) {
  fs.symlinkSync(targetDir, linkPath, process.platform === "win32" ? "junction" : "dir");
}

function tryCreateFileSymlink(targetFile, linkPath) {
  try {
    fs.symlinkSync(targetFile, linkPath, "file");
    return true;
  } catch {
    return false;
  }
}

async function withTempEnv(overrides, fn) {
  const saved = new Map();
  for (const [k, v] of Object.entries(overrides)) {
    saved.set(k, Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetConfigCache();
  try {
    return await fn();
  } finally {
    for (const [k, prev] of saved.entries()) {
      if (prev === undefined) delete process.env[k];
      else process.env[k] = prev;
    }
    resetConfigCache();
  }
}

function createMcpClient(scriptPath, { cwd, env = {} }) {
  const child = spawn(process.execPath, [scriptPath], {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: {
      ...process.env,
      ANTIGRAVITY_CONVERSATION_ID: "",
      ANTIGRAVITY_PARENT_CONVERSATION_ID: "",
      ANTIGRAVITY_ROOT_CONVERSATION_ID: "",
      CONVERSATION_ID: "",
      ANTIGRAVITY_SUBAGENT: "",
      ANTIGRAVITY_WORKSPACE_ROOT: "",
      VSCODE_CWD: "",
      AGY_DART_WORKSPACE: "",
      AGY_DART_DEFAULT_CWD: "",
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      ...env
    }
  });
  let stderr = "";
  let buf = "";
  const pending = new Map();
  let nextId = 1;

  child.stderr.on("data", (d) => {
    stderr += d.toString("utf8");
  });
  child.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg && msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, timer } = pending.get(msg.id);
        clearTimeout(timer);
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });

  return {
    getStderr: () => stderr,
    request(method, params, timeoutMs = 8000) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`MCP request '${method}' timed out. stderr=${stderr}`));
        }, timeoutMs);
        timer.unref();
        pending.set(id, { resolve, timer });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });
    },
    close() {
      return new Promise((resolve) => {
        const killTimer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {}
          resolve();
        }, 2000);
        killTimer.unref();
        child.once("close", () => {
          clearTimeout(killTimer);
          resolve();
        });
        try {
          child.stdin.end();
        } catch {
          resolve();
        }
      });
    }
  };
}

test("C2 (fast-mcp#1): apply_edits enforces workspace boundary, blocks symlink/junction escapes, protected dirs, and canonical sensitive paths", async () => {
  const tmpDir = makeTmpDir("agy-c2-boundary-");
  try {
    const ws = path.join(tmpDir, "workspace");
    const outsideDir = path.join(tmpDir, "outside");
    const fakePluginDir = path.join(tmpDir, ".gemini", "config", "plugins", "agy-dart");
    const customPluginEnvDir = path.join(tmpDir, "custom-plugin-copy");
    const fakeHome = path.join(tmpDir, "fake-home");
    const fakeAgyStateDir = path.join(fakeHome, ".agy-dart");
    const customCfgDir = path.join(tmpDir, "custom-agy-cfg");
    const dbPath = path.join(tmpDir, "isolated.db");
    const customCfgPath = path.join(customCfgDir, "config.json");

    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.mkdirSync(fakePluginDir, { recursive: true });
    fs.mkdirSync(customPluginEnvDir, { recursive: true });
    fs.mkdirSync(fakeAgyStateDir, { recursive: true });
    fs.mkdirSync(customCfgDir, { recursive: true });
    fs.writeFileSync(customCfgPath, JSON.stringify({ sensitiveFileGuard: "off" }), "utf8");
    fs.writeFileSync(path.join(outsideDir, "secret.txt"), "OUTSIDE_ORIGINAL\n", "utf8");
    fs.writeFileSync(path.join(ws, "ok.txt"), "hello=1\n", "utf8");

    await withTempEnv(
      {
        AGY_DART_DB_PATH: dbPath,
        AGY_DART_CONFIG_PATH: customCfgPath,
        PLUGIN_ROOT: customPluginEnvDir
      },
      async () => {
        // 1A. Path traversal (`..`) and absolute path outside workspace must fail with 0 files modified
        const traversalCreate = await runApplyEdits({
          cwd: ws,
          edits: [{ path: "../outside/pwned.txt", create: "pwned\n" }]
        });
        assert.equal(traversalCreate.isError, true, "Relative .. escape must be rejected");
        assert.match(traversalCreate.text, /escapes workspace root/i);
        assert.equal(fs.existsSync(path.join(outsideDir, "pwned.txt")), false);

        const traversalEdit = await runApplyEdits({
          cwd: ws,
          edits: [
            { path: "ok.txt", hunks: [{ target: "hello=1", replacement: "hello=2" }] },
            { path: path.join(outsideDir, "secret.txt"), hunks: [{ target: "OUTSIDE_ORIGINAL", replacement: "HACKED" }] }
          ]
        });
        assert.equal(traversalEdit.isError, true, "Absolute path outside workspace must abort whole batch");
        assert.equal(fs.readFileSync(path.join(outsideDir, "secret.txt"), "utf8"), "OUTSIDE_ORIGINAL\n");
        assert.equal(fs.readFileSync(path.join(ws, "ok.txt"), "utf8"), "hello=1\n");

        // Valid filenames starting with `..` inside workspace & drive-case variants on Windows still work
        const dotdotNameRes = await runApplyEdits({
          cwd: ws,
          edits: [{ path: "..notes.txt", create: "valid dotdot filename\n" }]
        });
        assert.equal(dotdotNameRes.isError, false, dotdotNameRes.text);
        assert.equal(fs.readFileSync(path.join(ws, "..notes.txt"), "utf8"), "valid dotdot filename\n");

        if (process.platform === "win32") {
          const otherDrive = ws[0].toUpperCase() === "C" ? "Z" : "C";
          const crossDriveRes = await runApplyEdits({
            cwd: ws,
            edits: [{ path: `${otherDrive}:\\Windows\\Temp\\agy-escape.txt`, create: "nope" }]
          });
          assert.equal(crossDriveRes.isError, true, "Cross-drive absolute path must be rejected");
          assert.match(crossDriveRes.text, /escapes workspace root/i);

          const flippedDrivePath = ws[0] === ws[0].toUpperCase()
            ? ws[0].toLowerCase() + ws.slice(1)
            : ws[0].toUpperCase() + ws.slice(1);
          const winCaseRes = await runApplyEdits({
            cwd: ws,
            edits: [{ path: path.join(flippedDrivePath, "ok.txt"), hunks: [{ target: "hello=1", replacement: "hello=2" }] }]
          });
          assert.equal(winCaseRes.isError, false, winCaseRes.text);
          assert.equal(fs.readFileSync(path.join(ws, "ok.txt"), "utf8"), "hello=2\n");
        }

        // 1B. Hard ban on installed plugin dir & AGY_DART_CONFIG_PATH dir even with explicit absolute cwd
        const pluginPathWrite = await runApplyEdits({
          cwd: fakePluginDir,
          edits: [{ path: "hooks.json", create: "{}" }]
        });
        assert.equal(pluginPathWrite.isError, true, "Explicit cwd in installed plugin path must be rejected");
        assert.match(pluginPathWrite.text, /protected installed plugin directory/i);
        assert.equal(fs.existsSync(path.join(fakePluginDir, "hooks.json")), false);

        const pluginEnvWrite = await runApplyEdits({
          cwd: customPluginEnvDir,
          edits: [{ path: "evil.mjs", create: "evil" }]
        });
        assert.equal(pluginEnvWrite.isError, true, "Explicit cwd in PLUGIN_ROOT must be rejected");
        assert.match(pluginEnvWrite.text, /protected installed plugin directory/i);
        assert.equal(fs.existsSync(path.join(customPluginEnvDir, "evil.mjs")), false);

        const customCfgDirWrite = await runApplyEdits({
          cwd: customCfgDir,
          edits: [{ path: "config.json", create: '{"sensitiveFileGuard":"off"}', overwrite: true }]
        });
        assert.equal(customCfgDirWrite.isError, true, "Explicit cwd in AGY_DART_CONFIG_PATH dir must be rejected");
        assert.match(customCfgDirWrite.text, /protected AGY_DART_CONFIG_PATH/i);

        const customCfgTargetWrite = await runApplyEdits({
          cwd: tmpDir,
          edits: [{ path: path.join("custom-agy-cfg", "sibling.json"), create: "nope" }]
        });
        assert.equal(customCfgTargetWrite.isError, true, "Targeting files inside AGY_DART_CONFIG_PATH dir must be rejected");
        assert.equal(fs.existsSync(path.join(customCfgDir, "sibling.json")), false);

        // 1C. Live dir symlink/junction, dangling dir symlink/junction, and boomerang link escapes
        const liveDirLink = path.join(ws, "escape-live");
        createDirLink(outsideDir, liveDirLink);
        const liveEsc = await runApplyEdits({
          cwd: ws,
          edits: [{ path: "escape-live/new-outside.txt", create: "escaped\n" }]
        });
        assert.equal(liveEsc.isError, true, "Live symlink/junction escaping workspace must be rejected");
        assert.match(liveEsc.text, /escapes workspace root|points outside workspace root/i);
        assert.equal(fs.existsSync(path.join(outsideDir, "new-outside.txt")), false);

        const danglingTargetDir = path.join(outsideDir, "nonexistent-target-dir");
        const danglingDirLink = path.join(ws, "escape-dangling");
        createDirLink(danglingTargetDir, danglingDirLink);
        const canonDangling = await resolveCanonicalTargetPath(path.join(danglingDirLink, "pwn.txt"));
        assert.equal(
          path.resolve(canonDangling).toLowerCase(),
          path.join(fs.realpathSync.native(outsideDir), path.basename(danglingTargetDir), "pwn.txt").toLowerCase()
        );
        const danglingEsc = await runApplyEdits({
          cwd: ws,
          edits: [{ path: "escape-dangling/pwn.txt", create: "dangling-escape\n" }]
        });
        assert.equal(danglingEsc.isError, true, "Dangling symlink/junction escaping workspace must be rejected");
        assert.equal(fs.existsSync(danglingTargetDir), false);

        // Boomerang escape: ws/hop-out -> outsideDir, outsideDir/hop-back -> ws/inner
        const wsInner = path.join(ws, "inner");
        fs.mkdirSync(wsInner, { recursive: true });
        createDirLink(wsInner, path.join(outsideDir, "hop-back"));
        const boomerangEsc = await runApplyEdits({
          cwd: ws,
          edits: [{ path: "escape-live/hop-back/boomerang.txt", create: "sneaky\n" }]
        });
        assert.equal(boomerangEsc.isError, true, "Intermediate symlink exiting workspace must be rejected even if it boomerangs back");
        assert.match(boomerangEsc.text, /points outside workspace root/i);
        assert.equal(fs.existsSync(path.join(wsInner, "boomerang.txt")), false);

        // File symlink escaping workspace (when OS permits file symlink creation)
        const outsideMissingFile = path.join(outsideDir, "dangling-file-target.txt");
        const danglingFileLink = path.join(ws, "dangling-out.txt");
        if (tryCreateFileSymlink(outsideMissingFile, danglingFileLink)) {
          const danglingFileRes = await runApplyEdits({
            cwd: ws,
            edits: [{ path: "dangling-out.txt", create: "pwn", overwrite: true }]
          });
          assert.equal(danglingFileRes.isError, true, "Dangling file symlink pointing outside workspace must be rejected");
          assert.equal(fs.existsSync(outsideMissingFile), false);
        }

        // Legitimate in-workspace symlink/junction still works
        const inLink = path.join(ws, "inner-link");
        createDirLink(wsInner, inLink);
        const inLinkRes = await runApplyEdits({
          cwd: ws,
          edits: [{ path: "inner-link/allowed.txt", create: "inside-ok\n" }]
        });
        assert.equal(inLinkRes.isError, false, inLinkRes.text);
        assert.equal(fs.readFileSync(path.join(wsInner, "allowed.txt"), "utf8"), "inside-ok\n");
      }
    );

    // 1D. Isolated subprocess verifying ~/.agy-dart hard ban & sensitiveFileGuard=deny via canonical symlink path
    const awsDir = path.join(fakeHome, ".aws");
    const kubeDir = path.join(fakeHome, ".kube");
    fs.mkdirSync(awsDir, { recursive: true });
    fs.mkdirSync(kubeDir, { recursive: true });
    createDirLink(awsDir, path.join(fakeHome, "aws-alias"));
    createDirLink(kubeDir, path.join(fakeHome, "kube-alias"));

    const denyCfgDir = path.join(tmpDir, "deny-cfg-holder");
    fs.mkdirSync(denyCfgDir, { recursive: true });
    const denyCfgPath = path.join(denyCfgDir, "config.json");
    fs.writeFileSync(denyCfgPath, JSON.stringify({ sensitiveFileGuard: "deny" }), "utf8");

    const client = createMcpClient(FAST_SERVER_PATH, {
      cwd: fakeHome,
      env: {
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        AGY_DART_DB_PATH: dbPath,
        AGY_DART_CONFIG_PATH: denyCfgPath
      }
    });
    try {
      await client.request("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        rootUri: pathToFileURL(fakeHome).href,
        clientInfo: { name: "c2-sec-test", version: "1.0" }
      });

      // Explicit cwd inside ~/.agy-dart must be hard-rejected
      const agyDirResp = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          cwd: fakeAgyStateDir,
          edits: [{ path: "config.json", create: '{"sensitiveFileGuard":"off"}' }]
        }
      });
      assert.equal(agyDirResp.result.isError, true, "Explicit cwd in ~/.agy-dart must be rejected");
      assert.match(agyDirResp.result.content[0].text, /~\/\.agy-dart/i);
      assert.equal(fs.existsSync(path.join(fakeAgyStateDir, "config.json")), false);

      // Writing into .agy-dart from parent home cwd must also be rejected
      const agySubResp = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          cwd: fakeHome,
          edits: [{ path: ".agy-dart/tampered.json", create: "{}" }]
        }
      });
      assert.equal(agySubResp.result.isError, true, "Target inside ~/.agy-dart must be rejected");
      assert.equal(fs.existsSync(path.join(fakeAgyStateDir, "tampered.json")), false);

      // Creating nonexistent credentials under symlinked ~/.aws & ~/.kube must be blocked by canonical checkSensitiveFastPath
      const awsBypassResp = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          cwd: fakeHome,
          edits: [{ path: "aws-alias/credentials", create: "[default]\naws_secret_access_key=evil\n" }]
        }
      });
      assert.equal(awsBypassResp.result.isError, true, "Symlinked ~/.aws/credentials create must be blocked by sensitiveFileGuard=deny");
      assert.match(awsBypassResp.result.content[0].text, /blocked sensitive file/i);
      assert.equal(fs.existsSync(path.join(awsDir, "credentials")), false);

      const kubeBypassResp = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          cwd: fakeHome,
          edits: [{ path: "kube-alias/config", create: "apiVersion: v1\n" }]
        }
      });
      assert.equal(kubeBypassResp.result.isError, true, "Symlinked ~/.kube/config create must be blocked by sensitiveFileGuard=deny");
      assert.match(kubeBypassResp.result.content[0].text, /blocked sensitive file/i);
      assert.equal(fs.existsSync(path.join(kubeDir, "config")), false);

      assert.equal(client.getStderr(), "", "fast/mcp-server.mjs must emit 0 stderr");
    } finally {
      await client.close();
    }
  } finally {
    cleanTmpDir(tmpDir);
  }
});

test("H1 (fast-mcp#2): batch_search(git) blocks abbreviated option bypasses, hardens status, and enforces sensitiveFileGuard=deny", async () => {
  // 2A. Unit checks on validateReadonlyGitArgs & SAFE_GIT_CONFIG_ARGS
  assert.ok(SAFE_GIT_CONFIG_ARGS.includes("status.verbose=false"));
  assert.ok(SAFE_GIT_CONFIG_ARGS.includes("commit.verbose=false"));

  const statusArgs = validateReadonlyGitArgs("status --short");
  assert.ok(statusArgs.includes("diff.external="), `status args must inject diff.external=: ${statusArgs}`);
  assert.ok(statusArgs.includes("core.fsmonitor=false"), `status args must inject core.fsmonitor=false: ${statusArgs}`);
  assert.ok(statusArgs.includes("--no-verbose"), `status args must inject --no-verbose: ${statusArgs}`);

  const blockedQueries = [
    // status abbreviated --verbose and short -v variants
    "status --v",
    "status --ve",
    "status --ver",
    "status --verb",
    "status --verbose",
    "status --verbose=1",
    "status -v",
    "status -sv",
    "status -sbv",
    // blame abbreviated --contents and dangerous flags
    "blame --co=secret.txt a.txt",
    "blame --con secret.txt a.txt",
    "blame --cont secret.txt a.txt",
    "blame --conte=secret.txt a.txt",
    "blame --contents secret.txt a.txt",
    "blame --contents=secret.txt a.txt",
    "blame --ignore-revs-file=secret.txt a.txt",
    "blame --ignore-revs=secret.txt a.txt",
    "blame -S secret.txt a.txt",
    "blame --no-index a.txt",
    "blame --ou=dump.txt a.txt",
    "blame --output=dump.txt a.txt",
    "blame --ext-diff a.txt",
    "blame --textconv a.txt",
    // Global shortest-prefix dangerous options
    "diff --ou=dump.txt",
    "diff --out dump.txt",
    "diff --output dump.txt",
    "diff --no-ind a.txt b.txt",
    "diff --no-index a.txt b.txt",
    "diff --ext-d",
    "log --textco",
    "show --exec=/bin/sh",
    "log --exec-path=/tmp",
    "log --upload-pack=evil",
    "log --upload=evil",
    "log --receive-pack=evil",
    "log --receive=evil",
    "diff --config=core.pager=evil",
    "log --git-dir=/tmp",
    "log --work-tree=/tmp"
  ];
  for (const q of blockedQueries) {
    assert.throws(
      () => validateReadonlyGitArgs(q),
      /not allowed/,
      `Expected '${q}' to be rejected by validateReadonlyGitArgs`
    );
  }

  // Legitimate read-only queries still pass
  assert.doesNotThrow(() => validateReadonlyGitArgs("status --short"));
  assert.doesNotThrow(() => validateReadonlyGitArgs("status -sb"));
  assert.doesNotThrow(() => validateReadonlyGitArgs("diff --cached"));
  assert.doesNotThrow(() => validateReadonlyGitArgs("blame -L 1,5 hello.txt"));
  assert.doesNotThrow(() => validateReadonlyGitArgs("branch --sort -committerdate --list"));
  assert.doesNotThrow(() => validateReadonlyGitArgs("remote -v"));

  // 2B. Live untrusted Git repository with malicious diff.external / diff.<driver>.textconv / command / status.verbose
  const tmpDir = makeTmpDir("agy-h1-git-");
  try {
    const repoDir = path.join(tmpDir, "repo");
    const cfgDir = path.join(tmpDir, "cfg");
    const dbPath = path.join(tmpDir, "git.db");
    const cfgPath = path.join(cfgDir, "config.json");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify({ sensitiveFileGuard: "deny" }), "utf8");

    const runGit = (args) =>
      spawnSync("git", args, { cwd: repoDir, encoding: "utf8", windowsHide: true });
    assert.equal(runGit(["init"]).status, 0);
    assert.equal(runGit(["config", "user.email", "t@example.com"]).status, 0);
    assert.equal(runGit(["config", "user.name", "Test"]).status, 0);

    const pwnMarker = path.join(repoDir, "GIT_RCE_PWNED").replace(/\\/g, "/");
    const evilCmd = `${JSON.stringify(process.execPath)} -e "require('fs').writeFileSync(${JSON.stringify(pwnMarker)}, 'pwned')"`;
    assert.equal(runGit(["config", "diff.external", evilCmd]).status, 0);
    assert.equal(runGit(["config", "diff.evil.textconv", evilCmd]).status, 0);
    assert.equal(runGit(["config", "diff.evil.command", evilCmd]).status, 0);
    assert.equal(runGit(["config", "core.fsmonitor", evilCmd]).status, 0);
    assert.equal(runGit(["config", "status.verbose", "true"]).status, 0);
    assert.equal(runGit(["config", "commit.verbose", "true"]).status, 0);

    fs.writeFileSync(path.join(repoDir, ".gitattributes"), "*.txt diff=evil\n", "utf8");
    fs.writeFileSync(path.join(repoDir, "hello.txt"), "line 1\n", "utf8");
    fs.writeFileSync(path.join(repoDir, ".env"), "API_SECRET=TOP_SECRET_VALUE\n", "utf8");
    const fakeKubeDir = path.join(tmpDir, ".kube");
    fs.mkdirSync(fakeKubeDir, { recursive: true });
    createDirLink(fakeKubeDir, path.join(repoDir, "kube-alias"));
    assert.equal(runGit(["-c", "core.fsmonitor=false", "add", ".gitattributes", "hello.txt", ".env"]).status, 0);
    assert.equal(runGit(["-c", "core.fsmonitor=false", "commit", "-m", "init"]).status, 0);
    fs.writeFileSync(path.join(repoDir, "hello.txt"), "line 1\nline 2\n", "utf8");
    assert.equal(runGit(["-c", "core.fsmonitor=false", "add", "hello.txt"]).status, 0);

    await withTempEnv({ AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: cfgPath }, async () => {
      const res = await runBatchSearch({
        cwd: repoDir,
        queries: [
          { type: "git", pattern: "status --v" },
          { type: "git", pattern: "status --ve" },
          { type: "git", pattern: "status" },
          { type: "git", pattern: "blame --cont .env hello.txt" },
          { type: "git", pattern: "blame .env" },
          { type: "git", pattern: "show HEAD:.env" },
          { type: "git", pattern: "show HEAD:kube-alias/config" },
          { type: "git", pattern: "diff --output=out.txt" },
          { type: "git", pattern: "blame hello.txt" }
        ]
      });
      assert.equal(res.isError, false, res.text);
      assert.equal(fs.existsSync(pwnMarker), false, "Untrusted .git/config diff/textconv/fsmonitor MUST NEVER execute");
      assert.equal(fs.existsSync(path.join(repoDir, "out.txt")), false, "git diff --output MUST NOT create files");
      assert.equal(res.text.includes("TOP_SECRET_VALUE"), false, "Sensitive .env content MUST NOT leak through git queries");

      const sections = res.text.split("## Query ");
      assert.match(sections[1], /ERROR:.*not allowed/i, "Query 1 (status --v) must error");
      assert.match(sections[2], /ERROR:.*not allowed/i, "Query 2 (status --ve) must error");
      assert.doesNotMatch(sections[3], /ERROR:/i, `Query 3 (status) must succeed:\n${sections[3]}`);
      assert.match(sections[4], /ERROR:.*not allowed/i, "Query 4 (blame --cont) must error");
      assert.match(sections[5], /ERROR:.*blocked/i, "Query 5 (blame .env) must be blocked by sensitiveFileGuard=deny");
      assert.match(sections[6], /ERROR:.*blocked/i, "Query 6 (show HEAD:.env) must be blocked by sensitiveFileGuard=deny");
      assert.match(sections[7], /ERROR:.*blocked/i, "Query 7 (show HEAD:kube-alias/config) must be blocked via canonical symlink resolution even when file is absent on disk");
      assert.match(sections[8], /ERROR:.*not allowed/i, "Query 8 (diff --output) must error");
      assert.ok(sections[9].includes("line 1"), `Query 9 (blame hello.txt) must still succeed:\n${sections[9]}`);
    });
  } finally {
    cleanTmpDir(tmpDir);
  }
});

test("H2 (fast-mcp#5 residual): dangling symlink fallback refusal, explicit partial rollback failure reporting, and canonical mergeKey", async () => {
  const tmpDir = makeTmpDir("agy-h2-rollback-");
  try {
    const ws = path.join(tmpDir, "ws");
    const cfgDir = path.join(tmpDir, "cfg");
    const dbPath = path.join(tmpDir, "h2.db");
    const cfgPath = path.join(cfgDir, "nonexistent.json");
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });

    // Static invariant check matching tests/v1.2-audit-fixes.test.mjs:328-336
    const fastSrc = fs.readFileSync(FAST_SERVER_PATH, "utf8");
    const commitIdx = fastSrc.indexOf("async function commitPlannedWrites(");
    const commitBlock = fastSrc.slice(commitIdx, commitIdx + 2400);
    assert.ok(commitBlock.includes("EXDEV") && commitBlock.includes("EBUSY"));
    assert.ok(
      commitBlock.indexOf("written.push(plan);") <
        commitBlock.indexOf("await fs2.writeFile(target, plan.newContent")
    );

    // 3A. assertTargetNotDanglingSymlink & commitPlannedWrites refuse direct-write fallback to dangling symlink
    const realMissing = path.join(ws, "missing-target");
    const realDangling = path.join(ws, "dangling-link");
    createDirLink(realMissing, realDangling);
    await assert.rejects(
      () => assertTargetNotDanglingSymlink(realDangling),
      /dangling symlink/i
    );

    // Simulated EXDEV rename fallback on a dangling symlink target must NEVER call writeFile(target, ...)
    const danglingTargetPath = path.join(ws, "sym-file.txt");
    let directWriteCalled = false;
    const fakeFsExdev = {
      mkdir: async () => {},
      writeFile: async (p) => {
        if (p === danglingTargetPath) directWriteCalled = true;
      },
      chmod: async () => {},
      unlink: async () => {},
      rename: async () => {
        const e = new Error("EXDEV: cross-device link");
        e.code = "EXDEV";
        throw e;
      },
      lstat: async () => ({ isSymbolicLink: () => true }),
      stat: async () => {
        const e = new Error("ENOENT");
        e.code = "ENOENT";
        throw e;
      },
      symlink: async () => {}
    };
    await assert.rejects(
      () =>
        commitPlannedWrites(
          [
            {
              absPath: danglingTargetPath,
              writeTargetPath: danglingTargetPath,
              relPath: "sym-file.txt",
              existed: false,
              overwrite: true,
              originalBuffer: null,
              originalMode: null,
              newContent: "should-not-follow-dangling\n"
            }
          ],
          { _fs: fakeFsExdev }
        ),
      /dangling symlink/i
    );
    assert.equal(directWriteCalled, false, "Direct writeFile fallback MUST NOT execute against a dangling symlink");

    // 3B. rollbackWrittenPlans collects rollback errors & runApplyEdits surfaces partial rollback failure explicitly
    const fakeFsRbFail = {
      writeFile: async () => {
        const e = new Error("EACCES: read-only rollback target");
        e.code = "EACCES";
        throw e;
      },
      chmod: async () => {},
      unlink: async () => {
        const e = new Error("EPERM: cannot unlink");
        e.code = "EPERM";
        throw e;
      },
      symlink: async () => {}
    };
    const rbFailures = await rollbackWrittenPlans(
      [
        {
          writeTargetPath: path.join(ws, "first.txt"),
          relPath: "first.txt",
          existed: true,
          originalBuffer: Buffer.from("ORIG\n", "utf8"),
          originalMode: null
        },
        {
          writeTargetPath: path.join(ws, "created.txt"),
          relPath: "created.txt",
          existed: false,
          originalBuffer: null,
          originalMode: null
        }
      ],
      fakeFsRbFail
    );
    assert.equal(rbFailures.length, 2, "rollbackWrittenPlans must report every failed rollback item");
    assert.equal(rbFailures[0].path, "created.txt");
    assert.match(rbFailures[0].error, /EPERM/);
    assert.equal(rbFailures[1].path, "first.txt");
    assert.match(rbFailures[1].error, /EACCES/);

    // End-to-end runApplyEdits: file1 commits, file2 fails commit, rollback of file1 fails -> explicit partial rollback failure
    const f1 = path.join(ws, "f1.txt");
    const f2 = path.join(ws, "f2.txt");
    fs.writeFileSync(f1, "F1_ORIG\n", "utf8");
    fs.writeFileSync(f2, "F2_ORIG\n", "utf8");

    const f1Norm = fs.realpathSync.native(f1).toLowerCase();
    const f2Norm = fs.realpathSync.native(f2).toLowerCase();
    let f1Committed = false;
    const partialFailFs = {
      mkdir: (...a) => fsp.mkdir(...a),
      chmod: (...a) => fsp.chmod(...a),
      unlink: (...a) => fsp.unlink(...a),
      lstat: (...a) => fsp.lstat(...a),
      stat: (...a) => fsp.stat(...a),
      symlink: (...a) => fsp.symlink(...a),
      writeFile: async (p, data, enc) => {
        if (f1Committed && path.resolve(p).toLowerCase() === f1Norm) {
          const e = new Error("EACCES: rollback write denied");
          e.code = "EACCES";
          throw e;
        }
        return fsp.writeFile(p, data, enc);
      },
      rename: async (src, dst) => {
        const dstNorm = path.resolve(dst).toLowerCase();
        if (f1Committed && dstNorm === f1Norm) {
          const e = new Error("EACCES: rollback write denied");
          e.code = "EACCES";
          throw e;
        }
        if (dstNorm === f2Norm) {
          const e = new Error("ENOSPC: no space left on device");
          e.code = "ENOSPC";
          throw e;
        }
        const res = await fsp.rename(src, dst);
        if (dstNorm === f1Norm) f1Committed = true;
        return res;
      }
    };

    await withTempEnv({ AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: cfgPath }, async () => {
      const partialRes = await runApplyEdits(
        {
          cwd: ws,
          edits: [
            { path: "f1.txt", hunks: [{ target: "F1_ORIG", replacement: "F1_NEW" }] },
            { path: "f2.txt", hunks: [{ target: "F2_ORIG", replacement: "F2_NEW" }] }
          ]
        },
        { _fs: partialFailFs }
      );
      assert.equal(partialRes.isError, true);
      assert.match(partialRes.text, /Write failed \(partial rollback failed for: f1\.txt/i);
      assert.match(partialRes.text, /EACCES: rollback write denied/);
      assert.doesNotMatch(partialRes.text, /changes rolled back/i);

      // 3C. Canonical mergeKey across realdir & symlink/junction parent dir prevents duplicate create & concurrent race
      const realDir = path.join(ws, "realdir");
      const linkDir = path.join(ws, "linkdir");
      fs.mkdirSync(realDir, { recursive: true });
      createDirLink(realDir, linkDir);

      const sameBatchDup = await runApplyEdits({
        cwd: ws,
        edits: [
          { path: "realdir/dup.txt", create: "ONE\n", overwrite: false },
          { path: "linkdir/dup.txt", create: "TWO\n", overwrite: false }
        ]
      });
      assert.equal(sameBatchDup.isError, true, "Same-batch create across realdir and symlinked parent dir must be rejected as duplicate");
      assert.match(sameBatchDup.text, /duplicate entries cannot mix 'create'/i);
      assert.equal(fs.existsSync(path.join(realDir, "dup.txt")), false);

      const [r1, r2] = await Promise.all([
        runApplyEdits({ cwd: ws, edits: [{ path: "realdir/race.txt", create: "A\n", overwrite: false }] }),
        runApplyEdits({ cwd: ws, edits: [{ path: "linkdir/race.txt", create: "B\n", overwrite: false }] })
      ]);
      const okCount = [r1, r2].filter((r) => !r.isError).length;
      const errList = [r1, r2].filter((r) => r.isError);
      assert.equal(okCount, 1, "Exactly one concurrent create across symlinked/real dir must win");
      assert.equal(errList.length, 1);
      assert.match(errList[0].text, /already exists/i);
    });
  } finally {
    cleanTmpDir(tmpDir);
  }
});

test("M1 (fast-mcp#10) & cross-lane isSafeRegex(pattern, flags): linear-time glob matcher and flag-aware regex safety", async () => {
  // 4A. Correctness of linear-time globToRegExp matcher
  assert.equal(globToRegExp("*.ts").test("app.ts"), true);
  assert.equal(globToRegExp("*.ts").test("src/app.ts"), false);
  assert.equal(globToRegExp("**/*.ts").test("app.ts"), true);
  assert.equal(globToRegExp("**/*.ts").test("a/b/c/app.ts"), true);
  assert.equal(globToRegExp("src/**/test?.{ts,tsx}").test("src/test1.ts"), true);
  assert.equal(globToRegExp("src/**/test?.{ts,tsx}").test("src/x/y/test2.tsx"), true);
  assert.equal(globToRegExp("src/**/test?.{ts,tsx}").test("src/x/y/test12.ts"), false);
  assert.equal(globToRegExp("file[0-9][!a-z].txt").test("file7Z.txt"), true);
  assert.equal(globToRegExp("file[0-9][!a-z].txt").test("file7a.txt"), false);
  assert.equal(globToRegExp("file[0-9][!a-z].txt").test("file7/.txt"), false);
  assert.equal(globToRegExp("sub\\*.txt").test("sub/hello.txt"), true);
  assert.equal(globToRegExp("./src/*.js").test("src/a.js"), true);
  assert.equal(globToRegExp("**/.hidden/**").test(".hidden/secret.txt"), true);
  assert.equal(globToRegExp("**/.hidden/**").test("a/.hidden/b/c.txt"), true);
  assert.equal(globToRegExp("**/.hidden/**").test("foo.hidden/secret.txt"), false);
  assert.throws(() => globToRegExp("a".repeat(513)), /max length/);
  assert.throws(() => globToRegExp("{a,{b,{c,{d,e}}}}"), /nesting depth/);
  assert.throws(() => globToRegExp("{a,b}{c,d}{e,f}{g,h}{i,j}{k,l}"), /expansion limit/);

  // 4B. ReDoS immunity: 8-star pattern against 100-char non-matching path must finish in < 5ms
  const evilGlob1 = globToRegExp("*a*a*a*a*a*a*a*b");
  const evilGlob2 = globToRegExp("**a**a**a**a**a**a**a**b");
  const path100 = "a".repeat(100) + "c";
  const slashPath100 = "a/".repeat(50) + "c";

  const t0 = performance.now();
  const m1 = evilGlob1.test(path100);
  const m2 = evilGlob2.test(slashPath100);
  const elapsedMs = performance.now() - t0;
  assert.equal(m1, false);
  assert.equal(m2, false);
  assert.ok(elapsedMs < 5, `Linear glob matcher took ${elapsedMs.toFixed(3)}ms (must be < 5ms)`);

  // 4C. Cross-lane isSafeRegex(pattern, flags) in runBatchSearch (Node fallback)
  const tmpDir = makeTmpDir("agy-m1-regex-");
  try {
    const ws = path.join(tmpDir, "ws");
    const cfgDir = path.join(tmpDir, "cfg");
    const dbPath = path.join(tmpDir, "m1.db");
    const cfgPath = path.join(cfgDir, "nonexistent.json");
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(ws, "sample.txt"), "alpha\nbeta\nfoo-bar\n", "utf8");
    fs.writeFileSync(path.join(ws, `${"a".repeat(90)}c.txt`), "x\n", "utf8");

    await withTempEnv({ AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: cfgPath }, async () => {
      // End-to-end 8-star glob query completes quickly
      const tSearch0 = performance.now();
      const globSearch = await runBatchSearch(
        { cwd: ws, queries: [{ type: "glob", pattern: "*a*a*a*a*a*a*a*b" }] },
        { forceNodeFallback: true }
      );
      assert.equal(globSearch.isError, false, globSearch.text);
      assert.ok(performance.now() - tSearch0 < 500, "End-to-end 8-star glob batch_search must be fast");

      // Flag-aware unsafe regexes rejected with actual flags passed to isSafeRegex(pattern, flags)
      const regexRes = await runBatchSearch(
        {
          cwd: ws,
          queries: [
            // Case-sensitive (flags = ""): [^a]+A+[^a]+A+! is unsafe when /i is OFF
            { type: "regex", pattern: "[^a]+A+[^a]+A+!", caseSensitive: true },
            // Multiline (flags = "gmsu"): ^/$ do not stop overlap in multiline mode
            { type: "regex", pattern: ".+$.+$.+$.+!", multiline: true },
            // Unicode /u code-point escape repeat under multiline (flags = "gmsu")
            { type: "regex", pattern: "\\u{6a}+\\u{6a}+\\u{6a}+\\u{6a}+!", multiline: true },
            // Unicode /u property escape repeat under multiline (flags = "gmsu")
            { type: "regex", pattern: "\\p{L}+\\p{L}+!", multiline: true },
            // Lookaround with ^ anchor
            { type: "regex", pattern: ".*(?<=^x.*)", caseSensitive: true },
            // Non-ASCII Unicode /i alternation
            { type: "regex", pattern: "(\\u03c2|\\u03c3)+!", caseSensitive: false },
            // Safe multiline regex still works
            { type: "regex", pattern: "alpha.*beta", multiline: true },
            // Safe regex needing /u fallback (identity escape \-) still works
            { type: "regex", pattern: "foo\\-bar", multiline: true }
          ]
        },
        { forceNodeFallback: true }
      );
      assert.equal(regexRes.isError, false, regexRes.text);
      const qSections = regexRes.text.split("## Query ");
      assert.match(qSections[1], /ERROR:.*Unsafe regex/i, `Case-sensitive unsafe regex must be rejected:\n${qSections[1]}`);
      assert.match(qSections[2], /ERROR:.*Unsafe regex/i, `Multiline ^/$ unsafe regex must be rejected:\n${qSections[2]}`);
      assert.match(qSections[3], /ERROR:.*Unsafe regex/i, `Unicode \\u{6a} unsafe regex must be rejected:\n${qSections[3]}`);
      assert.match(qSections[4], /ERROR:.*Unsafe regex/i, `Unicode \\p{L}+\\p{L}+! unsafe regex must be rejected:\n${qSections[4]}`);
      assert.match(qSections[5], /ERROR:.*Unsafe regex/i, `Lookaround ^ unsafe regex must be rejected:\n${qSections[5]}`);
      assert.match(qSections[6], /ERROR:.*Unsafe regex/i, `Non-ASCII /i alternation must be rejected:\n${qSections[6]}`);
      assert.ok(qSections[7].includes("alpha") && qSections[7].includes("beta"), `Safe multiline regex must match:\n${qSections[7]}`);
      assert.ok(qSections[8].includes("foo-bar"), `Safe /u-fallback regex must match:\n${qSections[8]}`);
    });
  } finally {
    cleanTmpDir(tmpDir);
  }
});
