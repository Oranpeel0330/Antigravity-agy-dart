/**
 * Fast, bounded, zero-dependency line-level Unified Diff generator.
 * Uses prefix/suffix trimming + Myers O((N+M)*D) shortest edit script with
 * bounded edit-distance and work guards to guarantee <15ms runtime and low
 * memory even on multi-thousand-line files.
 */

import { truncateUtf8Safe } from "./stable-json.js";

export const DEFAULT_MAX_DIFF_BYTES = 6500;
export const DEFAULT_CONTEXT_LINES = 3;
export { truncateUtf8Safe };

/**
 * Split text into canonical lines (normalizing CRLF -> LF and stripping a single
 * trailing newline terminator so line counts match 1-based editor/diff conventions).
 */
export function splitTextLines(text) {
  if (!text) return [];
  const normalized = String(text).replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

/**
 * Extract a 1-based inclusive line slice [startLine..endLine] from text whose first
 * line corresponds to 1-based `baseStartLine` (default 1).
 * `endLine === null` or `endLine <= 0` reads through the end of `text`.
 */
export function extractLineSlice(text, startLine = 1, endLine = null, baseStartLine = 1) {
  const lines = splitTextLines(text);
  if (lines.length === 0) return "";
  const base = Number.isFinite(baseStartLine) && baseStartLine >= 1 ? Math.floor(baseStartLine) : 1;
  const reqStart = Number.isFinite(startLine) && startLine >= 1 ? Math.floor(startLine) : base;
  const relStart = Math.max(0, reqStart - base);
  if (relStart >= lines.length) return "";
  const hasEnd = Number.isFinite(endLine) && endLine > 0;
  const relEnd = hasEnd ? Math.min(lines.length, Math.floor(endLine) - base + 1) : lines.length;
  if (relEnd <= relStart) return "";
  return lines.slice(relStart, relEnd).join("\n");
}

const MAX_MYERS_D = 512;
const MYERS_V = new Int32Array(2 * MAX_MYERS_D + 3);
const MYERS_TRACE = new Int32Array(MAX_MYERS_D * MAX_MYERS_D);

/**
 * Intern string line arrays `a` and `b` into dense Int32Array line IDs so Myers
 * performs integer comparisons instead of JS string comparisons.
 */
function internLines(a, b) {
  const n = a.length;
  const m = b.length;
  const map = new Map();
  let nextId = 1;
  const aIds = new Int32Array(n);
  const bIds = new Int32Array(m);

  for (let i = 0; i < n; i++) {
    const line = a[i];
    let id = map.get(line);
    if (id === undefined) {
      id = nextId++;
      map.set(line, id);
    }
    aIds[i] = id;
  }
  for (let j = 0; j < m; j++) {
    const line = b[j];
    let id = map.get(line);
    if (id === undefined) {
      id = nextId++;
      map.set(line, id);
    }
    bIds[j] = id;
  }
  return { aIds, bIds };
}

/**
 * Compute Myers shortest edit script between line arrays `a` and `b`.
 * Uses Int32Array line IDs and a pre-allocated flat Int32Array trace arena (zero per-d slice).
 * Returns compact run-length ops `{ type: "=" | "-" | "+", oldIdx, newIdx, len }`,
 * or `null` if `maxD` or `maxWork` is exceeded.
 */
function myersDiff(a, b, maxD, maxWork) {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) {
    const ops = new Array(m);
    for (let j = 0; j < m; j++) ops[j] = { type: "+", oldIdx: 0, newIdx: j, len: 1 };
    return ops;
  }
  if (m === 0) {
    const ops = new Array(n);
    for (let i = 0; i < n; i++) ops[i] = { type: "-", oldIdx: i, newIdx: 0, len: 1 };
    return ops;
  }

  let aCmp = a;
  let bCmp = b;
  let interned = false;
  const effMaxD = Math.min(maxD, MAX_MYERS_D);
  const offset = effMaxD + 1;
  const v = MYERS_V;
  v.fill(0, 0, 2 * effMaxD + 3);
  const trace = MYERS_TRACE;
  let work = 0;
  let finalD = -1;

  for (let d = 0; d <= effMaxD; d++) {
    if (!interned && d === 6 && n + m >= 128) {
      const ids = internLines(a, b);
      aCmp = ids.aIds;
      bCmp = ids.bIds;
      interned = true;
    }
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && aCmp[x] === bCmp[y]) {
        x++;
        y++;
        work++;
      }
      work++;
      v[offset + k] = x;

      if (x >= n && y >= m) {
        finalD = d;
        break;
      }
      if (work > maxWork) {
        return null;
      }
    }
    if (finalD !== -1) break;
    // Save compact snapshot of v[offset - d .. offset + d] at d*d in the flat arena (only needed for d < effMaxD)
    if (d < effMaxD) {
      trace.set(v.subarray(offset - d, offset + d + 1), d * d);
    }
  }

  if (finalD === -1) return null;

  // Backtrack from (n, m) at step finalD down to (0, 0), collapsing diagonal snakes
  const ops = [];
  let x = n;
  let y = m;

  for (let d = finalD; d >= 1; d--) {
    const prevBase = (d - 1) * (d - 1);
    const prevOff = d - 1;
    const k = x - y;
    const prevK =
      k === -d || (k !== d && trace[prevBase + k - 1 + prevOff] < trace[prevBase + k + 1 + prevOff])
        ? k + 1
        : k - 1;
    const prevX = trace[prevBase + prevK + prevOff];
    const prevY = prevX - prevK;

    let diagLen = 0;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      diagLen++;
    }
    if (diagLen > 0) {
      ops.push({ type: "=", oldIdx: x, newIdx: y, len: diagLen });
    }
    if (x === prevX) {
      y--;
      ops.push({ type: "+", oldIdx: x, newIdx: y, len: 1 });
    } else {
      x--;
      ops.push({ type: "-", oldIdx: x, newIdx: y, len: 1 });
    }
  }

  if (x > 0 && y > 0) {
    const diagLen = Math.min(x, y);
    x -= diagLen;
    y -= diagLen;
    ops.push({ type: "=", oldIdx: x, newIdx: y, len: diagLen });
  }

  ops.reverse();
  return ops;
}

