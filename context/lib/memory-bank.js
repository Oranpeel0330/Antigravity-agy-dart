/**
 * agy-dart Cross-Window Zero-LLM Markdown Memory Bank (clean-room MIT implementation).
 *
 * Architectural design:
 *  - Zero external LLM calls: distills structured ledgers (session checkpoints, verification
 *    pass/fail root causes, approved plan/walkthrough headers & task progress) into plain-text
 *    Markdown (`MEMORY.md` minimal index + `topics/<topic>.md`).
 *  - Concurrency safety: exclusive `.memory.lock` (O_CREAT|O_EXCL + bounded Atomics.wait retry +
 *    stale-lock `.reclaim` recovery) paired with per-file revision CAS (`rev:N` + SHA-256) and
 *    atomic temp-file fsync+rename so concurrent windows or `/swarm` workers never overwrite each other.
 *  - Mandatory secret redaction: every persisted and FTS5-indexed byte passes through
 *    `redactSecrets(text, { force: true })` and `detectSensitiveFile` guards.
 *  - Zero Turn-0 overhead: never injects text into `SessionStart`; incrementally indexes changed
 *    Markdown files into existing SQLite FTS5 (`kind = 'memory'`) for on-demand `ctx_search`.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  isSafeConversationId,
  resolveConversationBrainDir,
  resolveConversationOwnedFile
} from "./cache/transcript-locator.js";
import { getEffectiveConfig } from "./config.js";
import { detectSensitiveFile, redactSecrets } from "./security.js";
import { sha256Hex, truncateUtf8Safe } from "./stable-json.js";

export const MEMORY_SOURCE_PREFIX = "mem:";
export const MEMORY_SESSION_PREFIX = "memory:";
export const MEMORY_INDEX_FILENAME = "MEMORY.md";
export const MEMORY_TOPICS_DIRNAME = "topics";
export const MEMORY_LOCK_FILENAME = ".memory.lock";
const MEMORY_RECLAIM_LOCK_FILENAME = ".memory.lock.reclaim.lock";
const RECLAIM_LOCK_STALE_MS = 5000;
const HEADER_OVERHEAD_BYTES = 180;
export const MAX_SYNC_TOPIC_FILES = 64;
export const MAX_SYNC_FILE_BYTES = 256 * 1024;
export const DEFAULT_MAX_INDEX_LINES = 200;
export const DEFAULT_MAX_TOPIC_BYTES = 32768;
export const DEFAULT_LOCK_TIMEOUT_MS = 2500;
export const HOOK_LOCK_TIMEOUT_MS = 400;
export const DEFAULT_STALE_LOCK_MS = 15000;
export const STALE_PID_GRACE_MS = 2000;

const VALID_TOPIC_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const MEMORY_HEADER_RE =
  /^<!--\s*agy-dart-memory\s+rev:(\d+)\s+sha256:([0-9a-f]{12})\s+updated:([^\s>]+)(?:\s+workspace:([^\s>]+))?\s*-->\r?\n?/;
const ENTRY_FP_RE = /<!--\s*entry:([0-9a-f]{12})\s*-->/g;
const MAX_BRAIN_MD_READ_BYTES = 24 * 1024;
const AUTO_SECTION_MARKER = "## Auto-Distilled Entries";
const RESERVED_CONV_IDS = new Set([
  "",
  "default",
  "all",
  "lifetime",
  "app",
  "__unbound__",
  "unknown",
  "none",
  "null",
  "undefined"
]);

const TOPIC_DESCRIPTIONS = Object.freeze({
  decisions: "Approved plans, architecture choices & walkthrough conclusions",
  pitfalls: "Verification failures, error anchors & stall diagnostics",
  sessions: "Session milestones, modified files & verification verdicts"
});

const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSyncMs(ms) {
  const safe = Number.isFinite(ms) && ms > 0 ? Math.min(500, Math.floor(ms)) : 0;
  if (safe <= 0) return;
  try {
    Atomics.wait(SLEEP_BUF, 0, 0, safe);
  } catch {}
}

function isUncPath(p) {
  return typeof p === "string" && /^[\\/]{2}/.test(p.trim());
}

function isFilesystemRoot(absPath) {
  const resolved = path.resolve(absPath);
  const root = path.parse(resolved).root;
  if (!root) return false;
  return process.platform === "win32"
    ? resolved.toLowerCase() === root.toLowerCase()
    : resolved === root;
}

function isPathInsideOrEqual(candidatePath, rootPath) {
  const normCand = process.platform === "win32" ? path.resolve(candidatePath).toLowerCase() : path.resolve(candidatePath);
  const normRoot = process.platform === "win32" ? path.resolve(rootPath).toLowerCase() : path.resolve(rootPath);
  const rel = path.relative(normRoot, normCand);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !rel.startsWith("../") && !path.isAbsolute(rel))
  );
}

function resolveCanonicalIfExists(p) {
  const resolved = path.resolve(p);
  try {
    const real =
      typeof fs.realpathSync.native === "function"
        ? fs.realpathSync.native(resolved)
        : fs.realpathSync(resolved);
    if (process.platform === "win32") {
      const m = real.match(/^\\\\\?\\([a-zA-Z]:\\.*)$/);
      if (m) return m[1];
    }
    return real;
  } catch {
    return resolved;
  }
}

function isUnsafeBroadDir(dirPath, homeDir = os.homedir()) {
  if (!dirPath || typeof dirPath !== "string") return true;
  if (dirPath.includes("\0") || isUncPath(dirPath)) return true;
  const resolved = path.resolve(dirPath);
  if (isUncPath(resolved) || isFilesystemRoot(resolved)) return true;
  const realResolved = resolveCanonicalIfExists(resolved);
  if (isUncPath(realResolved) || isFilesystemRoot(realResolved)) return true;
  const resolvedHome = path.resolve(homeDir);
  const realHome = resolveCanonicalIfExists(resolvedHome);
  return (
    isPathInsideOrEqual(resolvedHome, resolved) ||
    isPathInsideOrEqual(realHome, resolved) ||
    isPathInsideOrEqual(resolvedHome, realResolved) ||
    isPathInsideOrEqual(realHome, realResolved)
  );
}

function sanitizeSlug(raw, fallback = "workspace") {
  const clean = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 32);
  return clean || fallback;
}

export function sanitizeTopicSlug(raw) {
  const clean = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/\.md$/i, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 48);
  return VALID_TOPIC_SLUG_RE.test(clean) ? clean : "";
}

function flattenLine(val, maxBytes = 180) {
  if (typeof val !== "string") return "";
  const cleaned = val
    .replace(/[\r\n\t\x00-\x1f\x7f-\x9f]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!cleaned) return "";
  const redacted = redactSecrets(cleaned, { force: true }).text;
  return truncateUtf8Safe(redacted, maxBytes).trim();
}

function wrapInlineCode(text) {
  const s = String(text || "");
  if (!s) return "``";
  let maxRun = 0;
  let run = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "`") {
      run += 1;
      if (run > maxRun) maxRun = run;
    } else {
      run = 0;
    }
  }
  const fence = "`".repeat(maxRun + 1);
  const pad = s.startsWith("`") || s.endsWith("`") ? " " : "";
  return `${fence}${pad}${s}${pad}${fence}`;
}

export function normalizeWorkspaceIdentity(workspaceDir, { homeDir = os.homedir() } = {}) {
  if (typeof workspaceDir !== "string" || !workspaceDir.trim()) return null;
  let trimmed = workspaceDir.trim();
  if (/^file:\/\//i.test(trimmed)) {
    try {
      trimmed = fileURLToPath(trimmed);
    } catch {
      return null;
    }
  }
  if (!trimmed || trimmed.includes("\0") || isUncPath(trimmed)) return null;
  const abs = path.resolve(trimmed);
  if (isUnsafeBroadDir(abs, homeDir)) return null;
  const canonicalPath = resolveCanonicalIfExists(abs);
  if (isUnsafeBroadDir(canonicalPath, homeDir)) return null;
  const hashInput = process.platform === "win32" ? canonicalPath.toLowerCase() : canonicalPath;
  const hash12 = sha256Hex(hashInput).slice(0, 12);
  const baseName = path.basename(canonicalPath) || "workspace";
  const slug = sanitizeSlug(baseName, "workspace");
  return {
    canonicalPath,
    hash12,
    slug,
    memorySessionId: `${MEMORY_SESSION_PREFIX}${hash12}`,
    sourcePrefix: `${MEMORY_SOURCE_PREFIX}${hash12}:`
  };
}

function hasSymlinkAtPath(targetPath) {
  try {
    const st = fs.lstatSync(targetPath);
    return st.isSymbolicLink();
  } catch {
    return false;
  }
}

function hasSymlinkInPathChain(targetPath, stopAncestor = "") {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedStop = stopAncestor ? path.resolve(stopAncestor) : path.parse(resolvedTarget).root;
  if (!isPathInsideOrEqual(resolvedTarget, resolvedStop)) {
    return hasSymlinkAtPath(resolvedTarget);
  }
  const rel = path.relative(resolvedStop, resolvedTarget);
  const segments = rel ? rel.split(path.sep).filter(Boolean) : [];
  let cursor = resolvedStop;
  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    try {
      const st = fs.lstatSync(cursor);
      if (st.isSymbolicLink()) return true;
    } catch (err) {
      if (err?.code === "ENOENT") break;
      return true;
    }
  }
  return false;
}

function resolveDeepestExistingCanonical(targetPath) {
  let cursor = path.resolve(targetPath);
  const tail = [];
  while (true) {
    try {
      fs.lstatSync(cursor);
      const realBase = resolveCanonicalIfExists(cursor);
      return tail.length > 0 ? path.join(realBase, ...tail.reverse()) : realBase;
    } catch (err) {
      if (err?.code !== "ENOENT") return path.resolve(targetPath);
      const parent = path.dirname(cursor);
      if (parent === cursor) return path.resolve(targetPath);
      tail.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

function ensureSafeChildInRoot(memoryRoot, targetPath) {
  if (!memoryRoot || !targetPath) return false;
  const resolvedRoot = path.resolve(memoryRoot);
  const resolvedTarget = path.resolve(targetPath);
  if (!isPathInsideOrEqual(resolvedTarget, resolvedRoot)) return false;
  if (hasSymlinkAtPath(resolvedRoot) || hasSymlinkAtPath(resolvedTarget)) return false;

  const rel = path.relative(resolvedRoot, resolvedTarget);
  const segments = rel ? rel.split(path.sep).filter(Boolean) : [];
  let cursor = resolvedRoot;
  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    if (hasSymlinkAtPath(cursor)) return false;
  }

  try {
    if (fs.existsSync(resolvedRoot) && fs.existsSync(resolvedTarget)) {
      const realRoot = resolveCanonicalIfExists(resolvedRoot);
      const realTarget = resolveCanonicalIfExists(resolvedTarget);
      if (!isPathInsideOrEqual(realTarget, realRoot)) return false;
    }
  } catch {
    return false;
  }
  return true;
}

/**
 * Resolve the per-workspace (or explicitly shared) Markdown memory root directory.
 */
