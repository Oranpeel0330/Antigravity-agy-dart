/**
 * Read-only Antigravity `conversation_summaries.db`, `conversations_fts`, and
 * `annotations/<id>.pbtxt` lookup helpers with true O(1) LRU caching.
 *
 * Separated from `watchdog-lease-core.js` so per-tool hooks never load `node:module`
 * or `node:sqlite` unless summary metadata resolution is actually needed.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import {
  decodeFileUriOrPath,
  extractInlinePayloadTitle,
  extractPayloadWorkspaceRoot,
  isSubagentLeasePayload,
  isSummaryMetadataSubagent,
  parseWorkspaceUriToPath,
  registerSummaryLookup,
  sanitizeConversationId,
  sanitizeWatchdogText
} from "./watchdog-lease-core.js";

let lazyDatabaseSync = null;
let localSqliteWarnGuardInstalled = false;

function getLazyDatabaseSync() {
  if (lazyDatabaseSync) return lazyDatabaseSync;
  if (!localSqliteWarnGuardInstalled) {
    localSqliteWarnGuardInstalled = true;
    try {
      const origEmit = process.emitWarning.bind(process);
      process.emitWarning = (warning, ...args) => {
        const msg = typeof warning === "string" ? warning : String(warning?.message || "");
        const type = typeof args[0] === "string" ? args[0] : args[0]?.type || warning?.name || "";
        if (/ExperimentalWarning/i.test(String(type)) && /sqlite/i.test(msg)) return;
        return origEmit(warning, ...args);
      };
    } catch {}
  }
  const req = createRequire(import.meta.url);
  lazyDatabaseSync = req("node:sqlite").DatabaseSync;
  return lazyDatabaseSync;
}

function resolveEnvGeminiDir() {
  const raw = process.env.ANTIGRAVITY_GEMINI_DIR;
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\0") || /^[\\/]{2}/.test(trimmed)) return "";
  if (process.platform === "win32") {
    if (!/^[A-Za-z]:[\\/]/.test(trimmed)) return "";
  } else if (!path.isAbsolute(trimmed)) {
    return "";
  }
  const resolved = path.resolve(trimmed);
  if (/^[\\/]{2}/.test(resolved)) return "";
  return resolved;
}

function resolveCandidateSummaryDbPaths({ transcriptPath = "", summaryDbPath = "", allowDefaultDb = true } = {}) {
  const out = [];
  const seen = new Set();
  const pushUnique = (p) => {
    if (typeof p !== "string" || !p.trim()) return;
    const resolved = path.resolve(p.trim());
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(resolved);
    }
  };

  if (summaryDbPath) pushUnique(summaryDbPath);
  if (typeof process.env.AGY_DART_SUMMARY_DB_PATH === "string" && process.env.AGY_DART_SUMMARY_DB_PATH.trim()) {
    pushUnique(process.env.AGY_DART_SUMMARY_DB_PATH);
  }

  if (typeof transcriptPath === "string" && transcriptPath.trim()) {
    let cur = path.dirname(path.resolve(transcriptPath.trim()));
    for (let depth = 0; depth < 7 && cur; depth += 1) {
      if (path.basename(cur).toLowerCase() === "brain") {
        const agRoot = path.dirname(cur);
        if (agRoot && agRoot !== cur) {
          pushUnique(path.join(agRoot, "conversation_summaries.db"));
        }
        break;
      }
      const next = path.dirname(cur);
      if (!next || next === cur) break;
      cur = next;
    }
  }

  if (allowDefaultDb) {
    const envGeminiDir = resolveEnvGeminiDir();
    if (envGeminiDir) {
      pushUnique(path.join(envGeminiDir, "antigravity", "conversation_summaries.db"));
      pushUnique(path.join(envGeminiDir, "antigravity-ide", "conversation_summaries.db"));
      pushUnique(path.join(envGeminiDir, "antigravity-cli", "conversation_summaries.db"));
    }
    const home = os.homedir();
    if (home) {
      pushUnique(path.join(home, ".gemini", "antigravity", "conversation_summaries.db"));
      pushUnique(path.join(home, ".gemini", "antigravity-ide", "conversation_summaries.db"));
      pushUnique(path.join(home, ".gemini", "antigravity-cli", "conversation_summaries.db"));
    }
  }

  return out;
}

export function resolveCandidateTranscriptPath(
  conversationId,
  { transcriptPath = "", summaryDbPath = "", allowDefaultDb = true } = {}
) {
  const safeId = sanitizeConversationId(conversationId);
  if (typeof transcriptPath === "string" && transcriptPath.trim()) {
    const direct = transcriptPath.trim();
    try {
      if (fs.existsSync(direct)) return direct;
    } catch {}
  }
  if (!safeId) return "";

  const brainRoots = [];
  const seenRoots = new Set();
  const pushBrainRoot = (rootDir) => {
    if (typeof rootDir !== "string" || !rootDir.trim()) return;
    const resolved = path.resolve(rootDir.trim());
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (!seenRoots.has(key)) {
      seenRoots.add(key);
      brainRoots.push(resolved);
    }
  };

  if (typeof summaryDbPath === "string" && summaryDbPath.trim()) {
    pushBrainRoot(path.join(path.dirname(path.resolve(summaryDbPath.trim())), "brain"));
  }
  if (typeof process.env.AGY_DART_SUMMARY_DB_PATH === "string" && process.env.AGY_DART_SUMMARY_DB_PATH.trim()) {
    pushBrainRoot(path.join(path.dirname(path.resolve(process.env.AGY_DART_SUMMARY_DB_PATH.trim())), "brain"));
  }
  if (allowDefaultDb !== false) {
    const envGeminiDir = resolveEnvGeminiDir();
    if (envGeminiDir) {
      pushBrainRoot(path.join(envGeminiDir, "antigravity", "brain"));
      pushBrainRoot(path.join(envGeminiDir, "antigravity-ide", "brain"));
      pushBrainRoot(path.join(envGeminiDir, "antigravity-cli", "brain"));
    }
    const home = os.homedir();
    if (home) {
      pushBrainRoot(path.join(home, ".gemini", "antigravity", "brain"));
      pushBrainRoot(path.join(home, ".gemini", "antigravity-ide", "brain"));
      pushBrainRoot(path.join(home, ".gemini", "antigravity-cli", "brain"));
    }
  }

  for (const root of brainRoots) {
    const relPaths = [
      path.join(safeId, ".system_generated", "logs", "transcript_full.jsonl"),
      path.join(safeId, ".system_generated", "logs", "transcript.jsonl"),
      path.join(safeId, ".system_generated", "transcript_full.jsonl"),
      path.join(safeId, ".system_generated", "transcript.jsonl")
    ];
    for (const relSub of relPaths) {
      const cand = path.resolve(root, relSub);
      const rel = path.relative(
        process.platform === "win32" ? root.toLowerCase() : root,
        process.platform === "win32" ? cand.toLowerCase() : cand
      );
      if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || rel.startsWith("../") || path.isAbsolute(rel)) {
        continue;
      }
      try {
        if (fs.existsSync(cand)) return cand;
      } catch {}
    }
  }
  return "";
}

export function readConversationParentId(db, conversationId, summaryParent, errorState = null) {
  const parent = sanitizeConversationId(summaryParent);
  if (parent && parent !== conversationId) return parent;
  try {
    const link = db.prepare(
      "SELECT parent_id FROM conversation_parents WHERE conversation_id = ? AND parent_id <> conversation_id LIMIT 1"
    ).get(conversationId);
    return sanitizeConversationId(link?.parent_id);
  } catch (err) {
    if (errorState && isSqliteBusyOrLockError(err)) {
      errorState.hadError = true;
    }
    return "";
  }
}

const MAX_ANNOTATION_FILE_BYTES = 65536;

/**
 * Parse the top-level `archived` boolean from an Antigravity `.pbtxt` annotation file.
 */
