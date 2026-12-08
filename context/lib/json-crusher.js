/**
 * Zero-dependency reversible JSON / JSONL structural crusher for agy-dart.
 * Clean-room ESM implementation inspired by headroomlabs-ai/headroom SmartCrusher patterns.
 *
 * Preserves schema summaries, head/tail samples, and error/status/anomaly items
 * with original indices while strictly honoring UTF-8 byte budgets (CJK-safe).
 */

import { truncateUtf8Safe } from "./stable-json.js";

const MAX_PARSE_CHARS = 20 * 1024 * 1024; // 20 MB defensive guard
const MIN_JSONL_LINES = 5;

const ERROR_KEY_RE =
  /^(?:err|error|errors|exception|fatal|fail|failed|failure|failures|err_?msg|error_?msg|error_?message|error_?code|stack|traceback)$/i;
const STATUS_KEY_RE = /^(?:status|status_?code|http_?status|http_?code)$/i;
const OK_BOOL_KEY_RE = /^(?:ok|success|passed|healthy|valid)$/i;
const LEVEL_KEY_RE = /^(?:level|severity|status|state|result|outcome|kind|type|log_?level)$/i;
const LEVEL_BAD_VAL_RE =
  /^(?:err|error|fail|failed|failure|exception|fatal|critical|crit|panic|crash|crashed|unhealthy|timeout|timed_out|aborted|rejected)$/i;
const ERROR_VAL_RE = /\b(?:error|err|fail|failed|exception|fatal)\b/i;
const BENIGN_ERR_RE =
  /\b(?:no|zero|0|without)\s+(?:err|error|errors|fail|failed|failures|exceptions?)\b|\berror[-_ ]?free\b/i;

function utf8Bytes(str) {
  const len = str.length;
  if (len === 0) return 0;
  if (len < 256) {
    for (let i = 0; i < len; i++) {
      if (str.charCodeAt(i) >= 128) {
        return Buffer.byteLength(str, "utf8");
      }
    }
    return len;
  }
  return Buffer.byteLength(str, "utf8");
}

const KF_STATUS = 1;
const KF_CODE = 2;
const KF_OK_BOOL = 4;
const KF_ERROR = 8;
const KF_LEVEL = 16;
const KEY_FLAGS_CACHE = new Map();
const MAX_KEY_FLAGS_CACHE = 1024;

function getKeyFlags(k) {
  let flags = KEY_FLAGS_CACHE.get(k);
  if (flags !== undefined) return flags;
  flags = 0;
  if (STATUS_KEY_RE.test(k)) flags |= KF_STATUS;
  else if (k === "code" || k === "errCode" || k === "error_code") flags |= KF_CODE;
  if (OK_BOOL_KEY_RE.test(k)) flags |= KF_OK_BOOL;
  if (ERROR_KEY_RE.test(k)) flags |= KF_ERROR;
  if (LEVEL_KEY_RE.test(k)) flags |= KF_LEVEL;
  if (KEY_FLAGS_CACHE.size >= MAX_KEY_FLAGS_CACHE) {
    KEY_FLAGS_CACHE.clear();
  }
  KEY_FLAGS_CACHE.set(k, flags);
  return flags;
}

function mightContainErrorWord(str) {
  const len = str.length;
  if (len < 3 || len > 4000) return false;
  // Every word in ERROR_VAL_RE (\b(?:error|err|fail|failed|exception|fatal)\b/i)
  // starts with "err", "exc", "fai", or "fat" (case-insensitive).
  for (let i = 0; i <= len - 3; i++) {
    const c0 = str.charCodeAt(i) | 32; // ASCII lowercase
    if (c0 === 101) { // 'e'
      const c1 = str.charCodeAt(i + 1) | 32;
      if (c1 === 114 && (str.charCodeAt(i + 2) | 32) === 114) { // "err"
        return ERROR_VAL_RE.test(str) && !BENIGN_ERR_RE.test(str);
      }
      if (c1 === 120 && (str.charCodeAt(i + 2) | 32) === 99) { // "exc"
        return ERROR_VAL_RE.test(str) && !BENIGN_ERR_RE.test(str);
      }
    } else if (c0 === 102) { // 'f'
      const c1 = str.charCodeAt(i + 1) | 32;
      if (c1 === 97) {
        const c2 = str.charCodeAt(i + 2) | 32;
        if (c2 === 105 || c2 === 116) { // "fai" or "fat"
          return ERROR_VAL_RE.test(str) && !BENIGN_ERR_RE.test(str);
        }
      }
    }
  }
  return false;
}

const TYPE_ARRAY = 1;
const TYPE_BOOLEAN = 2;
const TYPE_NULL = 4;
const TYPE_NUMBER = 8;
const TYPE_OBJECT = 16;
const TYPE_STRING = 32;
const TYPE_OTHER = 64;

function valueTypeBit(v) {
  if (v === null) return TYPE_NULL;
  const t = typeof v;
  if (t === "string") return TYPE_STRING;
  if (t === "number") return TYPE_NUMBER;
  if (t === "boolean") return TYPE_BOOLEAN;
  if (t === "object") return Array.isArray(v) ? TYPE_ARRAY : TYPE_OBJECT;
  return TYPE_OTHER;
}

function formatTypeMask(mask, extraTypes) {
  const parts = [];
  if (mask & TYPE_ARRAY) parts.push("array");
  if (mask & TYPE_BOOLEAN) parts.push("boolean");
  if (mask & TYPE_NULL) parts.push("null");
  if (mask & TYPE_NUMBER) parts.push("number");
  if (mask & TYPE_OBJECT) parts.push("object");
  if (mask & TYPE_STRING) parts.push("string");
  if (extraTypes) {
    for (const et of extraTypes) parts.push(et);
    parts.sort();
  }
  return parts.join("|");
}

function valueType(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Parse a JSON document (object/array) or JSONL/NDJSON stream (>= 5 valid JSON object lines).
 * Returns null if input is not valid JSON/JSONL.
 */
function parseJsonInput(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_PARSE_CHARS) {
    return null;
  }
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 32 && /\s/.test(text[start])) start++;
  while (end > start && text.charCodeAt(end - 1) <= 32 && /\s/.test(text[end - 1])) end--;
  if (start >= end) return null;

  const firstCh = text.charCodeAt(start);
  if (firstCh !== 123 && firstCh !== 91) return null; // '{' or '['
  const lastCh = text.charCodeAt(end - 1);
  const trimmed = start === 0 && end === text.length ? text : text.slice(start, end);

  // 1. Standard JSON object or array
  if ((firstCh === 123 && lastCh === 125) || (firstCh === 91 && lastCh === 93)) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === "object") {
        return {
          format: "json",
          data: parsed,
          isArray: Array.isArray(parsed),
          invalidLines: 0
        };
      }
    } catch {
      // Might be JSONL where first line starts with '{' and last line ends with '}'
    }
  }

  // 2. JSONL / NDJSON (>= 5 valid JSON object lines, >= 90% valid) using zero-split cursor
  if (firstCh === 123) {
    const nonEmpty = [];
    let pos = 0;
    const tLen = trimmed.length;
    while (pos < tLen) {
      let nl = trimmed.indexOf("\n", pos);
      if (nl === -1) nl = tLen;
      let ls = pos;
      let le = nl;
      if (le > ls && trimmed.charCodeAt(le - 1) === 13) le--;
      while (ls < le && trimmed.charCodeAt(ls) <= 32) ls++;
      while (le > ls && trimmed.charCodeAt(le - 1) <= 32) le--;
      if (le > ls) {
        nonEmpty.push(trimmed.slice(ls, le));
      }
      pos = nl + 1;
    }
    if (nonEmpty.length < MIN_JSONL_LINES) return null;

    // Fast reject if first non-empty line is not a JSON object candidate
    const firstLine = nonEmpty[0];
    if (firstLine.charCodeAt(0) !== 123 || firstLine.charCodeAt(firstLine.length - 1) !== 125) return null;

    const objects = [];
    let invalidLines = 0;
    const maxAllowedInvalid = Math.floor(nonEmpty.length * 0.1);

    for (let i = 0; i < nonEmpty.length; i++) {
      const line = nonEmpty[i];
      if (line.charCodeAt(0) !== 123 || line.charCodeAt(line.length - 1) !== 125) {
        invalidLines += 1;
        if (invalidLines > maxAllowedInvalid) return null;
        continue;
      }
      try {
        const obj = JSON.parse(line);
        if (isPlainObject(obj)) {
          objects.push(obj);
        } else {
          invalidLines += 1;
          if (invalidLines > maxAllowedInvalid) return null;
        }
      } catch {
        invalidLines += 1;
        if (invalidLines > maxAllowedInvalid) return null;
      }
    }

    if (objects.length >= MIN_JSONL_LINES && objects.length / nonEmpty.length >= 0.9) {
      return {
        format: "jsonl",
        data: objects,
        isArray: true,
        invalidLines
      };
    }
  }

  return null;
}

