import fs from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import {
  BOUNDS,
  FLAG_ASCII,
  KLASS_OVERSIZE,
  KLASS_TEXT,
  KLASS_UNREAD,
  LINE_SLOT_FACTOR,
  PRUNED_DIR_SET,
  TRI_EMPTY_KEY,
  TRI_HASH_MULT,
  TWO_CHAR_TABLE_SIZE,
  WORD,
  classifyBuffer,
  isHiddenSkippedEntry,
  triKeyOf
} from "./codec.mjs";

function runStage2(N, contentSab, textFiles) {
  const CACHE_SIZE = 8192;
  const CACHE_MASK = CACHE_SIZE - 1;
  const slabBytes = new Uint8Array(contentSab);
  const slabBuf = Buffer.from(contentSab);
  const cacheHash = new Uint32Array(CACHE_SIZE);
  const cacheId = new Int32Array(CACHE_SIZE).fill(-1);
  const cacheOff = new Uint32Array(CACHE_SIZE);
  const cacheLen = new Uint16Array(CACHE_SIZE);
  const tokenId = new Map();
  const tokens = [];
  const tokensLower = [];
  const posts = [];
  const tri = new Map();
  const postCounts = new Uint32Array(N);
  const scanOnlyMask = new Uint8Array(N);
  const slotFileIndices = new Uint32Array(textFiles.length);
  let totalTokenBytes = 0;

  function addToken(token) {
    const id = tokens.length;
    const lower = token.toLowerCase();
    tokenId.set(token, id);
    tokens.push(token);
    tokensLower.push(lower);
    totalTokenBytes += token.length;
    posts.push([]);
    for (let j = 0; j + 3 <= lower.length; j++) {
      const key = triKeyOf(lower, j);
      const list = tri.get(key);
      if (list === undefined) tri.set(key, [id]);
      else if (list[list.length - 1] !== id) list.push(id);
    }
    return id;
  }

  for (let slot = 0; slot < textFiles.length; slot++) {
    const { fi, off, len: n } = textFiles[slot];
    slotFileIndices[slot] = fi;
    const base = slot * LINE_SLOT_FACTOR;
    const end = off + n;
    let line = 1;
    let added = 0;
    let scanOnly = false;
    let i = off;
    while (i < end) {
      const c = slabBytes[i];
      if (WORD[c] === 0) {
        if (c === 10) line += 1;
        i += 1;
        continue;
      }
      const start = i;
      let h = Math.imul(2166136261 ^ c, 16777619) >>> 0;
      i += 1;
      while (i < end) {
        const b = slabBytes[i];
        if (WORD[b] === 0) break;
        h = Math.imul(h ^ b, 16777619) >>> 0;
        i += 1;
      }
      const tokLen = i - start;
      if (tokLen < 2) continue;
      if (tokLen > BOUNDS.maxTokenBytes) {
        scanOnly = true;
        continue;
      }
      const slotIdx = h & CACHE_MASK;
      let id = -1;
      if (cacheId[slotIdx] !== -1 && cacheHash[slotIdx] === h && cacheLen[slotIdx] === tokLen) {
        const cOff = cacheOff[slotIdx];
        let match = true;
        for (let k = 0; k < tokLen; k++) {
          if (slabBytes[start + k] !== slabBytes[cOff + k]) {
            match = false;
            break;
          }
        }
        if (match) id = cacheId[slotIdx];
      }
      if (id === -1) {
        const token = slabBuf.latin1Slice(start, i);
        id = tokenId.get(token);
        if (id === undefined) id = addToken(token);
        cacheHash[slotIdx] = h;
        cacheId[slotIdx] = id;
        cacheOff[slotIdx] = start;
        cacheLen[slotIdx] = tokLen;
      }
      const list = posts[id];
      const packed = base + line;
      if (list[list.length - 1] !== packed) {
        list.push(packed);
        added += 1;
      }
    }
    if (scanOnly) scanOnlyMask[fi] = 1;
    postCounts[fi] = added;
  }

  const T = tokens.length;
  const tokenOffsets = new Uint32Array(T + 1);
  const tokenBytes = new Uint8Array(totalTokenBytes);
  const tokenLowerBytes = new Uint8Array(totalTokenBytes);
  const twoCharIds = new Int32Array(TWO_CHAR_TABLE_SIZE);
  twoCharIds.fill(-1);
  let tokOff = 0;
  for (let id = 0; id < T; id++) {
    const tok = tokens[id];
    const low = tokensLower[id];
    const len = tok.length;
    tokenOffsets[id] = tokOff;
    for (let k = 0; k < len; k++) {
      tokenBytes[tokOff + k] = tok.charCodeAt(k);
      tokenLowerBytes[tokOff + k] = low.charCodeAt(k);
    }
    if (len === 2) {
      twoCharIds[(tok.charCodeAt(0) << 7) | tok.charCodeAt(1)] = id;
    }
    tokOff += len;
  }
  tokenOffsets[T] = tokOff;

  const postOffsets = new Uint32Array(T + 1);
  let totalPosts = 0;
  for (let id = 0; id < T; id++) {
    postOffsets[id] = totalPosts;
    totalPosts += posts[id].length;
  }
  postOffsets[T] = totalPosts;
  const postData = new Float64Array(totalPosts);
  for (let id = 0; id < T; id++) {
    const list = posts[id];
    const off = postOffsets[id];
    for (let k = 0; k < list.length; k++) postData[off + k] = list[k];
    posts[id] = null;
  }

  let cap = 16;
  const minCap = Math.max(16, tri.size * 2);
  while (cap < minCap) cap *= 2;
  const triMask = cap - 1;
  const triHashKeys = new Uint32Array(cap);
  triHashKeys.fill(TRI_EMPTY_KEY);
  const triHashOff = new Uint32Array(cap);
  const triHashLen = new Uint32Array(cap);

  let totalTriIds = 0;
  for (const list of tri.values()) totalTriIds += list.length;
  const triData = new Int32Array(totalTriIds);
  let triCursor = 0;
  for (const [key, list] of tri) {
    let slot = (Math.imul(key, TRI_HASH_MULT) >>> 0) & triMask;
    while (triHashKeys[slot] !== TRI_EMPTY_KEY) {
      slot = (slot + 1) & triMask;
    }
    triHashKeys[slot] = key;
    triHashOff[slot] = triCursor;
    triHashLen[slot] = list.length;
    for (let m = 0; m < list.length; m++) triData[triCursor + m] = list[m];
    triCursor += list.length;
  }
  tri.clear();

  const transferList = [
    tokenBytes.buffer,
    tokenLowerBytes.buffer,
    tokenOffsets.buffer,
    postData.buffer,
    postOffsets.buffer,
    triHashKeys.buffer,
    triHashOff.buffer,
    triHashLen.buffer,
    triData.buffer,
    twoCharIds.buffer,
    slotFileIndices.buffer,
    postCounts.buffer,
    scanOnlyMask.buffer
  ];

  parentPort.postMessage(
    {
      type: "stage2",
      tokenCount: T,
      livePosts: totalPosts,
      tokenBytes,
      tokenLowerBytes,
      tokenOffsets,
      postData,
      postOffsets,
      triHashKeys,
      triHashOff,
      triHashLen,
      triData,
      twoCharIds,
      slotFileIndices,
      postCounts,
      scanOnlyMask
    },
    transferList
  );
}