export function parseAnnotationArchivedStatus(rawText) {
  if (typeof rawText !== "string" || !rawText) return null;
  let topLevel = "";
  let depth = 0;
  let quote = "";
  let escaped = false;
  let inComment = false;
  for (let i = 0; i < rawText.length; i += 1) {
    const ch = rawText[i];
    if (inComment) {
      if (ch === "\n" || ch === "\r") {
        inComment = false;
        if (depth === 0) topLevel += " ";
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = "";
        if (depth === 0) topLevel += " ";
      }
      continue;
    }
    if (ch === "#") {
      inComment = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "{" || ch === "<") {
      depth += 1;
      if (depth === 1) topLevel += " ";
      continue;
    }
    if (ch === "}" || ch === ">") {
      if (depth > 0) depth -= 1;
      if (depth === 0) topLevel += " ";
      continue;
    }
    if (depth === 0) {
      topLevel += ch;
    }
  }
  const re = /(?:^|[\s;,])archived\s*:\s*(true|false|1|0)(?=$|[\s;,])/gi;
  let result = null;
  let m;
  while ((m = re.exec(topLevel)) !== null) {
    const val = m[1].toLowerCase();
    result = val === "true" || val === "1";
  }
  return result;
}

function unescapePbtxtString(raw) {
  if (typeof raw !== "string" || !raw) return "";
  const chunks = [];
  let pendingBytes = [];
  const flushBytes = () => {
    if (pendingBytes.length > 0) {
      chunks.push(Buffer.from(pendingBytes).toString("utf8"));
      pendingBytes = [];
    }
  };
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== "\\" || i + 1 >= raw.length) {
      flushBytes();
      chunks.push(ch);
      continue;
    }
    const next = raw[i + 1];
    if (next >= "0" && next <= "7") {
      let oct = next;
      if (i + 2 < raw.length && raw[i + 2] >= "0" && raw[i + 2] <= "7") {
        oct += raw[i + 2];
        if (i + 3 < raw.length && raw[i + 3] >= "0" && raw[i + 3] <= "7") {
          oct += raw[i + 3];
        }
      }
      pendingBytes.push(parseInt(oct, 8) & 0xff);
      i += oct.length;
      continue;
    }
    if ((next === "x" || next === "X") && i + 3 < raw.length && /^[0-9a-fA-F]{2}$/.test(raw.slice(i + 2, i + 4))) {
      pendingBytes.push(parseInt(raw.slice(i + 2, i + 4), 16) & 0xff);
      i += 3;
      continue;
    }
    flushBytes();
    if (next === "n") chunks.push("\n");
    else if (next === "r") chunks.push("\r");
    else if (next === "t") chunks.push("\t");
    else if (next === '"' || next === "'" || next === "\\") chunks.push(next);
    else chunks.push(next);
    i += 1;
  }
  flushBytes();
  return chunks.join("");
}

const MIN_VALID_EPOCH_MS = 946684800000; // 2000-01-01T00:00:00Z

export function parseSummaryTimestampMs(val) {
  if (val === null || val === undefined) return 0;
  if (typeof val === "number") {
    if (!Number.isFinite(val) || val <= 0) return 0;
    if (val >= MIN_VALID_EPOCH_MS) return Math.floor(val);
    if (val >= MIN_VALID_EPOCH_MS / 1000 && val < 1e11) return Math.floor(val * 1000);
    return 0;
  }
  if (typeof val !== "string") return 0;
  const trimmed = val.trim();
  if (!trimmed || trimmed.startsWith("0001-") || trimmed.startsWith("0000-")) return 0;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return parseSummaryTimestampMs(Number(trimmed));
  }
  const iso = trimmed
    .replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})/, "$1T$2")
    .replace(/(\.\d{1,3})\d+(?=(?:Z|[+-]\d{2}:?\d{2})?$)/i, "$1");
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && parsed >= MIN_VALID_EPOCH_MS ? Math.floor(parsed) : 0;
}

/**
 * Parse top-level `archived`, `title`, and `last_user_view_time` from an Antigravity `.pbtxt` file.
 * Ignores nested submessages (such as `side_question_titles`) and comments.
 */
export function parseAnnotationViewMetadata(rawText) {
  if (typeof rawText !== "string" || !rawText) {
    return { archived: null, title: "", viewMs: 0 };
  }
  const archived = parseAnnotationArchivedStatus(rawText);
  let title = "";
  let viewMs = 0;

  let depth = 0;
  let quote = "";
  let escaped = false;
  let inComment = false;
  let token = "";
  let lastTopKey = "";
  let expectColonForKey = false;
  let captureTitleString = false;
  let titleBuf = "";
  let captureViewBlock = false;
  let viewBlockBuf = "";

  const flushToken = () => {
    if (!token) return;
    if (depth === 0) {
      if (token === "title" || token === "last_user_view_time") {
        lastTopKey = token;
        expectColonForKey = true;
      } else {
        lastTopKey = "";
        expectColonForKey = false;
      }
    }
    token = "";
  };

  for (let i = 0; i < rawText.length; i += 1) {
    const ch = rawText[i];
    if (inComment) {
      if (ch === "\n" || ch === "\r") inComment = false;
      continue;
    }
    if (quote) {
      if (escaped) {
        if (captureTitleString) titleBuf += "\\" + ch;
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = "";
        if (captureTitleString) {
          title = sanitizeWatchdogText(unescapePbtxtString(titleBuf), 64);
          captureTitleString = false;
          titleBuf = "";
          lastTopKey = "";
        }
      } else if (captureTitleString) {
        titleBuf += ch;
      }
      continue;
    }
    if (ch === "#") {
      flushToken();
      inComment = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      flushToken();
      quote = ch;
      if (depth === 0 && lastTopKey === "title" && !expectColonForKey) {
        captureTitleString = true;
        titleBuf = "";
      } else if (depth === 0) {
        lastTopKey = "";
        expectColonForKey = false;
      }
      continue;
    }
    if (ch === "{" || ch === "<") {
      flushToken();
      if (depth === 0 && lastTopKey === "last_user_view_time") {
        captureViewBlock = true;
        viewBlockBuf = "";
        lastTopKey = "";
        expectColonForKey = false;
      } else if (depth === 0) {
        lastTopKey = "";
        expectColonForKey = false;
      }
      depth += 1;
      continue;
    }
    if (ch === "}" || ch === ">") {
      flushToken();
      if (depth > 0) depth -= 1;
      if (depth === 0 && captureViewBlock) {
        captureViewBlock = false;
        const secMatch = viewBlockBuf.match(/(?:^|[\s;,])seconds\s*:\s*(-?\d+)(?=$|[\s;,])/i);
        const nanoMatch = viewBlockBuf.match(/(?:^|[\s;,])nanos\s*:\s*(\d+)(?=$|[\s;,])/i);
        const sec = secMatch ? Number(secMatch[1]) : 0;
        const nanos = nanoMatch ? Number(nanoMatch[1]) : 0;
        if (Number.isFinite(sec) && sec > 0) {
          const safeNanos = Number.isFinite(nanos) && nanos >= 0 && nanos < 1_000_000_000 ? nanos : 0;
          const ms = Math.floor(sec * 1000 + Math.floor(safeNanos / 1_000_000));
          if (ms >= MIN_VALID_EPOCH_MS) {
            viewMs = ms;
          }
        }
        viewBlockBuf = "";
      }
      continue;
    }
    if (captureViewBlock && depth === 1) {
      viewBlockBuf += ch;
      continue;
    }
    if (depth === 0) {
      if (/[A-Za-z0-9_]/.test(ch)) {
        token += ch;
      } else {
        flushToken();
        if (ch === ":" && expectColonForKey) {
          expectColonForKey = false;
        } else if (!/\s/.test(ch)) {
          lastTopKey = "";
          expectColonForKey = false;
        }
      }
    }
  }

  return { archived, title, viewMs };
}