/**
 * Fast predicate checking whether text is a valid JSON object/array or JSONL (>= 5 JSON object lines).
 */
export function isJsonLike(text) {
  return parseJsonInput(text) !== null;
}

function isNonEmptyErrorValue(v) {
  if (v === null || v === undefined || v === false || v === 0 || v === "") return false;
  if (typeof v === "string") {
    const t = v.trim();
    if (!t) return false;
    if (/^(?:none|null|ok|false|0|n\/a)$/i.test(t)) return false;
    if (BENIGN_ERR_RE.test(t)) return false;
    return true;
  }
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v).length > 0;
  return true;
}

/**
 * Inspect an array item (up to depth 3) for errors, failures, status >= 400, ok: false,
 * or unexpected nulls in mostly non-nullable fields.
 */
function visitNestedAnomaly(val, depth, reasons, scoreRef) {
  if (val === null || val === undefined) return;
  if (typeof val === "string") return;
  if (Array.isArray(val)) {
    if (depth >= 3) return;
    const limit = Math.min(val.length, 15);
    for (let i = 0; i < limit; i++) {
      visitNestedAnomaly(val[i], depth + 1, reasons, scoreRef);
    }
    return;
  }
  if (typeof val !== "object") return;

  let count = 0;
  for (const k in val) {
    if (!Object.hasOwn(val, k)) continue;
    if (count++ >= 60) break;
    const v = val[k];
    const kf = getKeyFlags(k);
    if (kf & KF_STATUS) {
      let num = Number.NaN;
      if (typeof v === "number") num = v;
      else if (typeof v === "string" && v.length >= 3) {
        const vt = v.trim();
        if (vt.length === 3 && /^\d{3}$/.test(vt)) num = Number(vt);
      }
      if (Number.isFinite(num) && num >= 400) {
        reasons.push(`${k}=${num}`);
        scoreRef.score += 10;
      }
    } else if (kf & KF_CODE) {
      if (typeof v === "number" && Number.isFinite(v) && v >= 400 && v < 600) {
        reasons.push(`${k}=${v}`);
        scoreRef.score += 8;
      } else if (typeof v === "string" && v.length >= 3) {
        const vt = v.trim();
        if (/^(?:ERR_|E[A-Z]{3,}|FAIL|FATAL)/i.test(vt)) {
          reasons.push(`${k}=${vt}`);
          scoreRef.score += 8;
        }
      }
    }
    if ((kf & KF_OK_BOOL) && v === false) {
      reasons.push(`${k}=false`);
      scoreRef.score += 10;
    }
    if ((kf & KF_ERROR) && isNonEmptyErrorValue(v)) {
      reasons.push(k);
      scoreRef.score += 10;
    }
    if ((kf & KF_LEVEL) && typeof v === "string" && v.length >= 3) {
      const vt = v.trim();
      if (vt.length >= 3 && LEVEL_BAD_VAL_RE.test(vt)) {
        reasons.push(`${k}=${vt}`);
        scoreRef.score += 10;
      }
    }
    if (typeof v === "string" && mightContainErrorWord(v)) {
      if (!(kf & KF_ERROR) && !(kf & KF_LEVEL)) {
        reasons.push(`match(${k})`);
        scoreRef.score += 6;
      }
    }
    if (depth < 3 && v !== null && typeof v === "object") {
      visitNestedAnomaly(v, depth + 1, reasons, scoreRef);
    }
  }
}

function scoreItemAnomalyNested(val, depth) {
  const reasons = [];
  const scoreRef = { score: 0 };
  visitNestedAnomaly(val, depth, reasons, scoreRef);
  return scoreRef.score > 0 ? { reasons, score: scoreRef.score } : null;
}

function scoreItemAnomaly(item, nonNullableKeys) {
  let reasons = null;
  let score = 0;

  const addReason = (r, pts) => {
    if (!reasons) reasons = [r];
    else reasons.push(r);
    score += pts;
  };

  function visit(val, depth) {
    if (val === null || val === undefined) return;
    if (typeof val === "string") {
      if (depth === 0 && mightContainErrorWord(val)) {
        addReason("error_text", 6);
      }
      return;
    }
    if (Array.isArray(val)) {
      if (depth >= 3) return;
      const limit = Math.min(val.length, 15);
      for (let i = 0; i < limit; i++) {
        visit(val[i], depth + 1);
      }
      return;
    }
    if (typeof val !== "object") return;

    let count = 0;
    for (const k in val) {
      if (!Object.hasOwn(val, k)) continue;
      if (count++ >= 60) break;
      const v = val[k];

      if (depth === 0 && v === null && nonNullableKeys && nonNullableKeys.has(k)) {
        addReason(`unexpected_null(${k})`, 5);
        continue;
      }

      const kf = getKeyFlags(k);
      if (kf & KF_STATUS) {
        let num = Number.NaN;
        if (typeof v === "number") {
          num = v;
        } else if (typeof v === "string" && v.length >= 3) {
          const vt = v.trim();
          if (vt.length === 3 && /^\d{3}$/.test(vt)) num = Number(vt);
        }
        if (Number.isFinite(num) && num >= 400) {
          addReason(`${k}=${num}`, 10);
        }
      } else if (kf & KF_CODE) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 400 && v < 600) {
          addReason(`${k}=${v}`, 8);
        } else if (typeof v === "string" && v.length >= 3) {
          const vt = v.trim();
          if (/^(?:ERR_|E[A-Z]{3,}|FAIL|FATAL)/i.test(vt)) {
            addReason(`${k}=${vt}`, 8);
          }
        }
      }

      if ((kf & KF_OK_BOOL) && v === false) {
        addReason(`${k}=false`, 10);
      }

      if ((kf & KF_ERROR) && isNonEmptyErrorValue(v)) {
        addReason(k, 10);
      }

      if ((kf & KF_LEVEL) && typeof v === "string" && v.length >= 3) {
        const vt = v.trim();
        if (vt.length >= 3 && LEVEL_BAD_VAL_RE.test(vt)) {
          addReason(`${k}=${vt}`, 10);
        }
      }

      if (typeof v === "string" && mightContainErrorWord(v)) {
        if (!(kf & KF_ERROR) && !(kf & KF_LEVEL)) {
          addReason(`match(${k})`, 6);
        }
      }

      if (depth < 3 && v !== null && typeof v === "object") {
        visit(v, depth + 1);
      }
    }
  }

  visit(item, 0);
  if (score === 0) return null;
  const uniqueReasons = [];
  for (const r of reasons) {
    if (!uniqueReasons.includes(r)) uniqueReasons.push(r);
    if (uniqueReasons.length >= 4) break;
  }
  return { score, reason: uniqueReasons.join(", ") };
}

/**
 * Infer a compact schema summary across an array's items and identify mostly non-nullable fields.
 */
