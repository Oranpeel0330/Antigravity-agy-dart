import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign as signBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildIslandBinarySigningPayload,
  buildReleaseManifestSigningPayload,
  CN_MIRROR_PREFIXES,
  createVersionChecker,
  fetchSignedIslandManifest,
  ISLAND_BINARY_SIGNING_DOMAIN,
  ISLAND_WIN_X64_ASSET_NAME,
  LATEST_MANIFEST_JSDELIVR_URL,
  LATEST_MANIFEST_RAW_URL,
  LATEST_RELEASE_API,
  parseIslandWinX64ManifestEntry,
  parseStaticReleaseManifest,
  RELEASE_MANIFEST_KEY_ID,
  RELEASE_MANIFEST_SIGNATURE_ALG,
  REPO,
  verifyIslandBinarySignature
} from "../sidecars/dashboard/version-check.mjs";
import {
  ensureNativeIslandBinary,
  hasPeMzHeader,
  inspectManagedIslandBinary,
  ISLAND_BINARY_ASSET_NAME,
  ISLAND_BINARY_FAILURE_COOLDOWN_MS,
  ISLAND_BINARY_META_NAME,
  ISLAND_BINARY_OLD_NAME,
  isNativeIslandCircuitOpen,
  isSafeCustomIslandBinPath,
  parseIslandEngine,
  resetIslandBinaryEnsureState,
  resetNativeIslandCircuit,
  resolveIslandBinDir,
  resolveVerifiedNativeIslandBinary,
  tripNativeIslandCircuit
} from "../sidecars/dashboard/island-binary.mjs";
import {
  buildNativeIslandLaunchSpec,
  buildPopoutLaunchSpec,
  openPopoutCompanionWindow,
  POPOUT_ISLAND_WIN_SCRIPT
} from "../sidecars/dashboard/popout-window.mjs";
import {
  attachIslandChild,
  clearIslandSessionDismissed,
  closePopoutCompanionServer,
  closeRuntimeStore,
  handlePopoutMutation,
  isIslandSessionDismissed,
  readIslandRestoreState,
  saveIslandRestoreState,
  scheduleNativeIslandBinaryWarmup
} from "../sidecars/dashboard/server.mjs";
import { installIslandBinaryWindows, purgeManagedIslandBinaries } from "../scripts/install.mjs";
import { parseTargetsArgs } from "../scripts/targets/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function makeKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    privateKey,
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" })
  };
}

function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function makeFakePe(label = "v1.21.0") {
  return Buffer.concat([Buffer.from([0x4d, 0x5a, 0x90, 0x00]), Buffer.from(`PE-FAKE-ISLAND-${label}`, "utf8")]);
}

function signRootManifest(manifest, privateKey) {
  const payload = buildReleaseManifestSigningPayload(manifest);
  assert.ok(payload, "root manifest payload must be non-empty");
  return {
    ...manifest,
    signatureAlg: RELEASE_MANIFEST_SIGNATURE_ALG,
    signatureKeyId: RELEASE_MANIFEST_KEY_ID,
    signature: signBytes(null, Buffer.from(payload, "utf8"), privateKey).toString("base64")
  };
}

function signIslandEntry({ version, tag = `v${version}`, assetSha256, assetName = ISLAND_WIN_X64_ASSET_NAME, assetUrl }, privateKey) {
  const url = assetUrl || `https://github.com/${REPO}/releases/download/${tag}/${assetName}`;
  const payload = buildIslandBinarySigningPayload({
    version,
    tag,
    platform: "win32-x64",
    assetName,
    assetUrl: url,
    assetSha256
  });
  assert.ok(payload, "island signing payload must be non-empty");
  return {
    assetName,
    assetUrl: url,
    assetSha256,
    signatureAlg: RELEASE_MANIFEST_SIGNATURE_ALG,
    signatureKeyId: RELEASE_MANIFEST_KEY_ID,
    signature: signBytes(null, Buffer.from(payload, "utf8"), privateKey).toString("base64")
  };
}

function makeDualSignedManifest({ version, tgzSha, exeSha, privateKey, includeIsland = true }) {
  const tag = `v${version}`;
  const root = signRootManifest(
    {
      version,
      tag,
      assetName: `agy-dart-${version}.tgz`,
      assetUrl: `https://github.com/${REPO}/releases/download/${tag}/agy-dart-${version}.tgz`,
      assetSha256: tgzSha,
      assetFormat: "tgz"
    },
    privateKey
  );
  if (!includeIsland) return root;
  return {
    ...root,
    islandWinX64: signIslandEntry({ version, tag, assetSha256: exeSha }, privateKey)
  };
}

function makeJsonResponse(status, obj, url = "") {
  const buf = Buffer.from(JSON.stringify(obj), "utf8");
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: new Map([["content-length", String(buf.byteLength)]]),
    arrayBuffer: async () => buf
  };
}

function makeBytesResponse(status, buf, url = "") {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: new Map([["content-length", String(buf.byteLength)]]),
    arrayBuffer: async () => buf
  };
}

function makeFakeChild() {
  const child = new EventEmitter();
  child.exitCode = null;
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    return true;
  };
  child.unref = () => {};
  return child;
}

function writeVerifiedManagedBinary(binDir, { version, exeBuf, privateKey }) {
  fs.mkdirSync(binDir, { recursive: true });
  const tag = `v${version}`;
  const exeSha = sha256Hex(exeBuf);
  const signed = signIslandEntry({ version, tag, assetSha256: exeSha }, privateKey);
  const meta = {
    version,
    tag,
    platform: "win32-x64",
    ...signed
  };
  const exePath = path.join(binDir, ISLAND_BINARY_ASSET_NAME);
  const metaPath = path.join(binDir, ISLAND_BINARY_META_NAME);
  fs.writeFileSync(exePath, exeBuf);
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n", "utf8");
  return { exePath, metaPath, meta, exeSha };
}