function readConversationAnnotationArchived(agRoot, conversationId) {
  const safeId = sanitizeConversationId(conversationId);
  if (!agRoot || !safeId) return null;
  const annDir = path.resolve(agRoot, "annotations");
  const annPath = path.resolve(annDir, `${safeId}.pbtxt`);
  const rel = path.relative(
    process.platform === "win32" ? annDir.toLowerCase() : annDir,
    process.platform === "win32" ? annPath.toLowerCase() : annPath
  );
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || rel.startsWith("../") || path.isAbsolute(rel)) {
    return null;
  }
  let fd = null;
  try {
    if (!fs.existsSync(annPath)) return null;
    fd = fs.openSync(annPath, "r");
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size <= 0) return null;
    const toRead = Math.min(MAX_ANNOTATION_FILE_BYTES, st.size);
    const buf = Buffer.allocUnsafe(toRead);
    const bytesRead = fs.readSync(fd, buf, 0, toRead, 0);
    if (bytesRead <= 0) return null;
    return parseAnnotationArchivedStatus(buf.subarray(0, bytesRead).toString("utf8"));
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

export function resolveCandidateAnnotationDirs({ annotationsDir = "", summaryDbPath = "", allowDefaultDb = true } = {}) {
  if (typeof annotationsDir === "string" && annotationsDir.trim()) {
    return [path.resolve(annotationsDir.trim())];
  }
  const dbPaths = resolveCandidateSummaryDbPaths({ summaryDbPath, allowDefaultDb });
  const out = [];
  const seen = new Set();
  for (const dbPath of dbPaths) {
    const dir = path.resolve(path.dirname(dbPath), "annotations");
    const key = process.platform === "win32" ? dir.toLowerCase() : dir;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(dir);
    }
  }
  return out;
}

export const DEFAULT_ANNOTATION_FALLBACK_RESCAN_MS = 15_000;
export const DEFAULT_ANNOTATION_HEALTHY_RESCAN_MS = 180_000;
export const DEFAULT_ANNOTATION_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Incremental observer for Antigravity `annotations/<convId>.pbtxt` view timestamps.
 *
 * Between periodic rescans, stat each directory and process file names reported by fs.watch.
 * When `fs.watch` is active and healthy, relaxes periodic reconciliation rescans from 15s -> 180s
 * (falling back to 15s when the watcher is unavailable or errored) and evicts >14-day stale cache entries.
 * Active switch path: re-reads changed `.pbtxt` files,
 * filters archived & subagent conversations, and deterministically disambiguates
 * Antigravity's departing+arriving `<= 250ms` `last_user_view_time` burst.
 */