function analyzeArray(arr, maxSchemaKeys = 24) {
  const total = arr.length;
  const typeCounts = {};
  const fieldMap = new Map();
  let objectCount = 0;
  let extraKeyCount = 0;
  const MAX_TRACKED_KEYS = 80;

  // Scan up to 50k items directly; beyond that stride evenly to keep latency bounded
  const stride = total > 50000 ? Math.ceil(total / 50000) : 1;

  for (let i = 0; i < total; i += stride) {
    const item = arr[i];
    const t = valueType(item);
    typeCounts[t] = (typeCounts[t] || 0) + 1;

    if (t === "object") {
      objectCount += 1;
      const keys = Object.keys(item);
      for (let j = 0; j < keys.length; j++) {
        const k = keys[j];
        let info = fieldMap.get(k);
        if (!info) {
          if (fieldMap.size >= MAX_TRACKED_KEYS) {
            extraKeyCount += 1;
            continue;
          }
          info = { types: new Set(), present: 0, nulls: 0 };
          fieldMap.set(k, info);
        }
        info.present += 1;
        const vt = valueType(item[k]);
        info.types.add(vt);
        if (vt === "null") info.nulls += 1;
      }
    }
  }

  const nonNullableKeys = new Set();
  if (objectCount >= 5) {
    const maxRareNulls = Math.max(2, Math.floor(objectCount * 0.15));
    for (const [k, info] of fieldMap.entries()) {
      if (ERROR_KEY_RE.test(k)) continue;
      const nonNullCount = info.present - info.nulls;
      if (
        info.present / objectCount >= 0.8 &&
        nonNullCount / objectCount >= 0.8 &&
        info.nulls >= 1 &&
        info.nulls <= maxRareNulls
      ) {
        nonNullableKeys.add(k);
      }
    }
  }

  let schema;
  if (objectCount > 0) {
    const sortedFields = [...fieldMap.entries()].sort((a, b) => {
      if (b[1].present !== a[1].present) return b[1].present - a[1].present;
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });
    const shown = sortedFields.slice(0, maxSchemaKeys);
    schema = {};
    for (const [k, info] of shown) {
      const typeStr = [...info.types].sort().join("|");
      const missing = Math.max(0, objectCount - info.present);
      const notes = [];
      if (info.nulls > 0) notes.push(`null:${info.nulls}`);
      if (missing > 0) notes.push(`missing:${missing}`);
      const val = notes.length > 0 ? `${typeStr} (${notes.join(", ")})` : typeStr;
      if (k === "__proto__") {
        Object.defineProperty(schema, k, { value: val, enumerable: true, writable: true, configurable: true });
      } else {
        schema[k] = val;
      }
    }
    const omittedKeys = sortedFields.length - shown.length + extraKeyCount;
    if (omittedKeys > 0) {
      schema["..."] = `+${omittedKeys} more keys`;
    }
  } else {
    schema = { _elementTypes: typeCounts };
  }

  return { schema, nonNullableKeys, objectCount, typeCounts };
}

function findArrayAnomalies(arr, nonNullableKeys, headCount, tailCount, maxAnomalyItems) {
  if (maxAnomalyItems <= 0 || arr.length === 0) {
    return { totalAnomalies: 0, selected: [] };
  }
  const matches = [];
  const total = arr.length;
  for (let i = 0; i < total; i++) {
    const res = scoreItemAnomaly(arr[i], nonNullableKeys);
    if (res) {
      const isMiddle = i >= headCount && i < total - tailCount;
      matches.push({
        index: i,
        score: res.score + (isMiddle ? 1 : 0),
        reason: res.reason,
        item: arr[i]
      });
    }
  }
  if (matches.length === 0) {
    return { totalAnomalies: 0, selected: [] };
  }

  matches.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
  const selected = matches.slice(0, maxAnomalyItems).sort((a, b) => a.index - b.index);
  return { totalAnomalies: matches.length, selected };
}

function compactValue(val, opts, depth) {
  if (val === null || val === undefined) return val;
  const t = typeof val;
  if (t === "number" || t === "boolean") return val;

  if (t === "string") {
    const bytes = utf8Bytes(val);
    if (bytes > opts.maxStringBytes) {
      opts.stats.crushedStrings += 1;
      const suffix = `... [truncated, ${bytes}B]`;
      const keep = Math.max(16, opts.maxStringBytes - utf8Bytes(suffix));
      return `${truncateUtf8Safe(val, keep)}${suffix}`;
    }
    return val;
  }

  if (Array.isArray(val)) {
    if (depth >= opts.maxDepth) {
      opts.stats.crushedArrays += 1;
      return `[Array(${val.length})]`;
    }
    const needCrush =
      val.length > opts.nestedHead + opts.nestedTail + 2 ||
      (val.length > 0 && estimateQuickBytes(val, opts.nestedArrayByteThreshold + 1) > opts.nestedArrayByteThreshold);
    if (needCrush && val.length > 0) {
      opts.stats.crushedArrays += 1;
      return buildCrushedArrayNode(val, {
        ...opts,
        headItems: Math.min(opts.nestedHead, opts.headItems),
        tailItems: Math.min(opts.nestedTail, opts.tailItems),
        maxAnomalyItems: Math.min(opts.nestedAnomalies, opts.maxAnomalyItems),
        maxSchemaKeys: Math.min(opts.maxSchemaKeys, 16)
      }, depth + 1, false);
    }
    return val.map((el) => compactValue(el, opts, depth + 1));
  }

  if (t === "object") {
    const keys = Object.keys(val);
    if (depth >= opts.maxDepth) {
      opts.stats.crushedObjects += 1;
      const preview = keys.slice(0, 5).join(", ");
      return `[Object(${keys.length} keys${preview ? `: ${preview}${keys.length > 5 ? ", ..." : ""}` : ""})]`;
    }
    return compactObject(val, opts, depth);
  }

  return String(val);
}

/** Fast bounded byte-size estimator to avoid full JSON.stringify on massive nested subtrees */
function estimateQuickBytes(val, limit) {
  let acc = 0;
  function walk(v, d) {
    if (acc >= limit) return;
    if (v === null || v === undefined) {
      acc += 4;
      return;
    }
    const t = typeof v;
    if (t === "string") {
      acc += utf8Bytes(v) + 2;
      return;
    }
    if (t === "number" || t === "boolean") {
      acc += 6;
      return;
    }
    if (d > 4) {
      acc += 32;
      return;
    }
    if (Array.isArray(v)) {
      acc += 2;
      for (let i = 0; i < v.length && acc < limit; i++) {
        walk(v[i], d + 1);
        acc += 1;
      }
      return;
    }
    if (t === "object") {
      acc += 2;
      const ks = Object.keys(v);
      for (let i = 0; i < ks.length && acc < limit; i++) {
        acc += utf8Bytes(ks[i]) + 4;
        walk(v[ks[i]], d + 1);
      }
    }
  }
  walk(val, 0);
  return acc;
}

function setOwnSafeProp(obj, key, value) {
  if (key === "__proto__") {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true
    });
  } else {
    obj[key] = value;
  }
}

function compactObject(obj, opts, depth) {
  const keys = Object.keys(obj);
  const maxKeys = depth === 0 ? opts.maxTopKeys : opts.maxObjKeys;
  const out = {};

  if (keys.length <= maxKeys) {
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      setOwnSafeProp(out, k, compactValue(obj[k], opts, depth + 1));
    }
    return out;
  }

  opts.stats.crushedObjects += 1;
  const headCount = Math.max(2, Math.floor(maxKeys * 0.5));
  const tailCount = Math.max(1, Math.min(2, maxKeys - headCount));
  const anomalySlots = Math.max(0, maxKeys - headCount - tailCount);

  const selected = new Set();
  for (let i = 0; i < Math.min(headCount, keys.length); i++) {
    selected.add(keys[i]);
  }

  // Prioritize keys whose names or values contain anomalies
  if (anomalySlots > 0) {
    let added = 0;
    for (let i = headCount; i < keys.length - tailCount && added < anomalySlots; i++) {
      const k = keys[i];
      const v = obj[k];
      const keyIsAnomaly =
        (ERROR_KEY_RE.test(k) && isNonEmptyErrorValue(v)) ||
        (OK_BOOL_KEY_RE.test(k) && v === false) ||
        scoreItemAnomaly(v, null) !== null;
      if (keyIsAnomaly) {
        selected.add(k);
        added += 1;
      }
    }
  }

  for (let i = Math.max(headCount, keys.length - tailCount); i < keys.length; i++) {
    selected.add(keys[i]);
  }

  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (selected.has(k)) {
      setOwnSafeProp(out, k, compactValue(obj[k], opts, depth + 1));
    }
  }
  const omitted = keys.length - selected.size;
  if (omitted > 0) {
    out._omittedKeys = omitted;
  }
  return out;
}

