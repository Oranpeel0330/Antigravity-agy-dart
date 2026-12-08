// Pure result shaping shared by the ripgrep backend, the Node scanner and the workspace index:
// which files are reported, how many lines each keeps, and when the result counts as truncated.

/**
 * Pick files in path order until their matches cover `maxResults`.
 * `sortedCounted` must already be ordered by `relFile` (UTF-16 code unit `<`); it may be lazy,
 * and is read one item past the last chosen file to learn whether more files matched.
 * @param {Iterable<{relFile: string, count: number}>} sortedCounted
 * @param {{maxResults: number, perFileCap: number, multiline: boolean}} opts
 */
export function chooseCountedFiles(sortedCounted, { maxResults, perFileCap, multiline }) {
  const chosen = [];
  let coveredMatches = 0;
  let truncated = false;
  for (const item of sortedCounted) {
    if (coveredMatches >= maxResults) {
      truncated = true;
      break;
    }
    chosen.push(item);
    coveredMatches += multiline ? item.count : Math.min(item.count, perFileCap);
  }
  return { chosen, truncated };
}

/**
 * Trim the line events of the chosen files to the result budget.
 * @param {{relFile: string, count: number}[]} chosen
 * @param {(relFile: string) => Iterable<{lineNumber: number, text: string, isMatch: boolean}>} lineEventsOf
 * @param {{maxResults: number, perFileCap: number, contextLines: number, multiline: boolean, truncated: boolean}} opts
 */
export function shapeChosenMatches(chosen, lineEventsOf, { maxResults, perFileCap, contextLines, multiline, truncated }) {
  const files = [];
  let totalMatches = 0;
  for (const { relFile, count } of chosen) {
    if (totalMatches >= maxResults) {
      truncated = true;
      break;
    }
    const fileCap = multiline ? maxResults : Math.min(count, perFileCap);
    const budget = Math.min(fileCap, maxResults - totalMatches);
    const sorted = [...lineEventsOf(relFile)].sort((a, b) => a.lineNumber - b.lineNumber);
    const lines = [];
    let kept = 0;
    let lastKeptMatchLine = -1;
    for (const line of sorted) {
      if (line.isMatch) {
        if (kept === budget) {
          truncated = true;
          if (lastKeptMatchLine !== -1 && line.lineNumber <= lastKeptMatchLine + contextLines) {
            lines.push({ lineNumber: line.lineNumber, text: line.text, isMatch: false });
          }
          continue;
        }
        kept += 1;
        lastKeptMatchLine = line.lineNumber;
        lines.push(line);
      } else if (kept < budget || line.lineNumber <= lastKeptMatchLine + contextLines) {
        lines.push(line);
      }
    }
    if (kept === 0) continue;
    files.push({ file: relFile, lines });
    totalMatches += kept;
  }
  return { files, totalMatches, truncated };
}

/**
 * Lines of one file for the Node scanner: each kept match with `contextLines` around it.
 * @param {string} relFile
 * @param {number} lineCount
 * @param {(lineIndex: number) => string} lineAt 0-based
 * @param {{lineIndex: number, matchStart: number, matchEnd: number}[]} keptMatches
 * @param {number} contextLines
 */
export function buildNodeFileMatches(relFile, lineCount, lineAt, keptMatches, contextLines) {
  const lineMap = /* @__PURE__ */ new Map();
  for (const { lineIndex: mIdx, matchStart, matchEnd } of keptMatches) {
    const from = Math.max(0, mIdx - contextLines);
    const to = Math.min(lineCount - 1, mIdx + contextLines);
    for (let j = from; j <= to; j++) {
      const ln = j + 1;
      const prev = lineMap.get(ln);
      if (j === mIdx) {
        if (!prev?.isMatch) {
          lineMap.set(ln, {
            lineNumber: ln,
            text: lineAt(j),
            isMatch: true,
            matchStart,
            matchEnd
          });
        }
      } else if (!prev) {
        lineMap.set(ln, {
          lineNumber: ln,
          text: lineAt(j),
          isMatch: false
        });
      }
    }
  }
  return {
    file: relFile,
    lines: [...lineMap.values()].sort((a, b) => a.lineNumber - b.lineNumber)
  };
}

/**
 * Accumulates per-file Node scanner results in path order. `add` returns true once the result
 * budget is spent and no later file may be added.
 * @param {{maxResults: number, summary: boolean, contextLines: number}} opts
 */
