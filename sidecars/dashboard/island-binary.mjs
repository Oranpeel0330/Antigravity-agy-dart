/**
 * Native Windows x64 Dynamic Island binary manager (`agy-dart-island-win-x64.exe`).
 *
 * Security & resilience invariants:
 *   - Managed binaries under `<home>/.agy-dart/bin/` require an unconditional Ed25519
 *     signature (domain `agy-dart-island-binary-v1`), exact SemVer version match against the
 *     installed plugin, PE `MZ` header, and timing-safe SHA-256 verification before EVERY launch.
 *   - Local dev override `AGY_DART_ISLAND_BIN` accepts only safe non-UNC absolute `.exe` paths
 *     pointing to a non-symlink regular file with a PE `MZ` header.
 *   - All managed paths reject intermediate/target symlinks and gate disk I/O behind the injected
 *     `existsSync` check so mocked tests never leak host binaries.
 *   - Atomic updates handle Windows `EBUSY`/`EPERM` via `.exe.old` swap + automatic rollback,
 *     writing `.meta.json` LAST so interrupted updates fail closed to PS1.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { downloadArchiveWithFallback } from "./update-archive.mjs";
import {
  fetchSignedIslandManifest,
  ISLAND_WIN_X64_ASSET_NAME,
  isValidReleaseAssetUrl,
  parseVersion,
  readLocalVersion,
  RELEASE_MANIFEST_KEY_ID,
  RELEASE_MANIFEST_PUBLIC_KEY_PEM,
  REPO,
  verifyIslandBinarySignature
} from "./version-check.mjs";

export const ISLAND_BINARY_ASSET_NAME = ISLAND_WIN_X64_ASSET_NAME;
export const ISLAND_BINARY_META_NAME = "agy-dart-island-win-x64.meta.json";
export const ISLAND_BINARY_OLD_NAME = "agy-dart-island-win-x64.exe.old";
export const MANAGED_ISLAND_BIN_FILES = Object.freeze([
  ISLAND_BINARY_ASSET_NAME,
  ISLAND_BINARY_META_NAME,
  ISLAND_BINARY_OLD_NAME
]);
export const ISLAND_BINARY_MAX_BYTES = 4 * 1024 * 1024;
export const ISLAND_BINARY_DEV_MAX_BYTES = 32 * 1024 * 1024;
export const ISLAND_BINARY_META_MAX_BYTES = 16 * 1024;
export const ISLAND_BINARY_FAILURE_COOLDOWN_MS = 15 * 60_000;

let _nativeIslandCircuitOpen = false;
let _nativeIslandCircuitReason = "";
let _nativeIslandCircuitTrippedAt = 0;

const _ensureInFlight = new Map();
const _ensureCooldown = new Map();

/**
 * Parse `AGY_DART_ISLAND_ENGINE`: `"auto"` (default), `"native"`, or `"ps1"`.
 */
export function parseIslandEngine(env = process.env) {
  const raw = typeof env?.AGY_DART_ISLAND_ENGINE === "string" ? env.AGY_DART_ISLAND_ENGINE.trim().toLowerCase() : "";
  if (raw === "ps1") return "ps1";
  if (raw === "native") return "native";
  return "auto";
}

export function isNativeIslandCircuitOpen() {
  return _nativeIslandCircuitOpen;
}

export function getNativeIslandCircuitState() {
  return {
    open: _nativeIslandCircuitOpen,
    reason: _nativeIslandCircuitReason,
    trippedAt: _nativeIslandCircuitTrippedAt
  };
}

export function tripNativeIslandCircuit(reason = "unknown") {
  _nativeIslandCircuitOpen = true;
  _nativeIslandCircuitReason = typeof reason === "string" && reason.trim() ? reason.trim() : "unknown";
  _nativeIslandCircuitTrippedAt = Date.now();
}

export function resetNativeIslandCircuit() {
  _nativeIslandCircuitOpen = false;
  _nativeIslandCircuitReason = "";
  _nativeIslandCircuitTrippedAt = 0;
}