/**
 * Fused single-pass schema inference + anomaly scan for arrays <= 50k items.
 * Falls back to strided analyzeArray + findArrayAnomalies when arr.length > 50k.
 */
function analyzeAndFindAnomalies(arr, maxSchemaKeys, headCount, tailCount, maxAnomalyItems) {
  const total = arr.length;
  if (total > 50000) {
    const { schema, nonNullableKeys } = analyzeArray(arr, maxSchemaKeys);
    const { totalAnomalies, selected } = findArrayAnomalies(
      arr,
      nonNullableKeys,
      headCount,
      tailCount,
      maxAnomalyItems
    );
    return { schema, totalAnomalies, selected };
  }

  const typeCounts = {};
  const fieldMap = new Map();
  let objectCount = 0;
  let extraKeyCount = 0;
  const MAX_TRACKED_KEYS = 80;
  const maxPossibleRareNulls = Math.max(2, Math.floor(total * 0.15));
  const wantAnomalies = maxAnomalyItems > 0;
  const matchByIndex = wantAnomalies ? new Map() : null;

  for (let i = 0; i < total; i++) {
    const item = arr[i];
    if (item !== null && typeof item === "object" && !Array.isArray(item)) {
      typeCounts.object = (typeCounts.object || 0) + 1;
      objectCount += 1;
      let reasons = null;
      let score = 0;
      let kCount = 0;
      for (const k in item) {
        if (!Object.hasOwn(item, k)) continue;
        const val = item[k];
        let info = fieldMap.get(k);
        if (!info) {
          if (fieldMap.size >= MAX_TRACKED_KEYS) {
            extraKeyCount += 1;
          } else {
            info = { typeMask: 0, extraTypes: null, present: 0, nulls: 0, nullIndices: null };
            fieldMap.set(k, info);
          }
        }
        const bit = valueTypeBit(val);
        if (info) {
          info.present += 1;
          info.typeMask |= bit;
          if (bit === TYPE_OTHER) {
            if (!info.extraTypes) info.extraTypes = new Set();
            info.extraTypes.add(typeof val);
          } else if (bit === TYPE_NULL) {
            info.nulls += 1;
            if (wantAnomalies && info.nulls <= maxPossibleRareNulls && !(getKeyFlags(k) & KF_ERROR)) {
              if (!info.nullIndices) info.nullIndices = [i];
              else info.nullIndices.push(i);
            } else if (info.nullIndices && info.nulls > maxPossibleRareNulls) {
              info.nullIndices = null;
            }
          }
        }
        if (wantAnomalies && kCount < 60) {
          kCount++;
          const kf = getKeyFlags(k);
          if (kf & KF_STATUS) {
            let num = Number.NaN;
            if (bit === TYPE_NUMBER) num = val;
            else if (bit === TYPE_STRING && val.length >= 3) {
              const vt = val.trim();
              if (vt.length === 3 && /^\d{3}$/.test(vt)) num = Number(vt);
            }
            if (Number.isFinite(num) && num >= 400) {
              if (!reasons) reasons = [`${k}=${num}`]; else reasons.push(`${k}=${num}`);
              score += 10;
            }
          } else if (kf & KF_CODE) {
            if (bit === TYPE_NUMBER && Number.isFinite(val) && val >= 400 && val < 600) {
              if (!reasons) reasons = [`${k}=${val}`]; else reasons.push(`${k}=${val}`);
              score += 8;
            } else if (bit === TYPE_STRING && val.length >= 3) {
              const vt = val.trim();
              if (/^(?:ERR_|E[A-Z]{3,}|FAIL|FATAL)/i.test(vt)) {
                if (!reasons) reasons = [`${k}=${vt}`]; else reasons.push(`${k}=${vt}`);
                score += 8;
              }
            }
          }
          if ((kf & KF_OK_BOOL) && val === false) {
            if (!reasons) reasons = [`${k}=false`]; else reasons.push(`${k}=false`);
            score += 10;
          }
          if ((kf & KF_ERROR) && isNonEmptyErrorValue(val)) {
            if (!reasons) reasons = [k]; else reasons.push(k);
            score += 10;
          }
          if ((kf & KF_LEVEL) && bit === TYPE_STRING && val.length >= 3) {
            const vt = val.trim();
            if (vt.length >= 3 && LEVEL_BAD_VAL_RE.test(vt)) {
              if (!reasons) reasons = [`${k}=${vt}`]; else reasons.push(`${k}=${vt}`);
              score += 10;
            }
          }
          if (bit === TYPE_STRING && mightContainErrorWord(val)) {
            if (!(kf & KF_ERROR) && !(kf & KF_LEVEL)) {
              if (!reasons) reasons = [`match(${k})`]; else reasons.push(`match(${k})`);
              score += 6;
            }
          }
          if ((bit === TYPE_OBJECT || bit === TYPE_ARRAY) && val !== null) {
            const subRes = scoreItemAnomalyNested(val, 1);
            if (subRes) {
              if (!reasons) reasons = subRes.reasons;
              else for (const r of subRes.reasons) reasons.push(r);
              score += subRes.score;
            }
          }
        }
      }
      if (wantAnomalies && score > 0) {
        const uniqueReasons = [];
        for (const r of reasons) {
          if (!uniqueReasons.includes(r)) uniqueReasons.push(r);
          if (uniqueReasons.length >= 4) break;
        }
        const isMiddle = i >= headCount && i < total - tailCount;
        matchByIndex.set(i, {
          index: i,
          score: score + (isMiddle ? 1 : 0),
          reason: uniqueReasons.join(", "),
          item
        });
      }
    } else {
      const t = valueType(item);
      typeCounts[t] = (typeCounts[t] || 0) + 1;
      if (wantAnomalies) {
        const res = scoreItemAnomaly(item, null);
        if (res) {
          const isMiddle = i >= headCount && i < total - tailCount;
          matchByIndex.set(i, {
            index: i,
            score: res.score + (isMiddle ? 1 : 0),
            reason: res.reason,
            item
          });
        }
      }
    }
  }

  const nonNullableKeys = new Set();
  const rescoreIndices = new Set();
  if (objectCount >= 5) {
    const maxRareNulls = Math.max(2, Math.floor(objectCount * 0.15));
    for (const [k, info] of fieldMap.entries()) {
      if (getKeyFlags(k) & KF_ERROR) continue;
      const nonNullCount = info.present - info.nulls;
      if (
        info.present / objectCount >= 0.8 &&
        nonNullCount / objectCount >= 0.8 &&
        info.nulls >= 1 &&
        info.nulls <= maxRareNulls
      ) {
        nonNullableKeys.add(k);
        if (wantAnomalies && info.nullIndices) {
          for (const idx of info.nullIndices) rescoreIndices.add(idx);
        }
      }
    }
  }

  if (wantAnomalies && rescoreIndices.size > 0) {
    for (const idx of rescoreIndices) {
      const res = scoreItemAnomaly(arr[idx], nonNullableKeys);
      if (res) {
        const isMiddle = idx >= headCount && idx < total - tailCount;
        matchByIndex.set(idx, {
          index: idx,
          score: res.score + (isMiddle ? 1 : 0),
          reason: res.reason,
          item: arr[idx]
        });
      }
    }
  }

  let schema;
  if (objectCount > 0) {
    const sortedFields = [...fieldMap.entries()].sort((a, b) => {
      if (b[1].present !== a[1].present) return b[1].present - a[1].present;
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });
    const shown = sortedFields.slice(0, maxSchemaKeys);
    schema = {};
    for (const [k, info] of shown) {
      const typeStr = formatTypeMask(info.typeMask, info.extraTypes);
      const missing = Math.max(0, objectCount - info.present);
      const notes = [];
      if (info.nulls > 0) notes.push(`null:${info.nulls}`);
      if (missing > 0) notes.push(`missing:${missing}`);
      const val = notes.length > 0 ? `${typeStr} (${notes.join(", ")})` : typeStr;
      if (k === "__proto__") {
        Object.defineProperty(schema, k, { value: val, enumerable: true, writable: true, configurable: true });
      } else {
        schema[k] = val;
      }
    }
    const omittedKeys = sortedFields.length - shown.length + extraKeyCount;
    if (omittedKeys > 0) {
      schema["..."] = `+${omittedKeys} more keys`;
    }
  } else {
    schema = { _elementTypes: typeCounts };
  }

  if (!wantAnomalies || matchByIndex.size === 0) {
    return { schema, totalAnomalies: 0, selected: [] };
  }
  const matches = Array.from(matchByIndex.values());
  matches.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
  const selected = matches.slice(0, maxAnomalyItems).sort((a, b) => a.index - b.index);
  return { schema, totalAnomalies: matches.length, selected };
}

