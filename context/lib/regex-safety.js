/**
 * Lightweight zero-dependency ReDoS validator extracted from hooks/filter-rules.mjs
 * so fast/mcp-server.mjs does not eagerly load CLI filter rules or json-crusher.js.
 */
export const MAX_CUSTOM_REGEX_LENGTH = 256;
/**
 * Defensive zero-dep ReDoS validator for user-provided project filter regexes.
 * Rejects nested quantifiers (e.g. (a+)+, ([a-z]+)*, (.*a){10}), ambiguous
 * quantified alternations (e.g. (a|aa)+), backreferences, huge bounds, and invalid syntax.
 */
export function isSafeRegex(source, flags = "i") {
  if (typeof source !== "string" || source.length === 0 || source.length > MAX_CUSTOM_REGEX_LENGTH) {
    return false;
  }
  if (typeof flags !== "string" || !/^[dgimsuvy]*$/.test(flags)) {
    return false;
  }
  const flagSet = new Set(flags);
  if (flagSet.size !== flags.length) return false;
  if (flagSet.has("u") && flagSet.has("v")) return false;
  const rootIgnoreCase = flagSet.has("i");
  const rootMultiline = flagSet.has("m");
  const rootDotAll = flagSet.has("s");
  const rootUnicode = flagSet.has("u") || flagSet.has("v");
  const inUnicodeSets = flagSet.has("v");

  const readQuantifier = (str, pos) => {
    if (pos >= str.length) return null;
    const ch = str[pos];
    if (ch === "+" || ch === "*") {
      const lazy = str[pos + 1] === "?" ? 1 : 0;
      return {
        end: pos + 1 + lazy,
        isRepeating: true,
        isUnbounded: true,
        isVariableRepeat: true,
        minZero: ch === "*"
      };
    }
    if (ch === "?") {
      const lazy = str[pos + 1] === "?" ? 1 : 0;
      return {
        end: pos + 1 + lazy,
        isRepeating: false,
        isUnbounded: false,
        isVariableRepeat: false,
        minZero: true
      };
    }
    if (ch === "{") {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(str.slice(pos));
      if (!m) return null;
      const min = Number(m[1]);
      const hasComma = m[0].includes(",");
      const max = m[2] !== undefined && m[2] !== "" ? Number(m[2]) : hasComma ? Infinity : min;
      if (min > 100 || (Number.isFinite(max) && max > 200) || (Number.isFinite(max) && max < min)) {
        return { invalid: true };
      }
      const nextPos = pos + m[0].length;
      const lazy = str[nextPos] === "?" ? 1 : 0;
      return {
        end: nextPos + lazy,
        min,
        max,
        isRepeating: max > 1,
        isUnbounded: !Number.isFinite(max),
        isVariableRepeat: !Number.isFinite(max) || (max > 1 && max > min),
        minZero: min === 0
      };
    }
    return null;
  };

  // Exact ASCII (0..127) bitmask + non-ASCII whitespace flag + non-ASCII wildcard flag + exact non-ASCII code point set.
  // ASCII letters are case-folded whenever ignoreCase is active (root compiles with `/i`, toggled by `(?-i:...)`).
  const csEmpty = () => [0, 0, 0, 0, false, false, null];
  const csClone = (cs) => [cs[0], cs[1], cs[2], cs[3], cs[4], cs[5], cs[6] ? new Set(cs[6]) : null];
  const csAll = () => [0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff, true, true, null];

  const csAddBitRaw = (cs, code) => {
    cs[code >>> 5] = (cs[code >>> 5] | (1 << (code & 31))) >>> 0;
  };

  const csAddNonAsciiCode = (cs, code) => {
    if (cs[5]) return;
    if (!cs[6]) cs[6] = new Set();
    cs[6].add(code);
    if (cs[6].size > 32) {
      cs[5] = true;
      cs[6] = null;
    }
  };

  const csAddCode = (cs, code, ignoreCase = true, unicode = false) => {
    if (code >= 0 && code < 128) {
      csAddBitRaw(cs, code);
      if (ignoreCase) {
        if (code >= 65 && code <= 90) csAddBitRaw(cs, code + 32);
        else if (code >= 97 && code <= 122) csAddBitRaw(cs, code - 32);
        if (unicode) {
          // Under /iu & /iv, U+017F (ſ) folds with S/s and U+212A (K) folds with K/k
          if (code === 83 || code === 115) csAddNonAsciiCode(cs, 0x017f);
          else if (code === 75 || code === 107) csAddNonAsciiCode(cs, 0x212a);
        }
      }
    } else if (code >= 128) {
      const ch = String.fromCodePoint(code);
      if (/\s/.test(ch)) {
        cs[4] = true;
      } else {
        csAddNonAsciiCode(cs, code);
        if (ignoreCase) {
          const hi = ch.toUpperCase();
          if (hi.length === 1) {
            const hc = hi.codePointAt(0);
            if (hc >= 128) {
              csAddNonAsciiCode(cs, hc);
            } else if (unicode) {
              // Under /iu & /iv, non-ASCII code points may fold to ASCII (e.g. U+017F -> 'S')
              csAddBitRaw(cs, hc);
              if (hc >= 65 && hc <= 90) csAddBitRaw(cs, hc + 32);
              else if (hc >= 97 && hc <= 122) csAddBitRaw(cs, hc - 32);
            }
          }
          if (unicode) {
            const lo = ch.toLowerCase();
            if (lo.length === 1) {
              const lc = lo.codePointAt(0);
              if (lc >= 128) {
                csAddNonAsciiCode(cs, lc);
              } else {
                // Under /iu & /iv, non-ASCII code points may fold to ASCII (e.g. U+212A -> 'k')
                csAddBitRaw(cs, lc);
                if (lc >= 65 && lc <= 90) csAddBitRaw(cs, lc + 32);
                else if (lc >= 97 && lc <= 122) csAddBitRaw(cs, lc - 32);
              }
            }
          } else {
            // Non-/u ECMA-262 /i folds via single-unit toUpperCase() (non-ASCII never folds to ASCII);
            // also include symmetric lowercase non-ASCII partner sharing the same uppercase canonical form.
            const lo = ch.toLowerCase();
            if (lo.length === 1) {
              const lc = lo.codePointAt(0);
              if (lc >= 128 && String.fromCodePoint(lc).toUpperCase() === hi) {
                csAddNonAsciiCode(cs, lc);
              }
            }
          }
        }
      }
    }
  };

  const csFromCode = (code, ignoreCase = true, unicode = false) => {
    const cs = csEmpty();
    csAddCode(cs, code, ignoreCase, unicode);
    return cs;
  };

  const csHasNonAscii = (cs) => Boolean(cs && (cs[4] || cs[5] || (cs[6] && cs[6].size > 0)));

  const csUnionInto = (dst, src) => {
    dst[0] = (dst[0] | src[0]) >>> 0;
    dst[1] = (dst[1] | src[1]) >>> 0;
    dst[2] = (dst[2] | src[2]) >>> 0;
    dst[3] = (dst[3] | src[3]) >>> 0;
    if (src[4]) dst[4] = true;
    if (src[5]) {
      dst[5] = true;
      dst[6] = null;
    } else if (!dst[5] && src[6]) {
      for (const cp of src[6]) {
        csAddNonAsciiCode(dst, cp);
        if (dst[5]) break;
      }
    }
    return dst;
  };

  const csOverlaps = (a, b) => {
    if (
      ((a[0] & b[0]) | (a[1] & b[1]) | (a[2] & b[2]) | (a[3] & b[3])) !== 0 ||
      (a[4] && b[4]) ||
      (a[5] && b[5])
    ) {
      return true;
    }
    if (a[5] && b[6] && b[6].size > 0) return true;
    if (b[5] && a[6] && a[6].size > 0) return true;
    if (a[6] && b[6]) {
      for (const cp of a[6]) {
        if (b[6].has(cp)) return true;
      }
    }
    return false;
  };

  const csEquals = (a, b) => {
    if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2] || a[3] !== b[3] || a[4] !== b[4] || a[5] !== b[5]) {
      return false;
    }
    const sa = a[6];
    const sb = b[6];
    if (!sa && !sb) return true;
    if (!sa || !sb || sa.size !== sb.size) return false;
    for (const cp of sa) {
      if (!sb.has(cp)) return false;
    }
    return true;
  };

  const csIsEmpty = (cs) =>
    (cs[0] | cs[1] | cs[2] | cs[3]) === 0 && !cs[4] && !cs[5] && (!cs[6] || cs[6].size === 0);

  const buildRangeCs = (ranges, nonAsciiSpace = false, nonAsciiNonSpace = false) => {
    const cs = csEmpty();
    for (const [lo, hi] of ranges) {
      for (let c = lo; c <= hi; c++) csAddCode(cs, c);
    }
    cs[4] = nonAsciiSpace;
    cs[5] = nonAsciiNonSpace;
    if (nonAsciiNonSpace) cs[6] = null;
    return cs;
  };

  const CS_DIGIT = buildRangeCs([[48, 57]], false, false);
  const CS_NON_DIGIT = [~CS_DIGIT[0] >>> 0, ~CS_DIGIT[1] >>> 0, ~CS_DIGIT[2] >>> 0, ~CS_DIGIT[3] >>> 0, true, true, null];
  const CS_WORD = buildRangeCs([[48, 57], [65, 90], [95, 95], [97, 122]], false, false);
  const CS_WORD_IU = (() => {
    const cs = csClone(CS_WORD);
    csAddNonAsciiCode(cs, 0x017f);
    csAddNonAsciiCode(cs, 0x212a);
    return cs;
  })();
  const CS_NON_WORD = [~CS_WORD[0] >>> 0, ~CS_WORD[1] >>> 0, ~CS_WORD[2] >>> 0, ~CS_WORD[3] >>> 0, true, true, null];
  const CS_SPACE = buildRangeCs([[9, 13], [32, 32]], true, false);
  const CS_NON_SPACE = [~CS_SPACE[0] >>> 0, ~CS_SPACE[1] >>> 0, ~CS_SPACE[2] >>> 0, ~CS_SPACE[3] >>> 0, false, true, null];
  const CS_ALL = csAll();
  const CS_DOT = (() => {
    const cs = csAll();
    // Without `s` flag, `.` excludes \n (10) and \r (13)
    cs[0] = (cs[0] & ~(1 << 10) & ~(1 << 13)) >>> 0;
    return cs;
  })();

  const parseEscape = (pos, inClass, ignoreCase = true, inUnicode = false) => {
    if (pos + 1 >= source.length) return null;
    const c = source[pos + 1];
    if (!inClass && ((c >= "1" && c <= "9") || (c === "k" && source[pos + 2] === "<"))) {
      // Numbered or named backreferences can trigger exponential backtracking
      return null;
    }
    if (inUnicodeSets && inClass && c === "q") {
      // Reject /v string-literal class escapes (\q{a|aa}) which can introduce alternation ambiguity
      return null;
    }
    if (!inClass && (c === "b" || c === "B")) {
      return { end: pos + 2, isZeroWidth: true, cs: null };
    }
    if (c === "d") return { end: pos + 2, kind: "set", cs: CS_DIGIT, coversSpace: false, coversNonSpace: false };
    if (c === "D") return { end: pos + 2, kind: "set", cs: CS_NON_DIGIT, coversSpace: true, coversNonSpace: true };
    if (c === "w") {
      return {
        end: pos + 2,
        kind: "set",
        cs: ignoreCase && inUnicode ? CS_WORD_IU : CS_WORD,
        coversSpace: false,
        coversNonSpace: false
      };
    }
    if (c === "W") return { end: pos + 2, kind: "set", cs: CS_NON_WORD, coversSpace: true, coversNonSpace: true };
    if (c === "s") return { end: pos + 2, kind: "set", cs: CS_SPACE, coversSpace: true, coversNonSpace: false };
    if (c === "S") return { end: pos + 2, kind: "set", cs: CS_NON_SPACE, coversSpace: false, coversNonSpace: true };
    if (c === "n") return { end: pos + 2, kind: "char", code: 10, cs: csFromCode(10, ignoreCase, inUnicode) };
    if (c === "r") return { end: pos + 2, kind: "char", code: 13, cs: csFromCode(13, ignoreCase, inUnicode) };
    if (c === "t") return { end: pos + 2, kind: "char", code: 9, cs: csFromCode(9, ignoreCase, inUnicode) };
    if (c === "f") return { end: pos + 2, kind: "char", code: 12, cs: csFromCode(12, ignoreCase, inUnicode) };
    if (c === "v") return { end: pos + 2, kind: "char", code: 11, cs: csFromCode(11, ignoreCase, inUnicode) };
    if (inClass && c === "b") return { end: pos + 2, kind: "char", code: 8, cs: csFromCode(8, ignoreCase, inUnicode) };

    if (c === "x" && pos + 3 < source.length && /^[0-9a-fA-F]{2}$/.test(source.slice(pos + 2, pos + 4))) {
      const code = parseInt(source.slice(pos + 2, pos + 4), 16);
      return { end: pos + 4, kind: "char", code, cs: csFromCode(code, ignoreCase, inUnicode) };
    }
    if (inUnicode && c === "u" && source[pos + 2] === "{") {
      const um = /^\{([0-9a-fA-F]+)\}/.exec(source.slice(pos + 2));
      if (!um) return null;
      const code = parseInt(um[1], 16);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return null;
      return {
        end: pos + 2 + um[0].length,
        kind: "char",
        code,
        cs: csFromCode(code, ignoreCase, inUnicode)
      };
    }
    if (c === "u" && pos + 5 < source.length && /^[0-9a-fA-F]{4}$/.test(source.slice(pos + 2, pos + 6))) {
      let code = parseInt(source.slice(pos + 2, pos + 6), 16);
      let end = pos + 6;
      if (
        inUnicode &&
        code >= 0xd800 &&
        code <= 0xdbff &&
        pos + 11 < source.length &&
        source[pos + 6] === "\\" &&
        source[pos + 7] === "u" &&
        /^[0-9a-fA-F]{4}$/.test(source.slice(pos + 8, pos + 12))
      ) {
        const low = parseInt(source.slice(pos + 8, pos + 12), 16);
        if (low >= 0xdc00 && low <= 0xdfff) {
          code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
          end = pos + 12;
        }
      }
      return { end, kind: "char", code, cs: csFromCode(code, ignoreCase, inUnicode) };
    }
    if (inUnicode && c === "u") {
      return null;
    }
    if (inUnicode && (c === "p" || c === "P")) {
      const pm = /^\{([A-Za-z0-9_=]+)\}/.exec(source.slice(pos + 2));
      if (!pm) return null;
      if (inUnicodeSets) {
        // Under /v (unicodeSets), properties of strings (e.g. \p{RGI_Emoji}, \p{Basic_Emoji})
        // match multi-codepoint sequences that can introduce prefix ambiguity when quantified.
        // Only single-codepoint Unicode properties are valid under /u; reject /v-only string properties.
        try {
          new RegExp(`\\${c}{${pm[1]}}`, "u");
        } catch {
          return null;
        }
      }
      return {
        end: pos + 2 + pm[0].length,
        kind: "set",
        cs: CS_ALL,
        coversSpace: false,
        coversNonSpace: false,
        approx: true
      };
    }
    if (c === "c") {
      if (pos + 2 < source.length && (inClass ? /[0-9A-Za-z_]/.test(source[pos + 2]) : /[A-Za-z]/.test(source[pos + 2]))) {
        const code = source.charCodeAt(pos + 2) % 32;
        return { end: pos + 3, kind: "char", code, cs: csFromCode(code, ignoreCase, inUnicode) };
      }
      // Reject malformed/bare `\c` rather than over-approximating with CS_ALL (which collapses under `[^...]`)
      return null;
    }
    if (c === "0" || (inClass && c >= "1" && c <= "7")) {
      let val = Number(c);
      let end = pos + 2;
      while (end < source.length && end < pos + 4 && source[end] >= "0" && source[end] <= "7") {
        const nextVal = val * 8 + Number(source[end]);
        if (nextVal > 255) break;
        val = nextVal;
        end++;
      }
      return { end, kind: "char", code: val, cs: csFromCode(val, ignoreCase, inUnicode) };
    }
    // Without /u or /v, `\p`/`\P` are identity escapes for literal `p`/`P`
    // and any trailing `{m,n}` is a quantifier — never swallow `\p{...}` as a non-quantified atom.
    const litCode = c.charCodeAt(0);
    return { end: pos + 2, kind: "char", code: litCode, cs: csFromCode(litCode, ignoreCase, inUnicode) };
  };

  const parseCharClass = (startPos, ignoreCase = true, inUnicode = false) => {
    let p = startPos + 1;
    if (p >= source.length) return null;
    let negated = false;
    if (source[p] === "^") {
      negated = true;
      p++;
    }
    const cs = csEmpty();
    let coversAllNonAsciiSpace = false;
    let coversAllNonAsciiNonSpace = false;
    let hasApprox = false;

    const readClassItem = (idx) => {
      if (source[idx] === "\\") {
        return parseEscape(idx, true, ignoreCase, inUnicode);
      }
      let code = source.charCodeAt(idx);
      let len = 1;
      if (inUnicode && code >= 0xd800 && code <= 0xdbff && idx + 1 < source.length) {
        const nextCode = source.charCodeAt(idx + 1);
        if (nextCode >= 0xdc00 && nextCode <= 0xdfff) {
          code = source.codePointAt(idx);
          len = 2;
        }
      }
      return { end: idx + len, kind: "char", code, cs: csFromCode(code, ignoreCase, inUnicode) };
    };

    const mergeItem = (item) => {
      csUnionInto(cs, item.cs);
      if (item.coversSpace) coversAllNonAsciiSpace = true;
      if (item.coversNonSpace) coversAllNonAsciiNonSpace = true;
      if (item.approx) hasApprox = true;
    };

    while (p < source.length && source[p] !== "]") {
      if (
        inUnicodeSets &&
        (source[p] === "[" ||
          (source[p] === "&" && source[p + 1] === "&") ||
          (source[p] === "-" && source[p + 1] === "-"))
      ) {
        // Conservatively reject nested /v set operations to prevent flat-class misparsing
        return null;
      }
      const first = readClassItem(p);
      if (!first) return null;
      p = first.end;
      if (first.kind === "char" && p < source.length && source[p] === "-" && p + 1 < source.length && source[p + 1] !== "]") {
        if (inUnicodeSets && source[p + 1] === "-") return null;
        const second = readClassItem(p + 1);
        if (!second) return null;
        if (second.kind === "char") {
          if (second.code < first.code) return null;
          const asciiEnd = Math.min(second.code, 127);
          for (let code = first.code; code <= asciiEnd; code++) {
            csAddCode(cs, code, ignoreCase, inUnicode);
          }
          if (second.code >= 128) {
            cs[4] = true;
            cs[5] = true;
            cs[6] = null;
            if (ignoreCase && inUnicode) {
              if (first.code <= 0x017f && second.code >= 0x017f) csAddCode(cs, 0x017f, true, true);
              if (first.code <= 0x212a && second.code >= 0x212a) csAddCode(cs, 0x212a, true, true);
            }
          }
          p = second.end;
          continue;
        }
        // Range against shorthand (Annex B): conservatively include endpoints, '-' and shorthand
        mergeItem(first);
        csAddCode(cs, 45, ignoreCase, inUnicode);
        mergeItem(second);
        p = second.end;
        continue;
      }
      mergeItem(first);
    }

    if (p >= source.length || source[p] !== "]") return null;

    if (negated) {
      // Structural soundness invariant: never bitwise-invert an over-approximated set
      if (hasApprox) {
        return { end: p + 1, cs: CS_ALL };
      }
      return {
        end: p + 1,
        cs: [
          ~cs[0] >>> 0,
          ~cs[1] >>> 0,
          ~cs[2] >>> 0,
          ~cs[3] >>> 0,
          !coversAllNonAsciiSpace,
          !coversAllNonAsciiNonSpace,
          null
        ]
      };
    }
    return { end: p + 1, cs };
  };

  // List of active preceding variable-repeat entries: { cs, seps } (capped at 16 distinct entries).
  // `seps` records mandatory non-empty charsets observed after `cs`; if any mandatory separator
  // since `cs` is disjoint from a subsequent variable repeat `B`, `B` runs cannot overlap across
  // distinct separator positions (Disjoint-Separator Barrier -> O(N) linear time).
  const makePrevEntry = (cs, seps = []) => ({ cs, seps });
  const clonePrevEntry = (e) => ({ cs: e.cs, seps: e.seps.length > 0 ? e.seps.slice() : [] });
  const sepsEqual = (a, b) => a.length === b.length && a.every((x, idx) => csEquals(x, b[idx]));

  const addPrevEntry = (list, entry) => {
    if (!entry || !entry.cs || csIsEmpty(entry.cs)) return;
    if (list.length === 1 && csEquals(list[0].cs, CS_ALL) && list[0].seps.length === 0) return;
    if ((csEquals(entry.cs, CS_ALL) && entry.seps.length === 0) || list.length >= 16) {
      list.length = 0;
      list.push(makePrevEntry(CS_ALL, []));
      return;
    }
    for (let idx = 0; idx < list.length; idx++) {
      const existing = list[idx];
      if (!csEquals(existing.cs, entry.cs)) continue;
      if (existing.seps.length === 0) return;
      if (entry.seps.length === 0) {
        list[idx] = makePrevEntry(entry.cs, []);
        return;
      }
      if (sepsEqual(existing.seps, entry.seps)) return;
    }
    list.push(clonePrevEntry(entry));
  };

  const clonePrevList = (list) => (list && list.length > 0 ? list.map(clonePrevEntry) : null);

  const unionPrevLists = (a, b) => {
    if (!a || a.length === 0) return clonePrevList(b);
    if (!b || b.length === 0) return clonePrevList(a);
    const out = a.map(clonePrevEntry);
    for (const item of b) addPrevEntry(out, item);
    return out;
  };

  const entryConflictsWithCs = (entry, cs) => {
    if (!csOverlaps(entry.cs, cs)) return false;
    for (const sep of entry.seps) {
      if (!csOverlaps(sep, cs)) return false;
    }
    return true;
  };

  const prevOverlapsCs = (prevList, cs) => {
    if (!prevList || prevList.length === 0 || !cs || csIsEmpty(cs)) return false;
    for (const p of prevList) {
      if (entryConflictsWithCs(p, cs)) return true;
    }
    return false;
  };

  const rawPrevOverlapsCs = (prevList, cs) => {
    if (!prevList || prevList.length === 0 || !cs || csIsEmpty(cs)) return false;
    for (const p of prevList) {
      if (csOverlaps(p.cs, cs)) return true;
    }
    return false;
  };

  const retainOverlappingPrev = (prevList, cs) => {
    if (!prevList || prevList.length === 0 || !cs || csIsEmpty(cs)) return null;
    let kept = null;
    for (const p of prevList) {
      if (csOverlaps(p.cs, cs)) {
        if (!kept) kept = [];
        addPrevEntry(kept, p);
      }
    }
    return kept;
  };

  const filterOverlappingPrev = (prevList, cs) => {
    if (!prevList || prevList.length === 0) return null;
    if (!cs || csIsEmpty(cs)) return null;
    let kept = null;
    for (const p of prevList) {
      if (csOverlaps(p.cs, cs)) {
        if (!kept) kept = [];
        const nextSeps = p.seps.length > 0 ? p.seps.slice() : [];
        if (nextSeps.length < 4 && !nextSeps.some((s) => csEquals(s, cs))) {
          nextSeps.push(cs);
        }
        addPrevEntry(kept, makePrevEntry(p.cs, nextSeps));
      }
    }
    return kept;
  };

  const foldAltBranch = (raw, ignoreCase = true, unicode = false) => {
    if (!ignoreCase) return raw;
    if (!unicode) {
      // ECMA-262 non-/u /i Canonicalize: single-UTF16-unit toUpperCase(), never folding non-ASCII to ASCII
      let out = "";
      for (let idx = 0; idx < raw.length; idx++) {
        const ch = raw[idx];
        const code = raw.charCodeAt(idx);
        const hi = ch.toUpperCase();
        if (hi.length === 1 && !(code >= 128 && hi.charCodeAt(0) < 128)) {
          out += hi;
        } else {
          out += ch;
        }
      }
      return out;
    }
    // ECMA-262 /u & /v Unicode Simple CaseFolding (canonicalize via upper->lower + special ASCII folds)
    let out = "";
    for (const ch of raw) {
      const cp = ch.codePointAt(0);
      if (cp === 0x017f) {
        out += "s";
      } else if (cp === 0x212a) {
        out += "k";
      } else {
        const hi = ch.toUpperCase();
        const lo = ch.toLowerCase();
        if (hi.length === 1) {
          const hiLo = hi.toLowerCase();
          out += hiLo.length === 1 ? hiLo : hi;
        } else if (lo.length === 1) {
          out += lo;
        } else {
          out += ch;
        }
      }
    }
    return out;
  };

  const hasAmbiguousAlternation = (branches, ignoreCase = true, unicode = false) => {
    if (branches.length < 2) return false;
    const seen = new Set();
    const seenFirstCs = [];
    for (const raw of branches) {
      if (!raw) return true;
      // Wildcards / character classes / escapes / anchors / nested groups in quantified alternation risk exponential overlap
      if (/[.[\\+*?{(^$]/.test(raw)) return true;
      const b = foldAltBranch(raw, ignoreCase, unicode);
      if (seen.has(b)) return true;
      for (const prev of seen) {
        if (prev.startsWith(b) || b.startsWith(prev)) return true;
      }
      const firstCode = unicode ? raw.codePointAt(0) : raw.charCodeAt(0);
      const firstCs = csFromCode(firstCode, ignoreCase, unicode);
      for (const prevCs of seenFirstCs) {
        if (csOverlaps(prevCs, firstCs)) return true;
      }
      seen.add(b);
      seenFirstCs.push(firstCs);
    }
    return false;
  };

  // Total non-deterministic branching budget (2^12 = 4096 max paths) covering `?`, `{0,1}`,
  // nullable alternations `(a|)`, and chained non-quantified ambiguous alternations `(a|aa)...`.
  const MAX_NONDET_CHOICE_BITS = 12;
  let nonDetChoiceBits = 0;
  let unanchoredVarRepeatCharged = false;
  let unanchoredFixedOverlapCharged = false;
  let anchoredOverlapPenaltyCharged = false;
  let barrierBypassCount = 0;
  // Track optional / ambiguous choices seen before a later overlapping variable or fixed repeat
  // so patterns like `a?a?a?a?a+!` or `a?a?...a{12}!` cannot bypass overlap penalties.
  let preOptionalChoices = [];
  // Allow at most one start-anchored non-dotAll `\s+.*` / `\s+.+` idiom per branch (e.g. `^\s*(?:FAIL|PASS)\s+.*\(12ms\)$`),
  // never unanchored (which is O(N^3)), never multiline/dotAll, and never inside lookarounds or repeating groups.
  let spaceWildcardUsed = false;

  const clonePreOpt = (list) =>
    list.map((e) => ({
      cs: csClone(e.cs),
      bits: e.bits,
      unanchored: e.unanchored,
      upgraded: e.upgraded,
      overlapCount: e.overlapCount || 0
    }));

  const mergePreOptionalInto = (target, src) => {
    for (const item of src) {
      const dup = target.find(
        (t) => t.bits === item.bits && t.unanchored === item.unanchored && csEquals(t.cs, item.cs)
      );
      if (dup) {
        dup.overlapCount = Math.max(dup.overlapCount || 0, item.overlapCount || 0);
        continue;
      }
      if (target.length >= 16) {
        // Never drop budget tracking past cap: conservatively fold into last bucket
        const last = target[target.length - 1];
        csUnionInto(last.cs, item.cs);
        last.bits = Math.min(MAX_NONDET_CHOICE_BITS, last.bits + item.bits);
        last.unanchored = last.unanchored || item.unanchored;
        last.upgraded = false;
        last.overlapCount = Math.max(last.overlapCount || 0, item.overlapCount || 0);
      } else {
        target.push({
          cs: csClone(item.cs),
          bits: item.bits,
          unanchored: item.unanchored,
          upgraded: false,
          overlapCount: item.overlapCount || 0
        });
      }
    }
  };

  const makeFrame = (
    incomingPrev,
    isLookaround = false,
    inMultiline = false,
    inDotAll = false,
    incomingAnchoredStart = false,
    inIgnoreCase = true,
    inUnicode = false
  ) => ({
    isLookaround,
    inMultiline,
    inDotAll,
    inIgnoreCase,
    inUnicode,
    incomingAnchoredStart,
    curAnchoredStart: incomingAnchoredStart,
    allBranchesAnchored: true,
    lookaroundVarPrevs: null,
    incomingPrev: clonePrevList(incomingPrev),
    curPrev: clonePrevList(incomingPrev),
    curEmpty: true,
    branchEndPrevs: [],
    canMatchEmpty: false,
    allChars: csEmpty(),
    startCs: csEmpty(),
    hasAtoms: false,
    hasQuantifier: false,
    hasOptionalQuantifier: false,
    hasNestedGroup: false,
    usedSpaceWildcard: false,
    hasAlternation: false,
    hasAmbiguousAlt: false,
    branches: [],
    curBranch: "",
    incomingNonDetBits: nonDetChoiceBits,
    branchMaxNonDetBits: nonDetChoiceBits,
    incomingUnanchoredCharged: unanchoredVarRepeatCharged,
    branchAnyUnanchoredCharged: unanchoredVarRepeatCharged,
    incomingUnanchoredFixedOverlapCharged: unanchoredFixedOverlapCharged,
    branchAnyUnanchoredFixedOverlapCharged: unanchoredFixedOverlapCharged,
    incomingAnchoredOverlapCharged: anchoredOverlapPenaltyCharged,
    branchAnyAnchoredOverlapCharged: anchoredOverlapPenaltyCharged,
    incomingBarrierBypass: barrierBypassCount,
    branchMaxBarrierBypass: barrierBypassCount,
    incomingSpaceWildcard: spaceWildcardUsed,
    branchAnySpaceWildcard: spaceWildcardUsed,
    incomingPreOptionalChoices: clonePreOpt(preOptionalChoices),
    branchMergedPreOptionalChoices: clonePreOpt(preOptionalChoices)
  });

  const stack = [makeFrame(null, false, rootMultiline, rootDotAll, false, rootIgnoreCase, rootUnicode)];

  const consumeNonDetBits = (bits) => {
    nonDetChoiceBits += bits;
    return nonDetChoiceBits <= MAX_NONDET_CHOICE_BITS;
  };

  const recordPreOptionalChoice = (cs, bits, unanchored) => {
    if (!cs || csIsEmpty(cs) || bits <= 0) return;
    if (preOptionalChoices.length >= 16) {
      const last = preOptionalChoices[preOptionalChoices.length - 1];
      csUnionInto(last.cs, cs);
      last.bits = Math.min(MAX_NONDET_CHOICE_BITS, last.bits + bits);
      last.unanchored = last.unanchored || unanchored;
      last.upgraded = false;
      return;
    }
    preOptionalChoices.push({ cs: csClone(cs), bits, unanchored, upgraded: false, overlapCount: 0 });
  };

  const chargeFixedOverlapInteraction = (targetCs, repeatCount, isAnchored) => {
    if (!targetCs || csIsEmpty(targetCs) || preOptionalChoices.length === 0 || repeatCount <= 0) {
      return true;
    }
    if (!isAnchored) {
      let anyUnanchoredOverlap = false;
      for (const entry of preOptionalChoices) {
        if (!entry.unanchored || !csOverlaps(entry.cs, targetCs)) continue;
        anyUnanchoredOverlap = true;
        entry.overlapCount = (entry.overlapCount || 0) + repeatCount;
        if (!entry.upgraded && entry.overlapCount >= 2) {
          entry.upgraded = true;
          if (!consumeNonDetBits(entry.bits)) return false;
        }
      }
      if (anyUnanchoredOverlap && repeatCount >= 2 && !unanchoredFixedOverlapCharged) {
        unanchoredFixedOverlapCharged = true;
        const bonus = Math.min(4, Math.ceil(Math.log2(repeatCount)));
        if (!consumeNonDetBits(bonus)) return false;
      }
    } else if (repeatCount >= 2 && !spaceWildcardUsed && !anchoredOverlapPenaltyCharged) {
      for (const entry of preOptionalChoices) {
        if (csOverlaps(entry.cs, targetCs)) {
          anchoredOverlapPenaltyCharged = true;
          if (!consumeNonDetBits(4)) return false;
          break;
        }
      }
    }
    return true;
  };

  const chargeVarRepeatInteraction = (repeatCs, isAnchored) => {
    if (!isAnchored) {
      if (!unanchoredVarRepeatCharged) {
        unanchoredVarRepeatCharged = true;
        if (!consumeNonDetBits(8)) return false;
      }
      for (const entry of preOptionalChoices) {
        if (!entry.upgraded && csOverlaps(entry.cs, repeatCs)) {
          entry.upgraded = true;
          if (!consumeNonDetBits(entry.bits)) return false;
        }
      }
    } else if (!spaceWildcardUsed && !anchoredOverlapPenaltyCharged) {
      for (const entry of preOptionalChoices) {
        if (csOverlaps(entry.cs, repeatCs)) {
          anchoredOverlapPenaltyCharged = true;
          if (!consumeNonDetBits(4)) return false;
          break;
        }
      }
    }
    return true;
  };

  const chargeBarrierBypass = (activePrev, repeatCs, isAnchored) => {
    if (!isAnchored && repeatCs && repeatCs[5] && activePrev) {
      let broadOverlaps = 0;
      for (const p of activePrev) {
        if (p.cs[5] && csOverlaps(p.cs, repeatCs)) broadOverlaps += 1;
      }
      if (broadOverlaps >= 2) return false;
    }
    barrierBypassCount += 1;
    return barrierBypassCount <= 3;
  };

  const chargeOptionalChoice = (choiceCs, baseBits, activePrev, isAnchored) => {
    const overlapsPrev = rawPrevOverlapsCs(activePrev, choiceCs);
    if (!isAnchored) {
      if (overlapsPrev) {
        const mult = barrierBypassCount >= 3 && prevOverlapsCs(activePrev, choiceCs) ? 3 : 2;
        return consumeNonDetBits(baseBits * mult);
      }
      let overlappingOptBits = 0;
      if (choiceCs && !csIsEmpty(choiceCs)) {
        for (const entry of preOptionalChoices) {
          if (entry.unanchored && csOverlaps(entry.cs, choiceCs)) {
            overlappingOptBits += entry.bits;
          }
        }
      }
      recordPreOptionalChoice(choiceCs, baseBits, true);
      const effectiveBits = overlappingOptBits >= 6 ? baseBits * 2 : baseBits;
      return consumeNonDetBits(effectiveBits);
    }
    if (spaceWildcardUsed && prevOverlapsCs(activePrev, choiceCs)) {
      return consumeNonDetBits(baseBits * 2);
    }
    if (overlapsPrev && !spaceWildcardUsed && !anchoredOverlapPenaltyCharged) {
      anchoredOverlapPenaltyCharged = true;
      if (!consumeNonDetBits(4)) return false;
    } else if (!overlapsPrev) {
      recordPreOptionalChoice(choiceCs, baseBits, false);
    }
    return consumeNonDetBits(baseBits);
  };

  const recordLookaroundVarRepeat = (nextList) => {
    if (!nextList || nextList.length === 0) return;
    for (let k = stack.length - 1; k >= 1; k--) {
      if (stack[k].isLookaround) {
        stack[k].lookaroundVarPrevs = unionPrevLists(stack[k].lookaroundVarPrevs, nextList);
        break;
      }
    }
  };

  const consumeAtom = (atomCs, q, isZeroWidth = false) => {
    const top = stack[stack.length - 1];
    if (isZeroWidth) {
      if (q && q.isRepeating) return false;
      return true;
    }
    if (top.curEmpty) {
      csUnionInto(top.startCs, atomCs);
    }
    top.hasAtoms = true;
    csUnionInto(top.allChars, atomCs);
    if (q) {
      if (readQuantifier(source, q.end)) return false;
      top.hasQuantifier = true;
      if (q.minZero) top.hasOptionalQuantifier = true;
      if (q.isVariableRepeat) {
        if (!chargeVarRepeatInteraction(atomCs, top.curAnchoredStart)) return false;
        if (prevOverlapsCs(top.curPrev, atomCs)) {
          const isSingleSpaceWildcard =
            !spaceWildcardUsed &&
            top.curAnchoredStart &&
            !top.inMultiline &&
            !top.inDotAll &&
            csEquals(atomCs, CS_DOT) &&
            !stack.some((f) => f.isLookaround) &&
            top.curPrev &&
            top.curPrev.length > 0 &&
            top.curPrev.every((p) => csEquals(p.cs, CS_SPACE));
          if (!isSingleSpaceWildcard) return false;
          const spaceCost = anchoredOverlapPenaltyCharged ? 5 : 9;
          if (!consumeNonDetBits(spaceCost)) return false;
          for (const entry of preOptionalChoices) {
            if (!entry.upgraded && (csOverlaps(entry.cs, atomCs) || csOverlaps(entry.cs, CS_SPACE))) {
              entry.upgraded = true;
              if (!consumeNonDetBits(entry.bits)) return false;
            }
          }
          spaceWildcardUsed = true;
          top.usedSpaceWildcard = true;
        } else if (rawPrevOverlapsCs(top.curPrev, atomCs)) {
          if (!chargeBarrierBypass(top.curPrev, atomCs, top.curAnchoredStart)) return false;
        }
        const nextList = csIsEmpty(atomCs) ? null : [makePrevEntry(atomCs, [])];
        recordLookaroundVarRepeat(nextList);
        const retained = retainOverlappingPrev(top.curPrev, atomCs);
        top.curPrev = q.minZero
          ? unionPrevLists(top.curPrev, nextList)
          : unionPrevLists(retained, nextList);
        if (!q.minZero) top.curEmpty = false;
      } else if (!q.minZero) {
        const repeatCount = Number.isFinite(q.min) && q.min > 0 ? q.min : 1;
        if (!chargeFixedOverlapInteraction(atomCs, repeatCount, top.curAnchoredStart)) return false;
        top.curPrev = filterOverlappingPrev(top.curPrev, atomCs);
        top.curEmpty = false;
      } else if (!chargeOptionalChoice(atomCs, 1, top.curPrev, top.curAnchoredStart)) {
        return false;
      }
    } else {
      if (!chargeFixedOverlapInteraction(atomCs, 1, top.curAnchoredStart)) return false;
      top.curPrev = filterOverlappingPrev(top.curPrev, atomCs);
      top.curEmpty = false;
    }
    return true;
  };

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const top = stack[stack.length - 1];

    if (ch === "\\") {
      const esc = parseEscape(i, false, top.inIgnoreCase, top.inUnicode);
      if (!esc) return false;
      const q = readQuantifier(source, esc.end);
      if (q?.invalid) return false;
      if (stack.length > 1) {
        top.curBranch += source.slice(i, q ? q.end : esc.end);
      }
      if (!consumeAtom(esc.cs, q, Boolean(esc.isZeroWidth))) return false;
      i = (q ? q.end : esc.end) - 1;
      continue;
    }

    if (ch === "[") {
      const cc = parseCharClass(i, top.inIgnoreCase, top.inUnicode);
      if (!cc) return false;
      const q = readQuantifier(source, cc.end);
      if (q?.invalid) return false;
      if (stack.length > 1) {
        top.curBranch += "[" + (q ? source.slice(cc.end, q.end) : "");
      }
      if (!consumeAtom(cc.cs, q, false)) return false;
      i = (q ? q.end : cc.end) - 1;
      continue;
    }

    if (ch === "(") {
      // Root frame occupies index 0 -> allow up to 6 nested groups
      if (stack.length >= 7) return false;
      let isLookaround = false;
      let childMultiline = top.inMultiline;
      let childDotAll = top.inDotAll;
      let childIgnoreCase = top.inIgnoreCase;
      if (source[i + 1] === "?") {
        if (source[i + 2] === ":") {
          i += 2;
        } else if (source[i + 2] === "=" || source[i + 2] === "!") {
          isLookaround = true;
          i += 2;
        } else if (source[i + 2] === "<" && (source[i + 3] === "=" || source[i + 3] === "!")) {
          isLookaround = true;
          i += 3;
        } else if (source[i + 2] === "<") {
          const closeAngle = source.indexOf(">", i + 3);
          if (closeAngle === -1) return false;
          i = closeAngle;
        } else {
          // ES2025 inline modifier group (?ims-ims:...)
          const modMatch = /^([ims]*)(?:-([ims]*))?:/.exec(source.slice(i + 2));
          if (!modMatch) return false;
          const enableFlags = modMatch[1] || "";
          const disableFlags = modMatch[2] || "";
          if (enableFlags.includes("i")) childIgnoreCase = true;
          if (disableFlags.includes("i")) childIgnoreCase = false;
          if (enableFlags.includes("m")) childMultiline = true;
          if (disableFlags.includes("m")) childMultiline = false;
          if (enableFlags.includes("s")) childDotAll = true;
          if (disableFlags.includes("s")) childDotAll = false;
          i += 1 + modMatch[0].length;
        }
      }
      if (isLookaround && stack.some((f) => f.isLookaround)) {
        // Disallow nested lookarounds (`(?=...(?!...))` / `(?=...(?=...)...)`) to prevent O(N^k) backtracking
        return false;
      }
      // Inherit active `top.curPrev` into lookarounds too so `\w+(?=\w+...)` cannot bypass overlap checks
      stack.push(
        makeFrame(
          top.curPrev,
          isLookaround,
          childMultiline,
          childDotAll,
          top.curAnchoredStart,
          childIgnoreCase,
          top.inUnicode
        )
      );
      continue;
    }

    if (ch === "|") {
      top.hasAlternation = true;
      top.branches.push(top.curBranch);
      top.curBranch = "";
      top.branchEndPrevs.push(top.curPrev);
      if (top.curEmpty) top.canMatchEmpty = true;
      top.allBranchesAnchored = top.allBranchesAnchored && top.curAnchoredStart;
      top.curAnchoredStart = top.incomingAnchoredStart;
      top.curPrev = clonePrevList(top.incomingPrev);
      top.curEmpty = true;
      // Record branch maxima and reset per-branch budgets back to frame entry for the next alternative
      top.branchMaxNonDetBits = Math.max(top.branchMaxNonDetBits, nonDetChoiceBits);
      top.branchAnyUnanchoredCharged = top.branchAnyUnanchoredCharged || unanchoredVarRepeatCharged;
      top.branchAnyUnanchoredFixedOverlapCharged =
        top.branchAnyUnanchoredFixedOverlapCharged || unanchoredFixedOverlapCharged;
      top.branchAnyAnchoredOverlapCharged = top.branchAnyAnchoredOverlapCharged || anchoredOverlapPenaltyCharged;
      top.branchMaxBarrierBypass = Math.max(top.branchMaxBarrierBypass, barrierBypassCount);
      top.branchAnySpaceWildcard = top.branchAnySpaceWildcard || spaceWildcardUsed;
      mergePreOptionalInto(top.branchMergedPreOptionalChoices, preOptionalChoices);
      nonDetChoiceBits = top.incomingNonDetBits;
      unanchoredVarRepeatCharged = top.incomingUnanchoredCharged;
      unanchoredFixedOverlapCharged = top.incomingUnanchoredFixedOverlapCharged;
      anchoredOverlapPenaltyCharged = top.incomingAnchoredOverlapCharged;
      barrierBypassCount = top.incomingBarrierBypass;
      spaceWildcardUsed = top.incomingSpaceWildcard;
      preOptionalChoices = clonePreOpt(top.incomingPreOptionalChoices);
      continue;
    }

    if (ch === ")") {
      if (stack.length <= 1) return false;
      const frame = stack.pop();
      const parent = stack[stack.length - 1];
      frame.branches.push(frame.curBranch);
      frame.branchEndPrevs.push(frame.curPrev);
      if (frame.curEmpty) frame.canMatchEmpty = true;
      frame.allBranchesAnchored = frame.allBranchesAnchored && frame.curAnchoredStart;

      // Combine branch-scoped budgets using worst-case max/OR across alternatives
      if (frame.hasAlternation) {
        nonDetChoiceBits = Math.max(frame.branchMaxNonDetBits, nonDetChoiceBits);
        unanchoredVarRepeatCharged = frame.branchAnyUnanchoredCharged || unanchoredVarRepeatCharged;
        unanchoredFixedOverlapCharged =
          frame.branchAnyUnanchoredFixedOverlapCharged || unanchoredFixedOverlapCharged;
        anchoredOverlapPenaltyCharged = frame.branchAnyAnchoredOverlapCharged || anchoredOverlapPenaltyCharged;
        barrierBypassCount = Math.max(frame.branchMaxBarrierBypass, barrierBypassCount);
        spaceWildcardUsed = frame.branchAnySpaceWildcard || spaceWildcardUsed;
        mergePreOptionalInto(frame.branchMergedPreOptionalChoices, preOptionalChoices);
        preOptionalChoices = frame.branchMergedPreOptionalChoices;
      }

      const selfAmbiguous =
        frame.hasAlternation && hasAmbiguousAlternation(frame.branches, frame.inIgnoreCase, frame.inUnicode);
      const groupHasAmbiguousAlt = frame.hasAmbiguousAlt || selfAmbiguous;

      let outgoingPrev = null;
      for (const branchPrev of frame.branchEndPrevs) {
        outgoingPrev = unionPrevLists(outgoingPrev, branchPrev);
      }

      const q = readQuantifier(source, i + 1);
      if (q?.invalid) return false;
      if (q && readQuantifier(source, q.end)) return false;

      let safeBoundedGroup = false;
      if (q && q.isRepeating) {
        if (frame.isLookaround) return false;
        if (groupHasAmbiguousAlt) return false;
        if (
          frame.hasAlternation &&
          (frame.branches.some((b) => /[^\x00-\x7f]/.test(b)) || csHasNonAscii(frame.allChars))
        ) {
          // Conservatively reject quantified alternations containing non-ASCII characters
          return false;
        }
        if (frame.canMatchEmpty) return false;
        if (frame.hasQuantifier) {
          // Allow safe small bounded repeating groups with disjoint inter-iteration boundaries
          // (e.g. `^(?:\d+\.){2}\d+$`, `(?:\w+\s+){1,3}failed`, `^(?:\d{1,3}\.){3}\d{1,3}$`)
          // while rejecting unbounded/nested/alternating/self-overlapping groups like `(a+)+`, `(.*a){10}`, `(\w+\s*)+`.
          safeBoundedGroup =
            !q.isUnbounded &&
            Number.isFinite(q.max) &&
            q.max <= 8 &&
            !frame.hasAlternation &&
            !frame.hasNestedGroup &&
            !frame.hasOptionalQuantifier &&
            !frame.usedSpaceWildcard &&
            !csIsEmpty(frame.startCs) &&
            !rawPrevOverlapsCs(outgoingPrev, frame.startCs);
          if (!safeBoundedGroup) return false;
        }
      }

      parent.hasNestedGroup = true;
      if (frame.hasQuantifier || q) {
        parent.hasQuantifier = true;
      }
      if (frame.hasOptionalQuantifier || (q && q.minZero)) {
        parent.hasOptionalQuantifier = true;
      }
      if (frame.usedSpaceWildcard) {
        parent.usedSpaceWildcard = true;
      }
      if (groupHasAmbiguousAlt) {
        parent.hasAmbiguousAlt = true;
      }
      if (stack.length > 1) {
        parent.curBranch += `(${frame.branches.join("|")})`;
        if (q) parent.curBranch += source.slice(i + 1, q.end);
      }

      if (frame.isLookaround) {
        // Reject optional lookarounds (`(?=...) ?` / `{0,1}`) and still charge ambiguous alternations inside lookarounds
        if (q && q.minZero) return false;
        if (frame.hasAlternation && (selfAmbiguous || frame.canMatchEmpty)) {
          const altBits = Math.max(1, Math.ceil(Math.log2(frame.branches.length)));
          if (!chargeOptionalChoice(frame.allChars, altBits, frame.incomingPrev, parent.curAnchoredStart)) {
            return false;
          }
        }
        // Propagate any variable repeats inside a lookaround back to the parent so patterns like
        // `(?<=\w+)\w+`, `(?=a+b)a+`, or `(?=.*x)(?=.*y)` cannot bypass overlap checks on exit.
        if (frame.lookaroundVarPrevs) {
          parent.curPrev = unionPrevLists(parent.curPrev, frame.lookaroundVarPrevs);
        }
      } else {
        if (frame.hasAtoms) {
          if (parent.curEmpty) {
            csUnionInto(parent.startCs, frame.startCs);
          }
          parent.hasAtoms = true;
          csUnionInto(parent.allChars, frame.allChars);
        }
        if (q && q.isVariableRepeat) {
          const groupCs = frame.hasAtoms ? csClone(frame.allChars) : CS_ALL;
          const canUseStartCsEntry =
            frame.hasAtoms &&
            !frame.canMatchEmpty &&
            !frame.hasAlternation &&
            !frame.hasNestedGroup &&
            !frame.hasOptionalQuantifier &&
            !frame.usedSpaceWildcard &&
            !csIsEmpty(frame.startCs) &&
            (!frame.hasQuantifier || safeBoundedGroup) &&
            !rawPrevOverlapsCs(frame.incomingPrev, frame.startCs);
          const entryCs = canUseStartCsEntry ? frame.startCs : groupCs;
          if (!chargeVarRepeatInteraction(groupCs, parent.curAnchoredStart)) return false;
          if (prevOverlapsCs(frame.incomingPrev, entryCs)) return false;
          if (rawPrevOverlapsCs(frame.incomingPrev, entryCs)) {
            if (!chargeBarrierBypass(frame.incomingPrev, entryCs, parent.curAnchoredStart)) return false;
          }
          const nextList = csIsEmpty(groupCs) ? null : [makePrevEntry(groupCs, [])];
          recordLookaroundVarRepeat(nextList);
          const retained = retainOverlappingPrev(frame.incomingPrev, groupCs);
          parent.curPrev = q.minZero
            ? unionPrevLists(frame.incomingPrev, nextList)
            : unionPrevLists(retained, nextList);
          if (!q.minZero && !frame.canMatchEmpty) {
            parent.curEmpty = false;
          }
        } else {
          // Account for non-deterministic choice points in chained non-quantified alternations
          // such as `(a|aa)(a|aa)...` or `(a|)(a|)...`
          if (frame.hasAlternation && (selfAmbiguous || frame.canMatchEmpty)) {
            const altBits = Math.max(1, Math.ceil(Math.log2(frame.branches.length)));
            if (!chargeOptionalChoice(frame.allChars, altBits, frame.incomingPrev, parent.curAnchoredStart)) {
              return false;
            }
          }
          let mergedPrev = outgoingPrev;
          if (q && q.minZero) {
            const optGroupCs = frame.hasAtoms ? frame.allChars : null;
            if (!chargeOptionalChoice(optGroupCs, 1, frame.incomingPrev, parent.curAnchoredStart)) return false;
            mergedPrev = unionPrevLists(mergedPrev, frame.incomingPrev);
          } else {
            if (q && q.isRepeating && frame.hasAtoms) {
              const groupRepeatCount = Number.isFinite(q.min) && q.min > 0 ? q.min : 2;
              if (!chargeFixedOverlapInteraction(frame.allChars, groupRepeatCount, parent.curAnchoredStart)) {
                return false;
              }
            }
            if (frame.allBranchesAnchored) {
              parent.curAnchoredStart = true;
            }
            if (!frame.canMatchEmpty) {
              parent.curEmpty = false;
            }
          }
          parent.curPrev = mergedPrev;
        }
      }

      if (q) {
        i = q.end - 1;
      }
      continue;
    }

    if (ch === ".") {
      const q = readQuantifier(source, i + 1);
      if (q?.invalid) return false;
      const dotCs = top.inDotAll ? CS_ALL : CS_DOT;
      if (!consumeAtom(dotCs, q, false)) return false;
      if (stack.length > 1) {
        top.curBranch += ".";
        if (q) top.curBranch += source.slice(i + 1, q.end);
      }
      if (q) i = q.end - 1;
      continue;
    }

    if (ch === "+" || ch === "*" || ch === "?" || ch === "{") {
      const q = readQuantifier(source, i);
      if (q?.invalid) return false;
      if (q) {
        top.hasQuantifier = true;
        if (readQuantifier(source, q.end)) return false;
        if (stack.length > 1) top.curBranch += source.slice(i, q.end);
        i = q.end - 1;
        continue;
      }
    }

    if (ch === "^" || ch === "$") {
      const anchorQ = readQuantifier(source, i + 1);
      if (anchorQ?.invalid || (anchorQ && anchorQ.isRepeating)) return false;
      if (stack.length > 1) top.curBranch += ch;
      // Only reset overlap tracking when NOT in multiline mode (where ^/$ match every newline)
      // and NOT inside a lookaround (where ^/$ do not stop outer variable repeats from re-running lookarounds).
      const insideLookaround = top.isLookaround || stack.some((f) => f.isLookaround);
      if (!top.inMultiline && !insideLookaround) {
        top.curPrev = null;
        if (ch === "^" && top.curEmpty) {
          top.curAnchoredStart = true;
        }
      }
      if (anchorQ) i = anchorQ.end - 1;
      continue;
    }

    let litCode = ch.charCodeAt(0);
    let litLen = 1;
    if (top.inUnicode && litCode >= 0xd800 && litCode <= 0xdbff && i + 1 < source.length) {
      const nextCode = source.charCodeAt(i + 1);
      if (nextCode >= 0xdc00 && nextCode <= 0xdfff) {
        litCode = source.codePointAt(i);
        litLen = 2;
      }
    }
    if (stack.length > 1) {
      top.curBranch += source.slice(i, i + litLen);
    }
    const litQ = readQuantifier(source, i + litLen);
    if (litQ?.invalid) return false;
    if (!consumeAtom(csFromCode(litCode, top.inIgnoreCase, top.inUnicode), litQ, false)) return false;
    if (litQ) {
      if (stack.length > 1) {
        top.curBranch += source.slice(i + litLen, litQ.end);
      }
      i = litQ.end - 1;
    } else if (litLen === 2) {
      i += 1;
    }
  }

  if (stack.length !== 1) return false;

  try {
    new RegExp(source, flags);
    return true;
  } catch {
    return false;
  }
}
