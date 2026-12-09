const ASCII_TOKEN_CHAR = new Uint8Array(128);
export const ASCII_ALNUM_LOWER = new Uint8Array(128);
for (let i = 0; i < 128; i++) {
  if ((i >= 48 && i <= 57) || (i >= 65 && i <= 90) || (i >= 97 && i <= 122)) {
    ASCII_TOKEN_CHAR[i] = 1;
  }
  if ((i >= 48 && i <= 57) || (i >= 97 && i <= 122)) {
    ASCII_ALNUM_LOWER[i] = 1;
  }
}

const UNICODE_TOKEN_RE = /^[\p{L}\p{N}\p{M}\p{Co}]$/u;
const COMBINING_DIACRITIC_RE = /\p{Mn}+/gu;
export const TRICKY_FOLD_RE = /[\u00df\u0130\u0131\u017f\u03c2\u13a0-\u13ff\u1e9e\u212a\u212b\uab70-\uabbf\ud800-\udfff]/;
export const SQLITE_FOLD_DIFF_RE = /[\u017f\u03c2\u13a0-\u13ff]/;
export const SHORT_CJK_EXACT_RE = /^[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]{2}$/;
export const PORTER_QUERY_TOK_RE = /[a-zA-Z0-9_\u0080-\uffff]+/g;
export const TRI_QUERY_TOK_RE = /[a-zA-Z0-9_\u0080-\uffff]{3,}/g;
export const CTRL_CHAR_RE = /[\x00-\x1f]/g;

const STEP2_RULES = [
  ["ational", "ate"],
  ["tional", "tion"],
  ["enci", "ence"],
  ["anci", "ance"],
  ["izer", "ize"],
  ["bli", "ble"],
  ["alli", "al"],
  ["entli", "ent"],
  ["eli", "e"],
  ["ousli", "ous"],
  ["ization", "ize"],
  ["ation", "ate"],
  ["ator", "ate"],
  ["alism", "al"],
  ["iveness", "ive"],
  ["fulness", "ful"],
  ["ousness", "ous"],
  ["aliti", "al"],
  ["iviti", "ive"],
  ["biliti", "ble"],
  ["logi", "log"]
];

const STEP3_RULES = [
  ["icate", "ic"],
  ["ative", ""],
  ["alize", "al"],
  ["iciti", "ic"],
  ["ical", "ic"],
  ["ful", ""],
  ["ness", ""]
];

const STEP4_SUFFIXES = [
  "al",
  "ance",
  "ence",
  "er",
  "ic",
  "able",
  "ible",
  "ant",
  "ement",
  "ment",
  "ent",
  "ion",
  "ou",
  "ism",
  "ate",
  "iti",
  "ous",
  "ive",
  "ize"
];

export function isPureAscii(str) {
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) >= 128) return false;
  }
  return true;
}

export function isLowerAsciiAlnum(str) {
  const n = str.length;
  for (let i = 0; i < n; i++) {
    const c = str.charCodeAt(i);
    if (c >= 128 || ASCII_ALNUM_LOWER[c] === 0) return false;
  }
  return n > 0;
}

export function asciiLower(str) {
  if (!str) return "";
  const len = str.length;
  let hasUpper = false;
  let pureAscii = true;
  for (let i = 0; i < len; i++) {
    const c = str.charCodeAt(i);
    if (c >= 128) pureAscii = false;
    else if (c >= 65 && c <= 90) hasUpper = true;
  }
  if (!hasUpper) return str;
  if (pureAscii) return str.toLowerCase();
  return str.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
}

export function normalizeWorktreePathForMatch(p, platform = process.platform) {
  if (typeof p !== "string") return "";
  const trimmed = p.trim();
  if (!trimmed) return "";
  if (platform === "win32") {
    const stripped = trimmed.replace(/[\\/]+$/, "").replace(/\\/g, "/");
    return stripped.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
  }
  const stripped = trimmed.replace(/\/+$/, "");
  return !stripped && trimmed.startsWith("/") ? "/" : stripped;
}

export function sqliteFoldText(str) {
  let out = "";
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c === 0x017f) out += "s";
    else if (c === 0x03c2) out += "\u03c3";
    else if (c >= 0x13a0 && c <= 0x13ff) out += str[i];
    else out += str[i].toLowerCase();
  }
  return out;
}

function isConsonant(s, i) {
  const c = s.charCodeAt(i);
  if (c === 97 || c === 101 || c === 105 || c === 111 || c === 117) return false;
  if (c === 121) return i === 0 ? true : !isConsonant(s, i - 1);
  return true;
}

function measure(s, len) {
  let m = 0;
  let i = 0;
  while (i < len && isConsonant(s, i)) i += 1;
  while (i < len) {
    while (i < len && !isConsonant(s, i)) i += 1;
    if (i >= len) break;
    m += 1;
    while (i < len && isConsonant(s, i)) i += 1;
  }
  return m;
}

function hasVowel(s, len) {
  for (let i = 0; i < len; i++) {
    if (!isConsonant(s, i)) return true;
  }
  return false;
}

