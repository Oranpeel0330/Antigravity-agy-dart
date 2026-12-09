import { isAscii, isUtf8 } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  BOUNDS,
  FOLD,
  F_FOLD_HAZARD,
  F_INDEXED,
  F_LOSSY,
  F_OPAQUE_EARLY,
  F_OPAQUE_LATE,
  F_OVERSIZE,
  F_UNINDEXED_NONTEXT,
  F_UTF16,
  KELVIN_BYTES,
  LONG_S_BYTES,
  PRUNED_DIR_SET,
  detachBuffer,
  hasUtf16Bom,
  isHiddenSkippedEntry
} from "./codec.mjs";

const EMPTY_KEY = 0xffffffff;
const EMPTY_INT32 = new Int32Array(0);
const INITIAL_HT_CAP = 262144;
// 2^28: tri (24b) * 2^28 + byteLen (<=28b) stays within exact 53-bit IEEE754 integer range.
const PACK_SHIFT = 268435456;
const HASH_MULT = 2654435761;
const QUERY_READ_BUF_BYTES = 256 * 1024;
const CASE_INSENSITIVE_FS = process.platform === "win32";

function varintLen(v) {
  if (v < 128) return 1;
  if (v < 16384) return 2;
  if (v < 2097152) return 3;
  if (v < 268435456) return 4;
  return 5;
}

function writeVarint(out, pos, v) {
  while (v >= 0x80) {
    out[pos++] = (v & 0x7f) | 0x80;
    v >>>= 7;
  }
  out[pos++] = v;
  return pos;
}