export function resetIslandBinaryEnsureState() {
  _ensureInFlight.clear();
  _ensureCooldown.clear();
}

function isIslandBinaryTestSuppressed(env = process.env) {
  return Boolean(
    env?.AGY_DART_DISABLE_OS_POPOUT === "1" ||
      (typeof env?.NODE_TEST_CONTEXT === "string" && env.NODE_TEST_CONTEXT.trim() !== "") ||
      (Array.isArray(process.execArgv) && process.execArgv.includes("--test"))
  );
}

/**
 * Check for the DOS/PE `MZ` magic bytes (`0x4D 0x5A`).
 */
export function hasPeMzHeader(buf) {
  if (!Buffer.isBuffer(buf) && !(buf instanceof Uint8Array)) return false;
  return buf.byteLength >= 2 && buf[0] === 0x4d && buf[1] === 0x5a;
}

function isSafeAbsoluteDirPath(rawPath, pathMod = path.win32) {
  if (typeof rawPath !== "string") return false;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 360) return false;
  if (/[\x00-\x1f\x7f"<>|*?]/.test(trimmed)) return false;
  if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) return false;
  const segments = trimmed.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) return false;
  if (pathMod === path.win32) {
    return /^[A-Za-z]:[\\/]/.test(trimmed);
  }
  return pathMod.isAbsolute(trimmed);
}

/**
 * Validate `AGY_DART_ISLAND_BIN`: safe absolute non-UNC `.exe` path without traversal or control chars.
 */
export function isSafeCustomIslandBinPath(rawPath, pathMod = path.win32) {
  if (typeof rawPath !== "string") return false;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 512) return false;
  if (/[\x00-\x1f\x7f"<>|*?]/.test(trimmed)) return false;
  if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) return false;
  const segments = trimmed.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) return false;
  if (!/\.exe$/i.test(trimmed)) return false;
  if (pathMod === path.win32) {
    return /^[A-Za-z]:[\\/]/.test(trimmed);
  }
  return pathMod.isAbsolute(trimmed);
}

/**
 * Resolve the managed `<home>/.agy-dart/bin` directory.
 * Returns `""` if a custom `env !== process.env` lacks `USERPROFILE`/`HOME` and no explicit
 * `homedirFn` or `binDir` was supplied (prevents mocked tests from reading host user caches).
 */
export function resolveIslandBinDir({
  platform = process.platform,
  env = process.env,
  homedirFn = undefined,
  pathMod = undefined,
  binDir = undefined
} = {}) {
  const effectivePathMod = pathMod || (platform === "win32" ? path.win32 : path.posix);
  if (typeof binDir === "string" && binDir.trim()) {
    const trimmed = binDir.trim();
    return isSafeAbsoluteDirPath(trimmed, effectivePathMod) ? trimmed : "";
  }

  let baseHome = "";
  if (platform === "win32") {
    baseHome =
      (typeof env?.USERPROFILE === "string" && env.USERPROFILE.trim()) ||
      (typeof env?.HOME === "string" && env.HOME.trim()) ||
      "";
  } else {
    baseHome =
      (typeof env?.HOME === "string" && env.HOME.trim()) ||
      (typeof env?.USERPROFILE === "string" && env.USERPROFILE.trim()) ||
      "";
  }

  if (!baseHome) {
    const hasExplicitCustomHomedir = typeof homedirFn === "function" && homedirFn !== os.homedir;
    if (hasExplicitCustomHomedir || env === process.env) {
      try {
        const fn = typeof homedirFn === "function" ? homedirFn : os.homedir;
        baseHome = String(fn() || "").trim();
      } catch {
        baseHome = "";
      }
    } else {
      return "";
    }
  }

  if (!isSafeAbsoluteDirPath(baseHome, effectivePathMod)) {
    return "";
  }
  const resolved = effectivePathMod.join(baseHome, ".agy-dart", "bin");
  return isSafeAbsoluteDirPath(resolved, effectivePathMod) ? resolved : "";
}

