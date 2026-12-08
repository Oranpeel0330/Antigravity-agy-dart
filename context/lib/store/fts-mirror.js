import { RRF_K, SNIPPET_MAX_BYTES, extractShortCjkQueryTerms } from "./schema.js";
import {
  ASCII_ALNUM_LOWER,
  CTRL_CHAR_RE,
  PORTER_QUERY_TOK_RE,
  SHORT_CJK_EXACT_RE,
  SQLITE_FOLD_DIFF_RE,
  TRICKY_FOLD_RE,
  TRI_QUERY_TOK_RE,
  asciiLower,
  binarySearchInt32,
  blobsEqual,
  countNonOverlappingSubstring,
  countOverlappingSubstring,
  decodeDocsizeVarints,
  intersectTwoSortedInt32,
  isLowerAsciiAlnum,
  isPureAscii,
  normalizeWorktreePathForMatch,
  porterStem,
  sqliteFoldText,
  tokenizePorter
} from "./fts-text.js";

export { porterStem };
export const MAX_MIRROR_BYTES = 32 * 1024 * 1024;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const BM25_IDF_FLOOR = 1e-6;

const STMT_DATA_VERSION = "PRAGMA data_version";
const STMT_TOTAL_CHANGES = "SELECT total_changes() AS tc";
const STMT_LEVEL1_STAMP = `
  SELECT
    (SELECT block FROM chunks_data WHERE id = 10) AS p10,
    (SELECT block FROM chunks_tri_data WHERE id = 10) AS t10,
    (SELECT block FROM chunks_data WHERE id = 1) AS p1,
    (SELECT block FROM chunks_tri_data WHERE id = 1) AS t1,
    (SELECT id || ':' || coalesce(c0,'') || ':' || coalesce(c1,'') FROM chunks_content ORDER BY id DESC LIMIT 1) AS pTail,
    (SELECT id || ':' || coalesce(c0,'') || ':' || coalesce(c1,'') FROM chunks_tri_content ORDER BY id DESC LIMIT 1) AS tTail,
    (SELECT count(*) || ':' || coalesce(max(created_ts), 0) || ':' || coalesce(sum(created_ts), 0) FROM sources) AS srcSig
`;
const STMT_COUNT_AND_BYTES = `
  SELECT
    (SELECT count(*) FROM chunks) AS pCnt,
    (SELECT count(*) FROM chunks_tri) AS tCnt,
    (SELECT coalesce(sum(length(body) + length(title)), 0) FROM chunks) AS approxChars
`;
const STMT_ALL_SOURCES = "SELECT id, worktree, created_ts, origin_session_id, content_hash FROM sources";
const STMT_SOURCE_SUMMARY = `
  SELECT source_id, count(*) AS cnt, min(rowid) AS minId, max(rowid) AS maxId
  FROM chunks
  GROUP BY source_id
`;
const STMT_ALL_CHUNKS = `
  SELECT c.rowid AS rowid, c.source_id, c.session_id, c.worktree, c.ord, c.body, c.title, d.sz AS p_sz
  FROM chunks c
  LEFT JOIN chunks_docsize d ON d.id = c.rowid
  ORDER BY c.rowid ASC
`;
const STMT_CHUNKS_BY_SOURCE = `
  SELECT c.rowid AS rowid, c.source_id, c.session_id, c.worktree, c.ord, c.body, c.title, d.sz AS p_sz
  FROM chunks c
  LEFT JOIN chunks_docsize d ON d.id = c.rowid
  WHERE c.source_id = ?
  ORDER BY c.rowid ASC
`;
const STMT_ALL_TRI_CHECK = `
  SELECT t.rowid AS rowid, t.source_id, t.session_id, t.ord, d.sz AS t_sz
  FROM chunks_tri t
  LEFT JOIN chunks_tri_docsize d ON d.id = t.rowid
  ORDER BY t.rowid ASC
`;

function sourceSignature(count, minId, maxId, sm, sessionId) {
  return `${count}:${minId}:${maxId}:${sm ? sm.contentHash : ""}:${sessionId ?? ""}:${sm ? sm.createdTs : ""}:${sm ? sm.originSessionId : ""}:${sm ? sm.worktreeNorm : ""}`;
}

function addUniqueAsciiTrigrams(str, map, val) {
  const len = str.length;
  if (len < 3) return;
  const seen = new Set();
  let c0 = str.charCodeAt(0);
  let c1 = str.charCodeAt(1);
  for (let p = 2; p < len; p++) {
    const c2 = str.charCodeAt(p);
    const key = (c0 << 14) | (c1 << 7) | c2;
    if (!seen.has(key)) {
      seen.add(key);
      let list = map.get(key);
      if (!list) map.set(key, [val]);
      else list.push(val);
    }
    c0 = c1;
    c1 = c2;
  }
}

export class FtsMirror {
  constructor(store) {
    this.store = store;
    this._maxMirrorBytes = MAX_MIRROR_BYTES;
    this._ready = false;
    this._overflow = false;
    this._dataVersion = -1;
    this._totalChanges = -1;
    this._localWriteGen = -1;
    this._stamp = null;
    this._stmtDv = null;
    this._stmtTc = null;
    this._stmtDb = null;

    this._sourceRows = new Map();
    this._porterPostings = new Map();
    this._triAsciiPostings = new Map();
    this._triNonAsciiPostings = new Map();
    this._lexTriToWordIds = new Map();
    this._clearIndexData();

    this.stats = {
      level0Hits: 0,
      level1Skips: 0,
      level2Rebuilds: 0,
      delegations: 0,
      overflowCount: 0
    };
  }

  get hasMemoryChunks() {
    return this._hasMemoryChunks;
  }

  noteNonFtsWrite(tcBefore, tcAfter) {
    if (this._ready && tcBefore >= 0 && this._totalChanges === tcBefore) {
      this._totalChanges = tcAfter;
    }
  }

  _clearIndexData() {
    this._sourceRows.clear();
    this._chunkCount = 0;
    this._hasMemoryChunks = false;
    this._hasPorterDocLenMismatch = false;
    this._hasTriDivergence = false;
    this._totalBytes = 0;
    this._sourceIds = [];
    this._sessionIds = [];
    this._worktreeNorms = [];
    this._sourceWorktreeNorms = [];
    this._originSessionIds = [];
    this._createdTs = new Float64Array(0);
    this._isMemory = new Uint8Array(0);
    this._ords = new Int32Array(0);
    this._bodies = [];
    this._titles = [];
    this._bodiesFolded = [];
    this._bodiesAsciiLower = [];
    this._titlesAsciiLower = [];
    this._bodyIsAscii = new Uint8Array(0);
    this._bodyUtf8Bufs = [];
    this._porterDocLen = new Int32Array(0);
    this._triDocLen = new Int32Array(0);
    this._totalPorterTokens = 0;
    this._avgPorterDocLen = 0;
    this._totalTriTokens = 0;
    this._avgTriDocLen = 0;
    this._porterPostings.clear();
    this._triAsciiPostings.clear();
    this._triNonAsciiPostings.clear();
    this._lexWords = [];
    this._lexTriToWordIds.clear();
    this._lexWordDocs = [];
    this._lexWordTfs = [];
    this._scratchTf = new Int32Array(0);
    this._scratchTouched = new Int32Array(0);
    this._rrfScores = new Float64Array(0);
    this._rrfMatches = new Int32Array(0);
    this._rrfTouched = new Int32Array(0);
    this._rankIdx = new Int32Array(0);
    this._rankScore = new Float64Array(0);
  }

