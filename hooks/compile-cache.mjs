import { battleBranchSessionId } from "../context/lib/conversation-identity.js";
import fs from "node:fs";
import * as nodeModule from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PLUGIN_ROOT = path.resolve(__dirname, "..");
export const DEFAULT_COMPILE_CACHE_KEEP_RECENT = 1;
export const DEFAULT_MAX_COMPILE_CACHE_FILES = 250;
let cachedPluginVersion = null;
let sqliteWarningFilterInstalled = false;
let activeCompileCacheState = null;

/**
 * Suppress Node 22.x `ExperimentalWarning: SQLite is an experimental feature`
 * on stderr so JSON-RPC stdio MCP servers and lifecycle hooks emit strictly 0 bytes
 * of stderr noise across Node 22.x and 24.x. Non-SQLite warnings pass through untouched.
 */
export function suppressSqliteExperimentalWarning() {
  if (sqliteWarningFilterInstalled) return false;
  sqliteWarningFilterInstalled = true;
  try {
    const origEmitWarning = process.emitWarning.bind(process);
    process.emitWarning = (warning, ...args) => {
      const msg = typeof warning === "string" ? warning : String(warning?.message || "");
      const type = typeof args[0] === "string" ? args[0] : (args[0]?.type || warning?.name || "");
      if (/ExperimentalWarning/i.test(String(type)) && /sqlite/i.test(msg)) {
        return;
      }
      return origEmitWarning(warning, ...args);
    };
    return true;
  } catch {
    return false;
  }
}

// Install SQLite ExperimentalWarning filter immediately upon module evaluation so
// static ESM entrypoints importing compile-cache.mjs before store.js stay 0-byte stderr on Node 22.x.
suppressSqliteExperimentalWarning();

