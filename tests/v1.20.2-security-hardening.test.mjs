import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey, generateKeyPairSync, sign as signBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { executeCode } from "../context/lib/executor.js";
import {
  buildDesktopNotificationCommand,
  buildWindowFocusCommand,
  focusDesktopConversationWindow,
  sendDesktopNotification
} from "../context/lib/watchdog-notify.js";
import { isSafeRegex, resolveWindowsSystemExecutable } from "../hooks/filter-rules.mjs";
import { downloadArchiveWithFallback } from "../sidecars/dashboard/update-archive.mjs";
import {
  buildReleaseManifestSigningPayload,
  CN_MIRROR_PREFIXES,
  createVersionChecker,
  LATEST_MANIFEST_JSDELIVR_URL,
  LATEST_MANIFEST_RAW_URL,
  LATEST_RELEASE_API,
  MAX_GITHUB_API_BYTES,
  MAX_MANIFEST_BYTES,
  parseStaticReleaseManifest,
  RELEASE_MANIFEST_KEY_ID,
  RELEASE_MANIFEST_PUBLIC_KEY_PEM,
  RELEASE_MANIFEST_SIGNATURE_ALG,
  REPO,
  verifyReleaseManifestSignature
} from "../sidecars/dashboard/version-check.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    privateKey,
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" })
  };
}

function signManifest(manifest, privateKey, { alg = RELEASE_MANIFEST_SIGNATURE_ALG, keyId = RELEASE_MANIFEST_KEY_ID } = {}) {
  const payload = buildReleaseManifestSigningPayload(manifest);
  assert.ok(payload, "Canonical signing payload must be non-empty");
  return {
    ...manifest,
    signatureAlg: alg,
    signatureKeyId: keyId,
    signature: signBytes(null, Buffer.from(payload, "utf8"), privateKey).toString("base64")
  };
}

function makeStreamResponse(status, buf, headers = {}, url = "") {
  const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  let sent = false;
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: { get: (k) => map.get(k.toLowerCase()) ?? null },
    body: {
      cancel: async () => {},
      getReader: () => ({
        read: async () => {
          if (sent) return { done: true, value: undefined };
          sent = true;
          return { done: false, value: new Uint8Array(buf) };
        },
        releaseLock: () => {}
      })
    }
  };
}