function finishBuild(liveFiles, dirsList, gitPointerDirs) {
  const N = liveFiles.length;
  const rels = new Array(N);
  const dirIndices = new Uint32Array(N);
  const mtimeNs = new BigInt64Array(N);
  const inos = new BigInt64Array(N);
  const sizes = new Uint32Array(N);
  const klasses = new Uint8Array(N);
  const flags = new Uint8Array(N);
  const bufOffsets = new Uint32Array(N);
  const bufLens = new Uint32Array(N);
  const tableOffsets = new Uint32Array(N);
  const tableLens = new Uint32Array(N);
  const bloomOffsets = new Uint32Array(N);
  const bloomLens = new Uint32Array(N);
  const racyMask = new Uint8Array(N);

  const bufs = new Array(N);
  const tables = new Array(N);
  const blooms = new Array(N);

  let totalContentBytes = 0;
  let totalTableInts = 0;
  let totalBloomU32s = 0;
  let indexedBytes = 0;

  for (let fi = 0; fi < N; fi++) {
    const file = liveFiles[fi];
    const st = file.st;
    rels[fi] = file.rel;
    dirIndices[fi] = file.dirIdx;
    const stSize = Number(st.size);
    sizes[fi] = stSize;
    mtimeNs[fi] = st.mtimeNs;
    inos[fi] = BigInt.asIntN(64, st.ino);

    if (stSize > BOUNDS.maxFileBytes) {
      klasses[fi] = KLASS_OVERSIZE;
      flags[fi] = FLAG_ASCII;
      continue;
    }
    let buf;
    try {
      buf = fs.readFileSync(file.abs);
    } catch {
      buf = null;
    }
    if (!buf) {
      klasses[fi] = KLASS_UNREAD;
      flags[fi] = FLAG_ASCII;
      racyMask[fi] = 1;
      continue;
    }
    if (buf.length > BOUNDS.maxFileBytes) {
      klasses[fi] = KLASS_OVERSIZE;
      sizes[fi] = buf.length;
      flags[fi] = FLAG_ASCII;
      continue;
    }
    if (buf.length !== stSize) {
      racyMask[fi] = 1;
    }
    indexedBytes += buf.length;
    if (indexedBytes > BOUNDS.maxIndexedBytes) {
      parentPort.postMessage({ type: "dead", reason: "workspace content exceeds the index budget" });
      parentPort.close();
      return;
    }
    bufs[fi] = buf;
    bufLens[fi] = buf.length;
    totalContentBytes += buf.length;

    const info = classifyBuffer(buf);
    klasses[fi] = info.klassCode;
    flags[fi] = info.flags;
    if (info.bloom) {
      blooms[fi] = info.bloom;
      bloomLens[fi] = info.bloom.length;
      totalBloomU32s += info.bloom.length;
    }
    if (info.table) {
      tables[fi] = info.table.starts;
      tableLens[fi] = info.table.starts.length;
      totalTableInts += info.table.starts.length;
    }
  }

  const contentSab = new SharedArrayBuffer(totalContentBytes);
  const contentSlab = new Uint8Array(contentSab);
  const textFiles = [];
  let cOff = 0;
  for (let fi = 0; fi < N; fi++) {
    const b = bufs[fi];
    if (b) {
      bufOffsets[fi] = cOff;
      contentSlab.set(b, cOff);
      cOff += b.length;
      bufs[fi] = null;
    }
    if (klasses[fi] === KLASS_TEXT) {
      textFiles.push({ fi, off: bufOffsets[fi], len: bufLens[fi] });
    }
  }
  const tableSlab = new Int32Array(totalTableInts);
  let tOff = 0;
  for (let fi = 0; fi < N; fi++) {
    const ts = tables[fi];
    if (ts) {
      tableOffsets[fi] = tOff;
      tableSlab.set(ts, tOff);
      tOff += ts.length;
      tables[fi] = null;
    }
  }
  const bloomSlab = new Uint32Array(totalBloomU32s);
  let bOff = 0;
  for (let fi = 0; fi < N; fi++) {
    const bl = blooms[fi];
    if (bl) {
      bloomOffsets[fi] = bOff;
      bloomSlab.set(bl, bOff);
      bOff += bl.length;
      blooms[fi] = null;
    }
  }

  const dirs = dirsList.map(({ rel, key, depth, blockDepth, name, parentIdx }) => ({
    rel,
    key,
    depth,
    blockDepth,
    name,
    parentIdx
  }));

  const transferList = [
    tableSlab.buffer,
    bloomSlab.buffer,
    mtimeNs.buffer,
    inos.buffer,
    sizes.buffer,
    klasses.buffer,
    flags.buffer,
    bufOffsets.buffer,
    bufLens.buffer,
    tableOffsets.buffer,
    tableLens.buffer,
    bloomOffsets.buffer,
    bloomLens.buffer,
    racyMask.buffer,
    dirIndices.buffer
  ];

  parentPort.postMessage(
    {
      type: "stage1",
      dirs,
      rels,
      gitPointerDirs: [...gitPointerDirs],
      contentSab,
      tableSlab,
      bloomSlab,
      mtimeNs,
      inos,
      sizes,
      klasses,
      flags,
      bufOffsets,
      bufLens,
      tableOffsets,
      tableLens,
      bloomOffsets,
      bloomLens,
      racyMask,
      dirIndices
    },
    transferList
  );

  runStage2(N, contentSab, textFiles);
  parentPort.close();
}