export function createAnnotationViewObserver(options = {}) {
  const {
    annotationsDir = "",
    summaryDbPath = "",
    allowDefaultDb = true,
    resolveDirsFn = null,
    isSubagentFn = null,
    minCheckIntervalMs = 300,
    burstWindowMs = 250,
    watchFn = null
  } = options || {};
  const hasExplicitFullRescan = options?.fullRescanIntervalMs !== undefined;
  const fallbackRescanMs = hasExplicitFullRescan
    ? Math.max(0, Number(options.fullRescanIntervalMs) || 0)
    : DEFAULT_ANNOTATION_FALLBACK_RESCAN_MS;
  const healthyRescanMs =
    options?.healthyRescanIntervalMs !== undefined
      ? Math.max(0, Number(options.healthyRescanIntervalMs) || 0)
      : hasExplicitFullRescan
        ? fallbackRescanMs
        : DEFAULT_ANNOTATION_HEALTHY_RESCAN_MS;
  const maxCacheAgeMs =
    options?.maxCacheAgeMs !== undefined
      ? Math.max(0, Number(options.maxCacheAgeMs) || 0)
      : DEFAULT_ANNOTATION_CACHE_MAX_AGE_MS;
  const effectiveWatchFn = typeof watchFn === "function" ? watchFn : fs.watch;

  const dirMtimes = new Map();
  const watches = new Map();
  const fileCache = new Map();
  const subagentCache = new Map();
  let lastPollCheckMs = 0;
  let lastFullRescanMs = 0;
  let lastEvictCheckMs = 0;
  let lastSelected = null;
  let lastProcessedBurstMaxViewMs = 0;
  let hasPolled = false;
  let rescanCount = 0;

  const checkIsSubagent = (convId, nowMs) => {
    if (typeof isSubagentFn !== "function") return false;
    const cached = subagentCache.get(convId);
    if (cached && nowMs < cached.expiresAt) {
      return cached.isSubagent;
    }
    let isSub = false;
    try {
      isSub = Boolean(isSubagentFn(convId));
    } catch {
      isSub = false;
    }
    if (subagentCache.size >= 512) {
      const oldest = subagentCache.keys().next().value;
      if (oldest !== undefined) subagentCache.delete(oldest);
    }
    subagentCache.set(convId, {
      isSubagent: isSub,
      expiresAt: nowMs + (isSub ? 600_000 : 60_000)
    });
    return isSub;
  };

  const readPbtxtBounded = (filePath) => {
    let fd = null;
    try {
      fd = fs.openSync(filePath, "r");
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size <= 0) return "";
      const toRead = Math.min(MAX_ANNOTATION_FILE_BYTES, st.size);
      const buf = Buffer.allocUnsafe(toRead);
      const bytesRead = fs.readSync(fd, buf, 0, toRead, 0);
      return bytesRead > 0 ? buf.subarray(0, bytesRead).toString("utf8") : "";
    } catch {
      return "";
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
      }
    }
  };

  const isStaleAge = (tsMs, nowMs) =>
    maxCacheAgeMs > 0 && Number.isFinite(nowMs) && nowMs > 0 && Number.isFinite(tsMs) && tsMs > 0 && nowMs - tsMs > maxCacheAgeMs;

  const evictStaleFileCache = (nowMs) => {
    if (maxCacheAgeMs <= 0 || !Number.isFinite(nowMs) || nowMs <= 0) return false;
    lastEvictCheckMs = nowMs;
    let evicted = false;
    for (const [cachedPath, entry] of fileCache.entries()) {
      if (!entry) {
        fileCache.delete(cachedPath);
        evicted = true;
        continue;
      }
      const freshTs = Math.max(Number(entry.mtimeMs || 0), Number(entry.viewMs || 0));
      if (isStaleAge(freshTs, nowMs)) {
        fileCache.delete(cachedPath);
        evicted = true;
      }
    }
    return evicted;
  };

  const refreshFile = (dir, name, notified = false, nowMs = 0) => {
    if (typeof name !== "string" || !name.endsWith(".pbtxt") || name !== path.basename(name)) return false;
    const rawId = name.slice(0, -6);
    const convId = sanitizeConversationId(rawId);
    if (!convId || convId !== rawId) return false;
    const fullPath = path.join(dir, name);
    let st;
    try {
      st = fs.statSync(fullPath);
    } catch (err) {
      return (err?.code === "ENOENT" || err?.code === "ENOTDIR") && fileCache.delete(fullPath);
    }
    if (!st.isFile() || st.size <= 0) return fileCache.delete(fullPath);
    if (!notified && isStaleAge(st.mtimeMs, nowMs)) {
      return fileCache.delete(fullPath);
    }
    const existing = fileCache.get(fullPath);
    if (!notified && existing?.mtimeMs === st.mtimeMs && existing.size === st.size) return false;
    const parsed = parseAnnotationViewMetadata(readPbtxtBounded(fullPath));
    const freshTs = Math.max(Number(st.mtimeMs || 0), Number(parsed.viewMs || 0));
    if (!notified && isStaleAge(freshTs, nowMs)) {
      return fileCache.delete(fullPath);
    }
    fileCache.set(fullPath, {
      convId, dir, mtimeMs: st.mtimeMs, size: st.size,
      viewMs: parsed.viewMs, title: parsed.title, archived: parsed.archived === true
    });
    return true;
  };

  const scanDirIncremental = (dir, nowMs = 0) => {
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch {
      return false;
    }
    let changed = false;
    const seen = new Set(names);
    for (const name of names) {
      if (refreshFile(dir, name, false, nowMs)) changed = true;
    }
    for (const [cachedPath, entry] of fileCache.entries()) {
      if (entry.dir === dir && !seen.has(path.basename(cachedPath))) {
        fileCache.delete(cachedPath);
        changed = true;
      }
    }
    return changed;
  };

  const closeWatch = (dir) => {
    watches.get(dir)?.watcher?.close();
    watches.delete(dir);
  };

  const watchDir = (dir, inode) => {
    const state = { inode, watcher: null, watcherErrored: false, dirty: new Set(), rescan: false, lastRescanMs: 0 };
    watches.set(dir, state);
    const invalidate = () => {
      try {
        state.watcher?.close();
      } catch {}
      state.watcher = null;
      state.watcherErrored = true;
      state.rescan = true;
    };
    try {
      state.watcher = effectiveWatchFn(dir, { persistent: false }, (event, name) => {
        // Windows reports an absolute rename for the watched directory itself and
        // can keep reporting it until the old watch handle is closed.
        if (event === "rename" && name && (path.isAbsolute(name) || name === path.basename(dir))) {
          invalidate();
          return;
        }
        if (!name || state.dirty.size >= 512) state.rescan = true;
        else if (name.endsWith(".pbtxt")) state.dirty.add(name);
      });
      state.watcher?.on?.("error", invalidate);
      if (!state.watcher) {
        state.watcherErrored = true;
      }
    } catch {
      // Filesystems without directory events still get periodic fallback rescans.
      state.watcher = null;
      state.watcherErrored = true;
    }
    return state;
  };

  const selectLatest = (prevConvId, nowMs) => {
    const candidates = [];
    for (const entry of fileCache.values()) {
      if (!entry || entry.archived === true || !entry.viewMs || entry.viewMs <= 0) continue;
      candidates.push(entry);
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      if (b.viewMs !== a.viewMs) return b.viewMs - a.viewMs;
      return b.mtimeMs - a.mtimeMs;
    });

    let maxViewMs = 0;
    const burst = [];
    for (const entry of candidates) {
      if (maxViewMs > 0 && maxViewMs - entry.viewMs > burstWindowMs) {
        break;
      }
      if (checkIsSubagent(entry.convId, nowMs)) {
        continue;
      }
      if (maxViewMs === 0) {
        maxViewMs = entry.viewMs;
      }
      if (maxViewMs - entry.viewMs <= burstWindowMs) {
        burst.push(entry);
      } else {
        break;
      }
    }
    if (burst.length === 0) return null;

    let pool = burst;
    const cleanPrev = sanitizeConversationId(prevConvId);
    const isNewBurst = maxViewMs > lastProcessedBurstMaxViewMs;
    if (burst.length >= 2 && cleanPrev) {
      if (isNewBurst) {
        const arriving = burst.filter((e) => e.convId !== cleanPrev);
        if (arriving.length > 0) {
          pool = arriving;
        }
      } else {
        const stay = burst.filter((e) => e.convId === cleanPrev);
        if (stay.length > 0) {
          pool = stay;
        }
      }
    }
    pool.sort((a, b) => {
      if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
      return b.viewMs - a.viewMs;
    });
    const best = pool[0];
    lastProcessedBurstMaxViewMs = Math.max(lastProcessedBurstMaxViewMs, maxViewMs);
    return {
      conversationId: best.convId,
      viewMs: best.viewMs,
      mtimeMs: best.mtimeMs,
      title: best.title || ""
    };
  };

  const poll = ({ prevConvId = "", nowMs = Date.now(), force = false } = {}) => {
    if (!force && hasPolled && minCheckIntervalMs > 0 && nowMs - lastPollCheckMs < minCheckIntervalMs) {
      return lastSelected;
    }
    const dirs =
      typeof resolveDirsFn === "function"
        ? resolveDirsFn()
        : resolveCandidateAnnotationDirs({ annotationsDir, summaryDbPath, allowDefaultDb });
    const dirList = Array.isArray(dirs) ? dirs.filter((d) => typeof d === "string" && d.trim()) : [];
    let anyPeriodicRescan = force || !hasPolled;
    let anyChanged = false;
    const activeDirs = new Set(dirList);

    for (const [cachedDir] of dirMtimes.entries()) {
      if (!activeDirs.has(cachedDir)) {
        closeWatch(cachedDir);
        dirMtimes.delete(cachedDir);
        for (const [p, entry] of fileCache.entries()) {
          if (entry.dir === cachedDir) fileCache.delete(p);
        }
        anyChanged = true;
      }
    }

    for (const dir of dirList) {
      let dirSt = null;
      try {
        dirSt = fs.statSync(dir);
      } catch {
        dirSt = null;
      }
      if (!dirSt || !dirSt.isDirectory()) {
        if (dirMtimes.has(dir)) {
          closeWatch(dir);
          dirMtimes.delete(dir);
          for (const [p, entry] of fileCache.entries()) {
            if (entry.dir === dir) fileCache.delete(p);
          }
          anyChanged = true;
        }
        continue;
      }
      const curDirMtime = Number.isFinite(dirSt.mtimeMs) ? dirSt.mtimeMs : 0;
      const prevDirMtime = dirMtimes.get(dir);
      let state = watches.get(dir);
      const dirHealthy = Boolean(state && state.watcher && !state.watcherErrored);
      const effectiveRescanMs = dirHealthy ? healthyRescanMs : fallbackRescanMs;
      const prevRescanTs = state && state.lastRescanMs > 0 ? state.lastRescanMs : lastFullRescanMs;
      const dirPeriodicRescan =
        force ||
        !hasPolled ||
        (effectiveRescanMs > 0 && nowMs - prevRescanTs >= effectiveRescanMs);
      if (!state || state.inode !== dirSt.ino || (!state.watcher && (dirPeriodicRescan || state.rescan))) {
        closeWatch(dir);
        state = watchDir(dir, dirSt.ino);
        state.rescan = true;
      }
      if (dirPeriodicRescan || state.rescan || prevDirMtime !== curDirMtime) {
        dirMtimes.set(dir, curDirMtime);
        if (scanDirIncremental(dir, nowMs)) {
          anyChanged = true;
        }
        state.rescan = false;
        state.lastRescanMs = nowMs;
        rescanCount += 1;
        if (dirPeriodicRescan) anyPeriodicRescan = true;
      }
      for (const name of state.dirty) {
        if (refreshFile(dir, name, true, nowMs)) anyChanged = true;
      }
      state.dirty.clear();
    }

    if (
      anyPeriodicRescan ||
      anyChanged ||
      (maxCacheAgeMs > 0 && (lastEvictCheckMs === 0 || nowMs - lastEvictCheckMs >= 60_000))
    ) {
      if (evictStaleFileCache(nowMs)) {
        anyChanged = true;
      }
    }

    lastPollCheckMs = nowMs;
    if (anyPeriodicRescan) {
      lastFullRescanMs = nowMs;
    }
    hasPolled = true;
    const selectedBecameSubagent = Boolean(
      !anyChanged &&
      !anyPeriodicRescan &&
      lastSelected &&
      lastSelected.conversationId &&
      typeof isSubagentFn === "function" &&
      checkIsSubagent(lastSelected.conversationId, nowMs)
    );
    if (anyChanged || anyPeriodicRescan || selectedBecameSubagent) {
      lastSelected = selectLatest(prevConvId, nowMs);
    }
    return lastSelected;
  };

  const reset = () => {
    for (const dir of watches.keys()) closeWatch(dir);
    dirMtimes.clear();
    fileCache.clear();
    subagentCache.clear();
    lastPollCheckMs = 0;
    lastFullRescanMs = 0;
    lastEvictCheckMs = 0;
    lastSelected = null;
    lastProcessedBurstMaxViewMs = 0;
    hasPolled = false;
    rescanCount = 0;
  };

  const getStats = () => {
    let healthyWatchers = 0;
    for (const state of watches.values()) {
      if (state && state.watcher && !state.watcherErrored) healthyWatchers += 1;
    }
    return {
      fileCacheSize: fileCache.size,
      watchedDirs: watches.size,
      healthyWatchers,
      rescanCount,
      fallbackRescanMs,
      healthyRescanMs,
      maxCacheAgeMs
    };
  };

  return { poll, reset, getStats };
}