function buildCrushedArrayNode(arr, opts, depth, isRoot) {
  const total = arr.length;
  const hCount = Math.min(opts.headItems, total);
  const tCount = Math.min(opts.tailItems, Math.max(0, total - hCount));

  const { schema, totalAnomalies, selected } = analyzeAndFindAnomalies(
    arr,
    opts.maxSchemaKeys,
    hCount,
    tCount,
    opts.maxAnomalyItems
  );

  const head = [];
  for (let i = 0; i < hCount; i++) {
    head.push(compactValue(arr[i], opts, depth + 1));
  }

  const tail = [];
  const tailStart = total - tCount;
  for (let i = tailStart; i < total; i++) {
    tail.push(compactValue(arr[i], opts, depth + 1));
  }

  const anomalies = selected.map((a) => ({
    index: a.index,
    reason: a.reason,
    item: compactValue(a.item, opts, depth + 1)
  }));

  // Count distinct indices actually shown across head, tail, and anomalies
  const shownIndices = new Set();
  for (let i = 0; i < hCount; i++) shownIndices.add(i);
  for (let i = tailStart; i < total; i++) shownIndices.add(i);
  for (const a of selected) shownIndices.add(a.index);
  const omittedItems = Math.max(0, total - shownIndices.size);

  if (isRoot) {
    opts.stats.totalItems = total;
    opts.stats.keptHead = head.length;
    opts.stats.keptTail = tail.length;
    opts.stats.keptAnomalies += anomalies.length;
    opts.stats.totalAnomalies += totalAnomalies;
  } else {
    opts.stats.totalAnomalies += totalAnomalies;
    opts.stats.keptAnomalies += anomalies.length;
  }

  const node = isRoot
    ? {
        _crushed: true,
        format: opts.rootFormat,
        totalItems: total,
        rawBytes: opts.rawBytes,
        schema,
        head
      }
    : {
        _crushedArray: true,
        totalItems: total,
        schema,
        head
      };

  if (anomalies.length > 0) {
    node.anomalies = anomalies;
    if (totalAnomalies > anomalies.length) {
      node.anomaliesTotal = totalAnomalies;
    }
  }
  if (tail.length > 0) {
    node.tail = tail;
  }
  if (omittedItems > 0) {
    node.omittedItems = omittedItems;
  }
  if (isRoot && opts.invalidLines > 0) {
    node.skippedInvalidLines = opts.invalidLines;
  }
  if (isRoot && opts.hint) {
    node.hint = opts.hint;
  }
  return node;
}

function buildCrushedRoot(parsed, rawBytes, profile, hint) {
  const stats = {
    format: parsed.format === "jsonl" ? "jsonl" : parsed.isArray ? "json_array" : "json_object",
    crushedArrays: 0,
    crushedStrings: 0,
    crushedObjects: 0,
    keptAnomalies: 0,
    totalAnomalies: 0
  };

  const opts = {
    ...profile,
    rawBytes,
    rootFormat: stats.format,
    invalidLines: parsed.invalidLines || 0,
    hint,
    stats
  };

  let payload;
  if (parsed.flatScan) {
    stats.crushedArrays += 1;
    payload = buildCrushedFlatArrayNode(parsed.flatScan, opts);
  } else if (parsed.isArray) {
    stats.crushedArrays += 1;
    payload = buildCrushedArrayNode(parsed.data, opts, 0, true);
  } else {
    const topKeys = Object.keys(parsed.data);
    stats.topLevelKeys = topKeys.length;
    const compacted = compactObject(parsed.data, opts, 0);
    const meta = {
      format: "json_object",
      rawBytes,
      topLevelKeys: topKeys.length,
      ...(hint ? { hint } : {})
    };
    payload = {
      ...compacted,
      _crushed: meta
    };
  }

  const text = profile.pretty ? JSON.stringify(payload, null, 2) : JSON.stringify(payload);
  return { text, stats };
}

/**
 * Sound zero-object-alloc RFC-8259 scanner for large flat top-level JSON object arrays
 * (`[{...}, {...}, ...]`, >= 16 KB, <= 50,000 items).
 *
 * Computes exact schema counts, locates head/tail item byte spans, and collects a sound
 * superset of anomaly + rare-null candidate spans so only the few kept/candidate objects
 * are ever passed to `JSON.parse`. Returns `null` on any nested object/array, string escape,
 * duplicate key, non-object item, > 50,000 items, or syntax irregularity so the caller
 * transparently falls back to full `JSON.parse`.
 */
const FLAT_JSON_DISALLOWED_RE = /[\x00-\x1f\\]/;
const GLOBAL_ERR_WORD_RE = /\b(?:error|err|fail|failed|exception|fatal)\b/gi;

