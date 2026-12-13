import fs from "node:fs";
import path from "node:path";
import { insertConfig, read, serverCommands, skillSpecs } from "./shared.mjs";

export const detect = (home) => fs.existsSync(path.join(home, ".dsh"));

const PROFILE_NAME_RE = /^(?!.*\.\.)[A-Za-z0-9_-](?:[A-Za-z0-9._-]*[A-Za-z0-9_-])?$/;
const EMPTY_ARRAY_RE = /^((?:[ \t]*(?:#[^\r\n]*)?\r?\n)*)([ \t]*\[\s*\][ \t]*)(\r?\n)?$/;
const COMMENT_OR_BLANK_ONLY_RE = /^(?:[ \t]*(?:#[^\r\n]*)?\r?\n)*[ \t]*(?:#[^\r\n]*)?$/;

function yamlStr(value) {
  return "'" + String(value).replaceAll("'", "''") + "'";
}

class YamlParseError extends Error {}

const DOUBLE_QUOTED_ESCAPES = Object.freeze({
  "0": "\0",
  a: "\x07",
  b: "\b",
  t: "\t",
  "\t": "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: "\x1b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  N: "\u0085",
  _: "\u00a0",
  L: "\u2028",
  P: "\u2029"
});

const FORBIDDEN_INDICATORS = new Set(["&", "*", "!", "@", "`", "%", "?"]);

function isSpaceOrTab(ch) {
  return ch === " " || ch === "\t";
}

function isFlowDelim(ch) {
  return ch === "," || ch === "[" || ch === "]" || ch === "{" || ch === "}";
}

function resolvePlainScalar(raw) {
  if (raw === "" || raw === "null" || raw === "Null" || raw === "NULL" || raw === "~") return null;
  if (raw === "true" || raw === "True" || raw === "TRUE") return true;
  if (raw === "false" || raw === "False" || raw === "FALSE") return false;
  if (/^[-+]?[0-9]+$/.test(raw)) {
    const n = Number(raw);
    if (Number.isSafeInteger(n)) return n;
  }
  if (/^0o[0-7]+$/.test(raw)) {
    const n = Number.parseInt(raw.slice(2), 8);
    if (Number.isSafeInteger(n)) return n;
  }
  if (/^0x[0-9a-fA-F]+$/.test(raw)) {
    const n = Number.parseInt(raw.slice(2), 16);
    if (Number.isSafeInteger(n)) return n;
  }
  if (/^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/.test(raw) && /[.eE]/.test(raw)) {
    return Number(raw);
  }
  if (/^\+?\.(?:inf|Inf|INF)$/.test(raw)) return Infinity;
  if (/^-\.(?:inf|Inf|INF)$/.test(raw)) return -Infinity;
  if (/^\.(?:nan|NaN|NAN)$/.test(raw)) return NaN;
  return raw;
}

/**
 * Strict zero-dependency YAML 1.2 subset parser for verifying re-serialized DSH managed blocks.
 * Returns the parsed value or `null` when empty/malformed/containing comments or unsupported YAML features.
 */
export function parseYamlBlock(source) {
  if (typeof source !== "string") return null;
  const text = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const len = text.length;
  let pos = 0;

  function checkDocMarkerAtCol0(idx) {
    if (idx > 0 && text[idx - 1] !== "\n") return;
    if (text.startsWith("---", idx) || text.startsWith("...", idx)) {
      const next = text[idx + 3];
      if (next === undefined || next === " " || next === "\t" || next === "\n") {
        throw new YamlParseError("document marker inside managed block");
      }
    }
  }

  function skipHorizWs() {
    while (pos < len && isSpaceOrTab(text[pos])) pos++;
  }

  function expectEndOfLine() {
    skipHorizWs();
    if (pos >= len) return;
    if (text[pos] === "\n") {
      pos++;
      return;
    }
    throw new YamlParseError(`unexpected token '${text[pos]}' at end of line`);
  }

  function readLineIndent() {
    const lineStart = pos;
    while (pos < len && text[pos] === " ") pos++;
    if (pos < len && text[pos] === "\t") {
      throw new YamlParseError("tab indentation");
    }
    return pos - lineStart;
  }

  function skipBlankLines() {
    while (pos < len) {
      const saved = pos;
      readLineIndent();
      if (pos >= len) return;
      if (text[pos] === "\n") {
        pos++;
        continue;
      }
      if (text[pos] === "#") {
        throw new YamlParseError("comment inside managed block");
      }
      if (pos === saved) checkDocMarkerAtCol0(pos);
      pos = saved;
      return;
    }
  }

  function peekNextNonBlankLine() {
    const saved = pos;
    let nlCount = 0;
    while (pos < len) {
      if (text[pos] === "\n") {
        nlCount++;
        pos++;
      }
      const lineStart = pos;
      const indent = readLineIndent();
      if (pos >= len) {
        const res = { eof: true, indent: 0, nlCount, contentPos: pos, lineStart };
        pos = saved;
        return res;
      }
      if (text[pos] === "\n") continue;
      if (text[pos] === "#") {
        throw new YamlParseError("comment inside managed block");
      }
      if (indent === 0) checkDocMarkerAtCol0(pos);
      const res = { eof: false, indent, nlCount, contentPos: pos, lineStart };
      pos = saved;
      return res;
    }
    const res = { eof: true, indent: 0, nlCount, contentPos: pos, lineStart: pos };
    pos = saved;
    return res;
  }

  function skipFlowWs() {
    while (pos < len) {
      const ch = text[pos];
      if (ch === " " || ch === "\t") {
        pos++;
        continue;
      }
      if (ch === "\n") {
        pos++;
        const lineStart = pos;
        const indent = readLineIndent();
        if (pos < len && text[pos] === "#") {
          throw new YamlParseError("comment inside flow collection");
        }
        if (indent === 0 && pos === lineStart) checkDocMarkerAtCol0(pos);
        continue;
      }
      if (ch === "#") {
        throw new YamlParseError("comment inside flow collection");
      }
      break;
    }
  }

  function isSeqIndicatorAt(idx) {
    if (text[idx] !== "-") return false;
    const next = text[idx + 1];
    return next === undefined || next === " " || next === "\t" || next === "\n";
  }

  function parseSingleQuoted(minIndent, singleLineOnly = false) {
    if (text[pos] !== "'") throw new YamlParseError("expected single quote");
    pos++;
    let out = "";
    while (pos < len) {
      const ch = text[pos];
      if (ch === "'") {
        if (text[pos + 1] === "'") {
          out += "'";
          pos += 2;
          continue;
        }
        pos++;
        return out;
      }
      if (ch === "\n") {
        if (singleLineOnly) throw new YamlParseError("multiline implicit key");
        out = out.replace(/[ \t]+$/, "");
        let nlCount = 0;
        while (pos < len) {
          if (text[pos] === "\n") {
            nlCount++;
            pos++;
          }
          const lineStart = pos;
          const indent = readLineIndent();
          if (pos >= len) throw new YamlParseError("unterminated single-quoted scalar");
          if (text[pos] === "\n") continue;
          if (indent === 0 && pos === lineStart) checkDocMarkerAtCol0(pos);
          if (minIndent > 0 && indent < minIndent) {
            throw new YamlParseError("under-indented single-quoted continuation");
          }
          break;
        }
        out += nlCount === 1 ? " " : "\n".repeat(nlCount - 1);
        continue;
      }
      out += ch;
      pos++;
    }
    throw new YamlParseError("unterminated single-quoted scalar");
  }

  function parseDoubleQuoted(minIndent, singleLineOnly = false) {
    if (text[pos] !== '"') throw new YamlParseError("expected double quote");
    pos++;
    let out = "";
    let lastEscapedEnd = 0;
    while (pos < len) {
      const ch = text[pos];
      if (ch === '"') {
        pos++;
        return out;
      }
      if (ch === "\\") {
        pos++;
        if (pos >= len) throw new YamlParseError("unterminated escape");
        const esc = text[pos];
        if (esc === "\n") {
          if (singleLineOnly) throw new YamlParseError("multiline implicit key");
          pos++;
          const lineStart = pos;
          const indent = readLineIndent();
          if (indent === 0 && pos === lineStart) checkDocMarkerAtCol0(pos);
          if (minIndent > 0 && pos < len && text[pos] !== "\n" && indent < minIndent) {
            throw new YamlParseError("under-indented double-quoted continuation");
          }
          lastEscapedEnd = out.length;
          continue;
        }
        if (Object.hasOwn(DOUBLE_QUOTED_ESCAPES, esc)) {
          out += DOUBLE_QUOTED_ESCAPES[esc];
          pos++;
          lastEscapedEnd = out.length;
          continue;
        }
        if (esc === "x" || esc === "u" || esc === "U") {
          const hexLen = esc === "x" ? 2 : esc === "u" ? 4 : 8;
          const hex = text.slice(pos + 1, pos + 1 + hexLen);
          if (hex.length !== hexLen || !/^[0-9a-fA-F]+$/.test(hex)) {
            throw new YamlParseError("invalid hex escape");
          }
          const cp = Number.parseInt(hex, 16);
          if (cp > 0x10ffff) throw new YamlParseError("code point out of range");
          out += String.fromCodePoint(cp);
          pos += 1 + hexLen;
          lastEscapedEnd = out.length;
          continue;
        }
        throw new YamlParseError(`invalid escape \\${esc}`);
      }
      if (ch === "\n") {
        if (singleLineOnly) throw new YamlParseError("multiline implicit key");
        // Strip only unescaped trailing horizontal whitespace before line folding
        let trimEnd = out.length;
        while (trimEnd > lastEscapedEnd && isSpaceOrTab(out[trimEnd - 1])) trimEnd--;
        out = out.slice(0, trimEnd);
        let nlCount = 0;
        while (pos < len) {
          if (text[pos] === "\n") {
            nlCount++;
            pos++;
          }
          const lineStart = pos;
          const indent = readLineIndent();
          if (pos >= len) throw new YamlParseError("unterminated double-quoted scalar");
          if (text[pos] === "\n") continue;
          if (indent === 0 && pos === lineStart) checkDocMarkerAtCol0(pos);
          if (minIndent > 0 && indent < minIndent) {
            throw new YamlParseError("under-indented double-quoted continuation");
          }
          break;
        }
        out += nlCount === 1 ? " " : "\n".repeat(nlCount - 1);
        lastEscapedEnd = out.length;
        continue;
      }
      out += ch;
      pos++;
    }
    throw new YamlParseError("unterminated double-quoted scalar");
  }

  function tryParseMappingKey(inFlow) {
    const saved = pos;
    if (pos >= len || text[pos] === "\n") return null;
    const ch = text[pos];
    if (ch === "'" || ch === '"') {
      let key;
      try {
        key = ch === "'" ? parseSingleQuoted(0, true) : parseDoubleQuoted(0, true);
      } catch {
        pos = saved;
        return null;
      }
      skipHorizWs();
      if (pos < len && text[pos] === ":") {
        pos++;
        return { key, quoted: true };
      }
      pos = saved;
      return null;
    }
    if (
      FORBIDDEN_INDICATORS.has(ch) ||
      ch === "#" ||
      ch === "|" ||
      ch === ">" ||
      isFlowDelim(ch) ||
      isSeqIndicatorAt(pos) ||
      (ch === ":" && (pos + 1 >= len || isSpaceOrTab(text[pos + 1]) || text[pos + 1] === "\n" || (inFlow && isFlowDelim(text[pos + 1]))))
    ) {
      return null;
    }
    while (pos < len && text[pos] !== "\n") {
      const c = text[pos];
      if (inFlow && isFlowDelim(c)) {
        pos = saved;
        return null;
      }
      if (c === "#" && pos > saved && isSpaceOrTab(text[pos - 1])) {
        throw new YamlParseError("comment inside key");
      }
      if (c === ":") {
        const next = text[pos + 1];
        const isSep =
          next === undefined ||
          isSpaceOrTab(next) ||
          next === "\n" ||
          (inFlow && isFlowDelim(next));
        if (isSep) {
          const rawKey = text.slice(saved, pos).replace(/[ \t]+$/, "");
          if (!rawKey) {
            pos = saved;
            return null;
          }
          if (rawKey === "<<") {
            throw new YamlParseError("merge key unsupported");
          }
          pos++;
          return { key: rawKey, quoted: false };
        }
      }
      pos++;
    }
    pos = saved;
    return null;
  }

  function parsePlainScalar(minIndent, inFlow) {
    const first = text[pos];
    if (
      first === undefined ||
      FORBIDDEN_INDICATORS.has(first) ||
      first === "#" ||
      first === "|" ||
      first === ">" ||
      first === "'" ||
      first === '"' ||
      isFlowDelim(first) ||
      isSeqIndicatorAt(pos) ||
      (first === ":" && (pos + 1 >= len || isSpaceOrTab(text[pos + 1]) || text[pos + 1] === "\n" || (inFlow && isFlowDelim(text[pos + 1]))))
    ) {
      throw new YamlParseError(`invalid plain scalar start '${first}'`);
    }
    let out = "";
    while (true) {
      const segStart = pos;
      while (pos < len && text[pos] !== "\n") {
        const c = text[pos];
        if (inFlow && isFlowDelim(c)) break;
        if (c === "#" && pos > segStart && isSpaceOrTab(text[pos - 1])) {
          throw new YamlParseError("inline comment inside managed block");
        }
        if (c === ":") {
          const next = text[pos + 1];
          const isSep =
            next === undefined ||
            isSpaceOrTab(next) ||
            next === "\n" ||
            (inFlow && isFlowDelim(next));
          if (isSep) break;
        }
        pos++;
      }
      out += text.slice(segStart, pos).replace(/[ \t]+$/, "");
      if (pos >= len || text[pos] !== "\n") break;

      const nextLine = peekNextNonBlankLine();
      if (nextLine.eof) break;
      if (inFlow) {
        const nc = text[nextLine.contentPos];
        if (isFlowDelim(nc)) break;
        if (nc === ":" && (nextLine.contentPos + 1 >= len || isSpaceOrTab(text[nextLine.contentPos + 1]) || text[nextLine.contentPos + 1] === "\n" || isFlowDelim(text[nextLine.contentPos + 1]))) {
          break;
        }
      } else {
        if (nextLine.indent < minIndent) break;
        if (isSeqIndicatorAt(nextLine.contentPos)) break;
        const savedForKey = pos;
        pos = nextLine.contentPos;
        const looksLikeKey = tryParseMappingKey(false) !== null;
        pos = savedForKey;
        if (looksLikeKey) break;
      }
      out += nextLine.nlCount === 1 ? " " : "\n".repeat(nextLine.nlCount - 1);
      pos = nextLine.contentPos;
    }
    return resolvePlainScalar(out);
  }

  function parseBlockScalar(parentIndent) {
    const style = text[pos];
    pos++;
    let chomp = "clip";
    let explicitIndent = 0;
    for (let i = 0; i < 2 && pos < len; i++) {
      const c = text[pos];
      if ((c === "-" || c === "+") && chomp === "clip") {
        chomp = c === "-" ? "strip" : "keep";
        pos++;
      } else if (c >= "1" && c <= "9" && explicitIndent === 0) {
        explicitIndent = Number(c);
        pos++;
      } else {
        break;
      }
    }
    expectEndOfLine();

    let blockIndent = explicitIndent > 0 ? parentIndent + explicitIndent : 0;
    const rawContentLines = [];
    while (pos < len) {
      const lineStart = pos;
      let spaces = 0;
      while (pos < len && text[pos] === " ") {
        spaces++;
        pos++;
      }
      if (pos < len && text[pos] === "\n") {
        rawContentLines.push({ blank: true, spaces, text: "" });
        pos++;
        continue;
      }
      if (pos >= len) {
        if (spaces > 0) rawContentLines.push({ blank: true, spaces, text: "" });
        break;
      }
      if (blockIndent === 0) {
        if (spaces <= parentIndent) {
          pos = lineStart;
          break;
        }
        blockIndent = spaces;
      } else if (spaces < blockIndent) {
        pos = lineStart;
        break;
      }
      const lineEnd = text.indexOf("\n", pos);
      const endPos = lineEnd < 0 ? len : lineEnd;
      const content = text.slice(lineStart + blockIndent, endPos);
      rawContentLines.push({ blank: false, spaces, text: content });
      pos = lineEnd < 0 ? len : lineEnd + 1;
    }

    let trailingBlanks = 0;
    while (rawContentLines.length > 0 && rawContentLines[rawContentLines.length - 1].blank) {
      rawContentLines.pop();
      trailingBlanks++;
    }
    if (rawContentLines.length === 0) {
      return chomp === "keep" ? "\n".repeat(trailingBlanks) : "";
    }

    let result;
    if (style === "|") {
      result = rawContentLines
        .map((l) => (l.blank ? (l.spaces > blockIndent ? " ".repeat(l.spaces - blockIndent) : "") : l.text))
        .join("\n");
    } else {
      let folded = "";
      for (let i = 0; i < rawContentLines.length; i++) {
        const cur = rawContentLines[i];
        if (cur.blank) {
          folded += "\n";
          continue;
        }
        const curMoreIndented = cur.text.startsWith(" ") || cur.text.startsWith("\t");
        if (i > 0) {
          const prev = rawContentLines[i - 1];
          const prevMoreIndented = !prev.blank && (prev.text.startsWith(" ") || prev.text.startsWith("\t"));
          if (prev.blank) {
            if (prevMoreIndented || curMoreIndented) folded += "\n";
          } else if (prevMoreIndented || curMoreIndented) {
            folded += "\n";
          } else {
            folded += " ";
          }
        }
        folded += cur.text;
      }
      result = folded;
    }

    if (chomp === "strip") return result;
    if (chomp === "keep") return result + "\n" + "\n".repeat(trailingBlanks);
    return result + "\n";
  }

  function parseFlowValue() {
    skipFlowWs();
    if (pos >= len) throw new YamlParseError("unexpected EOF in flow value");
    const ch = text[pos];
    if (ch === "[") return parseFlowSequence();
    if (ch === "{") return parseFlowMapping();
    if (ch === "'") return parseSingleQuoted(0, false);
    if (ch === '"') return parseDoubleQuoted(0, false);
    if (FORBIDDEN_INDICATORS.has(ch)) throw new YamlParseError(`unsupported indicator '${ch}'`);
    return parsePlainScalar(0, true);
  }

  function parseFlowSequence() {
    pos++; // consume '['
    const arr = [];
    skipFlowWs();
    if (pos < len && text[pos] === "]") {
      pos++;
      return arr;
    }
    while (pos < len) {
      arr.push(parseFlowValue());
      skipFlowWs();
      if (pos >= len) throw new YamlParseError("unterminated flow sequence");
      if (text[pos] === ",") {
        pos++;
        skipFlowWs();
        if (pos < len && text[pos] === "]") {
          pos++;
          return arr;
        }
        continue;
      }
      if (text[pos] === "]") {
        pos++;
        return arr;
      }
      throw new YamlParseError(`expected ',' or ']' in flow sequence, got '${text[pos]}'`);
    }
    throw new YamlParseError("unterminated flow sequence");
  }

  function parseFlowMapping() {
    pos++; // consume '{'
    const obj = Object.create(null);
    skipFlowWs();
    if (pos < len && text[pos] === "}") {
      pos++;
      return obj;
    }
    while (pos < len) {
      const keyInfo = tryParseMappingKey(true);
      if (!keyInfo) throw new YamlParseError("invalid flow mapping key");
      if (Object.hasOwn(obj, keyInfo.key)) {
        throw new YamlParseError(`duplicate mapping key '${keyInfo.key}'`);
      }
      skipFlowWs();
      let val;
      if (pos < len && (text[pos] === "," || text[pos] === "}")) {
        val = null;
      } else {
        val = parseFlowValue();
      }
      obj[keyInfo.key] = val;
      skipFlowWs();
      if (pos >= len) throw new YamlParseError("unterminated flow mapping");
      if (text[pos] === ",") {
        pos++;
        skipFlowWs();
        if (pos < len && text[pos] === "}") {
          pos++;
          return obj;
        }
        continue;
      }
      if (text[pos] === "}") {
        pos++;
        return obj;
      }
      throw new YamlParseError(`expected ',' or '}' in flow mapping, got '${text[pos]}'`);
    }
    throw new YamlParseError("unterminated flow mapping");
  }

  function parseScalarOrFlowInline(parentIndent) {
    const ch = text[pos];
    if (ch === "[") {
      const val = parseFlowSequence();
      expectEndOfLine();
      return val;
    }
    if (ch === "{") {
      const val = parseFlowMapping();
      expectEndOfLine();
      return val;
    }
    if (ch === "|" || ch === ">") {
      return parseBlockScalar(parentIndent);
    }
    if (ch === "'") {
      const val = parseSingleQuoted(parentIndent + 1, false);
      expectEndOfLine();
      return val;
    }
    if (ch === '"') {
      const val = parseDoubleQuoted(parentIndent + 1, false);
      expectEndOfLine();
      return val;
    }
    if (ch === "#") throw new YamlParseError("comment inside managed block");
    if (FORBIDDEN_INDICATORS.has(ch)) throw new YamlParseError(`unsupported indicator '${ch}'`);
    const val = parsePlainScalar(parentIndent + 1, false);
    expectEndOfLine();
    return val;
  }

  function parseMappingValue(mapIndent) {
    skipHorizWs();
    if (pos >= len) return null;
    if (text[pos] === "\n") {
      pos++;
      return parseBlockNode(mapIndent + 1, true, mapIndent);
    }
    return parseScalarOrFlowInline(mapIndent);
  }

  function parseBlockMapping(mapIndent, firstKeyInfo) {
    const obj = Object.create(null);
    let keyInfo = firstKeyInfo;
    while (true) {
      if (Object.hasOwn(obj, keyInfo.key)) {
        throw new YamlParseError(`duplicate mapping key '${keyInfo.key}'`);
      }
      obj[keyInfo.key] = parseMappingValue(mapIndent);
      skipBlankLines();
      if (pos >= len) break;
      const saved = pos;
      const indent = readLineIndent();
      if (indent < mapIndent) {
        pos = saved;
        break;
      }
      if (indent > mapIndent) {
        throw new YamlParseError("unexpected indentation in block mapping");
      }
      if (isSeqIndicatorAt(pos)) {
        pos = saved;
        break;
      }
      const nextKey = tryParseMappingKey(false);
      if (!nextKey) {
        throw new YamlParseError("expected mapping key in block mapping");
      }
      keyInfo = nextKey;
    }
    return obj;
  }

  function parseInlineBlockNode(itemCol, seqIndent) {
    const ch = text[pos];
    if (ch === "[" || ch === "{" || ch === "|" || ch === ">") {
      return parseScalarOrFlowInline(seqIndent);
    }
    if (isSeqIndicatorAt(pos)) {
      return parseBlockSequence(itemCol, true);
    }
    const keyInfo = tryParseMappingKey(false);
    if (keyInfo) {
      return parseBlockMapping(itemCol, keyInfo);
    }
    return parseScalarOrFlowInline(seqIndent);
  }

  function parseBlockSequence(seqIndent, alreadyAtDash = false) {
    const arr = [];
    let first = alreadyAtDash;
    while (true) {
      if (!first) {
        skipBlankLines();
        if (pos >= len) break;
        const saved = pos;
        const indent = readLineIndent();
        if (indent < seqIndent) {
          pos = saved;
          break;
        }
        if (indent > seqIndent) {
          throw new YamlParseError("unexpected indentation in block sequence");
        }
        if (!isSeqIndicatorAt(pos)) {
          pos = saved;
          break;
        }
      }
      first = false;
      pos++; // consume '-'
      const afterDashSpacesStart = pos;
      while (pos < len && text[pos] === " ") pos++;
      if (pos < len && text[pos] === "\t") {
        throw new YamlParseError("tab after sequence indicator");
      }
      const itemCol = seqIndent + 1 + (pos - afterDashSpacesStart);
      if (pos >= len) {
        arr.push(null);
        break;
      }
      if (text[pos] === "\n") {
        pos++;
        arr.push(parseBlockNode(seqIndent + 1, false, seqIndent + 1));
      } else if (text[pos] === "#") {
        throw new YamlParseError("comment inside managed block");
      } else {
        arr.push(parseInlineBlockNode(itemCol, seqIndent));
      }
    }
    return arr;
  }

  function parseBlockNode(minIndent, allowIndentlessSeq = false, seqMinIndent = minIndent) {
    skipBlankLines();
    if (pos >= len) return null;
    const saved = pos;
    const indent = readLineIndent();
    if (isSeqIndicatorAt(pos)) {
      const requiredIndent = allowIndentlessSeq ? seqMinIndent : minIndent;
      if (indent < requiredIndent) {
        pos = saved;
        return null;
      }
      return parseBlockSequence(indent, true);
    }
    if (indent < minIndent) {
      pos = saved;
      return null;
    }
    const ch = text[pos];
    if (ch === "[" || ch === "{" || ch === "|" || ch === ">") {
      return parseScalarOrFlowInline(indent);
    }
    const keyInfo = tryParseMappingKey(false);
    if (keyInfo) {
      return parseBlockMapping(indent, keyInfo);
    }
    return parseScalarOrFlowInline(indent);
  }

  try {
    skipBlankLines();
    if (pos >= len) return null;
    const value = parseBlockNode(0, false, 0);
    skipBlankLines();
    if (pos !== len) return null;
    return value;
  } catch (err) {
    if (err instanceof YamlParseError) return null;
    throw err;
  }
}

export function deepEqualYaml(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const aIsArr = Array.isArray(a);
  const bIsArr = Array.isArray(b);
  if (aIsArr || bIsArr) {
    if (!aIsArr || !bIsArr || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqualYaml(a[i], b[i])) return false;
    }
    return true;
  }
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.hasOwn(b, key) || !deepEqualYaml(a[key], b[key])) return false;
  }
  return true;
}

export function listRecordedProfiles(home) {
  const found = [];
  const seen = new Set();
  try {
    const raw = read(path.join(home, ".agy-dart", "dsh-install.json"));
    if (!raw) return found;
    const parsed = JSON.parse(raw);
    const files = parsed?.version === 2 ? parsed.files : parsed;
    if (!files || typeof files !== "object") return found;
    for (const filePath of Object.keys(files)) {
      const m = /[\\/]\.dsh[\\/]profiles[\\/]([^\\/]+)[\\/]cordis\.patch\.yml$/i.exec(filePath);
      if (m && PROFILE_NAME_RE.test(m[1]) && !seen.has(m[1])) {
        seen.add(m[1]);
        found.push(m[1]);
      }
    }
  } catch {}
  return found;
}

function readRecordedProfile(home) {
  const list = listRecordedProfiles(home);
  return list.length > 0 ? list[0] : null;
}

export function resolveProfileName(home, explicitProfile) {
  if (explicitProfile !== undefined && explicitProfile !== null && String(explicitProfile).trim() !== "") {
    const clean = String(explicitProfile).trim();
    if (!PROFILE_NAME_RE.test(clean)) {
      throw Error("Invalid DSH profile name: " + explicitProfile);
    }
    return clean;
  }
  const recorded = readRecordedProfile(home);
  if (recorded) return recorded;

  const profilesDir = path.join(home, ".dsh", "profiles");
  if (fs.existsSync(profilesDir)) {
    for (const preferred of ["desktop", "web"]) {
      const dir = path.join(profilesDir, preferred);
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return preferred;
    }
    const candidates = fs
      .readdirSync(profilesDir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory() && PROFILE_NAME_RE.test(ent.name))
      .filter((ent) => {
        const dir = path.join(profilesDir, ent.name);
        return fs.existsSync(path.join(dir, "cordis.patch.yml")) || fs.existsSync(path.join(dir, "package.json"));
      })
      .map((ent) => ent.name)
      .sort();
    if (candidates.length === 1) return candidates[0];
  }
  return "desktop";
}

function assertYamlArrayOrEmpty(text) {
  if (COMMENT_OR_BLANK_ONLY_RE.test(text) || EMPTY_ARRAY_RE.test(text)) return;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (!trimmed.startsWith("-")) {
      throw Error("Invalid DSH cordis.patch.yml: expected a top-level YAML array");
    }
    return;
  }
}

export function specs(home, src, runtime, options = {}) {
  const start = "# >>> agy-dart >>>";
  const end = "# <<< agy-dart <<<";
  const hasExplicitProfile =
    options.profile !== undefined && options.profile !== null && String(options.profile).trim() !== "";
  const recordedProfiles = hasExplicitProfile ? [] : listRecordedProfiles(home);
  const profiles =
    !hasExplicitProfile &&
    (options.action === "uninstall" || options.action === "doctor" || options.action === "status") &&
    recordedProfiles.length > 0
      ? recordedProfiles
      : [resolveProfileName(home, options.profile)];
  const explicitMcpOnly = typeof options.mcpOnly === "boolean" ? options.mcpOnly : undefined;

  const legacyRuntime = path.join(home, ".agy-dart", "runtime");
  function expectedPatchEntries(executable = process.execPath, mcpOnly = Boolean(explicitMcpOnly), root = runtime) {
    const servers = serverCommands(root, executable);
    const entries = [
      {
        id: "mcp-agy-dart-fast",
        name: "@deepseek-ai/dsh-mcp-client",
        config: {
          serverName: "agy_dart_fast",
          transport: "stdio",
          command: servers.fast.command,
          args: [...servers.fast.args],
          toolCallTimeoutMs: 180000
        }
      },
      {
        id: "mcp-agy-dart-context",
        name: "@deepseek-ai/dsh-mcp-client",
        config: {
          serverName: "agy_dart_context",
          transport: "stdio",
          command: servers.context.command,
          args: [...servers.context.args],
          toolCallTimeoutMs: 310000
        }
      }
    ];
    if (!mcpOnly) {
      entries.push({
        id: "agy-dart-native",
        name: path.join(root, "dsh", "plugin.mjs")
      });
    }
    return [{ insert: entries }];
  }

  function block(executable = process.execPath, mcpOnly = Boolean(explicitMcpOnly)) {
    const servers = serverCommands(runtime, executable);
    const lines = [
      start,
      "- insert:",
      "    - id: mcp-agy-dart-fast",
      "      name: '@deepseek-ai/dsh-mcp-client'",
      "      config:",
      "        serverName: agy_dart_fast",
      "        transport: stdio",
      `        command: ${yamlStr(servers.fast.command)}`,
      `        args: [${servers.fast.args.map(yamlStr).join(", ")}]`,
      "        toolCallTimeoutMs: 180000",
      "    - id: mcp-agy-dart-context",
      "      name: '@deepseek-ai/dsh-mcp-client'",
      "      config:",
      "        serverName: agy_dart_context",
      "        transport: stdio",
      `        command: ${yamlStr(servers.context.command)}`,
      `        args: [${servers.context.args.map(yamlStr).join(", ")}]`,
      "        toolCallTimeoutMs: 310000"
    ];
    if (!mcpOnly) {
      lines.push(
        "    - id: agy-dart-native",
        `      name: ${yamlStr(path.join(runtime, "dsh", "plugin.mjs"))}`
      );
    }
    return [...lines, end, ""].join("\n");
  }

  function checkUnmanaged(text) {
    if (
      text.includes(start) ||
      text.includes(end) ||
      /^\s*-\s*id:\s*['"]?(?:mcp-agy-dart-(?:fast|context)|agy-dart-native)['"]?\s*$/m.test(text) ||
      /^\s*serverName:\s*['"]?agy_dart_(?:fast|context)['"]?\s*$/m.test(text)
    ) {
      throw Error("Conflicting agy-dart DSH patch block");
    }
  }

  function ownedRange(raw, executable = process.execPath, mcpOnly, allowLegacy = false) {
    const startIdx = raw.indexOf(start);
    if (startIdx < 0) return null;
    const offset = raw.lastIndexOf("\n", startIdx) + 1;
    const startLeading = raw.slice(offset, startIdx);
    if (!/^ *$/.test(startLeading)) {
      throw Error("Conflicting agy-dart DSH patch block");
    }
    const startLineEnd = raw.indexOf("\n", startIdx + start.length);
    if (startLineEnd < 0) {
      throw Error("Conflicting agy-dart DSH patch block");
    }
    const startTrailing = raw.slice(startIdx + start.length, startLineEnd).replace(/\r$/, "");
    if (!/^ *$/.test(startTrailing)) {
      throw Error("Conflicting agy-dart DSH patch block");
    }
    const bodyStart = startLineEnd + 1;

    const endIdx = raw.indexOf(end, bodyStart);
    if (endIdx < 0) {
      throw Error("Conflicting agy-dart DSH patch block");
    }
    const endLineStart = raw.lastIndexOf("\n", endIdx) + 1;
    if (endLineStart < bodyStart) {
      throw Error("Conflicting agy-dart DSH patch block");
    }
    const endLeading = raw.slice(endLineStart, endIdx);
    if (!/^ *$/.test(endLeading)) {
      throw Error("Conflicting agy-dart DSH patch block");
    }
    const endAfterMarker = endIdx + end.length;
    const endLf = raw.indexOf("\n", endAfterMarker);
    const endTrailing = (endLf < 0 ? raw.slice(endAfterMarker) : raw.slice(endAfterMarker, endLf)).replace(/\r$/, "");
    if (!/^ *$/.test(endTrailing)) {
      throw Error("Conflicting agy-dart DSH patch block");
    }
    const after = endLf < 0 ? raw.length : endLf + 1;

    const sliceNorm = raw.slice(offset, after).replaceAll("\r\n", "\n").trimEnd();
    const candidates =
      typeof mcpOnly === "boolean"
        ? [block(executable, mcpOnly).trimEnd()]
        : [block(executable, false).trimEnd(), block(executable, true).trimEnd()];
    if (candidates.includes(sliceNorm)) {
      return { offset, after };
    }

    const body = raw.slice(bodyStart, endLineStart);
    const parsed = parseYamlBlock(body);
    const modes = typeof mcpOnly === "boolean" ? [mcpOnly] : [false, true];
    const roots = allowLegacy ? [runtime, legacyRuntime] : [runtime];
    const expectedCandidates = roots.flatMap(root => modes.map(mode => expectedPatchEntries(executable, mode, root)));
    if (parsed === null || !expectedCandidates.some((expected) => deepEqualYaml(parsed, expected))) {
      throw Error("Conflicting agy-dart DSH patch block");
    }
    return { offset, after };
  }

  function remove(raw, undo = {}) {
    // Only a prior installer receipt can authorize migration of a reformatted block.
    const range = ownedRange(raw, undo.executable, undo.mcpOnly, !undo.dedicated && Boolean(undo.executable));
    if (!range) {
      checkUnmanaged(raw);
      return raw;
    }
    const newline = raw.includes("\r\n") ? "\r\n" : "\n";
    const tail = raw.slice(range.after);
    let prefix = raw.slice(0, range.offset);
    if (undo.replacedEmptyArray) {
      const rest = prefix + tail;
      checkUnmanaged(rest);
      if (rest.length === 0 || COMMENT_OR_BLANK_ONLY_RE.test(rest)) {
        const replaced = undo.replaced ?? "[]";
        let restored = prefix + replaced;
        if (tail) {
          if (!restored.endsWith("\n") && !tail.startsWith("\r") && !tail.startsWith("\n")) {
            restored += newline;
          }
          restored += tail;
        } else if (undo.hadTrailingNewline && !restored.endsWith("\n")) {
          restored += newline;
        }
        checkUnmanaged(restored);
        return restored;
      }
      return rest;
    }
    if (undo.addedNewline && !tail) prefix = prefix.replace(/\r?\n$/, "");
    let rest = prefix + tail;
    checkUnmanaged(rest);
    if (rest.length > 0 && COMMENT_OR_BLANK_ONLY_RE.test(rest)) {
      const sep = rest.endsWith("\n") ? "" : newline;
      rest = `${rest}${sep}[]${newline}`;
    }
    return rest;
  }

  function buildProfileSpec(profile) {
    const patchFile = path.join(home, ".dsh", "profiles", profile, "cordis.patch.yml");
    return {
      file: patchFile,
      install(original) {
        const raw = original ?? "";
        checkUnmanaged(raw);
        assertYamlArrayOrEmpty(raw);
        const newline = raw.includes("\r\n") ? "\r\n" : "\n";
        const mcpOnly = Boolean(explicitMcpOnly);
        const rendered = block(process.execPath, mcpOnly).replaceAll("\n", newline);
        const emptyMatch = EMPTY_ARRAY_RE.exec(raw);
        if (emptyMatch) {
          const offset = emptyMatch[1].length;
          const replaced = emptyMatch[2] + (emptyMatch[3] ?? "");
          return insertConfig(
            raw,
            offset,
            rendered,
            {
              replacedEmptyArray: true,
              dedicated: runtime !== legacyRuntime,
              hadTrailingNewline: Boolean(emptyMatch[3]),
              executable: process.execPath,
              mcpOnly,
              profile
            },
            replaced
          );
        }
        const addedNewline = raw.length > 0 && !raw.endsWith("\n");
        return insertConfig(raw, raw.length, (addedNewline ? newline : "") + rendered, {
          addedNewline,
          dedicated: runtime !== legacyRuntime,
          executable: process.execPath,
          mcpOnly,
          profile
        });
      },
      verify(raw) {
        assertYamlArrayOrEmpty(raw);
        if (!ownedRange(raw, process.execPath, explicitMcpOnly)) return false;
        const afterRemove = remove(raw, { executable: process.execPath, mcpOnly: explicitMcpOnly });
        assertYamlArrayOrEmpty(afterRemove);
        return true;
      },
      remove
    };
  }

  return [...profiles.map(buildProfileSpec), ...skillSpecs(home, ".dsh", src)];
}