function checkNoIntermediateDirSymlinks(managedBinDir, fsMod, pathMod) {
  const dirsToCheck = [];
  const parentDir = pathMod.dirname(managedBinDir);
  if (parentDir && parentDir !== managedBinDir && pathMod.basename(parentDir) === ".agy-dart") {
    dirsToCheck.push(parentDir);
  }
  dirsToCheck.push(managedBinDir);
  for (const dir of dirsToCheck) {
    const st = fsMod.lstatSync(dir);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) {
      return false;
    }
  }
  return true;
}

function verifyManagedBinaryOnDisk({
  managedBinDir,
  expectedVersion,
  existsSync,
  fsMod,
  pathMod,
  publicKeyPem,
  expectedKeyId
}) {
  const exePath = pathMod.join(managedBinDir, ISLAND_BINARY_ASSET_NAME);
  const metaPath = pathMod.join(managedBinDir, ISLAND_BINARY_META_NAME);

  // Gate strictly on injected existsSync BEFORE touching real disk via lstatSync/readFileSync.
  let hasExe = false;
  let hasMeta = false;
  try {
    hasExe = Boolean(existsSync(exePath));
    hasMeta = Boolean(existsSync(metaPath));
  } catch {
    return { ok: false, reason: "exists_check_failed", exePath, metaPath, hasExe: false, hasMeta: false };
  }
  if (!hasExe || !hasMeta) {
    return { ok: false, reason: "missing", exePath, metaPath, hasExe, hasMeta };
  }

  const targetRaw = expectedVersion === undefined ? readLocalVersion() : String(expectedVersion || "").trim();
  const parsedExpected = parseVersion(targetRaw);
  if (!parsedExpected || parsedExpected.pre.length > 0) {
    return { ok: false, reason: "invalid_expected_version", exePath, metaPath, hasExe, hasMeta };
  }

  try {
    if (!checkNoIntermediateDirSymlinks(managedBinDir, fsMod, pathMod)) {
      return { ok: false, reason: "symlink_dir", exePath, metaPath, hasExe, hasMeta };
    }
    const exeStat = fsMod.lstatSync(exePath);
    const metaStat = fsMod.lstatSync(metaPath);
    if (!exeStat || exeStat.isSymbolicLink() || !exeStat.isFile()) {
      return { ok: false, reason: "unsafe_exe", exePath, metaPath, hasExe, hasMeta };
    }
    if (!metaStat || metaStat.isSymbolicLink() || !metaStat.isFile()) {
      return { ok: false, reason: "unsafe_meta", exePath, metaPath, hasExe, hasMeta };
    }
    if (
      !Number.isFinite(metaStat.size) ||
      metaStat.size <= 0 ||
      metaStat.size > ISLAND_BINARY_META_MAX_BYTES
    ) {
      return { ok: false, reason: "invalid_meta_size", exePath, metaPath, hasExe, hasMeta };
    }
    if (
      !Number.isFinite(exeStat.size) ||
      exeStat.size < 2 ||
      exeStat.size > ISLAND_BINARY_MAX_BYTES
    ) {
      return { ok: false, reason: "invalid_exe_size", exePath, metaPath, hasExe, hasMeta };
    }

    const rawMeta = fsMod.readFileSync(metaPath, "utf8").replace(/^\uFEFF/, "");
    const meta = JSON.parse(rawMeta);
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
      return { ok: false, reason: "invalid_meta_json", exePath, metaPath, hasExe, hasMeta };
    }
    const installedVersion = typeof meta.version === "string" ? meta.version.trim() : "";
    if (installedVersion !== parsedExpected.version) {
      return {
        ok: false,
        reason: "version_mismatch",
        exePath,
        metaPath,
        hasExe,
        hasMeta,
        installedVersion,
        expectedVersion: parsedExpected.version
      };
    }
    if (meta.platform !== "win32-x64") {
      return { ok: false, reason: "platform_mismatch", exePath, metaPath, hasExe, hasMeta, installedVersion };
    }
    if (meta.assetName !== ISLAND_BINARY_ASSET_NAME) {
      return { ok: false, reason: "asset_name_mismatch", exePath, metaPath, hasExe, hasMeta, installedVersion };
    }
    const tag = typeof meta.tag === "string" ? meta.tag.trim() : "";
    const parsedTag = parseVersion(tag);
    if (!parsedTag || parsedTag.pre.length > 0 || parsedTag.version !== parsedExpected.version) {
      return { ok: false, reason: "tag_mismatch", exePath, metaPath, hasExe, hasMeta, installedVersion };
    }
    const assetUrl = typeof meta.assetUrl === "string" ? meta.assetUrl.trim() : "";
    const expectedUrl = `https://github.com/${REPO}/releases/download/${tag}/${ISLAND_BINARY_ASSET_NAME}`;
    if (!isValidReleaseAssetUrl(assetUrl) || new URL(assetUrl).href !== expectedUrl) {
      return { ok: false, reason: "url_mismatch", exePath, metaPath, hasExe, hasMeta, installedVersion };
    }
    if (!verifyIslandBinarySignature(meta, { publicKeyPem, expectedKeyId })) {
      return { ok: false, reason: "invalid_signature", exePath, metaPath, hasExe, hasMeta, installedVersion };
    }

    const expectedSha = typeof meta.assetSha256 === "string" ? meta.assetSha256.trim().toLowerCase() : "";
    if (!/^[0-9a-f]{64}$/.test(expectedSha)) {
      return { ok: false, reason: "invalid_sha256", exePath, metaPath, hasExe, hasMeta, installedVersion };
    }

    const exeBuf = fsMod.readFileSync(exePath);
    if (!Buffer.isBuffer(exeBuf) && !(exeBuf instanceof Uint8Array)) {
      return { ok: false, reason: "invalid_exe_buffer", exePath, metaPath, hasExe, hasMeta, installedVersion };
    }
    if (exeBuf.byteLength < 2 || exeBuf.byteLength > ISLAND_BINARY_MAX_BYTES || !hasPeMzHeader(exeBuf)) {
      return { ok: false, reason: "invalid_pe_header", exePath, metaPath, hasExe, hasMeta, installedVersion };
    }
    const actualDigest = createHash("sha256").update(exeBuf).digest();
    const expectedDigest = Buffer.from(expectedSha, "hex");
    if (actualDigest.length !== expectedDigest.length || !timingSafeEqual(actualDigest, expectedDigest)) {
      return { ok: false, reason: "sha256_mismatch", exePath, metaPath, hasExe, hasMeta, installedVersion };
    }

    return {
      ok: true,
      exePath,
      metaPath,
      source: "managed",
      version: installedVersion,
      tag,
      assetSha256: expectedSha
    };
  } catch {
    return { ok: false, reason: "verify_error", exePath, metaPath, hasExe, hasMeta };
  }
}