  _markOverflow(dv, tc, lwg) {
    this._clearIndexData();
    this._ready = false;
    this._overflow = true;
    this._dataVersion = dv;
    this._totalChanges = tc;
    this._localWriteGen = lwg;
    this._stamp = null;
    this.stats.overflowCount += 1;
    return false;
  }

  sync() {
    const store = this.store;
    const db = store?.db;
    if (!db) return null;

    if (this._stmtDb !== db) {
      this._stmtDb = db;
      this._stmtDv = store._stmt(STMT_DATA_VERSION);
      this._stmtTc = store._stmt(STMT_TOTAL_CHANGES);
    }

    const lwg0 = store._localWriteGen | 0;
    let dv0;
    let tc0;
    try {
      dv0 = this._stmtDv.get().data_version;
      tc0 = this._stmtTc.get().tc;
    } catch {
      return null;
    }

    if (this._ready && !this._overflow && this._localWriteGen === lwg0 && this._dataVersion === dv0 && this._totalChanges === tc0) {
      this.stats.level0Hits += 1;
      return this;
    }
    if (this._overflow && this._dataVersion === dv0 && this._totalChanges === tc0 && this._localWriteGen === lwg0) {
      return null;
    }
    return this._syncSlow(dv0, tc0, lwg0);
  }

  _syncSlow(initialDv, initialTc, initialLwg) {
    const store = this.store;
    let dv = initialDv;
    let tc = initialTc;
    let lwg = initialLwg;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        try {
          dv = this._stmtDv.get().data_version;
          tc = this._stmtTc.get().tc;
        } catch {
          return null;
        }
        lwg = store._localWriteGen | 0;
      }

      let stamp;
      try {
        stamp = store._stmt(STMT_LEVEL1_STAMP).get();
      } catch {
        return null;
      }
      if (!stamp) return null;

      let dvCheck;
      try {
        dvCheck = this._stmtDv.get().data_version;
      } catch {
        return null;
      }
      if (dvCheck !== dv) continue;

      if (
        this._ready &&
        !this._overflow &&
        this._localWriteGen === lwg &&
        this._stamp &&
        blobsEqual(stamp.p10, this._stamp.p10) &&
        blobsEqual(stamp.t10, this._stamp.t10) &&
        blobsEqual(stamp.p1, this._stamp.p1) &&
        blobsEqual(stamp.t1, this._stamp.t1) &&
        stamp.pTail === this._stamp.pTail &&
        stamp.tTail === this._stamp.tTail &&
        stamp.srcSig === this._stamp.srcSig
      ) {
        this._dataVersion = dv;
        this._totalChanges = tc;
        this.stats.level1Skips += 1;
        return this;
      }