function readCompileCacheConfigOverrides() {
  try {
    const cfgPath =
      typeof process.env.AGY_DART_CONFIG_PATH === "string" && process.env.AGY_DART_CONFIG_PATH.trim()
        ? path.resolve(process.env.AGY_DART_CONFIG_PATH.trim())
        : path.join(os.homedir(), ".agy-dart", "config.json");
    if (!fs.existsSync(cfgPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8").replace(/^\uFEFF/, ""));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function readPluginVersion(pluginRoot = null) {
  const targetRoot =
    typeof pluginRoot === "string" && pluginRoot.trim()
      ? path.resolve(pluginRoot.trim())
      : DEFAULT_PLUGIN_ROOT;
  const isDefaultRoot =
    process.platform === "win32"
      ? targetRoot.toLowerCase() === DEFAULT_PLUGIN_ROOT.toLowerCase()
      : targetRoot === DEFAULT_PLUGIN_ROOT;
  if (isDefaultRoot && cachedPluginVersion) return cachedPluginVersion;
  for (const manifestName of ["package.json", "plugin.json"]) {
    try {
      const pkgPath = path.join(targetRoot, manifestName);
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (pkg && typeof pkg.version === "string" && pkg.version.trim()) {
        const ver = pkg.version.trim();
        if (isDefaultRoot) cachedPluginVersion = ver;
        return ver;
      }
    } catch {}
  }
  if (isDefaultRoot) cachedPluginVersion = "1.6.0";
  return "1.6.0";
}

function resolveCanonicalPathForCompare(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return "";
  const resolved = path.resolve(rawPath);
  const realFn = fs.realpathSync?.native || fs.realpathSync;
  let real = resolved;
  try {
    real = realFn(resolved);
  } catch {
    let cur = path.dirname(resolved);
    const tail = [path.basename(resolved)];
    for (let i = 0; i < 12 && cur; i += 1) {
      try {
        const realCur = realFn(cur);
        real = path.join(realCur, ...tail.reverse());
        break;
      } catch {
        const parent = path.dirname(cur);
        if (!parent || parent === cur) break;
        tail.push(path.basename(cur));
        cur = parent;
      }
    }
  }
  return process.platform === "win32" ? real.toLowerCase() : real;
}

function isInsideOsTempDir(targetPath) {
  if (!targetPath || typeof targetPath !== "string") return false;
  try {
    const tmpRaw = os.tmpdir();
    if (!tmpRaw) return false;
    const tmpNorm = resolveCanonicalPathForCompare(tmpRaw);
    const candNorm = resolveCanonicalPathForCompare(targetPath);
    if (!tmpNorm || !candNorm) return false;
    if (candNorm === tmpNorm) return true;
    const rel = path.relative(tmpNorm, candNorm);
    return (
      Boolean(rel) &&
      rel !== ".." &&
      !rel.startsWith(`..${path.sep}`) &&
      !rel.startsWith("../") &&
      !path.isAbsolute(rel)
    );
  } catch {
    return false;
  }
}

function countCacheFilesUpTo(dirPath, limit, depth = 0) {
  if (depth > 3 || limit < 0) return 0;
  let count = 0;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      count += countCacheFilesUpTo(path.join(dirPath, entry.name), limit - count, depth + 1);
    } else {
      count += 1;
    }
    if (count > limit) return count;
  }
  return count;
}

/**
 * Sanitize a cache version tag to a single safe path segment containing only [A-Za-z0-9._-].
 * Prevents path traversal (".", "..", separators) and falls back to "default".
 */
export function sanitizeCacheTag(raw) {
  const cleaned = String(raw ?? "")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .replace(/\.{2,}/g, ".")
    .replace(/^\.+|\.+$/g, "");
  return cleaned || "default";
}

function isSubPath(rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath);
  return Boolean(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !rel.startsWith("../") && !path.isAbsolute(rel);
}

/**
 * Best-effort pruning of stale versioned compile-cache directories.
 * Always retains `activeTag` plus up to `keepRecent - 1` most recently modified sibling directories.
 */
export function pruneStaleCompileCaches(rootDir, activeTag, keepRecent = DEFAULT_COMPILE_CACHE_KEEP_RECENT) {
  const removed = [];
  const kept = [];
  try {
    if (!rootDir || !fs.existsSync(rootDir)) {
      return { removed, kept };
    }
    const safeActive = sanitizeCacheTag(activeTag);
    const activeCompare = process.platform === "win32" ? safeActive.toLowerCase() : safeActive;
    const keepTotal = Math.max(
      1,
      Number.isFinite(keepRecent) ? Math.trunc(keepRecent) : DEFAULT_COMPILE_CACHE_KEEP_RECENT
    );
    const resolvedRoot = path.resolve(rootDir);
    const entries = fs.readdirSync(resolvedRoot, { withFileTypes: true });
    const others = [];
    let activePresent = false;

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const entryCompare = process.platform === "win32" ? entry.name.toLowerCase() : entry.name;
      if (entryCompare === activeCompare) {
        activePresent = true;
        kept.push(entry.name);
        continue;
      }
      const fullPath = path.resolve(resolvedRoot, entry.name);
      if (!isSubPath(resolvedRoot, fullPath)) continue;
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(fullPath).mtimeMs || 0;
      } catch {}
      others.push({ name: entry.name, fullPath, mtimeMs });
    }

    others.sort((a, b) => {
      if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
      return b.name.localeCompare(a.name, undefined, { numeric: true });
    });

    const keepOthers = Math.max(0, keepTotal - (activePresent ? 1 : 0));
    for (let i = 0; i < others.length; i++) {
      const item = others[i];
      if (i < keepOthers) {
        kept.push(item.name);
      } else {
        try {
          fs.rmSync(item.fullPath, { recursive: true, force: true });
          removed.push(item.name);
        } catch {}
      }
    }
  } catch {
    // Fail-open: never disturb hook execution
  }
  return { removed, kept };
}

/**
 * Enable Node.js versioned V8 compile cache (Node >= 22.8 / 24+; silent no-op on 22.0-22.7).
 * Strictly fail-open and silent on stdout/stderr so hook JSON protocol is never corrupted.
 * Auto-skips inside `node --test` (`NODE_TEST_CONTEXT`) or temp plugin/script directories unless
 * `AGY_DART_COMPILE_CACHE_DIR` (or explicit `options.rootDir`) is provided.
 */
