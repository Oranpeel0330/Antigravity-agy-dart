import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign as signBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { resetConfigCache } from "../context/lib/config.js";
import {
  closePopoutCompanionServer,
  closeRuntimeStore,
  createStandaloneServer,
  createUpdatedRestartScheduler,
  ensurePopoutCompanionServer,
  isPluginUpdateBusy,
  shouldAutoExitStandaloneOnUpdate
} from "../sidecars/dashboard/server.mjs";
import {
  ISLAND_WIN_X64_ASSET_NAME,
  LATEST_MANIFEST_JSDELIVR_URL,
  LATEST_MANIFEST_RAW_URL,
  LATEST_RELEASE_API,
  RELEASE_MANIFEST_KEY_ID,
  RELEASE_MANIFEST_SIGNATURE_ALG,
  REPO,
  buildIslandBinarySigningPayload,
  buildReleaseManifestSigningPayload,
  createVersionChecker,
  fetchSignedIslandManifest,
  parseStaticReleaseManifest
} from "../sidecars/dashboard/version-check.mjs";
import { UPDATE_ROUTE } from "../sidecars/dashboard/version-update.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function makeKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }),
    privateKey
  };
}

function signRootManifest(manifest, privateKey) {
  const payload = buildReleaseManifestSigningPayload(manifest);
  assert.ok(payload, "Test manifest must produce canonical payload");
  return {
    ...manifest,
    signatureAlg: RELEASE_MANIFEST_SIGNATURE_ALG,
    signatureKeyId: RELEASE_MANIFEST_KEY_ID,
    signature: signBytes(null, Buffer.from(payload, "utf8"), privateKey).toString("base64")
  };
}

function makeSignedIslandEntry({ version, exeSha, privateKey }) {
  const tag = `v${version}`;
  const fields = {
    version,
    tag,
    platform: "win32-x64",
    assetName: ISLAND_WIN_X64_ASSET_NAME,
    assetUrl: `https://github.com/${REPO}/releases/download/${tag}/${ISLAND_WIN_X64_ASSET_NAME}`,
    assetSha256: exeSha
  };
  const payload = buildIslandBinarySigningPayload(fields);
  assert.ok(payload);
  return {
    ...fields,
    signatureAlg: RELEASE_MANIFEST_SIGNATURE_ALG,
    signatureKeyId: RELEASE_MANIFEST_KEY_ID,
    signature: signBytes(null, Buffer.from(payload, "utf8"), privateKey).toString("base64")
  };
}

function makeJsonRes(status, obj, url = "") {
  const buf = Buffer.from(JSON.stringify(obj), "utf8");
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: new Map([["content-length", String(buf.byteLength)]]),
    arrayBuffer: async () => buf,
    json: async () => obj
  };
}

