/**
 * Official read-only Antigravity CLI quota fetcher & single-flight coordinator.
 *
 * Uses `agy -p "/usage" --output-format json` (zero token/quota cost, creates no conversation)
 * via direct `spawn` (never shell, `stdio: ["ignore", "pipe", "pipe"]`, `windowsHide: true`,
 * `CI=true`, bounded timeout & stdout buffer), gated by cached `agy --version` + read-only
 * `agy login --status` on CLI `>= 1.5.28` so unauthenticated sessions never launch browser OAuth.
 * Strictly zero external dependencies and fail-open.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const QUOTA_ROUTE = "/api/quota";
export const QUOTA_META_KEY = "quota_cache_v1";

export const DEFAULT_QUOTA_AUTO_COOLDOWN_MS = 3 * 60 * 1000;
export const DEFAULT_QUOTA_MANUAL_COOLDOWN_MS = 8 * 1000;
export const DEFAULT_QUOTA_ERROR_BACKOFF_MS = 60 * 1000;
export const DEFAULT_QUOTA_MAX_ERROR_BACKOFF_MS = 30 * 60 * 1000;
export const DEFAULT_QUOTA_UNAVAILABLE_BACKOFF_MS = 5 * 60 * 1000;
export const DEFAULT_QUOTA_TIMEOUT_MS = 15 * 1000;
export const DEFAULT_QUOTA_PREFLIGHT_TIMEOUT_MS = 5 * 1000;
export const DEFAULT_QUOTA_MAX_BUFFER_BYTES = 64 * 1024;
export const DEFAULT_QUOTA_PERSISTED_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const MIN_LOGIN_STATUS_VERSION = [1, 5, 28];
const QUOTA_REQUEST_ALLOWED_KEYS = new Set(["refresh", "reason"]);
const QUOTA_REQUEST_ALLOWED_REASONS = new Set(["manual", "reset_crossed"]);
const EPOCH_RESET_FLOOR_MS = 86_400_000; // Treat 1970-01-01 sentinel as unused / no active countdown
const AUTH_REQUIRED_QUOTA_ERROR_RE =
  /authentication required|not logged in|not signed in|unauthenticated|invalid_grant|\boauth[^\r\n]{0,40}(?:login|sign[- ]?in|flow|code|token|error|failed|required|expired|revoked|callback|url|prompt|browser)|authorization code|paste[^\r\n]{0,40}code|please (?:sign|log) in|run [`'"]?agy login[`'"]?|re-?authenticat|token[^\r\n]{0,40}(?:expired|revoked|invalid)|accounts\.google\.com/i;
const LOGIN_STATUS_UNAUTH_RE = /\b(?:not logged in|not signed in|authentication required|unauthenticated)\b/i;
const UNAVAILABLE_QUOTA_ERROR_RE =
  /api[_ -]?key|enterprise|no account quota|authentication required|not logged in|not signed in|unauthenticated|invalid_grant|\boauth[^\r\n]{0,40}(?:login|sign[- ]?in|flow|code|token|error|failed|required|expired|revoked|callback|url|prompt|browser)|authorization code|paste[^\r\n]{0,40}code|please (?:sign|log) in|run [`'"]?agy login[`'"]?|re-?authenticat|token[^\r\n]{0,40}(?:expired|revoked|invalid)|accounts\.google\.com|eligibility check failed|not eligible|account ineligible|not currently available in your location/i;

export function isAuthRequiredQuotaError(text) {
  return typeof text === "string" && text.length > 0 && AUTH_REQUIRED_QUOTA_ERROR_RE.test(text);
}

export function isUnavailableQuotaError(text) {
  return typeof text === "string" && text.length > 0 && UNAVAILABLE_QUOTA_ERROR_RE.test(text);
}

export function parseAgyVersion(rawText) {
  if (typeof rawText !== "string" || !rawText) return null;
  const match = rawText.match(/\bv?(\d{1,4})\.(\d{1,4})\.(\d{1,4})\b/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function supportsAgyLoginStatus(versionTuple) {
  if (!Array.isArray(versionTuple) || versionTuple.length < 3) return false;
  for (let i = 0; i < 3; i += 1) {
    const cur = Number(versionTuple[i]);
    const min = MIN_LOGIN_STATUS_VERSION[i];
    if (!Number.isFinite(cur)) return false;
    if (cur > min) return true;
    if (cur < min) return false;
  }
  return true;
}

/**
 * Build child env for background `agy` probes:
 * - `AGY_CLI_DISABLE_AUTO_UPDATE=true`: skips `--bg-updater` -> `--version` (Issue #17 console flashes).
 * - `CI=true`: forces Antigravity CLI headless mode to fail fast with `authentication required`
 *   instead of launching a browser Google OAuth flow and blocking for an authorization code (Issue #43).
 */
export function buildQuotaExecEnv(baseEnv = process.env) {
  const out = {};
  if (baseEnv && typeof baseEnv === "object") {
    for (const [key, value] of Object.entries(baseEnv)) {
      const upper = key.toUpperCase();
      if (value !== undefined && upper !== "AGY_CLI_DISABLE_AUTO_UPDATE" && upper !== "CI") {
        out[key] = value;
      }
    }
  }
  out.AGY_CLI_DISABLE_AUTO_UPDATE = "true";
  out.CI = "true";
  return out;
}

