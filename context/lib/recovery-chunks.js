import { extractMatchCenteredSnippetWithMeta } from "./store/fts.js";

// History and instructions have different byte budgets, but the same public
// ordinal, paging and matching semantics. A window never changes the chunks.
export function recoveryWindow({ sourceId, label, kind, chunks }, ord, contextChunks) {
  if (ord >= chunks.length) return null;
  const radius = Math.min(3, Math.max(0, Math.trunc(Number(contextChunks)) || 0));
  const startOrd = Math.max(0, ord - radius);
  const endOrd = Math.min(chunks.length - 1, ord + radius);
  return { sourceId, label, kind, ord, startOrd, endOrd, chunkCount: chunks.length,
    hasPrev: startOrd > 0, hasNext: endOrd + 1 < chunks.length,
    chunks: chunks.slice(startOrd, endOrd + 1).map((chunk, i) =>
      typeof chunk === "string" ? { body: chunk, title: label, ord: startOrd + i } : chunk) };
}

// A folded index is not necessarily a source index (e.g. İ → i + U+0307).
// Map back to whole source characters only for previews that need it.
function matchPreview(window, lower, bodyLength, hits) {
  let offsets;
  if (window.length !== lower.length) {
    offsets = [];
    let start = 0;
    for (const ch of window) {
      const span = { start, end: start + ch.length };
      for (let n = ch.toLowerCase().length; n > 0; n--) offsets.push(span);
      start = span.end;
    }
  }
  let end = bodyLength;
  const literals = hits.map(([from, to]) => {
    const start = offsets ? offsets[from].start : from;
    const stop = offsets ? offsets[to - 1].end : to;
    end = Math.max(end, stop);
    return window.slice(start, stop);
  });
  return extractMatchCenteredSnippetWithMeta(window.slice(0, end), literals);
}

// Only the chunk containing the start of a match owns it. The caller supplies
// the original, already redacted text of ONE receipt or ONE instruction. Its
// line breaks survive even when the storage chunker discarded a delimiter.
export function recoveryMatcher(queries) {
  const terms = [...new Set((queries ?? []).map(q => q.trim().toLowerCase()).filter(Boolean))];
  const overlap = terms.reduce((n, term) => Math.max(n, term.length - 1), 0);
  return {
    terms,
    match(body, text, start) {
      const end = start + body.length;
      const width = body.toLowerCase().length;
      let stop = end + overlap;
      if (text.charCodeAt(stop) >= 0xdc00 && text.charCodeAt(stop) <= 0xdfff) stop++;
      const window = start < 0 ? body : text.slice(start, stop);
      const lower = window.toLowerCase();
      const hits = [];
      for (const term of terms) {
        const at = lower.indexOf(term);
        if (at >= 0 && at < width) hits.push([at, at + term.length]);
      }
      if (!hits.length) return null;
      return { matches: hits.length, preview: () => matchPreview(window, lower, body.length, hits) };
    }
  };
}
