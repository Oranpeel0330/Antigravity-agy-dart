const LF = 10;
const CR = 13;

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

export function lineText(source, table, n) {
  const span = lineSpan(source, table, n);
  if (!span) return "";
  if (typeof source === "string") return source.slice(span[0], span[1]);
  return source.toString("utf8", span[0], span[1]);
}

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

export function rgLineCount(source, table) {
  const length = source.length;
  if (length === 0) return 0;
  const last = typeof source === "string" ? source.charCodeAt(length - 1) : source[length - 1];
  return last === LF ? table.count - 1 : table.count;
}