function tryScanFlatJsonArray(trimmed, maxHead, maxTail, wantAnomalies) {
  const len = trimmed.length;
  if (len < 16384 || trimmed.charCodeAt(0) !== 91 || trimmed.charCodeAt(len - 1) !== 93) {
    return null;
  }
  // Single native C++ Irregexp pass proves zero escapes and zero control chars (0x00..0x1F)
  // anywhere in the input, making SIMD indexOf('"') 100% RFC-8259 exact for string tokens.
  if (FLAT_JSON_DISALLOWED_RE.test(trimmed)) {
    return null;
  }

  // Single native C++ Irregexp pass locates all error-word offsets across the entire payload.
  // If more than 256 matches occur (e.g. a key named "error" on every item), bail to JSON.parse.
  let errOffsets = null;
  let errCursor = 0;
  if (wantAnomalies) {
    GLOBAL_ERR_WORD_RE.lastIndex = 0;
    let m;
    while ((m = GLOBAL_ERR_WORD_RE.exec(trimmed)) !== null) {
      if (!errOffsets) errOffsets = [m.index];
      else {
        if (errOffsets.length >= 256) return null;
        errOffsets.push(m.index);
      }
    }
  }

  let pos = 1;
  while (pos < len && trimmed.charCodeAt(pos) === 32) pos++;
  if (pos >= len || trimmed.charCodeAt(pos) === 93) return null; // empty array -> standard path

  const MAX_TRACKED_KEYS = 80;
  const MAX_ITEMS = 50000;
  const MAX_NULL_TRACK = Math.max(2, Math.floor(MAX_ITEMS * 0.15));

  const fieldMap = new Map();
  const keyIntern = new Map();
  const protoKeys = [];
  let protoLocked = false;
  let extraKeyCount = 0;
  let total = 0;

  const headBounds = [];
  const tailRing = maxTail > 0 ? new Array(maxTail) : null;
  let tailRingPos = 0;
  const anomalyCandidates = [];

  while (pos < len) {
    if (trimmed.charCodeAt(pos) !== 123) return null; // non-object element -> fallback
    if (total >= MAX_ITEMS) return null; // > 50k uses strided analyzeArray -> fallback

    const itemIdx = total;
    const itemStart = pos;
    pos++;
    while (pos < len && trimmed.charCodeAt(pos) === 32) pos++;

    let kCount = 0;
    let maybeAnomaly = false;
    let hadNullInItem = false;
    let expectKey = trimmed.charCodeAt(pos) !== 125;

    while (expectKey) {
      let entry = null;

      // Fast path: homogeneous object sharing item 0's key sequence `"key":`
      if (protoLocked && kCount < protoKeys.length) {
        const pk = protoKeys[kCount];
        const tok = pk.rawToken;
        const tLen = tok.length;
        if (
          pos + tLen < len &&
          trimmed.charCodeAt(pos) === 34 &&
          trimmed.charCodeAt(pos + tLen - 1) === 58 &&
          trimmed.startsWith(tok, pos)
        ) {
          entry = pk;
          pos += tLen;
        }
      }

      if (!entry) {
        if (trimmed.charCodeAt(pos) !== 34) return null; // must start with '"'
        const ks = pos + 1;
        const ke = trimmed.indexOf('"', ks);
        if (ke === -1) return null;
        const keyName = trimmed.slice(ks, ke);
        pos = ke + 1;
        while (pos < len && trimmed.charCodeAt(pos) === 32) pos++;
        if (trimmed.charCodeAt(pos) !== 58) return null; // ':'
        pos++;

        entry = keyIntern.get(keyName);
        if (!entry) {
          let info = null;
          if (fieldMap.size < MAX_TRACKED_KEYS) {
            info = { typeMask: 0, extraTypes: null, present: 0, nulls: 0, nullEntries: null };
            fieldMap.set(keyName, info);
          }
          entry = {
            name: keyName,
            rawToken: `"${keyName}":`,
            kf: getKeyFlags(keyName),
            info,
            lastObj: -1
          };
          keyIntern.set(keyName, entry);
          if (!protoLocked && protoKeys.length < 24) {
            protoKeys.push(entry);
          }
        }
      }

      if (entry.lastObj === itemIdx) return null; // duplicate key in same object -> fallback
      entry.lastObj = itemIdx;

      while (pos < len && trimmed.charCodeAt(pos) === 32) pos++;
      if (pos >= len) return null;

      const vc = trimmed.charCodeAt(pos);
      const info = entry.info;
      const kf = entry.kf;
      const checkAnom = wantAnomalies && kCount < 60;
      kCount++;

      if (vc === 34) {
        // String value: native C++ SIMD indexOf('"') jump (zero escapes/controls already proven)
        const vs = pos + 1;
        const p = trimmed.indexOf('"', vs);
        if (p === -1) return null;
        const valLen = p - vs;
        pos = p + 1;

        if (info) {
          info.present += 1;
          info.typeMask |= TYPE_STRING;
        } else {
          extraKeyCount += 1;
        }

        if (checkAnom && !maybeAnomaly && kf !== 0) {
          if ((kf & KF_ERROR) && valLen > 0) {
            maybeAnomaly = true;
          } else if ((kf & KF_STATUS) && valLen >= 3) {
            const fc = trimmed.charCodeAt(vs);
            if (fc === 32 || fc >= 128 || (fc >= 52 && fc <= 57)) {
              maybeAnomaly = true;
            }
          } else if ((kf & KF_CODE) && valLen >= 3) {
            const fc = trimmed.charCodeAt(vs);
            const lc = fc | 32;
            if (lc === 101 || lc === 102 || fc === 32 || fc >= 128) {
              maybeAnomaly = true;
            }
          }
          if (!maybeAnomaly && (kf & KF_LEVEL) && valLen >= 3) {
            const fc = trimmed.charCodeAt(vs);
            const lc = fc | 32;
            if (
              lc === 101 || lc === 102 || lc === 99 || lc === 112 ||
              lc === 117 || lc === 116 || lc === 97 || lc === 114 ||
              fc === 32 || fc >= 128
            ) {
              if (LEVEL_BAD_VAL_RE.test(trimmed.slice(vs, p).trim())) {
                maybeAnomaly = true;
              }
            }
          }
        }
      } else if (vc === 45 || (vc >= 48 && vc <= 57)) {
        // RFC-8259 number
        const ns = pos;
        let p = pos;
        if (vc === 45) {
          p++;
          if (p >= len) return null;
        }
        const d0 = trimmed.charCodeAt(p);
        if (d0 === 48) {
          p++;
          if (p < len) {
            const next = trimmed.charCodeAt(p);
            if (next >= 48 && next <= 57) return null;
          }
        } else if (d0 >= 49 && d0 <= 57) {
          p++;
          while (p < len) {
            const d = trimmed.charCodeAt(p);
            if (d >= 48 && d <= 57) p++;
            else break;
          }
        } else {
          return null;
        }
        if (p < len && trimmed.charCodeAt(p) === 46) {
          p++;
          const fracStart = p;
          while (p < len) {
            const d = trimmed.charCodeAt(p);
            if (d >= 48 && d <= 57) p++;
            else break;
          }
          if (p === fracStart) return null;
        }
        if (p < len && (trimmed.charCodeAt(p) === 101 || trimmed.charCodeAt(p) === 69)) {
          p++;
          if (p < len && (trimmed.charCodeAt(p) === 43 || trimmed.charCodeAt(p) === 45)) p++;
          const expStart = p;
          while (p < len) {
            const d = trimmed.charCodeAt(p);
            if (d >= 48 && d <= 57) p++;
            else break;
          }
          if (p === expStart) return null;
        }
        pos = p;

        if (info) {
          info.present += 1;
          info.typeMask |= TYPE_NUMBER;
        } else {
          extraKeyCount += 1;
        }

        if (checkAnom && !maybeAnomaly && kf !== 0) {
          if (kf & (KF_STATUS | KF_CODE)) {
            const nLen = p - ns;
            if (nLen >= 3) {
              const num = Number(trimmed.slice(ns, p));
              if (Number.isFinite(num) && num >= 400 && ((kf & KF_STATUS) || num < 600)) {
                maybeAnomaly = true;
              }
            }
          }
          if (!maybeAnomaly && (kf & KF_ERROR)) {
            if (!(p - ns === 1 && trimmed.charCodeAt(ns) === 48)) {
              maybeAnomaly = true;
            }
          }
        }
      } else if (vc === 116) {
        if (
          pos + 3 >= len ||
          trimmed.charCodeAt(pos + 1) !== 114 ||
          trimmed.charCodeAt(pos + 2) !== 117 ||
          trimmed.charCodeAt(pos + 3) !== 101
        ) {
          return null;
        }
        pos += 4;
        if (info) {
          info.present += 1;
          info.typeMask |= TYPE_BOOLEAN;
        } else {
          extraKeyCount += 1;
        }
        if (checkAnom && (kf & KF_ERROR)) maybeAnomaly = true;
      } else if (vc === 102) {
        if (
          pos + 4 >= len ||
          trimmed.charCodeAt(pos + 1) !== 97 ||
          trimmed.charCodeAt(pos + 2) !== 108 ||
          trimmed.charCodeAt(pos + 3) !== 115 ||
          trimmed.charCodeAt(pos + 4) !== 101
        ) {
          return null;
        }
        pos += 5;
        if (info) {
          info.present += 1;
          info.typeMask |= TYPE_BOOLEAN;
        } else {
          extraKeyCount += 1;
        }
        if (checkAnom && (kf & KF_OK_BOOL)) maybeAnomaly = true;
      } else if (vc === 110) {
        if (
          pos + 3 >= len ||
          trimmed.charCodeAt(pos + 1) !== 117 ||
          trimmed.charCodeAt(pos + 2) !== 108 ||
          trimmed.charCodeAt(pos + 3) !== 108
        ) {
          return null;
        }
        pos += 4;
        if (info) {
          info.present += 1;
          info.typeMask |= TYPE_NULL;
          info.nulls += 1;
          if (wantAnomalies && info.nulls <= MAX_NULL_TRACK && !(kf & KF_ERROR)) {
            hadNullInItem = true;
            if (!info.nullEntries) info.nullEntries = [[itemIdx, itemStart, -1]];
            else info.nullEntries.push([itemIdx, itemStart, -1]);
          } else if (info.nullEntries && info.nulls > MAX_NULL_TRACK) {
            info.nullEntries = null;
          }
        } else {
          extraKeyCount += 1;
        }
      } else {
        return null;
      }

      while (pos < len && trimmed.charCodeAt(pos) === 32) pos++;
      if (pos >= len) return null;
      const sep = trimmed.charCodeAt(pos);
      if (sep === 44) {
        pos++;
        while (pos < len && trimmed.charCodeAt(pos) === 32) pos++;
        if (pos >= len || trimmed.charCodeAt(pos) === 125) return null; // trailing comma
      } else if (sep === 125) {
        expectKey = false;
      } else {
        return null;
      }
    }

    if (trimmed.charCodeAt(pos) !== 125) return null;
    const itemEnd = pos + 1;
    pos = itemEnd;
    if (!protoLocked) protoLocked = true;

    // O(1) check whether any global error-word match fell inside this item
    if (errOffsets) {
      while (errCursor < errOffsets.length && errOffsets[errCursor] < itemStart) errCursor++;
      if (errCursor < errOffsets.length && errOffsets[errCursor] < itemEnd) {
        maybeAnomaly = true;
      }
    }

    if (hadNullInItem) {
      for (const info of fieldMap.values()) {
        const ne = info.nullEntries;
        if (ne && ne.length > 0) {
          const last = ne[ne.length - 1];
          if (last[0] === itemIdx && last[2] === -1) last[2] = itemEnd;
        }
      }
    }

    if (itemIdx < maxHead) {
      headBounds.push([itemStart, itemEnd]);
    }
    if (tailRing) {
      tailRing[tailRingPos] = [itemIdx, itemStart, itemEnd];
      tailRingPos = (tailRingPos + 1) % maxTail;
    }
    if (maybeAnomaly) {
      anomalyCandidates.push([itemIdx, itemStart, itemEnd]);
    }
    total++;

    while (pos < len && trimmed.charCodeAt(pos) === 32) pos++;
    if (pos >= len) return null;
    const arrSep = trimmed.charCodeAt(pos);
    if (arrSep === 44) {
      pos++;
      while (pos < len && trimmed.charCodeAt(pos) === 32) pos++;
      if (pos >= len || trimmed.charCodeAt(pos) === 93) return null; // trailing comma
    } else if (arrSep === 93) {
      pos++;
      break;
    } else {
      return null;
    }
  }

  while (pos < len && trimmed.charCodeAt(pos) === 32) pos++;
  if (pos !== len || total === 0) return null;

  // Materialize tail bounds in ascending index order
  const tailBounds = [];
  if (tailRing) {
    const count = Math.min(maxTail, total);
    const startRing = total >= maxTail ? tailRingPos : 0;
    for (let i = 0; i < count; i++) {
      const slot = tailRing[(startRing + i) % maxTail];
      if (slot) tailBounds.push(slot);
    }
  }

  // Compute nonNullableKeys identically to analyzeAndFindAnomalies
  const nonNullableKeys = new Set();
  const candidateMap = new Map();
  for (const cand of anomalyCandidates) {
    candidateMap.set(cand[0], cand);
  }
  if (total >= 5) {
    const maxRareNulls = Math.max(2, Math.floor(total * 0.15));
    for (const [k, info] of fieldMap.entries()) {
      if (getKeyFlags(k) & KF_ERROR) continue;
      const nonNullCount = info.present - info.nulls;
      if (
        info.present / total >= 0.8 &&
        nonNullCount / total >= 0.8 &&
        info.nulls >= 1 &&
        info.nulls <= maxRareNulls
      ) {
        nonNullableKeys.add(k);
        if (wantAnomalies && info.nullEntries) {
          for (const ne of info.nullEntries) {
            if (!candidateMap.has(ne[0])) candidateMap.set(ne[0], ne);
          }
        }
      }
    }
  }

  // Parse only head, tail, and anomaly candidate objects via real JSON.parse
  const parsedCache = new Map();
  const parseAt = (idx, start, end) => {
    let obj = parsedCache.get(idx);
    if (obj === undefined) {
      obj = JSON.parse(trimmed.slice(start, end));
      parsedCache.set(idx, obj);
    }
    return obj;
  };

  const headItems = headBounds.map((b, i) => parseAt(i, b[0], b[1]));
  const tailItems = tailBounds.map((b) => parseAt(b[0], b[1], b[2]));

  // Score every anomaly candidate with the exact scoreItemAnomaly function
  const rawAnomalies = [];
  if (wantAnomalies && candidateMap.size > 0) {
    for (const [idx, start, end] of candidateMap.values()) {
      const item = parseAt(idx, start, end);
      const res = scoreItemAnomaly(item, nonNullableKeys);
      if (res) {
        rawAnomalies.push({
          index: idx,
          baseScore: res.score,
          reason: res.reason,
          item
        });
      }
    }
  }

  const sortedFields = [...fieldMap.entries()].sort((a, b) => {
    if (b[1].present !== a[1].present) return b[1].present - a[1].present;
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });

  return {
    total,
    sortedFields,
    extraKeyCount,
    headItems,
    tailItems,
    rawAnomalies
  };
}

