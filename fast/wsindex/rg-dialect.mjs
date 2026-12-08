// Closed regex dialect gate. A pattern is accepted only when it uses constructs whose meaning on
// one line of text is the same in ripgrep's Rust regex engine and in a JavaScript `u` RegExp;
// everything else returns null and the caller hands the query to ripgrep unchanged.

const JS_SYNTAX_CHARS = new Set("^$\\.*+?()[]{}|/");
// Punctuation both engines accept after a backslash as "this character, literally".
const ESCAPABLE_PUNCT = new Set("\\.+*?()|[]{}^$#&-~");
const MAX_REPEAT = 64;
const MAX_EXPANDED_ATOMS = 256;
const MAX_PATTERN_CHARS = 256;

/**
 * @typedef {{text: string, closedLeft: boolean, closedRight: boolean}} RequiredLiteral
 * `text` occurs in every match. A closed side is known to sit next to a non-word character
 * or a line edge, so a word run touching that side is a complete token there.
 */

/**
 * @param {string} pattern ripgrep regex, as the user wrote it
 * @returns {{source: string, literals: RequiredLiteral[], uses: {wordDigit: boolean, space: boolean, dot: boolean}} | null}
 */
export function translateRgRegex(pattern) {
  if (typeof pattern !== "string" || pattern.length === 0 || pattern.length > MAX_PATTERN_CHARS) return null;
  const chars = Array.from(pattern);
  const uses = { wordDigit: false, space: false, dot: false };
  let pos = 0;
  let failed = false;
  const fail = () => {
    failed = true;
    return null;
  };

  function parseClass() {
    // pos is just past "["
    let out = "[";
    if (chars[pos] === "^") {
      out += "^";
      pos += 1;
    }
    let items = 0;
    let prevWasRangeable = false;
    while (true) {
      const ch = chars[pos];
      if (ch === undefined) return fail();
      if (ch === "]") {
        if (items === 0) return fail();
        pos += 1;
        return out + "]";
      }
      if (ch === "[") return fail();
      if ((ch === "&" || ch === "~" || ch === "-") && chars[pos + 1] === ch) return fail();
      if (ch === "\\") {
        const next = chars[pos + 1];
        if (next === undefined) return fail();
        if ("dDwW".includes(next)) {
          if (chars[pos + 2] === "-" && chars[pos + 3] !== "]") return fail();
          if (out.endsWith("-") && prevWasRangeable) return fail();
          uses.wordDigit = true;
          out += `\\${next}`;
          prevWasRangeable = false;
        } else if (next === "s" || next === "S") {
          if (chars[pos + 2] === "-" && chars[pos + 3] !== "]") return fail();
          if (out.endsWith("-") && prevWasRangeable) return fail();
          uses.space = true;
          out += `\\${next}`;
          prevWasRangeable = false;
        } else if (next === "t") {
          out += "\\t";
          prevWasRangeable = true;
        } else if (ESCAPABLE_PUNCT.has(next)) {
          out += `\\${next}`;
          prevWasRangeable = true;
        } else {
          return fail();
        }
        pos += 2;
        items += 1;
        continue;
      }
      if (ch === "\n" || ch === "\r" || ch === "\0") return fail();
      if (ch === "-") {
        out += "-";
        pos += 1;
        items += 1;
        continue;
      }
      out += ch === "^" || ch === "/" ? `\\${ch}` : ch;
      prevWasRangeable = true;
      pos += 1;
      items += 1;
    }
  }

  function parseQuantifier() {
    const ch = chars[pos];
    let min;
    let max;
    let text;
    if (ch === "*") {
      [min, max, text] = [0, Infinity, "*"];
      pos += 1;
    } else if (ch === "+") {
      [min, max, text] = [1, Infinity, "+"];
      pos += 1;
    } else if (ch === "?") {
      [min, max, text] = [0, 1, "?"];
      pos += 1;
    } else if (ch === "{") {
      const close = chars.indexOf("}", pos);
      if (close === -1) return fail();
      const body = chars.slice(pos + 1, close).join("");
      const m = /^(\d{1,3})(?:(,)(\d{1,3})?)?$/.exec(body);
      if (!m) return fail();
      min = Number(m[1]);
      max = m[2] ? (m[3] === undefined ? Infinity : Number(m[3])) : min;
      if (min > MAX_REPEAT || (max !== Infinity && (max > MAX_REPEAT || max < min))) return fail();
      text = `{${body}}`;
      pos = close + 1;
    } else {
      return undefined;
    }
    if (chars[pos] === "?") {
      text += "?";
      pos += 1;
    }
    const after = chars[pos];
    if (after === "*" || after === "+" || after === "?" || after === "{") return fail();
    return { min, max, text };
  }

  /** @returns {{alts: object[][], source: string} | null} */
  function parseAlternation(depth) {
    const alts = [[]];
    let source = "";
    while (pos < chars.length) {
      const ch = chars[pos];
      if (ch === ")") {
        if (depth === 0) return fail();
        break;
      }
      if (ch === "|") {
        alts.push([]);
        source += "|";
        pos += 1;
        continue;
      }
      let atom;
      if (ch === "(") {
        pos += 1;
        if (chars[pos] === "?") {
          if (chars[pos + 1] === ":") {
            pos += 2;
          } else if (
            (chars[pos + 1] === "P" && chars[pos + 2] === "<") ||
            (chars[pos + 1] === "<" && chars[pos + 2] !== "=" && chars[pos + 2] !== "!")
          ) {
            const close = chars.indexOf(">", pos);
            if (close === -1) return fail();
            const name = chars.slice(chars[pos + 1] === "P" ? pos + 3 : pos + 2, close).join("");
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return fail();
            pos = close + 1;
          } else {
            return fail();
          }
        }
        const inner = parseAlternation(depth + 1);
        if (failed || !inner) return null;
        if (chars[pos] !== ")") return fail();
        pos += 1;
        atom = { kind: "group", alts: inner.alts, source: `(?:${inner.source})` };
      } else if (ch === "[") {
        pos += 1;
        const cls = parseClass();
        if (failed) return null;
        atom = { kind: "other", source: cls };
      } else if (ch === "\\") {
        const next = chars[pos + 1];
        if (next === undefined) return fail();
        pos += 2;
        if ("dDwW".includes(next)) {
          uses.wordDigit = true;
          atom = { kind: "other", source: `\\${next}` };
        } else if (next === "s") {
          uses.space = true;
          atom = { kind: "space", source: "\\s" };
        } else if (next === "S") {
          uses.space = true;
          atom = { kind: "other", source: "\\S" };
        } else if (next === "t") {
          atom = { kind: "lit", ch: "\t", source: "\\t" };
        } else if (ESCAPABLE_PUNCT.has(next)) {
          atom = { kind: "lit", ch: next, source: JS_SYNTAX_CHARS.has(next) ? `\\${next}` : next };
        } else {
          return fail();
        }
      } else if (ch === ".") {
        pos += 1;
        uses.dot = true;
        atom = { kind: "other", source: "." };
      } else if (ch === "^") {
        pos += 1;
        atom = { kind: "start", source: "^" };
      } else if (ch === "$") {
        pos += 1;
        atom = { kind: "end", source: "$" };
      } else if (ch === "*" || ch === "+" || ch === "?" || ch === "{") {
        return fail();
      } else if (ch === "\n" || ch === "\r" || ch === "\0") {
        return fail();
      } else {
        pos += 1;
        atom = { kind: "lit", ch, source: JS_SYNTAX_CHARS.has(ch) ? `\\${ch}` : ch };
      }
      const quant = parseQuantifier();
      if (failed) return null;
      if (quant) {
        if (atom.kind === "start" || atom.kind === "end") return fail();
        atom.quant = quant;
        atom.source += quant.text;
      }
      alts[alts.length - 1].push(atom);
      source += atom.source;
    }
    return { alts, source };
  }

  const top = parseAlternation(0);
  if (failed || !top || pos !== chars.length) return null;
  // ripgrep refuses patterns whose compiled size passes its limit, and counted repetition is what
  // multiplies that size (about 2,500 copies of \w already fail). Stay an order of magnitude below.
  const expandedAtoms = (alts) => {
    let total = 0;
    for (const seq of alts) {
      for (const atom of seq) {
        const copies = atom.quant && atom.quant.text.startsWith("{")
          ? atom.quant.max === Infinity ? atom.quant.min + 1 : atom.quant.max
          : 1;
        total += copies * (atom.kind === "group" ? expandedAtoms(atom.alts) : 1);
      }
    }
    return total;
  };
  if (expandedAtoms(top.alts) > MAX_EXPANDED_ATOMS) return null;

  /** @type {RequiredLiteral[]} */
  const literals = [];
  if (top.alts.length === 1) {
    let run = "";
    let runClosedLeft = false;
    let nextClosedLeft = false;
    const flush = (closedRight) => {
      if (run) literals.push({ text: run, closedLeft: runClosedLeft, closedRight });
      run = "";
    };
    const walk = (seq) => {
      for (const atom of seq) {
        if (atom.kind === "lit" && !atom.quant) {
          if (!run) runClosedLeft = nextClosedLeft;
          run += atom.ch;
          nextClosedLeft = false;
          continue;
        }
        if (atom.kind === "group" && !atom.quant && atom.alts.length === 1) {
          walk(atom.alts[0]);
          continue;
        }
        const closes =
          atom.kind === "start" || atom.kind === "end" || (atom.kind === "space" && (!atom.quant || atom.quant.min >= 1));
        flush(closes);
        nextClosedLeft = closes;
      }
    };
    walk(top.alts[0]);
    flush(false);
  }

  try {
    new RegExp(top.source, "u");
  } catch {
    return null;
  }
  return { source: top.source, literals, uses };
}

// Non-ASCII characters that are symbols or punctuation in every Unicode version: neither engine's
// \w or \d can match them, so a line holding only these (and ASCII) is classified identically.
const NEUTRAL_NON_ASCII =
  /[\u00a1-\u00a9\u00ab-\u00b1\u00b4\u00b6-\u00b8\u00bb-\u00bf\u00d7\u00f7\u2010-\u2027\u2030-\u203e\u2041-\u2053\u2055-\u205e\u2190-\u23ff\u2500-\u27bf]/g;
const HAS_NON_ASCII = /[^\x00-\x7f]/;

/**
 * True when the two engines could disagree on this line, so the query must go to ripgrep.
 * @param {string} text one line without its terminator
 * @param {{wordDigit: boolean, space: boolean, dot: boolean}} uses
 */
export function lineNeedsRipgrep(text, uses) {
  if (text.includes("\r")) return true;
  if (!HAS_NON_ASCII.test(text)) return false;
  if (uses.space && /[\u0085\ufeff]/.test(text)) return true;
  if (uses.dot && /[\u2028\u2029]/.test(text)) return true;
  if (uses.wordDigit && HAS_NON_ASCII.test(text.replace(NEUTRAL_NON_ASCII, ""))) return true;
  return false;
}
