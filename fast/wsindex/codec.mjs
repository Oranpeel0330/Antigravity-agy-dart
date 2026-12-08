import { isAscii, isUtf8 } from "node:buffer";
import { buildLineTable } from "../../context/lib/line-table.js";

export const LINE_SLOT_FACTOR = 4194304;
export const BOUNDS = Object.freeze({
  maxWorkspaces: 4,
  maxFiles: 20000,
  maxDirs: 8000,
  maxIndexedBytes: 48 * 1024 * 1024,
  maxFileBytes: 2 * 1024 * 1024,
  maxTokenBytes: 4096,
  maxDirtyPaths: 2048,
  maxBarrierRounds: 64,
  maxRgScopes: 12,
  coldWaitMs: 2500,
  sliceMs: 8,
  rgTimeoutMs: 15000,
  rgListBytes: 32 * 1024 * 1024,
  evictionCooldownMs: 60000,
  compactDeadPosts: 200000,
  racyWindowMs: 2000,
  maxDirtyDepth: 40,
  maxControlErrors: 3
});

export const PRUNED_DIRS = Object.freeze([
  "node_modules",
  ".git",
  "dist",
  "build",
  "target",
  "coverage",
  "__pycache__",
  ".venv",
  ".next"
]);
export const PRUNED_DIR_SET = new Set(PRUNED_DIRS);
export const RG_IGNORE_NAMES = new Set([".gitignore", ".ignore", ".rgignore"]);
export const ANTIGRAVITY_IGNORE = ".antigravityignore";
export const MAX_ANTIGRAVITY_IGNORE_BYTES = 64 * 1024;
export const NOOP_IGNORE = Object.freeze({
  hasRules: false,
  ignoreFilePath: null,
  fingerprint: "",
  isIgnored: () => false
});

export const KELVIN = Buffer.from([0xe2, 0x84, 0xaa]);
export const LONG_S = Buffer.from([0xc5, 0xbf]);

export const KLASS_UNREAD = 0;
export const KLASS_TEXT = 1;
export const KLASS_OPAQUE = 2;
export const KLASS_LOSSY = 3;
export const KLASS_FOREIGN = 4;
export const KLASS_OVERSIZE = 5;
export const KLASS_NAMES = Object.freeze(["unread", "text", "opaque", "lossy", "foreign", "oversize"]);

export const FLAG_ASCII = 1;
export const FLAG_NUL_EARLY = 2;
export const FLAG_FOLD_HAZARD = 8;
export const FLAG_BOM3 = 16;

export const TRI_HASH_MULT = 2654435761;
export const TRI_EMPTY_KEY = 0xffffffff;
export const TWO_CHAR_TABLE_SIZE = 128 * 128;

export const WORD = new Uint8Array(256);
for (let c = 48; c <= 57; c++) WORD[c] = 1;
for (let c = 65; c <= 90; c++) WORD[c] = 1;
for (let c = 97; c <= 122; c++) WORD[c] = 1;
WORD[95] = 1;

export const FOLD = new Uint8Array(256);
for (let c = 0; c < 256; c++) FOLD[c] = c >= 65 && c <= 90 ? c + 32 : c;

export function triKeyOf(lower, offset) {
  return (lower.charCodeAt(offset) << 16) | (lower.charCodeAt(offset + 1) << 8) | lower.charCodeAt(offset + 2);
}

export function mtimeNsToMs(mtimeNs) {
  return Number(mtimeNs / 1000000000n) * 1e3 + Number(mtimeNs % 1000000000n) / 1e6;
}

export function isHiddenSkippedEntry(name, isDir) {
  return name.charCodeAt(0) === 46 && !(isDir && name === ".agents");
}

export function isWinDeletedWatchName(name) {
  return name.charCodeAt(1) === 58 || name.startsWith("\\\\");
}

export function buildTrigramBloom(buf) {
  let bits = 1024;
  while (bits < buf.length * 8 && bits < 8388608) bits *= 2;
  const bloom = new Uint32Array(bits >>> 5);
  const mask = bits - 1;
  for (let i = 0; i + 3 <= buf.length; i++) {
    const h = (Math.imul(Math.imul(FOLD[buf[i]], 65599) + FOLD[buf[i + 1]], 65599) + FOLD[buf[i + 2]]) & mask;
    bloom[h >>> 5] |= 1 << (h & 31);
  }
  return bloom;
}