/** Order contiguous change runs (no `=` in between) with deletions `-` before insertions `+` */
function normalizeChangeRuns(ops) {
  const out = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i].type === "=") {
      out.push(ops[i]);
      i++;
      continue;
    }
    const dels = [];
    const ins = [];
    while (i < ops.length && ops[i].type !== "=") {
      if (ops[i].type === "-") dels.push(ops[i]);
      else ins.push(ops[i]);
      i++;
    }
    for (const op of dels) out.push(op);
    for (const op of ins) out.push(op);
  }
  return out;
}

function splitSliceLines(str, start, end) {
  const sub = str.slice(start, end);
  return (sub.indexOf("\r") !== -1 ? sub.replace(/\r\n/g, "\n") : sub).split("\n");
}

function countNewlinesBefore(str, limit) {
  let count = 0;
  let pos = str.indexOf("\n", 0);
  while (pos !== -1 && pos < limit) {
    count++;
    pos = str.indexOf("\n", pos + 1);
  }
  return count;
}

function extractTailContextLines(str, prefixEnd, maxLines) {
  if (maxLines <= 0 || prefixEnd <= 0) return [];
  // prefixEnd > 0 guarantees str[prefixEnd - 1] === "\n"
  const lines = [];
  let lineEnd = prefixEnd - 1; // index of '\n'
  for (let i = 0; i < maxLines; i++) {
    const prevNl = lineEnd > 0 ? str.lastIndexOf("\n", lineEnd - 1) : -1;
    const lineStart = prevNl + 1;
    const cleanEnd = lineEnd > lineStart && str.charCodeAt(lineEnd - 1) === 13 ? lineEnd - 1 : lineEnd;
    lines.push(str.slice(lineStart, cleanEnd));
    if (prevNl < 0) break;
    lineEnd = prevNl;
  }
  lines.reverse();
  return lines;
}

function extractHeadContextLines(str, sufStart, trimEnd, maxLines) {
  if (maxLines <= 0 || sufStart >= trimEnd) return [];
  const lines = [];
  let pos = sufStart;
  for (let i = 0; i < maxLines; i++) {
    const nl = str.indexOf("\n", pos);
    if (nl === -1 || nl >= trimEnd) {
      const cleanEnd = trimEnd > pos && str.charCodeAt(trimEnd - 1) === 13 ? trimEnd - 1 : trimEnd;
      lines.push(str.slice(pos, cleanEnd));
      break;
    }
    const cleanEnd = nl > pos && str.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
    lines.push(str.slice(pos, cleanEnd));
    pos = nl + 1;
    if (pos === trimEnd) {
      if (i + 1 < maxLines) lines.push("");
      break;
    }
    if (pos > trimEnd) break;
  }
  return lines;
}

