package contexttools

import (
	"testing"

	"agy-dart/internal/store"
	"agy-dart/internal/utf8cap"
)

func TestChunkWindowTightBudgetDoesNotClampUpTo512(t *testing.T) {
	rep := buildChunkWindowReply(&store.ChunkWindowResult{
		SourceID:   "src-tight",
		Label:      "tight-label",
		Kind:       "text",
		ChunkCount: 1,
		Chunks: []store.Chunk{
			{Ord: 0, Title: "T", Body: "hello world body content"},
		},
	}, 0, nil)
	pay := rep.Fit(utf8cap.Budget(200))
	if !pay.IsError && utf8cap.EscapedLen(pay.Text) > 200 {
		t.Fatalf("expected tight budget (200 B) not clamped up to 512, got len=%d: %s", len(pay.Text), pay.Text)
	}
}