function endsDoubleConsonant(s, len) {
  if (len < 2) return false;
  return s.charCodeAt(len - 1) === s.charCodeAt(len - 2) && isConsonant(s, len - 1);
}

function endsCvc(s, len) {
  if (len < 3) return false;
  if (!isConsonant(s, len - 1) || isConsonant(s, len - 2) || !isConsonant(s, len - 3)) return false;
  const c = s.charCodeAt(len - 1);
  return c !== 119 && c !== 120 && c !== 121;
}

export function porterStem(w) {
  const len = w.length;
  if (len < 3 || len > 64) return w;
  if (!isPureAscii(w) && Buffer.byteLength(w, "utf8") > 64) return w;

  let s = w;

  if (s.length > 4 && s.endsWith("sses")) {
    s = s.slice(0, -2);
  } else if (s.length > 3 && s.endsWith("ies")) {
    s = s.slice(0, -2);
  } else if (s.length > 2 && !s.endsWith("ss") && s.endsWith("s")) {
    s = s.slice(0, -1);
  }

  let step1bSecond = false;
  if (s.length > 3 && s.endsWith("eed")) {
    const stemLen = s.length - 3;
    if (measure(s, stemLen) > 0) s = s.slice(0, -1);
  } else if (s.length > 2 && s.endsWith("ed")) {
    const stemLen = s.length - 2;
    if (hasVowel(s, stemLen)) {
      s = s.slice(0, stemLen);
      step1bSecond = true;
    }
  } else if (s.length > 3 && s.endsWith("ing")) {
    const stemLen = s.length - 3;
    if (hasVowel(s, stemLen)) {
      s = s.slice(0, stemLen);
      step1bSecond = true;
    }
  }

  if (step1bSecond) {
    if (s.endsWith("at") || s.endsWith("bl") || s.endsWith("iz")) {
      s += "e";
    } else if (endsDoubleConsonant(s, s.length)) {
      const last = s.charCodeAt(s.length - 1);
      if (last !== 108 && last !== 115 && last !== 122) {
        s = s.slice(0, -1);
      }
    } else if (measure(s, s.length) === 1 && endsCvc(s, s.length)) {
      s += "e";
    }
  }

  if (s.length > 1 && s.endsWith("y") && hasVowel(s, s.length - 1)) {
    s = s.slice(0, -1) + "i";
  }

  for (let i = 0; i < STEP2_RULES.length; i++) {
    const suf = STEP2_RULES[i][0];
    if (s.length > suf.length && s.endsWith(suf)) {
      const stemLen = s.length - suf.length;
      if (measure(s, stemLen) > 0) s = s.slice(0, stemLen) + STEP2_RULES[i][1];
      break;
    }
  }

  for (let i = 0; i < STEP3_RULES.length; i++) {
    const suf = STEP3_RULES[i][0];
    if (s.length > suf.length && s.endsWith(suf)) {
      const stemLen = s.length - suf.length;
      if (measure(s, stemLen) > 0) s = s.slice(0, stemLen) + STEP3_RULES[i][1];
      break;
    }
  }

  for (let i = 0; i < STEP4_SUFFIXES.length; i++) {
    const suf = STEP4_SUFFIXES[i];
    if (s.length > suf.length && s.endsWith(suf)) {
      const stemLen = s.length - suf.length;
      if (suf === "ion") {
        const prev = s.charCodeAt(stemLen - 1);
        if ((prev === 115 || prev === 116) && measure(s, stemLen) > 1) {
          s = s.slice(0, stemLen);
        }
      } else if (measure(s, stemLen) > 1) {
        s = s.slice(0, stemLen);
      }
      break;
    }
  }

  if (s.length > 1 && s.endsWith("e")) {
    const stemLen = s.length - 1;
    const m = measure(s, stemLen);
    if (m > 1 || (m === 1 && !endsCvc(s, stemLen))) {
      s = s.slice(0, stemLen);
    }
  }

  if (s.length > 2 && s.endsWith("ll") && measure(s, s.length - 1) > 1) {
    s = s.slice(0, -1);
  }

  return s;
}

function isNonAsciiTokenChar(ch) {
  return UNICODE_TOKEN_RE.test(ch);
}

function normalizeNonAsciiToken(raw) {
  return raw.normalize("NFD").replace(COMBINING_DIACRITIC_RE, "").toLowerCase();
}