function isSqliteMissingColumnError(err) {
  const msg = String(err?.message || err || "");
  return /no such column/i.test(msg);
}

function isSqliteBusyOrLockError(err) {
  const msg = String(err?.message || err || "");
  const code = String(err?.code || err?.errstr || "");
  return /SQLITE_BUSY|SQLITE_LOCKED|database is locked|database table is locked/i.test(`${code} ${msg}`);
}

function parseSummaryArchivedColumn(val) {
  if (val === null || val === undefined) return null;
  if (val === true) return true;
  if (val === false) return false;
  const rawStr = typeof val === "string" ? val.trim().toLowerCase() : "";
  if (rawStr === "true") return true;
  if (rawStr === "false") return false;
  const n = Number(val);
  if (Number.isFinite(n)) return n > 0;
  return null;
}

const FTS_ARCHIVED_IDS_QUERY =
  "SELECT DISTINCT conversation_id FROM conversations_fts WHERE archived = 1 OR archived = '1' OR lower(CAST(archived AS TEXT)) = 'true' OR (typeof(archived) IN ('integer', 'real') AND archived > 0)";
const FTS_ARCHIVED_CACHE_MAX = 8;
const FTS_ARCHIVED_CACHE_TTL_MS = 10_000;
const _ftsArchivedSetCache = new Map();
let _ftsArchivedQueryCount = 0;

function touchFtsArchivedSetCache(key, entry) {
  _ftsArchivedSetCache.delete(key);
  _ftsArchivedSetCache.set(key, entry);
}

function rememberFtsArchivedSetCache(key, entry) {
  if (_ftsArchivedSetCache.has(key)) {
    _ftsArchivedSetCache.delete(key);
  }
  while (_ftsArchivedSetCache.size >= FTS_ARCHIVED_CACHE_MAX) {
    const oldest = _ftsArchivedSetCache.keys().next().value;
    if (oldest === undefined) break;
    _ftsArchivedSetCache.delete(oldest);
  }
  _ftsArchivedSetCache.set(key, entry);
}

function readConversationFtsArchived(
  db,
  conversationId,
  errorState = null,
  { dbPath = "", dbStamp = null, nowMs = Date.now(), allowMemoryTtlMs = 0, useCache = true } = {}
) {
  if (!db || !conversationId) return null;
  const ftsKey = dbPath ? (process.platform === "win32" ? dbPath.toLowerCase() : dbPath) : "";
  if (useCache && ftsKey) {
    const cached = _ftsArchivedSetCache.get(ftsKey);
    if (cached) {
      if (
        allowMemoryTtlMs > 0 &&
        Number.isFinite(cached.cachedAt) &&
        nowMs >= cached.cachedAt &&
        nowMs - cached.cachedAt < allowMemoryTtlMs
      ) {
        touchFtsArchivedSetCache(ftsKey, cached);
        return cached.ids ? cached.ids.has(conversationId) : null;
      }
      if (dbStamp !== null && cached.dbStamp !== null && nowMs < cached.expiresAt && cached.dbStamp === dbStamp) {
        cached.cachedAt = nowMs;
        touchFtsArchivedSetCache(ftsKey, cached);
        return cached.ids ? cached.ids.has(conversationId) : null;
      }
    }
  }
  try {
    _ftsArchivedQueryCount += 1;
    const rows = db.prepare(FTS_ARCHIVED_IDS_QUERY).all();
    const ids = new Set();
    for (const row of rows || []) {
      const id = typeof row?.conversation_id === "string" ? row.conversation_id.trim() : "";
      if (id) ids.add(id);
    }
    if (useCache && ftsKey) {
      rememberFtsArchivedSetCache(ftsKey, {
        cachedAt: nowMs,
        dbStamp,
        expiresAt: nowMs + Math.max(FTS_ARCHIVED_CACHE_TTL_MS, allowMemoryTtlMs),
        ids
      });
    }
    return ids.has(conversationId);
  } catch (err) {
    if (isSqliteBusyOrLockError(err)) {
      if (errorState) errorState.hadError = true;
      return null;
    }
    if (useCache && ftsKey) {
      rememberFtsArchivedSetCache(ftsKey, {
        cachedAt: nowMs,
        dbStamp,
        expiresAt: nowMs + Math.max(FTS_ARCHIVED_CACHE_TTL_MS, allowMemoryTtlMs),
        ids: null
      });
    }
    return null;
  }
}

const SUMMARY_LOOKUP_CACHE_MAX = 256;
const SUMMARY_LOOKUP_CACHE_TTL_MS = 10_000;
const _summaryLookupCache = new Map();

export function clearConversationSummaryCache() {
  _summaryLookupCache.clear();
  _ftsArchivedSetCache.clear();
  _ftsArchivedQueryCount = 0;
}