function trimCommonRawLines(oldStr, newStr) {
  const lenA = oldStr.length;
  const lenB = newStr.length;
  let trimEndA = lenA;
  if (trimEndA > 0 && oldStr.charCodeAt(trimEndA - 1) === 10) {
    trimEndA--;
    if (trimEndA > 0 && oldStr.charCodeAt(trimEndA - 1) === 13) trimEndA--;
  }
  let trimEndB = lenB;
  if (trimEndB > 0 && newStr.charCodeAt(trimEndB - 1) === 10) {
    trimEndB--;
    if (trimEndB > 0 && newStr.charCodeAt(trimEndB - 1) === 13) trimEndB--;
  }

  // Delegate degenerate 0/1-line cases to canonical splitTextLines
  if (trimEndA === 0 || trimEndB === 0) {
    const oldLines = splitTextLines(oldStr);
    const newLines = splitTextLines(newStr);
    let prefixLen = 0;
    const minLen = Math.min(oldLines.length, newLines.length);
    while (prefixLen < minLen && oldLines[prefixLen] === newLines[prefixLen]) prefixLen++;
    if (prefixLen === oldLines.length && prefixLen === newLines.length) {
      return { identical: true };
    }
    let suffixLen = 0;
    const maxSuffix = Math.min(oldLines.length - prefixLen, newLines.length - prefixLen);
    while (
      suffixLen < maxSuffix &&
      oldLines[oldLines.length - 1 - suffixLen] === newLines[newLines.length - 1 - suffixLen]
    ) {
      suffixLen++;
    }
    return {
      identical: false,
      prefixLen,
      suffixLen,
      aMid: oldLines.slice(prefixLen, oldLines.length - suffixLen),
      bMid: newLines.slice(prefixLen, newLines.length - suffixLen),
      prefixCtx: oldLines.slice(0, prefixLen),
      suffixCtx: oldLines.slice(oldLines.length - suffixLen)
    };
  }

  const minTrim = trimEndA < trimEndB ? trimEndA : trimEndB;
  let p = 0;
  while (p < minTrim && oldStr.charCodeAt(p) === newStr.charCodeAt(p)) {
    p++;
  }
  if (p === trimEndA && p === trimEndB) {
    return { identical: true };
  }

  const prevNl = p > 0 ? oldStr.lastIndexOf("\n", p - 1) : -1;
  const prefixEnd = prevNl + 1;
  const prefixLen = prefixEnd > 0 ? countNewlinesBefore(oldStr, prefixEnd) : 0;

  const maxSuf = Math.min(trimEndA - prefixEnd, trimEndB - prefixEnd);
  let s = 0;
  while (s < maxSuf && oldStr.charCodeAt(trimEndA - 1 - s) === newStr.charCodeAt(trimEndB - 1 - s)) {
    s++;
  }

  let sufStartA = trimEndA - s;
  let sufStartB = trimEndB - s;
  if (s > 0) {
    const validA = sufStartA === 0 || oldStr.charCodeAt(sufStartA - 1) === 10;
    const validB = sufStartB === 0 || newStr.charCodeAt(sufStartB - 1) === 10;
    if (!validA || !validB) {
      const nl = oldStr.indexOf("\n", sufStartA);
      if (nl === -1 || nl >= trimEndA) {
        sufStartA = trimEndA;
        sufStartB = trimEndB;
        s = 0;
      } else {
        const adv = nl + 1 - sufStartA;
        sufStartA += adv;
        sufStartB += adv;
        s = trimEndA - sufStartA;
      }
    }
  }

  let aMid;
  if (sufStartA === prefixEnd) {
    aMid = [];
  } else if (s > 0) {
    let midEndA = sufStartA - 1; // strip '\n' preceding suffix
    if (midEndA > prefixEnd && oldStr.charCodeAt(midEndA - 1) === 13) midEndA--;
    aMid = splitSliceLines(oldStr, prefixEnd, midEndA);
  } else {
    aMid = splitSliceLines(oldStr, prefixEnd, trimEndA);
  }

  let bMid;
  if (sufStartB === prefixEnd) {
    bMid = [];
  } else if (s > 0) {
    let midEndB = sufStartB - 1; // strip '\n' preceding suffix
    if (midEndB > prefixEnd && newStr.charCodeAt(midEndB - 1) === 13) midEndB--;
    bMid = splitSliceLines(newStr, prefixEnd, midEndB);
  } else {
    bMid = splitSliceLines(newStr, prefixEnd, trimEndB);
  }

  // Strip any residual common lines at the very boundary (e.g. CRLF vs LF differences)
  let extraPref = 0;
  const minMid = Math.min(aMid.length, bMid.length);
  while (extraPref < minMid && aMid[extraPref] === bMid[extraPref]) {
    extraPref++;
  }
  let extraSuf = 0;
  const maxExtraSuf = Math.min(aMid.length - extraPref, bMid.length - extraPref);
  while (
    extraSuf < maxExtraSuf &&
    aMid[aMid.length - 1 - extraSuf] === bMid[bMid.length - 1 - extraSuf]
  ) {
    extraSuf++;
  }

  if (extraPref > 0 || extraSuf > 0) {
    // Rare CRLF-vs-LF mismatch path: keep canonical behavior cleanly
    const oldLines = splitTextLines(oldStr);
    const newLines = splitTextLines(newStr);
    let plen = 0;
    const mlen = Math.min(oldLines.length, newLines.length);
    while (plen < mlen && oldLines[plen] === newLines[plen]) plen++;
    if (plen === oldLines.length && plen === newLines.length) {
      return { identical: true };
    }
    let slen = 0;
    const msuf = Math.min(oldLines.length - plen, newLines.length - plen);
    while (
      slen < msuf &&
      oldLines[oldLines.length - 1 - slen] === newLines[newLines.length - 1 - slen]
    ) {
      slen++;
    }
    return {
      identical: false,
      prefixLen: plen,
      suffixLen: slen,
      aMid: oldLines.slice(plen, oldLines.length - slen),
      bMid: newLines.slice(plen, newLines.length - slen),
      prefixCtx: oldLines.slice(0, plen),
      suffixCtx: oldLines.slice(oldLines.length - slen)
    };
  }

  return {
    identical: false,
    prefixLen,
    suffixLen: s > 0 ? -1 : 0, // resolved lazily via extractHeadContextLines
    prefixEnd,
    sufStartA,
    trimEndA,
    aMid,
    bMid,
    oldStr
  };
}