export function isQuotaTestRuntime(env = process.env) {
  if (env && typeof env === "object" && env.NODE_TEST_CONTEXT) return true;
  if (Array.isArray(process.execArgv) && process.execArgv.some((arg) => arg === "--test" || arg.startsWith("--test="))) {
    return true;
  }
  return false;
}

function isUsableBinaryFile(candidate, { platform = process.platform, statSync = fs.statSync, accessSync = fs.accessSync } = {}) {
  if (typeof candidate !== "string") return false;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 512 || /[\0\r\n]/.test(trimmed)) return false;
  try {
    const st = statSync(trimmed);
    if (!st || !st.isFile()) return false;
    if (platform !== "win32") {
      accessSync(trimmed, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Locate the official `agy` CLI executable safely without invoking a shell.
 * Checks explicit `AGY_DART_AGY_BIN`, `PATH`, and official per-platform install paths
 * (handles Antigravity Sidecar environments where `PATH` may omit user local bins).
 */
export function resolveAgyBinary({
  env = process.env,
  platform = process.platform,
  homedir = os.homedir(),
  statSync = fs.statSync,
  accessSync = fs.accessSync
} = {}) {
  const checkOpts = { platform, statSync, accessSync };
  const explicit = typeof env?.AGY_DART_AGY_BIN === "string" ? env.AGY_DART_AGY_BIN.trim() : "";
  if (explicit) {
    return isUsableBinaryFile(explicit, checkOpts) ? path.resolve(explicit) : "";
  }

  const exeNames = platform === "win32" ? ["agy.exe"] : ["agy"];
  const rawPath =
    (typeof env?.PATH === "string" && env.PATH) ||
    (typeof env?.Path === "string" && env.Path) ||
    (typeof env?.path === "string" && env.path) ||
    "";
  const sep = platform === "win32" ? ";" : ":";
  const seenDirs = new Set();

  for (const part of rawPath.split(sep)) {
    const dir = part.trim().replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    const key = platform === "win32" ? dir.toLowerCase() : dir;
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);
    for (const exe of exeNames) {
      const candidate = path.join(dir, exe);
      if (isUsableBinaryFile(candidate, checkOpts)) {
        return candidate;
      }
    }
  }

  const fallbacks = [];
  if (platform === "win32") {
    const localAppData = typeof env?.LOCALAPPDATA === "string" ? env.LOCALAPPDATA.trim() : "";
    const userProfile = typeof env?.USERPROFILE === "string" ? env.USERPROFILE.trim() : "";
    if (localAppData) {
      fallbacks.push(path.join(localAppData, "agy", "bin", "agy.exe"));
      fallbacks.push(path.join(localAppData, "Programs", "agy", "agy.exe"));
    }
    if (userProfile) {
      fallbacks.push(path.join(userProfile, "AppData", "Local", "agy", "bin", "agy.exe"));
      fallbacks.push(path.join(userProfile, "AppData", "Local", "Programs", "agy", "agy.exe"));
      fallbacks.push(path.join(userProfile, ".local", "bin", "agy.exe"));
      fallbacks.push(path.join(userProfile, ".gemini", "bin", "agy.exe"));
    }
    if (homedir) {
      fallbacks.push(path.join(homedir, "AppData", "Local", "agy", "bin", "agy.exe"));
      fallbacks.push(path.join(homedir, "AppData", "Local", "Programs", "agy", "agy.exe"));
      fallbacks.push(path.join(homedir, ".local", "bin", "agy.exe"));
      fallbacks.push(path.join(homedir, ".gemini", "bin", "agy.exe"));
    }
  } else {
    if (homedir) {
      fallbacks.push(path.join(homedir, ".local", "bin", "agy"));
      fallbacks.push(path.join(homedir, ".gemini", "bin", "agy"));
      fallbacks.push(path.join(homedir, ".agy", "bin", "agy"));
    }
    fallbacks.push("/opt/homebrew/bin/agy", "/usr/local/bin/agy");
  }

  const seenFiles = new Set();
  for (const candidate of fallbacks) {
    const key = platform === "win32" ? candidate.toLowerCase() : candidate;
    if (seenFiles.has(key)) continue;
    seenFiles.add(key);
    if (isUsableBinaryFile(candidate, checkOpts)) {
      return candidate;
    }
  }

  return "";
}

function classifyQuotaLevel(remainingPct) {
  if (!Number.isFinite(remainingPct)) return "ok";
  if (remainingPct <= 5) return "critical";
  if (remainingPct <= 20) return "warn";
  return "ok";
}

function normalizeQuotaBucket(raw) {
  if (!raw || typeof raw !== "object") return null;
  const rawFrac = Number(raw.remaining_fraction ?? raw.remainingFraction);
  if (!Number.isFinite(rawFrac)) return null;
  const remainingFraction = Math.max(0, Math.min(1, rawFrac));
  const remainingPctExact = Math.round(remainingFraction * 1000) / 10;
  const remainingPct = Math.max(0, Math.min(100, Math.round(remainingFraction * 100)));

  const rawReset = typeof (raw.reset_time ?? raw.resetTime) === "string" ? String(raw.reset_time ?? raw.resetTime).trim() : "";
  let resetAtMs = 0;
  let resetTime = "";
  if (rawReset) {
    const parsedMs = Date.parse(rawReset);
    if (Number.isFinite(parsedMs) && parsedMs > EPOCH_RESET_FLOOR_MS) {
      resetAtMs = Math.floor(parsedMs);
      resetTime = new Date(resetAtMs).toISOString();
    }
  }

  const id = typeof raw.id === "string" ? raw.id.trim().slice(0, 64) : "";
  const window = typeof raw.window === "string" ? raw.window.trim().slice(0, 32) : "";
  const disabled = raw.disabled === true;

  return {
    id,
    window,
    remainingFraction: Math.round(remainingFraction * 10000) / 10000,
    remainingPct,
    remainingPctExact,
    resetTime,
    resetAtMs,
    level: classifyQuotaLevel(remainingPct),
    disabled
  };
}

function sanitizeStoredBucket(raw) {
  if (!raw || typeof raw !== "object") return null;
  return normalizeQuotaBucket({
    id: raw.id,
    window: raw.window,
    remaining_fraction: raw.remainingFraction ?? raw.remaining_fraction,
    reset_time: raw.resetTime ?? raw.reset_time,
    disabled: raw.disabled === true
  });
}

function isGeminiGroupName(name) {
  return /\bgemini\b/i.test(String(name || ""));
}

function isThirdPartyGroupName(name) {
  return /\b(?:claude|gpt|3p|third[- ]?party|partner)\b/i.test(String(name || ""));
}

function extractPoolBuckets(groups) {
  const gemini = { fiveHour: null, weekly: null };
  const thirdParty = { fiveHour: null, weekly: null };

  for (const group of groups) {
    if (!group || typeof group !== "object") continue;
    const groupName = typeof group.name === "string" ? group.name : "";
    const buckets = Array.isArray(group.buckets) ? group.buckets : [];

    for (const rawBucket of buckets) {
      const bucket = normalizeQuotaBucket(rawBucket);
      if (!bucket) continue;

      const idLower = bucket.id.toLowerCase();
      const winLower = bucket.window.toLowerCase();
      const is5h = idLower.endsWith("-5h") || winLower === "5h" || winLower === "five_hour";
      const isWeekly = idLower.endsWith("-weekly") || winLower === "weekly" || winLower === "week";
      if (!is5h && !isWeekly) continue;

      const isGem = idLower.startsWith("gemini-") || isGeminiGroupName(groupName);
      const is3p = !isGem && (idLower.startsWith("3p-") || isThirdPartyGroupName(groupName));

      if (isGem) {
        if (is5h && !gemini.fiveHour) gemini.fiveHour = bucket;
        if (isWeekly && !gemini.weekly) gemini.weekly = bucket;
      } else if (is3p) {
        if (is5h && !thirdParty.fiveHour) thirdParty.fiveHour = bucket;
        if (isWeekly && !thirdParty.weekly) thirdParty.weekly = bucket;
      }
    }
  }

  return {
    gemini: gemini.fiveHour || gemini.weekly ? gemini : null,
    thirdParty: thirdParty.fiveHour || thirdParty.weekly ? thirdParty : null
  };
}

function hasActivePoolBucket(pool) {
  if (!pool || typeof pool !== "object") return false;
  return Boolean(
    (pool.fiveHour && pool.fiveHour.disabled !== true) ||
      (pool.weekly && pool.weekly.disabled !== true)
  );
}

/**
 * Parse stdout from `agy -p "/usage" --output-format json`.
 */
export function parseAgyUsageOutput(rawStdout, { nowMs = Date.now() } = {}) {
  const text = typeof rawStdout === "string" ? rawStdout.trim() : "";
  if (!text) {
    return { ok: false, status: "error", reason: "empty_output" };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Tolerate leading non-JSON diagnostic lines before the final JSON envelope
    const firstBrace = text.indexOf("{");
    const lastBrace = text.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1));
      } catch {}
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    if (isAuthRequiredQuotaError(text)) {
      return {
        ok: false,
        status: "unavailable",
        reason: "auth_required",
        authRequired: true,
        error: text.slice(0, 120)
      };
    }
    if (isUnavailableQuotaError(text)) {
      return {
        ok: false,
        status: "unavailable",
        reason: "no_account_quota",
        authRequired: false,
        error: text.slice(0, 120)
      };
    }
    return { ok: false, status: "error", reason: "invalid_json" };
  }

  if (parsed.status && parsed.status !== "SUCCESS") {
    const rawErrText = typeof parsed.error === "string" ? parsed.error.trim() : "";
    const errText = rawErrText.slice(0, 120);
    const authRequired = isAuthRequiredQuotaError(rawErrText);
    const unavailable = authRequired || isUnavailableQuotaError(rawErrText);
    return {
      ok: false,
      status: unavailable ? "unavailable" : "error",
      reason: authRequired ? "auth_required" : unavailable ? "no_account_quota" : "cli_error",
      authRequired,
      error: errText || `CLI status: ${String(parsed.status).slice(0, 32)}`
    };
  }

  const groups = Array.isArray(parsed?.command?.data?.groups)
    ? parsed.command.data.groups
    : Array.isArray(parsed?.data?.groups)
      ? parsed.data.groups
      : null;

  if (!groups || groups.length === 0) {
    return { ok: false, status: "unavailable", reason: "no_quota_groups" };
  }

  const { gemini, thirdParty } = extractPoolBuckets(groups);
  if (!hasActivePoolBucket(gemini)) {
    return { ok: false, status: "unavailable", reason: "no_gemini_quota" };
  }

  return {
    ok: true,
    status: "ok",
    fetchedAt: Number.isFinite(Number(nowMs)) ? Math.floor(Number(nowMs)) : Date.now(),
    gemini,
    thirdParty
  };
}