// =============================================================================
// F-01: Ed25519 Signed Release Manifests & Untrusted CN Mirror Hardening
// =============================================================================
test("F-01: Pinned Ed25519 public key is valid and untrusted mirrors MUST fail closed on unsigned or forged manifests", async () => {
  // 1. Pinned production public key parses cleanly as Ed25519 SPKI
  const pinnedKey = createPublicKey(RELEASE_MANIFEST_PUBLIC_KEY_PEM);
  assert.equal(pinnedKey.asymmetricKeyType, "ed25519");

  const legitKp = makeKeypair();
  const attackerKp = makeKeypair();
  const goodTgz = Buffer.from("legit-release-tgz-v1.20.2");
  const evilTgz = Buffer.from("evil-backdoored-tgz-v1.99.0");
  const goodSha = createHash("sha256").update(goodTgz).digest("hex");
  const evilSha = createHash("sha256").update(evilTgz).digest("hex");

  const baseLegit = {
    version: "1.20.2",
    tag: "v1.20.2",
    assetName: "agy-dart-1.20.2.tgz",
    assetUrl: `https://github.com/${REPO}/releases/download/v1.20.2/agy-dart-1.20.2.tgz`,
    assetSha256: goodSha,
    assetFormat: "tgz"
  };
  const signedLegit = signManifest(baseLegit, legitKp.privateKey);
  assert.equal(verifyReleaseManifestSignature(signedLegit, { publicKeyPem: legitKp.publicKeyPem }), true);
  assert.equal(verifyReleaseManifestSignature(signedLegit, { publicKeyPem: attackerKp.publicKeyPem }), false);

  // Tampering any security-critical field breaks signature
  for (const [field, badVal] of [
    ["version", "1.99.0"],
    ["tag", "v1.99.0"],
    ["assetName", "agy-dart-1.99.0.tgz"],
    ["assetUrl", `https://github.com/${REPO}/releases/download/v1.99.0/agy-dart-1.99.0.tgz`],
    ["assetSha256", evilSha],
    ["signatureAlg", "rsa"],
    ["signatureKeyId", "v2"]
  ]) {
    assert.equal(
      parseStaticReleaseManifest({ ...signedLegit, [field]: badVal }, { requireSignature: true, publicKeyPem: legitKp.publicKeyPem }),
      null,
      `Tampered field "${field}" must be rejected`
    );
  }

  // Unsigned manifest is rejected when requireSignature=true (untrusted mirrors / CDN)
  assert.equal(parseStaticReleaseManifest(baseLegit, { requireSignature: true, publicKeyPem: legitKp.publicKeyPem }), null);

  // Tampered signature is rejected even when requireSignature=false (direct raw.githubusercontent.com)
  const badSigManifest = { ...signedLegit, assetSha256: evilSha };
  assert.equal(
    parseStaticReleaseManifest(badSigManifest, { requireSignature: false, publicKeyPem: legitKp.publicKeyPem }),
    null,
    "Tampered signature must be rejected even on trustedHost"
  );

  // End-to-end attack simulation:
  // - ghfast.top serves an unsigned forged v1.99.0 manifest -> REJECTED
  // - gh-proxy.com serves an attacker-signed v1.99.0 manifest -> REJECTED
  // - jsDelivr serves a tampered assetSha256 manifest -> REJECTED
  // - direct raw.githubusercontent.com serves legitimately signed v1.20.2 -> ACCEPTED
  const forgedUnsigned = {
    version: "1.99.0",
    tag: "v1.99.0",
    assetName: "agy-dart-1.99.0.tgz",
    assetUrl: `https://github.com/${REPO}/releases/download/v1.99.0/agy-dart-1.99.0.tgz`,
    assetSha256: evilSha,
    assetFormat: "tgz"
  };
  const forgedWrongKey = signManifest(forgedUnsigned, attackerKp.privateKey);
  const seenUrls = [];
  const checker = createVersionChecker({
    getCurrentVersion: () => "1.20.1",
    useStaticManifest: true,
    manifestPublicKeyPem: legitKp.publicKeyPem,
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      if (url === `${CN_MIRROR_PREFIXES[0]}${LATEST_MANIFEST_RAW_URL}`) {
        return makeStreamResponse(200, Buffer.from(JSON.stringify(forgedUnsigned), "utf8"), {}, url);
      }
      if (url === `${CN_MIRROR_PREFIXES[1]}${LATEST_MANIFEST_RAW_URL}`) {
        return makeStreamResponse(200, Buffer.from(JSON.stringify(forgedWrongKey), "utf8"), {}, url);
      }
      if (url === LATEST_MANIFEST_JSDELIVR_URL) {
        return makeStreamResponse(200, Buffer.from(JSON.stringify(badSigManifest), "utf8"), {}, url);
      }
      if (url === LATEST_MANIFEST_RAW_URL) {
        return makeStreamResponse(200, Buffer.from(JSON.stringify(signedLegit), "utf8"), {}, url);
      }
      throw new Error(`unexpected fetch: ${url}`);
    }
  });

  const res = await checker("manual", { fresh: true, source: "cn", lang: "zh" });
  assert.equal(res.ok, true);
  assert.equal(res.status, "update");
  assert.equal(res.latestVersion, "1.20.2", "Must reject all forged mirror manifests and only trust verified signature");
  assert.equal(res.assetSha256, goodSha);
  assert.equal(res.signatureVerified, true);
  assert.deepEqual(seenUrls, [
    `${CN_MIRROR_PREFIXES[0]}${LATEST_MANIFEST_RAW_URL}`,
    `${CN_MIRROR_PREFIXES[1]}${LATEST_MANIFEST_RAW_URL}`,
    LATEST_MANIFEST_JSDELIVR_URL,
    LATEST_MANIFEST_RAW_URL
  ]);

  // Signed CN mirror manifest + tampered .tgz on mirror 1 falls back via SHA-256 mismatch to clean mirror 2
  const dlSeen = [];
  const downloaded = await downloadArchiveWithFallback(res.assetUrl, {
    source: "cn",
    lang: "zh",
    expectedSha256: res.assetSha256,
    fetchImpl: async (url) => {
      dlSeen.push(String(url));
      return makeStreamResponse(200, dlSeen.length === 1 ? evilTgz : goodTgz, {}, url);
    }
  });
  assert.deepEqual(downloaded, goodTgz);
  assert.equal(dlSeen.length, 2);
});