export function resolveMemoryRoot(workspaceDir, cfg = null, options = {}) {
  const effectiveCfg = cfg || getEffectiveConfig();
  const homeDir = typeof options.homeDir === "string" && options.homeDir.trim() ? path.resolve(options.homeDir) : os.homedir();
  const ws = normalizeWorkspaceIdentity(workspaceDir, { homeDir });
  if (!ws) return null;

  const rawDir =
    typeof options.memoryDir === "string" && options.memoryDir.trim()
      ? options.memoryDir.trim()
      : typeof effectiveCfg?.memoryDir === "string" && effectiveCfg.memoryDir.trim()
        ? effectiveCfg.memoryDir.trim()
        : "";

  let memoryRoot = "";
  let isCustomDir = false;
  if (rawDir) {
    if (rawDir.includes("\0") || isUncPath(rawDir)) return null;
    let expanded = rawDir;
    let expandedFromHome = false;
    if (expanded === "~") {
      return null; // Never allow home directory itself
    } else if (expanded.startsWith("~/") || expanded.startsWith("~\\")) {
      expanded = path.join(homeDir, expanded.slice(2));
      expandedFromHome = true;
    }
    if (path.isAbsolute(expanded)) {
      memoryRoot = path.resolve(expanded);
      if (expandedFromHome && hasSymlinkInPathChain(memoryRoot, homeDir)) return null;
      if (hasSymlinkAtPath(memoryRoot)) return null;
      const canonRoot = resolveDeepestExistingCanonical(memoryRoot);
      if (isUnsafeBroadDir(canonRoot, homeDir)) return null;
      if (detectSensitiveFile(canonRoot).sensitive) return null;
    } else {
      memoryRoot = path.resolve(ws.canonicalPath, expanded);
      if (!isPathInsideOrEqual(memoryRoot, ws.canonicalPath)) {
        return null; // Reject relative path traversal outside workspace
      }
      if (hasSymlinkInPathChain(memoryRoot, ws.canonicalPath)) {
        return null; // Reject any symlink segment inside workspace-relative memoryDir
      }
      const canonRoot = resolveDeepestExistingCanonical(memoryRoot);
      if (!isPathInsideOrEqual(canonRoot, ws.canonicalPath)) {
        return null; // Reject canonical escape outside workspace
      }
      if (detectSensitiveFile(canonRoot).sensitive) return null;
    }
    if (isUnsafeBroadDir(memoryRoot, homeDir)) return null;
    if (detectSensitiveFile(memoryRoot).sensitive) return null;
    if (hasSymlinkAtPath(memoryRoot)) return null;
    isCustomDir = true;
  } else {
    memoryRoot = path.join(homeDir, ".agy-dart", "memory", `${ws.slug}-${ws.hash12}`);
    if (hasSymlinkInPathChain(memoryRoot, homeDir)) return null;
    if (hasSymlinkAtPath(memoryRoot)) return null;
  }

  return {
    memoryRoot,
    indexPath: path.join(memoryRoot, MEMORY_INDEX_FILENAME),
    topicsDir: path.join(memoryRoot, MEMORY_TOPICS_DIRNAME),
    lockPath: path.join(memoryRoot, MEMORY_LOCK_FILENAME),
    workspacePath: ws.canonicalPath,
    workspaceHash: ws.hash12,
    workspaceSlug: ws.slug,
    memorySessionId: ws.memorySessionId,
    sourcePrefix: ws.sourcePrefix,
    isCustomDir
  };
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code !== "ESRCH";
  }
}

function isWinTransientLockError(err) {
  return (
    process.platform === "win32" &&
    (err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "EACCES")
  );
}

function unlinkWithWinRetrySync(filePath, maxRetries = 5) {
  for (let i = 0; i <= maxRetries; i++) {
    try {
      fs.unlinkSync(filePath);
      return true;
    } catch (err) {
      if (err?.code === "ENOENT") return true;
      if (!isWinTransientLockError(err) || i === maxRetries) return false;
      sleepSyncMs(8 * (i + 1));
    }
  }
  return false;
}

function readLockSnapshot(lockPath) {
  const st = fs.lstatSync(lockPath);
  if (st.isSymbolicLink()) return { isSymlink: true, st };
  let ownerPid = 0;
  let ownerToken = "";
  let acquiredAt = st.mtimeMs || 0;
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    if (parsed && typeof parsed === "object") {
      if (Number.isInteger(parsed.pid) && parsed.pid > 0) ownerPid = parsed.pid;
      if (typeof parsed.token === "string" && parsed.token) ownerToken = parsed.token;
      if (Number.isFinite(parsed.acquiredAt) && parsed.acquiredAt > 0) acquiredAt = parsed.acquiredAt;
    }
  } catch {}
  return {
    isSymlink: false,
    st,
    ino: st.ino,
    mtimeMs: st.mtimeMs,
    ownerPid,
    ownerToken,
    acquiredAt
  };
}

function tryAcquireReclaimGuard(reclaimGuardPath, now, token) {
  for (let i = 0; i < 2; i++) {
    try {
      const fd = fs.openSync(reclaimGuardPath, "wx", 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, acquiredAt: now }), "utf8");
      } finally {
        try {
          fs.closeSync(fd);
        } catch {}
      }
      return true;
    } catch (err) {
      if (err?.code !== "EEXIST") return false;
      try {
        const gSt = fs.lstatSync(reclaimGuardPath);
        if (gSt.isSymbolicLink()) return false;
        if (Math.max(0, now - (gSt.mtimeMs || 0)) >= RECLAIM_LOCK_STALE_MS) {
          unlinkWithWinRetrySync(reclaimGuardPath, 2);
          continue;
        }
      } catch {}
      return false;
    }
  }
  return false;
}

/**
 * Acquire an exclusive advisory lockfile inside `memoryRoot` with bounded retry & atomic stale-lock recovery.
 */