export function validateQuotaRequest(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, status: 400, error: "Request body must be a JSON object" };
  }
  for (const key of Object.keys(data)) {
    if (!QUOTA_REQUEST_ALLOWED_KEYS.has(key)) {
      return { ok: false, status: 400, error: `Unexpected field '${key}' in request body` };
    }
  }
  if (data.refresh !== undefined && typeof data.refresh !== "boolean") {
    return { ok: false, status: 400, error: "Field 'refresh' must be a boolean" };
  }
  if (data.reason !== undefined) {
    if (typeof data.reason !== "string" || !QUOTA_REQUEST_ALLOWED_REASONS.has(data.reason)) {
      return { ok: false, status: 400, error: "Invalid 'reason' value: expected 'manual' or 'reset_crossed'" };
    }
  }
  return { ok: true, refresh: data.refresh === true, reason: data.reason || "manual" };
}

export function runQuotaSubprocess(binPath, args, opts = {}) {
  return new Promise((resolve) => {
    const timeoutMs = Number.isFinite(Number(opts.timeout)) && Number(opts.timeout) > 0 ? Math.floor(Number(opts.timeout)) : 0;
    const maxBuffer =
      Number.isFinite(Number(opts.maxBuffer)) && Number(opts.maxBuffer) > 0
        ? Math.floor(Number(opts.maxBuffer))
        : DEFAULT_QUOTA_MAX_BUFFER_BYTES;

    let settled = false;
    let timedOut = false;
    let maxBufferHit = false;
    let timer = null;
    let forceKillTimer = null;
    let exitDrainTimer = null;
    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;

    const cleanupTimers = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = null;
      }
      if (exitDrainTimer) {
        clearTimeout(exitDrainTimer);
        exitDrainTimer = null;
      }
    };

    const finish = (err) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      resolve({
        err: err || null,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8")
      });
    };

    let child;
    try {
      child = spawn(binPath, args, {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: opts.windowsHide !== false,
        shell: false,
        env: opts.env
      });
    } catch (err) {
      finish(err);
      return;
    }

    const terminateChild = (err) => {
      try {
        child.kill();
      } catch {}
      if (!forceKillTimer) {
        forceKillTimer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {}
          finish(err);
        }, 400);
        forceKillTimer.unref?.();
      }
    };

    const appendChunk = (chunks, chunk, isStdout) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      const currentBytes = isStdout ? stdoutBytes : stderrBytes;
      const remaining = Math.max(0, maxBuffer - currentBytes);
      if (remaining > 0) {
        chunks.push(buf.length <= remaining ? buf : buf.subarray(0, remaining));
      }
      if (isStdout) stdoutBytes += buf.length;
      else stderrBytes += buf.length;
      if ((isStdout ? stdoutBytes : stderrBytes) > maxBuffer && !maxBufferHit) {
        maxBufferHit = true;
        terminateChild(
          Object.assign(new Error(`${isStdout ? "stdout" : "stderr"} maxBuffer exceeded`), {
            code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
          })
        );
      }
    };

    if (child.stdout) {
      child.stdout.on("data", (chunk) => appendChunk(stdoutChunks, chunk, true));
    }
    if (child.stderr) {
      child.stderr.on("data", (chunk) => appendChunk(stderrChunks, chunk, false));
    }

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        terminateChild(Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", killed: true }));
      }, timeoutMs);
      timer.unref?.();
    }

    const buildExitError = (code, signal) => {
      if (timedOut) {
        return Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", killed: true });
      }
      if (maxBufferHit) {
        return Object.assign(new Error("maxBuffer exceeded"), {
          code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
        });
      }
      if (code === 0 && !signal) return null;
      return Object.assign(
        new Error(signal ? `Command terminated by ${signal}` : `Command failed with exit code ${code}`),
        {
          code: code !== null && code !== undefined ? code : signal || 1,
          status: code,
          signal: signal || null
        }
      );
    };

    child.once("error", (err) => finish(err));
    child.once("close", (code, signal) => finish(buildExitError(code, signal)));
    // Guard against leaked stdio handles in grandchildren preventing "close" after child exit
    child.once("exit", (code, signal) => {
      if (settled || exitDrainTimer) return;
      exitDrainTimer = setTimeout(() => finish(buildExitError(code, signal)), 150);
      exitDrainTimer.unref?.();
    });
  });
}