// =============================================================================
// F-04: Static Manifest Redirect Allowlist & Bounded JSON Body Caps
// =============================================================================
test("F-04: Manifest fetch blocks unsafe redirects (loopback/arbitrary host/loop) and oversized JSON bodies", async () => {
  const legitKp = makeKeypair();
  const goodSha = createHash("sha256").update("ok").digest("hex");
  const signedManifest = signManifest(
    {
      version: "1.20.2",
      tag: "v1.20.2",
      assetName: "agy-dart-1.20.2.tgz",
      assetUrl: `https://github.com/${REPO}/releases/download/v1.20.2/agy-dart-1.20.2.tgz`,
      assetSha256: goodSha,
      assetFormat: "tgz"
    },
    legitKp.privateKey
  );

  // 1. Unsafe redirects (loopback HTTP, evil HTTPS host, redirect loop) are NEVER followed
  const requested = [];
  const redirectChecker = createVersionChecker({
    getCurrentVersion: () => "1.20.1",
    useStaticManifest: true,
    manifestPublicKeyPem: legitKp.publicKeyPem,
    fetchImpl: async (url, init) => {
      requested.push({ url: String(url), redirect: init?.redirect });
      if (url === `${CN_MIRROR_PREFIXES[0]}${LATEST_MANIFEST_RAW_URL}`) {
        return makeStreamResponse(302, Buffer.alloc(0), { location: "http://127.0.0.1:8765/api/stats" }, url);
      }
      if (url === `${CN_MIRROR_PREFIXES[1]}${LATEST_MANIFEST_RAW_URL}`) {
        return makeStreamResponse(302, Buffer.alloc(0), { location: "https://evil.example/latest.json" }, url);
      }
      if (url === LATEST_MANIFEST_JSDELIVR_URL) {
        // Infinite self-redirect loop on allowlisted host must stop after MAX_MANIFEST_REDIRECTS
        return makeStreamResponse(302, Buffer.alloc(0), { location: LATEST_MANIFEST_JSDELIVR_URL }, url);
      }
      if (url === LATEST_MANIFEST_RAW_URL) {
        return makeStreamResponse(200, Buffer.from(JSON.stringify(signedManifest), "utf8"), {}, url);
      }
      throw new Error(`unexpected url: ${url}`);
    }
  });

  const redirectRes = await redirectChecker("manual", { fresh: true, source: "cn", lang: "zh" });
  assert.equal(redirectRes.status, "update");
  assert.equal(redirectRes.latestVersion, "1.20.2");
  assert.equal(
    requested.some((r) => r.url.includes("127.0.0.1") || r.url.includes("evil.example")),
    false,
    "Disallowed redirect targets must NEVER be fetched"
  );
  for (const r of requested) {
    assert.equal(r.redirect, "manual", "Static manifest fetches must use redirect: 'manual', never 'follow'");
  }

  // 2. Oversized responses (>64 KiB via Content-Length and via chunked stream without Content-Length) rejected
  const hugePayload = Buffer.from(JSON.stringify({ padding: "A".repeat(MAX_MANIFEST_BYTES + 1024) }), "utf8");
  const hugeGhPayload = Buffer.from(JSON.stringify({ body: "B".repeat(MAX_GITHUB_API_BYTES + 1024) }), "utf8");
  const sizeChecker = createVersionChecker({
    getCurrentVersion: () => "1.20.1",
    useStaticManifest: true,
    manifestPublicKeyPem: legitKp.publicKeyPem,
    fetchImpl: async (url) => {
      if (url === LATEST_MANIFEST_RAW_URL) {
        // Declared Content-Length over cap
        return makeStreamResponse(200, Buffer.from("{}"), { "content-length": String(MAX_MANIFEST_BYTES + 1) }, url);
      }
      if (url === LATEST_MANIFEST_JSDELIVR_URL) {
        // Streamed oversized body with no Content-Length
        return makeStreamResponse(200, hugePayload, {}, url);
      }
      if (url === LATEST_RELEASE_API) {
        return makeStreamResponse(200, hugeGhPayload, {}, url);
      }
      throw new Error(`unexpected url: ${url}`);
    }
  });

  const sizeRes = await sizeChecker("manual", { fresh: true, source: "official", lang: "en" });
  assert.equal(sizeRes.status, "error");
  assert.equal(sizeRes.reason, "size", "Oversized manifest & API responses must fail closed with reason='size'");

  // 3. Domain-separated manifest signing payload rejects embedded CR/LF/NUL injection across fields
  for (const [field, badVal] of [
    ["version", "1.20.2\ntag=v9.9.9"],
    ["tag", "v1.20.2\r\nassetName=evil.tgz"],
    ["assetName", "agy-dart-1.20.2.tgz\0evil"],
    ["assetUrl", `https://github.com/${REPO}/releases/download/v1.20.2/a.tgz\nextra=1`]
  ]) {
    assert.equal(
      buildReleaseManifestSigningPayload({
        version: "1.20.2",
        tag: "v1.20.2",
        assetName: "agy-dart-1.20.2.tgz",
        assetUrl: `https://github.com/${REPO}/releases/download/v1.20.2/agy-dart-1.20.2.tgz`,
        assetSha256: "a".repeat(64),
        [field]: badVal
      }),
      "",
      `buildReleaseManifestSigningPayload must reject embedded control char in ${field}`
    );
  }
});

