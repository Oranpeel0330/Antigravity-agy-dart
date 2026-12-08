/**
 * Line starts of one immutable text, so a caller can take single lines or a byte offset's line
 * number without splitting the whole text into one string per line.
 *
 * `starts[i]` is the offset of 0-based line i; `starts[count]` is a sentinel equal to
 * `source.length + 1`, so line i spans `[starts[i], starts[i + 1] - 1)` before CR trimming.
 * Offsets are bytes for a Buffer source and UTF-16 code units for a string source.
 *
 * `count` is (number of "\n") + 1: the same number `text.replace(/\r\n/g, "\n").split("\n").length`
 * gives, including the empty line after a final newline.
 */

const LF = 10;
const CR = 13;

/**
 * @param {Buffer|Uint8Array|string} source
 * @returns {{ starts: Int32Array, count: number, unit: "bytes"|"utf16" }}
 */
export function buildLineTable(source) {
  const isString = typeof source === "string";
  const needle = isString ? "\n" : LF;
  const length = source.length;
  let capacity = Math.max(16, (length >>> 5) + 2);
  let starts = new Int32Array(capacity);
  let count = 1;
  let pos = source.indexOf(needle, 0);
  while (pos !== -1) {
    if (count + 1 >= capacity) {
      capacity *= 2;
      const grown = new Int32Array(capacity);
      grown.set(starts);
      starts = grown;
    }
    starts[count++] = pos + 1;
    pos = source.indexOf(needle, pos + 1);
  }
  const sized = new Int32Array(count + 1);
  sized.set(starts.subarray(0, count));
  sized[count] = length + 1;
  return { starts: sized, count, unit: isString ? "utf16" : "bytes" };
}

/**
 * Offsets `[start, end)` of 1-based line `n` without its terminator. A "\r" is dropped only
 * when it directly precedes the "\n" that ends the line; a lone "\r" stays.
 * @returns {[number, number]|null} null when `n` is outside the table
 */
export function lineSpan(source, table, n) {
  if (!Number.isInteger(n) || n < 1 || n > table.count) return null;
  const start = table.starts[n - 1];
  let end = table.starts[n] - 1;
  if (n < table.count && end > start) {
    const last = typeof source === "string" ? source.charCodeAt(end - 1) : source[end - 1];
    if (last === CR) end -= 1;
  }
  return [start, end];
}

/**
 * Text of 1-based line `n`. A Buffer source is decoded as UTF-8 the way `toString("utf8")`
 * does (invalid bytes become U+FFFD; a leading BOM is kept).
 * @returns {string} "" when `n` is outside the table
 */
export function lineText(source, table, n) {
  const span = lineSpan(source, table, n);
  if (!span) return "";
  if (typeof source === "string") return source.slice(span[0], span[1]);
  return source.toString("utf8", span[0], span[1]);
}

/**
 * 1-based line holding `offset`, by binary search over the line starts.
 * An offset on a "\n" belongs to the line that "\n" ends.
 */
export function lineOfOffset(table, offset) {
  const starts = table.starts;
  let lo = 0;
  let hi = table.count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/**
 * Lines as ripgrep counts them: a final "\n" does not open another line and an empty text
 * has none.
 */
export function rgLineCount(source, table) {
  const length = source.length;
  if (length === 0) return 0;
  const last = typeof source === "string" ? source.charCodeAt(length - 1) : source[length - 1];
  return last === LF ? table.count - 1 : table.count;
}