export function nonTextMayContain(rec, literal, ignoreCase) {
  if (!rec.buf || !rec.bloom) return true;
  const mask = rec.bloom.length * 32 - 1;
  for (let i = 0; i + 3 <= literal.length; i++) {
    const h =
      (Math.imul(Math.imul(FOLD[literal[i]], 65599) + FOLD[literal[i + 1]], 65599) + FOLD[literal[i + 2]]) & mask;
    if ((rec.bloom[h >>> 5] & (1 << (h & 31))) === 0) return false;
  }
  return ignoreCase || literal.length < 3 || rec.buf.includes(literal);
}

export function classifyBuffer(buf) {
  const firstNul = buf.indexOf(0);
  const nulEarly = firstNul !== -1 && firstNul < 8192;
  let flags = nulEarly ? FLAG_NUL_EARLY : 0;
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    return {
      klassCode: KLASS_FOREIGN,
      klass: "foreign",
      flags: flags | FLAG_ASCII,
      ascii: true,
      nulEarly,
      bomLen: 0,
      foldHazard: false,
      table: null,
      bloom: null
    };
  }
  const ascii = firstNul === -1 && isAscii(buf);
  if (ascii) flags |= FLAG_ASCII;
  if (firstNul !== -1 || (!ascii && !isUtf8(buf))) {
    const isOpaque = firstNul !== -1;
    return {
      klassCode: isOpaque ? KLASS_OPAQUE : KLASS_LOSSY,
      klass: isOpaque ? "opaque" : "lossy",
      flags,
      ascii,
      nulEarly,
      bomLen: 0,
      foldHazard: false,
      table: null,
      bloom: buildTrigramBloom(buf)
    };
  }
  const bomLen = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0;
  if (bomLen === 3) flags |= FLAG_BOM3;
  const foldHazard = !ascii && (buf.includes(KELVIN) || buf.includes(LONG_S));
  if (foldHazard) flags |= FLAG_FOLD_HAZARD;
  return {
    klassCode: KLASS_TEXT,
    klass: "text",
    flags,
    ascii,
    nulEarly,
    bomLen,
    foldHazard,
    table: buildLineTable(buf),
    bloom: null
  };
}

export function matchBytesSpan(bytes, off, end, needleBytes, nLen, mode) {
  const len = end - off;
  if (mode === 0) {
    if (len !== nLen) return false;
    for (let k = 0; k < nLen; k++) {
      if (bytes[off + k] !== needleBytes[k]) return false;
    }
    return true;
  }
  if (len < nLen) return false;
  if (nLen === 0) return true;
  if (mode === 1) {
    for (let k = 0; k < nLen; k++) {
      if (bytes[off + k] !== needleBytes[k]) return false;
    }
    return true;
  }
  if (mode === 2) {
    const base = end - nLen;
    for (let k = 0; k < nLen; k++) {
      if (bytes[base + k] !== needleBytes[k]) return false;
    }
    return true;
  }
  const limit = end - nLen;
  const first = needleBytes[0];
  for (let pos = off; pos <= limit; pos++) {
    if (bytes[pos] !== first) continue;
    let k = 1;
    while (k < nLen && bytes[pos + k] === needleBytes[k]) k += 1;
    if (k === nLen) return true;
  }
  return false;
}

export function rgSelectionArgs({ ignoreFilePath, typeGlobs, glob, searchRootPosix }) {
  const args = ["--no-config", "--no-messages", "--max-filesize", "2M", "--crlf"];
  if (ignoreFilePath) args.push("--ignore-file", ignoreFilePath);
  if (typeGlobs) {
    for (const g of typeGlobs) args.push("--type-add", `agyfilter:${g}`);
    args.push("--type", "agyfilter");
  }
  if (glob) args.push(`--glob=${glob}`);
  const segments = searchRootPosix.split("/");
  for (const dir of PRUNED_DIRS) {
    if (!segments.includes(dir)) args.push(`--glob=!**/${dir}/**`);
  }
  return args;
}
