import {
  BOUNDS,
  LINE_SLOT_FACTOR,
  TRI_EMPTY_KEY,
  TRI_HASH_MULT,
  WORD,
  matchBytesSpan,
  triKeyOf
} from "./codec.mjs";

export class TokenIndex {
  constructor() {
    this.reset();
  }

  reset() {
    this.flat = null;
    this.tokenId = new Map();
    this.tokens = [];
    this.tokensLower = [];
    this.posts = [];
    this.tri = new Map();
    this.slots = [];
    this.livePosts = 0;
    this.deadPosts = 0;
  }

  get tokenCount() {
    return this.flat ? this.flat.tokenCount : this.tokens.length;
  }

  needsCompaction() {
    return this.deadPosts > BOUNDS.compactDeadPosts && this.deadPosts > this.livePosts;
  }

  recordAtSlot(slot) {
    return this.slots[slot];
  }

  dropFile(rec) {
    if (rec.slot === -1) return;
    this.slots[rec.slot] = null;
    this.deadPosts += rec.postCount;
    this.livePosts -= rec.postCount;
    rec.slot = -1;
    rec.postCount = 0;
  }

  mountFlat(msg, stage1Recs, onScanOnly) {
    this.tokenId = new Map();
    this.tokens = [];
    this.tokensLower = [];
    this.posts = [];
    this.tri = new Map();

    const { tokenBytes, tokenLowerBytes } = msg;
    this.flat = {
      tokenBuf: Buffer.from(tokenBytes.buffer, tokenBytes.byteOffset, tokenBytes.byteLength),
      tokenLowerBuf: Buffer.from(tokenLowerBytes.buffer, tokenLowerBytes.byteOffset, tokenLowerBytes.byteLength),
      tokenOffsets: msg.tokenOffsets,
      postOffsets: msg.postOffsets,
      postData: msg.postData,
      triHashKeys: msg.triHashKeys,
      triHashOff: msg.triHashOff,
      triHashLen: msg.triHashLen,
      triData: msg.triData,
      triMask: msg.triHashKeys.length - 1,
      twoCharIds: msg.twoCharIds,
      tokenCount: msg.tokenCount
    };

    const S = msg.slotFileIndices.length;
    this.slots = new Array(S);
    this.livePosts = 0;
    this.deadPosts = 0;
    for (let s = 0; s < S; s++) {
      const fi = msg.slotFileIndices[s];
      const rec = stage1Recs[fi];
      const postCount = msg.postCounts[fi];
      if (!rec.alive || rec.contentGen !== 1 || rec.klass !== "text") {
        this.slots[s] = null;
        this.deadPosts += postCount;
        rec.slot = -1;
        rec.postCount = 0;
      } else {
        this.slots[s] = rec;
        rec.slot = s;
        rec.postCount = postCount;
        this.livePosts += postCount;
        if (msg.scanOnlyMask[fi] === 1) {
          rec.scanOnly = true;
          onScanOnly(rec);
        }
      }
    }
  }

  ensureMutable() {
    const flat = this.flat;
    if (!flat) return;
    this.flat = null;
    const {
      tokenBuf,
      tokenLowerBuf,
      tokenOffsets,
      postOffsets,
      postData,
      triHashKeys,
      triHashOff,
      triHashLen,
      triData,
      tokenCount: T
    } = flat;

    const tokenId = new Map();
    const tokens = new Array(T);
    const tokensLower = new Array(T);
    const posts = new Array(T);
    for (let id = 0; id < T; id++) {
      const tStart = tokenOffsets[id];
      const tEnd = tokenOffsets[id + 1];
      const tok = tokenBuf.latin1Slice(tStart, tEnd);
      const low = tokenLowerBuf.latin1Slice(tStart, tEnd);
      tokenId.set(tok, id);
      tokens[id] = tok;
      tokensLower[id] = low;
      posts[id] = postData.subarray(postOffsets[id], postOffsets[id + 1]);
    }

    const tri = new Map();
    for (let slot = 0; slot < triHashKeys.length; slot++) {
      const key = triHashKeys[slot];
      if (key === TRI_EMPTY_KEY) continue;
      const off = triHashOff[slot];
      tri.set(key, triData.subarray(off, off + triHashLen[slot]));
    }

    this.tokenId = tokenId;
    this.tokens = tokens;
    this.tokensLower = tokensLower;
    this.posts = posts;
    this.tri = tri;
  }

  triIds(key) {
    const flat = this.flat;
    if (!flat) return this.tri.get(key);
    if (key < 0 || key > 0x00ffffff) return undefined;
    const { triHashKeys, triHashOff, triHashLen, triData, triMask } = flat;
    let slot = (Math.imul(key, TRI_HASH_MULT) >>> 0) & triMask;
    for (;;) {
      const k = triHashKeys[slot];
      if (k === key) {
        const off = triHashOff[slot];
        return triData.subarray(off, off + triHashLen[slot]);
      }
      if (k === TRI_EMPTY_KEY) return undefined;
      slot = (slot + 1) & triMask;
    }
  }