/**
 * Compute a bounded line-level Unified Diff between `oldText` and `newText`.
 *
 * @param {string} oldText
 * @param {string} newText
 * @param {object} [options]
 * @param {string} [options.fileLabel=""] - Optional file path/name for `--- a/...` / `+++ b/...` headers
 * @param {number} [options.startLine=1] - 1-based starting line number of the compared slice
 * @param {number} [options.contextLines=3] - Number of unchanged context lines around each change
 * @param {number} [options.maxDiffBytes=6500] - Maximum UTF-8 byte budget for returned diff text
 */
export function computeUnifiedDiff(
  oldText,
  newText,
  {
    fileLabel = "",
    startLine = 1,
    contextLines = DEFAULT_CONTEXT_LINES,
    maxDiffBytes = DEFAULT_MAX_DIFF_BYTES
  } = {}
) {
  const baseLine = Number.isFinite(startLine) && startLine >= 1 ? Math.floor(startLine) : 1;
  const ctxLines = Number.isFinite(contextLines) && contextLines >= 0 ? Math.floor(contextLines) : DEFAULT_CONTEXT_LINES;
  const byteCap =
    maxDiffBytes === Infinity || maxDiffBytes === null
      ? Infinity
      : Number.isFinite(maxDiffBytes) && maxDiffBytes > 0
        ? Math.floor(maxDiffBytes)
        : DEFAULT_MAX_DIFF_BYTES;

  if (oldText === newText) {
    return {
      changed: false,
      diff: "",
      diffBytes: 0,
      fullDiffBytes: 0,
      addedLines: 0,
      removedLines: 0,
      hunkCount: 0,
      truncated: false,
      fallback: false
    };
  }

  const oldStr = oldText === null || oldText === undefined ? "" : String(oldText);
  const newStr = newText === null || newText === undefined ? "" : String(newText);
  const trimmed = trimCommonRawLines(oldStr, newStr);
  if (trimmed.identical) {
    return {
      changed: false,
      diff: "",
      diffBytes: 0,
      fullDiffBytes: 0,
      addedLines: 0,
      removedLines: 0,
      hunkCount: 0,
      truncated: false,
      fallback: false
    };
  }

  const { prefixLen, aMid, bMid } = trimmed;
  const prefixCtxLines = trimmed.prefixCtx
    ? trimmed.prefixCtx.slice(Math.max(0, trimmed.prefixCtx.length - ctxLines))
    : extractTailContextLines(trimmed.oldStr, trimmed.prefixEnd, ctxLines);
  const suffixCtxLines = trimmed.suffixCtx
    ? trimmed.suffixCtx.slice(0, ctxLines)
    : extractHeadContextLines(trimmed.oldStr, trimmed.sufStartA, trimmed.trimEndA, ctxLines);

  const prefixCtxStart = prefixLen - prefixCtxLines.length;
  const suffixBaseOld = prefixLen + aMid.length;
  const suffixBaseNew = prefixLen + bMid.length;

  // 2. Myers diff on the trimmed middle window with bounded edit-distance & work guards
  const totalMid = aMid.length + bMid.length;
  const maxD = totalMid > 2000 ? Math.min(totalMid, 256) : Math.min(totalMid, 512);
  const maxWork = 400000;

  let midOps = myersDiff(aMid, bMid, maxD, maxWork);
  let fallback = false;
  if (midOps === null) {
    fallback = true;
    midOps = [];
    for (let i = 0; i < aMid.length; i++) {
      midOps.push({ type: "-", oldIdx: i, newIdx: 0, len: 1 });
    }
    for (let j = 0; j < bMid.length; j++) {
      midOps.push({ type: "+", oldIdx: aMid.length, newIdx: j, len: 1 });
    }
  } else {
    midOps = normalizeChangeRuns(midOps);
  }

  // 3. Build compact segment stream (shifted by prefixLen) and count changes
  const segments = [];
  if (prefixCtxLines.length > 0) {
    segments.push({
      type: "=",
      oldIdx: prefixCtxStart,
      newIdx: prefixCtxStart,
      len: prefixCtxLines.length
    });
  }
  let addedLines = 0;
  let removedLines = 0;
  for (let i = 0; i < midOps.length; i++) {
    const op = midOps[i];
    if (op.type === "-") removedLines++;
    else if (op.type === "+") addedLines++;
    segments.push({
      type: op.type,
      oldIdx: op.oldIdx + prefixLen,
      newIdx: op.newIdx + prefixLen,
      len: op.len
    });
  }
  if (suffixCtxLines.length > 0) {
    segments.push({
      type: "=",
      oldIdx: suffixBaseOld,
      newIdx: suffixBaseNew,
      len: suffixCtxLines.length
    });
  }

  if (addedLines === 0 && removedLines === 0) {
    return {
      changed: false,
      diff: "",
      diffBytes: 0,
      fullDiffBytes: 0,
      addedLines: 0,
      removedLines: 0,
      hunkCount: 0,
      truncated: false,
      fallback
    };
  }

  // 4. Group changes into standard unified diff hunks without exploding '=' runs
  const hunks = [];
  let curHunk = null;
  let lastChangeSegIdx = -1;
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i].type !== "=") {
      lastChangeSegIdx = i;
      break;
    }
  }

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.type === "=") {
      if (!curHunk) continue;
      if (i > lastChangeSegIdx || seg.len > 2 * ctxLines) {
        const trail = Math.min(ctxLines, seg.len);
        if (trail > 0) {
          if (curHunk.firstOldIdx === -1) curHunk.firstOldIdx = seg.oldIdx;
          if (curHunk.firstNewIdx === -1) curHunk.firstNewIdx = seg.newIdx;
          curHunk.items.push({ type: "=", oldIdx: seg.oldIdx, newIdx: seg.newIdx, len: trail });
          curHunk.oldCount += trail;
          curHunk.newCount += trail;
        }
        hunks.push(curHunk);
        curHunk = null;
      } else {
        if (curHunk.firstOldIdx === -1) curHunk.firstOldIdx = seg.oldIdx;
        if (curHunk.firstNewIdx === -1) curHunk.firstNewIdx = seg.newIdx;
        curHunk.items.push(seg);
        curHunk.oldCount += seg.len;
        curHunk.newCount += seg.len;
      }
      continue;
    }

    if (!curHunk) {
      curHunk = {
        items: [],
        oldCount: 0,
        newCount: 0,
        firstOldIdx: -1,
        firstNewIdx: -1,
        prevOld: seg.oldIdx,
        prevNew: seg.newIdx
      };
      if (i > 0 && segments[i - 1].type === "=") {
        const prevEq = segments[i - 1];
        const lead = Math.min(ctxLines, prevEq.len);
        if (lead > 0) {
          const startOld = prevEq.oldIdx + prevEq.len - lead;
          const startNew = prevEq.newIdx + prevEq.len - lead;
          curHunk.items.push({ type: "=", oldIdx: startOld, newIdx: startNew, len: lead });
          curHunk.firstOldIdx = startOld;
          curHunk.firstNewIdx = startNew;
          curHunk.oldCount += lead;
          curHunk.newCount += lead;
          curHunk.prevOld = startOld;
          curHunk.prevNew = startNew;
        }
      }
    }

    curHunk.items.push(seg);
    if (seg.type === "-") {
      if (curHunk.firstOldIdx === -1) curHunk.firstOldIdx = seg.oldIdx;
      curHunk.oldCount++;
    } else {
      if (curHunk.firstNewIdx === -1) curHunk.firstNewIdx = seg.newIdx;
      curHunk.newCount++;
    }
  }
  if (curHunk) {
    hunks.push(curHunk);
  }

  const getOldLine = (idx) => {
    if (idx < prefixLen) return prefixCtxLines[idx - prefixCtxStart];
    const midIdx = idx - prefixLen;
    if (midIdx < aMid.length) return aMid[midIdx];
    return suffixCtxLines[midIdx - aMid.length];
  };
  const getNewLine = (idx) => {
    if (idx < prefixLen) return prefixCtxLines[idx - prefixCtxStart];
    const midIdx = idx - prefixLen;
    if (midIdx < bMid.length) return bMid[midIdx];
    return suffixCtxLines[midIdx - bMid.length];
  };

  // 5. Render unified diff lines with strict UTF-8 byte budget tracking
  const outLines = [];
  let fullDiffBytes = 0;
  let usedBytes = 0;
  let truncated = false;

  const pushLine = (line) => {
    const lineBytes = Buffer.byteLength(line, "utf8") + (fullDiffBytes > 0 ? 1 : 0);
    fullDiffBytes += lineBytes;
    if (truncated) return;
    if (usedBytes + lineBytes > byteCap) {
      truncated = true;
      return;
    }
    outLines.push(line);
    usedBytes += lineBytes;
  };

  const cleanLabel = typeof fileLabel === "string" ? fileLabel.trim().replace(/\\/g, "/") : "";
  if (cleanLabel) {
    pushLine(`--- a/${cleanLabel}`);
    pushLine(`+++ b/${cleanLabel}`);
  }

  for (const hunk of hunks) {
    const oldStart = hunk.oldCount > 0 ? baseLine + hunk.firstOldIdx : baseLine + hunk.prevOld - 1;
    const newStart = hunk.newCount > 0 ? baseLine + hunk.firstNewIdx : baseLine + hunk.prevNew - 1;

    pushLine(`@@ -${oldStart},${hunk.oldCount} +${newStart},${hunk.newCount} @@`);

    for (const item of hunk.items) {
      if (item.type === "=") {
        for (let k = 0; k < item.len; k++) {
          pushLine(` ${getOldLine(item.oldIdx + k)}`);
        }
      } else if (item.type === "-") {
        pushLine(`-${getOldLine(item.oldIdx)}`);
      } else {
        pushLine(`+${getNewLine(item.newIdx)}`);
      }
    }
  }

  let diff = outLines.join("\n");
  if (truncated && Number.isFinite(byteCap)) {
    const noticeText = "... [diff truncated]";
    const noticeWithNl = `\n${noticeText}`;
    const noticeWithNlBytes = Buffer.byteLength(noticeWithNl, "utf8");
    if (diff.length > 0 && byteCap > noticeWithNlBytes + 16) {
      diff = truncateUtf8Safe(diff, byteCap - noticeWithNlBytes) + noticeWithNl;
    } else if (diff.length === 0 && byteCap >= Buffer.byteLength(noticeText, "utf8")) {
      diff = noticeText;
    } else {
      diff = truncateUtf8Safe(diff, byteCap);
    }
  } else if (Number.isFinite(byteCap) && Buffer.byteLength(diff, "utf8") > byteCap) {
    truncated = true;
    diff = truncateUtf8Safe(diff, byteCap);
  }

  const diffBytes = Buffer.byteLength(diff, "utf8");

  return {
    changed: true,
    diff,
    diffBytes,
    fullDiffBytes,
    addedLines,
    removedLines,
    hunkCount: hunks.length,
    truncated,
    fallback
  };
}
