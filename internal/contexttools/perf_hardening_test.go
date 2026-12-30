package contexttools

import (
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"

	"agy-dart/internal/mcp"
)

func TestExecutionPreviewForIntentPreservesBuriedErrors(t *testing.T) {
	var b strings.Builder
	for i := 0; i < 600; i++ {
		if i == 340 {
			b.WriteString("panic: queue full " + strings.Repeat("中", 160))
		}
		if i == 120 || i == 340 || i == 510 {
			fmt.Fprintf(&b, "ERROR: critical failure in worker #%d exit=1\n", i)
		} else {
			fmt.Fprintf(&b, "INFO [2026-12-14T00:00:00Z] routine heartbeat payload line number %d status=ok padding=abcdefghijklmno\n", i)
		}
	}
	preview, _ := executionPreviewForIntent(b.String(), "ERROR critical failure", 3600)
	if len(preview) > 3600 || !utf8.ValidString(preview) {
		t.Fatalf("invalid preview: %d bytes, valid UTF-8=%v", len(preview), utf8.ValidString(preview))
	}
	for _, want := range []string{"#120", "panic: queue full", "#340", "#510"} {
		if !strings.Contains(preview, want) {
			t.Fatalf("preview missed buried error %s:\n%s", want, preview)
		}
	}
	if strings.Index(preview, "#120") > strings.Index(preview, "#340") ||
		strings.Index(preview, "#340") > strings.Index(preview, "#510") {
		t.Fatalf("preview did not preserve reading order:\n%s", preview)
	}
}

func TestExecutionPreviewBudgetsOmissionsBeforeSelectingErrors(t *testing.T) {
	const latest = "ERROR: critical failure in last worker"
	log := strings.Repeat("INFO routine heartbeat\nERROR: retry\n", 180) + latest
	preview, fit := executionPreviewForIntent(log, "critical failure", 3600)
	if len(preview) > 3600 || !strings.Contains(preview, latest) {
		t.Fatalf("expected highest scoring error within budget, got %d bytes ending in %q", len(preview), preview[max(0, len(preview)-100):])
	}
	want := "... [omitted 360 lines] ...\n" + latest
	if got := fit(preview, len(want)); got != want {
		t.Fatalf("second fit must count original lines, got %q", got)
	}
}

func TestIndexAndSearchExplicitSessionIDSymmetry(t *testing.T) {
	h := newTestHarness(t, mcp.Compact, nil)
	pc := startPipeServer(t, h, "1.0.0")
	pc.call("initialize", map[string]any{
		"protocolVersion": "2025-03-26",
		"capabilities":    map[string]any{},
	})

	idx, _, idxRaw := pc.callTool("ctx_index", map[string]any{
		"cwd":       h.wsDir,
		"sessionId": "standalone-sess-42",
		"label":     "symmetry-doc",
		"content":   "# Symmetry Test\n\nUnique token xylophone_quantum_42 appears here.\n",
	}, nil)
	if idx["sourceId"] == nil || idx["sourceId"] == "" {
		t.Fatalf("ctx_index failed: %s", idxRaw)
	}

	_, _, raw := pc.callTool("ctx_search", map[string]any{
		"cwd":       h.wsDir,
		"sessionId": "standalone-sess-42",
		"queries":   []string{"xylophone_quantum_42"},
	}, nil)
	if !strings.Contains(raw, "xylophone_quantum_42") {
		t.Fatalf("expected ctx_search with matching explicit sessionId to hit indexed doc, got: %s", raw)
	}
}