/**
 * Resolve and verify the native Windows x64 Dynamic Island executable before launch.
 * Returns `{ exePath, source, ... }` on success, or `null` to fall back to PS1.
 */
export function resolveVerifiedNativeIslandBinary({
  expectedVersion = undefined,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  homedirFn = undefined,
  existsSync = undefined,
  fsMod = fs,
  pathMod = undefined,
  publicKeyPem = RELEASE_MANIFEST_PUBLIC_KEY_PEM,
  expectedKeyId = RELEASE_MANIFEST_KEY_ID,
  binDir = undefined,
  ignoreCircuit = false
} = {}) {
  if (platform !== "win32" || arch !== "x64") return null;
  if (parseIslandEngine(env) === "ps1") return null;
  if (!ignoreCircuit && _nativeIslandCircuitOpen) return null;

  const effectivePathMod = pathMod || path.win32;
  const effectiveExistsSync =
    typeof existsSync === "function" ? existsSync : (p) => fsMod.existsSync(p);

  // Priority 1: explicit local developer override via AGY_DART_ISLAND_BIN (skips Ed25519 .meta.json)
  const customBin = typeof env?.AGY_DART_ISLAND_BIN === "string" ? env.AGY_DART_ISLAND_BIN.trim() : "";
  if (customBin) {
    if (!isSafeCustomIslandBinPath(customBin, effectivePathMod)) return null;
    try {
      if (!effectiveExistsSync(customBin)) return null;
      const st = fsMod.lstatSync(customBin);
      if (!st || st.isSymbolicLink() || !st.isFile()) return null;
      if (!Number.isFinite(st.size) || st.size < 2 || st.size > ISLAND_BINARY_DEV_MAX_BYTES) return null;
      const buf = fsMod.readFileSync(customBin);
      if (!hasPeMzHeader(buf)) return null;
      return {
        exePath: customBin,
        source: "env"
      };
    } catch {
      return null;
    }
  }

  // Priority 2: managed cache `<home>/.agy-dart/bin/agy-dart-island-win-x64.exe` + `.meta.json`
  const managedBinDir = resolveIslandBinDir({
    platform,
    env,
    homedirFn,
    pathMod: effectivePathMod,
    binDir
  });
  if (!managedBinDir) return null;

  const check = verifyManagedBinaryOnDisk({
    managedBinDir,
    expectedVersion,
    existsSync: effectiveExistsSync,
    fsMod,
    pathMod: effectivePathMod,
    publicKeyPem,
    expectedKeyId
  });
  if (!check.ok) return null;
  return {
    exePath: check.exePath,
    metaPath: check.metaPath,
    source: check.source,
    version: check.version,
    tag: check.tag,
    assetSha256: check.assetSha256
  };
}