function buildCrushedFlatArrayNode(scan, opts) {
  const total = scan.total;
  const hCount = Math.min(opts.headItems, total);
  const tCount = Math.min(opts.tailItems, Math.max(0, total - hCount));

  const shown = scan.sortedFields.slice(0, opts.maxSchemaKeys);
  const schema = {};
  for (const [k, info] of shown) {
    const typeStr = formatTypeMask(info.typeMask, info.extraTypes);
    const missing = Math.max(0, total - info.present);
    const notes = [];
    if (info.nulls > 0) notes.push(`null:${info.nulls}`);
    if (missing > 0) notes.push(`missing:${missing}`);
    const val = notes.length > 0 ? `${typeStr} (${notes.join(", ")})` : typeStr;
    if (k === "__proto__") {
      Object.defineProperty(schema, k, { value: val, enumerable: true, writable: true, configurable: true });
    } else {
      schema[k] = val;
    }
  }
  const omittedKeys = scan.sortedFields.length - shown.length + scan.extraKeyCount;
  if (omittedKeys > 0) {
    schema["..."] = `+${omittedKeys} more keys`;
  }

  let selected = [];
  let totalAnomalies = 0;
  if (opts.maxAnomalyItems > 0 && scan.rawAnomalies.length > 0) {
    const scored = scan.rawAnomalies.map((a) => {
      const isMiddle = a.index >= hCount && a.index < total - tCount;
      return {
        index: a.index,
        score: a.baseScore + (isMiddle ? 1 : 0),
        reason: a.reason,
        item: a.item
      };
    });
    scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
    totalAnomalies = scored.length;
    selected = scored.slice(0, opts.maxAnomalyItems).sort((a, b) => a.index - b.index);
  }

  const head = [];
  for (let i = 0; i < hCount; i++) {
    head.push(compactValue(scan.headItems[i], opts, 1));
  }

  const tail = [];
  const tailStart = total - tCount;
  const tailOffset = scan.tailItems.length - tCount;
  for (let i = 0; i < tCount; i++) {
    tail.push(compactValue(scan.tailItems[tailOffset + i], opts, 1));
  }

  const anomalies = selected.map((a) => ({
    index: a.index,
    reason: a.reason,
    item: compactValue(a.item, opts, 1)
  }));

  const shownIndices = new Set();
  for (let i = 0; i < hCount; i++) shownIndices.add(i);
  for (let i = tailStart; i < total; i++) shownIndices.add(i);
  for (const a of selected) shownIndices.add(a.index);
  const omittedItems = Math.max(0, total - shownIndices.size);

  opts.stats.totalItems = total;
  opts.stats.keptHead = head.length;
  opts.stats.keptTail = tail.length;
  opts.stats.keptAnomalies += anomalies.length;
  opts.stats.totalAnomalies += totalAnomalies;

  const node = {
    _crushed: true,
    format: opts.rootFormat,
    totalItems: total,
    rawBytes: opts.rawBytes,
    schema,
    head
  };
  if (anomalies.length > 0) {
    node.anomalies = anomalies;
    if (totalAnomalies > anomalies.length) {
      node.anomaliesTotal = totalAnomalies;
    }
  }
  if (tail.length > 0) {
    node.tail = tail;
  }
  if (omittedItems > 0) {
    node.omittedItems = omittedItems;
  }
  if (opts.hint) {
    node.hint = opts.hint;
  }
  return node;
}

/**
 * Structurally crush large JSON or JSONL payloads into a strictly UTF-8 bounded
 * summary preserving schema, head/tail samples, and prioritized anomalies.
 */