export function getConversationSummaryCacheStats() {
  return {
    size: _summaryLookupCache.size,
    maxEntries: SUMMARY_LOOKUP_CACHE_MAX,
    ttlMs: SUMMARY_LOOKUP_CACHE_TTL_MS,
    policy: "lru",
    oldestKey: _summaryLookupCache.size > 0 ? _summaryLookupCache.keys().next().value : null,
    ftsQueryCount: _ftsArchivedQueryCount
  };
}

function statSignatureSafe(filePath, statCounter = null) {
  if (!filePath) return "-";
  if (statCounter) statCounter.statSyncs += 1;
  try {
    const st = fs.statSync(filePath);
    return `${Math.round(st.mtimeMs)}:${st.size}`;
  } catch {
    return "-";
  }
}

function buildSummaryDiskStamp(dbCandidates, safeId, statCounter = null, dbStampByPath = null) {
  const parts = [];
  for (const dbPath of dbCandidates) {
    const agRoot = path.dirname(dbPath);
    const annPath = path.resolve(agRoot, "annotations", `${safeId}.pbtxt`);
    const dbOnlyStamp = `${statSignatureSafe(dbPath, statCounter)}/${statSignatureSafe(`${dbPath}-wal`, statCounter)}`;
    if (dbStampByPath) dbStampByPath.set(dbPath, dbOnlyStamp);
    parts.push(`${dbOnlyStamp}/${statSignatureSafe(annPath, statCounter)}`);
  }
  return parts.join("|");
}

function touchSummaryLookupCache(key, entry) {
  // True O(1) LRU promotion: re-insert key at the Map tail so hot entries survive eviction.
  _summaryLookupCache.delete(key);
  _summaryLookupCache.set(key, entry);
}

function rememberSummaryLookupCache(key, entry) {
  if (_summaryLookupCache.has(key)) {
    _summaryLookupCache.delete(key);
  }
  while (_summaryLookupCache.size >= SUMMARY_LOOKUP_CACHE_MAX) {
    const oldest = _summaryLookupCache.keys().next().value;
    if (oldest === undefined) break;
    _summaryLookupCache.delete(oldest);
  }
  _summaryLookupCache.set(key, entry);
}

/**
 * Read-only, fail-open lookup of Antigravity's official short conversation title,
 * archive/killed status, and fallback workspace root from `conversation_summaries.db`
 * and sibling `annotations/<id>.pbtxt` (zero user-prompt leakage).
 */