/**
 * Informational status probe for `doctor`: reports `"verified"`, `"ps1-fallback"`, `"mismatch"`,
 * or `"unsupported"` without tripping or failing health checks.
 */
export function inspectManagedIslandBinary({
  expectedVersion = undefined,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  homedirFn = undefined,
  fsMod = fs,
  pathMod = undefined,
  publicKeyPem = RELEASE_MANIFEST_PUBLIC_KEY_PEM,
  expectedKeyId = RELEASE_MANIFEST_KEY_ID,
  binDir = undefined
} = {}) {
  const engine = parseIslandEngine(env);
  if (platform !== "win32" || arch !== "x64") {
    return {
      supported: false,
      status: "unsupported",
      engine,
      path: ""
    };
  }
  const effectivePathMod = pathMod || path.win32;
  const managedBinDir = resolveIslandBinDir({
    platform,
    env,
    homedirFn,
    pathMod: effectivePathMod,
    binDir
  });
  const targetVer =
    expectedVersion === undefined ? readLocalVersion() : String(expectedVersion || "").trim();
  if (!managedBinDir) {
    return {
      supported: true,
      status: "ps1-fallback",
      engine,
      path: "",
      expectedVersion: targetVer
    };
  }
  const check = verifyManagedBinaryOnDisk({
    managedBinDir,
    expectedVersion: targetVer,
    existsSync: (p) => fsMod.existsSync(p),
    fsMod,
    pathMod: effectivePathMod,
    publicKeyPem,
    expectedKeyId
  });
  if (check.ok) {
    return {
      supported: true,
      status: "verified",
      engine,
      path: check.exePath,
      version: check.version,
      sha256: check.assetSha256
    };
  }
  if (!check.hasExe && !check.hasMeta) {
    return {
      supported: true,
      status: "ps1-fallback",
      engine,
      path: check.exePath,
      expectedVersion: targetVer
    };
  }
  return {
    supported: true,
    status: "mismatch",
    engine,
    path: check.exePath,
    expectedVersion: targetVer,
    ...(check.installedVersion ? { installedVersion: check.installedVersion } : {}),
    reason: check.reason
  };
}

function assertSafeTargetFile(filePath, fsMod) {
  try {
    const st = fsMod.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw Object.assign(new Error(`Refusing symlink or non-regular target file: ${filePath}`), {
        code: "AGY_UNSAFE_TARGET"
      });
    }
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
}