export function smartCrushJson(
  text,
  {
    maxBytes = 7400,
    sourceId = null,
    headItems = 3,
    tailItems = 2,
    maxAnomalyItems = 5,
    captureTruncated = false,
    emittedRawBytes = null,
    pretty = false
  } = {}
) {
  const input = typeof text === "string" ? text : "";
  const rawBytes = utf8Bytes(input);
  const effectiveMaxBytes = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : 7400;

  // Never inflate inputs that already fit within budget
  if (rawBytes <= effectiveMaxBytes) {
    const parsedSmall = parseJsonInput(input);
    return {
      crushed: false,
      format: parsedSmall ? parsedSmall.format : "text",
      text: input,
      rawBytes,
      crushedBytes: rawBytes,
      stats: {
        reason: "within_budget",
        savedBytes: 0,
        savingsPct: 0
      }
    };
  }

  const safeHead = Math.max(0, Number.isFinite(headItems) ? Math.floor(headItems) : 3);
  const safeTail = Math.max(0, Number.isFinite(tailItems) ? Math.floor(tailItems) : 2);
  const safeAnom = Math.max(0, Number.isFinite(maxAnomalyItems) ? Math.floor(maxAnomalyItems) : 5);

  let parsed = null;
  if (input.length >= 16384 && input.length <= MAX_PARSE_CHARS && process.env.AGY_DART_DISABLE_FLAT_JSON_SCAN !== "1") {
    let s = 0;
    let e = input.length;
    while (s < e && input.charCodeAt(s) <= 32 && /\s/.test(input[s])) s++;
    while (e > s && input.charCodeAt(e - 1) <= 32 && /\s/.test(input[e - 1])) e--;
    if (e - s >= 16384 && input.charCodeAt(s) === 91 && input.charCodeAt(e - 1) === 93) {
      const trimmed = s === 0 && e === input.length ? input : input.slice(s, e);
      const flatScan = tryScanFlatJsonArray(trimmed, safeHead, safeTail, safeAnom > 0);
      if (flatScan) {
        parsed = {
          format: "json",
          data: null,
          flatScan,
          isArray: true,
          invalidLines: 0
        };
      }
    }
  }
  if (!parsed) {
    parsed = parseJsonInput(input);
  }
  if (!parsed) {
    return {
      crushed: false,
      format: "text",
      text: input,
      rawBytes,
      crushedBytes: rawBytes,
      stats: {
        reason: "not_json",
        savedBytes: 0,
        savingsPct: 0
      }
    };
  }

  const totalEmittedBytes =
    Number.isFinite(Number(emittedRawBytes)) && Number(emittedRawBytes) > rawBytes
      ? Math.floor(Number(emittedRawBytes))
      : rawBytes;
  const hint = sourceId
    ? captureTruncated
      ? `Output exceeded capture limit; only first ${rawBytes}B of ${totalEmittedBytes}B captured/indexed as ${sourceId} (tail truncated). Query captured prefix via ctx_search(queries: [...], sourceId: "${sourceId}").`
      : `Full raw ${parsed.format.toUpperCase()} (${rawBytes}B) indexed as ${sourceId}. Query via ctx_search(queries: [...], sourceId: "${sourceId}").`
    : null;

  const usePretty = Boolean(pretty);
  const profiles = [
    {
      pretty: usePretty,
      headItems: safeHead,
      tailItems: safeTail,
      maxAnomalyItems: safeAnom,
      nestedHead: Math.min(3, safeHead),
      nestedTail: Math.min(2, safeTail),
      nestedAnomalies: Math.min(4, safeAnom),
      nestedArrayByteThreshold: 900,
      maxStringBytes: 280,
      maxSchemaKeys: 24,
      maxTopKeys: 40,
      maxObjKeys: 24,
      maxDepth: 4
    },
    {
      pretty: usePretty,
      headItems: safeHead,
      tailItems: safeTail,
      maxAnomalyItems: safeAnom,
      nestedHead: Math.min(2, safeHead),
      nestedTail: Math.min(1, safeTail),
      nestedAnomalies: Math.min(3, safeAnom),
      nestedArrayByteThreshold: 600,
      maxStringBytes: 160,
      maxSchemaKeys: 16,
      maxTopKeys: 28,
      maxObjKeys: 16,
      maxDepth: 3
    },
    {
      pretty: false,
      headItems: safeHead,
      tailItems: safeTail,
      maxAnomalyItems: safeAnom,
      nestedHead: Math.min(2, safeHead),
      nestedTail: Math.min(1, safeTail),
      nestedAnomalies: Math.min(3, safeAnom),
      nestedArrayByteThreshold: 500,
      maxStringBytes: 160,
      maxSchemaKeys: 16,
      maxTopKeys: 24,
      maxObjKeys: 14,
      maxDepth: 3
    },
    {
      pretty: false,
      headItems: Math.min(2, safeHead),
      tailItems: Math.min(1, safeTail),
      maxAnomalyItems: Math.min(3, safeAnom),
      nestedHead: 1,
      nestedTail: 1,
      nestedAnomalies: Math.min(2, safeAnom),
      nestedArrayByteThreshold: 320,
      maxStringBytes: 100,
      maxSchemaKeys: 12,
      maxTopKeys: 14,
      maxObjKeys: 10,
      maxDepth: 2
    },
    {
      pretty: false,
      headItems: Math.min(1, safeHead),
      tailItems: Math.min(1, safeTail),
      maxAnomalyItems: Math.min(2, safeAnom),
      nestedHead: 1,
      nestedTail: 0,
      nestedAnomalies: Math.min(1, safeAnom),
      nestedArrayByteThreshold: 200,
      maxStringBytes: 64,
      maxSchemaKeys: 8,
      maxTopKeys: 8,
      maxObjKeys: 6,
      maxDepth: 2
    },
    {
      pretty: false,
      headItems: Math.min(1, safeHead),
      tailItems: 0,
      maxAnomalyItems: Math.min(1, safeAnom),
      nestedHead: 1,
      nestedTail: 0,
      nestedAnomalies: 0,
      nestedArrayByteThreshold: 120,
      maxStringBytes: 40,
      maxSchemaKeys: 5,
      maxTopKeys: 5,
      maxObjKeys: 4,
      maxDepth: 1
    }
  ];

  let chosen = null;
  for (const profile of profiles) {
    const candidate = buildCrushedRoot(parsed, rawBytes, profile, hint);
    if (utf8Bytes(candidate.text) <= effectiveMaxBytes) {
      chosen = candidate;
      break;
    }
  }

  if (!chosen) {
    // Minimal valid JSON fallback for extremely tight maxBytes or adversarial giant CJK keys
    const arrTotal = parsed.flatScan ? parsed.flatScan.total : parsed.isArray ? parsed.data.length : 0;
    const minimalObj = {
      _crushed: true,
      format: parsed.format === "jsonl" ? "jsonl" : parsed.isArray ? "json_array" : "json_object",
      rawBytes,
      ...(parsed.isArray
        ? { totalItems: arrTotal }
        : { topLevelKeys: Object.keys(parsed.data).length }),
      ...(sourceId ? { sourceId } : {})
    };
    const fallbackCandidates = [
      JSON.stringify(minimalObj),
      JSON.stringify({ _crushed: true, rawBytes }),
      JSON.stringify({ _crushed: true }),
      "{}"
    ];
    let minimalText = fallbackCandidates.find((c) => utf8Bytes(c) <= effectiveMaxBytes);
    if (minimalText === undefined) {
      minimalText = effectiveMaxBytes >= 1 ? "0" : "";
    }
    chosen = {
      text: minimalText,
      stats: {
        format: minimalObj.format,
        ...(parsed.isArray
          ? { totalItems: arrTotal }
          : { topLevelKeys: Object.keys(parsed.data).length }),
        fallbackMinimal: true
      }
    };
  }

  const crushedBytes = utf8Bytes(chosen.text);
  const savedBytes = Math.max(0, rawBytes - crushedBytes);
  const savingsPct = rawBytes > 0 ? Number(((savedBytes / rawBytes) * 100).toFixed(1)) : 0;

  return {
    crushed: true,
    format: parsed.format,
    text: chosen.text,
    rawBytes,
    crushedBytes,
    stats: {
      ...chosen.stats,
      savedBytes,
      savingsPct
    }
  };
}