export function tokenizePorter(text, stemCache = null) {
  if (!text) return [];
  const tokens = [];
  const n = text.length;
  let i = 0;

  const pushNorm = (norm) => {
    if (!norm) return;
    if (stemCache) {
      let stemmed = stemCache.get(norm);
      if (stemmed === undefined) {
        stemmed = porterStem(norm);
        stemCache.set(norm, stemmed);
      }
      tokens.push(stemmed);
    } else {
      tokens.push(porterStem(norm));
    }
  };

  while (i < n) {
    let code = text.charCodeAt(i);
    if (code < 128) {
      if (ASCII_TOKEN_CHAR[code] === 0) {
        i += 1;
        continue;
      }
      const start = i;
      let hasUpper = code >= 65 && code <= 90;
      let hasNonAscii = false;
      i += 1;
      while (i < n) {
        code = text.charCodeAt(i);
        if (code < 128) {
          if (ASCII_TOKEN_CHAR[code] === 0) break;
          if (code >= 65 && code <= 90) hasUpper = true;
          i += 1;
        } else {
          const cp = text.codePointAt(i);
          const ch = cp > 0xffff ? text.slice(i, i + 2) : text[i];
          if (!isNonAsciiTokenChar(ch)) break;
          hasNonAscii = true;
          i += cp > 0xffff ? 2 : 1;
        }
      }
      let raw = text.slice(start, i);
      if (hasNonAscii) raw = normalizeNonAsciiToken(raw);
      else if (hasUpper) raw = raw.toLowerCase();
      pushNorm(raw);
    } else {
      const cp = text.codePointAt(i);
      const ch = cp > 0xffff ? text.slice(i, i + 2) : text[i];
      if (!isNonAsciiTokenChar(ch)) {
        i += cp > 0xffff ? 2 : 1;
        continue;
      }
      const start = i;
      i += cp > 0xffff ? 2 : 1;
      while (i < n) {
        code = text.charCodeAt(i);
        if (code < 128) {
          if (ASCII_TOKEN_CHAR[code] === 0) break;
          i += 1;
        } else {
          const cp2 = text.codePointAt(i);
          const ch2 = cp2 > 0xffff ? text.slice(i, i + 2) : text[i];
          if (!isNonAsciiTokenChar(ch2)) break;
          i += cp2 > 0xffff ? 2 : 1;
        }
      }
      pushNorm(normalizeNonAsciiToken(text.slice(start, i)));
    }
  }
  return tokens;
}

export function decodeDocsizeVarints(buf) {
  if (!buf || buf.length === 0) return [];
  const out = [];
  let i = 0;
  const len = buf.length;
  while (i < len) {
    let b = buf[i++];
    if (b < 0x80) {
      out.push(b);
      continue;
    }
    let val = b & 0x7f;
    let count = 1;
    while (i < len && count < 9) {
      b = buf[i++];
      if (count === 8) {
        val = val * 256 + b;
        break;
      }
      val = val * 128 + (b & 0x7f);
      count += 1;
      if (b < 0x80) break;
    }
    out.push(val);
  }
  return out;
}

export function blobsEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.byteLength !== b.byteLength) return false;
  return (
    Buffer.compare(
      Buffer.from(a.buffer, a.byteOffset, a.byteLength),
      Buffer.from(b.buffer, b.byteOffset, b.byteLength)
    ) === 0
  );
}

export function intersectTwoSortedInt32(a, b) {
  const al = a.length;
  const bl = b.length;
  if (al === 0 || bl === 0) return new Int32Array(0);
  if (al > bl) {
    const tmp = a;
    a = b;
    b = tmp;
  }
  const smallLen = a.length;
  const bigLen = b.length;
  const res = new Int32Array(smallLen);
  let outLen = 0;

  if (bigLen > smallLen * 8) {
    let lo = 0;
    for (let i = 0; i < smallLen; i++) {
      const target = a[i];
      if (lo >= bigLen) break;
      if (b[lo] === target) {
        res[outLen++] = target;
        lo += 1;
        continue;
      }
      if (b[lo] > target) continue;
      let step = 1;
      let hi = lo + step;
      while (hi < bigLen && b[hi] < target) {
        lo = hi;
        step <<= 1;
        hi = lo + step;
      }
      if (hi >= bigLen) hi = bigLen - 1;
      let l = lo;
      let r = hi;
      while (l <= r) {
        const mid = (l + r) >>> 1;
        const v = b[mid];
        if (v === target) {
          res[outLen++] = target;
          lo = mid + 1;
          break;
        }
        if (v < target) l = mid + 1;
        else r = mid - 1;
      }
      if (l > r) lo = l;
    }
  } else {
    let i = 0;
    let j = 0;
    while (i < smallLen && j < bigLen) {
      const va = a[i];
      const vb = b[j];
      if (va === vb) {
        res[outLen++] = va;
        i += 1;
        j += 1;
      } else if (va < vb) {
        i += 1;
      } else {
        j += 1;
      }
    }
  }
  return outLen === smallLen ? res : res.subarray(0, outLen);
}

export function binarySearchInt32(arr, start, end, target) {
  let lo = start;
  let hi = end - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = arr[mid];
    if (v === target) return mid;
    if (v < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

export function countOverlappingSubstring(haystack, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + 1;
  }
  return count;
}

export function countNonOverlappingSubstring(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  const step = needle.length;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + step;
  }
  return count;
}

export function worktreeMatchExpr(column = "worktree", platform = process.platform) {
  if (platform === "win32") {
    return `lower(replace(rtrim(${column}, '/\\'), '\\', '/')) = ?`;
  }
  return `(CASE WHEN rtrim(${column}, '/') = '' AND ${column} != '' THEN '/' ELSE rtrim(${column}, '/') END) = ?`;
}