export function lookupConversationSummary(conversationId, options = {}) {
  const safeId = sanitizeConversationId(conversationId);
  const safeOpts = options && typeof options !== "string" ? options : {};
  const inlineTitle = extractInlinePayloadTitle(safeOpts.payload);
  const inlineCwd = extractPayloadWorkspaceRoot(safeOpts.payload) || decodeFileUriOrPath(safeOpts.cwd || "");
  const inlineParentRaw = sanitizeConversationId(
    safeOpts.payload?.parentConversationId ||
      safeOpts.payload?.parent_conversation_id ||
      safeOpts.payload?.common?.parentConversationId ||
      safeOpts.payload?.common?.parent_conversation_id ||
      safeOpts.payload?.metadata?.parentConversationId ||
      safeOpts.payload?.metadata?.parent_conversation_id ||
      ""
  );
  const inlineParent = inlineParentRaw && inlineParentRaw !== safeId ? inlineParentRaw : "";
  const inlineSubagent = Boolean(
    inlineParent || (safeOpts.payload && isSubagentLeasePayload(safeOpts.payload))
  );
  if (!safeId) {
    return {
      found: false,
      title: inlineTitle,
      cwd: inlineCwd,
      isSubagent: inlineSubagent,
      killed: false,
      archived: false,
      parentConversationId: inlineParent,
      nestingDepth: 0,
      agentName: "",
      lastUserInputMs: 0
    };
  }
  if (inlineTitle && inlineCwd && !safeOpts.checkSubagent && !safeOpts.checkArchived && !safeOpts.checkUserInputTime) {
    return {
      found: false,
      title: inlineTitle,
      cwd: inlineCwd,
      isSubagent: inlineSubagent,
      killed: false,
      archived: false,
      parentConversationId: inlineParent,
      nestingDepth: 0,
      agentName: "",
      lastUserInputMs: 0
    };
  }

  const dbCandidates = resolveCandidateSummaryDbPaths({
    transcriptPath: safeOpts.transcriptPath || "",
    summaryDbPath: safeOpts.summaryDbPath || "",
    allowDefaultDb: safeOpts.allowDefaultDb !== false
  });
  const allowUntitledCustomAgent = safeOpts.allowUntitledCustomAgent !== false;
  const useCache = safeOpts.bypassCache !== true;
  const skipArchived = safeOpts.skipArchived === true && safeOpts.checkArchived !== true;
  const rawMemoryTtlMs = Number(safeOpts.allowMemoryTtlMs);
  const allowMemoryTtlMs =
    Number.isFinite(rawMemoryTtlMs) && rawMemoryTtlMs > 0 ? Math.min(300_000, Math.floor(rawMemoryTtlMs)) : 0;
  const cacheKey = useCache
    ? `${safeId}\0${allowUntitledCustomAgent ? "1" : "0"}\0${dbCandidates.join("\0")}`
    : "";
  const nowMs =
    Number.isFinite(Number(safeOpts.nowMs)) && Number(safeOpts.nowMs) > 0
      ? Math.floor(Number(safeOpts.nowMs))
      : Date.now();
  const cached = useCache ? _summaryLookupCache.get(cacheKey) : null;
  const cacheSatisfiesArchived = Boolean(cached && (skipArchived || cached.archivedResolved !== false));
  if (
    cached &&
    cacheSatisfiesArchived &&
    allowMemoryTtlMs > 0 &&
    Number.isFinite(cached.cachedAt) &&
    nowMs >= cached.cachedAt &&
    nowMs - cached.cachedAt < allowMemoryTtlMs
  ) {
    touchSummaryLookupCache(cacheKey, cached);
    const r = cached.record;
    return {
      found: r.found,
      title: inlineTitle || r.title,
      cwd: inlineCwd || r.cwd,
      isSubagent: Boolean(inlineSubagent || r.isSubagent),
      killed: r.killed,
      archived: r.archived,
      parentConversationId: inlineParent || r.parentConversationId,
      nestingDepth: r.nestingDepth,
      agentName: r.agentName,
      lastUserInputMs: r.lastUserInputMs || 0
    };
  }
  const statCounter = typeof safeOpts.onStatSync === "function" ? { statSyncs: 0 } : null;
  const dbStampByPath = useCache && allowMemoryTtlMs === 0 ? new Map() : null;
  const diskStamp =
    useCache && allowMemoryTtlMs === 0 ? buildSummaryDiskStamp(dbCandidates, safeId, statCounter, dbStampByPath) : null;
  if (statCounter && statCounter.statSyncs > 0) {
    try {
      safeOpts.onStatSync(statCounter.statSyncs);
    } catch {}
  }
  if (
    useCache &&
    cached &&
    cacheSatisfiesArchived &&
    diskStamp !== null &&
    cached.diskStamp !== null &&
    nowMs < cached.expiresAt &&
    cached.diskStamp === diskStamp
  ) {
    cached.cachedAt = nowMs;
    touchSummaryLookupCache(cacheKey, cached);
    const r = cached.record;
    return {
      found: r.found,
      title: inlineTitle || r.title,
      cwd: inlineCwd || r.cwd,
      isSubagent: Boolean(inlineSubagent || r.isSubagent),
      killed: r.killed,
      archived: r.archived,
      parentConversationId: inlineParent || r.parentConversationId,
      nestingDepth: r.nestingDepth,
      agentName: r.agentName,
      lastUserInputMs: r.lastUserInputMs || 0
    };
  }

  const SUMMARY_SELECT_VARIANTS = [
    "SELECT title, workspace_uris, parent_conversation_id, nesting_depth, agent_name, killed, archived, last_user_input_time FROM conversation_summaries WHERE conversation_id = ? LIMIT 1",
    "SELECT title, workspace_uris, parent_conversation_id, nesting_depth, agent_name, killed, last_user_input_time FROM conversation_summaries WHERE conversation_id = ? LIMIT 1",
    "SELECT title, workspace_uris, parent_conversation_id, nesting_depth, agent_name, killed, archived FROM conversation_summaries WHERE conversation_id = ? LIMIT 1",
    "SELECT title, workspace_uris, parent_conversation_id, nesting_depth, agent_name, killed FROM conversation_summaries WHERE conversation_id = ? LIMIT 1",
    "SELECT title, workspace_uris, parent_conversation_id, nesting_depth, agent_name FROM conversation_summaries WHERE conversation_id = ? LIMIT 1",
    "SELECT title, workspace_uris FROM conversation_summaries WHERE conversation_id = ? LIMIT 1"
  ];
  const lookupDeadlineMs =
    Number.isFinite(Number(safeOpts.maxWaitMs)) && Number(safeOpts.maxWaitMs) >= 10
      ? Math.min(5000, Math.floor(Number(safeOpts.maxWaitMs)))
      : 250;
  const lookupStartedAt = Date.now();
  let hadDbError = false;
  let fallbackArchived = false;
  for (const dbPath of dbCandidates) {
    const agRoot = path.dirname(dbPath);
    const annArchived = skipArchived ? null : readConversationAnnotationArchived(agRoot, safeId);
    if (annArchived === true) fallbackArchived = true;
    const ftsOpts = {
      dbPath,
      dbStamp: dbStampByPath ? dbStampByPath.get(dbPath) ?? null : null,
      nowMs,
      allowMemoryTtlMs,
      useCache
    };
    const remainingMs = lookupDeadlineMs - (Date.now() - lookupStartedAt);
    if (remainingMs <= 0) {
      hadDbError = true;
      break;
    }
    let db = null;
    try {
      if (!fs.existsSync(dbPath)) continue;
      const DatabaseSync = getLazyDatabaseSync();
      const timeoutBudget = Math.max(10, Math.min(remainingMs, 50));
      try {
        db = new DatabaseSync(dbPath, { readOnly: true, timeout: timeoutBudget });
      } catch {
        db = new DatabaseSync(dbPath, { readOnly: true });
        try {
          db.exec(`PRAGMA busy_timeout = ${timeoutBudget};`);
        } catch {}
      }
      let row = null;
      let lastQueryErr = null;
      for (let i = 0; i < SUMMARY_SELECT_VARIANTS.length; i += 1) {
        const remBeforeQuery = lookupDeadlineMs - (Date.now() - lookupStartedAt);
        if (i > 0 && remBeforeQuery <= 0) {
          hadDbError = true;
          lastQueryErr = new Error("SQLITE_BUSY: lookup deadline exceeded");
          break;
        }
        try {
          row = db.prepare(SUMMARY_SELECT_VARIANTS[i]).get(safeId);
          lastQueryErr = null;
          break;
        } catch (qErr) {
          lastQueryErr = qErr;
          if (!isSqliteMissingColumnError(qErr)) {
            break;
          }
        }
      }
      if (lastQueryErr) {
        throw lastQueryErr;
      }
      const parentErrState = { hadError: false };
      const dbParent = readConversationParentId(db, safeId, row?.parent_conversation_id, parentErrState);
      if (parentErrState.hadError) hadDbError = true;
      if (row || dbParent) {
        row ??= {};
        const dbTitle = typeof row.title === "string" ? sanitizeWatchdogText(row.title, 36) : "";
        const dbCwd = typeof row.workspace_uris === "string" ? parseWorkspaceUriToPath(row.workspace_uris) : "";
        const dbDepth = Number.isFinite(Number(row.nesting_depth))
          ? Math.max(0, Math.floor(Number(row.nesting_depth)))
          : 0;
        const dbAgent = typeof row.agent_name === "string" ? row.agent_name.trim().slice(0, 96) : "";
        const dbKilled = Boolean(row.killed === true || (Number.isFinite(Number(row.killed)) && Number(row.killed) > 0));
        const rowArchived = parseSummaryArchivedColumn(row.archived);
        const ftsErrState = { hadError: false };
        const dbArchived = skipArchived
          ? false
          : annArchived !== null
            ? annArchived
            : rowArchived !== null
              ? rowArchived
              : readConversationFtsArchived(db, safeId, ftsErrState, ftsOpts) === true;
        if (ftsErrState.hadError) hadDbError = true;
        const dbSubagent = isSummaryMetadataSubagent({
          conversationId: safeId,
          parentConversationId: dbParent,
          nestingDepth: dbDepth,
          agentName: dbAgent,
          title: dbTitle,
          allowUntitledCustomAgent
        });
        const dbLastUserInputMs = parseSummaryTimestampMs(row.last_user_input_time);
        const record = {
          found: true,
          title: dbTitle,
          cwd: dbCwd,
          isSubagent: dbSubagent,
          killed: dbKilled,
          archived: dbArchived,
          parentConversationId: dbParent,
          nestingDepth: dbDepth,
          agentName: dbAgent,
          lastUserInputMs: dbLastUserInputMs
        };
        if (useCache && !hadDbError) {
          rememberSummaryLookupCache(cacheKey, {
            cachedAt: nowMs,
            diskStamp,
            expiresAt: nowMs + Math.max(SUMMARY_LOOKUP_CACHE_TTL_MS, allowMemoryTtlMs),
            archivedResolved: !skipArchived,
            record
          });
        }
        return {
          found: true,
          title: inlineTitle || dbTitle,
          cwd: inlineCwd || dbCwd,
          isSubagent: Boolean(inlineSubagent || dbSubagent),
          killed: dbKilled,
          archived: dbArchived,
          parentConversationId: inlineParent || dbParent,
          nestingDepth: dbDepth,
          agentName: dbAgent,
          lastUserInputMs: dbLastUserInputMs
        };
      }
      if (!skipArchived && annArchived === null) {
        const ftsErrState = { hadError: false };
        if (readConversationFtsArchived(db, safeId, ftsErrState, ftsOpts) === true) {
          fallbackArchived = true;
        }
        if (ftsErrState.hadError) hadDbError = true;
      }
    } catch {
      hadDbError = true;
    } finally {
      if (db) {
        try {
          db.close();
        } catch {}
      }
    }
  }

  const missRecord = {
    found: false,
    title: "",
    cwd: "",
    isSubagent: false,
    killed: false,
    archived: fallbackArchived,
    parentConversationId: "",
    nestingDepth: 0,
    agentName: "",
    lastUserInputMs: 0
  };
  if (useCache && !hadDbError) {
    rememberSummaryLookupCache(cacheKey, {
      cachedAt: nowMs,
      diskStamp,
      expiresAt: nowMs + Math.max(SUMMARY_LOOKUP_CACHE_TTL_MS, allowMemoryTtlMs),
      archivedResolved: !skipArchived,
      record: missRecord
    });
  }
  return {
    found: false,
    title: inlineTitle,
    cwd: inlineCwd,
    isSubagent: inlineSubagent,
    killed: false,
    archived: fallbackArchived,
    parentConversationId: inlineParent,
    nestingDepth: 0,
    agentName: "",
    lastUserInputMs: 0
  };
}