function binarySearchUint32(arr, target) {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = arr[mid];
    if (v === target) return mid;
    if (v < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

export function extractQueryTrigrams(literals) {
  const tris = [];
  for (let li = 0; li < literals.length; li++) {
    const buf = Buffer.from(literals[li], "utf8");
    if (buf.length < 3) continue;
    for (let i = 0; i <= buf.length - 3; i++) {
      const tri = (FOLD[buf[i]] << 16) | (FOLD[buf[i + 1]] << 8) | FOLD[buf[i + 2]];
      let dup = false;
      for (let j = 0; j < tris.length; j++) {
        if (tris[j] === tri) {
          dup = true;
          break;
        }
      }
      if (!dup) tris.push(tri);
    }
  }
  return tris.length > 0 ? tris : null;
}

function readIntoBuildBuffer(absPath, readBuf, maxFileBytes, expectedMeta = null) {
  let fd = -1;
  try {
    fd = fs.openSync(absPath, "r");
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { status: "error", len: 0, size: 0, mtimeMs: 0 };
    if (st.size > maxFileBytes) return { status: "oversize", len: 0, size: st.size, mtimeMs: st.mtimeMs };
    if (expectedMeta && (st.size !== expectedMeta.size || st.mtimeMs !== expectedMeta.mtimeMs)) {
      return { status: "changed", len: 0, size: st.size, mtimeMs: st.mtimeMs };
    }
    let offset = 0;
    const limit = maxFileBytes + 1;
    while (offset < limit) {
      const n = fs.readSync(fd, readBuf, offset, limit - offset, offset);
      if (n === 0) break;
      offset += n;
    }
    if (offset > maxFileBytes) return { status: "oversize", len: 0, size: offset, mtimeMs: st.mtimeMs };
    if (expectedMeta && offset !== expectedMeta.size) {
      return { status: "changed", len: offset, size: offset, mtimeMs: st.mtimeMs };
    }
    return { status: "ok", len: offset, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return { status: "error", len: 0, size: 0, mtimeMs: 0 };
  } finally {
    if (fd !== -1) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function mergeSortedInt32(a, aLen, b, bLen, deletedFids) {
  const out = new Int32Array(aLen + bLen);
  let i = 0;
  let j = 0;
  let k = 0;
  const hasDel = deletedFids.size > 0;
  while (i < aLen && j < bLen) {
    const va = a[i];
    const vb = b[j];
    let pick;
    if (va < vb) {
      pick = va;
      i += 1;
    } else if (vb < va) {
      pick = vb;
      j += 1;
    } else {
      pick = va;
      i += 1;
      j += 1;
    }
    if (!hasDel || !deletedFids.has(pick)) out[k++] = pick;
  }
  while (i < aLen) {
    const va = a[i++];
    if (!hasDel || !deletedFids.has(va)) out[k++] = va;
  }
  while (j < bLen) {
    const vb = b[j++];
    if (!hasDel || !deletedFids.has(vb)) out[k++] = vb;
  }
  return { fids: out, len: k };
}

export class VarintTrigramIndex {
  constructor({
    rootDir,
    pathBytes,
    pathOffs,
    fileFlags,
    fileDepth,
    fileBlockDepth,
    fileCount,
    indexedCount,
    dictTris,
    dictOffs,
    postings,
    nonAsciiFids,
    utf16Fids,
    unindexedNonTextFids,
    foldHazardCount,
    totalPathBytes,
    buildMs
  }) {
    this.rootDir = rootDir;
    this.pathBytes = pathBytes;
    this.pathOffs = pathOffs;
    this.fileFlags = fileFlags;
    this.fileDepth = fileDepth;
    this.fileBlockDepth = fileBlockDepth;
    this.fileCount = fileCount;
    this.indexedCount = indexedCount;
    this.dictTris = dictTris;
    this.dictOffs = dictOffs;
    this.postings = postings;
    this.nonAsciiFids = nonAsciiFids;
    this.utf16Fids = utf16Fids;
    this.unindexedNonTextFids = unindexedNonTextFids;
    this.foldHazardCount = foldHazardCount;
    this.totalPathBytes = totalPathBytes;
    this.buildMs = buildMs;

    this.dirtyFids = new Set();
    this.deletedFids = new Set();
    this.addedRels = new Set();
    this.addedMeta = new Map();
    this._lowerToFid = null;
    this._addedLowerToRel = null;
    this._scratchFids = null;
    this._queryReadBuf = null;
  }

  indexBytes() {
    return (
      this.dictTris.byteLength +
      this.dictOffs.byteLength +
      this.postings.byteLength +
      this.pathBytes.byteLength +
      this.pathOffs.byteLength +
      this.fileFlags.byteLength +
      this.fileDepth.byteLength +
      this.fileBlockDepth.byteLength +
      this.nonAsciiFids.byteLength +
      this.utf16Fids.byteLength +
      this.unindexedNonTextFids.byteLength
    );
  }

  liveFileCount() {
    return this.fileCount - this.deletedFids.size + this.addedRels.size;
  }

  relPathOf(fid) {
    return this.pathBytes.toString("utf8", this.pathOffs[fid], this.pathOffs[fid + 1]);
  }

  absPathOf(fid) {
    const rel = this.relPathOf(fid);
    return path.join(this.rootDir, rel);
  }

  findFidByRel(rel) {
    let lo = 0;
    let hi = this.fileCount - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const cur = this.relPathOf(mid);
      if (cur === rel) return mid;
      if (cur < rel) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }

  findFidByRelInsensitive(rel) {
    const exact = this.findFidByRel(rel);
    if (exact !== -1 || !CASE_INSENSITIVE_FS) return exact;
    if (!this._lowerToFid) {
      const map = new Map();
      for (let fid = 0; fid < this.fileCount; fid++) {
        map.set(this.relPathOf(fid).toLowerCase(), fid);
      }
      this._lowerToFid = map;
    }
    const found = this._lowerToFid.get(rel.toLowerCase());
    return found === undefined ? -1 : found;
  }

  findAddedRelInsensitive(rel) {
    if (this.addedRels.size === 0) return null;
    if (this.addedRels.has(rel)) return rel;
    if (!CASE_INSENSITIVE_FS) return null;
    if (!this._addedLowerToRel) {
      this._addedLowerToRel = new Map();
      for (const r of this.addedRels) this._addedLowerToRel.set(r.toLowerCase(), r);
    }
    return this._addedLowerToRel.get(rel.toLowerCase()) ?? null;
  }

  markDirty(fid) {
    if (fid < 0 || fid >= this.fileCount) return;
    this.deletedFids.delete(fid);
    this.dirtyFids.add(fid);
  }

  markDeleted(fid) {
    if (fid < 0 || fid >= this.fileCount) return;
    this.dirtyFids.delete(fid);
    this.deletedFids.add(fid);
  }

  markAdded(rel, depth, blockDepth) {
    const fid = this.findFidByRelInsensitive(rel);
    if (fid !== -1) {
      if (this.relPathOf(fid) === rel) {
        this.markDirty(fid);
        return;
      }
      this.markDeleted(fid);
    }
    const prevAdded = this.findAddedRelInsensitive(rel);
    if (prevAdded && prevAdded !== rel) {
      this.addedRels.delete(prevAdded);
      this.addedMeta.delete(prevAdded);
      this._addedLowerToRel?.delete(prevAdded.toLowerCase());
    }
    this.addedRels.add(rel);
    this.addedMeta.set(rel, { depth, blockDepth });
    if (this._addedLowerToRel) this._addedLowerToRel.set(rel.toLowerCase(), rel);
  }

  markDeletedRel(rel) {
    const existingAdded = this.findAddedRelInsensitive(rel);
    if (existingAdded) {
      this.addedRels.delete(existingAdded);
      this.addedMeta.delete(existingAdded);
      this._addedLowerToRel?.delete(existingAdded.toLowerCase());
    }
    const fid = this.findFidByRelInsensitive(rel);
    if (fid !== -1) this.markDeleted(fid);
  }

  markDirDeleted(dirRel) {
    const prefix = dirRel ? `${dirRel}/` : "";
    if (!prefix) {
      for (let fid = 0; fid < this.fileCount; fid++) this.markDeleted(fid);
      this.addedRels.clear();
      this.addedMeta.clear();
      this._addedLowerToRel = null;
      return;
    }
    const [lo, hi] = this.rangeForPrefix(dirRel);
    for (let fid = lo; fid < hi; fid++) this.markDeleted(fid);
    if (CASE_INSENSITIVE_FS) {
      const prefixLower = prefix.toLowerCase();
      for (const r of [...this.addedRels]) {
        if (r.toLowerCase().startsWith(prefixLower)) {
          this.addedRels.delete(r);
          this.addedMeta.delete(r);
          this._addedLowerToRel?.delete(r.toLowerCase());
        }
      }
    } else {
      for (const r of [...this.addedRels]) {
        if (r.startsWith(prefix)) {
          this.addedRels.delete(r);
          this.addedMeta.delete(r);
        }
      }
    }
  }

  rangeForPrefix(dirRel) {
    if (!dirRel) return [0, this.fileCount];
    const prefix = `${dirRel}/`;
    let lo = 0;
    let hi = this.fileCount;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.relPathOf(mid) < prefix) lo = mid + 1;
      else hi = mid;
    }
    let end = lo;
    while (end < this.fileCount && this.relPathOf(end).startsWith(prefix)) end += 1;
    return [lo, end];
  }

  sortedAddedRels(dirRel = "") {
    if (this.addedRels.size === 0) return null;
    const prefix = dirRel ? `${dirRel}/` : "";
    const out = [];
    for (const rel of this.addedRels) {
      if (!prefix || rel.startsWith(prefix)) out.push(rel);
    }
    if (out.length === 0) return null;
    out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return out;
  }

  readCandidate(absPath, maxFileBytes = BOUNDS.maxFileBytes) {
    if (!this._queryReadBuf) this._queryReadBuf = Buffer.allocUnsafe(QUERY_READ_BUF_BYTES);
    let fd = -1;
    try {
      fd = fs.openSync(absPath, "r");
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size === 0 || st.size > maxFileBytes) return null;
      const buf = st.size <= this._queryReadBuf.length ? this._queryReadBuf : Buffer.allocUnsafe(st.size);
      let off = 0;
      while (off < st.size) {
        const n = fs.readSync(fd, buf, off, st.size - off, off);
        if (n === 0) break;
        off += n;
      }
      if (off === 0 || off > maxFileBytes) return null;
      return { buf, len: off };
    } catch {
      return null;
    } finally {
      if (fd !== -1) {
        try {
          fs.closeSync(fd);
        } catch {}
      }
    }
  }

  lookupCandidates(literals, { ignoreCase = false } = {}) {
    const added = this.sortedAddedRels();
    const tris = extractQueryTrigrams(literals);
    if (!tris) {
      return { all: true, fids: null, len: 0, added };
    }

    const lists = [];
    let missing = false;
    for (let i = 0; i < tris.length; i++) {
      const idx = binarySearchUint32(this.dictTris, tris[i]);
      if (idx === -1) {
        missing = true;
        break;
      }
      const start = this.dictOffs[idx];
      const end = this.dictOffs[idx + 1];
      lists.push({ start, end, byteLen: end - start });
    }

    let cur = EMPTY_INT32;
    let curLen = 0;

    if (missing) {
      const hasExtra =
        this.dirtyFids.size > 0 ||
        this.unindexedNonTextFids.length > 0 ||
        (ignoreCase && this.nonAsciiFids.length > 0);
      if (!hasExtra && !added) {
        return { all: false, fids: EMPTY_INT32, len: 0, added: null };
      }
    } else {
      lists.sort((a, b) => a.byteLen - b.byteLen);
      if (!this._scratchFids || this._scratchFids.length < this.fileCount) {
        this._scratchFids = new Int32Array(Math.max(1, this.fileCount));
      }
      const postings = this.postings;
      cur = this._scratchFids;

      // Decode shortest posting list first (1-based first delta; 0x00 marks truncated tail sentinel).
      {
        let p = lists[0].start;
        const end = lists[0].end;
        let fid = -1;
        while (p < end) {
          let b = postings[p++];
          if (b === 0) break;
          let delta = b & 0x7f;
          if (b & 0x80) {
            let shift = 7;
            do {
              b = postings[p++];
              delta |= (b & 0x7f) << shift;
              shift += 7;
            } while (b & 0x80);
          }
          fid += delta;
          cur[curLen++] = fid;
        }
      }

      // In-place two-pointer intersection with remaining lists.
      for (let li = 1; li < lists.length && curLen > 0; li++) {
        let p = lists[li].start;
        const end = lists[li].end;
        let fid = -1;
        let i = 0;
        let outLen = 0;
        while (p < end && i < curLen) {
          let b = postings[p++];
          if (b === 0) break;
          let delta = b & 0x7f;
          if (b & 0x80) {
            let shift = 7;
            do {
              b = postings[p++];
              delta |= (b & 0x7f) << shift;
              shift += 7;
            } while (b & 0x80);
          }
          fid += delta;
          while (i < curLen && cur[i] < fid) i += 1;
          if (i < curLen && cur[i] === fid) {
            cur[outLen++] = fid;
            i += 1;
          }
        }
        curLen = outLen;
      }
    }

    // Merge dirtyFids, unindexedNonTextFids, and (for ignoreCase) nonAsciiFids while stripping deletedFids.
    const needExtra =
      this.dirtyFids.size > 0 ||
      this.unindexedNonTextFids.length > 0 ||
      (ignoreCase && this.nonAsciiFids.length > 0);
    if (!needExtra) {
      if (this.deletedFids.size > 0 && curLen > 0) {
        let outLen = 0;
        for (let i = 0; i < curLen; i++) {
          const fid = cur[i];
          if (!this.deletedFids.has(fid)) cur[outLen++] = fid;
        }
        curLen = outLen;
      }
      return { all: false, fids: cur, len: curLen, added };
    }

    let mergedFids = cur;
    let mergedLen = curLen;
    if (this.dirtyFids.size > 0) {
      const dirtySorted = Int32Array.from(this.dirtyFids).sort((a, b) => a - b);
      const m = mergeSortedInt32(mergedFids, mergedLen, dirtySorted, dirtySorted.length, this.deletedFids);
      mergedFids = m.fids;
      mergedLen = m.len;
    }
    if (this.unindexedNonTextFids.length > 0) {
      const m = mergeSortedInt32(
        mergedFids,
        mergedLen,
        this.unindexedNonTextFids,
        this.unindexedNonTextFids.length,
        this.deletedFids
      );
      mergedFids = m.fids;
      mergedLen = m.len;
    }
    if (ignoreCase && this.nonAsciiFids.length > 0) {
      const m = mergeSortedInt32(
        mergedFids,
        mergedLen,
        this.nonAsciiFids,
        this.nonAsciiFids.length,
        this.deletedFids
      );
      mergedFids = m.fids;
      mergedLen = m.len;
    }
    return { all: false, fids: mergedFids, len: mergedLen, added };
  }

  dispose() {
    detachBuffer(this.dictTris);
    detachBuffer(this.dictOffs);
    detachBuffer(this.postings);
    detachBuffer(this.pathOffs);
    detachBuffer(this.fileFlags);
    detachBuffer(this.fileDepth);
    detachBuffer(this.fileBlockDepth);
    detachBuffer(this.nonAsciiFids);
    detachBuffer(this.utf16Fids);
    detachBuffer(this.unindexedNonTextFids);
    detachBuffer(this._scratchFids);
    detachBuffer(this._queryReadBuf);
    this._lowerToFid = null;
    this._addedLowerToRel = null;
    this._scratchFids = null;
    this._queryReadBuf = null;
  }
}

export async function buildVarintIndexSliced({
  rootDir,
  walkIgnoreDirs,
  bounds = BOUNDS,
  pause,
  isCancelled,
  onScanDone
}) {
  const t0 = performance.now();
  const rootPrefix = rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep;
  const dirs = new Map();
  const rootDirMeta = { rel: "", key: "", depth: 0, blockDepth: 0 };
  dirs.set("", rootDirMeta);
  const gitPointerDirs = new Set();
  const seenFileKeys = CASE_INSENSITIVE_FS ? new Set() : null;
  const scannedFiles = [];
  const stack = [rootDirMeta];
  let sliceStart = performance.now();

  // Pass 0: time-sliced directory walk (same visibility rules as walkFiles + rg superset).
  while (stack.length > 0) {
    if (isCancelled()) return { status: "cancelled" };
    const dir = stack.pop();
    const absDir = dir.rel ? rootPrefix + dir.rel.split("/").join(path.sep) : rootDir;
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (let ei = 0; ei < entries.length; ei++) {
      const entry = entries[ei];
      const name = entry.name;
      const isDir = entry.isDirectory();
      if (isHiddenSkippedEntry(name, isDir)) {
        if (name === ".git" && !isDir) gitPointerDirs.add(absDir);
        continue;
      }
      const rel = dir.rel ? `${dir.rel}/${name}` : name;
      const key = CASE_INSENSITIVE_FS ? rel.toLowerCase() : rel;
      if (isDir) {
        if (PRUNED_DIR_SET.has(name)) continue;
        if (dirs.has(key)) {
          if (dirs.get(key).rel !== rel) return { status: "dead", reason: "paths differ only by case" };
          continue;
        }
        if (dirs.size >= bounds.maxDirs) return { status: "dead", reason: "too many directories" };
        const depth = dir.depth + 1;
        const blockDepth = walkIgnoreDirs.has(name) ? depth : dir.blockDepth;
        const child = { rel, key, depth, blockDepth };
        dirs.set(key, child);
        stack.push(child);
      } else if (entry.isFile()) {
        if (seenFileKeys) {
          if (seenFileKeys.has(key)) return { status: "dead", reason: "paths differ only by case" };
          seenFileKeys.add(key);
        }
        if (scannedFiles.length >= bounds.maxFiles) return { status: "dead", reason: "too many files" };
        scannedFiles.push({ rel, depth: dir.depth, blockDepth: dir.blockDepth });
      }
      if ((ei & 63) === 63 && performance.now() - sliceStart >= bounds.sliceMs) {
        await pause();
        sliceStart = performance.now();
        if (isCancelled()) return { status: "cancelled" };
      }
    }
    if (performance.now() - sliceStart >= bounds.sliceMs) {
      await pause();
      sliceStart = performance.now();
      if (isCancelled()) return { status: "cancelled" };
    }
  }

  scannedFiles.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const fileCount = scannedFiles.length;

  // Pack relative paths into a single UTF-8 Buffer + Uint32Array offsets.
  const pathOffs = new Uint32Array(fileCount + 1);
  const fileDepth = new Uint8Array(fileCount);
  const fileBlockDepth = new Uint8Array(fileCount);
  let totalPathUtf8 = 0;
  let totalPathBytes = 0;
  for (let i = 0; i < fileCount; i++) {
    const item = scannedFiles[i];
    pathOffs[i] = totalPathUtf8;
    const bl = Buffer.byteLength(item.rel, "utf8");
    totalPathUtf8 += bl;
    totalPathBytes += rootPrefix.length + item.rel.length + 16;
    fileDepth[i] = Math.min(255, item.depth);
    fileBlockDepth[i] = Math.min(255, item.blockDepth);
  }
  pathOffs[fileCount] = totalPathUtf8;
  const pathBytes = Buffer.allocUnsafe(totalPathUtf8);
  for (let i = 0; i < fileCount; i++) {
    pathBytes.write(scannedFiles[i].rel, pathOffs[i], pathOffs[i + 1] - pathOffs[i], "utf8");
  }

  if (onScanDone) onScanDone({ dirs, gitPointerDirs });

  const fileFlags = new Uint8Array(fileCount);
  const nonAsciiList = [];
  const utf16List = [];
  const unindexedNonTextList = [];
  const buildDirtyFids = [];
  let indexedCount = 0;
  let foldHazardCount = 0;

  let cap = INITIAL_HT_CAP;
  let mask = cap - 1;
  let htKeys = null;
  let htLastFid = null;
  let htBytes = null;
  let htEnd = null;
  let readBuf = null;
  let packed = null;
  let pass1Size = null;
  let pass1Mtime = null;

  try {
    htKeys = new Uint32Array(cap);
    htKeys.fill(EMPTY_KEY);
    htLastFid = new Int32Array(cap);
    htLastFid.fill(-1);
    htBytes = new Uint32Array(cap);
    readBuf = Buffer.allocUnsafe(bounds.maxFileBytes + 1);
    pass1Size = new Int32Array(fileCount);
    pass1Mtime = new Float64Array(fileCount);
    let used = 0;
    let estPostingsBytes = 0;

    const grow = () => {
      const oldKeys = htKeys;
      const oldLast = htLastFid;
      const oldBytes = htBytes;
      const newCap = cap * 2;
      const newMask = newCap - 1;
      const nKeys = new Uint32Array(newCap);
      nKeys.fill(EMPTY_KEY);
      const nLast = new Int32Array(newCap);
      nLast.fill(-1);
      const nBytes = new Uint32Array(newCap);
      for (let i = 0; i < cap; i++) {
        const k = oldKeys[i];
        if (k === EMPTY_KEY) continue;
        let s = (Math.imul(k, HASH_MULT) >>> 0) & newMask;
        while (nKeys[s] !== EMPTY_KEY) s = (s + 1) & newMask;
        nKeys[s] = k;
        nLast[s] = oldLast[i];
        nBytes[s] = oldBytes[i];
      }
      cap = newCap;
      mask = newMask;
      htKeys = nKeys;
      htLastFid = nLast;
      htBytes = nBytes;
      detachBuffer(oldKeys);
      detachBuffer(oldLast);
      detachBuffer(oldBytes);
    };

    // Pass 1: classify files and compute exact delta-varint posting byte lengths.
    sliceStart = performance.now();
    for (let fid = 0; fid < fileCount; fid++) {
      if (isCancelled()) return { status: "cancelled" };
      const rel = pathBytes.toString("utf8", pathOffs[fid], pathOffs[fid + 1]);
      const absPath = rootPrefix + (path.sep === "/" ? rel : rel.replace(/\//g, path.sep));
      const res = readIntoBuildBuffer(absPath, readBuf, bounds.maxFileBytes);
      if (res.status === "oversize") {
        fileFlags[fid] = F_OVERSIZE;
      } else if (res.status !== "ok") {
        fileFlags[fid] = F_UNINDEXED_NONTEXT;
        unindexedNonTextList.push(fid);
        buildDirtyFids.push(fid);
      } else {
        const len = res.len;
        pass1Size[fid] = res.size;
        pass1Mtime[fid] = res.mtimeMs;
        if (len === 0) {
          fileFlags[fid] = F_INDEXED;
          indexedCount += 1;
        } else if (hasUtf16Bom(readBuf, len)) {
          fileFlags[fid] = F_UTF16;
          utf16List.push(fid);
        } else {
          const slice = readBuf.subarray(0, len);
          const firstNul = slice.indexOf(0);
          let indexLen = len;
          let flags = 0;
          if (firstNul !== -1) {
            flags |= firstNul < 8192 ? F_OPAQUE_EARLY : F_OPAQUE_LATE;
            if (firstNul > bounds.maxBinaryPrefixIndexBytes) {
              flags |= F_UNINDEXED_NONTEXT;
              unindexedNonTextList.push(fid);
              indexLen = -1;
            } else {
              indexLen = firstNul;
              flags |= F_INDEXED;
              indexedCount += 1;
              if (indexLen > 0 && !isAscii(slice.subarray(0, indexLen))) nonAsciiList.push(fid);
            }
          } else {
            flags |= F_INDEXED;
            indexedCount += 1;
            if (!isAscii(slice)) {
              nonAsciiList.push(fid);
              if (!isUtf8(slice)) {
                flags |= F_LOSSY;
              } else if (slice.includes(KELVIN_BYTES) || slice.includes(LONG_S_BYTES)) {
                flags |= F_FOLD_HAZARD;
                foldHazardCount += 1;
              }
            }
          }
          fileFlags[fid] = flags;
          if (indexLen >= 3) {
            for (let i = 0, limit = indexLen - 2; i < limit; i++) {
              const tri = (FOLD[readBuf[i]] << 16) | (FOLD[readBuf[i + 1]] << 8) | FOLD[readBuf[i + 2]];
              let s = (Math.imul(tri, HASH_MULT) >>> 0) & mask;
              while (true) {
                const k = htKeys[s];
                if (k === tri) {
                  const prev = htLastFid[s];
                  if (prev !== fid) {
                    const delta = prev === -1 ? fid + 1 : fid - prev;
                    const vl = varintLen(delta);
                    htBytes[s] += vl;
                    estPostingsBytes += vl;
                    htLastFid[s] = fid;
                  }
                  break;
                }
                if (k === EMPTY_KEY) {
                  const vl = varintLen(fid + 1);
                  htKeys[s] = tri;
                  htLastFid[s] = fid;
                  htBytes[s] = vl;
                  estPostingsBytes += vl;
                  used += 1;
                  if (used * 4 >= cap * 3) grow();
                  break;
                }
                s = (s + 1) & mask;
              }
            }
            if (estPostingsBytes + used * 8 + totalPathUtf8 > bounds.maxIndexBytes) {
              return { status: "dead", reason: "trigram index exceeds budget" };
            }
          }
        }
      }
      if (((fid & 15) === 15 || res.len >= 65536) && performance.now() - sliceStart >= bounds.sliceMs) {
        await pause();
        sliceStart = performance.now();
        if (isCancelled()) return { status: "cancelled" };
      }
    }

    if (isCancelled()) return { status: "cancelled" };

    // Sort unique trigrams ascending via one flat Float64Array.
    packed = new Float64Array(used);
    let pi = 0;
    for (let i = 0; i < cap; i++) {
      const k = htKeys[i];
      if (k !== EMPTY_KEY) {
        packed[pi++] = k * PACK_SHIFT + htBytes[i];
      }
    }
    packed.sort();

    const dictTris = new Uint32Array(used);
    const dictOffs = new Uint32Array(used + 1);
    let totalBytes = 0;
    for (let i = 0; i < used; i++) {
      const v = packed[i];
      const tri = Math.floor(v / PACK_SHIFT);
      const bLen = v - tri * PACK_SHIFT;
      dictTris[i] = tri;
      dictOffs[i] = totalBytes;
      totalBytes += bLen;
    }
    dictOffs[used] = totalBytes;
    detachBuffer(packed);
    packed = null;

    if (totalBytes + dictTris.byteLength + dictOffs.byteLength + pathBytes.byteLength + pathOffs.byteLength > bounds.maxIndexBytes) {
      return { status: "dead", reason: "trigram index exceeds budget" };
    }

    await pause();
    if (isCancelled()) return { status: "cancelled" };

    const postings = new Uint8Array(totalBytes);

    // Pass 2: reuse hash table (htBytes = writeCursor, htEnd = slice end bound) and write postings.
    htLastFid.fill(-1);
    htEnd = new Uint32Array(cap);
    for (let i = 0; i < used; i++) {
      const tri = dictTris[i];
      let s = (Math.imul(tri, HASH_MULT) >>> 0) & mask;
      while (htKeys[s] !== tri) s = (s + 1) & mask;
      htBytes[s] = dictOffs[i];
      htEnd[s] = dictOffs[i + 1];
    }

    sliceStart = performance.now();
    for (let fid = 0; fid < fileCount; fid++) {
      if (isCancelled()) return { status: "cancelled" };
      const fl = fileFlags[fid];
      if ((fl & F_INDEXED) === 0) continue;
      if (pass1Size[fid] < 3) continue;
      const rel = pathBytes.toString("utf8", pathOffs[fid], pathOffs[fid + 1]);
      const absPath = rootPrefix + (path.sep === "/" ? rel : rel.replace(/\//g, path.sep));
      const res = readIntoBuildBuffer(absPath, readBuf, bounds.maxFileBytes, {
        size: pass1Size[fid],
        mtimeMs: pass1Mtime[fid]
      });
      if (res.status !== "ok") {
        buildDirtyFids.push(fid);
      } else {
        let indexLen = res.len;
        if ((fl & (F_OPAQUE_EARLY | F_OPAQUE_LATE)) !== 0) {
          const nul = readBuf.subarray(0, res.len).indexOf(0);
          indexLen = nul === -1 ? res.len : Math.min(nul, bounds.maxBinaryPrefixIndexBytes);
        }
        let mutated = false;
        for (let i = 0, limit = indexLen - 2; i < limit; i++) {
          const tri = (FOLD[readBuf[i]] << 16) | (FOLD[readBuf[i + 1]] << 8) | FOLD[readBuf[i + 2]];
          let s = (Math.imul(tri, HASH_MULT) >>> 0) & mask;
          while (htKeys[s] !== tri && htKeys[s] !== EMPTY_KEY) s = (s + 1) & mask;
          if (htKeys[s] !== tri) {
            mutated = true;
            break;
          }
          const prev = htLastFid[s];
          if (prev === fid) continue;
          const delta = prev === -1 ? fid + 1 : fid - prev;
          const vl = varintLen(delta);
          if (htBytes[s] + vl > htEnd[s]) {
            mutated = true;
            break;
          }
          htLastFid[s] = fid;
          htBytes[s] = writeVarint(postings, htBytes[s], delta);
        }
        if (mutated) buildDirtyFids.push(fid);
      }
      if (((fid & 15) === 15 || res.len >= 65536) && performance.now() - sliceStart >= bounds.sliceMs) {
        await pause();
        sliceStart = performance.now();
        if (isCancelled()) return { status: "cancelled" };
      }
    }

    const index = new VarintTrigramIndex({
      rootDir,
      pathBytes,
      pathOffs,
      fileFlags,
      fileDepth,
      fileBlockDepth,
      fileCount,
      indexedCount,
      dictTris,
      dictOffs,
      postings,
      nonAsciiFids: Uint32Array.from(nonAsciiList),
      utf16Fids: Uint32Array.from(utf16List),
      unindexedNonTextFids: Uint32Array.from(unindexedNonTextList),
      foldHazardCount,
      totalPathBytes,
      buildMs: performance.now() - t0
    });
    for (let i = 0; i < buildDirtyFids.length; i++) index.markDirty(buildDirtyFids[i]);
    return { status: "ok", index, dirs, gitPointerDirs };
  } finally {
    detachBuffer(htKeys);
    detachBuffer(htLastFid);
    detachBuffer(htBytes);
    detachBuffer(htEnd);
    detachBuffer(readBuf);
    detachBuffer(packed);
    detachBuffer(pass1Size);
    detachBuffer(pass1Mtime);
    htKeys = null;
    htLastFid = null;
    htBytes = null;
    htEnd = null;
    readBuf = null;
    packed = null;
    pass1Size = null;
    pass1Mtime = null;
  }
}