function ensureSafeManagedBinDir(managedBinDir, fsMod, pathMod) {
  const dirsToCheck = [];
  const parentDir = pathMod.dirname(managedBinDir);
  if (parentDir && parentDir !== managedBinDir && pathMod.basename(parentDir) === ".agy-dart") {
    dirsToCheck.push(parentDir);
  }
  dirsToCheck.push(managedBinDir);
  for (const dir of dirsToCheck) {
    try {
      const st = fsMod.lstatSync(dir);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw Object.assign(new Error(`Refusing symlink or non-directory path: ${dir}`), {
          code: "AGY_UNSAFE_TARGET"
        });
      }
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
    }
  }
  fsMod.mkdirSync(managedBinDir, { recursive: true });
  for (const dir of dirsToCheck) {
    const st = fsMod.lstatSync(dir);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) {
      throw Object.assign(new Error(`Refusing symlink or non-directory path: ${dir}`), {
        code: "AGY_UNSAFE_TARGET"
      });
    }
  }
}

function cleanupOrphanedOldIslandBinaries(managedBinDir, fsMod, pathMod) {
  if (!managedBinDir || typeof fsMod?.readdirSync !== "function") return;
  const prefix = `${ISLAND_BINARY_OLD_NAME}.`;
  let entries;
  try {
    entries = fsMod.readdirSync(managedBinDir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (typeof name !== "string") continue;
    if (name !== ISLAND_BINARY_OLD_NAME && !name.startsWith(prefix)) continue;
    const candidatePath = pathMod.join(managedBinDir, name);
    try {
      const st = fsMod.lstatSync(candidatePath);
      if (st && !st.isSymbolicLink() && st.isFile()) {
        fsMod.unlinkSync(candidatePath);
      }
    } catch {}
  }
}

/**
 * Single-flight, cooldown-guarded downloader & atomic installer for the signed native
 * Windows x64 Dynamic Island executable. Writes `.meta.json` LAST and handles Windows
 * `EBUSY`/`EPERM` via `.exe.old` swap with automatic rollback on second-rename failure.
 */
export async function ensureNativeIslandBinary({
  currentVersion = undefined,
  source = "auto",
  lang = "zh",
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  homedirFn = undefined,
  fetchImpl = undefined,
  publicKeyPem = RELEASE_MANIFEST_PUBLIC_KEY_PEM,
  expectedKeyId = RELEASE_MANIFEST_KEY_ID,
  binDir = undefined,
  fsMod = fs,
  pathMod = undefined,
  now = Date.now,
  timeoutMs = 25_000,
  manifestTimeoutMs = 5000,
  maxBytes = ISLAND_BINARY_MAX_BYTES,
  bypassCooldown = false
} = {}) {
  if (platform !== "win32" || arch !== "x64") {
    return { ok: false, status: "unsupported", reason: "unsupported_platform" };
  }
  if (parseIslandEngine(env) === "ps1") {
    return { ok: false, status: "skipped", reason: "engine_ps1" };
  }
  const hasCustomFetch = typeof fetchImpl === "function";
  if (!hasCustomFetch && isIslandBinaryTestSuppressed(env)) {
    return { ok: false, status: "skipped", reason: "suppressed_in_test" };
  }

  const rawVersion = currentVersion === undefined ? readLocalVersion() : String(currentVersion || "").trim();
  const parsedVer = parseVersion(rawVersion);
  if (!parsedVer || parsedVer.pre.length > 0) {
    return { ok: false, status: "error", reason: "invalid_version" };
  }
  const targetVersion = parsedVer.version;

  const effectivePathMod = pathMod || path.win32;
  const managedBinDir = resolveIslandBinDir({
    platform,
    env,
    homedirFn,
    pathMod: effectivePathMod,
    binDir
  });
  if (!managedBinDir) {
    return { ok: false, status: "error", reason: "bin_dir_unavailable" };
  }

  const flightKey = platform === "win32" ? managedBinDir.toLowerCase() : managedBinDir;
  const cooldownKey = `${flightKey}|${targetVersion}`;

  while (true) {
    const inFlight = _ensureInFlight.get(flightKey);
    if (inFlight) {
      if (inFlight.version === targetVersion) {
        return inFlight.promise;
      }
      await inFlight.promise.catch(() => {});
      continue;
    }

    // Zero network requests if already verified locally for targetVersion
    const cached = verifyManagedBinaryOnDisk({
      managedBinDir,
      expectedVersion: targetVersion,
      existsSync: (p) => fsMod.existsSync(p),
      fsMod,
      pathMod: effectivePathMod,
      publicKeyPem,
      expectedKeyId
    });
    if (cached.ok) {
      cleanupOrphanedOldIslandBinaries(managedBinDir, fsMod, effectivePathMod);
      return {
        ok: true,
        status: "cached",
        exePath: cached.exePath,
        metaPath: cached.metaPath,
        version: targetVersion
      };
    }
    break;
  }

  const cooldown = _ensureCooldown.get(cooldownKey);
  if (!bypassCooldown && cooldown && now() < cooldown.until) {
    return {
      ok: false,
      status: "cooldown",
      reason: cooldown.reason || "cooldown",
      retryAt: cooldown.until
    };
  }

  const recordFailure = (reason, extra = {}) => {
    _ensureCooldown.set(cooldownKey, {
      until: now() + ISLAND_BINARY_FAILURE_COOLDOWN_MS,
      reason
    });
    return { ok: false, status: "error", reason, ...extra };
  };

  const flightEntry = { version: targetVersion, promise: null };
  const task = (async () => {
    const effectiveFetch = hasCustomFetch ? fetchImpl : (...args) => fetch(...args);
    const manifestRes = await fetchSignedIslandManifest({
      currentVersion: targetVersion,
      source,
      lang,
      fetchImpl: effectiveFetch,
      publicKeyPem,
      expectedKeyId,
      timeoutMs: manifestTimeoutMs
    });
    if (!manifestRes.ok || !manifestRes.islandWinX64) {
      return recordFailure(manifestRes.reason || "manifest_unavailable", {
        ...(manifestRes.latestVersion ? { latestVersion: manifestRes.latestVersion } : {})
      });
    }
    const entry = manifestRes.islandWinX64;

    let exeBuf;
    try {
      exeBuf = await downloadArchiveWithFallback(entry.assetUrl, {
        source,
        lang,
        fetchImpl: effectiveFetch,
        timeoutMs,
        maxBytes,
        expectedSha256: entry.assetSha256
      });
    } catch (err) {
      return recordFailure(err?.reason || "download_failed");
    }

    if (!hasPeMzHeader(exeBuf)) {
      return recordFailure("invalid_pe_header");
    }

    const exePath = effectivePathMod.join(managedBinDir, ISLAND_BINARY_ASSET_NAME);
    const metaPath = effectivePathMod.join(managedBinDir, ISLAND_BINARY_META_NAME);
    const oldPath = effectivePathMod.join(managedBinDir, ISLAND_BINARY_OLD_NAME);
    const nonce = `${process.pid}.${now()}.${Math.random().toString(16).slice(2, 8)}`;
    const tmpExePath = effectivePathMod.join(managedBinDir, `.${ISLAND_BINARY_ASSET_NAME}.${nonce}.tmp`);
    const tmpMetaPath = effectivePathMod.join(managedBinDir, `.${ISLAND_BINARY_META_NAME}.${nonce}.tmp`);

    let swappedOld = false;
    let activeOldPath = oldPath;
    let exeReplaced = false;
    let prevExeBuf = null;

    try {
      ensureSafeManagedBinDir(managedBinDir, fsMod, effectivePathMod);
      assertSafeTargetFile(exePath, fsMod);
      assertSafeTargetFile(metaPath, fsMod);
      assertSafeTargetFile(oldPath, fsMod);

      try {
        const curExeSt = fsMod.lstatSync(exePath);
        if (
          curExeSt &&
          !curExeSt.isSymbolicLink() &&
          curExeSt.isFile() &&
          curExeSt.size >= 2 &&
          curExeSt.size <= ISLAND_BINARY_MAX_BYTES
        ) {
          prevExeBuf = fsMod.readFileSync(exePath);
        }
      } catch {}

      fsMod.writeFileSync(tmpExePath, exeBuf);

      try {
        fsMod.renameSync(tmpExePath, exePath);
        exeReplaced = true;
      } catch (renameErr) {
        if (renameErr?.code !== "EBUSY" && renameErr?.code !== "EPERM") {
          throw renameErr;
        }
        // Target .exe is locked by a running island process on Windows:
        // rename live .exe -> .exe.old (or unique backup if .exe.old is also busy), then move new .exe into place.
        try {
          const oldSt = fsMod.lstatSync(oldPath);
          if (oldSt.isSymbolicLink() || !oldSt.isFile()) {
            throw Object.assign(new Error(`Refusing symlink or non-regular .exe.old: ${oldPath}`), {
              code: "AGY_UNSAFE_TARGET"
            });
          }
          fsMod.unlinkSync(oldPath);
        } catch (oldErr) {
          if (oldErr?.code === "AGY_UNSAFE_TARGET") throw oldErr;
          if (oldErr?.code && oldErr.code !== "ENOENT") {
            activeOldPath = effectivePathMod.join(managedBinDir, `${ISLAND_BINARY_OLD_NAME}.${nonce}`);
          }
        }
        fsMod.renameSync(exePath, activeOldPath);
        swappedOld = true;
        try {
          fsMod.renameSync(tmpExePath, exePath);
          exeReplaced = true;
        } catch (secondRenameErr) {
          // Automatic rollback if moving the replacement .exe into place fails.
          try {
            fsMod.renameSync(activeOldPath, exePath);
            swappedOld = false;
          } catch {}
          throw secondRenameErr;
        }
      }

      // Write .meta.json LAST so any interruption before this point fails closed to PS1.
      const metaObj = {
        version: entry.version,
        tag: entry.tag,
        platform: "win32-x64",
        assetName: entry.assetName,
        assetUrl: entry.assetUrl,
        assetSha256: entry.assetSha256,
        signatureAlg: entry.signatureAlg,
        signatureKeyId: entry.signatureKeyId,
        signature: entry.signature,
        installedAt: new Date(now()).toISOString()
      };
      fsMod.writeFileSync(tmpMetaPath, JSON.stringify(metaObj, null, 2) + "\n", "utf8");
      fsMod.renameSync(tmpMetaPath, metaPath);
      exeReplaced = false;

      // Best-effort cleanup of .exe.old and any orphaned .exe.old.<nonce> backups
      if (swappedOld) {
        try {
          fsMod.unlinkSync(activeOldPath);
        } catch {}
      }
      cleanupOrphanedOldIslandBinaries(managedBinDir, fsMod, effectivePathMod);

      _ensureCooldown.delete(cooldownKey);
      return {
        ok: true,
        status: "installed",
        exePath,
        metaPath,
        version: entry.version,
        assetSha256: entry.assetSha256
      };
    } catch (err) {
      if (exeReplaced) {
        if (swappedOld) {
          try {
            fsMod.renameSync(activeOldPath, exePath);
            swappedOld = false;
          } catch {}
        } else if (prevExeBuf) {
          try {
            fsMod.writeFileSync(tmpExePath, prevExeBuf);
            fsMod.renameSync(tmpExePath, exePath);
          } catch {}
        } else {
          try {
            fsMod.unlinkSync(exePath);
          } catch {}
        }
      }
      return recordFailure(
        err?.code === "AGY_UNSAFE_TARGET" ? "unsafe_target" : err?.code || "install_failed",
        { error: err instanceof Error ? err.message : String(err) }
      );
    } finally {
      try {
        fsMod.unlinkSync(tmpExePath);
      } catch {}
      try {
        fsMod.unlinkSync(tmpMetaPath);
      } catch {}
    }
  })().finally(() => {
    if (_ensureInFlight.get(flightKey) === flightEntry) {
      _ensureInFlight.delete(flightKey);
    }
  });

  flightEntry.promise = task;
  _ensureInFlight.set(flightKey, flightEntry);
  return task;
}