export function acquireMemoryLock(
  memoryRoot,
  {
    timeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
    staleLockMs = DEFAULT_STALE_LOCK_MS,
    stalePidGraceMs = STALE_PID_GRACE_MS,
    nowFn = Date.now,
    isPidAliveFn = isPidAlive
  } = {}
) {
  if (!memoryRoot || typeof memoryRoot !== "string") return null;
  const resolvedRoot = path.resolve(memoryRoot);
  if (hasSymlinkAtPath(resolvedRoot)) return null;
  try {
    fs.mkdirSync(resolvedRoot, { recursive: true });
  } catch {
    return null;
  }
  const lockPath = path.join(resolvedRoot, MEMORY_LOCK_FILENAME);
  if (!ensureSafeChildInRoot(resolvedRoot, lockPath)) return null;
  const reclaimGuardPath = path.join(resolvedRoot, MEMORY_RECLAIM_LOCK_FILENAME);

  const token = randomBytes(12).toString("hex");
  const safeTimeout = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? Math.floor(timeoutMs) : DEFAULT_LOCK_TIMEOUT_MS;
  const safeStale = Number.isFinite(staleLockMs) && staleLockMs > 0 ? Math.floor(staleLockMs) : DEFAULT_STALE_LOCK_MS;
  const safePidGrace =
    Number.isFinite(stalePidGraceMs) && stalePidGraceMs >= 0 ? Math.floor(stalePidGraceMs) : STALE_PID_GRACE_MS;
  const deadline = nowFn() + safeTimeout;

  let attempt = 0;
  while (true) {
    const now = nowFn();
    let transientOpenErr = false;
    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      let wrotePayload = false;
      try {
        const payload = JSON.stringify({
          pid: process.pid,
          token,
          acquiredAt: now
        });
        fs.writeFileSync(fd, payload, "utf8");
        try {
          fs.fsyncSync(fd);
        } catch {}
        wrotePayload = true;
      } finally {
        try {
          fs.closeSync(fd);
        } catch {}
        if (!wrotePayload) {
          unlinkWithWinRetrySync(lockPath, 3);
        }
      }
      if (!wrotePayload) {
        return null;
      }
      let released = false;
      return {
        lockPath,
        token,
        acquiredAt: now,
        release() {
          if (released) return;
          released = true;
          try {
            const snap = readLockSnapshot(lockPath);
            if (!snap.isSymlink && snap.ownerToken === token) {
              unlinkWithWinRetrySync(lockPath, 5);
            }
          } catch {}
        }
      };
    } catch (err) {
      if (err?.code === "EEXIST") {
        // Proceed to stale check below
      } else if (isWinTransientLockError(err)) {
        transientOpenErr = true;
      } else {
        return null;
      }
    }

    // Check if existing lock is stale or held by a dead PID (serialized behind reclaim guard to avoid stealing a live lock)
    let reclaimed = false;
    if (!transientOpenErr) {
      try {
        const snap = readLockSnapshot(lockPath);
        if (snap.isSymlink) {
          return null;
        }
        const ageMs = Math.max(0, now - snap.acquiredAt);
        const isExpired = ageMs >= safeStale;
        const isDeadOwner =
          snap.ownerPid > 0 &&
          snap.ownerPid !== process.pid &&
          ageMs >= safePidGrace &&
          !isPidAliveFn(snap.ownerPid);
        if (isExpired || isDeadOwner) {
          if (tryAcquireReclaimGuard(reclaimGuardPath, now, token)) {
            try {
              const verifyNow = nowFn();
              const cur = readLockSnapshot(lockPath);
              if (!cur.isSymlink) {
                const sameIdentity = snap.ownerToken
                  ? cur.ownerToken === snap.ownerToken
                  : !cur.ownerToken && cur.ino === snap.ino && cur.mtimeMs === snap.mtimeMs;
                const curAgeMs = Math.max(0, verifyNow - cur.acquiredAt);
                const stillExpired = curAgeMs >= safeStale;
                const stillDead =
                  cur.ownerPid > 0 &&
                  cur.ownerPid !== process.pid &&
                  curAgeMs >= safePidGrace &&
                  !isPidAliveFn(cur.ownerPid);
                if (sameIdentity && (stillExpired || stillDead)) {
                  const reclaimPath = path.join(resolvedRoot, `${MEMORY_LOCK_FILENAME}.reclaim.${token}`);
                  try {
                    fs.renameSync(lockPath, reclaimPath);
                    reclaimed = true;
                    unlinkWithWinRetrySync(reclaimPath, 3);
                  } catch {
                    // Another process released concurrently
                  }
                }
              }
            } catch (verifyErr) {
              if (verifyErr?.code === "ENOENT") {
                reclaimed = true;
              }
            } finally {
              unlinkWithWinRetrySync(reclaimGuardPath, 3);
            }
          }
        }
      } catch (statErr) {
        if (statErr?.code === "ENOENT") {
          reclaimed = true;
        }
      }
    }

    const remaining = deadline - nowFn();
    if (remaining <= 0) {
      return null;
    }
    if (reclaimed) {
      attempt += 1;
      continue;
    }
    const baseWait = Math.min(80, 10 * Math.pow(2, Math.min(attempt, 3)));
    const jitter = Math.floor(Math.random() * 12);
    sleepSyncMs(Math.min(remaining, baseWait + jitter));
    attempt += 1;
  }
}

export function withMemoryLock(memoryRoot, fn, options = {}) {
  const lock = acquireMemoryLock(memoryRoot, options);
  if (!lock) {
    return { ok: false, reason: "lock_timeout", value: undefined };
  }
  try {
    const value = fn(lock);
    return { ok: true, value };
  } finally {
    lock.release();
  }
}

export function parseMemoryFileHeader(rawText) {
  const normalized = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const diskSha256 = sha256Hex(normalized);
  const match = MEMORY_HEADER_RE.exec(normalized);
  if (!match) {
    return {
      hasHeader: false,
      rev: 0,
      headerSha: "",
      updatedAt: "",
      workspaceSlug: "",
      body: normalized,
      diskSha256
    };
  }
  return {
    hasHeader: true,
    rev: Number.parseInt(match[1], 10) || 0,
    headerSha: match[2],
    updatedAt: match[3],
    workspaceSlug: match[4] || "",
    body: normalized.slice(match[0].length),
    diskSha256
  };
}

export function formatMemoryFileWithHeader(body, { rev = 1, updatedAt = new Date().toISOString(), workspaceSlug = "" } = {}) {
  const cleanBody = String(body || "").replace(/\r\n/g, "\n").replace(/^\n+/, "");
  const bodyWithTrailingNl = cleanBody ? (cleanBody.endsWith("\n") ? cleanBody : `${cleanBody}\n`) : "";
  const bodySha12 = sha256Hex(bodyWithTrailingNl).slice(0, 12);
  const safeSlug = sanitizeSlug(workspaceSlug, "");
  const wsPart = safeSlug ? ` workspace:${safeSlug}` : "";
  const header = `<!-- agy-dart-memory rev:${Math.max(1, Math.floor(rev))} sha256:${bodySha12} updated:${updatedAt}${wsPart} -->`;
  return bodyWithTrailingNl ? `${header}\n${bodyWithTrailingNl}` : `${header}\n`;
}

export function readMemoryFileState(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      return { exists: false, invalid: true, rev: 0, body: "", diskSha256: sha256Hex(""), updatedAt: "", size: 0, mtimeMs: 0 };
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = parseMemoryFileHeader(raw);
    return {
      exists: true,
      invalid: false,
      ...parsed,
      size: st.size,
      mtimeMs: st.mtimeMs
    };
  } catch (err) {
    if (err?.code === "ENOENT") {
      return { exists: false, invalid: false, rev: 0, body: "", diskSha256: sha256Hex(""), updatedAt: "", size: 0, mtimeMs: 0 };
    }
    throw err;
  }
}