function run() {
  const { root, walkIgnoreDirs: rawWalkIgnore } = workerData;
  const walkIgnoreDirs = new Set(rawWalkIgnore || []);
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;

  const dirsList = [{ rel: "", key: "", depth: 0, blockDepth: 0, name: "", parentIdx: -1, idx: 0 }];
  const dirsMap = new Map([["", dirsList[0]]]);
  const filesMap = new Map();
  const gitPointerDirs = new Set();
  const stack = [dirsList[0]];
  const toLoad = [];
  let budgetBytes = 0;

  while (stack.length > 0) {
    const dir = stack.pop();
    const absDir = dir.rel ? rootPrefix + dir.rel.split("/").join(path.sep) : root;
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
      const key = rel.toLowerCase();
      if (isDir) {
        if (PRUNED_DIR_SET.has(name)) continue;
        let child = dirsMap.get(key);
        if (child && child.rel !== rel) {
          parentPort.postMessage({ type: "dead", reason: "paths differ only by case" });
          return;
        }
        if (!child) {
          if (dirsMap.size >= BOUNDS.maxDirs) {
            parentPort.postMessage({ type: "dead", reason: "too many directories" });
            return;
          }
          child = {
            rel,
            key,
            depth: dir.depth + 1,
            blockDepth: walkIgnoreDirs.has(name) ? dir.depth + 1 : dir.blockDepth,
            name,
            parentIdx: dir.idx,
            idx: dirsList.length
          };
          dirsMap.set(key, child);
          dirsList.push(child);
        }
        const existingFile = filesMap.get(key);
        if (existingFile) {
          existingFile.alive = false;
          filesMap.delete(key);
        }
        stack.push(child);
      } else if (entry.isFile()) {
        const existingFile = filesMap.get(key);
        if (existingFile && existingFile.rel !== rel) {
          parentPort.postMessage({ type: "dead", reason: "paths differ only by case" });
          return;
        }
        const abs = absDir + path.sep + name;
        const st = fs.lstatSync(abs, { bigint: true, throwIfNoEntry: false });
        if (!st || !st.isFile()) {
          if (existingFile) {
            existingFile.alive = false;
            filesMap.delete(key);
          }
          continue;
        }
        const fileSize = Number(st.size);
        if (fileSize <= BOUNDS.maxFileBytes) {
          budgetBytes += fileSize;
          if (budgetBytes > BOUNDS.maxIndexedBytes) {
            parentPort.postMessage({ type: "dead", reason: "workspace content exceeds the index budget" });
            return;
          }
        }
        if (!existingFile) {
          if (filesMap.size >= BOUNDS.maxFiles) {
            parentPort.postMessage({ type: "dead", reason: "too many files" });
            return;
          }
          const rec = {
            rel,
            dirIdx: dir.idx,
            abs,
            st,
            alive: true
          };
          filesMap.set(key, rec);
          toLoad.push(rec);
        }
      }
    }
  }

  const liveFiles = [];
  for (let i = 0; i < toLoad.length; i++) {
    if (toLoad[i].alive) liveFiles.push(toLoad[i]);
  }
  parentPort.postMessage({ type: "pass1-ok" });
  finishBuild(liveFiles, dirsList, gitPointerDirs);
}

if (parentPort) {
  try {
    run();
  } catch (err) {
    parentPort.postMessage({ type: "error", message: err?.message ?? String(err) });
  }
}
