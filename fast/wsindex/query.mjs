import { lineOfOffset, lineSpan, rgLineCount } from "../../context/lib/line-table.js";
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
import { LINE_SLOT_FACTOR, WORD, nonTextMayContain } from "./codec.mjs";
import { lineNeedsRipgrep, translateRgRegex } from "./rg-dialect.mjs";

const SEARCH_LINE_CHARS = 240;
const MAX_WALK_DEPTH = 32;
const MAX_TRIGRAM_TOKENS = 20000;
const MAX_DRIVER_POSTINGS = 100000;
const MAX_RG_EVENT_BYTES = 1024 * 1024;
const MAX_RG_PATH_BYTES = 1024 * 1024;
const DELEGATE = Symbol("delegate");

function byRank(a, b) {
  return a.rank - b.rank;
}

export function resolveSearchDir(ws, searchRootAbs) {
  if (searchRootAbs === ws.root) return ws.dirs.get("") ?? null;
  if (!searchRootAbs.startsWith(ws.rootPrefix)) return null;
  const rel = searchRootAbs.slice(ws.rootPrefix.length).split("\\").join("/");
  const dir = ws.dirs.get(rel.toLowerCase());
  return dir && dir.rel === rel ? dir : null;
}

export function sensitiveInfo(rec) {
  if (rec.sens === undefined) {
    const hit = detectSensitiveFile(rec.abs);
    rec.sens = hit.sensitive ? hit : null;
  }
  return rec.sens;
}

export function textFileAt(ws, absPath) {
  if (!absPath.toLowerCase().startsWith(ws.rootPrefixLower)) return null;
  const rec = ws.files.get(absPath.slice(ws.rootPrefix.length).split("\\").join("/").toLowerCase());
  return rec && rec.klass === "text" ? rec : null;
}