/**
 * Create a cached read-only preflight check for `agy` CLI authentication status.
 * Checks `agy --version` once per binary path; on CLI `>= 1.5.28`, runs `agy login --status`
 * (exits 0 when signed in, 1 otherwise without launching a browser) before allowing `/usage`.
 */
export function createDefaultAuthPreflight({
  execFileFn = null,
  preflightTimeoutMs = DEFAULT_QUOTA_PREFLIGHT_TIMEOUT_MS
} = {}) {
  const runner = execFileFn || runQuotaSubprocess;
  let cachedBinPath = "";
  let cachedVersion = undefined; // undefined = unprobed, null = unknown/unparseable, [maj, min, pat] = parsed

  async function probeVersion(binPath, childEnv, timeoutMs) {
    if (cachedBinPath === binPath && cachedVersion !== undefined) {
      return { notInstalled: false, version: cachedVersion };
    }
    const verTimeout = Math.min(Math.max(1000, timeoutMs || preflightTimeoutMs), preflightTimeoutMs);
    const { err, stdout, stderr } = await runner(binPath, ["--version"], {
      timeout: verTimeout,
      maxBuffer: 8192,
      windowsHide: true,
      encoding: "utf8",
      env: childEnv
    });
    if (err && err.code === "ENOENT") {
      return { notInstalled: true, version: null };
    }
    const parsedVer = parseAgyVersion(`${stdout || ""}\n${stderr || ""}`);
    const isTimeout = Boolean(err?.killed || err?.code === "ETIMEDOUT");
    if (parsedVer || (!err && !isTimeout)) {
      cachedBinPath = binPath;
      cachedVersion = parsedVer;
    }
    return { notInstalled: false, version: parsedVer };
  }

  async function check({ binPath, env: childEnv, timeoutMs = preflightTimeoutMs } = {}) {
    const verRes = await probeVersion(binPath, childEnv, timeoutMs);
    if (verRes.notInstalled) {
      return { ok: false, status: "not_installed", supportsLoginStatus: false };
    }
    if (!supportsAgyLoginStatus(verRes.version)) {
      return { ok: true, checked: false, supportsLoginStatus: false };
    }

    const statusTimeout = Math.min(Math.max(1000, timeoutMs || preflightTimeoutMs), preflightTimeoutMs);
    const { err, stdout, stderr } = await runner(binPath, ["login", "--status"], {
      timeout: statusTimeout,
      maxBuffer: 8192,
      windowsHide: true,
      encoding: "utf8",
      env: childEnv
    });
    if (err && err.code === "ENOENT") {
      return { ok: false, status: "not_installed", supportsLoginStatus: true };
    }
    const combined = `${stdout || ""}\n${stderr || ""}`.trim();
    const isTimeout = Boolean(err?.killed || err?.code === "ETIMEDOUT");
    if (isTimeout) {
      return { ok: false, status: "error", reason: "auth_status_timeout", isTimeout: true, supportsLoginStatus: true };
    }
    if (!err && !LOGIN_STATUS_UNAUTH_RE.test(combined)) {
      return { ok: true, checked: true, supportsLoginStatus: true };
    }
    return {
      ok: false,
      status: "auth_required",
      reason: "not_logged_in",
      supportsLoginStatus: true
    };
  }

  check.reset = () => {
    cachedBinPath = "";
    cachedVersion = undefined;
  };

  return check;
}

