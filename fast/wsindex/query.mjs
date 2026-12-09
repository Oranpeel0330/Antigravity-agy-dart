import { isAscii, isUtf8 } from "node:buffer";
import path from "node:path";
import { buildLineTable, lineOfOffset, lineSpan, rgLineCount } from "../../context/lib/line-table.js";
import { isSafeRegex } from "../../context/lib/regex-safety.js";
import { detectSensitiveFile } from "../../context/lib/security.js";
import {
  chooseCountedFiles,
  compareFuzzyMatches,
  createNodeMatchAccumulator,
  fuzzyQueryTokens,
  fuzzyScorePath,
  shapeChosenMatches
} from "../search-shape.mjs";
import {
  F_LOSSY,
  F_OPAQUE_EARLY,
  F_OPAQUE_LATE,
  F_OVERSIZE,
  F_UNINDEXED_NONTEXT,
  F_UTF16,
  KELVIN_BYTES,
  LONG_S_BYTES,
  hasUtf16Bom,
  hasUtf8Bom,
  normalizeRel
} from "./codec.mjs";
import { lineNeedsRipgrep, translateRgRegex } from "./rg-dialect.mjs";

const SEARCH_LINE_CHARS = 240;
const MAX_WALK_DEPTH = 32;
const MAX_RG_EVENT_BYTES = 1024 * 1024;
const MAX_RG_PATH_BYTES = 1024 * 1024;
const MAX_SHORT_RG_SCAN_FILES = 256;
const DELEGATE = Symbol("delegate");
const CASE_INSENSITIVE_FS = process.platform === "win32";
const NON_TEXT_MASK = F_OPAQUE_EARLY | F_OPAQUE_LATE | F_LOSSY | F_UTF16 | F_UNINDEXED_NONTEXT;

function basenameOfRel(rel) {
  const slash = rel.lastIndexOf("/");
  return slash === -1 ? rel : rel.slice(slash + 1);
}

export function resolveSearchDir(ws, searchRootAbs) {
  if (searchRootAbs === ws.root) return ws.dirs.get("") ?? null;
  if (!searchRootAbs.startsWith(ws.rootPrefix)) return null;
  const rel = normalizeRel(searchRootAbs.slice(ws.rootPrefix.length));
  const key = CASE_INSENSITIVE_FS ? rel.toLowerCase() : rel;
  const dir = ws.dirs.get(key);
  return dir && dir.rel === rel ? dir : null;
}

export function sensitiveInfo(rec) {
  const abs = typeof rec === "string" ? rec : rec?.abs;
  if (!abs) return null;
  if (typeof rec === "object" && rec.sens !== undefined) return rec.sens;
  const hit = detectSensitiveFile(abs);
  const info = hit.sensitive ? hit : null;
  if (typeof rec === "object") rec.sens = info;
  return info;
}

// Keep workspace RAM at 0 B for raw file content; read_slices uses fast/mcp-server.mjs's
// SLICE_LINES_CACHE + OUTLINE_SYMBOL_CACHE + OS page cache directly.
export function textFileAt() {
  return null;
}

export function readLineRange(rec, start, end) {
  if (!rec?.buf || !rec?.table) return [];
  const firstSpan = lineSpan(rec.buf, rec.table, start);
  const lastSpan = lineSpan(rec.buf, rec.table, end);
  if (!firstSpan || !lastSpan) return [];
  const chunk = lastSpan[1] > firstSpan[0] ? rec.buf.utf8Slice(firstSpan[0], lastSpan[1]) : "";
  const lines = [];
  let pos = 0;
  for (let ln = start; ln <= end; ln++) {
    const nl = chunk.indexOf("\n", pos);
    let lineEnd = nl === -1 ? chunk.length : nl;
    if (lineEnd > pos && chunk.charCodeAt(lineEnd - 1) === 13) lineEnd -= 1;
    lines.push(chunk.slice(pos, lineEnd));
    pos = nl === -1 ? chunk.length : nl + 1;
  }
  return lines;
}

function walkVisible(ws, depth, blockDepth, rel, dir) {
  return blockDepth <= dir.depth && depth - dir.depth <= MAX_WALK_DEPTH && !ws.isIgnoredRel(rel);
}