export function enableVersionedCompileCache(options = {}) {
  suppressSqliteExperimentalWarning();
  try {
    const opts = options && typeof options === "object" ? options : {};
    const rawDisable = String(process.env.AGY_DART_DISABLE_COMPILE_CACHE ?? "").trim().toLowerCase();
    if (rawDisable === "1" || rawDisable === "true" || rawDisable === "yes" || rawDisable === "on") {
      return { enabled: false, reason: "disabled", cacheDir: null, tag: null };
    }

    const envDir =
      typeof process.env.AGY_DART_COMPILE_CACHE_DIR === "string"
        ? process.env.AGY_DART_COMPILE_CACHE_DIR.trim()
        : "";
    const explicitRootOpt =
      typeof opts.rootDir === "string" && opts.rootDir.trim() ? opts.rootDir.trim() : "";
    const hasExplicitCacheDir = Boolean(envDir || explicitRootOpt);

    if (!hasExplicitCacheDir && process.env.NODE_TEST_CONTEXT) {
      return { enabled: false, reason: "test_context", cacheDir: null, tag: null };
    }

    const hasCustomEnableFn = opts.enableCompileCache !== undefined;
    const hasCustomMaxFiles = opts.maxFiles !== undefined;

    // Immediate 0-ms idempotent no-op for repeated calls in the same process
    // (e.g. hook-bootstrap.mjs -> hook entrypoint main()).
    if (activeCompileCacheState && !hasCustomEnableFn && !hasCustomMaxFiles) {
      const noOverrideArgs =
        !explicitRootOpt &&
        opts.pluginRoot === undefined &&
        opts.scriptPath === undefined &&
        opts.tag === undefined &&
        opts.version === undefined;
      if (noOverrideArgs && activeCompileCacheState.usedDefaultRoot && activeCompileCacheState.envDir === envDir) {
        return {
          enabled: true,
          cacheDir: activeCompileCacheState.cacheDir,
          tag: activeCompileCacheState.tag,
          created: false,
          alreadyEnabled: true,
          status: activeCompileCacheState.status
        };
      }
      const reqPluginRoot =
        typeof opts.pluginRoot === "string" && opts.pluginRoot.trim()
          ? path.resolve(opts.pluginRoot.trim())
          : DEFAULT_PLUGIN_ROOT;
      const pluginMatches =
        opts.pluginRoot === undefined ||
        (process.platform === "win32"
          ? reqPluginRoot.toLowerCase() === activeCompileCacheState.pluginRoot.toLowerCase()
          : reqPluginRoot === activeCompileCacheState.pluginRoot);
      const reqRoot = explicitRootOpt ? path.resolve(explicitRootOpt) : null;
      const rootMatches =
        reqRoot !== null
          ? reqRoot === activeCompileCacheState.rootDir
          : activeCompileCacheState.usedDefaultRoot && activeCompileCacheState.envDir === envDir;
      const reqTagRaw =
        opts.tag !== undefined
          ? opts.tag
          : typeof opts.version === "string" && opts.version.trim()
            ? opts.version.trim()
            : null;
      const reqTag = reqTagRaw !== null ? sanitizeCacheTag(reqTagRaw) : null;
      const tagMatches = reqTag === null || reqTag === activeCompileCacheState.tag;
      if (pluginMatches && opts.scriptPath === undefined && rootMatches && tagMatches) {
        return {
          enabled: true,
          cacheDir: activeCompileCacheState.cacheDir,
          tag: activeCompileCacheState.tag,
          created: false,
          alreadyEnabled: true,
          status: activeCompileCacheState.status
        };
      }
    }

    const resolvedPluginRoot =
      typeof opts.pluginRoot === "string" && opts.pluginRoot.trim()
        ? path.resolve(opts.pluginRoot.trim())
        : DEFAULT_PLUGIN_ROOT;

    if (!hasExplicitCacheDir) {
      const callerScript =
        typeof opts.scriptPath === "string" && opts.scriptPath.trim()
          ? opts.scriptPath.trim()
          : typeof process.argv[1] === "string" && process.argv[1].trim()
            ? process.argv[1].trim()
            : "";
      if (isInsideOsTempDir(resolvedPluginRoot) || (callerScript && isInsideOsTempDir(callerScript))) {
        return { enabled: false, reason: "temp_dir", cacheDir: null, tag: null };
      }
    }

    const envExplicitEnable = rawDisable === "0" || rawDisable === "false" || rawDisable === "no" || rawDisable === "off";
    const fileCfg = explicitRootOpt ? {} : readCompileCacheConfigOverrides();
    if (!envExplicitEnable && fileCfg.compileCache === false) {
      return { enabled: false, reason: "disabled", cacheDir: null, tag: null };
    }

    const enableFn = hasCustomEnableFn ? opts.enableCompileCache : nodeModule?.enableCompileCache;
    if (typeof enableFn !== "function") {
      return { enabled: false, reason: "unsupported", cacheDir: null, tag: null };
    }

    const cfgDir =
      typeof fileCfg.compileCacheDir === "string" && fileCfg.compileCacheDir.trim()
        ? fileCfg.compileCacheDir.trim()
        : "";
    const rootDir = path.resolve(
      explicitRootOpt || envDir || cfgDir || path.join(os.homedir(), ".agy-dart", "compile-cache")
    );
    const rawTag =
      opts.tag !== undefined
        ? opts.tag
        : typeof opts.version === "string" && opts.version.trim()
          ? opts.version.trim()
          : readPluginVersion(resolvedPluginRoot);
    const activeTag = sanitizeCacheTag(rawTag);
    const keepRecent = opts.keepRecent !== undefined ? opts.keepRecent : DEFAULT_COMPILE_CACHE_KEEP_RECENT;
    const maxFilesRaw = opts.maxFiles !== undefined ? Number(opts.maxFiles) : DEFAULT_MAX_COMPILE_CACHE_FILES;
    const maxFiles =
      Number.isFinite(maxFilesRaw) && maxFilesRaw > 0 ? Math.trunc(maxFilesRaw) : DEFAULT_MAX_COMPILE_CACHE_FILES;
    const cacheDir = path.resolve(rootDir, activeTag);

    if (!isSubPath(rootDir, cacheDir)) {
      return { enabled: false, reason: "invalid_path", cacheDir: null, tag: activeTag };
    }

    const isNewDir = !fs.existsSync(cacheDir);
    let reset = false;
    if (isNewDir) {
      fs.mkdirSync(cacheDir, { recursive: true });
      pruneStaleCompileCaches(rootDir, activeTag, keepRecent);
    } else if (countCacheFilesUpTo(cacheDir, maxFiles) > maxFiles) {
      try {
        fs.rmSync(cacheDir, { recursive: true, force: true });
        fs.mkdirSync(cacheDir, { recursive: true });
        reset = true;
      } catch {
        // Fail-open: never disturb hook execution
      }
    }

    const result = enableFn(cacheDir);
    const status = result?.status ?? null;
    if (!hasCustomEnableFn) {
      activeCompileCacheState = {
        rootDir,
        cacheDir,
        tag: activeTag,
        envDir,
        pluginRoot: resolvedPluginRoot,
        usedDefaultRoot: !explicitRootOpt,
        status
      };
    }
    return {
      enabled: true,
      cacheDir,
      tag: activeTag,
      created: isNewDir,
      ...(reset ? { reset: true } : {}),
      status
    };
  } catch {
    return { enabled: false, reason: "error", cacheDir: null, tag: null };
  }
}