      const ok = this._rebuildLevel2(dv, tc, lwg, stamp);
      if (ok === "retry") continue;
      if (!ok) return null;
      return this;
    }

    return null;
  }

  _rebuildLevel2(dv, tc, lwg, stamp) {
    const store = this.store;
    let counts;
    try {
      counts = store._stmt(STMT_COUNT_AND_BYTES).get();
    } catch {
      return false;
    }
    const pCnt = Number(counts?.pCnt ?? 0);
    const tCnt = Number(counts?.tCnt ?? 0);
    const approxChars = Number(counts?.approxChars ?? 0);

    if (pCnt !== tCnt) {
      this._ready = false;
      this._overflow = false;
      this._hasTriDivergence = true;
      return false;
    }

    if (approxChars > this._maxMirrorBytes) {
      return this._markOverflow(dv, tc, lwg);
    }

    let sourceMetaRows;
    try {
      sourceMetaRows = store._stmt(STMT_ALL_SOURCES).all();
    } catch {
      return false;
    }
    const sourcesById = new Map();
    for (let i = 0; i < sourceMetaRows.length; i++) {
      const r = sourceMetaRows[i];
      sourcesById.set(r.id, {
        worktreeNorm: normalizeWorktreePathForMatch(r.worktree || ""),
        createdTs: r.created_ts === null || r.created_ts === undefined ? NaN : Number(r.created_ts),
        originSessionId: r.origin_session_id || "",
        contentHash: r.content_hash || ""
      });
    }

    let allRows;
    let totalBytes = 0;
    if (!this._ready || this._sourceRows.size === 0 || pCnt === 0) {
      this._sourceRows.clear();
      try {
        allRows = pCnt === 0 ? [] : store._stmt(STMT_ALL_CHUNKS).all();
      } catch {
        return false;
      }
      const bySrc = new Map();
      for (let i = 0; i < allRows.length; i++) {
        const row = allRows[i];
        totalBytes += Buffer.byteLength(row.body || "", "utf8") + Buffer.byteLength(row.title || "", "utf8");
        if (totalBytes > this._maxMirrorBytes) return this._markOverflow(dv, tc, lwg);
        let arr = bySrc.get(row.source_id);
        if (!arr) {
          arr = [];
          bySrc.set(row.source_id, arr);
        }
        arr.push(row);
      }
      for (const [sid, rows] of bySrc.entries()) {
        const sm = sourcesById.get(sid);
        const sig = sourceSignature(rows.length, rows[0].rowid, rows[rows.length - 1].rowid, sm, rows[0].session_id);
        this._sourceRows.set(sid, { sig, rows });
      }
    } else {
      let summaries;
      try {
        summaries = store._stmt(STMT_SOURCE_SUMMARY).all();
      } catch {
        return false;
      }
      const nextSourceRows = new Map();
      const stmtBySource = store._stmt(STMT_CHUNKS_BY_SOURCE);
      const mergedRows = [];
      for (let i = 0; i < summaries.length; i++) {
        const s = summaries[i];
        const sid = s.source_id;
        const sm = sourcesById.get(sid);
        const prev = this._sourceRows.get(sid);
        const candidateSig = sourceSignature(s.cnt, s.minId, s.maxId, sm, prev?.rows?.[0]?.session_id);
        let rows;
        if (prev && prev.sig === candidateSig) {
          rows = prev.rows;
          nextSourceRows.set(sid, prev);
        } else {
          try {
            rows = stmtBySource.all(sid);
          } catch {
            return false;
          }
          const actualSig = sourceSignature(
            rows.length,
            rows[0]?.rowid ?? 0,
            rows[rows.length - 1]?.rowid ?? 0,
            sm,
            rows[0]?.session_id
          );
          nextSourceRows.set(sid, { sig: actualSig, rows });
        }
        for (let k = 0; k < rows.length; k++) {
          const r = rows[k];
          totalBytes += Buffer.byteLength(r.body || "", "utf8") + Buffer.byteLength(r.title || "", "utf8");
          if (totalBytes > this._maxMirrorBytes) return this._markOverflow(dv, tc, lwg);
          mergedRows.push(r);
        }
      }
      mergedRows.sort((a, b) => a.rowid - b.rowid);
      this._sourceRows = nextSourceRows;
      allRows = mergedRows;
    }

    let triRows;
    try {
      triRows = pCnt === 0 ? [] : store._stmt(STMT_ALL_TRI_CHECK).all();
    } catch {
      return false;
    }

    let dvAfter;
    try {
      dvAfter = this._stmtDv.get().data_version;
    } catch {
      return false;
    }
    if (dvAfter !== dv) return "retry";

    if (triRows.length !== allRows.length) {
      this._ready = false;
      this._overflow = false;
      this._hasTriDivergence = true;
      return false;
    }

    const count = allRows.length;
    const sourceIds = new Array(count);
    const sessionIds = new Array(count);
    const worktreeNorms = new Array(count);
    const sourceWorktreeNorms = new Array(count);
    const originSessionIds = new Array(count);
    const createdTs = new Float64Array(count);
    const isMemory = new Uint8Array(count);
    const ords = new Int32Array(count);
    const bodies = new Array(count);
    const titles = new Array(count);
    const bodiesFolded = new Array(count);
    const bodiesAsciiLower = new Array(count);
    const titlesAsciiLower = new Array(count);
    const bodyIsAscii = new Uint8Array(count);
    const porterDocLen = new Int32Array(count);
    const triDocLen = new Int32Array(count);

    const triByKey = new Map();
    for (let i = 0; i < triRows.length; i++) {
      const tr = triRows[i];
      const key = `${tr.source_id}\0${tr.ord}`;
      if (triByKey.has(key)) {
        this._ready = false;
        this._hasTriDivergence = true;
        return false;
      }
      triByKey.set(key, tr);
    }

    const porterBuilders = new Map();
    const triAsciiBuilders = new Map();
    const triNonAsciiBuilders = new Map();
    const stemCache = new Map();

    const lexWordToId = new Map();
    const lexWords = [];
    const lexWordDocsB = [];
    const lexWordTfsB = [];
    const lexTriBuilders = new Map();

    let totalPorterTokens = 0;
    let totalTriTokens = 0;
    let hasMemoryChunks = false;
    let hasPorterDocLenMismatch = false;

    for (let idx = 0; idx < count; idx++) {
      const row = allRows[idx];
      const sid = row.source_id || "";
      const sess = row.session_id || "";
      const ord = Number(row.ord) || 0;
      const tr = triByKey.get(`${sid}\0${ord}`);
      if (!tr || (tr.session_id || "") !== sess) {
        this._ready = false;
        this._hasTriDivergence = true;
        return false;
      }

      const body = row.body || "";
      const title = row.title || "";
      const sm = sourcesById.get(sid);

      sourceIds[idx] = sid;
      sessionIds[idx] = sess;
      worktreeNorms[idx] = normalizeWorktreePathForMatch(row.worktree || "");
      sourceWorktreeNorms[idx] = sm ? sm.worktreeNorm : "";
      originSessionIds[idx] = sm ? sm.originSessionId : "";
      createdTs[idx] = sm ? sm.createdTs : NaN;
      const mem = sess.length >= 7 && sess.slice(0, 7).toLowerCase() === "memory:";
      isMemory[idx] = mem ? 1 : 0;
      if (mem) hasMemoryChunks = true;
      ords[idx] = ord;
      bodies[idx] = body;
      titles[idx] = title;

      const isAsciiBody = Buffer.byteLength(body, "utf8") === body.length;
      bodyIsAscii[idx] = isAsciiBody ? 1 : 0;
      const bodyHasSqliteFoldDiff = !isAsciiBody && SQLITE_FOLD_DIFF_RE.test(body);
      const folded = bodyHasSqliteFoldDiff ? sqliteFoldText(body) : body.toLowerCase();
      bodiesFolded[idx] = folded;
      bodiesAsciiLower[idx] = isAsciiBody ? folded : asciiLower(body);
      titlesAsciiLower[idx] = asciiLower(title);

      const bodyTokens = tokenizePorter(bodyHasSqliteFoldDiff ? folded : body, stemCache);
      const titleTokens = tokenizePorter(SQLITE_FOLD_DIFF_RE.test(title) ? sqliteFoldText(title) : title, stemCache);

      if (row.p_sz) {
        const szVals = decodeDocsizeVarints(row.p_sz);
        if (szVals.length >= 7) {
          const sqlBodyLen = szVals[5];
          const sqlTitleLen = szVals[6];
          if (sqlBodyLen !== bodyTokens.length || sqlTitleLen !== titleTokens.length) {
            hasPorterDocLenMismatch = true;
          }
          porterDocLen[idx] = sqlBodyLen + sqlTitleLen;
        } else {
          porterDocLen[idx] = bodyTokens.length + titleTokens.length;
        }
      } else {
        porterDocLen[idx] = bodyTokens.length + titleTokens.length;
      }
      totalPorterTokens += porterDocLen[idx];

      const docTerms = new Map();
      for (let p = 0; p < bodyTokens.length; p++) {
        const stem = bodyTokens[p];
        let arr = docTerms.get(stem);
        if (!arr) docTerms.set(stem, [p]);
        else arr.push(p);
      }
      for (let p = 0; p < titleTokens.length; p++) {
        const stem = titleTokens[p];
        const encoded = (1 << 24) | p;
        let arr = docTerms.get(stem);
        if (!arr) docTerms.set(stem, [encoded]);
        else arr.push(encoded);
      }
      for (const [stem, posList] of docTerms.entries()) {
        let b = porterBuilders.get(stem);
        if (!b) {
          b = { docs: [], tfs: [], posOff: [0], pos: [] };
          porterBuilders.set(stem, b);
        }
        b.docs.push(idx);
        b.tfs.push(posList.length);
        for (let k = 0; k < posList.length; k++) b.pos.push(posList[k]);
        b.posOff.push(b.pos.length);
      }

      const docLexCounts = new Map();
      const fLen = folded.length;
      let fp = 0;
      while (fp < fLen) {
        const c = folded.charCodeAt(fp);
        if (c >= 128 || ASCII_ALNUM_LOWER[c] === 0) {
          fp += 1;
          continue;
        }
        const wStart = fp;
        fp += 1;
        while (fp < fLen) {
          const c2 = folded.charCodeAt(fp);
          if (c2 >= 128 || ASCII_ALNUM_LOWER[c2] === 0) break;
          fp += 1;
        }
        if (fp - wStart >= 3) {
          const w = folded.slice(wStart, fp);
          let wid = lexWordToId.get(w);
          if (wid === undefined) {
            wid = lexWords.length;
            lexWordToId.set(w, wid);
            lexWords.push(w);
            lexWordDocsB.push([]);
            lexWordTfsB.push([]);
            addUniqueAsciiTrigrams(w, lexTriBuilders, wid);
          }
          docLexCounts.set(wid, (docLexCounts.get(wid) || 0) + 1);
        }
      }
      for (const [wid, cnt] of docLexCounts.entries()) {
        lexWordDocsB[wid].push(idx);
        lexWordTfsB[wid].push(cnt);
      }

      let computedTriLen = 0;
      if (isAsciiBody) {
        const blen = folded.length;
        computedTriLen = blen >= 3 ? blen - 2 : 0;
        addUniqueAsciiTrigrams(folded, triAsciiBuilders, idx);
      } else {
        const cps = Array.from(folded);
        const blen = cps.length;
        computedTriLen = blen >= 3 ? blen - 2 : 0;
        if (blen >= 3) {
          const seenAscii = new Set();
          const seenNonAscii = new Set();
          for (let p = 0; p <= blen - 3; p++) {
            const s0 = cps[p];
            const s1 = cps[p + 1];
            const s2 = cps[p + 2];
            const c0 = s0.length === 1 ? s0.charCodeAt(0) : 128;
            const c1 = s1.length === 1 ? s1.charCodeAt(0) : 128;
            const c2 = s2.length === 1 ? s2.charCodeAt(0) : 128;
            if (c0 < 128 && c1 < 128 && c2 < 128) {
              const key = (c0 << 14) | (c1 << 7) | c2;
              if (!seenAscii.has(key)) {
                seenAscii.add(key);
                let list = triAsciiBuilders.get(key);
                if (!list) triAsciiBuilders.set(key, [idx]);
                else list.push(idx);
              }
            } else {
              const tri = s0 + s1 + s2;
              if (!seenNonAscii.has(tri)) {
                seenNonAscii.add(tri);
                let list = triNonAsciiBuilders.get(tri);
                if (!list) triNonAsciiBuilders.set(tri, [idx]);
                else list.push(idx);
              }
            }
          }
        }
      }

      if (tr.t_sz) {
        const triSzVals = decodeDocsizeVarints(tr.t_sz);
        triDocLen[idx] = triSzVals.length >= 4 ? triSzVals[3] : computedTriLen;
      } else {
        triDocLen[idx] = computedTriLen;
      }
      totalTriTokens += triDocLen[idx];
    }

    const porterPostings = new Map();
    for (const [stem, b] of porterBuilders.entries()) {
      porterPostings.set(stem, {
        docIds: Int32Array.from(b.docs),
        tfs: Int32Array.from(b.tfs),
        posOffsets: Int32Array.from(b.posOff),
        positions: Int32Array.from(b.pos)
      });
    }

    const triAsciiPostings = new Map();
    for (const [key, list] of triAsciiBuilders.entries()) triAsciiPostings.set(key, Int32Array.from(list));

    const triNonAsciiPostings = new Map();
    for (const [key, list] of triNonAsciiBuilders.entries()) triNonAsciiPostings.set(key, Int32Array.from(list));

    const lexTriToWordIds = new Map();
    for (const [key, list] of lexTriBuilders.entries()) lexTriToWordIds.set(key, Int32Array.from(list));

    const lexWordDocs = new Array(lexWords.length);
    const lexWordTfs = new Array(lexWords.length);
    for (let i = 0; i < lexWords.length; i++) {
      lexWordDocs[i] = Int32Array.from(lexWordDocsB[i]);
      lexWordTfs[i] = Int32Array.from(lexWordTfsB[i]);
    }

    this._chunkCount = count;
    this._hasMemoryChunks = hasMemoryChunks;
    this._hasPorterDocLenMismatch = hasPorterDocLenMismatch;
    this._hasTriDivergence = false;
    this._totalBytes = totalBytes;
    this._sourceIds = sourceIds;
    this._sessionIds = sessionIds;
    this._worktreeNorms = worktreeNorms;
    this._sourceWorktreeNorms = sourceWorktreeNorms;
    this._originSessionIds = originSessionIds;
    this._createdTs = createdTs;
    this._isMemory = isMemory;
    this._ords = ords;
    this._bodies = bodies;
    this._titles = titles;
    this._bodiesFolded = bodiesFolded;
    this._bodiesAsciiLower = bodiesAsciiLower;
    this._titlesAsciiLower = titlesAsciiLower;
    this._bodyIsAscii = bodyIsAscii;
    this._bodyUtf8Bufs = new Array(count);
    this._porterDocLen = porterDocLen;
    this._triDocLen = triDocLen;
    this._totalPorterTokens = totalPorterTokens;
    this._avgPorterDocLen = count > 0 ? totalPorterTokens / count : 0;
    this._totalTriTokens = totalTriTokens;
    this._avgTriDocLen = count > 0 ? totalTriTokens / count : 0;
    this._porterPostings = porterPostings;
    this._triAsciiPostings = triAsciiPostings;
    this._triNonAsciiPostings = triNonAsciiPostings;
    this._lexWords = lexWords;
    this._lexTriToWordIds = lexTriToWordIds;
    this._lexWordDocs = lexWordDocs;
    this._lexWordTfs = lexWordTfs;

    this._scratchTf = new Int32Array(count);
    this._scratchTouched = new Int32Array(count);
    this._rrfScores = new Float64Array(count);
    this._rrfMatches = new Int32Array(count);
    this._rrfTouched = new Int32Array(count);
    this._rankIdx = new Int32Array(count);
    this._rankScore = new Float64Array(count);

    this._ready = true;
    this._overflow = false;
    this._dataVersion = dv;
    this._totalChanges = tc;
    this._localWriteGen = lwg;
    this._stamp = {
      p10: stamp.p10 ? Buffer.from(stamp.p10) : null,
      t10: stamp.t10 ? Buffer.from(stamp.t10) : null,
      p1: stamp.p1 ? Buffer.from(stamp.p1) : null,
      t1: stamp.t1 ? Buffer.from(stamp.t1) : null,
      pTail: stamp.pTail ?? null,
      tTail: stamp.tTail ?? null,
      srcSig: stamp.srcSig ?? null
    };
    this.stats.level2Rebuilds += 1;
    return true;
  }

  _resolveAlnumTriPhrase(needle) {
    const nLen = needle.length;
    const lexTri = this._lexTriToWordIds;
    let c0 = needle.charCodeAt(0);
    let c1 = needle.charCodeAt(1);
    let rarestList = null;
    let secondList = null;
    let thirdList = null;

    if (nLen === 3) {
      rarestList = lexTri.get((c0 << 14) | (c1 << 7) | needle.charCodeAt(2));
      if (!rarestList || rarestList.length === 0) return null;
    } else {
      for (let p = 2; p < nLen; p++) {
        const c2 = needle.charCodeAt(p);
        const list = lexTri.get((c0 << 14) | (c1 << 7) | c2);
        if (!list || list.length === 0) return null;
        if (!rarestList || list.length < rarestList.length) {
          thirdList = secondList;
          secondList = rarestList;
          rarestList = list;
        } else if (list !== rarestList && (!secondList || list.length < secondList.length)) {
          thirdList = secondList;
          secondList = list;
        } else if (list !== rarestList && list !== secondList && (!thirdList || list.length < thirdList.length)) {
          thirdList = list;
        }
        c0 = c1;
        c1 = c2;
      }
    }

    let wordCands = rarestList;
    if (secondList) wordCands = intersectTwoSortedInt32(wordCands, secondList);
    if (wordCands.length === 0) return null;
    if (thirdList && wordCands.length > 8) {
      wordCands = intersectTwoSortedInt32(wordCands, thirdList);
      if (wordCands.length === 0) return null;
    }

    const lexWords = this._lexWords;
    const lexWordDocs = this._lexWordDocs;
    const lexWordTfs = this._lexWordTfs;
    const tfAcc = this._scratchTf;
    const touched = this._scratchTouched;
    let touchedCount = 0;

    let singleWid = -1;
    let singleOcc = 0;
    let matchedWords = 0;

    for (let i = 0; i < wordCands.length; i++) {
      const wid = wordCands[i];
      const w = lexWords[wid];
      if (w.length < nLen) continue;
      let occ;
      if (w.length === nLen) {
        if (w !== needle) continue;
        occ = 1;
      } else {
        const firstIdx = w.indexOf(needle);
        if (firstIdx === -1) continue;
        occ = 1;
        let nextIdx = w.indexOf(needle, firstIdx + 1);
        while (nextIdx !== -1) {
          occ += 1;
          nextIdx = w.indexOf(needle, nextIdx + 1);
        }
      }
      matchedWords += 1;
      if (matchedWords === 1) {
        singleWid = wid;
        singleOcc = occ;
      } else {
        if (matchedWords === 2) {
          const d0 = lexWordDocs[singleWid];
          const t0 = lexWordTfs[singleWid];
          for (let j = 0; j < d0.length; j++) {
            const docIdx = d0[j];
            tfAcc[docIdx] = t0[j] * singleOcc;
            touched[touchedCount++] = docIdx;
          }
        }
        const docs = lexWordDocs[wid];
        const tfs = lexWordTfs[wid];
        for (let j = 0; j < docs.length; j++) {
          const docIdx = docs[j];
          const prev = tfAcc[docIdx];
          if (prev === 0) touched[touchedCount++] = docIdx;
          tfAcc[docIdx] = prev + tfs[j] * occ;
        }
      }
    }

    if (matchedWords === 0) return null;
    if (matchedWords === 1) {
      const docs = lexWordDocs[singleWid];
      const tfs = lexWordTfs[singleWid];
      if (singleOcc === 1) return { docIds: docs, tfs, df: docs.length };
      const scaled = new Int32Array(tfs.length);
      for (let j = 0; j < tfs.length; j++) scaled[j] = tfs[j] * singleOcc;
      return { docIds: docs, tfs: scaled, df: docs.length };
    }

    let docIds;
    const tfs = new Int32Array(touchedCount);
    const N = this._chunkCount;
    if (touchedCount > 32 && touchedCount * 6 >= N) {
      docIds = new Int32Array(touchedCount);
      let w = 0;
      for (let d = 0; d < N; d++) {
        const tf = tfAcc[d];
        if (tf !== 0) {
          docIds[w] = d;
          tfs[w] = tf;
          tfAcc[d] = 0;
          w += 1;
        }
      }
    } else if (touchedCount <= 32) {
      docIds = new Int32Array(touchedCount);
      for (let i = 0; i < touchedCount; i++) {
        const d = touched[i];
        let j = i - 1;
        while (j >= 0 && docIds[j] > d) {
          docIds[j + 1] = docIds[j];
          j -= 1;
        }
        docIds[j + 1] = d;
      }
      for (let i = 0; i < touchedCount; i++) {
        const d = docIds[i];
        tfs[i] = tfAcc[d];
        tfAcc[d] = 0;
      }
    } else {
      docIds = touched.slice(0, touchedCount);
      docIds.sort();
      for (let i = 0; i < touchedCount; i++) {
        const d = docIds[i];
        tfs[i] = tfAcc[d];
        tfAcc[d] = 0;
      }
    }
    return { docIds, tfs, df: touchedCount };
  }

  _accumulateRrfRanks(indices, count, rrfState) {
    const rrfScores = this._rrfScores;
    const rrfMatches = this._rrfMatches;
    const rrfTouched = this._rrfTouched;
    let rrfCount = rrfState.count;
    for (let pos = 0; pos < count; pos++) {
      const idx = indices[pos];
      if (rrfMatches[idx] === 0) rrfTouched[rrfCount++] = idx;
      rrfScores[idx] += 1.0 / (RRF_K + pos + 1);
      rrfMatches[idx] += 1;
    }
    rrfState.count = rrfCount;
  }

  _sortAndAccumulateRrf(count, rrfState) {
    if (count === 0) return;
    const sIds = this._sourceIds;
    const ords = this._ords;
    const scores = this._rankScore;
    const indices = this._rankIdx;

    if (count <= 32) {
      for (let i = 1; i < count; i++) {
        const keyIdx = indices[i];
        const keyScore = scores[keyIdx];
        const keySid = sIds[keyIdx];
        const keyOrd = ords[keyIdx];
        let j = i - 1;
        while (j >= 0) {
          const cmpIdx = indices[j];
          const cmpScore = scores[cmpIdx];
          let gt;
          if (cmpScore !== keyScore) {
            gt = cmpScore > keyScore;
          } else {
            const cmpSid = sIds[cmpIdx];
            if (cmpSid !== keySid) gt = cmpSid > keySid;
            else gt = ords[cmpIdx] > keyOrd;
          }
          if (!gt) break;
          indices[j + 1] = cmpIdx;
          j -= 1;
        }
        indices[j + 1] = keyIdx;
      }
    } else {
      const slice = Array.from(indices.subarray(0, count));
      slice.sort((a, b) => {
        const sa = scores[a];
        const sb = scores[b];
        if (sa !== sb) return sa < sb ? -1 : 1;
        const ida = sIds[a];
        const idb = sIds[b];
        if (ida !== idb) return ida < idb ? -1 : 1;
        return ords[a] - ords[b];
      });
      for (let i = 0; i < count; i++) indices[i] = slice[i];
    }

    this._accumulateRrfRanks(indices, count, rrfState);
  }

  _scoreBm25AndAccumulateRrf(phraseResults, docLens, avgdl, filterFn, rrfState) {
    const N = this._chunkCount;
    const pCount = phraseResults.length;
    const invAvgdl = avgdl > 0 ? BM25_B / avgdl : 0;
    const k1Plus1 = BM25_K1 + 1;
    const oneMinusB = 1 - BM25_B;
    const rankIdx = this._rankIdx;
    const rankScore = this._rankScore;
    let outCount = 0;

    if (pCount === 1) {
      const pr = phraseResults[0];
      let idf = Math.log((N - pr.df + 0.5) / (pr.df + 0.5));
      if (idf <= 0) idf = BM25_IDF_FLOOR;
      const docIds = pr.docIds;
      const tfs = pr.tfs;
      for (let i = 0; i < docIds.length; i++) {
        const idx = docIds[i];
        if (!filterFn(idx)) continue;
        const tf = tfs[i];
        const denom = tf + BM25_K1 * (oneMinusB + invAvgdl * docLens[idx]);
        rankIdx[outCount++] = idx;
        rankScore[idx] = -idf * ((tf * k1Plus1) / denom);
      }
    } else {
      let minIdx = 0;
      for (let pi = 1; pi < pCount; pi++) {
        if (phraseResults[pi].docIds.length < phraseResults[minIdx].docIds.length) minIdx = pi;
      }
      let matched = phraseResults[minIdx].docIds;
      for (let pi = 0; pi < pCount; pi++) {
        if (pi === minIdx) continue;
        matched = intersectTwoSortedInt32(matched, phraseResults[pi].docIds);
        if (matched.length === 0) return;
      }
      const idfs = new Float64Array(pCount);
      for (let pi = 0; pi < pCount; pi++) {
        const df = phraseResults[pi].df;
        let idf = Math.log((N - df + 0.5) / (df + 0.5));
        if (idf <= 0) idf = BM25_IDF_FLOOR;
        idfs[pi] = idf;
      }
      const cursors = new Int32Array(pCount);
      for (let mi = 0; mi < matched.length; mi++) {
        const idx = matched[mi];
        if (!filterFn(idx)) continue;
        const normFactor = BM25_K1 * (oneMinusB + invAvgdl * docLens[idx]);
        let score = 0;
        for (let pi = 0; pi < pCount; pi++) {
          const pr = phraseResults[pi];
          const dArr = pr.docIds;
          let c = cursors[pi];
          while (dArr[c] < idx) c += 1;
          cursors[pi] = c;
          const tf = pr.tfs[c];
          score -= idfs[pi] * ((tf * k1Plus1) / (tf + normFactor));
        }
        rankIdx[outCount++] = idx;
        rankScore[idx] = score;
      }
    }

    this._sortAndAccumulateRrf(outCount, rrfState);
  }

  _evalPorterTokensIntoRrf(quoted, filterFn, rrfState) {
    if (quoted.length === 0 || this._chunkCount === 0) return true;

    const phrases = [];
    for (let i = 0; i < quoted.length; i++) {
      const tok = quoted[i];
      if (TRICKY_FOLD_RE.test(tok)) return false;
      const stems = tokenizePorter(tok);
      if (stems.length === 0) continue;
      phrases.push(stems);
    }
    if (phrases.length === 0) return true;

    const phraseResults = new Array(phrases.length);
    for (let pi = 0; pi < phrases.length; pi++) {
      const stems = phrases[pi];
      if (stems.length === 1) {
        const post = this._porterPostings.get(stems[0]);
        if (!post || post.docIds.length === 0) return true;
        phraseResults[pi] = { docIds: post.docIds, tfs: post.tfs, df: post.docIds.length };
      } else {
        const pLen = stems.length;
        const posts = new Array(pLen);
        let minIdx = 0;
        for (let k = 0; k < pLen; k++) {
          const p = this._porterPostings.get(stems[k]);
          if (!p || p.docIds.length === 0) return true;
          posts[k] = p;
          if (p.docIds.length < posts[minIdx].docIds.length) minIdx = k;
        }
        let cand = posts[minIdx].docIds;
        for (let k = 0; k < pLen; k++) {
          if (k === minIdx) continue;
          cand = intersectTwoSortedInt32(cand, posts[k].docIds);
          if (cand.length === 0) return true;
        }
        const matchedDocs = [];
        const matchedTfs = [];
        const cursors = new Int32Array(pLen);
        const starts = new Int32Array(pLen);
        const ends = new Int32Array(pLen);
        const p0Pos = posts[0].positions;
        for (let ci = 0; ci < cand.length; ci++) {
          const docIdx = cand[ci];
          for (let k = 0; k < pLen; k++) {
            const pk = posts[k];
            const dArr = pk.docIds;
            let c = cursors[k];
            while (dArr[c] < docIdx) c += 1;
            cursors[k] = c;
            starts[k] = pk.posOffsets[c];
            ends[k] = pk.posOffsets[c + 1];
          }
          const s0 = starts[0];
          const e0 = ends[0];
          let phraseTf = 0;
          for (let i0 = s0; i0 < e0; i0++) {
            const basePos = p0Pos[i0];
            let allMatch = true;
            for (let k = 1; k < pLen; k++) {
              if (binarySearchInt32(posts[k].positions, starts[k], ends[k], basePos + k) === -1) {
                allMatch = false;
                break;
              }
            }
            if (allMatch) phraseTf += 1;
          }
          if (phraseTf > 0) {
            matchedDocs.push(docIdx);
            matchedTfs.push(phraseTf);
          }
        }
        if (matchedDocs.length === 0) return true;
        phraseResults[pi] = {
          docIds: Int32Array.from(matchedDocs),
          tfs: Int32Array.from(matchedTfs),
          df: matchedDocs.length
        };
      }
    }

    this._scoreBm25AndAccumulateRrf(phraseResults, this._porterDocLen, this._avgPorterDocLen, filterFn, rrfState);
    return true;
  }

  _evalTrigramTokensIntoRrf(quoted, filterFn, rrfState) {
    if (quoted.length === 0 || this._chunkCount === 0) return true;

    const foldedBodies = this._bodiesFolded;
    const qCount = quoted.length;
    const phraseResults = new Array(qCount);

    for (let qi = 0; qi < qCount; qi++) {
      const rawTok = quoted[qi];
      if (TRICKY_FOLD_RE.test(rawTok)) return false;
      const needle = rawTok.toLowerCase();

      if (needle.length >= 3 && isLowerAsciiAlnum(needle)) {
        const resolved = this._resolveAlnumTriPhrase(needle);
        if (!resolved || resolved.df === 0) return true;
        phraseResults[qi] = resolved;
        continue;
      }

      const ascii = isPureAscii(needle);
      const cps = ascii ? null : Array.from(needle);
      const cpLen = ascii ? needle.length : cps.length;
      if (cpLen < 3) return true;

      const lists = [];
      if (ascii) {
        const seen = new Set();
        let c0 = needle.charCodeAt(0);
        let c1 = needle.charCodeAt(1);
        for (let p = 2; p < cpLen; p++) {
          const c2 = needle.charCodeAt(p);
          const key = (c0 << 14) | (c1 << 7) | c2;
          if (!seen.has(key)) {
            seen.add(key);
            const post = this._triAsciiPostings.get(key);
            if (!post || post.length === 0) return true;
            lists.push(post);
          }
          c0 = c1;
          c1 = c2;
        }
      } else {
        const seen = new Set();
        for (let p = 0; p <= cpLen - 3; p++) {
          const s0 = cps[p];
          const s1 = cps[p + 1];
          const s2 = cps[p + 2];
          const c0 = s0.length === 1 ? s0.charCodeAt(0) : 128;
          const c1 = s1.length === 1 ? s1.charCodeAt(0) : 128;
          const c2 = s2.length === 1 ? s2.charCodeAt(0) : 128;
          let post;
          if (c0 < 128 && c1 < 128 && c2 < 128) {
            const key = (c0 << 14) | (c1 << 7) | c2;
            if (seen.has(key)) continue;
            seen.add(key);
            post = this._triAsciiPostings.get(key);
          } else {
            const tri = s0 + s1 + s2;
            if (seen.has(tri)) continue;
            seen.add(tri);
            post = this._triNonAsciiPostings.get(tri);
          }
          if (!post || post.length === 0) return true;
          lists.push(post);
        }
      }

      lists.sort((a, b) => a.length - b.length);
      let cand = lists[0];
      const maxIntersect = Math.min(lists.length, 4);
      for (let k = 1; k < maxIntersect; k++) {
        cand = intersectTwoSortedInt32(cand, lists[k]);
        if (cand.length === 0) return true;
      }

      const docs = [];
      const tfs = [];
      for (let i = 0; i < cand.length; i++) {
        const docIdx = cand[i];
        const tf = countOverlappingSubstring(foldedBodies[docIdx], needle);
        if (tf > 0) {
          docs.push(docIdx);
          tfs.push(tf);
        }
      }
      if (docs.length === 0) return true;
      phraseResults[qi] = { docIds: Int32Array.from(docs), tfs: Int32Array.from(tfs), df: docs.length };
    }

    this._scoreBm25AndAccumulateRrf(phraseResults, this._triDocLen, this._avgTriDocLen, filterFn, rrfState);
    return true;
  }

  _evalShortCjkQueryIntoRrf(cjkTerms, filterFn, rrfState) {
    const primaryTerm = cjkTerms.find((t) => SHORT_CJK_EXACT_RE.test(t)) || cjkTerms[0];
    const count = this._chunkCount;
    const bodiesLow = this._bodiesAsciiLower;
    const titlesLow = this._titlesAsciiLower;
    const matched = [];

    for (let idx = 0; idx < count; idx++) {
      if (!filterFn(idx)) continue;
      const bLow = bodiesLow[idx];
      const tLow = titlesLow[idx];
      let allFound = true;
      for (let ti = 0; ti < cjkTerms.length; ti++) {
        const term = cjkTerms[ti];
        if (bLow.indexOf(term) === -1 && tLow.indexOf(term) === -1) {
          allFound = false;
          break;
        }
      }
      if (!allFound) continue;
      const inTitle = tLow.indexOf(primaryTerm) !== -1 ? 0 : 1;
      const bodyHits = countNonOverlappingSubstring(bLow, primaryTerm);
      matched.push({ idx, inTitle, bodyHits });
    }

    const sIds = this._sourceIds;
    const ords = this._ords;
    matched.sort((a, b) => {
      if (a.inTitle !== b.inTitle) return a.inTitle - b.inTitle;
      if (a.bodyHits !== b.bodyHits) return b.bodyHits - a.bodyHits;
      const sa = sIds[a.idx];
      const sb = sIds[b.idx];
      if (sa !== sb) return sa < sb ? -1 : 1;
      return ords[a.idx] - ords[b.idx];
    });

    const indices = this._rankIdx;
    for (let pos = 0; pos < matched.length; pos++) indices[pos] = matched[pos].idx;
    this._accumulateRrfRanks(indices, matched.length, rrfState);
  }

  search({
    queryList,
    maxHits,
    skipHits,
    sourceId,
    effScope,
    effSid,
    isAnonSid,
    effectiveFamilyIds,
    effWorktreeNorm,
    allowMemory,
    memorySessionIds,
    effSinceTs,
    extractSnippetFn
  }) {
    if (!this._ready || this._overflow || this._hasTriDivergence || this._hasPorterDocLenMismatch) {
      this.stats.delegations += 1;
      return null;
    }

    const qLen = queryList.length;
    const porterTokenLists = [];
    const triTokenLists = [];
    let shortCjkQueries = null;
    let seenShortCjkKeys = null;

    for (let i = 0; i < qLen; i++) {
      const q = queryList[i];
      if (!q || typeof q !== "string") continue;
      const trimmed = q.trim();
      if (!trimmed) continue;
      const cleaned = trimmed.replace(CTRL_CHAR_RE, " ");
      const pToks = cleaned.match(PORTER_QUERY_TOK_RE);
      if (pToks && pToks.length > 0) porterTokenLists.push(pToks);
      const tToks = q.match(TRI_QUERY_TOK_RE);
      if (tToks && tToks.length > 0) triTokenLists.push(tToks);
      if (!isPureAscii(q)) {
        const terms = extractShortCjkQueryTerms(q);
        if (terms.length > 0) {
          if (!shortCjkQueries) {
            shortCjkQueries = [];
            seenShortCjkKeys = new Set();
          }
          if (shortCjkQueries.length < 20) {
            const key = terms.join("\0");
            if (!seenShortCjkKeys.has(key)) {
              seenShortCjkKeys.add(key);
              shortCjkQueries.push(terms);
            }
          }
        }
      }
    }

    if (
      porterTokenLists.length === 0 &&
      triTokenLists.length === 0 &&
      (!shortCjkQueries || shortCjkQueries.length === 0)
    ) {
      return { hits: [], totalMatches: 0, returned: 0, offset: skipHits, limit: maxHits };
    }

    const isMemArr = this._isMemory;
    const sIdsArr = this._sourceIds;
    const sessArr = this._sessionIds;
    const wtArr = this._worktreeNorms;
    const srcWtArr = this._sourceWorktreeNorms;
    const originArr = this._originSessionIds;
    const createdArr = this._createdTs;

    let porterFilter;
    let triFilter;
    if (
      effScope === "session" &&
      !isAnonSid &&
      effectiveFamilyIds.length === 1 &&
      !sourceId &&
      effSinceTs === null &&
      allowMemory
    ) {
      const targetSid = effectiveFamilyIds[0];
      porterFilter = (idx) => sessArr[idx] === targetSid;
      triFilter = porterFilter;
    } else {
      const memSet = memorySessionIds.length > 0 ? new Set(memorySessionIds) : null;
      const familySet =
        effScope === "session" && !isAnonSid && effectiveFamilyIds.length > 1
          ? new Set(effectiveFamilyIds)
          : null;
      const singleFamilySid =
        effScope === "session" && !isAnonSid && effectiveFamilyIds.length === 1
          ? effectiveFamilyIds[0]
          : null;
      const anonDirectSet =
        effScope === "session" && isAnonSid ? new Set([effSid, ...memorySessionIds]) : null;

      const makeFilter = (isPorter) => (idx) => {
        if (!allowMemory && isMemArr[idx] === 1) return false;
        if (sourceId && sIdsArr[idx] !== sourceId) return false;
        if (effSinceTs !== null) {
          const cts = createdArr[idx];
          if (!(cts >= effSinceTs)) return false;
        }
        if (effScope === "session") {
          if (isAnonSid) {
            if (anonDirectSet.has(sessArr[idx])) return true;
            return originArr[idx] === effSid && (!effWorktreeNorm || srcWtArr[idx] === effWorktreeNorm);
          }
          if (singleFamilySid !== null) return sessArr[idx] === singleFamilySid;
          return familySet.has(sessArr[idx]);
        }
        if (effScope === "worktree") {
          if (effWorktreeNorm) {
            const wtMatch = isPorter ? wtArr[idx] === effWorktreeNorm : srcWtArr[idx] === effWorktreeNorm;
            if (wtMatch) return true;
            return memSet !== null && memSet.has(sessArr[idx]);
          }
          return sessArr[idx] === effSid;
        }
        return true;
      };
      porterFilter = makeFilter(true);
      triFilter = makeFilter(false);
    }

    const rrfState = { count: 0 };
    const rrfScores = this._rrfScores;
    const rrfMatches = this._rrfMatches;
    const rrfTouched = this._rrfTouched;

    const resetRrf = () => {
      for (let i = 0; i < rrfState.count; i++) {
        const idx = rrfTouched[i];
        rrfScores[idx] = 0;
        rrfMatches[idx] = 0;
      }
    };

    for (let i = 0; i < porterTokenLists.length; i++) {
      if (!this._evalPorterTokensIntoRrf(porterTokenLists[i], porterFilter, rrfState)) {
        resetRrf();
        this.stats.delegations += 1;
        return null;
      }
    }

    for (let i = 0; i < triTokenLists.length; i++) {
      if (!this._evalTrigramTokensIntoRrf(triTokenLists[i], triFilter, rrfState)) {
        resetRrf();
        this.stats.delegations += 1;
        return null;
      }
    }

    if (shortCjkQueries) {
      for (let i = 0; i < shortCjkQueries.length; i++) {
        this._evalShortCjkQueryIntoRrf(shortCjkQueries[i], porterFilter, rrfState);
      }
    }

    const totalMatches = rrfState.count;
    if (totalMatches === 0) {
      return {
        hits: [],
        totalMatches: 0,
        returned: 0,
        offset: skipHits,
        limit: maxHits,
        hasTruncatedSnippets: false,
        truncatedHits: []
      };
    }

    const ords = this._ords;
    const pageEnd = Math.min(totalMatches, skipHits + maxHits);

    if (totalMatches <= 32) {
      for (let i = 1; i < totalMatches; i++) {
        const keyIdx = rrfTouched[i];
        const keyScore = rrfScores[keyIdx];
        const keySid = sIdsArr[keyIdx];
        const keyOrd = ords[keyIdx];
        let j = i - 1;
        while (j >= 0) {
          const cmpIdx = rrfTouched[j];
          const cmpScore = rrfScores[cmpIdx];
          let after;
          if (cmpScore !== keyScore) {
            after = cmpScore < keyScore;
          } else {
            const cmpSid = sIdsArr[cmpIdx];
            if (cmpSid !== keySid) after = cmpSid > keySid;
            else after = ords[cmpIdx] > keyOrd;
          }
          if (!after) break;
          rrfTouched[j + 1] = cmpIdx;
          j -= 1;
        }
        rrfTouched[j + 1] = keyIdx;
      }
    } else if (pageEnd <= 25 && pageEnd < totalMatches) {
      for (let k = 0; k < pageEnd; k++) {
        let bestPos = k;
        let bestIdx = rrfTouched[k];
        let bestScore = rrfScores[bestIdx];
        let bestSid = sIdsArr[bestIdx];
        let bestOrd = ords[bestIdx];
        for (let j = k + 1; j < totalMatches; j++) {
          const candIdx = rrfTouched[j];
          const candScore = rrfScores[candIdx];
          let better;
          if (candScore !== bestScore) {
            better = candScore > bestScore;
          } else {
            const candSid = sIdsArr[candIdx];
            if (candSid !== bestSid) better = candSid < bestSid;
            else better = ords[candIdx] < bestOrd;
          }
          if (better) {
            bestPos = j;
            bestIdx = candIdx;
            bestScore = candScore;
            bestSid = sIdsArr[candIdx];
            bestOrd = ords[candIdx];
          }
        }
        if (bestPos !== k) {
          rrfTouched[bestPos] = rrfTouched[k];
          rrfTouched[k] = bestIdx;
        }
      }
    } else {
      const sorted = Array.from(rrfTouched.subarray(0, totalMatches));
      sorted.sort((a, b) => {
        const sa = rrfScores[a];
        const sb = rrfScores[b];
        if (sa !== sb) return sb - sa;
        const ida = sIdsArr[a];
        const idb = sIdsArr[b];
        if (ida !== idb) return ida < idb ? -1 : 1;
        return ords[a] - ords[b];
      });
      for (let i = 0; i < totalMatches; i++) rrfTouched[i] = sorted[i];
    }

    const nowTs = Date.now();
    const touchedSources = new Set();
    const truncatedHits = [];
    const formatted = [];

    for (let i = skipHits; i < pageEnd; i++) {
      const idx = rrfTouched[i];
      const sid = sIdsArr[idx];
      const ord = ords[idx];
      const title = this._titles[idx] || sid;
      const body = this._bodies[idx] || "";
      if (sid && !touchedSources.has(sid)) {
        touchedSources.add(sid);
        if (this.store._accessTouchQueue) {
          this.store._accessTouchQueue.touch(sid, nowTs);
        } else {
          this.store._stmt("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(nowTs, sid);
        }
      }
      const isAscii = this._bodyIsAscii[idx] === 1;
      let cachedBuf = null;
      if (!isAscii) {
        cachedBuf = this._bodyUtf8Bufs[idx];
        if (!cachedBuf) {
          cachedBuf = Buffer.from(body, "utf8");
          this._bodyUtf8Bufs[idx] = cachedBuf;
        }
      }
      const { snippet, truncated } = extractSnippetFn(
        body,
        SNIPPET_MAX_BYTES,
        this._bodiesAsciiLower[idx],
        isAscii,
        cachedBuf
      );
      truncatedHits.push(Boolean(truncated));
      formatted.push({
        sourceId: sid,
        ord,
        title,
        rrfScore: parseFloat(rrfScores[idx].toFixed(5)),
        matches: rrfMatches[idx],
        snippet
      });
    }

    resetRrf();

    return {
      hits: formatted,
      totalMatches,
      returned: formatted.length,
      offset: skipHits,
      limit: maxHits,
      hasTruncatedSnippets: truncatedHits.some(Boolean),
      truncatedHits
    };
  }
}