function writeFileAtomicWithRetrySync(filePath, content, { maxRetries = 6 } = {}) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`);
  let written = false;
  try {
    const fd = fs.openSync(tmpPath, "wx", 0o600);
    try {
      fs.writeFileSync(fd, content, "utf8");
      try {
        fs.fsyncSync(fd);
      } catch {}
    } finally {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    written = true;

    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        fs.renameSync(tmpPath, filePath);
        written = false;
        return;
      } catch (err) {
        lastErr = err;
        const retryable =
          process.platform === "win32" &&
          (err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "EACCES");
        if (!retryable || attempt === maxRetries) {
          throw err;
        }
        sleepSyncMs(12 * (attempt + 1));
      }
    }
    if (lastErr) throw lastErr;
  } finally {
    if (written) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {}
    }
  }
}

/**
 * Revision-checked CAS + exclusive-lock atomic updater for Markdown memory files.
 * Guarantees mandatory secret redaction and safe concurrent merges across windows / swarm workers.
 */
export function updateMemoryFileWithCas(
  filePath,
  mutatorFn,
  {
    memoryRoot,
    workspaceSlug = "",
    maxRetries = 4,
    expectedRev = null,
    lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
    staleLockMs = DEFAULT_STALE_LOCK_MS,
    nowFn = Date.now,
    beforeLockHook = null
  } = {}
) {
  if (typeof mutatorFn !== "function") {
    throw new TypeError("updateMemoryFileWithCas requires a mutatorFn");
  }
  const resolvedRoot = path.resolve(memoryRoot || path.dirname(filePath));
  const resolvedFile = path.resolve(filePath);
  if (!ensureSafeChildInRoot(resolvedRoot, resolvedFile)) {
    return { ok: false, reason: "unsafe_path" };
  }
  if (detectSensitiveFile(resolvedFile).sensitive) {
    return { ok: false, reason: "sensitive_path" };
  }

  const attempts = Math.max(1, Math.min(10, Math.floor(maxRetries)));
  for (let attempt = 0; attempt < attempts; attempt++) {
    const before = readMemoryFileState(resolvedFile);
    if (before.invalid) {
      return { ok: false, reason: "invalid_target_file" };
    }
    if (expectedRev !== null && expectedRev !== undefined && before.rev !== expectedRev) {
      return {
        ok: false,
        conflict: true,
        reason: "cas_revision_mismatch",
        expectedRev,
        actualRev: before.rev
      };
    }

    const mutated = mutatorFn(before.body, {
      rev: before.rev,
      exists: before.exists,
      updatedAt: before.updatedAt
    });
    if (!mutated || mutated.changed === false) {
      return {
        ok: true,
        changed: false,
        rev: before.rev,
        filePath: resolvedFile
      };
    }

    if (typeof beforeLockHook === "function") {
      beforeLockHook(attempt);
    }

    const redacted = redactSecrets(String(mutated.body || ""), { force: true });
    const lockRes = withMemoryLock(
      resolvedRoot,
      () => {
        if (!ensureSafeChildInRoot(resolvedRoot, resolvedFile)) {
          return { ok: false, reason: "unsafe_path" };
        }
        const current = readMemoryFileState(resolvedFile);
        if (current.invalid) {
          return { ok: false, reason: "invalid_target_file" };
        }
        if (current.rev !== before.rev || current.diskSha256 !== before.diskSha256) {
          return { ok: false, retry: true, actualRev: current.rev };
        }
        const nextRev = current.rev + 1;
        const updatedAt = new Date(nowFn()).toISOString();
        const fullText = formatMemoryFileWithHeader(redacted.text, {
          rev: nextRev,
          updatedAt,
          workspaceSlug
        });
        writeFileAtomicWithRetrySync(resolvedFile, fullText);
        return {
          ok: true,
          changed: true,
          rev: nextRev,
          updatedAt,
          bytes: Buffer.byteLength(fullText, "utf8"),
          redactedCount: redacted.redactedCount,
          filePath: resolvedFile
        };
      },
      { timeoutMs: lockTimeoutMs, staleLockMs, nowFn }
    );

    if (!lockRes.ok) {
      return { ok: false, reason: lockRes.reason || "lock_timeout" };
    }
    const inner = lockRes.value;
    if (inner?.ok) {
      return inner;
    }
    if (inner?.retry) {
      if (expectedRev !== null && expectedRev !== undefined) {
        return {
          ok: false,
          conflict: true,
          reason: "cas_revision_mismatch",
          expectedRev,
          actualRev: inner.actualRev
        };
      }
      continue;
    }
    return inner || { ok: false, reason: "write_failed" };
  }

  return { ok: false, conflict: true, reason: "cas_retries_exhausted" };
}

function readBoundedUtf8File(filePath, maxBytes = MAX_BRAIN_MD_READ_BYTES) {
  let fd = null;
  try {
    const lst = fs.lstatSync(filePath);
    if (lst.isSymbolicLink() || !lst.isFile() || lst.size === 0) return "";
    const toRead = Math.min(lst.size, maxBytes);
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.allocUnsafe(toRead);
    let readTotal = 0;
    while (readTotal < toRead) {
      const n = fs.readSync(fd, buf, readTotal, toRead - readTotal, readTotal);
      if (n <= 0) break;
      readTotal += n;
    }
    const slice = buf.subarray(0, readTotal);
    return slice.toString("utf8").replace(/\uFFFD+$/, "");
  } catch {
    return "";
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

export function extractPlanSummaryFromMarkdown(rawMarkdown) {
  if (typeof rawMarkdown !== "string" || !rawMarkdown.trim()) return null;
  const lines = redactSecrets(rawMarkdown, { force: true }).text.replace(/\r\n/g, "\n").split("\n");
  let title = "";
  const sections = [];
  const bullets = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inHighSignalSection = false;

  const HIGH_SIGNAL_SECTION_RE =
    /(?:goal|objective|summary|decision|architecture|design|proposed|changes|scope|approach|conclusion|takeaway|pitfall|目标|架构|决策|方案|取舍|结论|变更|核心|总结)/i;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    const fm = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fm) {
      const marker = fm[1];
      const rest = fm[2] || "";
      if (!inFence) {
        if (marker[0] === "~" || !rest.includes("`")) {
          inFence = true;
          fenceChar = marker[0];
          fenceLen = marker.length;
        }
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && rest.trim() === "") {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    if (inFence) continue;

    if (!title && trimmed.startsWith("# ")) {
      title = flattenLine(trimmed.slice(2), 120);
      continue;
    }
    if (trimmed.startsWith("## ") || trimmed.startsWith("### ")) {
      const hText = flattenLine(trimmed.replace(/^#{2,3}\s+/, ""), 96);
      if (hText) {
        if (sections.length < 6 && !sections.includes(hText)) {
          sections.push(hText);
        }
        inHighSignalSection = HIGH_SIGNAL_SECTION_RE.test(hText);
      }
      continue;
    }
    if (bullets.length < 5 && (inHighSignalSection || sections.length <= 2)) {
      const bm = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX/]\]\s+)?(.+)$/.exec(trimmed);
      if (bm) {
        const cleanBullet = flattenLine(bm[1], 160);
        if (cleanBullet.length >= 12 && !bullets.includes(cleanBullet)) {
          bullets.push(cleanBullet);
        }
      }
    }
  }

  if (!title && sections.length === 0 && bullets.length === 0) return null;
  return { title, sections, bullets };
}

export function extractTaskProgressFromMarkdown(rawMarkdown) {
  if (typeof rawMarkdown !== "string" || !rawMarkdown.trim()) return null;
  const lines = redactSecrets(rawMarkdown, { force: true }).text.replace(/\r\n/g, "\n").split("\n");
  let doneCount = 0;
  let inProgressCount = 0;
  let pendingCount = 0;
  const completedItems = [];
  for (const line of lines) {
    const m = /^\s*(?:[-*+]|\d+[.)])\s*\[([ xX/])\]\s+(.+)$/.exec(line);
    if (!m) continue;
    const mark = m[1];
    if (mark === "x" || mark === "X") {
      doneCount += 1;
      const clean = flattenLine(m[2], 110);
      if (clean) completedItems.push(clean);
    } else if (mark === "/") {
      inProgressCount += 1;
    } else {
      pendingCount += 1;
    }
  }
  const total = doneCount + inProgressCount + pendingCount;
  if (total === 0) return null;
  return {
    doneCount,
    inProgressCount,
    pendingCount,
    total,
    recentCompleted: completedItems.slice(-4)
  };
}