export function readLineRange(rec, start, end) {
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

function walkVisible(ws, rec, dir) {
  const parent = rec.dir;
  return parent.blockDepth <= dir.depth && parent.depth - dir.depth <= MAX_WALK_DEPTH && !ws.isIgnored(rec);
}

export function walkMatches(ws, dir, test, limit, candidates = null) {
  const prefixLen = dir.rel ? dir.rel.length + 1 : 0;
  const prefix = dir.rel ? `${dir.rel}/` : "";
  const out = [];
  for (const rec of candidates ?? ws.rangeOf(dir)) {
    if (prefixLen && !rec.rel.startsWith(prefix)) continue;
    if (!walkVisible(ws, rec, dir)) continue;
    const rel = prefixLen ? rec.rel.slice(prefixLen) : rec.rel;
    if (!test(rel, rec.name)) continue;
    out.push(rel);
    if (out.length >= limit) return null;
  }
  return out;
}

export function recogniseGlob(ws, normalized) {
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
  const dot = tail.lastIndexOf(".");
  const bucketed = dot > 0 || (dot === 0 && suffix !== null);
  return { test, candidates: bucketed ? ws.extBuckets.get(tail.slice(dot)) ?? [] : null };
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
  for (const rec of ws.rangeOf(dir)) {
    if (!walkVisible(ws, rec, dir)) continue;
    if (matchesType && !matchesType(rec.name)) continue;
    if (++seen >= limit) return null;
    if (rec.maskLo === 0 && rec.maskHi === 0) {
      [rec.maskLo, rec.maskHi] = charMask(rec.rel.toLowerCase());
    }
    if ((needLo & ~rec.maskLo) !== 0 || (needHi & ~rec.maskHi) !== 0) continue;
    const score = fuzzyScorePath(pattern, rec.rel);
    if (score >= 0) scored.push({ path: rec.rel, score });
  }
  scored.sort(compareFuzzyMatches);
  return { matches: scored.slice(0, maxResults), totalMatched: scored.length };
}

function runsOfLiteral(literal) {
  const bytes = Buffer.from(literal.text, "utf8");
  const runs = [];
  let i = 0;
  while (i < bytes.length) {
    if (WORD[bytes[i]] === 0) {
      i += 1;
      continue;
    }
    const start = i;
    while (i < bytes.length && WORD[bytes[i]] === 1) i += 1;
    runs.push({
      text: bytes.latin1Slice(start, i),
      closedLeft: start > 0 || literal.closedLeft,
      closedRight: i < bytes.length || literal.closedRight
    });
  }
  return runs;
}

function candidateLines(ws, literals, ignoreCase, inScope) {
  const tokenIndex = ws.tokenIndex;
  let best = null;
  let second = null;
  for (const literal of literals) {
    for (const run of runsOfLiteral(literal)) {
      const plan = tokenIndex.planRun(run, ignoreCase, MAX_TRIGRAM_TOKENS);
      if (!plan) continue;
      if (!best || plan.cost < best.cost) {
        second = best;
        best = plan;
      } else if (!second || plan.cost < second.cost) {
        second = plan;
      }
    }
  }
  if (!best || best.cost > MAX_DRIVER_POSTINGS) return null;
  let allow = null;
  if (second && best.cost > 64 && second.cost <= best.cost * 6) {
    allow = new Set();
    for (const id of second.ids) {
      for (const packed of tokenIndex.postsOf(id)) allow.add(packed);
    }
  }
  const byRec = new Map();
  for (const id of best.ids) {
    for (const packed of tokenIndex.postsOf(id)) {
      if (allow && !allow.has(packed)) continue;
      const slot = Math.floor(packed / LINE_SLOT_FACTOR);
      const rec = tokenIndex.recordAtSlot(slot);
      if (!rec) continue;
      let lines = byRec.get(rec);
      if (lines === undefined) {
        lines = !rec.scanOnly && inScope(rec) ? [] : null;
        byRec.set(rec, lines);
      }
      if (lines) lines.push(packed - slot * LINE_SLOT_FACTOR);
    }
  }
  for (const [rec, lines] of byRec) {
    if (!lines) byRec.delete(rec);
    else if (best.ids.length > 1) lines.sort((a, b) => a - b);
  }
  return byRec;
}

function indexOfAsciiFold(buf, lowerNeedle, from) {
  const nLen = lowerNeedle.length;
  const limit = buf.length - nLen;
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
      if (pos === -1) return -1;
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
    if (pLo === -1) {
      if (pHi === -1) return -1;
      i = pHi;
      hitLo = false;
    } else if (pHi === -1 || pLo < pHi) {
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

function scanLines(rec, needle, ignoreCase = false, lowerNeedle = null) {
  const { buf, table } = rec;
  const lines = [];
  let pos = ignoreCase
    ? indexOfAsciiFold(buf, lowerNeedle, rec.bomLen)
    : buf.indexOf(needle, rec.bomLen);
  while (pos !== -1) {
    const lineNum = lineOfOffset(table, pos);
    lines.push(lineNum);
    if (lineNum >= table.count) break;
    pos = ignoreCase
      ? indexOfAsciiFold(buf, lowerNeedle, table.starts[lineNum])
      : buf.indexOf(needle, table.starts[lineNum]);
  }
  return lines;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  const { pattern, ignoreCase, usesRg, dir } = req;
  if (/[\n\r\0\ufeff\ufffd]/.test(pattern) || !pattern.isWellFormed()) return null;
  if (req.glob && (req.glob.startsWith(".") || req.glob.includes("/."))) return null;
  if (ignoreCase) {
    if (req.type === "regex" || /[^\x00-\x7f]/.test(pattern)) return null;
    if (usesRg && ws.foldHazardFiles > 0 && /[ks]/i.test(pattern)) return null;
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
    const translated = translateRgRegex(pattern);
    if (!translated || translated.literals.length === 0) return null;
    if (!isSafeRegex(translated.source, "u")) return null;
    literals = translated.literals;
    regex = new RegExp(translated.source, "u");
    uses = translated.uses;
  }
  const literalBytes = literals.map((l) => Buffer.from(l.text, "utf8"));
  const needles = literalBytes.map((b) => (ignoreCase ? b.latin1Slice().toLowerCase() : b.latin1Slice()));
  let longest = 0;
  for (let i = 1; i < literalBytes.length; i++) {
    if (literalBytes[i].length > literalBytes[longest].length) longest = i;
  }

  const prefix = dir.rel ? `${dir.rel}/` : "";
  let members = null;
  let inScope;
  if (usesRg) {
    if (ws.pathBytes >= MAX_RG_PATH_BYTES) return null;
    const spec = ws.rgOracle.scopeSpec(req.searchRootAbs, req.typeGlobs, req.glob);
    members = ws.rgOracle.rgScope(spec.key, spec.args, req.searchRootAbs);
    if (!members) return null;
    inScope = (rec) => members.has(rec);
  } else {
    inScope = (rec) =>
      (!prefix || rec.rel.startsWith(prefix)) &&
      walkVisible(ws, rec, dir) &&
      (!req.nodeFileFilter || req.nodeFileFilter(prefix ? rec.rel.slice(prefix.length) : rec.rel));
    if (ws.files.size >= 8000) {
      let walked = 0;
      for (const rec of ws.rangeOf(dir)) {
        if (inScope(rec) && ++walked >= 8000) return null;
      }
    }
  }
  const reported = (rec) =>
    (!usesRg || !req.matchesType || req.matchesType(rec.name)) &&
    !(req.denySensitive && sensitiveInfo(rec)) &&
    (!usesRg || !ws.isIgnored(rec));

  for (const rec of ws.nonText) {
    if (!inScope(rec) || !reported(rec)) continue;
    if (!usesRg && rec.nulEarly) continue;
    if (rec.klass !== "opaque" && rec.klass !== "lossy") return null;
    if (nonTextMayContain(rec, literalBytes[longest], ignoreCase)) return null;
  }

  let byRec = ws.tokensReady ? candidateLines(ws, literals, ignoreCase, inScope) : null;
  let order;
  if (byRec) {
    for (const rec of ws.scanOnly) {
      if (inScope(rec)) byRec.set(rec, null);
    }
    order = [...byRec.keys()].sort(byRank);
  } else {
    if ((ignoreCase && ws.tokensReady) || literalBytes[longest].length < 2) return null;
    byRec = new Map();
    if (members) {
      order = [];
      for (const rec of members) {
        if (rec.alive && rec.klass === "text") order.push(rec);
      }
      order.sort(byRank);
    } else {
      order = ws.rangeOf(dir).filter((rec) => rec.klass === "text" && inScope(rec));
    }
  }

  const lineString = (rec, line) => {
    const span = lineSpan(rec.buf, rec.table, line);
    if (!span) return "";
    return rec.buf.utf8Slice(usesRg && line === 1 ? Math.max(span[0], rec.bomLen) : span[0], span[1]);
  };

  const longestLowerBuf = ignoreCase ? Buffer.from(needles[longest], "latin1") : null;

  const confirm = (rec, cap) => {
    const candidates =
      byRec.get(rec) ?? scanLines(rec, literalBytes[longest], ignoreCase, longestLowerBuf);
    const { buf, table, bomLen } = rec;
    const lineStarts = table.starts;
    const lines = [];
    const starts = [];
    const ends = [];
    let previous = 0;
    for (const line of candidates) {
      if (line === previous) continue;
      previous = line;
      let from = lineStarts[line - 1];
      let to = lineStarts[line] - 1;
      if (line < table.count && to > from && buf[to - 1] === 13) to -= 1;
      const rawFrom = from;
      if (line === 1 && bomLen) from = bomLen;
      let all = true;
      if (!ignoreCase) {
        for (let ni = 0; ni < literalBytes.length; ni++) {
          const nb = literalBytes[ni];
          const at = buf.indexOf(nb, from);
          if (at === -1 || at + nb.length > to) {
            all = false;
            break;
          }
        }
      } else {
        const raw = buf.latin1Slice(from, to).toLowerCase();
        for (let ni = 0; ni < needles.length; ni++) {
          if (!raw.includes(needles[ni])) {
            all = false;
            break;
          }
        }
      }
      if (!all) continue;
      let start = -1;
      let end = -1;
      if (regex) {
        const text = buf.utf8Slice(usesRg && line === 1 ? from : rawFrom, to);
        if (uses && lineNeedsRipgrep(text, uses)) throw DELEGATE;
        const hit = regex.exec(text);
        if (!hit) {
          if (req.type === "text") throw DELEGATE;
          continue;
        }
        start = hit.index;
        end = hit.index + hit[0].length;
      }
      lines.push(line);
      starts.push(start);
      ends.push(end);
      if (lines.length >= cap) break;
    }
    return { lines, starts, ends };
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
    for (const rec of order) {
      if (rec.klass !== "text" || !reported(rec)) continue;
      const found = confirm(rec, cap);
      if (found.lines.length === 0) continue;
      const matchedLines = [];
      if (!summary) {
        const keep = Math.min(found.lines.length, perFileCap);
        for (let i = 0; i < keep; i++) {
          matchedLines.push({ lineIndex: found.lines[i] - 1, matchStart: found.starts[i], matchEnd: found.ends[i] });
        }
      }
      const stop = acc.add({
        relFile: rec.rel,
        lineCount: rgLineCount(rec.buf, rec.table),
        lineAt: (i) => lineString(rec, i + 1),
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
    for (const rec of order) {
      if (rec.klass !== "text" || !reported(rec)) continue;
      const found = confirm(rec, cap);
      if (found.lines.length === 0) continue;
      if (files.length === maxResults) {
        truncated = true;
        break;
      }
      files.push({ file: rec.rel, lines: [], count: req.outputMode === "count" ? found.lines.length : 0 });
    }
    return { files, totalMatches: 0, truncated };
  }

  const foundOf = new Map();
  function* counted() {
    for (const rec of order) {
      if (rec.klass !== "text" || !reported(rec)) continue;
      const found = confirm(rec, perFileCap + 1);
      if (found.lines.length === 0) continue;
      foundOf.set(rec.rel, { rec, found });
      yield { relFile: rec.rel, count: found.lines.length };
    }
  }
  const { chosen, truncated } = chooseCountedFiles(counted(), { maxResults, perFileCap, multiline: false });
  if (chosen.length === 0) return { files: [], totalMatches: 0, truncated };
  const contextLines = req.contextLines;
  if (contextLines > 0 && chosen.some((item) => item.count > perFileCap)) return null;
  let eventBytes = 0;
  const lineEventsOf = (relFile) => {
    const { rec, found } = foundOf.get(relFile);
    const total = rgLineCount(rec.buf, rec.table);
    const events = [];
    const matchIndex = new Map();
    for (let i = 0; i < found.lines.length; i++) matchIndex.set(found.lines[i], i);
    let lastEmitted = 0;
    for (const matchLine of found.lines) {
      const from = Math.max(lastEmitted + 1, matchLine - contextLines, 1);
      const to = Math.min(total, matchLine + contextLines);
      for (let line = from; line <= to; line++) {
        const text = lineString(rec, line);
        eventBytes += text.length * 6 + 400;
        const i = matchIndex.get(line);
        if (i === undefined) {
          events.push({ lineNumber: line, text, isMatch: false });
        } else {
          const event = { lineNumber: line, text, isMatch: true };
          if (text.length > SEARCH_LINE_CHARS) [event.matchStart, event.matchEnd] = spanOf(found, i, text);
          events.push(event);
        }
        lastEmitted = line;
      }
    }
    if (eventBytes > MAX_RG_EVENT_BYTES) throw DELEGATE;
    return events;
  };
  return shapeChosenMatches(chosen, lineEventsOf, { maxResults, perFileCap, contextLines, multiline: false, truncated });
}