function forEachDirFile(ws, dir, fn) {
  const idx = ws.index;
  if (!idx) return;
  const [lo, hi] = idx.rangeForPrefix(dir.rel);
  const added = idx.sortedAddedRels(dir.rel);
  let ai = 0;
  for (let fid = lo; fid < hi; fid++) {
    if (idx.deletedFids.has(fid)) continue;
    const rel = idx.relPathOf(fid);
    while (added && ai < added.length && added[ai] < rel) {
      const addRel = added[ai++];
      const meta = idx.addedMeta.get(addRel);
      if (meta && fn(addRel, meta.depth, meta.blockDepth) === false) return;
    }
    if (fn(rel, idx.fileDepth[fid], idx.fileBlockDepth[fid]) === false) return;
  }
  while (added && ai < added.length) {
    const addRel = added[ai++];
    const meta = idx.addedMeta.get(addRel);
    if (meta && fn(addRel, meta.depth, meta.blockDepth) === false) return;
  }
}

export function walkMatches(ws, dir, test, limit, suffixBytes = null) {
  const idx = ws.index;
  if (!idx) return null;
  const prefixLen = dir.rel ? dir.rel.length + 1 : 0;
  const out = [];
  let aborted = false;

  if (suffixBytes && suffixBytes.length > 0) {
    const [lo, hi] = idx.rangeForPrefix(dir.rel);
    const added = idx.sortedAddedRels(dir.rel);
    const pathBytes = idx.pathBytes;
    const pathOffs = idx.pathOffs;
    const sLen = suffixBytes.length;
    let ai = 0;
    const checkAdded = (addRel) => {
      const meta = idx.addedMeta.get(addRel);
      if (!meta || !walkVisible(ws, meta.depth, meta.blockDepth, addRel, dir)) return true;
      const subRel = prefixLen ? addRel.slice(prefixLen) : addRel;
      if (!test(subRel, basenameOfRel(addRel))) return true;
      out.push(subRel);
      if (out.length >= limit) {
        aborted = true;
        return false;
      }
      return true;
    };

    for (let fid = lo; fid < hi; fid++) {
      if (idx.deletedFids.has(fid)) continue;
      const start = pathOffs[fid];
      const end = pathOffs[fid + 1];
      let suffixMatch = end - start >= sLen;
      if (suffixMatch) {
        for (let k = 0; k < sLen; k++) {
          if (pathBytes[end - sLen + k] !== suffixBytes[k]) {
            suffixMatch = false;
            break;
          }
        }
      }
      if (!suffixMatch && (!added || ai >= added.length)) continue;
      const rel = pathBytes.toString("utf8", start, end);
      while (added && ai < added.length && added[ai] < rel) {
        if (!checkAdded(added[ai++])) return null;
      }
      if (!suffixMatch) continue;
      if (!walkVisible(ws, idx.fileDepth[fid], idx.fileBlockDepth[fid], rel, dir)) continue;
      const subRel = prefixLen ? rel.slice(prefixLen) : rel;
      if (!test(subRel, basenameOfRel(rel))) continue;
      out.push(subRel);
      if (out.length >= limit) return null;
    }
    while (added && ai < added.length) {
      if (!checkAdded(added[ai++])) return null;
    }
    return aborted ? null : out;
  }

  forEachDirFile(ws, dir, (rel, depth, blockDepth) => {
    if (!walkVisible(ws, depth, blockDepth, rel, dir)) return true;
    const subRel = prefixLen ? rel.slice(prefixLen) : rel;
    if (!test(subRel, basenameOfRel(rel))) return true;
    out.push(subRel);
    if (out.length >= limit) {
      aborted = true;
      return false;
    }
    return true;
  });
  return aborted ? null : out;
}