function inspectBrainSummaries(conversationId, brainRoots = []) {
  const safeId = typeof conversationId === "string" ? conversationId.trim() : "";
  if (!safeId || RESERVED_CONV_IDS.has(safeId.toLowerCase()) || !isSafeConversationId(safeId)) {
    return { plan: null, walkthrough: null, tasks: null, mtimeSig: "" };
  }
  const convDir = resolveConversationBrainDir(safeId, brainRoots);
  if (!convDir) return { plan: null, walkthrough: null, tasks: null, mtimeSig: "" };

  let plan = null;
  let walkthrough = null;
  let tasks = null;
  const sigParts = [];

  for (const name of ["implementation_plan.md", "walkthrough.md", "task.md"]) {
    const owned = resolveConversationOwnedFile(convDir, [name]);
    if (!owned) continue;
    sigParts.push(`${name}:${Math.round(owned.stat.mtimeMs)}:${owned.stat.size}`);
    const content = readBoundedUtf8File(owned.path, MAX_BRAIN_MD_READ_BYTES);
    if (!content) continue;
    if (name === "implementation_plan.md") {
      plan = extractPlanSummaryFromMarkdown(content);
    } else if (name === "walkthrough.md") {
      walkthrough = extractPlanSummaryFromMarkdown(content);
    } else if (name === "task.md") {
      tasks = extractTaskProgressFromMarkdown(content);
    }
  }

  return { plan, walkthrough, tasks, mtimeSig: sigParts.join("|") };
}

function pickFailureAnchor(slot) {
  if (!slot || typeof slot !== "object") return "";
  const raw = typeof slot.failureExcerpt === "string" && slot.failureExcerpt.trim()
    ? slot.failureExcerpt.trim()
    : typeof slot.summary === "string"
      ? slot.summary.trim()
      : "";
  if (!raw) return "";
  const firstLine = raw.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim()).find(Boolean) || "";
  return flattenLine(firstLine, 180);
}

function isFiniteExplicitNumber(val) {
  if (val === null || val === undefined) return false;
  if (typeof val === "string" && val.trim() === "") return false;
  const n = Number(val);
  return Number.isFinite(n);
}

function normalizeDistillEntries({
  trigger = "stop",
  conversationId = "",
  checkpoint = null,
  brain = null,
  stallContext = null,
  gitInfo = null,
  nowIso = new Date().toISOString()
} = {}) {
  const dateTag = nowIso.slice(0, 10);
  const validConv =
    typeof conversationId === "string" && conversationId.trim() && !RESERVED_CONV_IDS.has(conversationId.trim().toLowerCase())
      ? conversationId.trim()
      : "";
  const shortConv = validConv ? validConv.slice(0, 8) : "";
  const convFpId = validConv ? sha256Hex(validConv).slice(0, 12) : "";
  const byTopic = {
    decisions: [],
    pitfalls: [],
    sessions: []
  };

  const makeEntry = (topic, heading, lines, fpSeed) => {
    const cleanHeading = flattenLine(heading, 110);
    const cleanLines = lines.map((l) => flattenLine(l, 200)).filter(Boolean);
    if (!cleanHeading || cleanLines.length === 0) return;
    const fp = sha256Hex(`${topic}|${fpSeed}`).slice(0, 12);
    const block = [
      `### ${dateTag} · ${cleanHeading}`,
      `<!-- entry:${fp} -->`,
      ...cleanLines.map((l) => `- ${l}`)
    ].join("\n");
    byTopic[topic].push({ fp, block });
  };

  // 1. Decisions from approved plan / walkthrough artifacts
  if (brain?.plan && (brain.plan.title || brain.plan.bullets.length > 0)) {
    const lines = [];
    if (shortConv) lines.push(`**Source**: plan (${wrapInlineCode(shortConv)}, trigger: ${trigger})`);
    if (brain.plan.sections.length > 0) {
      lines.push(`**Sections**: ${brain.plan.sections.slice(0, 5).join(" / ")}`);
    }
    for (const b of brain.plan.bullets.slice(0, 4)) {
      lines.push(b);
    }
    makeEntry(
      "decisions",
      brain.plan.title || "Implementation Plan",
      lines,
      `plan|${brain.plan.title}|${brain.plan.sections.join("|")}|${brain.plan.bullets.join("|")}`
    );
  }
  if (brain?.walkthrough && (brain.walkthrough.title || brain.walkthrough.bullets.length > 0)) {
    const lines = [];
    if (shortConv) lines.push(`**Source**: walkthrough (${wrapInlineCode(shortConv)}, trigger: ${trigger})`);
    if (brain.walkthrough.sections.length > 0) {
      lines.push(`**Highlights**: ${brain.walkthrough.sections.slice(0, 4).join(" / ")}`);
    }
    for (const b of brain.walkthrough.bullets.slice(0, 3)) {
      lines.push(b);
    }
    makeEntry(
      "decisions",
      brain.walkthrough.title || "Walkthrough Summary",
      lines,
      `walkthrough|${brain.walkthrough.title}|${brain.walkthrough.bullets.join("|")}`
    );
  }

  // 2. Pitfalls from failed verifications, unresolved failures, or stall diagnostics
  const modifiedFiles = Array.isArray(checkpoint?.modifiedFiles) ? checkpoint.modifiedFiles.filter(Boolean) : [];
  for (const [kindLabel, slot] of [
    ["test", checkpoint?.lastTest],
    ["build", checkpoint?.lastBuild]
  ]) {
    if (!slot || typeof slot !== "object") continue;
    const cmd = flattenLine(slot.command || kindLabel, 110);
    const coveredCmds = new Set();
    const coveredKeys = new Set();
    if (!slot.ok) {
      const anchor = pickFailureAnchor(slot);
      const exitSuffix = isFiniteExplicitNumber(slot.exitCode) ? ` (exit ${Number(slot.exitCode)})` : "";
      const lines = [`**Check**: ${kindLabel.toUpperCase()} FAIL${exitSuffix} ${wrapInlineCode(cmd)}`];
      if (anchor) lines.push(`**Root Cause Anchor**: ${anchor}`);
      if (modifiedFiles.length > 0) {
        lines.push(`**Touched Files**: ${modifiedFiles.slice(0, 6).map((f) => wrapInlineCode(flattenLine(f, 80))).join(", ")}`);
      }
      makeEntry(
        "pitfalls",
        `${kindLabel} failure: ${cmd}`,
        lines,
        `fail|${kindLabel}|${cmd}|${isFiniteExplicitNumber(slot.exitCode) ? Number(slot.exitCode) : ""}|${anchor}`
      );
      coveredCmds.add(cmd.toLowerCase());
      if (typeof slot.checkKey === "string" && slot.checkKey.trim()) {
        coveredKeys.add(slot.checkKey.trim().toLowerCase());
      }
    }
    if (Array.isArray(slot.unresolvedFailures) && slot.unresolvedFailures.length > 0) {
      for (const uf of slot.unresolvedFailures.slice(0, 2)) {
        const uCmd = flattenLine(uf?.command || uf?.name || kindLabel, 100);
        const uKey = typeof uf?.checkKey === "string" ? uf.checkKey.trim().toLowerCase() : "";
        if ((uKey && coveredKeys.has(uKey)) || (uCmd && coveredCmds.has(uCmd.toLowerCase()))) {
          continue;
        }
        const uAnchor = pickFailureAnchor(uf);
        const uLines = [`**Unresolved ${kindLabel.toUpperCase()}**: ${wrapInlineCode(uCmd)}`];
        if (uAnchor) uLines.push(`**Error**: ${uAnchor}`);
        makeEntry("pitfalls", `unresolved ${kindLabel}: ${uCmd}`, uLines, `unres|${kindLabel}|${uCmd}|${uAnchor}`);
      }
    }
  }
  if (stallContext && typeof stallContext === "object" && stallContext.causeId) {
    const cause = flattenLine(stallContext.causeLabel || stallContext.causeId, 110);
    const phase = flattenLine(stallContext.phase || "unknown", 32);
    const lines = [
      `**Stall Phase**: ${wrapInlineCode(phase)} (${wrapInlineCode(flattenLine(stallContext.causeId, 48))})`,
      `**Diagnosis**: ${cause}`
    ];
    if (isFiniteExplicitNumber(stallContext.silentSec)) {
      lines.push(`**Silent Duration**: ${Math.max(0, Math.floor(Number(stallContext.silentSec)))}s`);
    }
    makeEntry("pitfalls", `stall: ${stallContext.causeId}`, lines, `stall|${phase}|${stallContext.causeId}|${convFpId}`);
  }

  // 3. Session milestones (modified files, git branch/HEAD, verification verdict, task ratio)
  const hasSessionSignal = Boolean(
    modifiedFiles.length > 0 ||
      checkpoint?.lastTest ||
      checkpoint?.lastBuild ||
      brain?.tasks ||
      (trigger === "handoff" || trigger === "archive")
  );
  if (hasSessionSignal && (modifiedFiles.length > 0 || checkpoint?.lastTest || checkpoint?.lastBuild || brain?.tasks)) {
    const lines = [];
    const metaBits = [`trigger=${trigger}`];
    if (shortConv) metaBits.push(`conv=${shortConv}`);
    if (gitInfo?.branch) metaBits.push(`branch=${flattenLine(gitInfo.branch, 48)}`);
    if (gitInfo?.headOid) metaBits.push(`head=${flattenLine(gitInfo.headOid, 12)}`);
    lines.push(`**Context**: ${metaBits.join(" | ")}`);
    if (modifiedFiles.length > 0) {
      const shown = modifiedFiles.slice(0, 8).map((f) => wrapInlineCode(flattenLine(f, 96)));
      const extra = modifiedFiles.length > shown.length ? ` (+${modifiedFiles.length - shown.length} more)` : "";
      lines.push(`**Modified (${modifiedFiles.length})**: ${shown.join(", ")}${extra}`);
    }
    if (checkpoint?.lastTest) {
      const t = checkpoint.lastTest;
      lines.push(`**Test**: ${t.ok ? "PASS" : "FAIL"} ${wrapInlineCode(flattenLine(t.command || "test", 96))}`);
    }
    if (checkpoint?.lastBuild) {
      const b = checkpoint.lastBuild;
      lines.push(`**Build**: ${b.ok ? "PASS" : "FAIL"} ${wrapInlineCode(flattenLine(b.command || "build", 96))}`);
    }
    if (brain?.tasks) {
      lines.push(`**Tasks**: ${brain.tasks.doneCount}/${brain.tasks.total} done`);
    }
    const titleSuffix = brain?.plan?.title
      ? brain.plan.title
      : modifiedFiles.length > 0
        ? `${modifiedFiles.length} file(s) updated`
        : checkpoint?.lastTest
          ? `test ${checkpoint.lastTest.ok ? "PASS" : "FAIL"}`
          : `session ${trigger}`;
    makeEntry(
      "sessions",
      titleSuffix,
      lines,
      `session|${convFpId}|${modifiedFiles.slice(0, 8).join(",")}|${checkpoint?.lastTest?.ok ?? ""}|${checkpoint?.lastTest?.command ?? ""}|${checkpoint?.lastBuild?.ok ?? ""}|${checkpoint?.lastBuild?.command ?? ""}|${brain?.tasks?.doneCount ?? ""}|${brain?.tasks?.total ?? ""}`
    );
  }

  return byTopic;
}