export function createNodeMatchAccumulator({ maxResults, summary, contextLines }) {
  const state = { files: [], totalMatches: 0, truncated: false, anyFileTruncated: false };
  return {
    state,
    /** @param {{relFile: string, lineCount: number, lineAt: (i: number) => string, matchedLines: object[], count: number, fileTruncated: boolean}} item */
    add(item) {
      if (summary) {
        if (state.files.length === maxResults) {
          state.truncated = true;
          return true;
        }
        state.files.push({ file: item.relFile, lines: [], count: item.count });
        return false;
      }
      if (item.fileTruncated) {
        state.anyFileTruncated = true;
      }
      if (state.totalMatches + item.matchedLines.length > maxResults) {
        const remaining = maxResults - state.totalMatches;
        if (remaining > 0) {
          const kept = item.matchedLines.slice(0, remaining);
          state.files.push(buildNodeFileMatches(item.relFile, item.lineCount, item.lineAt, kept, contextLines));
          state.totalMatches += kept.length;
        }
        state.truncated = true;
        return true;
      }
      state.files.push(
        buildNodeFileMatches(item.relFile, item.lineCount, item.lineAt, item.matchedLines, contextLines)
      );
      state.totalMatches += item.matchedLines.length;
      return false;
    }
  };
}

function findContiguousIndex(haystack, needle) {
  const maxStart = haystack.length - needle.length;
  for (let start = 0; start <= maxStart; start++) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset++) {
      if (haystack[start + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return start;
  }
  return -1;
}
function isAscii(text) {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) return false;
  }
  return true;
}
function subsequenceCost(needle, haystack) {
  if (!needle) return 2147483647;
  if (isAscii(needle) && isAscii(haystack)) {
    const query2 = needle.toLowerCase();
    const lowered2 = haystack.toLowerCase();
    const contiguousAt2 = lowered2.indexOf(query2);
    if (contiguousAt2 >= 0) {
      return contiguousAt2 === 0 ? -100 : -60 + Math.min(25, contiguousAt2);
    }
    let cursor2 = 0;
    let first2 = -1;
    let last2 = -1;
    const hLen = lowered2.length;
    for (let i = 0; i < query2.length; i++) {
      const targetCode = query2.charCodeAt(i);
      while (cursor2 < hLen && lowered2.charCodeAt(cursor2) !== targetCode) cursor2++;
      if (cursor2 === hLen) return void 0;
      if (first2 < 0) first2 = cursor2;
      last2 = cursor2++;
    }
    return Math.max(0, last2 - first2 + 1 - query2.length) - (first2 === 0 ? 20 : 0);
  }
  const lowered = [...haystack.toLowerCase()];
  const query = [...needle.toLowerCase()];
  const contiguousAt = findContiguousIndex(lowered, query);
  if (contiguousAt >= 0) {
    return contiguousAt === 0 ? -100 : -60 + Math.min(25, contiguousAt);
  }
  let cursor = 0;
  let first = -1;
  let last = -1;
  for (const ch of query) {
    while (cursor < lowered.length && lowered[cursor] !== ch) cursor++;
    if (cursor === lowered.length) return void 0;
    if (first < 0) first = cursor;
    last = cursor++;
  }
  return Math.max(0, last - first + 1 - query.length) - (first === 0 ? 20 : 0);
}
function scoreSubsequence(query, target) {
  const cost = subsequenceCost(query, target);
  return cost === void 0 ? -1 : Math.max(1, 1e3 - cost);
}

/** Whitespace-separated tokens of a fuzzy query, with "\" read as "/". */
export function fuzzyQueryTokens(query) {
  const trimmed = query.trim().replace(/\\/g, "/");
  if (!trimmed) return [];
  return trimmed.split(/\s+/).filter(Boolean);
}

/** @returns {number} -1 when some token is not a subsequence of the path */
export function fuzzyScorePath(query, candidatePosix) {
  const tokens = fuzzyQueryTokens(query);
  if (tokens.length === 0) return -1;
  const slashIdx = candidatePosix.lastIndexOf("/");
  const basename = slashIdx === -1 ? candidatePosix : candidatePosix.slice(slashIdx + 1);
  let totalScore = 0;
  for (const token of tokens) {
    const fullScore = scoreSubsequence(token, candidatePosix);
    if (fullScore < 0) return -1;
    const baseScore = !token.includes("/") ? scoreSubsequence(token, basename) : -1;
    totalScore += baseScore >= 0 ? Math.max(fullScore, baseScore + 45) : fullScore;
    if (basename.toLowerCase() === token.toLowerCase()) totalScore += 60;
  }
  return totalScore;
}

export function compareFuzzyMatches(a, b) {
  return b.score - a.score || a.path.length - b.path.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export function rankFuzzyPaths(query, candidates, maxResults) {
  const scored = [];
  for (const candidate of candidates) {
    const score = fuzzyScorePath(query, candidate);
    if (score >= 0) scored.push({ path: candidate, score });
  }
  scored.sort(compareFuzzyMatches);
  return {
    matches: scored.slice(0, maxResults),
    totalMatched: scored.length
  };
}