export function recogniseGlob(_ws, normalized) {
  if (!normalized || /[?[\]{}]/.test(normalized)) return null;
  const segs = normalized.split("/");
  const last = segs.pop();
  if (!last) return null;
  const star = last.indexOf("*");
  if (star > 0 || (star === 0 && last.indexOf("*", 1) !== -1)) return null;
  let deep = false;
  if (segs.length > 0 && segs[segs.length - 1] === "**") {
    deep = true;
    segs.pop();
  }
  if (segs.some((s) => s === "" || s === "." || s === ".." || s.includes("*"))) return null;
  const hasSlash = normalized.includes("/");
  const prefix = segs.length > 0 ? `${segs.join("/")}/` : "";
  const suffix = star === 0 ? last.slice(1) : null;
  const nameOk = suffix === null ? (name) => name === last : (name) => name.endsWith(suffix);
  const test = !hasSlash
    ? (_rel, name) => nameOk(name)
    : deep
      ? (rel, name) => rel.startsWith(prefix) && nameOk(name)
      : (rel, name) => rel.length - name.length === prefix.length && rel.startsWith(prefix) && nameOk(name);
  const tail = suffix ?? last;
  const suffixBytes = tail.length > 0 ? Buffer.from(tail, "utf8") : null;
  return { test, candidates: suffixBytes };
}

function charMask(text) {
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 97 && c <= 122) lo |= 1 << (c - 97);
    else if (c >= 48 && c <= 57) hi |= 1 << (c - 48);
  }
  return [lo, hi];
}

export function fuzzyMatches(ws, dir, pattern, matchesType, maxResults, limit) {
  let needLo = 0;
  let needHi = 0;
  for (const token of fuzzyQueryTokens(pattern)) {
    const [lo, hi] = charMask(token.toLowerCase());
    needLo |= lo;
    needHi |= hi;
  }
  const scored = [];
  let seen = 0;
  let aborted = false;
  forEachDirFile(ws, dir, (rel, depth, blockDepth) => {
    if (!walkVisible(ws, depth, blockDepth, rel, dir)) return true;
    const name = basenameOfRel(rel);
    if (matchesType && !matchesType(name)) return true;
    if (++seen >= limit) {
      aborted = true;
      return false;
    }
    const [maskLo, maskHi] = charMask(rel.toLowerCase());
    if ((needLo & ~maskLo) !== 0 || (needHi & ~maskHi) !== 0) return true;
    const score = fuzzyScorePath(pattern, rel);
    if (score >= 0) scored.push({ path: rel, score });
    return true;
  });
  if (aborted) return null;
  scored.sort(compareFuzzyMatches);
  return { matches: scored.slice(0, maxResults), totalMatched: scored.length };
}

