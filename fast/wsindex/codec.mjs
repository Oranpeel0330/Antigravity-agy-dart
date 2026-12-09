export const BOUNDS = Object.freeze({
  maxWorkspaces: 4,
  maxFiles: 50000,
  maxDirs: 16000,
  maxIndexBytes: 24 * 1024 * 1024,
  maxFileBytes: 2 * 1024 * 1024,
  maxBinaryPrefixIndexBytes: 64 * 1024,
  maxDirtyPaths: 512,
  maxBarrierRounds: 64,
  maxRgScopes: 12,
  coldWaitMs: 2500,
  sliceMs: 36,
  rgTimeoutMs: 15000,
  rgListBytes: 32 * 1024 * 1024,
  evictionCooldownMs: 60000,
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
export const NOOP_IGNORE = Object.freeze({
  hasRules: false,
  ignoreFilePath: null,
  fingerprint: "",
  isIgnored: () => false
});

export const F_INDEXED = 1;
export const F_OPAQUE_EARLY = 2;
export const F_OPAQUE_LATE = 4;
export const F_LOSSY = 8;
export const F_UTF16 = 16;
export const F_OVERSIZE = 32;
export const F_UNINDEXED_NONTEXT = 64;
export const F_FOLD_HAZARD = 128;

export const KELVIN_BYTES = Buffer.from([0xe2, 0x84, 0xaa]);
export const LONG_S_BYTES = Buffer.from([0xc5, 0xbf]);

export const FOLD = new Uint8Array(256);
for (let c = 0; c < 256; c++) FOLD[c] = c >= 65 && c <= 90 ? c + 32 : c;

export function normalizeRel(rel) {
  return rel.includes("\\") ? rel.replace(/\\/g, "/") : rel;
}

export function isHiddenSkippedEntry(name, isDir) {
  return name.charCodeAt(0) === 46 && !(isDir && name === ".agents");
}

export function isWinDeletedWatchName(name) {
  return name.charCodeAt(1) === 58 || name.startsWith("\\\\");
}

export function hasUtf16Bom(buf, len = buf.length) {
  return len >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff));
}

export function hasUtf8Bom(buf, len = buf.length) {
  return len >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
}

export function detachBuffer(view) {
  if (!view || !view.buffer) return;
  const ab = view.buffer;
  // Never detach a slice of Node's shared Buffer pool.
  if (view.byteOffset !== 0 || view.byteLength !== ab.byteLength) return;
  if (typeof ab.transfer !== "function") return;
  try {
    ab.transfer(0);
  } catch {}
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