function updateFenceState(line, fence) {
  const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
  if (!m) return fence;
  const seq = m[1];
  const ch = seq[0];
  if (!fence) {
    return { ch, len: seq.length };
  }
  if (fence.ch === ch && seq.length >= fence.len && /^\s{0,3}(`{3,}|~{3,})\s*$/.test(line)) {
    return null;
  }
  return fence;
}

function splitTopicAutoEntries(body, topicName) {
  const normalized = String(body || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  let fence = null;
  let markerLineIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!fence && line.trim() === AUTO_SECTION_MARKER) {
      markerLineIdx = i;
      break;
    }
    fence = updateFenceState(line, fence);
  }
  if (markerLineIdx === -1) {
    const trimmed = normalized.trim();
    const defaultTitle = `# Topic: ${topicName}\n\n${TOPIC_DESCRIPTIONS[topicName] || "Structured cross-window memory notes."}`;
    return {
      preamble: trimmed || defaultTitle,
      entries: [],
      postamble: ""
    };
  }
  const preamble = lines.slice(0, markerLineIdx).join("\n").trimEnd();
  const tailLines = lines.slice(markerLineIdx + 1);

  const entries = [];
  let current = [];
  let postStartIdx = -1;
  let tailFence = null;
  for (let i = 0; i < tailLines.length; i++) {
    const line = tailLines[i];
    if (!tailFence && /^#{1,2}\s/.test(line) && !line.startsWith("### ")) {
      postStartIdx = i;
      break;
    }
    if (!tailFence && line.startsWith("### ")) {
      if (current.length > 0) {
        const joined = current.join("\n").trim();
        if (joined) entries.push(joined);
      }
      current = [line];
    } else {
      current.push(line);
    }
    tailFence = updateFenceState(line, tailFence);
  }
  if (current.length > 0) {
    const joined = current.join("\n").trim();
    if (joined) entries.push(joined);
  }
  const postamble = postStartIdx >= 0 ? tailLines.slice(postStartIdx).join("\n").trim() : "";
  return { preamble, entries, postamble };
}

function collectExistingFingerprints(text) {
  const fps = new Set();
  const str = String(text || "");
  let m;
  ENTRY_FP_RE.lastIndex = 0;
  while ((m = ENTRY_FP_RE.exec(str)) !== null) {
    fps.add(m[1]);
  }
  return fps;
}

function trimSingleEntryToBudget(entryBlock, maxBytes) {
  const lines = String(entryBlock || "").split("\n");
  if (lines.length <= 2) {
    return truncateUtf8Safe(entryBlock, Math.max(64, maxBytes)).trimEnd();
  }
  // Always keep heading (line 0) and fingerprint comment (line 1) intact to prevent rewrite loops
  const kept = [lines[0], lines[1]];
  let used = Buffer.byteLength(`${kept[0]}\n${kept[1]}`, "utf8");
  for (let i = 2; i < lines.length; i++) {
    const addBytes = Buffer.byteLength(`\n${lines[i]}`, "utf8");
    if (used + addBytes <= maxBytes) {
      kept.push(lines[i]);
      used += addBytes;
    } else {
      break;
    }
  }
  return kept.join("\n").trimEnd();
}

function mergeEntriesIntoTopicBody(currentBody, topicName, incomingEntries, maxTopicBytes = DEFAULT_MAX_TOPIC_BYTES) {
  if (!Array.isArray(incomingEntries) || incomingEntries.length === 0) {
    return { changed: false, body: currentBody };
  }
  const existingFps = collectExistingFingerprints(currentBody);
  const novel = [];
  for (const e of incomingEntries) {
    if (!e || !e.fp || existingFps.has(e.fp)) continue;
    existingFps.add(e.fp);
    novel.push(e);
  }
  if (novel.length === 0) {
    return { changed: false, body: currentBody };
  }

  const { preamble, entries, postamble } = splitTopicAutoEntries(currentBody, topicName);
  const combined = [...entries, ...novel.map((e) => e.block)];
  const rawBudget = Math.max(4096, Math.min(262144, Math.floor(Number(maxTopicBytes) || DEFAULT_MAX_TOPIC_BYTES)));
  const bodyBudget = Math.max(1024, rawBudget - HEADER_OVERHEAD_BYTES);

  const render = (list) =>
    `${preamble}\n\n${AUTO_SECTION_MARKER}\n\n${list.join("\n\n")}${postamble ? `\n\n${postamble}` : ""}\n`;
  while (combined.length > 1 && Buffer.byteLength(render(combined), "utf8") > bodyBudget) {
    combined.shift();
  }
  let finalBody = render(combined);
  if (Buffer.byteLength(finalBody, "utf8") > bodyBudget) {
    const shellBytes = Buffer.byteLength(render([""]), "utf8");
    const availForEntry = bodyBudget - shellBytes;
    if (availForEntry < 128) {
      // Never corrupt oversized user-authored preamble/postamble or drop entry fingerprints
      return { changed: false, skipped: true, reason: "preamble_exceeds_budget", body: currentBody };
    }
    combined[0] = trimSingleEntryToBudget(combined[0], availForEntry);
    finalBody = render(combined);
    if (Buffer.byteLength(finalBody, "utf8") > bodyBudget) {
      return { changed: false, skipped: true, reason: "preamble_exceeds_budget", body: currentBody };
    }
  }
  return { changed: true, body: finalBody, addedCount: novel.length };
}

function summarizeTopicFile(filePath, topicName) {
  const raw = readBoundedUtf8File(filePath, MAX_SYNC_FILE_BYTES);
  const parsed = parseMemoryFileHeader(raw);
  const lines = parsed.body.split("\n");
  let title = topicName;
  let entryCount = 0;
  let fence = null;
  for (const line of lines) {
    const t = line.trim();
    if (!fence) {
      if (title === topicName && t.startsWith("# ")) {
        title = flattenLine(t.slice(2).replace(/^Topic:\s*/i, ""), 64) || topicName;
      } else if (t.startsWith("### ")) {
        entryCount += 1;
      }
    }
    fence = updateFenceState(line, fence);
  }
  let updated = parsed.updatedAt ? parsed.updatedAt.slice(0, 10) : "";
  if (!updated) {
    try {
      updated = new Date(fs.statSync(filePath).mtimeMs).toISOString().slice(0, 10);
    } catch {
      updated = "";
    }
  }
  const desc = TOPIC_DESCRIPTIONS[topicName] || title;
  return {
    topicName,
    desc: flattenLine(desc, 100),
    entryCount,
    updated
  };
}

function buildMemoryIndexBody(topicsDir, { workspaceSlug = "workspace", maxIndexLines = DEFAULT_MAX_INDEX_LINES } = {}) {
  const safeMaxLines = Math.max(20, Math.min(500, Math.floor(Number(maxIndexLines) || DEFAULT_MAX_INDEX_LINES)));
  const bodyMaxLines = Math.max(19, safeMaxLines - 1); // Reserve 1 line for <!-- agy-dart-memory ... --> header
  const items = [];
  try {
    if (fs.existsSync(topicsDir) && !hasSymlinkAtPath(topicsDir)) {
      const dirEntries = fs.readdirSync(topicsDir, { withFileTypes: true });
      dirEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const ent of dirEntries) {
        if (!/\.md$/i.test(ent.name) || ent.name.startsWith(".")) continue;
        const full = path.join(topicsDir, ent.name);
        if (hasSymlinkAtPath(full) || detectSensitiveFile(full).sensitive) continue;
        let st;
        try {
          st = fs.lstatSync(full);
        } catch {
          continue;
        }
        if (!st.isFile() || st.size > MAX_SYNC_FILE_BYTES) continue;
        const topicName = ent.name.slice(0, -3);
        items.push({ rel: `${MEMORY_TOPICS_DIRNAME}/${ent.name}`, ...summarizeTopicFile(full, topicName) });
        if (items.length >= MAX_SYNC_TOPIC_FILES) break;
      }
    }
  } catch {}

  const lines = [
    `# Workspace Memory Index (${wrapInlineCode(sanitizeSlug(workspaceSlug, "workspace"))})`,
    "",
    "Zero-LLM cross-window memory bank (plain Markdown, 0 Turn-0 prompt injection; query on demand via `ctx_search`).",
    "",
    "## Topics",
    ""
  ];
  if (items.length === 0) {
    lines.push("- _No memory topics recorded yet._");
  } else {
    for (const item of items) {
      const countNote = item.entryCount > 0 ? `${item.entryCount} ${item.entryCount === 1 ? "entry" : "entries"}` : "custom note";
      const dateNote = item.updated ? `, updated ${item.updated}` : "";
      lines.push(`- **[${item.topicName}](${item.rel})** — ${item.desc} (${countNote}${dateNote})`);
    }
  }
  return `${lines.slice(0, bodyMaxLines).join("\n")}\n`;
}