function indexOfAsciiFold(buf, lowerNeedle, from, end = buf.length) {
  const nLen = lowerNeedle.length;
  const limit = end - nLen;
  if (nLen === 0 || from > limit) return -1;
  let anchorOff = -1;
  let anchorByte = -1;
  for (let k = 0; k < nLen; k++) {
    const b = lowerNeedle[k];
    if (b < 97 || b > 122) {
      if (b !== 32 && b !== 9 && b !== 95) {
        anchorOff = k;
        anchorByte = b;
        break;
      }
      if (anchorOff === -1) {
        anchorOff = k;
        anchorByte = b;
      }
    }
  }
  if (anchorOff !== -1) {
    let searchFrom = from + anchorOff;
    for (;;) {
      const pos = buf.indexOf(anchorByte, searchFrom);
      if (pos === -1 || pos >= end) return -1;
      const start = pos - anchorOff;
      if (start > limit) return -1;
      let ok = true;
      for (let k = 0; k < nLen; k++) {
        if (k === anchorOff) continue;
        let ck = buf[start + k];
        if (ck >= 65 && ck <= 90) ck += 32;
        if (ck !== lowerNeedle[k]) {
          ok = false;
          break;
        }
      }
      if (ok) return start;
      searchFrom = pos + 1;
    }
  }
  const b0 = lowerNeedle[0];
  const b0Alt = b0 - 32;
  let pLo = buf.indexOf(b0, from);
  let pHi = buf.indexOf(b0Alt, from);
  for (;;) {
    let i;
    let hitLo;
    if (pLo === -1 || pLo >= end) {
      if (pHi === -1 || pHi >= end) return -1;
      i = pHi;
      hitLo = false;
    } else if (pHi === -1 || pHi >= end || pLo < pHi) {
      i = pLo;
      hitLo = true;
    } else {
      i = pHi;
      hitLo = false;
    }
    if (i > limit) return -1;
    let ok = true;
    for (let k = 1; k < nLen; k++) {
      let ck = buf[i + k];
      if (ck >= 65 && ck <= 90) ck += 32;
      if (ck !== lowerNeedle[k]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
    if (hitLo) pLo = buf.indexOf(b0, i + 1);
    else pHi = buf.indexOf(b0Alt, i + 1);
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function bufferMayContainNeedle(slice, needleBuf, lowerNeedleBuf, ignoreCase) {
  if (!ignoreCase) return slice.indexOf(needleBuf) !== -1;
  return indexOfAsciiFold(slice, lowerNeedleBuf, 0, slice.length) !== -1;
}

export function searchLines(ws, req) {
  try {
    return searchLinesUnchecked(ws, req);
  } catch (err) {
    if (err === DELEGATE) return null;
    throw err;
  }
}

function searchLinesUnchecked(ws, req) {
  const idx = ws.index;
  if (!idx) return null;
  const { pattern, ignoreCase, usesRg, dir } = req;
  if (/[\n\r\0\ufeff\ufffd]/.test(pattern) || !pattern.isWellFormed()) return null;
  if (req.glob && (req.glob.startsWith(".") || req.glob.includes("/."))) return null;
  if (ignoreCase) {
    if (req.type === "regex" || /[^\x00-\x7f]/.test(pattern)) return null;
    if (usesRg && idx.foldHazardCount > 0 && /[ks]/i.test(pattern)) return null;
  }
  if (dir.rel && ws.ignore.hasRules && ws.ignore.isIgnored(dir.rel, true)) {
    return { files: [], totalMatches: 0, truncated: false };
  }

  let literals;
  let regex = null;
  let uses = null;
  if (req.type === "text") {
    literals = [{ text: pattern, closedLeft: false, closedRight: false }];
    if (!usesRg || ignoreCase) regex = new RegExp(escapeRegExp(pattern), ignoreCase ? "i" : "");
  } else {
    if (!usesRg) return null;
    if (!isSafeRegex(pattern, "u")) return null;
    const translated = translateRgRegex(pattern);
    if (!translated || translated.literals.length === 0) return null;
    if (!isSafeRegex(translated.source, "u")) return null;
    literals = translated.literals;
    regex = new RegExp(translated.source, "u");
    uses = translated.uses;
  }

  const literalTexts = literals.map((l) => l.text);
  const literalBytes = literalTexts.map((t) => Buffer.from(t, "utf8"));
  const needlesLower = ignoreCase ? literalBytes.map((b) => Buffer.from(b.latin1Slice().toLowerCase(), "latin1")) : null;
  let longest = 0;
  for (let i = 1; i < literalBytes.length; i++) {
    if (literalBytes[i].length > literalBytes[longest].length) longest = i;
  }
  const longestBuf = literalBytes[longest];
  const longestLowerBuf = ignoreCase ? needlesLower[longest] : null;

  const prefix = dir.rel ? `${dir.rel}/` : "";
  let scope = null;
  let inScopeFid;
  let inScopeAdded;
  if (usesRg) {
    if (idx.utf16Fids.length > 0) return null;
    const spec = ws.rgOracle.scopeSpec(req.searchRootAbs, req.typeGlobs, req.glob);
    scope = ws.rgOracle.rgScope(spec.key, spec.args, req.searchRootAbs, null, spec.needsRootCwd);
    if (!scope) return null;
    const bits = scope.bits;
    const addedSet = scope.added;
    inScopeFid = (fid) => (bits[fid >>> 5] & (1 << (fid & 31))) !== 0;
    inScopeAdded = (rel) => Boolean(addedSet && addedSet.has(rel));
  } else {
    if (idx.liveFileCount() >= 8000) {
      let walked = 0;
      let overflowed = false;
      forEachDirFile(ws, dir, (rel, depth, blockDepth) => {
        if (!walkVisible(ws, depth, blockDepth, rel, dir)) return true;
        if (req.nodeFileFilter && !req.nodeFileFilter(prefix ? rel.slice(prefix.length) : rel)) return true;
        if (++walked >= 8000) {
          overflowed = true;
          return false;
        }
        return true;
      });
      if (overflowed) return null;
    }
    inScopeFid = (fid, rel) =>
      (!prefix || rel.startsWith(prefix)) &&
      walkVisible(ws, idx.fileDepth[fid], idx.fileBlockDepth[fid], rel, dir) &&
      (!req.nodeFileFilter || req.nodeFileFilter(prefix ? rel.slice(prefix.length) : rel));
    inScopeAdded = (rel) => {
      const meta = idx.addedMeta.get(rel);
      if (!meta) return false;
      return (
        (!prefix || rel.startsWith(prefix)) &&
        walkVisible(ws, meta.depth, meta.blockDepth, rel, dir) &&
        (!req.nodeFileFilter || req.nodeFileFilter(prefix ? rel.slice(prefix.length) : rel))
      );
    };
  }

  const reported = (rel, absPath, name) =>
    (!usesRg || !req.matchesType || req.matchesType(name)) &&
    !(req.denySensitive && detectSensitiveFile(absPath).sensitive) &&
    (!usesRg || !ws.isIgnoredRel(rel));

  const cand = idx.lookupCandidates(literalTexts, { ignoreCase });
  if (cand.all && usesRg && scope.count > MAX_SHORT_RG_SCAN_FILES) return null;

  // Build ordered list of candidate entries { fid, rel, absPath } for verification.
  const entries = [];
  const added = cand.added;
  let ai = 0;
  const pushAddedBefore = (boundRel) => {
    while (added && ai < added.length && (boundRel === null || added[ai] < boundRel)) {
      const addRel = added[ai++];
      if (!inScopeAdded(addRel)) continue;
      const absPath = ws.rootPrefix + (path.sep === "/" ? addRel : addRel.replace(/\//g, path.sep));
      if (!reported(addRel, absPath, basenameOfRel(addRel))) continue;
      entries.push({ fid: -1, rel: addRel, absPath });
    }
  };

  if (cand.all) {
    const [lo, hi] = idx.rangeForPrefix(dir.rel);
    for (let fid = lo; fid < hi; fid++) {
      if (idx.deletedFids.has(fid)) continue;
      const rel = idx.relPathOf(fid);
      pushAddedBefore(rel);
      if (!inScopeFid(fid, rel)) continue;
      const absPath = ws.rootPrefix + (path.sep === "/" ? rel : rel.replace(/\//g, path.sep));
      if (!reported(rel, absPath, basenameOfRel(rel))) continue;
      entries.push({ fid, rel, absPath });
    }
    pushAddedBefore(null);
  } else {
    const fids = cand.fids;
    const len = cand.len;
    for (let i = 0; i < len; i++) {
      const fid = fids[i];
      if (idx.deletedFids.has(fid)) continue;
      const rel = idx.relPathOf(fid);
      pushAddedBefore(rel);
      if (!inScopeFid(fid, rel)) continue;
      const absPath = ws.rootPrefix + (path.sep === "/" ? rel : rel.replace(/\//g, path.sep));
      if (!reported(rel, absPath, basenameOfRel(rel))) continue;
      entries.push({ fid, rel, absPath });
    }
    pushAddedBefore(null);
  }

  // Pre-check non-text candidate files so a binary/lossy/UTF-16 match anywhere in scope delegates cleanly.
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.fid < 0 || idx.dirtyFids.has(e.fid)) continue;
    const fl = idx.fileFlags[e.fid];
    if ((fl & NON_TEXT_MASK) === 0) continue;
    if (!usesRg && (fl & F_OPAQUE_EARLY) !== 0) continue;
    if ((fl & (F_UTF16 | F_UNINDEXED_NONTEXT)) !== 0) return null;
    const loaded = idx.readCandidate(e.absPath);
    if (!loaded) return null;
    const slice = loaded.buf.subarray(0, loaded.len);
    if (bufferMayContainNeedle(slice, longestBuf, longestLowerBuf, ignoreCase)) return null;
  }

  const checkFoldHazard = usesRg && ignoreCase && /[ks]/i.test(pattern);

  const loadAndConfirm = (entry, cap) => {
    if (entry.fid >= 0 && !idx.dirtyFids.has(entry.fid)) {
      const fl = idx.fileFlags[entry.fid];
      if ((fl & F_OVERSIZE) !== 0) return null;
      if ((fl & NON_TEXT_MASK) !== 0) return null;
    }
    const loaded = idx.readCandidate(entry.absPath);
    if (!loaded) return null;
    const slice = loaded.buf.subarray(0, loaded.len);
    if (hasUtf16Bom(slice, loaded.len)) {
      if (usesRg) throw DELEGATE;
      return null;
    }
    const firstNul = slice.indexOf(0);
    if (firstNul !== -1) {
      if (!usesRg && firstNul < 8192) return null;
      if (bufferMayContainNeedle(slice, longestBuf, longestLowerBuf, ignoreCase)) throw DELEGATE;
      return null;
    }
    const ascii = isAscii(slice);
    if (!ascii) {
      if (!isUtf8(slice)) {
        if (bufferMayContainNeedle(slice, longestBuf, longestLowerBuf, ignoreCase)) throw DELEGATE;
        return null;
      }
      if (checkFoldHazard && (slice.includes(KELVIN_BYTES) || slice.includes(LONG_S_BYTES))) {
        throw DELEGATE;
      }
    }
    const bomLen = hasUtf8Bom(slice, loaded.len) ? 3 : 0;
    let pos = ignoreCase
      ? indexOfAsciiFold(slice, longestLowerBuf, bomLen, loaded.len)
      : slice.indexOf(longestBuf, bomLen);
    if (pos === -1) return null;

    const table = buildLineTable(slice);
    const lineStarts = table.starts;
    const lines = [];
    const starts = [];
    const ends = [];

    while (pos !== -1) {
      const line = lineOfOffset(table, pos);
      let from = lineStarts[line - 1];
      let to = lineStarts[line] - 1;
      if (line < table.count && to > from && slice[to - 1] === 13) to -= 1;
      const rawFrom = from;
      if (line === 1 && bomLen) from = bomLen;

      let all = true;
      for (let ni = 0; ni < literalBytes.length; ni++) {
        if (ni === longest) continue;
        if (!ignoreCase) {
          const nb = literalBytes[ni];
          const at = slice.indexOf(nb, from);
          if (at === -1 || at + nb.length > to) {
            all = false;
            break;
          }
        } else {
          if (indexOfAsciiFold(slice, needlesLower[ni], from, to) === -1) {
            all = false;
            break;
          }
        }
      }

      if (all) {
        let start = -1;
        let end = -1;
        if (regex) {
          const text = slice.toString("utf8", usesRg && line === 1 ? from : rawFrom, to);
          if (uses && lineNeedsRipgrep(text, uses)) throw DELEGATE;
          const hit = regex.exec(text);
          if (!hit) {
            if (req.type === "text") throw DELEGATE;
            all = false;
          } else {
            start = hit.index;
            end = hit.index + hit[0].length;
          }
        }
        if (all) {
          lines.push(line);
          starts.push(start);
          ends.push(end);
          if (lines.length >= cap) break;
        }
      }

      if (line >= table.count) break;
      const nextFrom = lineStarts[line];
      pos = ignoreCase
        ? indexOfAsciiFold(slice, longestLowerBuf, nextFrom, loaded.len)
        : slice.indexOf(longestBuf, nextFrom);
    }

    if (lines.length === 0) return null;
    return { slice, table, bomLen, lines, starts, ends };
  };

  const lineString = (slice, table, bomLen, line) => {
    const span = lineSpan(slice, table, line);
    if (!span) return "";
    return slice.toString("utf8", usesRg && line === 1 ? Math.max(span[0], bomLen) : span[0], span[1]);
  };

  const spanOf = (found, i, text) => {
    if (found.starts[i] !== -1) return [found.starts[i], found.ends[i]];
    const at = text.indexOf(pattern);
    return [at, at + pattern.length];
  };

  const maxResults = req.maxResults;
  const summary = req.outputMode === "count" || req.outputMode === "files_with_matches";
  const perFileCap = Math.min(maxResults, 50);

  if (!usesRg) {
    const acc = createNodeMatchAccumulator({ maxResults, summary, contextLines: req.contextLines });
    const cap = req.outputMode === "files_with_matches" ? 1 : summary ? Infinity : perFileCap + 1;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const found = loadAndConfirm(entry, cap);
      if (!found) continue;
      const matchedLines = [];
      if (!summary) {
        const keep = Math.min(found.lines.length, perFileCap);
        for (let k = 0; k < keep; k++) {
          matchedLines.push({ lineIndex: found.lines[k] - 1, matchStart: found.starts[k], matchEnd: found.ends[k] });
        }
      }
      const stop = acc.add({
        relFile: entry.rel,
        lineCount: rgLineCount(found.slice, found.table),
        lineAt: (lineIdx) => lineString(found.slice, found.table, found.bomLen, lineIdx + 1),
        matchedLines,
        count: found.lines.length,
        fileTruncated: !summary && found.lines.length > perFileCap
      });
      if (stop) break;
    }
    const { files, totalMatches, truncated, anyFileTruncated } = acc.state;
    return { files, totalMatches, truncated: truncated || anyFileTruncated };
  }

  if (summary) {
    const cap = req.outputMode === "count" ? Infinity : 1;
    const files = [];
    let truncated = false;
    let matchedPathBytes = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const found = loadAndConfirm(entry, cap);
      if (!found) continue;
      matchedPathBytes += Buffer.byteLength(entry.absPath, "utf8") + 16;
      if (matchedPathBytes >= MAX_RG_PATH_BYTES) throw DELEGATE;
      if (files.length === maxResults) {
        truncated = true;
        break;
      }
      files.push({ file: entry.rel, lines: [], count: req.outputMode === "count" ? found.lines.length : 0 });
    }
    return { files, totalMatches: 0, truncated };
  }

  const contextLines = req.contextLines;
  const eventsByRel = new Map();
  let eventBytes = 0;
  let matchedPathBytes = 0;

  function* counted() {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const found = loadAndConfirm(entry, perFileCap + 1);
      if (!found) continue;
      matchedPathBytes += Buffer.byteLength(entry.absPath, "utf8") + 16;
      if (matchedPathBytes >= MAX_RG_PATH_BYTES) throw DELEGATE;
      if (contextLines > 0 && found.lines.length > perFileCap) {
        eventsByRel.set(entry.rel, null);
        yield { relFile: entry.rel, count: found.lines.length };
        continue;
      }
      const total = rgLineCount(found.slice, found.table);
      const events = [];
      const matchIndex = new Map();
      for (let k = 0; k < found.lines.length; k++) matchIndex.set(found.lines[k], k);
      let lastEmitted = 0;
      for (const matchLine of found.lines) {
        const from = Math.max(lastEmitted + 1, matchLine - contextLines, 1);
        const to = Math.min(total, matchLine + contextLines);
        for (let line = from; line <= to; line++) {
          const text = lineString(found.slice, found.table, found.bomLen, line);
          eventBytes += text.length * 6 + 400;
          const mi = matchIndex.get(line);
          if (mi === undefined) {
            events.push({ lineNumber: line, text, isMatch: false });
          } else {
            const event = { lineNumber: line, text, isMatch: true };
            if (text.length > SEARCH_LINE_CHARS) [event.matchStart, event.matchEnd] = spanOf(found, mi, text);
            events.push(event);
          }
          lastEmitted = line;
        }
      }
      if (eventBytes > MAX_RG_EVENT_BYTES) throw DELEGATE;
      eventsByRel.set(entry.rel, events);
      yield { relFile: entry.rel, count: found.lines.length };
    }
  }

  const { chosen, truncated } = chooseCountedFiles(counted(), { maxResults, perFileCap, multiline: false });
  if (chosen.length === 0) return { files: [], totalMatches: 0, truncated };
  if (contextLines > 0 && chosen.some((item) => item.count > perFileCap)) return null;
  return shapeChosenMatches(chosen, (relFile) => eventsByRel.get(relFile) ?? [], {
    maxResults,
    perFileCap,
    contextLines,
    multiline: false,
    truncated
  });
}
