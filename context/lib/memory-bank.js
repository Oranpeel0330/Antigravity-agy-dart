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
import { checkCommandPreview } from "./failure-anchors.js";
import { restoreLegacyCheckpoint } from "./session-recovery.js";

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
export const DEFAULT_MAX_INDEX_BYTES = 25 * 1024;
export const DEFAULT_MAX_TOPIC_BYTES = 32768;
export const DEFAULT_CONSOLIDATION_WARN_RATIO = 0.75;
export const DEFAULT_LOCK_TIMEOUT_MS = 2500;
export const HOOK_LOCK_TIMEOUT_MS = 400;
export const DEFAULT_STALE_LOCK_MS = 15000;
export const STALE_PID_GRACE_MS = 2000;

const VALID_TOPIC_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const VALID_WS_HASH_RE = /^[0-9a-f]{12}$/;
const VALID_ENTRY_SLOT_RE = /^[a-z0-9][a-z0-9:._-]{0,63}$/;
const MEMORY_HEADER_RE =
  /^<!--\s*agy-dart-memory\s+rev:(\d+)\s+sha256:([0-9a-f]{12})\s+updated:([^\s>]+)(?:\s+workspace:([^\s>]+))?(?:\s+ws:([0-9a-f]{12}))?\s*-->\r?\n?/;
const ENTRY_FP_RE =
  /<!--\s*entry:([0-9a-f]{12})(?:\s+(?:slot:[a-z0-9][a-z0-9:._-]{0,63}|ws:[0-9a-f]{12}))*\s*-->/g;
const ENTRY_META_SINGLE_RE =
  /<!--\s*entry:([0-9a-f]{12})((?:\s+(?:slot:[a-z0-9][a-z0-9:._-]{0,63}|ws:[0-9a-f]{12}))*)\s*-->/;
const ENTRY_META_LINE_RE =
  /^\s*<!--\s*entry:[0-9a-f]{12}(?:\s+(?:slot:[a-z0-9][a-z0-9:._-]{0,63}|ws:[0-9a-f]{12}))*\s*-->\s*$/;

function parseEntryMetaComment(text) {
  const m = String(text || "").match(ENTRY_META_SINGLE_RE);
  if (!m) return null;
  const attrs = m[2] || "";
  const slotMatch = attrs.match(/\bslot:([a-z0-9][a-z0-9:._-]{0,63})\b/);
  const wsMatch = attrs.match(/\bws:([0-9a-f]{12})\b/);
  return {
    fp: m[1],
    slot: slotMatch ? slotMatch[1] : "",
    ws: wsMatch ? wsMatch[1] : ""
  };
}

function formatEntryMetaComment(fp, { slot = "", ws = "" } = {}) {
  const parts = [`entry:${fp}`];
  if (typeof slot === "string" && VALID_ENTRY_SLOT_RE.test(slot)) {
    parts.push(`slot:${slot}`);
  }
  if (typeof ws === "string" && VALID_WS_HASH_RE.test(ws)) {
    parts.push(`ws:${ws}`);
  }
  return `<!-- ${parts.join(" ")} -->`;
}
const OCCURRENCES_LINE_RE =
  /^-\s+\*\*Occurrences\*\*:\s*[×x](\d+)\s*\(first\s+(\d{4}-\d{2}-\d{2}|unknown),\s*last\s+(\d{4}-\d{2}-\d{2}|unknown)\)\s*$/i;
const MAX_BRAIN_MD_READ_BYTES = 24 * 1024;
const AUTO_SECTION_MARKER = "## Auto-Distilled Entries";
const AUTO_SECTION_COMMENT_MARKER = "<!-- agy-dart:auto-entries -->";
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
      const real =
        typeof fs.realpathSync.native === "function"
          ? fs.realpathSync.native(cursor)
          : fs.realpathSync(cursor);
      let realBase = real;
      if (process.platform === "win32") {
        const m = real.match(/^\\\\\?\\([a-zA-Z]:\\.*)$/);
        if (m) realBase = m[1];
      }
      return tail.length > 0 ? path.join(realBase, ...tail.reverse()) : realBase;
    } catch (err) {
      if (err?.code === "ENOENT" || isWinTransientLockError(err)) {
        try {
          if (fs.lstatSync(cursor).isSymbolicLink()) {
            return path.resolve(targetPath);
          }
        } catch {}
        const parent = path.dirname(cursor);
        if (parent === cursor) return path.resolve(targetPath);
        tail.push(path.basename(cursor));
        cursor = parent;
        continue;
      }
      return path.resolve(targetPath);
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
    const realRoot = resolveDeepestExistingCanonical(resolvedRoot);
    const realTarget = resolveDeepestExistingCanonical(resolvedTarget);
    if (!isPathInsideOrEqual(realTarget, realRoot)) return false;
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
  let isExternalCustomDir = false;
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
      isExternalCustomDir = !isPathInsideOrEqual(canonRoot, ws.canonicalPath);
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
    isCustomDir: Boolean(rawDir),
    isExternalCustomDir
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

function getLockSnapshotAgeMs(snap, now) {
  const ts =
    snap.acquiredAt > 0 && snap.mtimeMs > 0
      ? Math.min(snap.acquiredAt, snap.mtimeMs)
      : snap.acquiredAt || snap.mtimeMs || 0;
  return Math.max(0, now - ts);
}

function releaseReclaimGuard(reclaimGuardPath, token) {
  if (!token) return;
  try {
    const snap = readLockSnapshot(reclaimGuardPath);
    if (!snap.isSymlink && snap.ownerToken === token) {
      unlinkWithWinRetrySync(reclaimGuardPath, 3);
    }
  } catch {}
}

function tryAcquireReclaimGuard(reclaimGuardPath, nowFnOrTs, token) {
  const getNow = typeof nowFnOrTs === "function" ? nowFnOrTs : () => nowFnOrTs;
  for (let i = 0; i < 2; i++) {
    const now = getNow();
    try {
      const fd = fs.openSync(reclaimGuardPath, "wx", 0o600);
      let wroteGuard = false;
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, acquiredAt: now }), "utf8");
        try {
          fs.fsyncSync(fd);
        } catch {}
        wroteGuard = true;
      } finally {
        try {
          fs.closeSync(fd);
        } catch {}
        if (!wroteGuard) {
          unlinkWithWinRetrySync(reclaimGuardPath, 2);
        }
      }
      if (!wroteGuard) return false;
      return true;
    } catch (err) {
      if (err?.code !== "EEXIST") return false;
      try {
        const gSnap = readLockSnapshot(reclaimGuardPath);
        if (gSnap.isSymlink) return false;
        if (getLockSnapshotAgeMs(gSnap, now) >= RECLAIM_LOCK_STALE_MS) {
          // Re-verify identity & staleness right before evicting so a concurrently acquired live guard is never removed
          const verifyNow = getNow();
          const cur = readLockSnapshot(reclaimGuardPath);
          if (cur.isSymlink) return false;
          const sameIdentity = gSnap.ownerToken
            ? cur.ownerToken === gSnap.ownerToken
            : !cur.ownerToken && cur.ino === gSnap.ino && cur.mtimeMs === gSnap.mtimeMs;
          if (!sameIdentity || getLockSnapshotAgeMs(cur, verifyNow) < RECLAIM_LOCK_STALE_MS) {
            return false;
          }
          const staleMovePath = path.join(
            path.dirname(reclaimGuardPath),
            `${MEMORY_RECLAIM_LOCK_FILENAME}.stale.${token}`
          );
          try {
            fs.renameSync(reclaimGuardPath, staleMovePath);
            unlinkWithWinRetrySync(staleMovePath, 2);
            continue;
          } catch (renameErr) {
            if (renameErr?.code === "ENOENT") {
              continue;
            }
            return false;
          }
        }
      } catch (statErr) {
        if (statErr?.code === "ENOENT") {
          continue;
        }
      }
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
          if (tryAcquireReclaimGuard(reclaimGuardPath, nowFn, token)) {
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
              releaseReclaimGuard(reclaimGuardPath, token);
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
      workspaceHash: "",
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
    workspaceHash: match[5] || "",
    body: normalized.slice(match[0].length),
    diskSha256
  };
}

export function formatMemoryFileWithHeader(
  body,
  { rev = 1, updatedAt = new Date().toISOString(), workspaceSlug = "", workspaceHash = "" } = {}
) {
  const cleanBody = String(body || "").replace(/\r\n/g, "\n").replace(/^\n+/, "");
  const bodyWithTrailingNl = cleanBody ? (cleanBody.endsWith("\n") ? cleanBody : `${cleanBody}\n`) : "";
  const bodySha12 = sha256Hex(bodyWithTrailingNl).slice(0, 12);
  const safeSlug = sanitizeSlug(workspaceSlug, "");
  const safeWsHash = typeof workspaceHash === "string" && VALID_WS_HASH_RE.test(workspaceHash) ? workspaceHash : "";
  const wsPart = safeSlug ? ` workspace:${safeSlug}` : "";
  const wsHashPart = safeWsHash ? ` ws:${safeWsHash}` : "";
  const header = `<!-- agy-dart-memory rev:${Math.max(1, Math.floor(rev))} sha256:${bodySha12} updated:${updatedAt}${wsPart}${wsHashPart} -->`;
  return bodyWithTrailingNl ? `${header}\n${bodyWithTrailingNl}` : `${header}\n`;
}