/**
 * Incrementally sync all Markdown files in the workspace's memory bank into SQLite FTS5
 * (`kind = 'memory'`, heading-aware Markdown chunking, SHA-256 skip for unchanged files).
 */
export function syncMemoryBankToFts(store, { workspaceDir, cfg = null, homeDir = os.homedir() } = {}) {
  const effectiveCfg = cfg || getEffectiveConfig();
  if (!effectiveCfg?.memoryBank || !store || !workspaceDir) {
    return { ok: true, skipped: true, reason: !effectiveCfg?.memoryBank ? "disabled" : "missing_args", indexed: 0, unchanged: 0, removed: 0 };
  }
  const root = resolveMemoryRoot(workspaceDir, effectiveCfg, { homeDir });
  if (!root) {
    return { ok: false, skipped: true, reason: "invalid_memory_root", indexed: 0, unchanged: 0, removed: 0 };
  }

  try {
    store.open();
  } catch {
    return { ok: false, skipped: true, reason: "store_unavailable", indexed: 0, unchanged: 0, removed: 0 };
  }

  const discovered = [];
  const tryCollect = (absPath, relPosix) => {
    if (!ensureSafeChildInRoot(root.memoryRoot, absPath)) return false;
    if (detectSensitiveFile(absPath).sensitive) return false;
    let st;
    try {
      st = fs.lstatSync(absPath);
    } catch {
      return false;
    }
    if (st.isSymbolicLink() || !st.isFile() || st.size === 0 || st.size > MAX_SYNC_FILE_BYTES) return false;
    discovered.push({ absPath, relPosix, sourceId: `${root.sourcePrefix}${relPosix}` });
    return true;
  };

  if (fs.existsSync(root.memoryRoot) && !hasSymlinkAtPath(root.memoryRoot)) {
    tryCollect(root.indexPath, MEMORY_INDEX_FILENAME);
    if (fs.existsSync(root.topicsDir) && !hasSymlinkAtPath(root.topicsDir)) {
      try {
        const entries = fs.readdirSync(root.topicsDir, { withFileTypes: true });
        entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        let topicCount = 0;
        for (const ent of entries) {
          if (!/\.md$/i.test(ent.name) || ent.name.startsWith(".")) continue;
          if (tryCollect(path.join(root.topicsDir, ent.name), `${MEMORY_TOPICS_DIRNAME}/${ent.name}`)) {
            topicCount += 1;
            if (topicCount >= MAX_SYNC_TOPIC_FILES) break;
          }
        }
      } catch {}
    }
  }

  const escPrefix = root.sourcePrefix.replace(/[\\%_]/g, "\\$&");
  const existingRows = store.db
    .prepare("SELECT id, content_hash FROM sources WHERE kind = 'memory' AND id LIKE ? ESCAPE '\\'")
    .all(`${escPrefix}%`);
  const existingMap = new Map(existingRows.map((r) => [r.id, r.content_hash || ""]));
  const activeIds = new Set();

  let indexed = 0;
  let unchanged = 0;
  let removed = 0;

  for (const file of discovered) {
    activeIds.add(file.sourceId);
    let raw = "";
    try {
      raw = fs.readFileSync(file.absPath, "utf8");
    } catch {
      continue;
    }
    const safeText = redactSecrets(raw, { force: true }).text;
    const hash = sha256Hex(safeText);
    if (existingMap.get(file.sourceId) === hash) {
      unchanged += 1;
      continue;
    }
    store.indexContent({
      sourceId: file.sourceId,
      sessionId: root.memorySessionId,
      worktree: root.workspacePath,
      agent: "memory-bank",
      kind: "memory",
      label: `memory:${file.relPosix}`,
      content: safeText,
      isMarkdown: true
    });
    indexed += 1;
  }

  const obsoleteIds = [];
  for (const id of existingMap.keys()) {
    if (!activeIds.has(id)) obsoleteIds.push(id);
  }
  if (obsoleteIds.length > 0) {
    store._withWriteTx(() => {
      for (let i = 0; i < obsoleteIds.length; i += 400) {
        const batch = obsoleteIds.slice(i, i + 400);
        const ph = batch.map(() => "?").join(",");
        store.db.prepare(`DELETE FROM chunks WHERE source_id IN (${ph})`).run(...batch);
        store.db.prepare(`DELETE FROM chunks_tri WHERE source_id IN (${ph})`).run(...batch);
        store.db.prepare(`DELETE FROM sources WHERE id IN (${ph})`).run(...batch);
      }
    });
    removed = obsoleteIds.length;
  }

  return {
    ok: true,
    skipped: false,
    memoryRoot: root.memoryRoot,
    indexed,
    unchanged,
    removed,
    totalFiles: discovered.length
  };
}

/**
 * Zero-LLM structured distillation from checkpoint + brain artifacts + stall/git context
 * into `MEMORY.md` + `topics/*.md`, followed by incremental FTS5 sync.
 */