test("1. version-check.mjs: islandWinX64 domain-separated Ed25519 sign/verify, unconditional check, fail-isolation, and backward compatibility", async () => {
  const kp = makeKeypair();
  const attacker = makeKeypair();
  const tgzSha = sha256Hex(Buffer.from("tgz-1.21.0"));
  const exeSha = sha256Hex(makeFakePe("1.21.0"));
  const expectedUrl = `https://github.com/${REPO}/releases/download/v1.21.0/${ISLAND_WIN_X64_ASSET_NAME}`;

  // Canonical signing payload exact format
  const canonical = buildIslandBinarySigningPayload({
    version: "1.21.0",
    tag: "v1.21.0",
    assetUrl: expectedUrl,
    assetSha256: exeSha
  });
  assert.equal(
    canonical,
    `${ISLAND_BINARY_SIGNING_DOMAIN}\nversion=1.21.0\ntag=v1.21.0\nplatform=win32-x64\nassetName=${ISLAND_WIN_X64_ASSET_NAME}\nassetUrl=${expectedUrl}\nassetSha256=${exeSha}\n`
  );
  assert.equal(buildIslandBinarySigningPayload({ version: "1.21.0\nevil", tag: "v1.21.0", assetUrl: expectedUrl, assetSha256: exeSha }), "");
  assert.equal(buildIslandBinarySigningPayload({ version: "1.21.0", tag: "v1.21.0", assetUrl: expectedUrl, assetSha256: "not-hex" }), "");

  // Dual-signed manifest parses both root and islandWinX64
  const dual = makeDualSignedManifest({ version: "1.21.0", tgzSha, exeSha, privateKey: kp.privateKey });
  const parsed = parseStaticReleaseManifest(dual, { requireSignature: true, publicKeyPem: kp.publicKeyPem });
  assert.ok(parsed);
  assert.equal(parsed.latestVersion, "1.21.0");
  assert.equal(parsed.signatureVerified, true);
  assert.ok(parsed.islandWinX64);
  assert.equal(parsed.islandWinX64.signatureVerified, true);
  assert.equal(parsed.islandWinX64.assetName, ISLAND_WIN_X64_ASSET_NAME);
  assert.equal(parsed.islandWinX64.assetUrl, expectedUrl);
  assert.equal(parsed.islandWinX64.assetSha256, exeSha);
  assert.equal(verifyIslandBinarySignature(parsed.islandWinX64, { publicKeyPem: kp.publicKeyPem }), true);
  assert.equal(verifyIslandBinarySignature(parsed.islandWinX64, { publicKeyPem: attacker.publicKeyPem }), false);

  // Domain separation: signature created over root domain MUST fail island verification
  const rootDomainSig = signBytes(
    null,
    Buffer.from(
      buildReleaseManifestSigningPayload({
        version: "1.21.0",
        tag: "v1.21.0",
        assetName: ISLAND_WIN_X64_ASSET_NAME,
        assetUrl: expectedUrl,
        assetSha256: exeSha
      }),
      "utf8"
    ),
    kp.privateKey
  ).toString("base64");
  assert.equal(
    verifyIslandBinarySignature({ ...parsed.islandWinX64, signature: rootDomainSig }, { publicKeyPem: kp.publicKeyPem }),
    false,
    "cross-domain signature replay must be rejected"
  );

  // Unconditional Ed25519 enforcement on islandWinX64 EVEN when requireSignature=false (raw.githubusercontent.com)
  // AND fail-isolated: invalid islandWinX64 drops ONLY islandWinX64 without breaking root .tgz check
  const invalidIslandVariants = [
    { ...dual.islandWinX64, signature: undefined, signatureAlg: undefined, signatureKeyId: undefined }, // unsigned
    signIslandEntry({ version: "1.21.0", assetSha256: exeSha }, attacker.privateKey), // wrong key
    { ...dual.islandWinX64, assetSha256: sha256Hex(Buffer.from("tampered")) }, // tampered sha
    { ...dual.islandWinX64, assetName: "other.exe" }, // wrong name
    { ...dual.islandWinX64, assetUrl: `https://github.com/${REPO}/releases/download/v1.20.9/${ISLAND_WIN_X64_ASSET_NAME}` }, // wrong tag URL
    { ...dual.islandWinX64, platform: "linux-x64" } // wrong platform
  ];
  for (const badIsland of invalidIslandVariants) {
    const res = parseStaticReleaseManifest(
      { ...dual, islandWinX64: badIsland },
      { requireSignature: false, publicKeyPem: kp.publicKeyPem }
    );
    assert.ok(res, "root .tgz manifest must still parse when islandWinX64 is invalid (fail-isolated)");
    assert.equal(res.latestVersion, "1.21.0");
    assert.equal(res.assetSha256, tgzSha);
    assert.equal(Object.hasOwn(res, "islandWinX64"), false, "invalid islandWinX64 must be dropped unconditionally");
  }

  // Backward compatibility: legacy manifest without islandWinX64 omits islandWinX64 key cleanly
  const legacy = makeDualSignedManifest({ version: "1.20.10", tgzSha, exeSha, privateKey: kp.privateKey, includeIsland: false });
  const parsedLegacy = parseStaticReleaseManifest(legacy, { requireSignature: true, publicKeyPem: kp.publicKeyPem });
  assert.ok(parsedLegacy);
  assert.equal(Object.hasOwn(parsedLegacy, "islandWinX64"), false);
  assert.equal(parseIslandWinX64ManifestEntry(null, { version: "1.21.0", tag: "v1.21.0" }), null);

  // createVersionChecker attaches verified islandWinX64 on update, direct current, and fallback current, and omits when absent
  const updateChecker = createVersionChecker({
    getCurrentVersion: () => "1.20.10",
    useStaticManifest: true,
    manifestPublicKeyPem: kp.publicKeyPem,
    fetchImpl: async (url) => makeJsonResponse(200, dual, url)
  });
  const updRes = await updateChecker("manual", { fresh: true, source: "official", lang: "en" });
  assert.equal(updRes.status, "update");
  assert.equal(updRes.islandWinX64?.assetSha256, exeSha);

  const curChecker = createVersionChecker({
    getCurrentVersion: () => "1.21.0",
    useStaticManifest: true,
    manifestPublicKeyPem: kp.publicKeyPem,
    fetchImpl: async (url) => makeJsonResponse(200, dual, url)
  });
  const curRes = await curChecker("manual", { fresh: true, source: "official", lang: "en" });
  assert.equal(curRes.status, "current");
  assert.equal(curRes.islandWinX64?.assetSha256, exeSha);

  // Fallback current via staleProne jsDelivr when raw & githubApi fail
  const fallbackChecker = createVersionChecker({
    getCurrentVersion: () => "1.21.0",
    useStaticManifest: true,
    manifestPublicKeyPem: kp.publicKeyPem,
    fetchImpl: async (url) => {
      if (url === LATEST_MANIFEST_JSDELIVR_URL) return makeJsonResponse(200, dual, url);
      throw new Error("downstream down");
    }
  });
  const fbRes = await fallbackChecker("manual", { fresh: true, source: "cn", lang: "zh" });
  assert.equal(fbRes.status, "current");
  assert.equal(fbRes.islandWinX64?.assetSha256, exeSha);

  // Absent islandWinX64 -> key NOT present on result
  const legacyChecker = createVersionChecker({
    getCurrentVersion: () => "1.20.10",
    useStaticManifest: true,
    manifestPublicKeyPem: kp.publicKeyPem,
    fetchImpl: async (url) => makeJsonResponse(200, legacy, url)
  });
  const legRes = await legacyChecker("manual", { fresh: true, source: "official", lang: "en" });
  assert.equal(legRes.status, "current");
  assert.equal(Object.hasOwn(legRes, "islandWinX64"), false);
});