export function lookupConversationTitle(conversationId, options = {}) {
  return lookupConversationSummary(conversationId, options).title;
}

const SUMMARY_RECENT_TIME_COLUMNS = [
  "last_modified_time",
  "updated_at",
  "modified_at",
  "last_updated_ms",
  "updated_ms",
  "last_step_time",
  "created_at"
];

function isSqliteLockError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  const code = String(err?.code || err?.errcode || "").toLowerCase();
  return (
    msg.includes("database is locked") ||
    msg.includes("database is busy") ||
    msg.includes("sqlite_busy") ||
    msg.includes("sqlite_locked") ||
    code.includes("busy") ||
    code.includes("locked")
  );
}

/**
 * Bounded lookup of recently active conversation IDs from a sibling `conversation_summaries.db`
 * alongside a `brain/` directory, honoring a shared wall-clock deadline and reporting
 * lock/budget degradation and ordering precision (`indexed_time` | `small_table_time` | `rowid_heuristic`).
 */
export function queryRecentConversationIdsFromSummaryDb(brainRoot, maxCandidates = 32, options = {}) {
  if (!brainRoot || typeof brainRoot !== "string") {
    return { ids: [], status: "missing", precision: "none" };
  }
  const resolvedRoot = path.resolve(brainRoot);
  if (path.basename(resolvedRoot).toLowerCase() !== "brain") {
    return { ids: [], status: "missing", precision: "none" };
  }
  const agRoot = path.dirname(resolvedRoot);
  if (!agRoot || agRoot === resolvedRoot) {
    return { ids: [], status: "missing", precision: "none" };
  }
  const summaryDbPath = path.join(agRoot, "conversation_summaries.db");
  const limit = Number.isFinite(Number(maxCandidates)) && Number(maxCandidates) >= 1
    ? Math.min(200, Math.floor(Number(maxCandidates)))
    : 32;
  const deadlineMs = Number.isFinite(Number(options?.deadlineMs)) ? Number(options.deadlineMs) : null;
  const remainingMs = () => (deadlineMs === null ? 150 : deadlineMs - Date.now());
  if (deadlineMs !== null && remainingMs() <= 0) {
    return { ids: [], status: "budget_exhausted", precision: "none" };
  }

  let db = null;
  try {
    if (!fs.existsSync(summaryDbPath)) {
      return { ids: [], status: "missing", precision: "none" };
    }
    const remOpen = remainingMs();
    if (deadlineMs !== null && remOpen <= 0) {
      return { ids: [], status: "budget_exhausted", precision: "none" };
    }
    const perOpTimeoutMs = Math.max(1, Math.min(40, Math.floor(remOpen)));
    const DatabaseSync = getLazyDatabaseSync();
    try {
      db = new DatabaseSync(summaryDbPath, { readOnly: true, timeout: perOpTimeoutMs });
    } catch {
      db = new DatabaseSync(summaryDbPath, { readOnly: true });
    }

    const syncBusyTimeout = () => {
      if (deadlineMs === null) return true;
      const rem = remainingMs();
      if (rem <= 0) return false;
      const stepTimeout = Math.max(1, Math.min(35, Math.floor(rem)));
      try {
        db.exec(`PRAGMA busy_timeout = ${stepTimeout}`);
      } catch {}
      return true;
    };

    if (!syncBusyTimeout()) return { ids: [], status: "budget_exhausted", precision: "none" };
    const cols = db.prepare("PRAGMA table_info(conversation_summaries)").all();
    const colNames = new Set((cols || []).map((c) => String(c?.name || "").toLowerCase()));
    if (!colNames.has("conversation_id")) {
      return { ids: [], status: "ok", precision: "none" };
    }

    const indexedLeadingCols = new Set();
    if (!syncBusyTimeout()) return { ids: [], status: "budget_exhausted", precision: "none" };
    try {
      const idxList = db.prepare("PRAGMA index_list(conversation_summaries)").all();
      for (const idx of idxList || []) {
        if (!syncBusyTimeout()) return { ids: [], status: "budget_exhausted", precision: "none" };
        const idxName = typeof idx?.name === "string" ? idx.name : "";
        if (!idxName) continue;
        try {
          const escapedIdx = idxName.replace(/"/g, '""');
          const idxCols = db.prepare(`PRAGMA index_info("${escapedIdx}")`).all();
          const first = (idxCols || []).find((c) => Number(c?.seqno) === 0);
          if (first && typeof first.name === "string") {
            indexedLeadingCols.add(first.name.toLowerCase());
          }
        } catch (idxErr) {
          if (isSqliteLockError(idxErr)) throw idxErr;
        }
      }
    } catch (listErr) {
      if (isSqliteLockError(listErr)) throw listErr;
    }

    const indexedTimeCol = SUMMARY_RECENT_TIME_COLUMNS.find(
      (c) => colNames.has(c) && indexedLeadingCols.has(c)
    );
    let orderCol = indexedTimeCol || "rowid";
    let precision = indexedTimeCol ? "indexed_time" : "rowid_heuristic";
    if (!indexedTimeCol) {
      const plainTimeCol = SUMMARY_RECENT_TIME_COLUMNS.find((c) => colNames.has(c));
      if (plainTimeCol) {
        if (!syncBusyTimeout()) return { ids: [], status: "budget_exhausted", precision: "none" };
        const isLargeTable = Boolean(
          db.prepare("SELECT 1 AS hit FROM conversation_summaries LIMIT 1 OFFSET 256").get()
        );
        if (!isLargeTable) {
          orderCol = plainTimeCol;
          precision = "small_table_time";
        }
      }
    }

    if (!syncBusyTimeout()) return { ids: [], status: "budget_exhausted", precision: "none" };
    let rows;
    try {
      rows = db
        .prepare(`SELECT conversation_id FROM conversation_summaries ORDER BY ${orderCol} DESC LIMIT ?`)
        .all(limit);
    } catch (selErr) {
      if (isSqliteLockError(selErr)) throw selErr;
      if (!syncBusyTimeout()) return { ids: [], status: "budget_exhausted", precision: "none" };
      precision = "rowid_heuristic";
      rows = db
        .prepare("SELECT conversation_id FROM conversation_summaries LIMIT ?")
        .all(limit);
    }
    const out = [];
    for (const row of rows || []) {
      const cid = sanitizeConversationId(row?.conversation_id);
      if (cid) out.push(cid);
    }
    return { ids: out, status: "ok", precision };
  } catch (err) {
    if (isSqliteLockError(err)) {
      return { ids: [], status: "locked", precision: "none" };
    }
    return { ids: [], status: "error", precision: "none" };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {}
    }
  }
}

export function listRecentConversationIdsFromSummaryDb(brainRoot, maxCandidates = 32, options = {}) {
  return queryRecentConversationIdsFromSummaryDb(brainRoot, maxCandidates, options).ids;
}

registerSummaryLookup(lookupConversationSummary);