export function distillSessionToMemory({
  store = null,
  workspaceDir = "",
  sessionId = "",
  conversationId = "",
  trigger = "stop",
  checkpoint = null,
  brainRoots = [],
  stallContext = null,
  gitInfo = null,
  cfg = null,
  homeDir = os.homedir(),
  hookMode = false,
  syncFts = true,
  nowFn = Date.now
} = {}) {
  const effectiveCfg = cfg || getEffectiveConfig();
  if (!effectiveCfg?.memoryBank || effectiveCfg?.memoryAutoDistill === false) {
    return { ok: true, skipped: true, changed: false, reason: "disabled", writtenTopics: [] };
  }
  const root = resolveMemoryRoot(workspaceDir, effectiveCfg, { homeDir });
  if (!root) {
    return { ok: false, skipped: true, changed: false, reason: "invalid_memory_root", writtenTopics: [] };
  }

  const effectiveConvId =
    typeof conversationId === "string" && conversationId.trim() ? conversationId.trim() : "";
  const effectiveSid =
    typeof sessionId === "string" && sessionId.trim() ? sessionId.trim() : effectiveConvId || "default";

  let cp = checkpoint;
  if (!cp && store && typeof store.getSessionCheckpoint === "function") {
    try {
      cp = store.getSessionCheckpoint(effectiveSid);
      if (
        effectiveConvId &&
        effectiveConvId !== effectiveSid &&
        (!cp || (cp.modifiedFileCount === 0 && !cp.lastTest && !cp.lastBuild))
      ) {
        const convCp = store.getSessionCheckpoint(effectiveConvId);
        if (convCp && (convCp.modifiedFileCount > 0 || convCp.lastTest || convCp.lastBuild)) {
          cp = convCp;
        }
      }
    } catch {
      cp = null;
    }
  }

  const brain = inspectBrainSummaries(effectiveConvId, brainRoots);

  // Fast fingerprint skip so repeated Stop / handoff ticks without checkpoint/artifact delta cost <1ms
  const fpMetaKey = effectiveConvId ? `memory_distill_fp:${effectiveConvId}` : "";
  const stateFp = sha256Hex(
    JSON.stringify({
      root: root.memoryRoot,
      cpAt: cp?.updatedAt || "",
      cpMod: cp?.modifiedFileCount || 0,
      tAt: cp?.lastTest?.at || "",
      bAt: cp?.lastBuild?.at || "",
      brainSig: brain.mtimeSig,
      stall: stallContext?.causeId || ""
    })
  ).slice(0, 16);

  const readStoredFp = () => {
    if (!fpMetaKey || !store) return "";
    try {
      if (typeof store.getTimedMeta === "function") {
        const v = store.getTimedMeta(fpMetaKey, "");
        if (v) return v;
      }
      if (typeof store.getMeta === "function") {
        const raw = store.getMeta(fpMetaKey, "");
        if (typeof raw === "string" && raw.startsWith("{")) {
          try {
            const parsed = JSON.parse(raw);
            if (typeof parsed?.v === "string") return parsed.v;
          } catch {}
        }
        return raw || "";
      }
    } catch {}
    return "";
  };
  const writeStoredFp = (fp) => {
    if (!fpMetaKey || !store) return;
    try {
      if (typeof store.setTimedMeta === "function") store.setTimedMeta(fpMetaKey, fp);
      else if (typeof store.setMeta === "function") store.setMeta(fpMetaKey, fp);
    } catch {}
  };

  if ((trigger === "stop" || trigger === "handoff") && readStoredFp() === stateFp) {
    return { ok: true, skipped: true, changed: false, reason: "unchanged_fingerprint", writtenTopics: [] };
  }

  const nowIso = new Date(nowFn()).toISOString();
  const byTopic = normalizeDistillEntries({
    trigger,
    conversationId: effectiveConvId || effectiveSid,
    checkpoint: cp,
    brain,
    stallContext,
    gitInfo,
    nowIso
  });

  const nonEmptyTopics = Object.entries(byTopic).filter(([, list]) => list.length > 0);
  if (nonEmptyTopics.length === 0) {
    if (trigger === "stop" || trigger === "handoff") {
      writeStoredFp(stateFp);
    }
    return { ok: true, skipped: true, changed: false, reason: "no_distillable_facts", writtenTopics: [] };
  }

  if (hasSymlinkAtPath(root.memoryRoot) || hasSymlinkAtPath(root.topicsDir) || !ensureSafeChildInRoot(root.memoryRoot, root.topicsDir)) {
    return { ok: false, skipped: true, changed: false, reason: "unsafe_path", writtenTopics: [] };
  }
  try {
    fs.mkdirSync(root.topicsDir, { recursive: true });
  } catch {
    return { ok: false, skipped: true, changed: false, reason: "mkdir_failed", writtenTopics: [] };
  }

  const totalLockBudgetMs = hookMode ? HOOK_LOCK_TIMEOUT_MS : DEFAULT_LOCK_TIMEOUT_MS;
  const totalDeadlineMs = nowFn() + totalLockBudgetMs;
  const remainingLockBudget = () => Math.max(0, totalDeadlineMs - nowFn());

  const maxTopicBytes = effectiveCfg.memoryMaxTopicBytes ?? DEFAULT_MAX_TOPIC_BYTES;
  const maxIndexLines = effectiveCfg.memoryMaxIndexLines ?? DEFAULT_MAX_INDEX_LINES;
  const writtenTopics = [];
  let anyChanged = false;
  let lastError = null;

  for (const [topicName, entries] of nonEmptyTopics) {
    const slug = sanitizeTopicSlug(topicName);
    if (!slug) continue;
    const topicPath = path.join(root.topicsDir, `${slug}.md`);
    const res = updateMemoryFileWithCas(
      topicPath,
      (currentBody) => mergeEntriesIntoTopicBody(currentBody, slug, entries, maxTopicBytes),
      {
        memoryRoot: root.memoryRoot,
        workspaceSlug: root.workspaceSlug,
        lockTimeoutMs: remainingLockBudget(),
        nowFn
      }
    );
    if (!res.ok) {
      lastError = res.reason || "topic_write_failed";
      continue;
    }
    if (res.changed) {
      anyChanged = true;
      writtenTopics.push({ topic: slug, rev: res.rev, filePath: topicPath });
    }
  }

  let indexResult = null;
  if (anyChanged || !fs.existsSync(root.indexPath)) {
    indexResult = updateMemoryFileWithCas(
      root.indexPath,
      (currentBody) => {
        const nextBody = buildMemoryIndexBody(root.topicsDir, {
          workspaceSlug: root.workspaceSlug,
          maxIndexLines
        });
        if (currentBody.trim() === nextBody.trim()) {
          return { changed: false, body: currentBody };
        }
        return { changed: true, body: nextBody };
      },
      {
        memoryRoot: root.memoryRoot,
        workspaceSlug: root.workspaceSlug,
        lockTimeoutMs: remainingLockBudget(),
        nowFn
      }
    );
    if (indexResult && !indexResult.ok) {
      lastError = lastError || indexResult.reason || "index_write_failed";
    }
  }

  let ftsSync = null;
  if (syncFts && store && (anyChanged || indexResult?.changed)) {
    try {
      ftsSync = syncMemoryBankToFts(store, { workspaceDir, cfg: effectiveCfg, homeDir });
    } catch {}
  }

  if (!lastError) {
    writeStoredFp(stateFp);
  }

  return {
    ok: !lastError,
    ...(lastError ? { error: lastError } : {}),
    memoryRoot: root.memoryRoot,
    changed: anyChanged,
    writtenTopics,
    indexRev: indexResult?.rev ?? null,
    ftsSync
  };
}

/**
 * Compact status summary for `ctx_doctor` (keeps doctor payload strictly within 8.4 KB cap).
 */
export function inspectMemoryBankStatus(store, { workspaceDir = "", cfg = null, homeDir = os.homedir() } = {}) {
  const effectiveCfg = cfg || getEffectiveConfig();
  const enabled = Boolean(effectiveCfg?.memoryBank);
  const autoDistill = effectiveCfg?.memoryAutoDistill !== false;
  const root = workspaceDir ? resolveMemoryRoot(workspaceDir, effectiveCfg, { homeDir }) : null;
  let exists = false;
  let topicCount = 0;
  let indexedSources = 0;

  if (root) {
    try {
      exists = fs.existsSync(root.memoryRoot) && !hasSymlinkAtPath(root.memoryRoot);
      if (exists && fs.existsSync(root.topicsDir) && !hasSymlinkAtPath(root.topicsDir)) {
        topicCount = fs
          .readdirSync(root.topicsDir, { withFileTypes: true })
          .filter((e) => e.isFile() && /\.md$/i.test(e.name) && !e.name.startsWith(".")).length;
      }
    } catch {}
    if (store?.db) {
      try {
        const escPrefix = root.sourcePrefix.replace(/[\\%_]/g, "\\$&");
        const row = store.db
          .prepare("SELECT COUNT(*) AS cnt FROM sources WHERE kind = 'memory' AND id LIKE ? ESCAPE '\\'")
          .get(`${escPrefix}%`);
        indexedSources = Number(row?.cnt || 0);
      } catch {}
    }
  }

  return {
    enabled,
    autoDistill,
    dir: root ? root.memoryRoot : effectiveCfg?.memoryDir || null,
    exists,
    topicCount,
    indexedSources
  };
}