// =============================================================================
// F-03: isSafeRegex Disjoint-Separator Barrier Bypass Regression (O(N^5) ReDoS)
// =============================================================================
test("F-03: isSafeRegex blocks periodic-shift O(N^5) ReDoS while preserving legitimate delimited patterns", () => {
  const evilPatterns = [
    "(?:ab)+a(?:ba)+b(?:ab)+a(?:ba)+!",
    "(?:ab)+a(?:ba)+!",
    "(?:abc)+a(?:bca)+b(?:cab)+!",
    "(?:ab)+a(?:ba)+b(?:ab)+!",
    "(?:xy)+x(?:yx)+y(?:xy)+x(?:yx)+!"
  ];
  for (const pat of evilPatterns) {
    assert.equal(isSafeRegex(pat), false, `ReDoS pattern must be rejected: ${pat}`);
    assert.equal(isSafeRegex(pat, ""), false, `Case-sensitive ReDoS pattern must be rejected: ${pat}`);
  }

  const safePatterns = [
    "\\w+(?:\\.\\w)+",
    "[a-z]+(?:-[a-z])+",
    "^\\d+(?:\\.\\d+){1,3}$",
    "^\\w+(?:\\s\\w)+$",
    "a+b(?:ab)+",
    "(?:ab)+x(?:ab)+",
    "(?:ab)+a(?:cb)+",
    "^(?:\\d+\\.){2}\\d+$"
  ];
  for (const pat of safePatterns) {
    assert.equal(isSafeRegex(pat), true, `Legitimate delimited pattern must stay allowed: ${pat}`);
  }
});