  tokenIdOf(token) {
    const flat = this.flat;
    if (!flat) return this.tokenId.get(token);
    const len = token.length;
    if (len < 2) return undefined;
    if (len === 2) {
      const c0 = token.charCodeAt(0);
      const c1 = token.charCodeAt(1);
      if (c0 >= 128 || c1 >= 128) return undefined;
      const id = flat.twoCharIds[(c0 << 7) | c1];
      return id === -1 ? undefined : id;
    }
    for (let i = 0; i < len; i++) {
      if (token.charCodeAt(i) >= 128) return undefined;
    }
    const lower = token.toLowerCase();
    let best = null;
    for (let j = 0; j + 3 <= len; j++) {
      const list = this.triIds(triKeyOf(lower, j));
      if (!list) return undefined;
      if (!best || list.length < best.length) best = list;
    }
    const { tokenBuf, tokenOffsets } = flat;
    for (let i = 0; i < best.length; i++) {
      const id = best[i];
      const off = tokenOffsets[id];
      if (tokenOffsets[id + 1] - off !== len) continue;
      let match = true;
      for (let k = 0; k < len; k++) {
        if (tokenBuf[off + k] !== token.charCodeAt(k)) {
          match = false;
          break;
        }
      }
      if (match) return id;
    }
    return undefined;
  }

  postsOf(id) {
    const flat = this.flat;
    if (!flat) return this.posts[id];
    return flat.postData.subarray(flat.postOffsets[id], flat.postOffsets[id + 1]);
  }

  planRun(run, ignoreCase, maxTrigramTokens) {
    const text = run.text;
    const exact = run.closedLeft && run.closedRight;
    if (text.length > BOUNDS.maxTokenBytes) return { cost: 0, ids: [] };
    if (exact && !ignoreCase) {
      if (text.length < 2) return null;
      const id = this.tokenIdOf(text);
      return id === undefined ? { cost: 0, ids: [] } : { cost: this.postsOf(id).length, ids: [id] };
    }
    if (text.length < 3) return null;
    const lower = text.toLowerCase();
    let best = null;
    for (let j = 0; j + 3 <= lower.length; j++) {
      const list = this.triIds(triKeyOf(lower, j));
      if (!list) return { cost: 0, ids: [] };
      if (!best || list.length < best.length) best = list;
    }
    if (best.length > maxTrigramTokens) return null;
    const needle = ignoreCase ? lower : text;
    const ids = [];
    let cost = 0;
    const flat = this.flat;
    if (flat) {
      const needleBytes = Buffer.from(needle, "latin1");
      const nLen = needleBytes.length;
      const mode = exact ? 0 : run.closedLeft ? 1 : run.closedRight ? 2 : 3;
      const bytes = ignoreCase ? flat.tokenLowerBuf : flat.tokenBuf;
      const offsets = flat.tokenOffsets;
      const postOffsets = flat.postOffsets;
      for (let bi = 0; bi < best.length; bi++) {
        const id = best[bi];
        if (matchBytesSpan(bytes, offsets[id], offsets[id + 1], needleBytes, nLen, mode)) {
          ids.push(id);
          cost += postOffsets[id + 1] - postOffsets[id];
        }
      }
      return { cost, ids };
    }
    const source = ignoreCase ? this.tokensLower : this.tokens;
    for (let bi = 0; bi < best.length; bi++) {
      const id = best[bi];
      const token = source[id];
      const ok = exact
        ? token === needle
        : run.closedLeft
          ? token.startsWith(needle)
          : run.closedRight
            ? token.endsWith(needle)
            : token.includes(needle);
      if (ok) {
        ids.push(id);
        cost += this.posts[id].length;
      }
    }
    return { cost, ids };
  }

  indexFile(rec, onScanOnly) {
    if (this.flat) this.ensureMutable();
    const buf = rec.buf;
    const n = buf.length;
    const slot = this.slots.length;
    this.slots.push(rec);
    rec.slot = slot;
    const base = slot * LINE_SLOT_FACTOR;
    const { tokenId, posts } = this;
    let line = 1;
    let added = 0;
    let i = 0;
    while (i < n) {
      const c = buf[i];
      if (WORD[c] === 0) {
        if (c === 10) line += 1;
        i += 1;
        continue;
      }
      const start = i;
      i += 1;
      while (i < n && WORD[buf[i]] === 1) i += 1;
      const len = i - start;
      if (len < 2) continue;
      if (len > BOUNDS.maxTokenBytes) {
        rec.scanOnly = true;
        onScanOnly(rec);
        continue;
      }
      const token = buf.latin1Slice(start, i);
      let id = tokenId.get(token);
      if (id === undefined) id = this._addToken(token);
      let list = posts[id];
      if (!Array.isArray(list)) {
        list = Array.from(list);
        posts[id] = list;
      }
      const packed = base + line;
      if (list[list.length - 1] !== packed) {
        list.push(packed);
        added += 1;
      }
    }
    rec.postCount = added;
    this.livePosts += added;
  }

  _addToken(token) {
    const id = this.tokens.length;
    const lower = token.toLowerCase();
    this.tokenId.set(token, id);
    this.tokens.push(token);
    this.tokensLower.push(lower);
    this.posts.push([]);
    const tri = this.tri;
    for (let j = 0; j + 3 <= lower.length; j++) {
      const key = triKeyOf(lower, j);
      let list = tri.get(key);
      if (list === undefined) tri.set(key, [id]);
      else {
        if (!Array.isArray(list)) {
          list = Array.from(list);
          tri.set(key, list);
        }
        if (list[list.length - 1] !== id) list.push(id);
      }
    }
    return id;
  }
}