function hasResetBoundaryCrossed(gemini, fetchedAt, nowMs) {
  if (!gemini || !fetchedAt) return false;
  for (const bucket of [gemini.fiveHour, gemini.weekly]) {
    if (!bucket || bucket.disabled) continue;
    if (bucket.resetAtMs > 0 && nowMs >= bucket.resetAtMs && fetchedAt < bucket.resetAtMs) {
      return true;
    }
  }
  return false;
}

function compactBucketForIsland(bucket) {
  if (!bucket || bucket.disabled) return null;
  return {
    remainingPct: bucket.remainingPct,
    remainingPctExact: bucket.remainingPctExact,
    remainingFraction: bucket.remainingFraction,
    resetAtMs: bucket.resetAtMs,
    resetTime: bucket.resetTime,
    level: bucket.level
  };
}

export function createQuotaCoordinator({
  getExistingRuntimeStore = () => null,
  isEnabled = () => true,
  onUpdated = null,
  execFileFn = null,
  authCheckFn = null,
  resolveBinaryFn = null,
  nowFn = () => Date.now(),
  env = process.env,
  platform = process.platform,
  autoCooldownMs = DEFAULT_QUOTA_AUTO_COOLDOWN_MS,
  manualCooldownMs = DEFAULT_QUOTA_MANUAL_COOLDOWN_MS,
  errorBackoffMs = DEFAULT_QUOTA_ERROR_BACKOFF_MS,
  unavailableBackoffMs = DEFAULT_QUOTA_UNAVAILABLE_BACKOFF_MS,
  timeoutMs = DEFAULT_QUOTA_TIMEOUT_MS,
  persistedMaxAgeMs = DEFAULT_QUOTA_PERSISTED_MAX_AGE_MS,
  allowInTest = false
} = {}) {
  let hydrated = false;
  let inFlight = null;
  let startupAttempted = false;
  const lastActivitySigs = new Map();
  // Use the real `agy --version` + `agy login --status` preflight in production unless a caller
  // supplies a custom `authCheckFn` or a single-call unit-test `execFileFn` stub.
  const activeAuthCheck =
    typeof authCheckFn === "function"
      ? authCheckFn
      : !execFileFn
        ? createDefaultAuthPreflight()
        : null;

  const state = {
    status: "idle",
    fetchedAt: 0,
    lastAttemptAt: 0,
    lastManualAttemptAt: 0,
    lastError: "",
    stale: false,
    authBlocked: false,
    authCanRecheckSafely: false,
    consecutiveErrors: 0,
    consecutiveTimeouts: 0,
    gemini: null,
    thirdParty: null
  };

  function computeAutoRequiredGap() {
    if (state.status === "not_installed" || state.status === "unavailable") {
      return unavailableBackoffMs;
    }
    if (state.status === "error") {
      const errExp = Math.max(0, Math.min(5, (state.consecutiveErrors || 1) - 1));
      const expGap = errorBackoffMs * 2 ** errExp;
      const timeoutFloor = state.consecutiveTimeouts >= 2 ? Math.max(errorBackoffMs * 8, unavailableBackoffMs) : 0;
      const cap = Math.max(errorBackoffMs * 16, unavailableBackoffMs, DEFAULT_QUOTA_MAX_ERROR_BACKOFF_MS);
      return Math.min(cap, Math.max(expGap, timeoutFloor));
    }
    return autoCooldownMs;
  }

  function isAutoProbeLatched() {
    return state.authBlocked && !state.authCanRecheckSafely;
  }

  function safeEnabled() {
    try {
      return isEnabled() !== false;
    } catch {
      return true;
    }
  }

  function hydrateFromStore() {
    if (hydrated) return;
    try {
      const store = getExistingRuntimeStore();
      if (!store || typeof store.getMeta !== "function") return;
      hydrated = true;
      const raw = store.getMeta(QUOTA_META_KEY, "");
      if (!raw || typeof raw !== "string") return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;
      const fetchedAt = Number(parsed.fetchedAt);
      const nowMs = nowFn();
      if (!Number.isFinite(fetchedAt) || fetchedAt <= 0 || nowMs - fetchedAt > persistedMaxAgeMs) return;

      const gem5h = sanitizeStoredBucket(parsed?.gemini?.fiveHour);
      const gemWk = sanitizeStoredBucket(parsed?.gemini?.weekly);
      const gemini = gem5h || gemWk ? { fiveHour: gem5h, weekly: gemWk } : null;
      if (!hasActivePoolBucket(gemini)) return;

      const tp5h = sanitizeStoredBucket(parsed?.thirdParty?.fiveHour);
      const tpWk = sanitizeStoredBucket(parsed?.thirdParty?.weekly);
      const thirdParty = tp5h || tpWk ? { fiveHour: tp5h, weekly: tpWk } : null;

      state.status = "ok";
      state.fetchedAt = Math.floor(fetchedAt);
      state.gemini = gemini;
      state.thirdParty = thirdParty;
      state.stale = false;
      state.lastError = "";
    } catch {}
  }

  function clearPersistedStore() {
    try {
      const store = getExistingRuntimeStore();
      if (!store || typeof store.setMeta !== "function") return;
      store.setMeta(QUOTA_META_KEY, "");
    } catch {}
  }

  function persistToStore() {
    if (!hasActivePoolBucket(state.gemini) || state.fetchedAt <= 0) return;
    try {
      const store = getExistingRuntimeStore();
      if (!store || typeof store.setMeta !== "function") return;
      store.setMeta(
        QUOTA_META_KEY,
        JSON.stringify({
          fetchedAt: state.fetchedAt,
          gemini: state.gemini,
          thirdParty: state.thirdParty
        })
      );
    } catch {}
  }

  function notifyChange(reason) {
    if (typeof onUpdated === "function") {
      try {
        onUpdated(reason);
      } catch {}
    }
  }

  function buildSnapshot() {
    hydrateFromStore();
    if (!safeEnabled()) {
      return {
        available: false,
        status: "disabled",
        refreshing: false,
        fetchedAt: 0,
        stale: false,
        error: "",
        gemini: null,
        thirdParty: null
      };
    }

    const available = hasActivePoolBucket(state.gemini);
    return {
      available,
      status: available ? (state.stale ? "stale" : "ok") : state.status,
      refreshing: Boolean(inFlight),
      fetchedAt: state.fetchedAt,
      stale: available && state.stale,
      error: state.lastError,
      gemini: available ? state.gemini : null,
      thirdParty: available ? state.thirdParty : null
    };
  }

  function buildIslandSnapshot() {
    const snap = buildSnapshot();
    if (!snap.available || !snap.gemini) {
      return {
        available: false,
        refreshing: snap.refreshing,
        fetchedAt: 0,
        stale: false,
        gemini: null
      };
    }
    return {
      available: true,
      refreshing: snap.refreshing,
      fetchedAt: snap.fetchedAt,
      stale: snap.stale,
      gemini: {
        fiveHour: compactBucketForIsland(snap.gemini.fiveHour),
        weekly: compactBucketForIsland(snap.gemini.weekly)
      }
    };
  }

  async function executeFetchOnce() {
    const nowMs = nowFn();
    state.lastAttemptAt = nowMs;

    const resolver = resolveBinaryFn || (() => resolveAgyBinary({ env, platform }));
    const binPath = resolver();
    if (!binPath) {
      state.status = "not_installed";
      state.lastError = "";
      state.authBlocked = false;
      state.authCanRecheckSafely = false;
      state.consecutiveErrors = 0;
      state.consecutiveTimeouts = 0;
      state.stale = hasActivePoolBucket(state.gemini);
      return buildSnapshot();
    }

    const childEnv = buildQuotaExecEnv(env);
    if (typeof activeAuthCheck === "function") {
      let preflight = null;
      try {
        preflight = await activeAuthCheck({ binPath, env: childEnv, timeoutMs });
      } catch {
        preflight = { ok: false, status: "error", reason: "auth_preflight_failed" };
      }
      if (preflight && preflight.ok === false) {
        if (preflight.status === "not_installed") {
          state.status = "not_installed";
          state.lastError = "";
          state.authBlocked = false;
          state.authCanRecheckSafely = false;
          state.consecutiveErrors = 0;
          state.consecutiveTimeouts = 0;
          state.stale = hasActivePoolBucket(state.gemini);
          return buildSnapshot();
        }
        if (preflight.status === "auth_required" || preflight.status === "unavailable") {
          state.status = "unavailable";
          state.lastError = "";
          state.authBlocked = true;
          state.authCanRecheckSafely = Boolean(preflight.supportsLoginStatus);
          state.consecutiveErrors = 0;
          state.consecutiveTimeouts = 0;
          state.gemini = null;
          state.thirdParty = null;
          state.fetchedAt = 0;
          state.stale = false;
          clearPersistedStore();
          return buildSnapshot();
        }
        state.status = "error";
        state.consecutiveErrors += 1;
        if (preflight.isTimeout) state.consecutiveTimeouts += 1;
        state.lastError = preflight.isTimeout ? "timeout" : String(preflight.reason || "auth_preflight_failed").slice(0, 100);
        state.stale = hasActivePoolBucket(state.gemini);
        return buildSnapshot();
      }
    }

    const runner = execFileFn || runQuotaSubprocess;
    const { err, stdout, stderr } = await runner(binPath, ["-p", "/usage", "--output-format", "json"], {
      timeout: timeoutMs,
      maxBuffer: DEFAULT_QUOTA_MAX_BUFFER_BYTES,
      windowsHide: true,
      encoding: "utf8",
      env: childEnv
    });

    const parsed = parseAgyUsageOutput(stdout, { nowMs: nowFn() });
    if (parsed.ok) {
      state.status = "ok";
      state.fetchedAt = parsed.fetchedAt;
      state.gemini = parsed.gemini;
      state.thirdParty = parsed.thirdParty;
      state.stale = false;
      state.lastError = "";
      state.authBlocked = false;
      state.authCanRecheckSafely = false;
      state.consecutiveErrors = 0;
      state.consecutiveTimeouts = 0;
      persistToStore();
      return buildSnapshot();
    }

    const errCode = err && typeof err.code !== "undefined" ? err.code : null;
    const isNotFound = errCode === "ENOENT";
    const isExit2 = errCode === 2 || err?.status === 2;
    const isTimeout = Boolean(err?.killed || errCode === "ETIMEDOUT");
    const rawStdout = typeof stdout === "string" ? stdout.trim() : "";
    const rawStderr = typeof stderr === "string" ? stderr.trim() : "";
    const isAuthFailure = Boolean(
      parsed.authRequired ||
        isAuthRequiredQuotaError(rawStdout) ||
        isAuthRequiredQuotaError(rawStderr)
    );
    const isUnavailable = Boolean(
      isAuthFailure ||
        parsed.status === "unavailable" ||
        isExit2 ||
        isUnavailableQuotaError(rawStdout) ||
        isUnavailableQuotaError(rawStderr)
    );

    if (isNotFound) {
      state.status = "not_installed";
      state.lastError = "";
      state.authBlocked = false;
      state.authCanRecheckSafely = false;
      state.consecutiveErrors = 0;
      state.consecutiveTimeouts = 0;
      state.stale = hasActivePoolBucket(state.gemini);
    } else if (isUnavailable) {
      state.status = "unavailable";
      state.lastError = "";
      state.authBlocked = isAuthFailure;
      // Auth failure surfaced directly from `/usage` (CLI <1.5.28 or revoked token that slipped past
      // `login --status`): latch auto-retries off so background polling never triggers OAuth loops.
      state.authCanRecheckSafely = false;
      state.consecutiveErrors = 0;
      state.consecutiveTimeouts = 0;
      state.gemini = null;
      state.thirdParty = null;
      state.fetchedAt = 0;
      state.stale = false;
      clearPersistedStore();
    } else {
      state.status = "error";
      state.consecutiveErrors += 1;
      if (isTimeout) state.consecutiveTimeouts += 1;
      else state.consecutiveTimeouts = 0;
      state.lastError = isTimeout
        ? "timeout"
        : parsed.error || parsed.reason || (err && err.message ? String(err.message).slice(0, 100) : "fetch_failed");
      state.stale = hasActivePoolBucket(state.gemini);
    }

    return buildSnapshot();
  }

  function refresh({ reason = "manual", force = false } = {}) {
    hydrateFromStore();
    if (!safeEnabled()) {
      return Promise.resolve(buildSnapshot());
    }
    if (!allowInTest && !execFileFn && !authCheckFn && isQuotaTestRuntime(env)) {
      return Promise.resolve(buildSnapshot());
    }
    if (inFlight) {
      return inFlight;
    }

    const nowMs = nowFn();
    const isManual = reason === "manual";
    if (isManual) {
      const canBypassManualCooldown = force || state.status === "idle";
      if (!canBypassManualCooldown && state.lastManualAttemptAt > 0 && nowMs - state.lastManualAttemptAt < manualCooldownMs) {
        return Promise.resolve(buildSnapshot());
      }
      state.lastManualAttemptAt = nowMs;
    } else {
      if (!force && isAutoProbeLatched()) {
        return Promise.resolve(buildSnapshot());
      }
      if (reason === "reset_crossed" && !force && !hasResetBoundaryCrossed(state.gemini, state.fetchedAt, nowMs)) {
        return Promise.resolve(buildSnapshot());
      }
      const requiredGap = computeAutoRequiredGap();
      const refTs = Math.max(state.lastAttemptAt, state.fetchedAt);
      if (!force && refTs > 0 && nowMs - refTs < requiredGap) {
        return Promise.resolve(buildSnapshot());
      }
    }

    let task = null;
    const run = async () => {
      try {
        await executeFetchOnce();
      } catch {
        state.status = "error";
        state.consecutiveErrors += 1;
        state.lastError = "fetch_failed";
        state.stale = hasActivePoolBucket(state.gemini);
      } finally {
        if (inFlight === task) {
          inFlight = null;
        }
      }
      notifyChange(`quota:${reason}`);
      return buildSnapshot();
    };
    task = run();
    inFlight = task;
    notifyChange(`quota:start:${reason}`);
    return task;
  }

  function triggerStartup() {
    if (startupAttempted) return null;
    startupAttempted = true;
    if (!safeEnabled()) return null;
    if (!allowInTest && !execFileFn && !authCheckFn && isQuotaTestRuntime(env)) return null;
    return refresh({ reason: "startup", force: true });
  }

  function maybeTriggerOnActivity(activitySig = "", sourceKey = "default") {
    hydrateFromStore();
    if (!safeEnabled() || inFlight) return false;
    if (!allowInTest && !execFileFn && !authCheckFn && isQuotaTestRuntime(env)) return false;

    const nowMs = nowFn();
    const normalizedSig = typeof activitySig === "string" ? activitySig : "";
    const normalizedSource = typeof sourceKey === "string" && sourceKey.trim() ? sourceKey.trim() : "default";
    const resetCrossed = hasResetBoundaryCrossed(state.gemini, state.fetchedAt, nowMs);

    let activityChanged = false;
    if (normalizedSig) {
      const prevSig = lastActivitySigs.get(normalizedSource) || "";
      if (!prevSig) {
        lastActivitySigs.set(normalizedSource, normalizedSig);
      } else if (normalizedSig !== prevSig) {
        lastActivitySigs.set(normalizedSource, normalizedSig);
        activityChanged = true;
      }
    }

    if (isAutoProbeLatched()) {
      return false;
    }

    if (!activityChanged && !resetCrossed) {
      return false;
    }

    const refTs = Math.max(state.lastAttemptAt, state.fetchedAt);
    const requiredGap = computeAutoRequiredGap();
    if (refTs > 0 && nowMs - refTs < requiredGap) {
      return false;
    }

    void refresh({ reason: resetCrossed ? "reset_crossed" : "activity" });
    return true;
  }

  function reset() {
    hydrated = false;
    inFlight = null;
    startupAttempted = false;
    lastActivitySigs.clear();
    if (typeof activeAuthCheck?.reset === "function") {
      try {
        activeAuthCheck.reset();
      } catch {}
    }
    state.status = "idle";
    state.fetchedAt = 0;
    state.lastAttemptAt = 0;
    state.lastManualAttemptAt = 0;
    state.lastError = "";
    state.stale = false;
    state.authBlocked = false;
    state.authCanRecheckSafely = false;
    state.consecutiveErrors = 0;
    state.consecutiveTimeouts = 0;
    state.gemini = null;
    state.thirdParty = null;
  }

  return {
    getSnapshot: buildSnapshot,
    getIslandQuotaSnapshot: buildIslandSnapshot,
    refresh,
    triggerStartup,
    maybeTriggerOnActivity,
    reset
  };
}
