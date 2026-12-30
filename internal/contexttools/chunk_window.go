package contexttools

import (
	"slices"

	"agy-dart/internal/mcp"
	"agy-dart/internal/stablejson"
	"agy-dart/internal/store"
	"agy-dart/internal/utf8cap"
)

const labelPreviewBytes = 240

func searchLabel(s string) string {
	if len(s) <= labelPreviewBytes {
		return s
	}
	return utf8cap.Truncate(s, labelPreviewBytes-3) + "..."
}

type chunkWindowReply struct {
	win        *store.ChunkWindowResult
	targetOrd  int
	byteOffset *int
}

func buildChunkWindowReply(win *store.ChunkWindowResult, targetOrd int, byteOffset *int) mcp.Reply {
	return chunkWindowReply{
		win:        win,
		targetOrd:  targetOrd,
		byteOffset: byteOffset,
	}
}

func (r chunkWindowReply) Fit(b utf8cap.Budget) mcp.Payload {
	if len(r.win.Chunks) == 0 {
		raw, _ := stablejson.Marshal(stablejson.Ordered{
			{Key: "mode", Value: "chunk_window"},
			{Key: "sourceId", Value: r.win.SourceID},
			{Key: "ord", Value: r.targetOrd},
			{Key: "found", Value: false},
			{Key: "chunkCount", Value: 0},
			{Key: "returned", Value: 0},
			{Key: "chunks", Value: []store.Chunk{}},
		})
		return mcp.Payload{Text: string(raw)}
	}

	// Store, instruction and read-history windows are already in ordinal order.
	chunks := slices.Clone(r.win.Chunks)
	center := 0
	for i := range chunks {
		chunks[i].Title = searchLabel(chunks[i].Title)
		if chunks[i].Ord == r.targetOrd {
			center = i
		}
	}
	byteOff := 0
	if r.byteOffset != nil {
		byteOff = *r.byteOffset
	}
	target := &chunks[center]
	if byteOff > 0 {
		if byteOff > len(target.Body) || (byteOff < len(target.Body) && (target.Body[byteOff]&0xc0) == 0x80) {
			return mcp.Payload{
				Text:    "Tool error (ctx_search): byteOffset must point to a UTF-8 boundary within this chunk",
				IsError: true,
			}
		}
		target.Body = target.Body[byteOff:]
		chunks = chunks[center : center+1]
		center = 0
	}

	maxPayload := max(0, int(b)-150)
	label := searchLabel(r.win.Label)
	renderFields := func(window []store.Chunk, nextByteOff int) (string, int) {
		startOrd, endOrd := window[0].Ord, window[len(window)-1].Ord
		fields := stablejson.Ordered{
			{Key: "mode", Value: "chunk_window"},
			{Key: "sourceId", Value: r.win.SourceID},
			{Key: "label", Value: label},
			{Key: "kind", Value: r.win.Kind},
			{Key: "found", Value: true},
			{Key: "ord", Value: r.targetOrd},
			{Key: "startOrd", Value: startOrd},
			{Key: "endOrd", Value: endOrd},
			{Key: "chunkCount", Value: r.win.ChunkCount},
			{Key: "hasPrev", Value: startOrd > 0},
			{Key: "hasNext", Value: endOrd < r.win.ChunkCount-1 || nextByteOff > 0},
			{Key: "returned", Value: len(window)},
		}
		if byteOff > 0 {
			fields = append(fields, stablejson.Field{Key: "byteOffset", Value: byteOff})
		}
		if len(window) < len(chunks) || nextByteOff > 0 {
			fields = append(fields, stablejson.Field{Key: "truncated", Value: true})
		}
		if nextByteOff > 0 {
			const hint = "Repeat ctx_search with the same sourceId and ord, setting byteOffset to nextByteOffset."
			fields = append(fields, stablejson.Field{Key: "nextByteOffset", Value: nextByteOff})
			fields = append(fields, stablejson.Field{Key: "hint", Value: hint})
		}
		fields = append(fields, stablejson.Field{Key: "chunks", Value: window})
		raw, _ := stablejson.Marshal(fields)
		s := string(raw)
		return s, utf8cap.EscapedLen(s)
	}

	text, size := renderFields(chunks, 0)
	if size <= maxPayload {
		return mcp.Payload{Text: text}
	}

	single := chunks[center : center+1]
	if len(chunks) > 1 {
		text, size = renderFields(single, 0)
	}
	if size > maxPayload {
		// Binary search the largest exact UTF-8 prefix of target.Body without adding any suffix to body.
		origBody := target.Body
		lo, hi := 1, len(origBody)
		best := ""
		for lo <= hi {
			mid := (lo + hi) / 2
			target.Body = utf8cap.Truncate(origBody, mid)
			candidate, sz := renderFields(single, byteOff+len(target.Body))
			if sz <= maxPayload {
				if target.Body != "" {
					best = candidate
				}
				lo = mid + 1
			} else {
				hi = mid - 1
			}
		}
		if best == "" {
			return mcp.Payload{
				Text:    "Tool error (ctx_search): Chunk metadata exceeds the response budget",
				IsError: true,
			}
		}
		return mcp.Payload{Text: best}
	}

	// Grow outwards. A neighbor that does not fit blocks only its own side.
	first, last := center, center
	for distance := 1; distance < len(chunks); distance++ {
		for _, i := range []int{center - distance, center + distance} {
			if i < 0 || i >= len(chunks) || i < first-1 || i > last+1 {
				continue
			}
			lo, hi := min(first, i), max(last, i)
			if hi-lo+1 == len(chunks) {
				return mcp.Payload{Text: text} // Already tried the full window.
			}
			candidate, cost := renderFields(chunks[lo:hi+1], 0)
			if cost <= maxPayload {
				first, last, text = lo, hi, candidate
			}
		}
	}
	return mcp.Payload{Text: text}
}