test("2. version-check.mjs: fetchSignedIslandManifest skips stale mirrors/jsDelivr/missing islandWinX64 up to raw and never queries GitHub API", async () => {
  const kp = makeKeypair();
  const tgzSha = sha256Hex(Buffer.from("tgz"));
  const exeSha = sha256Hex(makeFakePe("1.21.0"));
  const staleManifest = makeDualSignedManifest({ version: "1.20.10", tgzSha, exeSha, privateKey: kp.privateKey, includeIsland: true });
  const noIslandManifest = makeDualSignedManifest({ version: "1.21.0", tgzSha, exeSha, privateKey: kp.privateKey, includeIsland: false });
  const freshManifest = makeDualSignedManifest({ version: "1.21.0", tgzSha, exeSha, privateKey: kp.privateKey, includeIsland: true });
  const tamperedIslandManifest = {
    ...freshManifest,
    islandWinX64: { ...freshManifest.islandWinX64, assetSha256: sha256Hex(Buffer.from("evil")) }
  };

  const seenUrls = [];
  const res = await fetchSignedIslandManifest({
    currentVersion: "1.21.0",
    source: "cn",
    lang: "zh",
    publicKeyPem: kp.publicKeyPem,
    fetchImpl: async (url) => {
      seenUrls.push(url);
      if (url === `${CN_MIRROR_PREFIXES[0]}${LATEST_MANIFEST_RAW_URL}`) return makeJsonResponse(200, staleManifest, url);
      if (url === `${CN_MIRROR_PREFIXES[1]}${LATEST_MANIFEST_RAW_URL}`) return makeJsonResponse(200, noIslandManifest, url);
      if (url === LATEST_MANIFEST_JSDELIVR_URL) return makeJsonResponse(200, tamperedIslandManifest, url);
      if (url === LATEST_MANIFEST_RAW_URL) return makeJsonResponse(200, freshManifest, url);
      throw new Error(`unexpected url: ${url}`);
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.latestVersion, "1.21.0");
  assert.equal(res.sourceUrl, LATEST_MANIFEST_RAW_URL);
  assert.equal(res.islandWinX64.assetSha256, exeSha);
  assert.deepEqual(seenUrls, [
    `${CN_MIRROR_PREFIXES[0]}${LATEST_MANIFEST_RAW_URL}`,
    `${CN_MIRROR_PREFIXES[1]}${LATEST_MANIFEST_RAW_URL}`,
    LATEST_MANIFEST_JSDELIVR_URL,
    LATEST_MANIFEST_RAW_URL
  ]);

  // Fail-closed when main/latest.json has already moved to v1.22.0 (never queries api.github.com)
  const newerManifest = makeDualSignedManifest({ version: "1.22.0", tgzSha, exeSha, privateKey: kp.privateKey, includeIsland: true });
  const mismatchUrls = [];
  const mismatchRes = await fetchSignedIslandManifest({
    currentVersion: "1.21.0",
    source: "cn",
    lang: "zh",
    publicKeyPem: kp.publicKeyPem,
    fetchImpl: async (url) => {
      mismatchUrls.push(url);
      return makeJsonResponse(200, newerManifest, url);
    }
  });
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.reason, "versionMismatch");
  assert.equal(mismatchRes.latestVersion, "1.22.0");
  assert.equal(mismatchUrls.includes(LATEST_RELEASE_API), false, "must NEVER call unsigned GitHub API");
});

test("3. island-binary.mjs: pure Win32 path guards, engine/platform/arch checks, circuit breaker, and existsSync gate (cross-platform)", () => {
  resetNativeIslandCircuit();
  assert.equal(parseIslandEngine({}), "auto");
  assert.equal(parseIslandEngine({ AGY_DART_ISLAND_ENGINE: "native" }), "native");
  assert.equal(parseIslandEngine({ AGY_DART_ISLAND_ENGINE: "PS1" }), "ps1");
  assert.equal(parseIslandEngine({ AGY_DART_ISLAND_ENGINE: "unknown" }), "auto");

  // Pure Win32 AGY_DART_ISLAND_BIN path validation (runs identically on Linux & Windows)
  assert.equal(isSafeCustomIslandBinPath("C:\\dev\\agy-dart-island-win-x64.exe"), true);
  assert.equal(isSafeCustomIslandBinPath("D:/build/island.exe"), true);
  assert.equal(isSafeCustomIslandBinPath("\\\\evil-host\\share\\island.exe"), false);
  assert.equal(isSafeCustomIslandBinPath("//evil-host/share/island.exe"), false);
  assert.equal(isSafeCustomIslandBinPath("\\Windows\\System32\\island.exe"), false);
  assert.equal(isSafeCustomIslandBinPath("/tmp/island.exe"), false);
  assert.equal(isSafeCustomIslandBinPath("C:\\dev\\..\\evil.exe"), false);
  assert.equal(isSafeCustomIslandBinPath("C:\\dev\\script.ps1"), false);
  assert.equal(isSafeCustomIslandBinPath("C:\\dev\\bad\npath.exe"), false);
  assert.equal(isSafeCustomIslandBinPath("relative\\island.exe"), false);

  // Custom env without USERPROFILE/HOME and without explicit homedirFn/binDir must return ""
  assert.equal(resolveIslandBinDir({ platform: "win32", env: { SystemRoot: "C:\\Windows" } }), "");
  assert.equal(
    resolveIslandBinDir({ platform: "win32", env: { USERPROFILE: "C:\\Users\\Alice" } }),
    "C:\\Users\\Alice\\.agy-dart\\bin"
  );

  // existsSync gate MUST fire before any real fsMod.lstatSync / readFileSync call
  let touchedDisk = false;
  const poisonedFs = {
    lstatSync() {
      touchedDisk = true;
      throw new Error("should not touch disk");
    },
    readFileSync() {
      touchedDisk = true;
      throw new Error("should not touch disk");
    }
  };
  assert.equal(
    resolveVerifiedNativeIslandBinary({
      expectedVersion: "1.21.0",
      platform: "win32",
      arch: "x64",
      env: { USERPROFILE: "C:\\Users\\Alice" },
      existsSync: () => false,
      fsMod: poisonedFs
    }),
    null
  );
  assert.equal(touchedDisk, false, "existsSync=false must short-circuit before lstatSync/readFileSync");

  // Non-win32, non-x64, engine=ps1, and open circuit all fail closed
  assert.equal(resolveVerifiedNativeIslandBinary({ platform: "linux", arch: "x64", existsSync: () => true, fsMod: poisonedFs }), null);
  assert.equal(resolveVerifiedNativeIslandBinary({ platform: "win32", arch: "arm64", existsSync: () => true, fsMod: poisonedFs }), null);
  assert.equal(
    resolveVerifiedNativeIslandBinary({
      platform: "win32",
      arch: "x64",
      env: { AGY_DART_ISLAND_ENGINE: "ps1", USERPROFILE: "C:\\Users\\Alice" },
      existsSync: () => true,
      fsMod: poisonedFs
    }),
    null
  );
  tripNativeIslandCircuit("unit_test");
  assert.equal(isNativeIslandCircuitOpen(), true);
  assert.equal(
    resolveVerifiedNativeIslandBinary({
      platform: "win32",
      arch: "x64",
      env: { USERPROFILE: "C:\\Users\\Alice" },
      existsSync: () => true,
      fsMod: poisonedFs
    }),
    null
  );
  resetNativeIslandCircuit();
  assert.equal(isNativeIslandCircuitOpen(), false);
  assert.equal(hasPeMzHeader(Buffer.from([0x4d, 0x5a])), true);
  assert.equal(hasPeMzHeader(Buffer.from("<!DOCTYPE html>")), false);
});

test("4. island-binary.mjs: disk verification (Ed25519 + SHA-256 + MZ + symlink rejection + AGY_DART_ISLAND_BIN)", (t) => {
  resetNativeIslandCircuit();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1210-verify-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const kp = makeKeypair();
  const fakeHome = path.join(tmpDir, "home");
  const binDir = path.join(fakeHome, ".agy-dart", "bin");
  const exeBuf = makeFakePe("1.21.0");
  const { exePath, metaPath, meta } = writeVerifiedManagedBinary(binDir, {
    version: "1.21.0",
    exeBuf,
    privateKey: kp.privateKey
  });

  // Valid managed binary resolves cleanly
  const okRes = resolveVerifiedNativeIslandBinary({
    expectedVersion: "1.21.0",
    platform: "win32",
    arch: "x64",
    env: { USERPROFILE: fakeHome },
    pathMod: path,
    publicKeyPem: kp.publicKeyPem
  });
  assert.ok(okRes);
  assert.equal(okRes.source, "managed");
  assert.equal(okRes.exePath, exePath);
  assert.equal(okRes.version, "1.21.0");

  // Version mismatch rejected
  assert.equal(
    resolveVerifiedNativeIslandBinary({
      expectedVersion: "1.21.1",
      platform: "win32",
      arch: "x64",
      env: { USERPROFILE: fakeHome },
      pathMod: path,
      publicKeyPem: kp.publicKeyPem
    }),
    null
  );

  // Symlinked directory or file rejected (mocked lstatSync guarantees strict assertion on all OSes)
  const symlinkDirFs = {
    ...fs,
    lstatSync: (p) => {
      const real = fs.lstatSync(p);
      if (path.resolve(p) === path.resolve(binDir)) {
        return { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false, size: 0 };
      }
      return real;
    }
  };
  assert.equal(
    resolveVerifiedNativeIslandBinary({
      expectedVersion: "1.21.0",
      platform: "win32",
      arch: "x64",
      env: { USERPROFILE: fakeHome },
      fsMod: symlinkDirFs,
      pathMod: path,
      publicKeyPem: kp.publicKeyPem
    }),
    null,
    "symlinked bin dir must be rejected"
  );

  const symlinkExeFs = {
    ...fs,
    lstatSync: (p) => {
      const real = fs.lstatSync(p);
      if (path.resolve(p) === path.resolve(exePath)) {
        return { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false, size: exeBuf.byteLength };
      }
      return real;
    }
  };
  assert.equal(
    resolveVerifiedNativeIslandBinary({
      expectedVersion: "1.21.0",
      platform: "win32",
      arch: "x64",
      env: { USERPROFILE: fakeHome },
      fsMod: symlinkExeFs,
      pathMod: path,
      publicKeyPem: kp.publicKeyPem
    }),
    null,
    "symlinked .exe must be rejected"
  );

  // AGY_DART_ISLAND_BIN local dev override skips .meta.json Ed25519 when valid PE MZ
  const devExe = path.join(tmpDir, "local-dev-island.exe");
  fs.writeFileSync(devExe, makeFakePe("local-dev"));
  const devRes = resolveVerifiedNativeIslandBinary({
    expectedVersion: "1.21.0",
    platform: "win32",
    arch: "x64",
    env: { USERPROFILE: fakeHome, AGY_DART_ISLAND_BIN: devExe },
    pathMod: path,
    publicKeyPem: kp.publicKeyPem
  });
  assert.ok(devRes);
  assert.equal(devRes.source, "env");
  assert.equal(devRes.exePath, devExe);

  // Invalid AGY_DART_ISLAND_BIN (non-MZ) fails closed instead of silently launching managed binary
  const badDevExe = path.join(tmpDir, "not-pe.exe");
  fs.writeFileSync(badDevExe, Buffer.from("NOT_A_PE_FILE"));
  assert.equal(
    resolveVerifiedNativeIslandBinary({
      expectedVersion: "1.21.0",
      platform: "win32",
      arch: "x64",
      env: { USERPROFILE: fakeHome, AGY_DART_ISLAND_BIN: badDevExe },
      pathMod: path,
      publicKeyPem: kp.publicKeyPem
    }),
    null
  );

  // Tampered .exe bytes fail SHA-256 check
  fs.writeFileSync(exePath, makeFakePe("TAMPERED"));
  assert.equal(
    resolveVerifiedNativeIslandBinary({
      expectedVersion: "1.21.0",
      platform: "win32",
      arch: "x64",
      env: { USERPROFILE: fakeHome },
      pathMod: path,
      publicKeyPem: kp.publicKeyPem
    }),
    null
  );

  // Non-MZ binary even with matching SHA-256 & valid Ed25519 signature MUST still be rejected
  const nonPeBuf = Buffer.from("<html>fake</html>");
  writeVerifiedManagedBinary(binDir, { version: "1.21.0", exeBuf: nonPeBuf, privateKey: kp.privateKey });
  assert.equal(
    resolveVerifiedNativeIslandBinary({
      expectedVersion: "1.21.0",
      platform: "win32",
      arch: "x64",
      env: { USERPROFILE: fakeHome },
      pathMod: path,
      publicKeyPem: kp.publicKeyPem
    }),
    null
  );

  // Tampered .meta.json signature fails
  fs.writeFileSync(exePath, exeBuf);
  fs.writeFileSync(metaPath, JSON.stringify({ ...meta, signature: Buffer.alloc(64, 1).toString("base64") }), "utf8");
  assert.equal(
    resolveVerifiedNativeIslandBinary({
      expectedVersion: "1.21.0",
      platform: "win32",
      arch: "x64",
      env: { USERPROFILE: fakeHome },
      pathMod: path,
      publicKeyPem: kp.publicKeyPem
    }),
    null
  );
});

test("5. island-binary.mjs: ensureNativeIslandBinary single-flight, 15m cooldown, EBUSY .exe.old swap + rollback, and .meta.json written last", async (t) => {
  resetNativeIslandCircuit();
  resetIslandBinaryEnsureState();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1210-ensure-"));
  t.after(() => {
    resetIslandBinaryEnsureState();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const kp = makeKeypair();
  const tgzSha = sha256Hex(Buffer.from("tgz-1.21.0"));
  const exeBufV1 = makeFakePe("1.21.0");
  const exeShaV1 = sha256Hex(exeBufV1);
  const manifestV1 = makeDualSignedManifest({ version: "1.21.0", tgzSha, exeSha: exeShaV1, privateKey: kp.privateKey });
  const assetUrlV1 = manifestV1.islandWinX64.assetUrl;
  const binDir = path.join(tmpDir, "home1", ".agy-dart", "bin");

  // Test suppression obeyed when fetchImpl is NOT injected
  const suppressed = await ensureNativeIslandBinary({
    currentVersion: "1.21.0",
    platform: "win32",
    arch: "x64",
    env: { NODE_TEST_CONTEXT: "child-v8" },
    binDir,
    pathMod: path
  });
  assert.equal(suppressed.ok, false);
  assert.equal(suppressed.status, "skipped");
  assert.equal(suppressed.reason, "suppressed_in_test");

  // Single-flight concurrent download + write order (.exe BEFORE .meta.json)
  const writeOrder = [];
  const trackingFs = {
    ...fs,
    renameSync(src, dst) {
      writeOrder.push(path.basename(dst));
      return fs.renameSync(src, dst);
    }
  };
  let manifestHits = 0;
  let assetHits = 0;
  const mockFetch = async (url) => {
    await new Promise((r) => setTimeout(r, 15));
    if (url.endsWith("/latest.json")) {
      manifestHits += 1;
      return makeJsonResponse(200, manifestV1, url);
    }
    if (url.endsWith(ISLAND_WIN_X64_ASSET_NAME)) {
      assetHits += 1;
      return makeBytesResponse(200, exeBufV1, url);
    }
    throw new Error(`unexpected url: ${url}`);
  };
  const [r1, r2] = await Promise.all([
    ensureNativeIslandBinary({
      currentVersion: "1.21.0",
      source: "official",
      lang: "en",
      platform: "win32",
      arch: "x64",
      binDir,
      fsMod: trackingFs,
      pathMod: path,
      fetchImpl: mockFetch,
      publicKeyPem: kp.publicKeyPem
    }),
    ensureNativeIslandBinary({
      currentVersion: "1.21.0",
      source: "official",
      lang: "en",
      platform: "win32",
      arch: "x64",
      binDir,
      fsMod: trackingFs,
      pathMod: path,
      fetchImpl: mockFetch,
      publicKeyPem: kp.publicKeyPem
    })
  ]);
  assert.equal(r1.ok, true);
  assert.equal(r1.status, "installed");
  assert.deepEqual(r2, r1);
  assert.equal(manifestHits, 1, "concurrent calls must single-flight manifest fetch");
  assert.equal(assetHits, 1, "concurrent calls must single-flight asset download");
  assert.deepEqual(writeOrder, [ISLAND_BINARY_ASSET_NAME, ISLAND_BINARY_META_NAME], ".meta.json MUST be committed LAST");

  // Cached hit makes 0 network requests
  const cachedRes = await ensureNativeIslandBinary({
    currentVersion: "1.21.0",
    source: "official",
    lang: "en",
    platform: "win32",
    arch: "x64",
    binDir,
    pathMod: path,
    fetchImpl: async () => {
      throw new Error("cached binary must not hit network");
    },
    publicKeyPem: kp.publicKeyPem
  });
  assert.equal(cachedRes.ok, true);
  assert.equal(cachedRes.status, "cached");

  // 15-minute failure cooldown
  let clock = 1_750_000_000_000;
  let failFetches = 0;
  const binDirFail = path.join(tmpDir, "home-fail", ".agy-dart", "bin");
  const failFetch = async () => {
    failFetches += 1;
    throw new Error("offline");
  };
  const f1 = await ensureNativeIslandBinary({
    currentVersion: "1.21.0",
    source: "official",
    lang: "en",
    platform: "win32",
    arch: "x64",
    binDir: binDirFail,
    pathMod: path,
    now: () => clock,
    fetchImpl: failFetch,
    publicKeyPem: kp.publicKeyPem
  });
  assert.equal(f1.ok, false);
  const hitsAfterFirstFail = failFetches;
  const f2 = await ensureNativeIslandBinary({
    currentVersion: "1.21.0",
    source: "official",
    lang: "en",
    platform: "win32",
    arch: "x64",
    binDir: binDirFail,
    pathMod: path,
    now: () => clock + 60_000,
    fetchImpl: failFetch,
    publicKeyPem: kp.publicKeyPem
  });
  assert.equal(f2.status, "cooldown");
  assert.equal(failFetches, hitsAfterFirstFail, "cooldown must prevent redundant fetches");
  clock += ISLAND_BINARY_FAILURE_COOLDOWN_MS + 1;
  const f3 = await ensureNativeIslandBinary({
    currentVersion: "1.21.0",
    source: "official",
    lang: "en",
    platform: "win32",
    arch: "x64",
    binDir: binDirFail,
    pathMod: path,
    now: () => clock,
    fetchImpl: failFetch,
    publicKeyPem: kp.publicKeyPem
  });
  assert.equal(f3.status, "error");
  assert.ok(failFetches > hitsAfterFirstFail, "expired cooldown must allow retry");

  // Windows EBUSY .exe.old swap happy path (upgrade 1.21.0 -> 1.21.1)
  const exeBufV2 = makeFakePe("1.21.1");
  const exeShaV2 = sha256Hex(exeBufV2);
  const manifestV2 = makeDualSignedManifest({ version: "1.21.1", tgzSha, exeSha: exeShaV2, privateKey: kp.privateKey });
  const exePath = path.join(binDir, ISLAND_BINARY_ASSET_NAME);
  let injectedEbusy = false;
  const ebusySwapFs = {
    ...fs,
    renameSync(src, dst) {
      if (!injectedEbusy && path.basename(dst) === ISLAND_BINARY_ASSET_NAME && path.basename(src).endsWith(".tmp")) {
        injectedEbusy = true;
        const err = new Error("EBUSY simulated");
        err.code = "EBUSY";
        throw err;
      }
      return fs.renameSync(src, dst);
    }
  };
  const swapRes = await ensureNativeIslandBinary({
    currentVersion: "1.21.1",
    source: "official",
    lang: "en",
    platform: "win32",
    arch: "x64",
    binDir,
    fsMod: ebusySwapFs,
    pathMod: path,
    fetchImpl: async (url) =>
      url.endsWith("/latest.json") ? makeJsonResponse(200, manifestV2, url) : makeBytesResponse(200, exeBufV2, url),
    publicKeyPem: kp.publicKeyPem
  });
  assert.equal(swapRes.ok, true);
  assert.equal(injectedEbusy, true);
  assert.deepEqual(fs.readFileSync(exePath), exeBufV2);
  assert.equal(fs.existsSync(path.join(binDir, ISLAND_BINARY_OLD_NAME)), false, ".exe.old should be cleaned up best-effort");

  // Windows EBUSY + second-rename EPERM -> automatic rollback preserves previous .exe & .meta.json
  const exeBufV3 = makeFakePe("1.21.2");
  const exeShaV3 = sha256Hex(exeBufV3);
  const manifestV3 = makeDualSignedManifest({ version: "1.21.2", tgzSha, exeSha: exeShaV3, privateKey: kp.privateKey });
  let renameAttempt = 0;
  const rollbackFs = {
    ...fs,
    renameSync(src, dst) {
      if (path.basename(dst) === ISLAND_BINARY_ASSET_NAME && path.basename(src).endsWith(".tmp")) {
        renameAttempt += 1;
        const err = new Error(renameAttempt === 1 ? "EBUSY simulated" : "EPERM second rename");
        err.code = renameAttempt === 1 ? "EBUSY" : "EPERM";
        throw err;
      }
      return fs.renameSync(src, dst);
    }
  };
  const rbRes = await ensureNativeIslandBinary({
    currentVersion: "1.21.2",
    source: "official",
    lang: "en",
    platform: "win32",
    arch: "x64",
    binDir,
    fsMod: rollbackFs,
    pathMod: path,
    fetchImpl: async (url) =>
      url.endsWith("/latest.json") ? makeJsonResponse(200, manifestV3, url) : makeBytesResponse(200, exeBufV3, url),
    publicKeyPem: kp.publicKeyPem
  });
  assert.equal(rbRes.ok, false);
  assert.equal(rbRes.reason, "EPERM");
  assert.deepEqual(fs.readFileSync(exePath), exeBufV2, "rollback must restore previous .exe intact");
  const restoredMeta = JSON.parse(fs.readFileSync(path.join(binDir, ISLAND_BINARY_META_NAME), "utf8"));
  assert.equal(restoredMeta.version, "1.21.1", "previous .meta.json must remain intact on rollback");
  assert.ok(assetUrlV1.endsWith(ISLAND_WIN_X64_ASSET_NAME));
});

test("6. popout-window.mjs: native WinExe launch spec, Tier-1 async/sync fallback preserving all 6 island params, and Tier-2 browser fallback", async (t) => {
  resetNativeIslandCircuit();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1210-popout-"));
  t.after(() => {
    resetNativeIslandCircuit();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const kp = makeKeypair();
  const fakeHome = path.join(tmpDir, "home");
  const binDir = path.join(fakeHome, ".agy-dart", "bin");
  const { exePath, metaPath } = writeVerifiedManagedBinary(binDir, {
    version: "1.21.0",
    exeBuf: makeFakePe("1.21.0"),
    privateKey: kp.privateKey
  });
  const psExe = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const edgePath = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  const baseEnv = {
    SystemRoot: "C:\\Windows",
    "ProgramFiles(x86)": "C:\\Program Files (x86)",
    USERPROFILE: fakeHome
  };
  const allowAllExists = (p) =>
    p === exePath || p === metaPath || p === POPOUT_ISLAND_WIN_SCRIPT || p === psExe || p === edgePath;

  // 6a. Verified WinExe wins over PS1
  const nativeSpec = buildPopoutLaunchSpec("http://127.0.0.1:52345/?popout=1", {
    platform: "win32",
    arch: "x64",
    expectedVersion: "1.21.0",
    env: baseEnv,
    pathMod: path,
    publicKeyPem: kp.publicKeyPem,
    existsSync: allowAllExists
  });
  assert.equal(nativeSpec.mode, "island");
  assert.equal(nativeSpec.browser, "native-island-win");
  assert.equal(nativeSpec.cmd, exePath);
  assert.deepEqual(nativeSpec.args, []);
  assert.equal(nativeSpec.binaryPath, exePath);
  assert.equal(nativeSpec.binarySource, "managed");

  // 6b. AGY_DART_ISLAND_ENGINE=ps1 or non-x64 falls through to wpf-island
  const ps1Forced = buildNativeIslandLaunchSpec("http://127.0.0.1:52345/?popout=1", {
    platform: "win32",
    arch: "x64",
    expectedVersion: "1.21.0",
    env: { ...baseEnv, AGY_DART_ISLAND_ENGINE: "ps1" },
    pathMod: path,
    publicKeyPem: kp.publicKeyPem,
    existsSync: allowAllExists
  });
  assert.equal(ps1Forced.browser, "wpf-island");

  const arm64Spec = buildNativeIslandLaunchSpec("http://127.0.0.1:52345/?popout=1", {
    platform: "win32",
    arch: "arm64",
    expectedVersion: "1.21.0",
    env: baseEnv,
    pathMod: path,
    publicKeyPem: kp.publicKeyPem,
    existsSync: allowAllExists
  });
  assert.equal(arm64Spec.browser, "wpf-island");

  // 6c. Tier-1 async spawn error on native-island-win -> trips circuit & falls back to PS1
  // EVEN with preferredBrowser="island" AND preserves all 6 island params!
  const asyncSpawns = [];
  const asyncSpawnedHooks = [];
  const asyncRes = await openPopoutCompanionWindow("http://127.0.0.1:52345/?popout=1", {
    platform: "win32",
    arch: "x64",
    preferredBrowser: "island",
    expectedVersion: "1.21.0",
    apiToken: "tok-tier1-async",
    showQuota: false,
    hostOnly: false,
    autoLaunch: true,
    parentPid: 54321,
    crashLogPath: "C:\\Temp\\tier1-async.log",
    onIslandSpawned: (child, spec) => asyncSpawnedHooks.push({ child, spec }),
    env: baseEnv,
    pathMod: path,
    publicKeyPem: kp.publicKeyPem,
    existsSync: allowAllExists,
    spawnFn: (cmd, args, opts) => {
      asyncSpawns.push({ cmd, args, opts });
      const child = makeFakeChild();
      if (cmd === exePath) {
        queueMicrotask(() => child.emit("error", new Error("EACCES blocked by AV")));
      } else {
        queueMicrotask(() => child.emit("spawn"));
      }
      return child;
    }
  });
  assert.equal(asyncRes.ok, true);
  assert.equal(asyncRes.browser, "wpf-island");
  assert.equal(isNativeIslandCircuitOpen(), true, "spawn failure must trip native island circuit");
  assert.equal(asyncSpawns.length, 2);
  assert.equal(asyncSpawns[0].cmd, exePath);
  assert.equal(asyncSpawns[1].cmd, psExe);
  assert.equal(asyncSpawns[1].opts.env.AGY_DART_ISLAND_SHOW_QUOTA, "0");
  assert.equal(asyncSpawns[1].opts.env.AGY_DART_ISLAND_HOST_ONLY, "0");
  assert.equal(asyncSpawns[1].opts.env.AGY_DART_ISLAND_AUTO_LAUNCH, "1");
  assert.equal(asyncSpawns[1].opts.env.AGY_DART_ISLAND_PARENT_PID, "54321");
  assert.equal(asyncSpawns[1].opts.env.AGY_DART_ISLAND_LOG_PATH, "C:\\Temp\\tier1-async.log");
  assert.equal(asyncSpawnedHooks.length, 1);
  assert.equal(asyncSpawnedHooks[0].spec.browser, "wpf-island");

  // 6d. Tier-1 sync throw on native-island-win -> trips circuit & falls back to PS1 preserving all 6 island params
  resetNativeIslandCircuit();
  const syncSpawns = [];
  const syncSpawnedHooks = [];
  const syncRes = await openPopoutCompanionWindow("http://127.0.0.1:52345/?popout=1", {
    platform: "win32",
    arch: "x64",
    preferredBrowser: "island",
    expectedVersion: "1.21.0",
    showQuota: false,
    hostOnly: false,
    autoLaunch: true,
    parentPid: 65432,
    crashLogPath: "C:\\Temp\\tier1-sync.log",
    onIslandSpawned: (child, spec) => syncSpawnedHooks.push({ child, spec }),
    env: baseEnv,
    pathMod: path,
    publicKeyPem: kp.publicKeyPem,
    existsSync: allowAllExists,
    spawnFn: (cmd, args, opts) => {
      syncSpawns.push({ cmd, args, opts });
      if (cmd === exePath) {
        throw new Error("sync EPERM");
      }
      const child = makeFakeChild();
      queueMicrotask(() => child.emit("spawn"));
      return child;
    }
  });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.browser, "wpf-island");
  assert.equal(isNativeIslandCircuitOpen(), true);
  assert.equal(syncSpawns.length, 2);
  assert.equal(syncSpawns[1].opts.env.AGY_DART_ISLAND_SHOW_QUOTA, "0");
  assert.equal(syncSpawns[1].opts.env.AGY_DART_ISLAND_HOST_ONLY, "0");
  assert.equal(syncSpawns[1].opts.env.AGY_DART_ISLAND_AUTO_LAUNCH, "1");
  assert.equal(syncSpawns[1].opts.env.AGY_DART_ISLAND_PARENT_PID, "65432");
  assert.equal(syncSpawns[1].opts.env.AGY_DART_ISLAND_LOG_PATH, "C:\\Temp\\tier1-sync.log");
  assert.equal(syncSpawnedHooks.length, 1);

  // 6e. Tier-2 fallback: native WinExe fails -> PS1 fails -> Chromium Edge --app= succeeds (preferredBrowser=auto)
  resetNativeIslandCircuit();
  const tier2Spawns = [];
  const tier2Res = await openPopoutCompanionWindow("http://127.0.0.1:52345/?popout=1", {
    platform: "win32",
    arch: "x64",
    preferredBrowser: "auto",
    focusExisting: false,
    closeExistingBeforeLaunch: false,
    configureAfterLaunch: false,
    prepareProfileFn: () => ({ ok: true }),
    expectedVersion: "1.21.0",
    env: baseEnv,
    pathMod: path,
    publicKeyPem: kp.publicKeyPem,
    existsSync: allowAllExists,
    spawnFn: (cmd, args, opts) => {
      tier2Spawns.push(cmd);
      const child = makeFakeChild();
      if (cmd === exePath || cmd === psExe) {
        queueMicrotask(() => child.emit("error", new Error("spawn failed")));
      } else {
        queueMicrotask(() => child.emit("spawn"));
      }
      return child;
    }
  });
  assert.equal(tier2Res.ok, true);
  assert.equal(tier2Res.mode, "app");
  assert.equal(tier2Res.browser, "edge");
  assert.deepEqual(tier2Spawns, [exePath, psExe, edgePath]);
});

test("7. server.mjs: exit code 10, <5s early-crash circuit + PS1 fallback, shuttingDown guard, warmup guards, and watchedBackendFiles", async (t) => {
  resetNativeIslandCircuit();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1210-server-"));
  const dbPath = path.join(tmpDir, "context.db");
  const prevDb = process.env.AGY_DART_DB_PATH;
  const origConsoleError = console.error;
  const errLogs = [];
  console.error = (...args) => errLogs.push(args.join(" "));

  t.after(() => {
    console.error = origConsoleError;
    resetNativeIslandCircuit();
    closePopoutCompanionServer();
    closeRuntimeStore();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  closeRuntimeStore();
  process.env.AGY_DART_DB_PATH = dbPath;

  const hostTs = 1_750_400_000_000;
  // 7a. Exit code 10 (parent_gone) preserves restore state and logs no error
  saveIslandRestoreState(
    { theme: "mocha", palette: "candy", lang: "zh", alwaysOnTop: true },
    { hostStartTs: hostTs, hostSessionId: "h-10", nowMs: hostTs + 100 }
  );
  const child10 = makeFakeChild();
  attachIslandChild(child10, { mode: "island", browser: "native-island-win" });
  child10.exitCode = 10;
  child10.emit("exit", 10, null);
  assert.equal(errLogs.length, 0, "exit code 10 must not log an error");
  assert.ok(readIslandRestoreState({ hostStartTs: hostTs, hostSessionId: "h-10", nowMs: hostTs + 200 }));
  assert.equal(isNativeIslandCircuitOpen(), false);

  // 7b. Early crash (<5000ms) in handlePopoutMutation trips circuit and auto-launches PS1 fallback
  const kp = makeKeypair();
  const fakeHome = path.join(tmpDir, "home");
  const binDir = path.join(fakeHome, ".agy-dart", "bin");
  const { exePath, metaPath } = writeVerifiedManagedBinary(binDir, {
    version: "1.21.0",
    exeBuf: makeFakePe("1.21.0"),
    privateKey: kp.privateKey
  });
  const psExe = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const allowExists = (p) => p === exePath || p === metaPath || p === POPOUT_ISLAND_WIN_SCRIPT || p === psExe;

  let fakeNow = 10_000;
  const spawnedChildren = [];
  let resolveFallbackSpawned;
  const fallbackSpawnedPromise = new Promise((resolve) => {
    resolveFallbackSpawned = resolve;
  });

  const openRes = await handlePopoutMutation(
    { action: "open", theme: "mocha", palette: "kairos", lang: "zh", alwaysOnTop: true },
    {
      resolveUrl: async () => ({ ok: true, url: "http://127.0.0.1:54321/?popout=1", token: "tok-early", reused: false }),
      platform: "win32",
      arch: "x64",
      now: () => fakeNow,
      env: { SystemRoot: "C:\\Windows", USERPROFILE: fakeHome },
      windowOptions: {
        expectedVersion: "1.21.0",
        pathMod: path,
        publicKeyPem: kp.publicKeyPem,
        existsSync: allowExists,
        spawnFn: (cmd, args, opts) => {
          const c = makeFakeChild();
          spawnedChildren.push({ cmd, args, opts, child: c });
          queueMicrotask(() => {
            c.emit("spawn");
            if (cmd === psExe) resolveFallbackSpawned();
          });
          return c;
        }
      }
    }
  );
  assert.equal(openRes.ok, true);
  assert.equal(openRes.browser, "native-island-win");
  assert.equal(spawnedChildren.length, 1);
  assert.equal(spawnedChildren[0].cmd, exePath);

  // Crash native-island-win after 1200ms with exit code 2 -> triggers PS1 fallback
  fakeNow += 1200;
  spawnedChildren[0].child.exitCode = 2;
  spawnedChildren[0].child.emit("exit", 2, null);
  await fallbackSpawnedPromise;
  // Wait microtasks for fallback completion
  await new Promise((r) => setImmediate(r));

  assert.equal(isNativeIslandCircuitOpen(), true, "early crash must trip circuit breaker");
  assert.equal(spawnedChildren.length, 2, "must spawn PS1 fallback after <5s native crash");
  assert.equal(spawnedChildren[1].cmd, psExe);
  assert.equal(isIslandSessionDismissed(), false, "successful PS1 fallback must NOT mark session dismissed");
  assert.ok(readIslandRestoreState({ nowMs: Date.now() }), "successful PS1 fallback must preserve restore state");

  // Re-opening with focusExisting=true focuses the live PS1 fallback child and reports browser="wpf-island"
  const focusFallbackRes = await handlePopoutMutation(
    { action: "open", focusExisting: true },
    {
      resolveUrl: async () => ({ ok: true, url: "http://127.0.0.1:54321/?popout=1", token: "tok-early", reused: true }),
      platform: "win32",
      arch: "x64"
    }
  );
  assert.equal(focusFallbackRes.ok, true);
  assert.equal(focusFallbackRes.focusedExisting, true);
  assert.equal(focusFallbackRes.browser, "wpf-island");

  // 7b2. Early crash where PS1 fallback itself fails MUST clear restore state and mark dismissed
  resetNativeIslandCircuit();
  clearIslandSessionDismissed();
  let failFbNow = 25_000;
  let failFbNativeChild = null;
  await handlePopoutMutation(
    { action: "open", focusExisting: false, theme: "mocha", palette: "sakura", lang: "zh", alwaysOnTop: true },
    {
      resolveUrl: async () => ({ ok: true, url: "http://127.0.0.1:54323/?popout=1", token: "tok-fb-fail", reused: false }),
      platform: "win32",
      arch: "x64",
      preferredBrowser: "island",
      now: () => failFbNow,
      env: { SystemRoot: "C:\\Windows", USERPROFILE: fakeHome },
      windowOptions: {
        expectedVersion: "1.21.0",
        pathMod: path,
        publicKeyPem: kp.publicKeyPem,
        existsSync: allowExists,
        spawnFn: (cmd) => {
          const c = makeFakeChild();
          if (cmd === exePath) {
            failFbNativeChild = c;
            queueMicrotask(() => c.emit("spawn"));
          } else {
            queueMicrotask(() => c.emit("error", new Error("PS1 spawn ENOENT")));
          }
          return c;
        }
      }
    }
  );
  failFbNow += 400;
  failFbNativeChild.exitCode = 1;
  failFbNativeChild.emit("exit", 1, null);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(isIslandSessionDismissed(), true, "failed PS1 fallback must mark session dismissed");
  assert.equal(readIslandRestoreState({ nowMs: Date.now() }), null, "failed PS1 fallback must clear restore state");

  // 7c. Crash after >= 5000ms does NOT trigger onEarlyCrashFallback
  resetNativeIslandCircuit();
  clearIslandSessionDismissed();
  let lateFallbackCalled = 0;
  let clockLate = 50_000;
  const lateChild = makeFakeChild();
  attachIslandChild(
    lateChild,
    { mode: "island", browser: "native-island-win" },
    {
      now: () => clockLate,
      onEarlyCrashFallback: () => {
        lateFallbackCalled += 1;
      }
    }
  );
  clockLate += 6000;
  lateChild.exitCode = 1;
  lateChild.emit("exit", 1, null);
  await new Promise((r) => setImmediate(r));
  assert.equal(lateFallbackCalled, 0, ">=5s crash must not invoke early crash fallback");
  assert.equal(isIslandSessionDismissed(), true);

  // 7d. Early crash while shuttingDown=true skips PS1 spawn and clears restore state
  resetNativeIslandCircuit();
  clearIslandSessionDismissed();
  let shutSpawnCount = 0;
  let shutNow = 100_000;
  let shutChild = null;
  await handlePopoutMutation(
    { action: "open", theme: "light", palette: "macaron", lang: "en", alwaysOnTop: true },
    {
      resolveUrl: async () => ({ ok: true, url: "http://127.0.0.1:54322/?popout=1", token: "tok-shut", reused: false }),
      platform: "win32",
      arch: "x64",
      isShuttingDown: () => true,
      now: () => shutNow,
      env: { SystemRoot: "C:\\Windows", USERPROFILE: fakeHome },
      windowOptions: {
        expectedVersion: "1.21.0",
        pathMod: path,
        publicKeyPem: kp.publicKeyPem,
        existsSync: allowExists,
        spawnFn: (cmd) => {
          shutSpawnCount += 1;
          const c = makeFakeChild();
          if (cmd === exePath) shutChild = c;
          queueMicrotask(() => c.emit("spawn"));
          return c;
        }
      }
    }
  );
  shutNow += 500;
  shutChild.exitCode = 3;
  shutChild.emit("exit", 3, null);
  await new Promise((r) => setImmediate(r));
  assert.equal(shutSpawnCount, 1, "shuttingDown=true must NOT spawn PS1 fallback");
  assert.equal(isIslandSessionDismissed(), true);

  // 7e. scheduleNativeIslandBinaryWarmup respects platform, arch, engine, autoUpdateCheck, test suppression, and shuttingDown
  let ensureCalls = 0;
  const fakeEnsure = async () => {
    ensureCalls += 1;
    return { ok: true, status: "cached" };
  };
  assert.equal(
    scheduleNativeIslandBinaryWarmup({ platform: "darwin", arch: "x64", fetchImpl: async () => {}, ensureFn: fakeEnsure, autoUpdateEnabledFn: () => true }),
    false
  );
  assert.equal(
    scheduleNativeIslandBinaryWarmup({ platform: "win32", arch: "arm64", fetchImpl: async () => {}, ensureFn: fakeEnsure, autoUpdateEnabledFn: () => true }),
    false
  );
  assert.equal(
    scheduleNativeIslandBinaryWarmup({ platform: "win32", arch: "x64", env: { AGY_DART_ISLAND_ENGINE: "ps1" }, fetchImpl: async () => {}, ensureFn: fakeEnsure, autoUpdateEnabledFn: () => true }),
    false
  );
  assert.equal(
    scheduleNativeIslandBinaryWarmup({ platform: "win32", arch: "x64", env: { NODE_TEST_CONTEXT: "1" }, ensureFn: fakeEnsure, autoUpdateEnabledFn: () => true }),
    false
  );
  assert.equal(
    scheduleNativeIslandBinaryWarmup({ platform: "win32", arch: "x64", fetchImpl: async () => {}, ensureFn: fakeEnsure, autoUpdateEnabledFn: () => false }),
    false
  );
  assert.equal(
    scheduleNativeIslandBinaryWarmup({ platform: "win32", arch: "x64", isShuttingDown: () => true, fetchImpl: async () => {}, ensureFn: fakeEnsure, autoUpdateEnabledFn: () => true }),
    false
  );
  assert.equal(ensureCalls, 0);
  assert.equal(
    scheduleNativeIslandBinaryWarmup({ platform: "win32", arch: "x64", env: {}, fetchImpl: async () => {}, ensureFn: fakeEnsure, autoUpdateEnabledFn: () => true }),
    true
  );
  await new Promise((r) => setImmediate(r));
  assert.equal(ensureCalls, 1);

  // 7f. Static checks on server.mjs watchedBackendFiles and standalone CLI --popout fallback wiring
  const serverSrc = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "dashboard", "server.mjs"), "utf8");
  assert.ok(serverSrc.includes('path.resolve(__dirname, "island-binary.mjs")'), "watchedBackendFiles must include island-binary.mjs");
  assert.ok(serverSrc.includes("onCliEarlyCrashFallback"), "standalone CLI --popout must wire early-crash PS1 fallback");
});

test("8. install.mjs & targets/index.mjs: doctor islandBinary status, --install-island flag, and uninstall --purge targeted 3-file cleanup", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1210-install-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // 8a. targets/index.mjs accepts --install-island for agy
  const parsedArgs = parseTargetsArgs(["install", "--target", "agy", "--install-island"]);
  assert.equal(parsedArgs.action, "install");
  assert.ok(parsedArgs.agyArgs.includes("--install-island"));
  assert.ok(parsedArgs.agyOnlyFlags.includes("--install-island"));
  assert.deepEqual(parsedArgs.unknownFlags, []);

  // 8b. inspectManagedIslandBinary status matrix
  const kp = makeKeypair();
  const fakeHome = path.join(tmpDir, "home");
  const binDir = path.join(fakeHome, ".agy-dart", "bin");
  assert.equal(
    inspectManagedIslandBinary({ expectedVersion: "1.21.0", platform: "linux", arch: "x64" }).status,
    "unsupported"
  );
  assert.equal(
    inspectManagedIslandBinary({
      expectedVersion: "1.21.0",
      platform: "win32",
      arch: "x64",
      env: { USERPROFILE: fakeHome },
      pathMod: path,
      publicKeyPem: kp.publicKeyPem
    }).status,
    "ps1-fallback"
  );

  writeVerifiedManagedBinary(binDir, { version: "1.21.0", exeBuf: makeFakePe("1.21.0"), privateKey: kp.privateKey });
  const verifiedStatus = inspectManagedIslandBinary({
    expectedVersion: "1.21.0",
    platform: "win32",
    arch: "x64",
    env: { USERPROFILE: fakeHome },
    pathMod: path,
    publicKeyPem: kp.publicKeyPem
  });
  assert.equal(verifiedStatus.status, "verified");
  assert.equal(verifiedStatus.version, "1.21.0");

  const mismatchStatus = inspectManagedIslandBinary({
    expectedVersion: "1.21.9",
    platform: "win32",
    arch: "x64",
    env: { USERPROFILE: fakeHome },
    pathMod: path,
    publicKeyPem: kp.publicKeyPem
  });
  assert.equal(mismatchStatus.status, "mismatch");
  assert.equal(mismatchStatus.reason, "version_mismatch");

  // 8c. installIslandBinaryWindows on non-win32 returns unsupported gracefully
  const nonWinRes = await installIslandBinaryWindows({ platform: "linux", arch: "x64" });
  assert.equal(nonWinRes.status, "unsupported");

  // 8d. purgeManagedIslandBinaries removes ONLY the 3 named files, preserves unrelated user files,
  // refuses symlinks, and fails open on EBUSY/EPERM
  const oldPath = path.join(binDir, ISLAND_BINARY_OLD_NAME);
  const unrelatedTool = path.join(binDir, "my-custom-tool.exe");
  fs.writeFileSync(oldPath, makeFakePe("old"));
  fs.writeFileSync(unrelatedTool, Buffer.from("user-owned-binary"));

  const purgeRes = purgeManagedIslandBinaries({ homeDir: fakeHome });
  assert.deepEqual([...purgeRes.removed].sort(), [
    ISLAND_BINARY_ASSET_NAME,
    ISLAND_BINARY_OLD_NAME,
    ISLAND_BINARY_META_NAME
  ].sort());
  assert.deepEqual(purgeRes.skipped, []);
  assert.equal(purgeRes.removedDir, false, "non-empty bin/ containing user files must NOT be removed");
  assert.equal(fs.existsSync(unrelatedTool), true, "unrelated user files in ~/.agy-dart/bin MUST be preserved");

  // Remove unrelated file and verify empty bin/ is cleaned up on purge
  fs.unlinkSync(unrelatedTool);
  writeVerifiedManagedBinary(binDir, { version: "1.21.0", exeBuf: makeFakePe("1.21.0"), privateKey: kp.privateKey });
  const emptyPurgeRes = purgeManagedIslandBinaries({ homeDir: fakeHome });
  assert.equal(emptyPurgeRes.removed.length, 2);
  assert.equal(emptyPurgeRes.removedDir, true);
  assert.equal(fs.existsSync(binDir), false);

  // Fail-open on EBUSY (running island .exe) + symlink refusal
  writeVerifiedManagedBinary(binDir, { version: "1.21.0", exeBuf: makeFakePe("busy"), privateKey: kp.privateKey });
  const ebusyFs = {
    ...fs,
    unlinkSync(p) {
      if (path.basename(p) === ISLAND_BINARY_ASSET_NAME) {
        const err = new Error("EBUSY");
        err.code = "EBUSY";
        throw err;
      }
      return fs.unlinkSync(p);
    }
  };
  const busyRes = purgeManagedIslandBinaries({ homeDir: fakeHome, fsMod: ebusyFs });
  assert.deepEqual(busyRes.removed, [ISLAND_BINARY_META_NAME]);
  assert.deepEqual(busyRes.skipped, [`${ISLAND_BINARY_ASSET_NAME} (EBUSY)`]);
  assert.equal(busyRes.removedDir, false);

  const symlinkBinFs = {
    ...fs,
    lstatSync(p) {
      if (path.resolve(p) === path.resolve(binDir)) {
        return { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false };
      }
      return fs.lstatSync(p);
    }
  };
  const symRes = purgeManagedIslandBinaries({ homeDir: fakeHome, fsMod: symlinkBinFs });
  assert.deepEqual(symRes.removed, []);
  assert.deepEqual(symRes.skipped, ["bin (symlink)"]);

  // 8e. End-to-end CLI install -> doctor --json succeeds with informational islandBinary (never fails when .exe absent)
  const cliHome = path.join(tmpDir, "cli-home");
  const targetDir = path.join(tmpDir, "cli-target");
  const cliEnv = {
    ...process.env,
    HOME: cliHome,
    USERPROFILE: cliHome,
    AGY_DART_DB_PATH: path.join(cliHome, ".agy-dart", "context.db"),
    AGY_DART_CONFIG_PATH: path.join(cliHome, ".agy-dart", "config.json"),
    AGY_DART_DISABLE_COMPILE_CACHE: "1"
  };
  const inst = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, "scripts", "install.mjs"), "install", "--target", targetDir, "--no-sync-hosts"],
    { encoding: "utf8", windowsHide: true, timeout: 25_000, env: cliEnv }
  );
  assert.equal(inst.status, 0, `${inst.stdout}\n${inst.stderr}`);

  const doc = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, "scripts", "install.mjs"), "doctor", "--target", targetDir, "--json"],
    { encoding: "utf8", windowsHide: true, timeout: 20_000, env: cliEnv }
  );
  assert.equal(doc.status, 0, `${doc.stdout}\n${doc.stderr}`);
  const docJson = JSON.parse(doc.stdout);
  assert.equal(docJson.ok, true, "doctor MUST pass even when native island .exe is not cached");
  assert.ok(docJson.islandBinary && typeof docJson.islandBinary.status === "string");
  if (process.platform === "win32" && process.arch === "x64") {
    assert.equal(docJson.islandBinary.supported, true);
    assert.equal(docJson.islandBinary.status, "ps1-fallback");
  } else {
    assert.equal(docJson.islandBinary.supported, false);
    assert.equal(docJson.islandBinary.status, "unsupported");
  }
});