export function readMemoryFileState(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      return {
        exists: false,
        invalid: true,
        hasHeader: false,
        rev: 0,
        body: "",
        diskSha256: sha256Hex(""),
        updatedAt: "",
        workspaceSlug: "",
        workspaceHash: "",
        size: 0,
        mtimeMs: 0
      };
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
      return {
        exists: false,
        invalid: false,
        hasHeader: false,
        rev: 0,
        body: "",
        diskSha256: sha256Hex(""),
        updatedAt: "",
        workspaceSlug: "",
        workspaceHash: "",
        size: 0,
        mtimeMs: 0
      };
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

function updateMemoryFileWhileLocked(
  resolvedRoot,
  resolvedFile,
  mutatorFn,
  {
    workspaceSlug = "",
    workspaceHash = "",
    preserveForeignWorkspaceHeader = false,
    expectedRev = null,
    nowFn = Date.now
  } = {}
) {
  if (!ensureSafeChildInRoot(resolvedRoot, resolvedFile)) {
    return { ok: false, reason: "unsafe_path" };
  }
  if (detectSensitiveFile(resolvedFile).sensitive) {
    return { ok: false, reason: "sensitive_path" };
  }
  const current = readMemoryFileState(resolvedFile);
  if (current.invalid) {
    return { ok: false, reason: "invalid_target_file" };
  }
  if (expectedRev !== null && expectedRev !== undefined && current.rev !== expectedRev) {
    return {
      ok: false,
      conflict: true,
      reason: "cas_revision_mismatch",
      expectedRev,
      actualRev: current.rev
    };
  }
  const mutated = mutatorFn(current.body, {
    rev: current.rev,
    exists: current.exists,
    updatedAt: current.updatedAt,
    hasHeader: current.hasHeader,
    workspaceSlug: current.workspaceSlug,
    workspaceHash: current.workspaceHash
  });
  if (!mutated || mutated.changed === false) {
    return {
      ok: true,
      changed: false,
      rev: current.rev,
      filePath: resolvedFile
    };
  }
  const redacted = redactSecrets(String(mutated.body || ""), { force: true });
  const nextRev = current.rev + 1;
  const updatedAt = new Date(nowFn()).toISOString();
  const keepHeader = preserveForeignWorkspaceHeader && current.exists;
  const headerSlug = keepHeader ? current.workspaceSlug : workspaceSlug;
  const headerHash = keepHeader ? current.workspaceHash : workspaceHash;
  const fullText = formatMemoryFileWithHeader(redacted.text, {
    rev: nextRev,
    updatedAt,
    workspaceSlug: headerSlug,
    workspaceHash: headerHash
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
    workspaceHash = "",
    preserveForeignWorkspaceHeader = false,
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
      updatedAt: before.updatedAt,
      hasHeader: before.hasHeader,
      workspaceSlug: before.workspaceSlug,
      workspaceHash: before.workspaceHash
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
        // Rewriting a shared topic cannot establish the owner of its legacy entries.
        const keepHeader = preserveForeignWorkspaceHeader && current.exists;
        const headerSlug = keepHeader ? current.workspaceSlug : workspaceSlug;
        const headerHash = keepHeader ? current.workspaceHash : workspaceHash;
        const fullText = formatMemoryFileWithHeader(redacted.text, {
          rev: nextRev,
          updatedAt,
          workspaceSlug: headerSlug,
          workspaceHash: headerHash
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

/**
 * Normalize volatile tokens (line/col numbers, ISO timestamps, clock times, durations,
 * UUIDs, hex addresses, temp directory paths) so recurring failure anchors map to a stable slot.
 */
export function normalizePitfallAnchor(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  return raw
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/gi, "<ts>")
    .replace(/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g, "<time>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
    .replace(/[A-Za-z]:[\\/](?:Users[\\/][^\\/\s]+[\\/]AppData[\\/]Local[\\/]Temp|Windows[\\/]Temp|tmp)[\\/][^\s:'")\]>`]+/gi, "<tmp>")
    .replace(/\/(?:private\/tmp|tmp|var\/folders\/[^\s/]+\/[^\s/]+\/T)\/[^\s:'")\]>`]+/gi, "<tmp>")
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|µs|us|ns|secs?|seconds?)\b/gi, "<dur>")
    .replace(/\b\d+(?:\.\d+)?s\b/g, "<dur>")
    .replace(/#L\d+(?:-L?\d+)?\b/gi, "#L<line>")
    .replace(/:\d+(?::\d+)+\b/g, ":<line>")
    .replace(/([A-Za-z0-9_.\-/\\]+):\d+\b/g, "$1:<line>")
    .replace(/\bline\s+\d+\b/gi, "line <line>")
    .replace(/\b0x[0-9a-f]{4,}\b/gi, "<hex>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function computePitfallSlot(kindLabel, cmd, anchor, key = "") {
  const normKind = String(kindLabel || "pitfall").trim().toLowerCase();
  const normCmd = key || normalizePitfallAnchor(String(cmd || ""));
  const normAnchor = normalizePitfallAnchor(String(anchor || ""));
  return `pitfall:${sha256Hex(`${normKind}|${normCmd}|${normAnchor}`).slice(0, 12)}`;
}

function isIsoDate(val) {
  return typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function earliestIsoDate(a, b) {
  if (isIsoDate(a) && isIsoDate(b)) return a <= b ? a : b;
  return isIsoDate(a) ? a : isIsoDate(b) ? b : "";
}

function latestIsoDate(a, b) {
  if (isIsoDate(a) && isIsoDate(b)) return a >= b ? a : b;
  return isIsoDate(a) ? a : isIsoDate(b) ? b : "";
}

function extractEntryMeta(entryBlock) {
  const text = String(entryBlock || "").replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const headingLine = lines[0] || "";
  const headingText = headingLine.startsWith("### ") ? headingLine.slice(4).trim() : headingLine.trim();
  const dateMatch = headingText.match(/^(\d{4}-\d{2}-\d{2})\b/);
  const date = dateMatch ? dateMatch[1] : "";
  const headingTitle = headingText.replace(/^\d{4}-\d{2}-\d{2}\s*[·\-—:|]\s*/, "").trim() || headingText;
  const meta = parseEntryMetaComment(text);
  const fp = meta ? meta.fp : "";
  const slot = meta ? meta.slot : "";
  const ws = meta ? meta.ws : "";

  let occurrences = null;
  for (let i = 1; i < lines.length; i++) {
    const om = OCCURRENCES_LINE_RE.exec(lines[i].trim());
    if (om) {
      const count = Math.max(1, Number.parseInt(om[1], 10) || 1);
      const firstDate = isIsoDate(om[2]) ? om[2] : "";
      const lastDate = isIsoDate(om[3]) ? om[3] : "";
      occurrences = { count, firstDate, lastDate };
      break;
    }
  }
  return { fp, slot, ws, date, headingLine, headingText, headingTitle, occurrences };
}

function mergePitfallBlocks(existingBlock, incomingBlock, { fallbackSlot = "" } = {}) {
  const prevMeta = extractEntryMeta(existingBlock);
  const nextMeta = extractEntryMeta(incomingBlock);
  const prevCount = prevMeta.occurrences ? prevMeta.occurrences.count : 1;
  const nextCount = nextMeta.occurrences ? nextMeta.occurrences.count : 1;
  const totalCount = prevCount + nextCount;

  const firstDate =
    earliestIsoDate(
      prevMeta.occurrences?.firstDate || prevMeta.date,
      nextMeta.occurrences?.firstDate || nextMeta.date
    ) ||
    prevMeta.date ||
    nextMeta.date;
  const lastDate =
    latestIsoDate(
      prevMeta.occurrences?.lastDate || prevMeta.date,
      nextMeta.occurrences?.lastDate || nextMeta.date
    ) ||
    nextMeta.date ||
    prevMeta.date;

  const title = nextMeta.headingTitle || prevMeta.headingTitle || "pitfall";
  const heading = firstDate ? `### ${firstDate} · ${title}` : `### ${title}`;
  const slot = nextMeta.slot || prevMeta.slot || fallbackSlot;
  const ws = nextMeta.ws || prevMeta.ws || "";
  const fp = nextMeta.fp || prevMeta.fp || sha256Hex(`${slot}|${title}|${totalCount}`).slice(0, 12);
  const comment = formatEntryMetaComment(fp, { slot, ws });

  const incomingLines = String(incomingBlock || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .slice(1)
    .filter((l) => {
      const t = l.trim();
      if (!t) return false;
      if (ENTRY_META_LINE_RE.test(t)) return false;
      if (OCCURRENCES_LINE_RE.test(t)) return false;
      return true;
    });

  const occFirst = firstDate || "unknown";
  const occLast = lastDate || occFirst;
  const occLine = `- **Occurrences**: ×${totalCount} (first ${occFirst}, last ${occLast})`;
  return [heading, comment, ...incomingLines, occLine].join("\n");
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
  workspaceHash = "",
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
  const safeWsHash =
    typeof workspaceHash === "string" && VALID_WS_HASH_RE.test(workspaceHash) ? workspaceHash : "";
  const byTopic = {
    decisions: [],
    pitfalls: [],
    sessions: []
  };

  const makeEntry = (topic, heading, lines, fpSeed, slot = "") => {
    const cleanHeading = flattenLine(heading, 110);
    const cleanLines = lines.map((l) => flattenLine(l, 200)).filter(Boolean);
    if (!cleanHeading || cleanLines.length === 0) return;
    const fp = sha256Hex(`${topic}|${safeWsHash ? `${safeWsHash}|` : ""}${fpSeed}`).slice(0, 12);
    const safeSlot =
      typeof slot === "string" && VALID_ENTRY_SLOT_RE.test(slot) ? slot : "";
    const metaComment = formatEntryMetaComment(fp, { slot: safeSlot, ws: safeWsHash });
    const block = [
      `### ${dateTag} · ${cleanHeading}`,
      metaComment,
      ...cleanLines.map((l) => `- ${l}`)
    ].join("\n");
    byTopic[topic].push({ fp, slot: safeSlot, ws: safeWsHash, dateTag, block });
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
      `plan|${brain.plan.title}|${brain.plan.sections.join("|")}|${brain.plan.bullets.join("|")}`,
      convFpId ? `plan:${convFpId}` : ""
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
      `walkthrough|${brain.walkthrough.title}|${brain.walkthrough.bullets.join("|")}`,
      convFpId ? `walkthrough:${convFpId}` : ""
    );
  }

  // 2. Pitfalls from failed verifications, unresolved failures, or stall diagnostics
  const modifiedFiles = Array.isArray(checkpoint?.modifiedFiles) ? checkpoint.modifiedFiles.filter(Boolean) : [];
  for (const [kindLabel, slot] of [
    ["test", checkpoint?.lastTest],
    ["build", checkpoint?.lastBuild]
  ]) {
    if (!slot || typeof slot !== "object") continue;
    // The fingerprint and replacement slot must agree before either preview
    // is shortened. The most recent command can itself be a short summary.
    const pending = Array.isArray(slot.unresolvedFailures) ? slot.unresolvedFailures : [];
    const primary = slot.checkKey && pending.find(f => f?.checkKey === slot.checkKey);
    const preview = (f, bytes) => checkCommandPreview(
      flattenLine(f.command || f.name || kindLabel, Number.MAX_SAFE_INTEGER), bytes, f.checkKey);
    if (!slot.ok) {
      const cmd = preview(primary || slot, 110);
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
        `fail|${kindLabel}|${slot.checkKey || cmd}|${isFiniteExplicitNumber(slot.exitCode) ? Number(slot.exitCode) : ""}|${anchor}|${convFpId}|${dateTag}`,
        computePitfallSlot(kindLabel, cmd, anchor, slot.checkKey)
      );
    }
    if (pending.length) {
      for (const uf of pending.slice(0, 2)) {
        if (!uf || (!slot.ok && (uf.checkKey && slot.checkKey
          ? uf.checkKey === slot.checkKey : uf.command === slot.command))) continue;
        const uCmd = preview(uf, 100);
        const uAnchor = pickFailureAnchor(uf);
        const uLines = [`**Unresolved ${kindLabel.toUpperCase()}**: ${wrapInlineCode(uCmd)}`];
        if (uAnchor) uLines.push(`**Error**: ${uAnchor}`);
        makeEntry(
          "pitfalls",
          `unresolved ${kindLabel}: ${uCmd}`,
          uLines,
          `unres|${kindLabel}|${uf.checkKey || uCmd}|${uAnchor}|${convFpId}|${dateTag}`,
          computePitfallSlot(`unres-${kindLabel}`, uCmd, uAnchor, uf.checkKey)
        );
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
    makeEntry(
      "pitfalls",
      `stall: ${stallContext.causeId}`,
      lines,
      `stall|${phase}|${stallContext.causeId}|${convFpId}|${dateTag}`,
      computePitfallSlot("stall", phase, stallContext.causeId)
    );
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
      `session|${convFpId}|${modifiedFiles.slice(0, 8).join(",")}|${checkpoint?.lastTest?.ok ?? ""}|${checkpoint?.lastTest?.command ?? ""}|${checkpoint?.lastBuild?.ok ?? ""}|${checkpoint?.lastBuild?.command ?? ""}|${brain?.tasks?.doneCount ?? ""}|${brain?.tasks?.total ?? ""}`,
      convFpId ? `session:${convFpId}` : ""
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
  let commentMarkerIdx = -1;
  let headingMarkerIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!fence) {
      const trimmedLine = line.trim();
      if (commentMarkerIdx === -1 && trimmedLine === AUTO_SECTION_COMMENT_MARKER) {
        commentMarkerIdx = i;
        break;
      }
      if (headingMarkerIdx === -1 && trimmedLine === AUTO_SECTION_MARKER) {
        headingMarkerIdx = i;
      }
    }
    fence = updateFenceState(line, fence);
  }
  const markerLineIdx = commentMarkerIdx !== -1 ? commentMarkerIdx : headingMarkerIdx;
  if (markerLineIdx === -1) {
    const trimmed = normalized.trim();
    const defaultTitle = `# Topic: ${topicName}\n\n${TOPIC_DESCRIPTIONS[topicName] || "Structured cross-window memory notes."}`;
    return {
      hasAutoSection: false,
      markerLine: AUTO_SECTION_MARKER,
      preamble: trimmed || defaultTitle,
      entries: [],
      postamble: ""
    };
  }
  const markerLine = lines[markerLineIdx].trim();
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
  return { hasAutoSection: true, markerLine, preamble, entries, postamble };
}

function renderTopicAutoBody({ preamble, markerLine = AUTO_SECTION_MARKER, entries = [], postamble = "" }) {
  const parts = [];
  if (preamble) parts.push(preamble);
  parts.push(markerLine || AUTO_SECTION_MARKER);
  if (entries.length > 0) parts.push(entries.join("\n\n"));
  if (postamble) parts.push(postamble);
  return `${parts.join("\n\n")}\n`;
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

function mergeEntriesIntoTopicBody(currentBody, topicName, incomingEntries, maxTopicBytes, root, fileHeader) {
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

  const { markerLine, preamble, entries, postamble } = splitTopicAutoEntries(currentBody, topicName);
  const { canMerge } = topicEntryOwnership(entries, fileHeader, root);
  const combined = [...entries];
  let replacedCount = 0;
  let mergedCount = 0;

  for (const e of novel) {
    let matchIdx = -1;
    if (e.slot) {
      for (let i = combined.length - 1; i >= 0; i--) {
        const meta = extractEntryMeta(combined[i]);
        if (meta.slot === e.slot && canMerge(meta.ws, e.ws)) {
          matchIdx = i;
          break;
        }
      }
    }
    if (matchIdx >= 0) {
      if (topicName === "pitfalls" || e.slot.startsWith("pitfall:")) {
        combined[matchIdx] = mergePitfallBlocks(combined[matchIdx], e.block, { fallbackSlot: e.slot });
        mergedCount += 1;
      } else if (topicName === "sessions" || e.slot.startsWith("session:")) {
        combined.splice(matchIdx, 1);
        combined.push(e.block);
        replacedCount += 1;
      } else {
        combined[matchIdx] = e.block;
        replacedCount += 1;
      }
    } else {
      combined.push(e.block);
    }
  }

  const rawBudget = Math.max(4096, Math.min(262144, Math.floor(Number(maxTopicBytes) || DEFAULT_MAX_TOPIC_BYTES)));
  const bodyBudget = Math.max(1024, rawBudget - HEADER_OVERHEAD_BYTES);

  const render = (list) => renderTopicAutoBody({ preamble, markerLine, entries: list, postamble });
  while (combined.length > 1 && Buffer.byteLength(render(combined), "utf8") > bodyBudget) {
    const oldestOwned = combined.findIndex((entry, idx) =>
      idx < combined.length - 1 && canMerge(extractEntryMeta(entry).ws, root.workspaceHash)
    );
    if (oldestOwned < 0) {
      return { changed: false, skipped: true, reason: "shared_topic_exceeds_budget", body: currentBody };
    }
    combined.splice(oldestOwned, 1);
  }
  let finalBody = render(combined);
  if (Buffer.byteLength(finalBody, "utf8") > bodyBudget) {
    if (!canMerge(extractEntryMeta(combined[0]).ws, root.workspaceHash)) {
      return { changed: false, skipped: true, reason: "shared_topic_exceeds_budget", body: currentBody };
    }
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
  return { changed: true, body: finalBody, addedCount: novel.length, replacedCount, mergedCount };
}

function summarizeTopicContent(raw, topicName, fallbackUpdated = "") {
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
  const updated = parsed.updatedAt ? parsed.updatedAt.slice(0, 10) : fallbackUpdated;
  const desc = TOPIC_DESCRIPTIONS[topicName] || title;
  return {
    topicName,
    desc: flattenLine(desc, 100),
    entryCount,
    updated
  };
}

function summarizeTopicFile(filePath, topicName) {
  const raw = readBoundedUtf8File(filePath, MAX_SYNC_FILE_BYTES);
  const parsed = parseMemoryFileHeader(raw);
  let fallbackUpdated = "";
  if (!parsed.updatedAt) {
    try {
      fallbackUpdated = new Date(fs.statSync(filePath).mtimeMs).toISOString().slice(0, 10);
    } catch {
      fallbackUpdated = "";
    }
  }
  return summarizeTopicContent(raw, topicName, fallbackUpdated);
}

function buildMemoryIndexBody(
  topicsDir,
  {
    workspaceSlug = "workspace",
    maxIndexLines = DEFAULT_MAX_INDEX_LINES,
    virtualUpsert = null,
    virtualRemove = null
  } = {}
) {
  const safeMaxLines = Math.max(20, Math.min(500, Math.floor(Number(maxIndexLines) || DEFAULT_MAX_INDEX_LINES)));
  const bodyMaxLines = Math.max(19, safeMaxLines - 1); // Reserve 1 line for <!-- agy-dart-memory ... --> header
  const removeSet =
    virtualRemove instanceof Set ? virtualRemove : new Set(Array.isArray(virtualRemove) ? virtualRemove : []);
  const upsertName = virtualUpsert?.topicName ? String(virtualUpsert.topicName) : "";
  const candidates = [];
  try {
    if (fs.existsSync(topicsDir) && !hasSymlinkAtPath(topicsDir)) {
      const dirEntries = fs.readdirSync(topicsDir, { withFileTypes: true });
      dirEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const ent of dirEntries) {
        if (!/\.md$/i.test(ent.name) || ent.name.startsWith(".")) continue;
        const topicName = ent.name.slice(0, -3);
        if (removeSet.has(topicName) || (upsertName && topicName === upsertName)) continue;
        const full = path.join(topicsDir, ent.name);
        if (hasSymlinkAtPath(full) || detectSensitiveFile(full).sensitive) continue;
        let st;
        try {
          st = fs.lstatSync(full);
        } catch {
          continue;
        }
        if (!st.isFile() || st.size > MAX_SYNC_FILE_BYTES) continue;
        candidates.push({
          sortKey: ent.name,
          rel: `${MEMORY_TOPICS_DIRNAME}/${ent.name}`,
          ...summarizeTopicFile(full, topicName)
        });
      }
    }
  } catch {}

  if (upsertName && typeof virtualUpsert?.rawText === "string") {
    const fileName = `${upsertName}.md`;
    candidates.push({
      sortKey: fileName,
      rel: `${MEMORY_TOPICS_DIRNAME}/${fileName}`,
      ...summarizeTopicContent(
        virtualUpsert.rawText,
        upsertName,
        virtualUpsert.updatedAt ? String(virtualUpsert.updatedAt).slice(0, 10) : ""
      )
    });
  }

  candidates.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  const items = candidates.slice(0, MAX_SYNC_TOPIC_FILES);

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
      const linkPart = `- [${item.topicName}](${item.rel})`;
      const suffix = ` (${countNote}${dateNote})`;
      const sep = " — ";
      const availDesc = 150 - linkPart.length - sep.length - suffix.length;
      const sliceUtf16Safe = (str, maxLen) => {
        const limit = Math.max(0, Math.floor(Number(maxLen) || 0));
        if (!str || limit === 0) return "";
        if (str.length <= limit) return str;
        let end = limit;
        const code = str.charCodeAt(end - 1);
        if (code >= 0xd800 && code <= 0xdbff) end -= 1;
        return str.slice(0, end);
      };
      if (availDesc >= 4) {
        const rawDesc = String(item.desc || item.topicName);
        const desc = rawDesc.length > availDesc ? `${sliceUtf16Safe(rawDesc, availDesc - 1).trimEnd()}…` : rawDesc;
        lines.push(`${linkPart}${sep}${desc}${suffix}`);
      } else {
        const compactLine = `${linkPart} (${countNote})`;
        lines.push(compactLine.length <= 150 ? compactLine : sliceUtf16Safe(linkPart, 150));
      }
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
  let checkpointSessionId = effectiveSid;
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
          checkpointSessionId = effectiveConvId;
        }
      }
    } catch {
      cp = null;
    }
  }

  const brain = inspectBrainSummaries(effectiveConvId, brainRoots);

  // Fast fingerprint skip so repeated Stop / handoff ticks without checkpoint/artifact delta cost <1ms
  const fpMetaKey = effectiveConvId ? `memory_distill_fp:${effectiveConvId}` : "";
  const checks = [cp?.lastTest, cp?.lastBuild].map(slot =>
    Array.isArray(slot?.unresolvedFailures) ? slot.unresolvedFailures.slice(0, 2).map(f => f?.checkKey) : []);
  const stateFp = sha256Hex(
    JSON.stringify({
      root: root.memoryRoot,
      cpAt: cp?.updatedAt || "",
      cpMod: cp?.modifiedFileCount || 0,
      tAt: cp?.lastTest?.at || "",
      bAt: cp?.lastBuild?.at || "",
      // Revisit old pending checks once, without invalidating unrelated memories.
      checks: checks.some(items => items.length) ? checks : undefined,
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
    workspaceHash: root.workspaceHash,
    checkpoint: restoreLegacyCheckpoint(effectiveConvId, cp, {
      checkpointSessionId, brainRoots,
      includeDefaultRoots: !process.env.NODE_TEST_CONTEXT && process.env.AGY_DART_TEST_DISABLE_DEFAULT_BRAIN_ROOTS !== "1"
    }),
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
      (currentBody, fileHeader) => mergeEntriesIntoTopicBody(currentBody, slug, entries, maxTopicBytes, root, fileHeader),
      {
        memoryRoot: root.memoryRoot,
        workspaceSlug: root.workspaceSlug,
        workspaceHash: root.workspaceHash,
        preserveForeignWorkspaceHeader: true,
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
        workspaceHash: root.workspaceHash,
        preserveForeignWorkspaceHeader: true,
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

const AUDIT_RELATIVE_TIME_RE =
  /(明天|后天|昨天|下周|上周|本周|本月|下月|下个月|近期|临时|暂定)|\b(tomorrow|yesterday|next\s+week|this\s+week|last\s+week|this\s+month|next\s+month|this\s+quarter|next\s+quarter|by\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|temporar(?:y|ily))\b/gi;
const AUDIT_ISO_DATE_RE = /\b20\d{2}-\d{2}-\d{2}\b/;
const AUDIT_DATED_MILESTONE_RE =
  /(?:trigger=|conv=|branch=|head=|Modified \(\d+\)|Tasks:\s*\d+\/\d+|\bdone\b|walkthrough|milestone|one-off|一次性|里程碑|已完结|已完成|已修复|已合并|阶段\d|Stage\s*\d|Wave\s*\d)/i;
const AUDIT_REPO_PREFIX_RE =
  /^(?:src|lib|bin|scripts|tests|test|hooks|context|fast|skills|rules|sidecars|docs|packages|apps|cmd|internal|pkg|config|\.agents|\.github)\//i;
const AUDIT_FILE_EXT_RE = /\.[a-z][a-z0-9]{0,7}$/i;
const AUDIT_URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const AUDIT_NON_REPO_FIRST_SEGS = new Set([
  "http",
  "https",
  "tls",
  "ssl",
  "ssh",
  "tcp",
  "udp",
  "dns",
  "ws",
  "wss",
  "grpc",
  "oauth",
  "oidc",
  "jwt",
  "node",
  "nodejs",
  "python",
  "python3",
  "ruby",
  "java",
  "go",
  "rust",
  "chrome",
  "chromium",
  "firefox",
  "safari",
  "edge",
  "webkit",
  "mozilla",
  "electron",
  "sqlite",
  "openssl",
  "release",
  "releases",
  "origin",
  "upstream",
  "refs",
  "heads",
  "tags",
  "remotes",
  "hotfix",
  "feature",
  "bugfix"
]);
const AUDIT_VERSION_FIRST_SEG_RE = /^v\d+(?:\.\d+)*(?:-[a-z0-9.-]+)?$/i;
const AUDIT_DOMAIN_FIRST_SEG_RE =
  /^(?:localhost(?::\d{1,5})?|\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?){2,}(?::\d{1,5})?|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|dev|app|ai|edu|gov|co|me|gg|xyz|cloud|info|biz|cn|uk|de|jp|fr|au|ca|eu|local|internal|localhost|arpa|example|invalid)(?::\d{1,5})?)$/i;
const AUDIT_SIMILARITY_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "this",
  "that",
  "have",
  "will",
  "into",
  "check",
  "fail",
  "pass",
  "source",
  "context",
  "root",
  "cause",
  "anchor",
  "touched",
  "files",
  "modified",
  "error",
  "test",
  "build",
  "entry",
  "topic",
  "updated",
  "trigger",
  "auto",
  "distilled",
  "entries"
]);

function parseTopicEntriesForAudit(body, topicName, fallbackDate = "") {
  const normalized = String(body || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const entries = [];
  let fence = null;
  let current = null;

  const finalize = (item, idx) => {
    if (!item) return;
    const rawBlock = item.lines.join("\n").trim();
    if (!rawBlock) return;
    const meta = parseEntryMetaComment(rawBlock);
    const fp = meta ? meta.fp : sha256Hex(`${topicName}|${idx}|${item.heading}`).slice(0, 12);
    const slot = meta ? meta.slot : "";
    const ws = meta ? meta.ws : "";
    const dateMatch = item.heading.match(/^(\d{4}-\d{2}-\d{2})\b/);
    const createdDate = dateMatch ? dateMatch[1] : fallbackDate;
    const headingTitle = item.heading.replace(/^\d{4}-\d{2}-\d{2}\s*[·\-—:|]\s*/, "").trim() || item.heading;
    const bodyLines = item.lines
      .slice(1)
      .filter((l) => !ENTRY_META_LINE_RE.test(l));
    entries.push({
      fp,
      slot,
      ws,
      heading: item.heading,
      headingTitle,
      createdDate,
      bodyLines,
      rawBlock
    });
  };

  for (const line of lines) {
    if (!fence && line.startsWith("### ")) {
      if (current) finalize(current, entries.length);
      current = { heading: line.slice(4).trim(), lines: [line] };
    } else if (current) {
      if (!fence && /^#{1,2}\s/.test(line) && !line.startsWith("### ")) {
        finalize(current, entries.length);
        current = null;
      } else {
        current.lines.push(line);
      }
    }
    fence = updateFenceState(line, fence);
  }
  if (current) finalize(current, entries.length);

  if (entries.length === 0 && normalized.trim()) {
    const bodyLines = lines.filter((l) => !/^\s*#\s/.test(l) && l.trim().length > 0);
    if (bodyLines.length > 0) {
      entries.push({
        fp: sha256Hex(`${topicName}|body|${normalized.slice(0, 256)}`).slice(0, 12),
        slot: "",
        ws: "",
        heading: topicName,
        headingTitle: topicName,
        createdDate: fallbackDate,
        bodyLines,
        rawBlock: normalized.trim()
      });
    }
  }

  return entries;
}

function extractInlineCodeSpansOutsideFences(lines) {
  const spans = [];
  let fence = null;
  for (const line of lines) {
    const nextFence = updateFenceState(line, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence) continue;
    let i = 0;
    while (i < line.length) {
      if (line[i] !== "`") {
        i += 1;
        continue;
      }
      let tickLen = 0;
      while (i + tickLen < line.length && line[i + tickLen] === "`") tickLen += 1;
      const delim = "`".repeat(tickLen);
      const closeIdx = line.indexOf(delim, i + tickLen);
      if (closeIdx === -1) break;
      const inner = line.slice(i + tickLen, closeIdx).trim();
      if (inner) spans.push(inner);
      i = closeIdx + tickLen;
    }
  }
  return spans;
}

function normalizeCandidateRepoPath(rawSpan, memoryRoot) {
  let s = String(rawSpan || "").trim();
  if (!s || s.length < 3 || s.length > 180) return "";
  if (/\s/.test(s) || s.startsWith("-") || AUDIT_URL_SCHEME_RE.test(s)) return "";
  if (/[*?<>|$(){};=&"']/.test(s)) return "";
  s = s.replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/:L?\d+(?:[-:]L?\d+)?$/i, "");
  s = s.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!s.includes("/") || s.startsWith("/") || s.startsWith("~") || /^[a-zA-Z]:\//.test(s)) return "";
  const segments = s.split("/").filter(Boolean);
  if (segments.length < 2 || segments.some((seg) => seg === "." || seg === "..")) return "";

  const firstSegLower = segments[0].toLowerCase();
  if (
    AUDIT_NON_REPO_FIRST_SEGS.has(firstSegLower) ||
    AUDIT_VERSION_FIRST_SEG_RE.test(firstSegLower) ||
    AUDIT_DOMAIN_FIRST_SEG_RE.test(firstSegLower)
  ) {
    return "";
  }

  // Ignore links to topics inside the memory bank itself when they exist under memoryRoot
  if (segments[0] === MEMORY_TOPICS_DIRNAME && memoryRoot) {
    const memCand = path.resolve(memoryRoot, s);
    if (ensureSafeChildInRoot(memoryRoot, memCand) && fs.existsSync(memCand)) {
      return "";
    }
  }

  const lastSeg = segments[segments.length - 1];
  const looksLikeFilePath =
    AUDIT_FILE_EXT_RE.test(lastSeg) || s.endsWith("/") || AUDIT_REPO_PREFIX_RE.test(s);
  if (!looksLikeFilePath) return "";
  return s;
}

function resolveExistingRootOrAbsWorkspaceFile(rawSpan, workspacePath, memoryRoot) {
  if (!workspacePath) return null;
  let s = String(rawSpan || "").trim();
  if (!s || s.length > 512 || s.includes("\0")) return null;
  if (s.startsWith("-") || AUDIT_URL_SCHEME_RE.test(s)) return null;
  if (/[*?<>|$(){};=&"'\r\n\t]/.test(s)) return null;
  s = s.replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/:L?\d+(?:[-:]L?\d+)?$/i, "");
  if (!s) return null;

  const memoryRootIsWorkspace =
    Boolean(memoryRoot) &&
    isPathInsideOrEqual(memoryRoot, workspacePath) &&
    isPathInsideOrEqual(workspacePath, memoryRoot);
  const isInsideMemoryBank = (candPath) =>
    Boolean(memoryRoot) && !memoryRootIsWorkspace && isPathInsideOrEqual(candPath, memoryRoot);

  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(s);
  const isPosixAbs = s.startsWith("/") && !s.startsWith("//");
  const isAbs = isWinAbs || isPosixAbs || path.isAbsolute(s);

  if (isAbs) {
    if (isUncPath(s)) return null;
    const rawAbs = path.resolve(s);
    const realCand = resolveCanonicalIfExists(rawAbs);
    if (!isPathInsideOrEqual(realCand, workspacePath)) return null;
    const effectiveAbs = isPathInsideOrEqual(rawAbs, workspacePath) ? rawAbs : realCand;
    const rel = path.relative(workspacePath, effectiveAbs).replace(/\\/g, "/");
    if (!rel || rel === "." || rel.startsWith("..")) return null;
    if (isInsideMemoryBank(effectiveAbs) || isInsideMemoryBank(realCand)) return null;
    try {
      const st = fs.statSync(effectiveAbs);
      if (!st.isFile()) return null;
      return { normRel: rel, absCand: effectiveAbs };
    } catch {
      return null;
    }
  }

  // Root-level single-segment (or existing workspace-relative) file reference, e.g. `README.md`, `./package.json`, `Makefile`
  const relCand = s.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!relCand || relCand.startsWith("/") || relCand.startsWith("~") || /^[a-zA-Z]:/.test(relCand)) {
    return null;
  }
  const segments = relCand.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === "." || seg === "..")) {
    return null;
  }
  const absCand = path.resolve(workspacePath, relCand);
  if (!isPathInsideOrEqual(absCand, workspacePath)) return null;
  if (isInsideMemoryBank(absCand)) return null;
  try {
    const st = fs.statSync(absCand);
    if (!st.isFile()) return null;
    const realCand = resolveCanonicalIfExists(absCand);
    if (!isPathInsideOrEqual(realCand, workspacePath)) return null;
    if (isInsideMemoryBank(realCand)) return null;
    return { normRel: relCand, absCand };
  } catch {
    return null;
  }
}

function resolveEntryWorkspaceOwnership(
  entryWs,
  {
    fileHeader = null,
    workspaceHash = "",
    workspaceSlug = "",
    isExternalCustomDir = false,
    hasForeignWsEntries = false
  } = {}
) {
  if (entryWs) {
    return !workspaceHash || entryWs === workspaceHash;
  }
  const headerWsHash = fileHeader?.workspaceHash || "";
  const headerWsSlug = fileHeader?.workspaceSlug || "";
  const headerBelongsToOtherWorkspace = Boolean(
    (headerWsHash && workspaceHash && headerWsHash !== workspaceHash) ||
      (!headerWsHash && headerWsSlug && workspaceSlug && headerWsSlug !== workspaceSlug)
  );
  if (headerBelongsToOtherWorkspace) {
    return false;
  }
  // Two projects may share a basename. A legacy slug alone cannot authorize
  // cleanup of an entry stored outside the workspace.
  if (isExternalCustomDir && (!headerWsHash || hasForeignWsEntries)) {
    return false;
  }
  return true;
}

function topicEntryOwnership(entries, fileHeader, { workspaceHash, workspaceSlug, isExternalCustomDir }) {
  const hasForeignWsEntries = isExternalCustomDir && entries.some((entry) => {
    const ws = extractEntryMeta(entry).ws;
    return ws && ws !== workspaceHash;
  });
  const ownsEntry = (ws) => resolveEntryWorkspaceOwnership(ws, {
    fileHeader, workspaceHash, workspaceSlug, isExternalCustomDir, hasForeignWsEntries
  });
  const canMerge = (leftWs, rightWs) =>
    ownsEntry(leftWs) && ownsEntry(rightWs) &&
    (leftWs === rightWs || !isExternalCustomDir || fileHeader.workspaceHash === workspaceHash);
  return { ownsEntry, canMerge };
}

function extractSimilarityTokens(entry) {
  const text = `${entry.headingTitle || ""}\n${(entry.bodyLines || []).join("\n")}`
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\b20\d{2}-\d{2}-\d{2}\b/g, " ")
    .toLowerCase();
  const tokens = new Set();

  const words = text.match(/[a-z0-9_]{2,}/g) || [];
  for (const w of words) {
    if (AUDIT_SIMILARITY_STOPWORDS.has(w) || /^\d+$/.test(w)) continue;
    tokens.add(w);
  }

  const cjkRuns = text.match(/[\u4e00-\u9fff]+/g) || [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        tokens.add(run.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

function jaccardSimilarity(setA, setB) {
  if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;
  const [small, large] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
  let inter = 0;
  for (const tok of small) {
    if (large.has(tok)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Strictly read-only, 0-Token health audit for a workspace's Markdown memory bank.
 * Detects quota pressure (>=75%), stale workspace paths, unanchored relative time terms,
 * near-duplicate entries (Jaccard >= 0.55), and dated one-off milestones (>30d).
 */
export function auditMemoryBank({
  workspaceDir = "",
  cfg = null,
  homeDir = os.homedir(),
  memoryDir = null,
  nowFn = Date.now,
  staleDays = 30,
  dupThreshold = 0.55
} = {}) {
  const effectiveCfg = cfg || getEffectiveConfig();
  const root = resolveMemoryRoot(workspaceDir, effectiveCfg, {
    homeDir,
    ...(memoryDir ? { memoryDir } : {})
  });
  if (!root) {
    return {
      ok: false,
      reason: "invalid_memory_root",
      needsConsolidation: false,
      index: null,
      topics: [],
      stalePaths: [],
      relativeTimeHits: [],
      duplicateCandidates: [],
      datedCandidates: [],
      summary: {
        topicCount: 0,
        overQuotaTopics: 0,
        stalePathCount: 0,
        relativeTimeCount: 0,
        duplicatePairCount: 0,
        datedCandidateCount: 0
      },
      recommendations: []
    };
  }

  const maxIndexLines = Math.max(
    20,
    Math.min(500, Math.floor(Number(effectiveCfg?.memoryMaxIndexLines) || DEFAULT_MAX_INDEX_LINES))
  );
  const maxIndexBytes = DEFAULT_MAX_INDEX_BYTES;
  const maxTopicBytes = Math.max(
    4096,
    Math.min(262144, Math.floor(Number(effectiveCfg?.memoryMaxTopicBytes) || DEFAULT_MAX_TOPIC_BYTES))
  );
  const safeStaleDays = Number.isFinite(Number(staleDays)) && Number(staleDays) >= 1 ? Math.floor(Number(staleDays)) : 30;
  const safeDupThreshold =
    Number.isFinite(Number(dupThreshold)) && Number(dupThreshold) > 0 && Number(dupThreshold) <= 1
      ? Number(dupThreshold)
      : 0.55;
  const nowMs = nowFn();

  const rootExists = fs.existsSync(root.memoryRoot) && !hasSymlinkAtPath(root.memoryRoot);
  const indexInfo = {
    exists: false,
    rev: 0,
    updatedAt: "",
    lines: 0,
    maxLines: maxIndexLines,
    linePct: 0,
    bytes: 0,
    maxBytes: maxIndexBytes,
    bytePct: 0,
    needsConsolidation: false
  };

  if (
    rootExists &&
    ensureSafeChildInRoot(root.memoryRoot, root.indexPath) &&
    !detectSensitiveFile(root.indexPath).sensitive
  ) {
    let idxStat = null;
    try {
      idxStat = fs.lstatSync(root.indexPath);
    } catch {}
    if (idxStat && !idxStat.isSymbolicLink() && idxStat.isFile() && idxStat.size <= MAX_SYNC_FILE_BYTES) {
      const idxState = readMemoryFileState(root.indexPath);
      if (idxState.exists && !idxState.invalid) {
        const bodyTrimmed = idxState.body.endsWith("\n") ? idxState.body.slice(0, -1) : idxState.body;
        const bodyLines = bodyTrimmed ? bodyTrimmed.split("\n").length : 0;
        const lineCount = (idxState.hasHeader ? 1 : 0) + bodyLines;
        indexInfo.exists = true;
        indexInfo.rev = idxState.rev;
        indexInfo.updatedAt = idxState.updatedAt || "";
        indexInfo.lines = lineCount;
        indexInfo.bytes = idxState.size;
        indexInfo.linePct = Number(((lineCount / maxIndexLines) * 100).toFixed(1));
        indexInfo.bytePct = Number(((idxState.size / maxIndexBytes) * 100).toFixed(1));
        indexInfo.needsConsolidation =
          lineCount / maxIndexLines >= DEFAULT_CONSOLIDATION_WARN_RATIO ||
          idxState.size / maxIndexBytes >= DEFAULT_CONSOLIDATION_WARN_RATIO;
      }
    }
  }

  const topics = [];
  const stalePaths = [];
  const relativeTimeHits = [];
  const duplicateCandidates = [];
  const datedCandidates = [];

  if (
    rootExists &&
    fs.existsSync(root.topicsDir) &&
    !hasSymlinkAtPath(root.topicsDir) &&
    ensureSafeChildInRoot(root.memoryRoot, root.topicsDir)
  ) {
    let dirEntries = [];
    try {
      dirEntries = fs.readdirSync(root.topicsDir, { withFileTypes: true });
    } catch {
      dirEntries = [];
    }
    dirEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    let scannedTopics = 0;
    for (const ent of dirEntries) {
      if (!/\.md$/i.test(ent.name) || ent.name.startsWith(".")) continue;
      if (scannedTopics >= MAX_SYNC_TOPIC_FILES) break;
      const fullPath = path.join(root.topicsDir, ent.name);
      if (!ensureSafeChildInRoot(root.memoryRoot, fullPath) || detectSensitiveFile(fullPath).sensitive) {
        continue;
      }
      let topicStat = null;
      try {
        topicStat = fs.lstatSync(fullPath);
      } catch {
        continue;
      }
      if (topicStat.isSymbolicLink() || !topicStat.isFile() || topicStat.size > MAX_SYNC_FILE_BYTES) {
        continue;
      }
      const state = readMemoryFileState(fullPath);
      if (!state.exists || state.invalid || state.size > MAX_SYNC_FILE_BYTES) continue;
      scannedTopics += 1;

      const topicName = ent.name.slice(0, -3);
      const fallbackDate = state.updatedAt
        ? state.updatedAt.slice(0, 10)
        : state.mtimeMs
          ? new Date(state.mtimeMs).toISOString().slice(0, 10)
          : "";
      const entries = parseTopicEntriesForAudit(state.body, topicName, fallbackDate);
      const usagePct = Number(((state.size / maxTopicBytes) * 100).toFixed(1));
      const overQuota = state.size / maxTopicBytes >= DEFAULT_CONSOLIDATION_WARN_RATIO;

      topics.push({
        topic: topicName,
        relPath: `${MEMORY_TOPICS_DIRNAME}/${ent.name}`,
        rev: state.rev,
        updatedAt: state.updatedAt || "",
        bytes: state.size,
        maxBytes: maxTopicBytes,
        usagePct,
        entryCount: entries.length,
        needsConsolidation: overQuota
      });

      const hasForeignWsEntries = Boolean(
        root.workspaceHash &&
          entries.some((e) => Boolean(e.ws && e.ws !== root.workspaceHash))
      );

      const entryTokenSets = [];
      for (const entry of entries) {
        // 1. Stale repo-relative paths inside backticks (only for entries owned by this workspace)
        const checkWorkspacePaths = resolveEntryWorkspaceOwnership(entry.ws, {
          fileHeader: state,
          workspaceHash: root.workspaceHash,
          workspaceSlug: root.workspaceSlug,
          isExternalCustomDir: root.isExternalCustomDir,
          hasForeignWsEntries
        });
        const seenStaleForEntry = new Set();
        const spans = checkWorkspacePaths
          ? extractInlineCodeSpansOutsideFences([entry.headingTitle, ...entry.bodyLines])
          : [];
        for (const span of spans) {
          const normRel = normalizeCandidateRepoPath(span, root.memoryRoot);
          if (!normRel || seenStaleForEntry.has(normRel)) continue;
          const absCand = path.resolve(root.workspacePath, normRel);
          if (!isPathInsideOrEqual(absCand, root.workspacePath)) continue;
          if (!fs.existsSync(absCand)) {
            seenStaleForEntry.add(normRel);
            stalePaths.push({
              topic: topicName,
              entryFp: entry.fp,
              heading: flattenLine(entry.heading, 96),
              path: normRel
            });
          }
        }

        // 2. Unanchored relative time terms
        const matchedTerms = new Set();
        let firstHitLine = "";
        let fence = null;
        for (const line of [entry.headingTitle, ...entry.bodyLines]) {
          const nextFence = updateFenceState(line, fence);
          if (nextFence !== fence) {
            fence = nextFence;
            continue;
          }
          if (fence) continue;
          if (AUDIT_ISO_DATE_RE.test(line)) continue;
          AUDIT_RELATIVE_TIME_RE.lastIndex = 0;
          let m;
          while ((m = AUDIT_RELATIVE_TIME_RE.exec(line)) !== null) {
            matchedTerms.add(m[0]);
            if (!firstHitLine) firstHitLine = line;
          }
        }
        if (matchedTerms.size > 0) {
          relativeTimeHits.push({
            topic: topicName,
            entryFp: entry.fp,
            createdDate: entry.createdDate || "",
            matchedTerms: Array.from(matchedTerms),
            excerpt: flattenLine(firstHitLine, 120)
          });
        }

        // 3. Tokenize for near-duplicate detection
        entryTokenSets.push({
          entry,
          tokens: extractSimilarityTokens(entry)
        });

        // 4. Dated one-off milestone candidates (>30d in sessions.md / decisions.md)
        if ((topicName === "sessions" || topicName === "decisions") && /^\d{4}-\d{2}-\d{2}$/.test(entry.createdDate)) {
          const createdMs = Date.parse(`${entry.createdDate}T00:00:00Z`);
          if (Number.isFinite(createdMs)) {
            const ageDays = Math.floor((nowMs - createdMs) / 86_400_000);
            if (ageDays > safeStaleDays && (topicName === "sessions" || AUDIT_DATED_MILESTONE_RE.test(entry.rawBlock))) {
              datedCandidates.push({
                topic: topicName,
                entryFp: entry.fp,
                createdDate: entry.createdDate,
                ageDays,
                heading: flattenLine(entry.heading, 96)
              });
            }
          }
        }
      }

      // Pairwise Jaccard similarity inside the same topic across distinct fingerprints
      for (let i = 0; i < entryTokenSets.length; i++) {
        const a = entryTokenSets[i];
        if (a.tokens.size < 3) continue;
        for (let j = i + 1; j < entryTokenSets.length; j++) {
          const b = entryTokenSets[j];
          if (b.tokens.size < 3 || a.entry.fp === b.entry.fp) continue;
          const sim = jaccardSimilarity(a.tokens, b.tokens);
          if (sim >= safeDupThreshold) {
            duplicateCandidates.push({
              topic: topicName,
              similarity: Number(sim.toFixed(3)),
              entryA: { fp: a.entry.fp, heading: flattenLine(a.entry.heading, 88) },
              entryB: { fp: b.entry.fp, heading: flattenLine(b.entry.heading, 88) }
            });
          }
        }
      }
    }
  }

  duplicateCandidates.sort((a, b) => b.similarity - a.similarity);
  const cappedDuplicates = duplicateCandidates.slice(0, 30);
  const overQuotaTopics = topics.filter((t) => t.needsConsolidation).length;
  const needsConsolidation = Boolean(
    indexInfo.needsConsolidation ||
      overQuotaTopics > 0 ||
      stalePaths.length > 0 ||
      relativeTimeHits.length > 0 ||
      cappedDuplicates.length > 0 ||
      datedCandidates.length > 0
  );

  const recommendations = [];
  if (overQuotaTopics > 0 || indexInfo.needsConsolidation) {
    recommendations.push("Quota pressure >=75%: consolidate bulky topics and keep MEMORY.md concise (<=200 lines / <=25 KB).");
  }
  if (stalePaths.length > 0) {
    recommendations.push(`Remove or update ${stalePaths.length} stale path reference(s) pointing to missing workspace files.`);
  }
  if (relativeTimeHits.length > 0) {
    recommendations.push(`Anchor ${relativeTimeHits.length} relative-time note(s) to explicit YYYY-MM-DD dates.`);
  }
  if (cappedDuplicates.length > 0) {
    recommendations.push(`Merge ${cappedDuplicates.length} near-duplicate entry pair(s) into distilled durable lessons.`);
  }
  if (datedCandidates.length > 0) {
    recommendations.push(`Retire or distill ${datedCandidates.length} dated milestone entry(ies) older than ${safeStaleDays} days.`);
  }

  return {
    ok: true,
    enabled: Boolean(effectiveCfg?.memoryBank),
    memoryRoot: root.memoryRoot,
    workspacePath: root.workspacePath,
    workspaceSlug: root.workspaceSlug,
    exists: rootExists,
    needsConsolidation,
    index: indexInfo,
    topics,
    stalePaths,
    relativeTimeHits,
    duplicateCandidates: cappedDuplicates,
    datedCandidates,
    summary: {
      topicCount: topics.length,
      overQuotaTopics,
      stalePathCount: stalePaths.length,
      relativeTimeCount: relativeTimeHits.length,
      duplicatePairCount: cappedDuplicates.length,
      datedCandidateCount: datedCandidates.length
    },
    recommendations
  };
}

/**
 * Concurrency-safe writeback primitive for consolidated topic Markdown.
 * Enforces topic slug & symlink validation, mandatory secret redaction, topic byte budget,
 * revision CAS via `updateMemoryFileWithCas`, safe topic retirement under `withMemoryLock`,
 * `MEMORY.md` index rebuild, and optional incremental FTS5 sync.
 */
export function applyConsolidatedMemory({
  workspaceDir = "",
  topic = "",
  content = "",
  expectedRev = null,
  retireTopics = [],
  dryRun = false,
  store = null,
  cfg = null,
  homeDir = os.homedir(),
  memoryDir = null,
  lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
  nowFn = Date.now
} = {}) {
  const effectiveCfg = cfg || getEffectiveConfig();
  const root = resolveMemoryRoot(workspaceDir, effectiveCfg, {
    homeDir,
    ...(memoryDir ? { memoryDir } : {})
  });
  if (!root) {
    return { ok: false, reason: "invalid_memory_root" };
  }

  const rawTopic = typeof topic === "string" ? topic.trim() : "";
  if (!rawTopic || !VALID_TOPIC_SLUG_RE.test(rawTopic)) {
    return { ok: false, reason: "invalid_topic_slug", topic: rawTopic };
  }

  if (typeof content !== "string") {
    return { ok: false, reason: "invalid_content" };
  }
  const strippedBody = parseMemoryFileHeader(content).body.trim();
  if (!strippedBody) {
    return { ok: false, reason: "empty_content" };
  }

  let normalizedExpectedRev = null;
  if (expectedRev !== null && expectedRev !== undefined && expectedRev !== "") {
    const parsedRev = Number(expectedRev);
    if (!Number.isInteger(parsedRev) || parsedRev < 0) {
      return { ok: false, reason: "invalid_expected_rev", expectedRev };
    }
    normalizedExpectedRev = parsedRev;
  }

  const cleanRetireList = [];
  if (Array.isArray(retireTopics)) {
    const seenRetire = new Set();
    for (const rawRetire of retireTopics) {
      const slug = typeof rawRetire === "string" ? rawRetire.trim() : "";
      if (!slug) continue;
      if (!VALID_TOPIC_SLUG_RE.test(slug)) {
        return { ok: false, reason: "invalid_retire_topic", retireTopic: slug };
      }
      if (slug === rawTopic || seenRetire.has(slug)) continue;
      seenRetire.add(slug);
      cleanRetireList.push(slug);
    }
  }

  const maxTopicBytes = Math.max(
    4096,
    Math.min(262144, Math.floor(Number(effectiveCfg?.memoryMaxTopicBytes) || DEFAULT_MAX_TOPIC_BYTES))
  );
  const bodyBudget = Math.max(1024, maxTopicBytes - HEADER_OVERHEAD_BYTES);
  const redacted = redactSecrets(strippedBody, { force: true });
  const bodyBytes = Buffer.byteLength(redacted.text, "utf8");
  if (bodyBytes > bodyBudget) {
    return {
      ok: false,
      reason: "topic_exceeds_budget",
      bytes: bodyBytes,
      maxBytes: bodyBudget
    };
  }

  const semanticCheck = checkConsolidatedContentSemantics(redacted.text);
  if (!semanticCheck.ok) {
    return {
      ok: false,
      reason: "semantic_gate_failed",
      violations: semanticCheck.violations,
      topic: rawTopic,
      memoryRoot: root.memoryRoot
    };
  }

  if (
    hasSymlinkAtPath(root.memoryRoot) ||
    hasSymlinkAtPath(root.topicsDir) ||
    !ensureSafeChildInRoot(root.memoryRoot, root.topicsDir)
  ) {
    return { ok: false, reason: "unsafe_path" };
  }

  const topicPath = path.join(root.topicsDir, `${rawTopic}.md`);
  if (!ensureSafeChildInRoot(root.memoryRoot, topicPath) || detectSensitiveFile(topicPath).sensitive) {
    return { ok: false, reason: "unsafe_path" };
  }

  // Always read current topic state & pre-check CAS before any disk mutation (also powers dry-run preview).
  const preState = readMemoryFileState(topicPath);
  if (preState.invalid) {
    return { ok: false, reason: "invalid_target_file", topic: rawTopic, memoryRoot: root.memoryRoot };
  }
  if (normalizedExpectedRev !== null && preState.rev !== normalizedExpectedRev) {
    return {
      ok: false,
      conflict: true,
      reason: "cas_revision_mismatch",
      expectedRev: normalizedExpectedRev,
      actualRev: preState.rev,
      topic: rawTopic,
      memoryRoot: root.memoryRoot
    };
  }

  const maxIndexLines = Math.max(
    20,
    Math.min(500, Math.floor(Number(effectiveCfg?.memoryMaxIndexLines) || DEFAULT_MAX_INDEX_LINES))
  );

  if (dryRun) {
    if (!ensureSafeChildInRoot(root.memoryRoot, root.indexPath) || detectSensitiveFile(root.indexPath).sensitive) {
      return { ok: false, reason: "unsafe_path", topic: rawTopic, memoryRoot: root.memoryRoot };
    }
    const indexState = readMemoryFileState(root.indexPath);
    if (indexState.invalid) {
      return { ok: false, reason: "invalid_target_file", topic: rawTopic, memoryRoot: root.memoryRoot };
    }

    const plannedRetireTopics = [];
    for (const slug of cleanRetireList) {
      const retirePath = path.join(root.topicsDir, `${slug}.md`);
      if (!ensureSafeChildInRoot(root.topicsDir, retirePath) || detectSensitiveFile(retirePath).sensitive) {
        continue;
      }
      try {
        const st = fs.lstatSync(retirePath);
        if (!st.isSymbolicLink() && st.isFile()) {
          plannedRetireTopics.push(slug);
        }
      } catch {}
    }

    const plannedRev = preState.rev + 1;
    const beforeBytes = preState.size;
    const updatedAt = new Date(nowFn()).toISOString();
    const plannedFullText = formatMemoryFileWithHeader(redacted.text, {
      rev: plannedRev,
      updatedAt,
      workspaceSlug: root.workspaceSlug,
      workspaceHash: root.workspaceHash
    });
    const plannedBytes = Buffer.byteLength(plannedFullText, "utf8");

    const plannedIndexBody = buildMemoryIndexBody(root.topicsDir, {
      workspaceSlug: root.workspaceSlug,
      maxIndexLines,
      virtualUpsert: {
        topicName: rawTopic,
        rawText: plannedFullText,
        updatedAt
      },
      virtualRemove: new Set(plannedRetireTopics)
    });
    const indexChanged = !indexState.exists || indexState.body.trim() !== plannedIndexBody.trim();
    const indexRev = indexChanged ? indexState.rev + 1 : indexState.rev;

    return {
      ok: true,
      dryRun: true,
      applied: false,
      topic: rawTopic,
      filePath: topicPath,
      rev: plannedRev,
      currentRev: preState.rev,
      updatedAt,
      beforeBytes,
      bytes: plannedBytes,
      redactedCount: redacted.redactedCount || 0,
      retiredTopics: plannedRetireTopics,
      plannedRetireTopics,
      indexRev,
      indexChanged,
      ftsSync: null,
      memoryRoot: root.memoryRoot
    };
  }

  try {
    fs.mkdirSync(root.topicsDir, { recursive: true });
  } catch {
    return { ok: false, reason: "mkdir_failed" };
  }

  // Hold a single `.memory.lock` session across all 3 disk operations:
  // (1) write consolidated topic with CAS -> (2) retire superseded topics -> (3) rebuild MEMORY.md
  const txLockRes = withMemoryLock(
    root.memoryRoot,
    () => {
      const writeRes = updateMemoryFileWhileLocked(
        root.memoryRoot,
        topicPath,
        () => ({ changed: true, body: redacted.text }),
        {
          workspaceSlug: root.workspaceSlug,
          workspaceHash: root.workspaceHash,
          expectedRev: normalizedExpectedRev,
          nowFn
        }
      );
      if (!writeRes.ok) {
        return {
          ok: false,
          errorPayload: {
            ...writeRes,
            topic: rawTopic,
            memoryRoot: root.memoryRoot
          }
        };
      }

      const retiredTopics = [];
      for (const slug of cleanRetireList) {
        const retirePath = path.join(root.topicsDir, `${slug}.md`);
        if (!ensureSafeChildInRoot(root.topicsDir, retirePath) || detectSensitiveFile(retirePath).sensitive) {
          continue;
        }
        try {
          const st = fs.lstatSync(retirePath);
          if (st.isSymbolicLink() || !st.isFile()) continue;
          if (unlinkWithWinRetrySync(retirePath)) {
            retiredTopics.push(slug);
          }
        } catch {}
      }

      const indexRes = updateMemoryFileWhileLocked(
        root.memoryRoot,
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
          workspaceSlug: root.workspaceSlug,
          workspaceHash: root.workspaceHash,
          nowFn
        }
      );
      if (!indexRes.ok) {
        return {
          ok: false,
          errorPayload: {
            ok: false,
            reason: indexRes.reason || "index_write_failed",
            topic: rawTopic,
            rev: writeRes.rev,
            retiredTopics,
            memoryRoot: root.memoryRoot
          }
        };
      }

      return { ok: true, writeRes, retiredTopics, indexRes };
    },
    { timeoutMs: lockTimeoutMs, nowFn }
  );

  if (!txLockRes.ok) {
    return {
      ok: false,
      reason: txLockRes.reason || "lock_timeout",
      topic: rawTopic,
      memoryRoot: root.memoryRoot
    };
  }
  if (!txLockRes.value?.ok) {
    return txLockRes.value?.errorPayload || {
      ok: false,
      reason: "consolidation_failed",
      topic: rawTopic,
      memoryRoot: root.memoryRoot
    };
  }
  const { writeRes, retiredTopics, indexRes } = txLockRes.value;

  let ftsSync = null;
  if (store) {
    const syncCfg = {
      ...effectiveCfg,
      memoryBank: true,
      ...(memoryDir ? { memoryDir } : {})
    };
    try {
      ftsSync = syncMemoryBankToFts(store, { workspaceDir, cfg: syncCfg, homeDir });
    } catch (err) {
      ftsSync = {
        ok: false,
        skipped: false,
        reason: "fts_sync_error",
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  return {
    ok: true,
    dryRun: false,
    applied: true,
    topic: rawTopic,
    filePath: writeRes.filePath,
    rev: writeRes.rev,
    updatedAt: writeRes.updatedAt,
    bytes: writeRes.bytes,
    redactedCount: Math.max(redacted.redactedCount || 0, writeRes.redactedCount || 0),
    retiredTopics,
    indexRev: indexRes.rev,
    indexChanged: Boolean(indexRes.changed),
    ftsSync,
    memoryRoot: root.memoryRoot
  };
}

function isValidUtf8Text(text) {
  if (typeof text !== "string" || text.includes("\0")) return false;
  return Buffer.from(text, "utf8").toString("utf8") === text;
}

function isSubstantiveMarkdownLine(line) {
  if (typeof line !== "string") return false;
  let s = line.replace(/<!--[\s\S]*?-->/g, " ").trim();
  if (!s) return false;
  s = s.replace(/^(?:[-*+>]+|\d+[.)])\s*/, "").trim();
  if (!s) return false;
  if (/^[-*_]{3,}$/.test(s)) return false;
  return /[\p{L}\p{N}]/u.test(s);
}

function inspectH3Entries(markdownBody) {
  const lines = String(markdownBody || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let fence = null;
  let current = null;
  let totalSubstantiveLines = 0;

  const closeCurrent = () => {
    if (!current) return;
    blocks.push(current);
    current = null;
  };

  for (const line of lines) {
    const nextFence = updateFenceState(line, fence);
    const isFenceDelim = nextFence !== fence;
    if (!fence && !isFenceDelim) {
      if (line.startsWith("### ")) {
        closeCurrent();
        current = {
          title: line.slice(4).trim(),
          substantiveCount: 0
        };
        continue;
      }
      if (/^#{1,2}\s/.test(line)) {
        closeCurrent();
        continue;
      }
    }
    if (!isFenceDelim) {
      const hasSubstance = fence ? line.trim().length > 0 : isSubstantiveMarkdownLine(line);
      if (hasSubstance) {
        totalSubstantiveLines += 1;
        if (current) current.substantiveCount += 1;
      }
    }
    fence = nextFence;
  }
  closeCurrent();
  return { blocks, totalSubstantiveLines };
}

/**
 * Basic semantic sanity gate for consolidated topic Markdown (`applyConsolidatedMemory`).
 * Rejects invalid UTF-8, hollowed-out `###` entries, or comment/heading-only payloads.
 */
export function checkConsolidatedContentSemantics(body) {
  const violations = [];
  if (typeof body !== "string" || !isValidUtf8Text(body)) {
    return { ok: false, violations: ["invalid_utf8"] };
  }
  const clean = parseMemoryFileHeader(body).body;
  if (!clean.trim()) {
    return { ok: false, violations: ["empty_content"] };
  }
  const { blocks, totalSubstantiveLines } = inspectH3Entries(clean);
  if (totalSubstantiveLines === 0) {
    violations.push("empty_substantive_content");
  }
  if (blocks.length > 0) {
    const hollowCount = blocks.filter((b) => !b.title || b.substantiveCount === 0).length;
    if (hollowCount > 0) {
      violations.push("hollow_entry");
    }
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Independent fail-closed pre/post semantic invariant gate for deterministic memory transitions.
 * Enforces byte-exact user preamble/postamble preservation, intact retained `###` entries,
 * valid UTF-8, forced secret redaction, and non-bloat size bounds.
 */
export function verifyConsolidatedTopicTransition(
  beforeBody,
  afterBody,
  {
    topicName = "",
    maxTopicBytes = DEFAULT_MAX_TOPIC_BYTES,
    allowGrowthBytes = 0,
    requireAutoSection = false
  } = {}
) {
  const violations = [];
  if (typeof beforeBody !== "string" || typeof afterBody !== "string") {
    return { ok: false, violations: ["invalid_input_type"], beforeBytes: 0, afterBytes: 0 };
  }
  if (!isValidUtf8Text(afterBody)) {
    return {
      ok: false,
      violations: ["invalid_utf8"],
      beforeBytes: Buffer.byteLength(beforeBody, "utf8"),
      afterBytes: Buffer.byteLength(afterBody, "utf8")
    };
  }

  const beforeClean = parseMemoryFileHeader(beforeBody).body;
  const afterClean = parseMemoryFileHeader(afterBody).body;
  const beforeBytes = Buffer.byteLength(beforeClean, "utf8");
  const afterBytes = Buffer.byteLength(afterClean, "utf8");

  if (!afterClean.trim()) {
    violations.push("empty_after_body");
  }

  const red = redactSecrets(afterClean, { force: true });
  if (red.redactedCount > 0 || red.text !== afterClean) {
    violations.push("unredacted_secret");
  }

  const beforeParts = splitTopicAutoEntries(beforeClean, topicName || "topic");
  const afterParts = splitTopicAutoEntries(afterClean, topicName || "topic");
  if (beforeParts.hasAutoSection) {
    if (!afterParts.hasAutoSection) {
      violations.push("missing_auto_section_marker");
    } else {
      if (afterParts.preamble !== beforeParts.preamble) {
        violations.push("preamble_modified");
      }
      if (afterParts.postamble !== beforeParts.postamble) {
        violations.push("postamble_modified");
      }
    }
  } else if (requireAutoSection) {
    violations.push("missing_auto_section_marker");
  }

  const { blocks, totalSubstantiveLines } = inspectH3Entries(afterClean);
  const hollowEntries = blocks.filter((b) => !b.title || b.substantiveCount === 0);
  if (hollowEntries.length > 0) {
    violations.push("hollow_entry");
  }
  if (!beforeParts.hasAutoSection && totalSubstantiveLines === 0) {
    violations.push("empty_substantive_content");
  }

  const safeGrowth = Number.isFinite(Number(allowGrowthBytes)) && Number(allowGrowthBytes) >= 0
    ? Math.floor(Number(allowGrowthBytes))
    : 0;
  if (afterBytes > beforeBytes + safeGrowth) {
    violations.push("size_bloat");
  }

  const rawMax = Math.max(4096, Math.min(262144, Math.floor(Number(maxTopicBytes) || DEFAULT_MAX_TOPIC_BYTES)));
  const bodyBudget = Math.max(1024, rawMax - HEADER_OVERHEAD_BYTES);
  if (afterBytes > bodyBudget) {
    violations.push("exceeds_topic_budget");
  }

  return {
    ok: violations.length === 0,
    violations,
    beforeBytes,
    afterBytes
  };
}

function extractSessionConvTag(entryBlock) {
  const m = String(entryBlock || "").match(/\bconv=([a-z0-9_-]{6,32})\b/i);
  return m ? m[1].toLowerCase() : "";
}

function unwrapInlineCodeValue(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/^(`+)([\s\S]*?)\1$/);
  return m ? m[2].trim() : s;
}

function deriveDeterministicPitfallKey(entryBlock) {
  const meta = extractEntryMeta(entryBlock);
  if (meta.slot && meta.slot.startsWith("pitfall:")) {
    return meta.slot;
  }
  const lines = String(entryBlock || "").replace(/\r\n/g, "\n").split("\n");
  let checkLine = "";
  let anchorLine = "";
  let firstContent = "";
  let parsedKind = "";
  let parsedCmd = "";
  for (let i = 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || ENTRY_META_LINE_RE.test(t) || OCCURRENCES_LINE_RE.test(t)) continue;
    const cleanBullet = t.replace(/^[-*+]\s+/, "").trim();
    if (!firstContent && cleanBullet) firstContent = cleanBullet;
    if (/^\*\*Check\*\*:/i.test(cleanBullet)) {
      checkLine = cleanBullet.replace(/^\*\*Check\*\*:\s*/i, "");
      const cm = checkLine.match(/^([A-Za-z0-9_-]+)\s+FAIL(?:\s*\(exit\s+[^)]+\))?\s+(.+)$/i);
      if (cm) {
        parsedKind = cm[1].toLowerCase();
        parsedCmd = unwrapInlineCodeValue(cm[2]);
      }
    } else if (/^\*\*Unresolved\s+([A-Za-z0-9_-]+)\*\*:/i.test(cleanBullet)) {
      const um = cleanBullet.match(/^\*\*Unresolved\s+([A-Za-z0-9_-]+)\*\*:\s*(.+)$/i);
      if (um) {
        checkLine = um[2];
        parsedKind = `unres-${um[1].toLowerCase()}`;
        parsedCmd = unwrapInlineCodeValue(um[2]);
      }
    } else if (/^\*\*Stall Phase\*\*:/i.test(cleanBullet)) {
      const sm = cleanBullet.match(/^\*\*Stall Phase\*\*:\s*(`+[^`]+`+|\S+)\s*\((`+[^`]+`+|[^)]+)\)/i);
      if (sm) {
        return computePitfallSlot("stall", unwrapInlineCodeValue(sm[1]), unwrapInlineCodeValue(sm[2]));
      }
      checkLine = cleanBullet.replace(/^\*\*Stall Phase\*\*:\s*/i, "");
    } else if (/^\*\*(?:Root Cause Anchor|Error|Diagnosis)\*\*:/i.test(cleanBullet)) {
      anchorLine = cleanBullet.replace(/^\*\*[^*]+\*\*:\s*/i, "");
    }
  }
  if (parsedKind && parsedCmd) {
    return computePitfallSlot(parsedKind, parsedCmd, anchorLine);
  }
  const seedAnchor = anchorLine || firstContent;
  const normHeading = normalizePitfallAnchor(meta.headingTitle);
  const normCheck = normalizePitfallAnchor(checkLine);
  const normAnchor = normalizePitfallAnchor(seedAnchor);
  const combined = `${normHeading}|${normCheck}|${normAnchor}`;
  if (combined.replace(/\|/g, "").trim().length < 6) return "";
  return `pitfall:${sha256Hex(combined).slice(0, 12)}`;
}

function transformTopicAutoSectionDeterministic(
  rawBody,
  {
    topicName,
    workspacePath,
    memoryRoot,
    workspaceHash = "",
    workspaceSlug = "",
    isExternalCustomDir = false,
    fileHeader = null,
    staleDays = 30,
    nowMs = Date.now()
  }
) {
  const parsedHeader = parseMemoryFileHeader(rawBody);
  const beforeClean = parsedHeader.body;
  const parts = splitTopicAutoEntries(beforeClean, topicName);
  if (!parts.hasAutoSection) {
    return { changed: false, body: beforeClean, actions: [], removedCount: 0, mergedCount: 0 };
  }

  const nonH3Prefix = [];
  const h3Blocks = [];
  for (const item of parts.entries) {
    if (item.startsWith("### ")) {
      h3Blocks.push(item);
    } else {
      nonH3Prefix.push(item);
    }
  }

  const actions = [];
  let removedCount = 0;
  let mergedCount = 0;
  const { ownsEntry, canMerge } = topicEntryOwnership(h3Blocks, fileHeader || parsedHeader, {
    workspaceHash, workspaceSlug, isExternalCustomDir
  });

  // 1. Deterministic deduplication & pitfall occurrence folding
  let afterDedup = [];
  if (topicName === "sessions") {
    const grouped = [];
    for (let i = 0; i < h3Blocks.length; i++) {
      const block = h3Blocks[i];
      const meta = extractEntryMeta(block);
      const convTag = extractSessionConvTag(block);
      let existingIdx = -1;
      for (let j = grouped.length - 1; j >= 0; j--) {
        const g = grouped[j];
        if (!canMerge(meta.ws, g.meta.ws)) continue;
        if (meta.slot && g.meta.slot && meta.slot === g.meta.slot) {
          existingIdx = j;
          break;
        }
        if (
          convTag &&
          g.convTag &&
          convTag === g.convTag &&
          (!meta.slot || !g.meta.slot || meta.slot === g.meta.slot)
        ) {
          existingIdx = j;
          break;
        }
      }
      if (existingIdx >= 0) {
        const prev = grouped[existingIdx];
        const incomingIsNewer =
          !prev.meta.date || !meta.date || meta.date >= prev.meta.date;
        if (incomingIsNewer) {
          actions.push({
            kind: "dedup_session",
            droppedFp: prev.meta.fp || "",
            keptFp: meta.fp || "",
            key: meta.slot || (convTag ? `conv:${convTag}` : "")
          });
          grouped.splice(existingIdx, 1);
          grouped.push({ block, meta, convTag });
        } else {
          actions.push({
            kind: "dedup_session",
            droppedFp: meta.fp || "",
            keptFp: prev.meta.fp || "",
            key: prev.meta.slot || (convTag ? `conv:${convTag}` : "")
          });
        }
        removedCount += 1;
      } else {
        grouped.push({ block, meta, convTag });
      }
    }
    afterDedup = grouped.map((g) => g.block);
  } else if (topicName === "pitfalls") {
    const keyIndices = new Map();
    for (const block of h3Blocks) {
      const meta = extractEntryMeta(block);
      const key = deriveDeterministicPitfallKey(block);
      let matchIdx = -1;
      if (key && keyIndices.has(key)) {
        for (const candidateIdx of keyIndices.get(key)) {
          const existingMeta = extractEntryMeta(afterDedup[candidateIdx]);
          if (canMerge(meta.ws, existingMeta.ws)) {
            matchIdx = candidateIdx;
            break;
          }
        }
      }
      if (matchIdx >= 0) {
        const existingMeta = extractEntryMeta(afterDedup[matchIdx]);
        afterDedup[matchIdx] = mergePitfallBlocks(afterDedup[matchIdx], block, { fallbackSlot: key });
        actions.push({
          kind: "merge_pitfall",
          key,
          mergedFp: meta.fp || "",
          intoFp: existingMeta.fp || ""
        });
        mergedCount += 1;
      } else {
        if (key) {
          const list = keyIndices.get(key) || [];
          list.push(afterDedup.length);
          keyIndices.set(key, list);
        }
        afterDedup.push(block);
      }
    }
  } else {
    const slotIndices = new Map();
    for (const block of h3Blocks) {
      const meta = extractEntryMeta(block);
      let prevIdx = -1;
      if (meta.slot && slotIndices.has(meta.slot)) {
        for (const candidateIdx of slotIndices.get(meta.slot)) {
          const prevMeta = extractEntryMeta(afterDedup[candidateIdx]);
          if (canMerge(meta.ws, prevMeta.ws)) {
            prevIdx = candidateIdx;
            break;
          }
        }
      }
      if (prevIdx >= 0) {
        const prevMeta = extractEntryMeta(afterDedup[prevIdx]);
        actions.push({
          kind: "dedup_slot",
          slot: meta.slot,
          droppedFp: prevMeta.fp || "",
          keptFp: meta.fp || ""
        });
        afterDedup[prevIdx] = block;
        removedCount += 1;
      } else {
        if (meta.slot) {
          const list = slotIndices.get(meta.slot) || [];
          list.push(afterDedup.length);
          slotIndices.set(meta.slot, list);
        }
        afterDedup.push(block);
      }
    }
  }

  // 2. Evict dated one-off `sessions` milestones older than `staleDays`
  const afterStale = [];
  for (const block of afterDedup) {
    if (topicName === "sessions") {
      const meta = extractEntryMeta(block);
      if (ownsEntry(meta.ws) && isIsoDate(meta.date)) {
        const createdMs = Date.parse(`${meta.date}T00:00:00Z`);
        if (Number.isFinite(createdMs)) {
          const ageDays = Math.floor((nowMs - createdMs) / 86_400_000);
          if (ageDays > staleDays) {
            actions.push({
              kind: "evict_stale_session",
              fp: meta.fp || "",
              date: meta.date,
              ageDays
            });
            removedCount += 1;
            continue;
          }
        }
      }
    }
    afterStale.push(block);
  }

  // 3. Evict auto-entries whose ALL referenced workspace file paths no longer exist on disk
  //    (conservatively keep if >=1 referenced path still exists, including root-level files
  //    and in-workspace absolute paths; skip foreign-workspace entries in shared memory dirs)
  const afterDeadPaths = [];
  for (const block of afterStale) {
    const meta = extractEntryMeta(block);
    if (!ownsEntry(meta.ws)) {
      afterDeadPaths.push(block);
      continue;
    }

    const lines = block.split("\n");
    const bodyLines = lines.slice(1).filter((l) => !ENTRY_META_LINE_RE.test(l));
    const spans = extractInlineCodeSpansOutsideFences([meta.headingTitle, ...bodyLines]);
    const refPaths = [];
    const seen = new Set();
    for (const span of spans) {
      const normRel = normalizeCandidateRepoPath(span, memoryRoot);
      if (normRel) {
        if (!seen.has(normRel)) {
          const absCand = path.resolve(workspacePath, normRel);
          if (isPathInsideOrEqual(absCand, workspacePath)) {
            seen.add(normRel);
            refPaths.push({ normRel, absCand });
          }
        }
        continue;
      }
      const liveRootOrAbs = resolveExistingRootOrAbsWorkspaceFile(span, workspacePath, memoryRoot);
      if (liveRootOrAbs && !seen.has(liveRootOrAbs.normRel)) {
        seen.add(liveRootOrAbs.normRel);
        refPaths.push(liveRootOrAbs);
      }
    }
    if (refPaths.length > 0 && refPaths.every((p) => !fs.existsSync(p.absCand))) {
      actions.push({
        kind: "evict_dead_paths",
        fp: meta.fp || "",
        paths: refPaths.map((p) => p.normRel)
      });
      removedCount += 1;
      continue;
    }
    afterDeadPaths.push(block);
  }

  if (actions.length === 0) {
    return { changed: false, body: beforeClean, actions: [], removedCount: 0, mergedCount: 0 };
  }

  const rendered = renderTopicAutoBody({
    preamble: parts.preamble,
    markerLine: parts.markerLine,
    entries: [...nonH3Prefix, ...afterDeadPaths],
    postamble: parts.postamble
  });
  const redactedBody = redactSecrets(rendered, { force: true }).text;
  const changed = redactedBody !== beforeClean;
  return {
    changed,
    body: changed ? redactedBody : beforeClean,
    actions: changed ? actions : [],
    removedCount: changed ? removedCount : 0,
    mergedCount: changed ? mergedCount : 0
  };
}

/**
 * Zero-LLM deterministic memory bank cleanup primitive.
 * Strictly operates only on auto-distilled entries after `<!-- agy-dart:auto-entries -->` /
 * `## Auto-Distilled Entries`, never mutates user-authored preamble/postamble, and enforces
 * `verifyConsolidatedTopicTransition` fail-closed before every write.
 */
export function consolidateMemoryBankDeterministic({
  workspaceDir = "",
  cfg = null,
  homeDir = os.homedir(),
  memoryDir = null,
  staleDays = 30,
  dryRun = false,
  store = null,
  syncFts = true,
  lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
  nowFn = Date.now
} = {}) {
  const effectiveCfg = cfg || getEffectiveConfig();
  const root = resolveMemoryRoot(workspaceDir, effectiveCfg, {
    homeDir,
    ...(memoryDir ? { memoryDir } : {})
  });
  if (!root) {
    return {
      ok: false,
      reason: "invalid_memory_root",
      dryRun: Boolean(dryRun),
      changed: false,
      anyWritten: false,
      totalBeforeBytes: 0,
      totalAfterBytes: 0,
      savedBytes: 0,
      removedCount: 0,
      mergedCount: 0,
      blockedTopics: [],
      failedTopics: [],
      topics: []
    };
  }

  const safeStaleDays =
    Number.isFinite(Number(staleDays)) && Number(staleDays) >= 1 ? Math.floor(Number(staleDays)) : 30;
  const maxTopicBytes = Math.max(
    4096,
    Math.min(262144, Math.floor(Number(effectiveCfg?.memoryMaxTopicBytes) || DEFAULT_MAX_TOPIC_BYTES))
  );
  const nowMs = nowFn();

  const rootExists = fs.existsSync(root.memoryRoot) && !hasSymlinkAtPath(root.memoryRoot);
  if (
    !rootExists ||
    !fs.existsSync(root.topicsDir) ||
    hasSymlinkAtPath(root.topicsDir) ||
    !ensureSafeChildInRoot(root.memoryRoot, root.topicsDir)
  ) {
    return {
      ok: true,
      dryRun: Boolean(dryRun),
      changed: false,
      anyWritten: false,
      memoryRoot: root.memoryRoot,
      workspacePath: root.workspacePath,
      staleDays: safeStaleDays,
      totalBeforeBytes: 0,
      totalAfterBytes: 0,
      savedBytes: 0,
      removedCount: 0,
      mergedCount: 0,
      blockedTopics: [],
      failedTopics: [],
      topics: [],
      indexRev: null,
      ftsSync: null
    };
  }

  let dirEntries = [];
  try {
    dirEntries = fs.readdirSync(root.topicsDir, { withFileTypes: true });
  } catch {
    dirEntries = [];
  }
  dirEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  // Topic references are compared with the canonical workspace, including on NTFS with 8.3 aliases.
  const canonicalMemoryRoot = resolveCanonicalIfExists(root.memoryRoot);
  const topicPlans = [];
  const blockedTopics = [];
  const failedTopics = [];
  let totalBeforeBytes = 0;
  let totalAfterBytes = 0;
  let totalRemoved = 0;
  let totalMerged = 0;
  let anyChanged = false;
  let anyWritten = false;

  let scanned = 0;
  for (const ent of dirEntries) {
    if (!/\.md$/i.test(ent.name) || ent.name.startsWith(".")) continue;
    if (scanned >= MAX_SYNC_TOPIC_FILES) break;
    const fullPath = path.join(root.topicsDir, ent.name);
    if (!ensureSafeChildInRoot(root.memoryRoot, fullPath) || detectSensitiveFile(fullPath).sensitive) {
      continue;
    }
    let st = null;
    try {
      st = fs.lstatSync(fullPath);
    } catch {
      continue;
    }
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_SYNC_FILE_BYTES) continue;

    const state = readMemoryFileState(fullPath);
    if (!state.exists || state.invalid || state.size > MAX_SYNC_FILE_BYTES) continue;
    scanned += 1;

    const topicName = ent.name.slice(0, -3);
    const beforeBodyBytes = Buffer.byteLength(state.body, "utf8");
    const plan = transformTopicAutoSectionDeterministic(state.body, {
      topicName,
      workspacePath: root.workspacePath,
      memoryRoot: canonicalMemoryRoot,
      workspaceHash: root.workspaceHash,
      workspaceSlug: root.workspaceSlug,
      isExternalCustomDir: root.isExternalCustomDir,
      fileHeader: state,
      staleDays: safeStaleDays,
      nowMs
    });

    if (!plan.changed) {
      totalBeforeBytes += beforeBodyBytes;
      totalAfterBytes += beforeBodyBytes;
      topicPlans.push({
        topic: topicName,
        rev: state.rev,
        changed: false,
        applied: false,
        blocked: false,
        beforeBytes: beforeBodyBytes,
        afterBytes: beforeBodyBytes,
        savedBytes: 0,
        removedCount: 0,
        mergedCount: 0,
        actions: []
      });
      continue;
    }

    const gate = verifyConsolidatedTopicTransition(state.body, plan.body, {
      topicName,
      maxTopicBytes,
      requireAutoSection: true
    });
    if (!gate.ok) {
      totalBeforeBytes += beforeBodyBytes;
      totalAfterBytes += beforeBodyBytes;
      blockedTopics.push({ topic: topicName, violations: gate.violations });
      topicPlans.push({
        topic: topicName,
        rev: state.rev,
        changed: false,
        applied: false,
        blocked: true,
        gateViolations: gate.violations,
        beforeBytes: gate.beforeBytes,
        afterBytes: gate.afterBytes,
        savedBytes: 0,
        removedCount: 0,
        mergedCount: 0,
        actions: plan.actions
      });
      continue;
    }

    if (dryRun) {
      anyChanged = true;
      totalBeforeBytes += gate.beforeBytes;
      totalAfterBytes += gate.afterBytes;
      totalRemoved += plan.removedCount;
      totalMerged += plan.mergedCount;
      topicPlans.push({
        topic: topicName,
        rev: state.rev,
        changed: true,
        applied: false,
        blocked: false,
        beforeBytes: gate.beforeBytes,
        afterBytes: gate.afterBytes,
        savedBytes: gate.beforeBytes - gate.afterBytes,
        removedCount: plan.removedCount,
        mergedCount: plan.mergedCount,
        actions: plan.actions
      });
      continue;
    }

    let appliedOutcome = null;
    const writeRes = updateMemoryFileWithCas(
      fullPath,
      (freshBody, freshMeta) => {
        const freshPlan = transformTopicAutoSectionDeterministic(freshBody, {
          topicName,
          workspacePath: root.workspacePath,
          memoryRoot: canonicalMemoryRoot,
          workspaceHash: root.workspaceHash,
          workspaceSlug: root.workspaceSlug,
          isExternalCustomDir: root.isExternalCustomDir,
          fileHeader: freshMeta,
          staleDays: safeStaleDays,
          nowMs
        });
        if (!freshPlan.changed) {
          appliedOutcome = { changed: false, blocked: false, gate: null, plan: freshPlan };
          return { changed: false, body: freshBody };
        }
        const freshGate = verifyConsolidatedTopicTransition(freshBody, freshPlan.body, {
          topicName,
          maxTopicBytes,
          requireAutoSection: true
        });
        if (!freshGate.ok) {
          appliedOutcome = { changed: false, blocked: true, gate: freshGate, plan: freshPlan };
          return { changed: false, body: freshBody };
        }
        appliedOutcome = { changed: true, blocked: false, gate: freshGate, plan: freshPlan };
        return { changed: true, body: freshPlan.body };
      },
      {
        memoryRoot: root.memoryRoot,
        workspaceSlug: root.workspaceSlug,
        workspaceHash: root.workspaceHash,
        preserveForeignWorkspaceHeader: true,
        lockTimeoutMs,
        nowFn
      }
    );

    if (appliedOutcome?.blocked) {
      totalBeforeBytes += beforeBodyBytes;
      totalAfterBytes += beforeBodyBytes;
      blockedTopics.push({ topic: topicName, violations: appliedOutcome.gate.violations });
      topicPlans.push({
        topic: topicName,
        rev: state.rev,
        changed: false,
        applied: false,
        blocked: true,
        gateViolations: appliedOutcome.gate.violations,
        beforeBytes: appliedOutcome.gate.beforeBytes,
        afterBytes: appliedOutcome.gate.afterBytes,
        savedBytes: 0,
        removedCount: 0,
        mergedCount: 0,
        actions: appliedOutcome.plan.actions
      });
    } else if (writeRes.ok && writeRes.changed && appliedOutcome?.gate) {
      anyChanged = true;
      anyWritten = true;
      totalBeforeBytes += appliedOutcome.gate.beforeBytes;
      totalAfterBytes += appliedOutcome.gate.afterBytes;
      totalRemoved += appliedOutcome.plan.removedCount;
      totalMerged += appliedOutcome.plan.mergedCount;
      topicPlans.push({
        topic: topicName,
        rev: writeRes.rev,
        changed: true,
        applied: true,
        blocked: false,
        beforeBytes: appliedOutcome.gate.beforeBytes,
        afterBytes: appliedOutcome.gate.afterBytes,
        savedBytes: appliedOutcome.gate.beforeBytes - appliedOutcome.gate.afterBytes,
        removedCount: appliedOutcome.plan.removedCount,
        mergedCount: appliedOutcome.plan.mergedCount,
        actions: appliedOutcome.plan.actions
      });
    } else {
      totalBeforeBytes += beforeBodyBytes;
      totalAfterBytes += beforeBodyBytes;
      const failReason = writeRes.ok ? null : writeRes.reason || "write_failed";
      if (!writeRes.ok) {
        failedTopics.push({
          topic: topicName,
          filePath: fullPath,
          reason: failReason
        });
      }
      topicPlans.push({
        topic: topicName,
        rev: writeRes.rev ?? state.rev,
        changed: false,
        applied: false,
        blocked: !writeRes.ok,
        failed: !writeRes.ok,
        ...(failReason ? { reason: failReason } : {}),
        beforeBytes: beforeBodyBytes,
        afterBytes: beforeBodyBytes,
        savedBytes: 0,
        removedCount: 0,
        mergedCount: 0,
        actions: []
      });
    }
  }

  let indexRev = null;
  let indexError = null;
  let ftsSync = null;
  if (!dryRun && anyWritten) {
    const maxIndexLines = Math.max(
      20,
      Math.min(500, Math.floor(Number(effectiveCfg?.memoryMaxIndexLines) || DEFAULT_MAX_INDEX_LINES))
    );
    const indexRes = updateMemoryFileWithCas(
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
        workspaceHash: root.workspaceHash,
        preserveForeignWorkspaceHeader: true,
        lockTimeoutMs,
        nowFn
      }
    );
    if (indexRes?.ok) {
      indexRev = indexRes.rev;
    } else if (indexRes && !indexRes.ok) {
      indexError = indexRes.reason || "index_write_failed";
    }
    if (syncFts && store) {
      const syncCfg = {
        ...effectiveCfg,
        memoryBank: true,
        ...(memoryDir ? { memoryDir } : {})
      };
      try {
        ftsSync = syncMemoryBankToFts(store, { workspaceDir, cfg: syncCfg, homeDir });
      } catch (err) {
        ftsSync = {
          ok: false,
          skipped: false,
          reason: "fts_sync_error",
          error: err instanceof Error ? err.message : String(err)
        };
      }
    }
  }

  const ok = failedTopics.length === 0 && !indexError;
  const reason = ok ? null : failedTopics[0]?.reason || indexError || "write_failed";

  return {
    ok,
    ...(reason ? { reason } : {}),
    dryRun: Boolean(dryRun),
    changed: anyChanged,
    anyWritten,
    memoryRoot: root.memoryRoot,
    workspacePath: root.workspacePath,
    staleDays: safeStaleDays,
    totalBeforeBytes,
    totalAfterBytes,
    savedBytes: totalBeforeBytes - totalAfterBytes,
    removedCount: totalRemoved,
    mergedCount: totalMerged,
    blockedTopics,
    failedTopics,
    ...(indexError ? { indexError } : {}),
    topics: topicPlans,
    indexRev,
    ftsSync
  };
}