function httpPostJson(port, route, { token, body }) {
  return new Promise((resolve, reject) => {
    const raw = JSON.stringify(body);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: route,
        method: "POST",
        headers: {
          Host: `127.0.0.1:${port}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(raw),
          "X-Agy-Dart-Token": token
        }
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, json, text });
        });
      }
    );
    req.on("error", reject);
    req.end(raw);
  });
}

// ============================================================================
// 1. Unconditional Ed25519 signature enforcement on ALL static latest.json
//    candidates (including raw.githubusercontent.com)
// ============================================================================

test("v1.21.14-w2-1: createVersionChecker and fetchSignedIslandManifest unconditionally require Ed25519 signatures even on raw.githubusercontent.com while preserving parseStaticReleaseManifest requireSignature:false", async () => {
  const legitKp = makeKeypair();
  const attackerKp = makeKeypair();
  const tgzSha = sha256Hex(Buffer.from("valid-tgz-v1.21.15"));
  const exeSha = sha256Hex(Buffer.from("MZ-valid-island-v1.21.15"));

  const unsignedBase = {
    version: "1.21.15",
    tag: "v1.21.15",
    assetName: "agy-dart-1.21.15.tgz",
    assetUrl: `https://github.com/${REPO}/releases/download/v1.21.15/agy-dart-1.21.15.tgz`,
    assetSha256: tgzSha,
    assetFormat: "tgz"
  };
  const signedLegit = signRootManifest(unsignedBase, legitKp.privateKey);
  const signedByAttacker = signRootManifest(unsignedBase, attackerKp.privateKey);
  const signedIsland = makeSignedIslandEntry({
    version: "1.21.15",
    exeSha,
    privateKey: legitKp.privateKey
  });

  // 1. Explicit unit-test parameter requireSignature:false on parseStaticReleaseManifest stays functional
  const parsedUnsignedUnit = parseStaticReleaseManifest(unsignedBase, {
    requireSignature: false,
    publicKeyPem: legitKp.publicKeyPem
  });
  assert.ok(parsedUnsignedUnit);
  assert.equal(parsedUnsignedUnit.latestVersion, "1.21.15");
  assert.equal(parsedUnsignedUnit.signatureVerified, undefined);

  // 2. createVersionChecker MUST reject unsigned static latest.json even on direct raw.githubusercontent.com
  const seenUnsigned = [];
  const unsignedRawChecker = createVersionChecker({
    getCurrentVersion: () => "1.21.14",
    useStaticManifest: true,
    manifestPublicKeyPem: legitKp.publicKeyPem,
    fetchImpl: async (url) => {
      const s = String(url);
      seenUnsigned.push(s);
      if (s === LATEST_MANIFEST_RAW_URL || s === LATEST_MANIFEST_JSDELIVR_URL) {
        return makeJsonRes(200, unsignedBase, s);
      }
      if (s === LATEST_RELEASE_API) {
        return makeJsonRes(503, { message: "api unavailable" }, s);
      }
      throw new Error(`Unexpected url: ${s}`);
    }
  });
  const unsignedRes = await unsignedRawChecker("manual", { fresh: true, source: "official", lang: "en" });
  assert.equal(unsignedRes.ok, false, "Unsigned raw.githubusercontent.com manifest MUST NOT be accepted");
  assert.equal(unsignedRes.status, "error");
  assert.deepEqual(seenUnsigned, [LATEST_MANIFEST_RAW_URL, LATEST_MANIFEST_JSDELIVR_URL, LATEST_RELEASE_API]);

  // 3. Attacker-signed manifest on direct raw.githubusercontent.com is also rejected
  const attackerRawChecker = createVersionChecker({
    getCurrentVersion: () => "1.21.14",
    useStaticManifest: true,
    manifestPublicKeyPem: legitKp.publicKeyPem,
    fetchImpl: async (url) => {
      const s = String(url);
      if (s === LATEST_MANIFEST_RAW_URL) return makeJsonRes(200, signedByAttacker, s);
      return makeJsonRes(503, {}, s);
    }
  });
  const attackerRes = await attackerRawChecker("manual", { fresh: true, source: "official", lang: "en" });
  assert.equal(attackerRes.ok, false, "Wrong-key manifest on raw.githubusercontent.com must be rejected");

  // 4. Legitimately Ed25519-signed manifest on raw.githubusercontent.com succeeds with signatureVerified:true
  const validRawChecker = createVersionChecker({
    getCurrentVersion: () => "1.21.14",
    useStaticManifest: true,
    manifestPublicKeyPem: legitKp.publicKeyPem,
    fetchImpl: async (url) => {
      const s = String(url);
      if (s === LATEST_MANIFEST_RAW_URL) return makeJsonRes(200, signedLegit, s);
      throw new Error(`Unexpected fallback fetch: ${s}`);
    }
  });
  const validRes = await validRawChecker("manual", { fresh: true, source: "official", lang: "en" });
  assert.equal(validRes.ok, true);
  assert.equal(validRes.status, "update");
  assert.equal(validRes.latestVersion, "1.21.15");
  assert.equal(validRes.signatureVerified, true);

  // 5. fetchSignedIslandManifest MUST reject unsigned root manifest on raw.githubusercontent.com
  //    even when islandWinX64 itself carries a valid signature
  const unsignedRootWithSignedIsland = {
    ...unsignedBase,
    islandWinX64: signedIsland
  };
  const islandUnsignedRoot = await fetchSignedIslandManifest({
    currentVersion: "1.21.15",
    source: "official",
    lang: "en",
    publicKeyPem: legitKp.publicKeyPem,
    fetchImpl: async (url) => makeJsonRes(200, unsignedRootWithSignedIsland, String(url))
  });
  assert.equal(islandUnsignedRoot.ok, false, "Unsigned root manifest on raw.githubusercontent.com must fail closed");
  assert.equal(islandUnsignedRoot.reason, "invalidRelease");

  // 6. Dual-signed root + island manifest on raw.githubusercontent.com succeeds cleanly
  const dualSigned = {
    ...signedLegit,
    islandWinX64: signedIsland
  };
  const islandSignedOk = await fetchSignedIslandManifest({
    currentVersion: "1.21.15",
    source: "official",
    lang: "en",
    publicKeyPem: legitKp.publicKeyPem,
    fetchImpl: async (url) => makeJsonRes(200, dualSigned, String(url))
  });
  assert.equal(islandSignedOk.ok, true);
  assert.equal(islandSignedOk.latestVersion, "1.21.15");
  assert.equal(islandSignedOk.islandWinX64?.assetSha256, exeSha);
});

// ============================================================================
// 2. Standalone /api/update onUpdated restart hook & scheduler
// ============================================================================

test("v1.21.14-w2-2: createStandaloneServer and ensurePopoutCompanionServer wire onUpdated on /api/update and createUpdatedRestartScheduler drains cleanly", async (t) => {
  const tmpDir = makeTempDir("agy-v12114-w2-standalone-");
  const prevDb = process.env.AGY_DART_DB_PATH;
  const prevCfg = process.env.AGY_DART_CONFIG_PATH;
  process.env.AGY_DART_DB_PATH = path.join(tmpDir, "ctx.db");
  process.env.AGY_DART_CONFIG_PATH = path.join(tmpDir, "cfg.json");
  resetConfigCache();
  closeRuntimeStore();

  let srv = null;
  t.after(async () => {
    if (srv) {
      await new Promise((resolve) => srv.close(resolve));
      srv = null;
    }
    closePopoutCompanionServer();
    closeRuntimeStore();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    if (prevCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfg;
    resetConfigCache();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  // 1. Injectable onUpdated fires on status:"updated", sets isPluginUpdateBusy(), and stays silent on errors
  const updatedPayloads = [];
  let shouldFailUpdate = true;
  const token = "wave2-standalone-csrf";
  srv = createStandaloneServer({
    csrfToken: token,
    watchdogOptions: { pollMs: 60_000 },
    pluginUpdater: async (version) =>
      shouldFailUpdate
        ? { ok: false, status: "error", reason: "noVerifiedAsset" }
        : { ok: true, status: "updated", previousVersion: "1.21.13", version },
    onUpdated: (result) => {
      updatedPayloads.push(result);
    }
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();

  const errResp = await httpPostJson(port, UPDATE_ROUTE, { token, body: { version: "1.21.15" } });
  assert.equal(errResp.status, 200);
  assert.equal(errResp.json?.status, "error");
  assert.equal(updatedPayloads.length, 0, "Failed /api/update must not trigger onUpdated restart");
  assert.equal(isPluginUpdateBusy(), false);

  shouldFailUpdate = false;
  const okResp = await httpPostJson(port, UPDATE_ROUTE, { token, body: { version: "1.21.15" } });
  assert.equal(okResp.status, 200);
  assert.equal(okResp.json?.status, "updated");
  assert.equal(updatedPayloads.length, 1, "Successful standalone /api/update must trigger onUpdated");
  assert.equal(updatedPayloads[0].version, "1.21.15");
  assert.equal(isPluginUpdateBusy(), true, "isPluginUpdateBusy() must remain true once restart is scheduled");

  await new Promise((resolve) => srv.close(resolve));
  srv = null;
  closeRuntimeStore();
  assert.equal(isPluginUpdateBusy(), false);

  // 2. ensurePopoutCompanionServer forwards onUpdated to its internal createStandaloneServer
  const popoutUpdated = [];
  const companion = await ensurePopoutCompanionServer({
    pluginUpdater: async (version) => ({ ok: true, status: "updated", previousVersion: "1.21.13", version }),
    onUpdated: (result) => popoutUpdated.push(result)
  });
  assert.equal(companion.ok, true);
  const compPort = Number(new URL(companion.url).port);
  const compResp = await httpPostJson(compPort, UPDATE_ROUTE, {
    token: companion.token,
    body: { version: "1.21.16" }
  });
  assert.equal(compResp.status, 200);
  assert.equal(compResp.json?.status, "updated");
  assert.equal(popoutUpdated.length, 1, "Popout companion /api/update must invoke forwarded onUpdated");
  assert.equal(popoutUpdated[0].version, "1.21.16");
  closePopoutCompanionServer();
  closeRuntimeStore();

  // 3. createUpdatedRestartScheduler defers while keepalive is in-flight, deduplicates, and triggers clean shutdown(0)
  const timers = [];
  const shutdownCodes = [];
  const fakeKeepalives = new Set(["conv-busy"]);
  const scheduler = createUpdatedRestartScheduler({
    isShuttingDown: () => false,
    getMonitor: () => ({ _keepaliveInFlight: fakeKeepalives }),
    shutdownCleanly: (code) => shutdownCodes.push(code),
    delayMs: 450,
    pollMs: 250,
    maxWaitMs: 15_000,
    setTimeoutFn: (fn, ms) => {
      timers.push({ fn, ms });
      return { unref() {} };
    }
  });

  scheduler();
  scheduler(); // Duplicate call must be a no-op
  assert.equal(timers.length, 1, "Scheduler must deduplicate overlapping restart calls");
  assert.equal(timers[0].ms, 450);

  // Initial delay fires while keepalive is in-flight -> polls instead of shutting down immediately
  timers.shift().fn();
  assert.equal(shutdownCodes.length, 0);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 250);

  // Keepalive completes -> next poll triggers clean shutdown with exit code 0
  fakeKeepalives.clear();
  timers.shift().fn();
  assert.deepEqual(shutdownCodes, [0]);
});

test("v1.21.14-w2-3: standalone auto-exit guards unsupervised CLI runs and formatVersionError maps noVerifiedAsset in EN/ZH", () => {
  // 1. Only host-supervised standalone fallback (all 3 Antigravity sidecar env vars, non-popout) should auto-exit on update
  assert.equal(shouldAutoExitStandaloneOnUpdate({}), false);
  assert.equal(shouldAutoExitStandaloneOnUpdate({ ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:42100" }), false);
  assert.equal(
    shouldAutoExitStandaloneOnUpdate({
      ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:42100",
      ANTIGRAVITY_CSRF_TOKEN: "tok",
      ANTIGRAVITY_SIDECAR_WEB_PORT: "   "
    }),
    false
  );
  const supervisedEnv = {
    ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:42100",
    ANTIGRAVITY_CSRF_TOKEN: "tok",
    ANTIGRAVITY_SIDECAR_WEB_PORT: "42101"
  };
  assert.equal(shouldAutoExitStandaloneOnUpdate(supervisedEnv), true);
  assert.equal(shouldAutoExitStandaloneOnUpdate(supervisedEnv, { wantsPopout: true }), false);

  // 2. i18n EN/ZH parity + formatVersionError runtime mapping for noVerifiedAsset
  const uiDir = path.resolve(import.meta.dirname, "../sidecars/dashboard/ui");
  const i18nSrc = fs.readFileSync(path.join(uiDir, "i18n.js"), "utf8");
  const appSrc = fs.readFileSync(path.join(uiDir, "app.js"), "utf8");
  const i18n = vm.runInNewContext(`${i18nSrc}\n;I18N;`, {});

  assert.deepEqual(Object.keys(i18n.en).sort(), Object.keys(i18n.zh).sort(), "EN/ZH i18n key sets must stay aligned");
  assert.equal(typeof i18n.en.versionErrNoVerifiedAsset, "string");
  assert.equal(typeof i18n.zh.versionErrNoVerifiedAsset, "string");
  assert.notEqual(i18n.en.versionErrNoVerifiedAsset, i18n.en.versionErrInstall);
  assert.notEqual(i18n.zh.versionErrNoVerifiedAsset, i18n.zh.versionErrInstall);

  const fnMatch = appSrc.match(/function formatVersionError\(payload,\s*isUpdate\)\s*\{[\s\S]*?\n\s{4}\}/);
  assert.ok(fnMatch, "formatVersionError must exist in sidecars/dashboard/ui/app.js");

  for (const lang of ["en", "zh"]) {
    const dict = i18n[lang];
    const formatVersionError = vm.runInNewContext(
      `${fnMatch[0]}\n;formatVersionError;`,
      {
        t: (key) => dict[key] || key,
        formatVersionRateLimit: () => dict.versionErrRateLimit
      }
    );
    const rendered = formatVersionError({ reason: "noVerifiedAsset" }, true);
    assert.equal(rendered, dict.versionErrNoVerifiedAsset);
    assert.notEqual(rendered, dict.versionErrInstall);
  }
});