test("9. native WinExe live WM_LBUTTONDOWN + WM_LBUTTONUP single-click expand & CopyPrompt/CopyBrief handoff dispatch", async (t) => {
  const distExe = path.join(REPO_ROOT, "native", "island-win", "dist", ISLAND_WIN_X64_ASSET_NAME);
  if (process.platform !== "win32" || process.arch !== "x64" || !fs.existsSync(distExe)) {
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1210-click-"));
  const handoffRequests = [];
  const sseClients = new Set();
  const token = "test_click_token_9876543210abcdef";
  const convId = "7ef0b151-ed95-4d1f-b14d-f3c271d2db42";

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      if (req.url?.startsWith("/api/island-stream")) {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store"
        });
        sseClients.add(res);
        res.on("close", () => sseClients.delete(res));
        const snap = {
          ok: true,
          status: {
            ok: true,
            alwaysOnTop: true,
            theme: "light",
            palette: "macaron",
            lang: "zh",
            showQuota: false,
            hostOnly: false,
            autoLaunch: false,
            prefsSeq: 1,
            focusSeq: 0
          },
          autoFollow: true,
          activeConversationId: convId,
          activeConversationTitle: "Click Capture Regression Test",
          activePhase: "IDLE",
          isBusy: false,
          hasUsage: true,
          contextTokens: 27000,
          windowTokens: 512000,
          contextPct: 5,
          watermark: "ok",
          ttlRemainingSec: 240,
          ttlMaxSec: 300,
          keepalive: { enabled: false, usedCount: 0, maxCount: 1 },
          quota: { available: false }
        };
        res.write(`data: ${JSON.stringify(snap)}\n\n`);
        return;
      }
      if (req.url === "/api/handoff" && req.method === "POST") {
        let parsed = {};
        try {
          parsed = JSON.parse(body);
        } catch {}
        handoffRequests.push({
          token: req.headers["x-agy-dart-token"] || "",
          body: parsed
        });
        // Return ok:false so CopyPrompt/CopyBrief never touch the developer's live Windows clipboard
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "probe_only" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const suffix = `click${process.pid}${Date.now() % 100000}`;
  const child = spawn(distExe, [], {
    env: {
      ...process.env,
      AGY_DART_ISLAND_API_BASE: `http://127.0.0.1:${port}`,
      AGY_DART_ISLAND_TOKEN: token,
      AGY_DART_ISLAND_DEMO: "0",
      AGY_DART_ISLAND_PARENT_PID: "",
      AGY_DART_ISLAND_THEME: "light",
      AGY_DART_ISLAND_PALETTE: "macaron",
      AGY_DART_ISLAND_LANG: "zh",
      AGY_DART_ISLAND_HOST_ONLY: "0",
      AGY_DART_ISLAND_SHOW_QUOTA: "0",
      AGY_DART_ISLAND_PIN: "0",
      AGY_DART_ISLAND_LOG_PATH: path.join(tmpDir, "island.log"),
      AGY_DART_ISLAND_MUTEX_SUFFIX: suffix
    },
    windowsHide: true
  });

  t.after(async () => {
    try {
      child.kill();
    } catch {}
    for (const c of sseClients) {
      try {
        c.end();
      } catch {}
    }
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Wait for SSE stream connection & initial window render
  const deadline = Date.now() + 5000;
  while (sseClients.size === 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.ok(sseClients.size >= 1, "native WinExe must connect to /api/island-stream");
  await new Promise((r) => setTimeout(r, 250));

  const psDrive = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class IslandClickDrv {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int m);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public struct RECT { public int L, T, R, B; }
  public static IntPtr FindHost(uint target) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p = 0; GetWindowThreadProcessId(h, out p);
      if (p == target) {
        var sb = new StringBuilder(128); GetClassName(h, sb, 128);
        if (sb.ToString() == "AgyDartDynamicIslandHostWnd") { found = h; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static void Click(IntPtr h, int x, int y) {
    IntPtr lp = (IntPtr)(((y & 0xFFFF) << 16) | (x & 0xFFFF));
    SendMessage(h, 0x0201, (IntPtr)1, lp); // WM_LBUTTONDOWN (sets capture)
    SendMessage(h, 0x0202, IntPtr.Zero, lp); // WM_LBUTTONUP (ReleaseCapture -> WM_CAPTURECHANGED)
  }
}
"@
[void][IslandClickDrv]::SetProcessDPIAware()
$h = [IslandClickDrv]::FindHost(${child.pid})
if ($h -eq [IntPtr]::Zero) { Write-Error "HWND not found"; exit 2 }
$r = New-Object IslandClickDrv+RECT
[void][IslandClickDrv]::GetWindowRect($h, [ref]$r)
$w = [Math]::Max(410, $r.R - $r.L)
$hInitial = $r.B - $r.T
$scale = [double]$w / 410.0

# 1. Single-click compact pill center (205, 28 DIP) -> synchronously expands surface height in WM_LBUTTONUP
$pillX = [int][Math]::Round(205 * $scale)
$pillY = [int][Math]::Round(28 * $scale)
[IslandClickDrv]::Click($h, $pillX, $pillY)
$rAfterClick = New-Object IslandClickDrv+RECT
[void][IslandClickDrv]::GetWindowRect($h, [ref]$rAfterClick)
$hExpanded = $rAfterClick.B - $rAfterClick.T
if ($hExpanded -le $hInitial) {
  Write-Error "Single-click failed to expand surface ($hInitial -> $hExpanded)"
  exit 3
}

# 2. Pin open via WM_LBUTTONDBLCLK on top shell margin band (205, 18 DIP -> y in [12..22), always HitId::Shell across compact/morph/expanded)
$pinShellY = [int][Math]::Round(18 * $scale)
$lpPinShell = [IntPtr]((($pinShellY -band 0xFFFF) -shl 16) -bor ($pillX -band 0xFFFF))
[void][IslandClickDrv]::SendMessage($h, 0x0203, [IntPtr]1, $lpPinShell)
Start-Sleep -Milliseconds 500

# 3. Single-click CopyPromptBtn (x=92 DIP) and CopyBriefBtn (x=205 DIP) across cross-font safe Y band [174.5..197.7] DIP
foreach ($yDip in @(176, 188)) {
  [IslandClickDrv]::Click($h, [int][Math]::Round(92 * $scale), [int][Math]::Round($yDip * $scale))
}
Start-Sleep -Milliseconds 120
foreach ($yDip in @(176, 188)) {
  [IslandClickDrv]::Click($h, [int][Math]::Round(205 * $scale), [int][Math]::Round($yDip * $scale))
}
Start-Sleep -Milliseconds 180
`;

  const drv = await new Promise((resolve, reject) => {
    const ps = spawn("powershell.exe", ["-NoProfile", "-Command", psDrive], {
      windowsHide: true
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        ps.kill();
      } catch {}
      reject(new Error("PowerShell click driver timed out after 15000ms"));
    }, 15_000);
    ps.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    ps.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    ps.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    ps.on("close", (code) => {
      clearTimeout(timer);
      resolve({ status: code, stdout, stderr });
    });
  });
  assert.equal(drv.status, 0, `${drv.stdout}\n${drv.stderr}`);

  const handoffDeadline = Date.now() + 1500;
  while (
    Date.now() < handoffDeadline &&
    (!handoffRequests.some((r) => r.body?.mode === "agent") ||
      !handoffRequests.some((r) => r.body?.mode === "full"))
  ) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(
    handoffRequests.some((r) => r.token === token && r.body?.mode === "agent" && r.body?.conversationId === convId),
    `CopyPromptBtn click must POST /api/handoff mode=agent, got ${JSON.stringify(handoffRequests)}`
  );
  assert.ok(
    handoffRequests.some((r) => r.token === token && r.body?.mode === "full" && r.body?.conversationId === convId),
    `CopyBriefBtn click must POST /api/handoff mode=full, got ${JSON.stringify(handoffRequests)}`
  );
});