export function readStdin(timeoutMs = 1500) {
  return new Promise((resolve) => {
    let data = "";
    let settled = false;
    const onData = (chunk) => {
      data += chunk;
    };
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", done);
      process.stdin.off("error", done);
      try {
        process.stdin.pause();
        process.stdin.unref?.();
      } catch {}
      resolve(data);
    };
    const timer = setTimeout(done, timeoutMs);
    timer.unref();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", onData);
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}

export function parseHookPayload(rawInput) {
  if (!rawInput) return null;
  if (typeof rawInput === "object") return rawInput;
  try {
    const parsed = JSON.parse(rawInput);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function isSameFilePath(a, b) {
  if (!a || !b) return false;
  const norm = (p) => {
    const resolved = path.resolve(String(p));
    let real = resolved;
    try {
      real = fs.realpathSync(resolved);
    } catch {}
    return process.platform === "win32" ? real.toLowerCase() : real;
  };
  return norm(a) === norm(b);
}

export function resolveSessionId(payload = {}, env = process.env) {
  const p = payload && typeof payload === "object" ? payload : {};
  const battleId = battleBranchSessionId(p, resolveDirectConversationId(p, env), env);
  if (battleId) return battleId;
  return (
    p.rootConversationId ||
    p.root_conversation_id ||
    p.common?.rootConversationId ||
    p.common?.root_conversation_id ||
    p.parentConversationId ||
    p.parent_conversation_id ||
    p.common?.parentConversationId ||
    p.common?.parent_conversation_id ||
    p.conversationId ||
    p.conversation_id ||
    p.common?.conversationId ||
    p.common?.conversation_id ||
    p.sessionId ||
    p.session_id ||
    env?.ANTIGRAVITY_ROOT_CONVERSATION_ID ||
    env?.ANTIGRAVITY_PARENT_CONVERSATION_ID ||
    env?.ANTIGRAVITY_CONVERSATION_ID ||
    "default"
  );
}

export function resolveDirectConversationId(payload = {}, env = process.env) {
  const p = payload && typeof payload === "object" ? payload : {};
  return (
    p.conversationId ||
    p.conversation_id ||
    p.common?.conversationId ||
    p.common?.conversation_id ||
    p.sessionId ||
    p.session_id ||
    env?.ANTIGRAVITY_CONVERSATION_ID ||
    "default"
  );
}