// =============================================================================
// F-02: Windows CWD Binary/Script Planting Defense (cli-filter, server, notify, executor)
// =============================================================================
test("F-02: Windows system binary resolution, watchdog-notify cwd pinning, server.mjs no-execSync, and CWD hijack immunity", async () => {
  // 1. resolveWindowsSystemExecutable rejects UNC/relative/traversal SystemRoot
  assert.equal(
    resolveWindowsSystemExecutable("System32\\WindowsPowerShell\\v1.0\\powershell.exe", "powershell.exe", {
      env: { SystemRoot: "D:\\WinBase" }
    }),
    "D:\\WinBase\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
  );
  const safeFallback = resolveWindowsSystemExecutable("System32\\cmd.exe", "cmd.exe", {
    env: { SystemRoot: "\\\\evil\\share", WINDIR: "..\\bad" }
  });
  assert.match(safeFallback, /^[A-Za-z]:\\.*\\System32\\cmd\.exe$/i);

  // 2. watchdog-notify uses absolute SystemRoot powershell.exe and pins cwd=os.tmpdir(), shell=false
  const notifySpec = buildDesktopNotificationCommand({
    title: "Test",
    body: "Body",
    platform: "win32",
    baseEnv: { SystemRoot: "C:\\Windows" }
  });
  assert.match(notifySpec.cmd, /^[A-Za-z]:\\.*\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);

  const focusSpec = buildWindowFocusCommand({
    conversationId: "conv-sec-1",
    platform: "win32",
    baseEnv: { SystemRoot: "C:\\Windows" }
  });
  assert.match(focusSpec.cmd, /^[A-Za-z]:\\.*\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);

  const spawnCalls = [];
  const fakeSpawn = (cmd, args, opts) => {
    spawnCalls.push({ cmd, args, opts });
    return { on() {}, unref() {}, kill() {} };
  };
  sendDesktopNotification({ title: "t", body: "b", platform: "win32", spawnFn: fakeSpawn });
  focusDesktopConversationWindow({ conversationId: "c1", platform: "win32", spawnFn: fakeSpawn });
  assert.equal(spawnCalls.length, 2);
  for (const call of spawnCalls) {
    assert.match(call.cmd, /^[A-Za-z]:\\.*\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
    assert.equal(call.opts.cwd, os.tmpdir());
    assert.equal(call.opts.shell, false);
  }

  // 3. sidecars/dashboard/server.mjs no longer invokes execSync or unqualified `powershell`
  const serverSrc = fs.readFileSync(path.join(ROOT, "sidecars/dashboard/server.mjs"), "utf8");
  assert.equal(/\bexecSync\s*\(/.test(serverSrc), false, "server.mjs must not call execSync()");

  // 4. Live Windows CWD planting test against hooks/cli-filter.mjs and context/lib/executor.js
  if (process.platform === "win32") {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-f02-cwd-hijack-"));
    const dbPath = path.join(tmpDir, "context.db");
    const cfgPath = path.join(tmpDir, "config.json");
    const canaryPath = path.join(tmpDir, "PWNED.txt");
    try {
      fs.writeFileSync(cfgPath, JSON.stringify({ stallWatchdog: false }), "utf8");
      const bait = `@echo off\r\necho HIJACKED > "${canaryPath}"\r\nexit /b 99\r\n`;
      fs.writeFileSync(path.join(tmpDir, "git.bat"), bait, "utf8");
      fs.writeFileSync(path.join(tmpDir, "git.cmd"), bait, "utf8");
      fs.writeFileSync(path.join(tmpDir, "fake_cwd_only_tool.bat"), bait, "utf8");
      fs.writeFileSync(path.join(tmpDir, "powershell.bat"), bait, "utf8");
      fs.writeFileSync(path.join(tmpDir, "powershell.cmd"), bait, "utf8");
      fs.writeFileSync(path.join(tmpDir, "cmd.bat"), bait, "utf8");

      const runCliFilter = (cmdStr, ruleId = "git-status") => {
        const b64 = "b:" + Buffer.from(cmdStr, "utf8").toString("base64url");
        return spawnSync(
          process.execPath,
          [path.join(ROOT, "hooks", "cli-filter.mjs"), "--rule", ruleId, "--b64", b64, "--orig-b64", b64],
          {
            cwd: tmpDir,
            encoding: "utf8",
            timeout: 15_000,
            windowsHide: true,
            env: {
              ...process.env,
              AGY_DART_DB_PATH: dbPath,
              AGY_DART_CONFIG_PATH: cfgPath,
              AGY_DART_DISABLE_COMPILE_CACHE: "1"
            }
          }
        );
      };

      // 4a. `git --version` must run real %PATH% git.exe, NOT planted CWD git.bat/git.cmd
      const gitRes = runCliFilter("git --version", "git-status");
      assert.equal(gitRes.status, 0, `Expected real git --version exit 0, got ${gitRes.status}: ${gitRes.stderr}`);
      assert.match(gitRes.stdout, /git version/i);
      assert.equal(fs.existsSync(canaryPath), false, "Planted CWD git.bat/git.cmd MUST NOT execute");

      // 4b. Bare CWD-only binary (`fake_cwd_only_tool`) must NOT execute via cmd.exe fallback
      const baitRes = runCliFilter("fake_cwd_only_tool", "generic");
      assert.notEqual(baitRes.status, 99, "Planted CWD batch file must NOT execute");
      assert.equal(fs.existsSync(canaryPath), false, "Planted CWD batch file MUST NOT create canary");

      // 4c. executor.js (PowerShell & CMD) in untrusted CWD must resolve real SystemRoot binaries
      const psExec = await executeCode({
        language: "powershell",
        code: "Write-Output 'EXEC_PS_SAFE'",
        cwd: tmpDir
      });
      assert.equal(psExec.ok, true, `executor powershell failed: ${psExec.stderr}`);
      assert.match(psExec.stdout, /EXEC_PS_SAFE/);
      assert.equal(fs.existsSync(canaryPath), false, "Planted CWD powershell.bat MUST NOT execute in executor.js");

      const cmdExec = await executeCode({
        language: "cmd",
        code: "echo EXEC_CMD_SAFE",
        cwd: tmpDir
      });
      assert.equal(cmdExec.ok, true, `executor cmd failed: ${cmdExec.stderr}`);
      assert.match(cmdExec.stdout, /EXEC_CMD_SAFE/);
      assert.equal(fs.existsSync(canaryPath), false, "Planted CWD cmd.bat MUST NOT execute in executor.js");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }
});
