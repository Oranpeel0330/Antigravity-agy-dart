package contexttools

import (
	"strings"
	"testing"

	"agy-dart/internal/identity"
	"agy-dart/internal/mcp"
	"agy-dart/internal/store"
)

func TestIssue41CtxStatsAllAndLifetimeAggregate(t *testing.T) {
	h := newTestHarness(t, mcp.Compact, nil)
	pc := startPipeServer(t, h, "9.9.9-test")

	db, err := h.deps.openStore()
	if err != nil {
		t.Fatalf("openStore: %v", err)
	}
	if _, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("sess-alpha"),
		Worktree:      h.wsDir,
		Kind:          "cli_filter",
		Tool:          "run_command",
		OK:            true,
		Bytes:         10000,
		SandboxBytes:  10000,
		ReturnedBytes: 500,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("sess-beta"),
		Worktree:      h.wsDir,
		Kind:          "fast_read",
		Tool:          "read_slices",
		OK:            true,
		Bytes:         20000,
		SandboxBytes:  20000,
		ReturnedBytes: 1000,
	}); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		arg  string
		want string
	}{
		{"all", "all"},
		{"ALL", "all"},
		{" lifetime ", "lifetime"},
	} {
		parsed, rawRes, _ := pc.callTool("ctx_stats", map[string]any{
			"cwd":       h.wsDir,
			"sessionId": tc.arg,
		}, nil)
		statsMap, ok := parsed["stats"].(map[string]any)
		if !ok {
			t.Fatalf("ctx_stats(%q) missing stats map (raw=%v)", tc.arg, rawRes)
		}
		if statsMap["sessionId"] != tc.want {
			t.Fatalf("ctx_stats(%q) sessionId=%v, want %q", tc.arg, statsMap["sessionId"], tc.want)
		}
		if gotCalls := int64(statsMap["calls"].(float64)); gotCalls != 2 {
			t.Fatalf("ctx_stats(%q) calls=%d, want 2 (raw=%v)", tc.arg, gotCalls, rawRes)
		}
		if gotKept := int64(statsMap["keptOutBytes"].(float64)); gotKept != 28500 {
			t.Fatalf("ctx_stats(%q) keptOutBytes=%d, want 28500", tc.arg, gotKept)
		}
	}
}

func TestIssue41CtxStatsRejectsResetOnAllAndLifetime(t *testing.T) {
	h := newTestHarness(t, mcp.Compact, nil)
	pc := startPipeServer(t, h, "9.9.9-test")

	db, err := h.deps.openStore()
	if err != nil {
		t.Fatalf("openStore: %v", err)
	}
	if _, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("sess-keep"),
		Worktree:      h.wsDir,
		Kind:          "cli_filter",
		Tool:          "run_command",
		OK:            true,
		Bytes:         5000,
		SandboxBytes:  5000,
		ReturnedBytes: 200,
	}); err != nil {
		t.Fatal(err)
	}

	for _, sid := range []string{"all", "ALL", "lifetime", " Lifetime "} {
		resp, rawLine := pc.call("tools/call", map[string]any{
			"name": "ctx_stats",
			"arguments": map[string]any{
				"cwd":       h.wsDir,
				"sessionId": sid,
				"reset":     true,
			},
		})
		res, ok := resp["result"].(map[string]any)
		if !ok {
			t.Fatalf("ctx_stats(%q, reset:true) non-result: %s", sid, rawLine)
		}
		if isErr, _ := res["isError"].(bool); !isErr {
			t.Fatalf("ctx_stats(%q, reset:true) expected isError=true, got %s", sid, rawLine)
		}
		content, _ := res["content"].([]any)
		text, _ := content[0].(map[string]any)["text"].(string)
		if !strings.Contains(text, `ctx_purge(scope: "all")`) {
			t.Fatalf("ctx_stats(%q, reset:true) error should mention ctx_purge(scope: \"all\"), got %q", sid, text)
		}
	}

	st, err := db.Stats(identity.SessionID("sess-keep"), 0)
	if err != nil {
		t.Fatalf("Stats: %v", err)
	}
	if st.Calls != 1 {
		t.Fatalf("expected existing event to remain intact, got calls=%d", st.Calls)
	}
}

func TestIssue41CtxStatsNetROIStandardAndUIMode(t *testing.T) {
	const maxWireBytes = 9011 // 8.8 KiB strict MCP inline budget
	h := newTestHarness(t, mcp.Compact, nil)
	db, err := h.deps.openStore()
	if err != nil {
		t.Fatalf("openStore: %v", err)
	}
	for i := 0; i < 6; i++ {
		cid := identity.ConvID("idle-" + string(rune('a'+i)))
		if err := store.SetMeta(db.Q, store.KeyTurnSeq(cid), store.Timed[int64]{V: 1, Ts: 1000}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("sess-small"),
		Worktree:      h.wsDir,
		Kind:          "cli_filter",
		Tool:          "run_command",
		OK:            true,
		Bytes:         2000,
		SandboxBytes:  2000,
		ReturnedBytes: 400,
	}); err != nil {
		t.Fatal(err)
	}

	// Standard JSON mode
	pcStd := startPipeServer(t, h, "9.9.9-test")
	parsed, _, rawText := pcStd.callTool("ctx_stats", map[string]any{
		"cwd":       h.wsDir,
		"sessionId": "all",
	}, nil)
	if len(rawText) > maxWireBytes {
		t.Fatalf("standard ctx_stats exceeded %d bytes: got %d", maxWireBytes, len(rawText))
	}
	netROI, ok := parsed["netRoi"].(map[string]any)
	if !ok {
		t.Fatalf("standard ctx_stats missing netRoi: %v", parsed)
	}
	if int64(netROI["trackedSessions"].(float64)) != 7 {
		t.Fatalf("trackedSessions=%v, want 7", netROI["trackedSessions"])
	}
	if netROI["recommendedToolLoading"] != "lazy" {
		t.Fatalf("recommendedToolLoading=%v, want lazy", netROI["recommendedToolLoading"])
	}
	rec, _ := netROI["recommendation"].(string)
	if !strings.Contains(rec, "tool-loading lazy") {
		t.Fatalf("recommendation missing tool-loading lazy: %q", rec)
	}
	report, _ := parsed["report"].(string)
	if !strings.Contains(report, "Net ROI (7 sess)") || !strings.Contains(report, "tool-loading lazy") {
		t.Fatalf("report missing Net ROI summary: %q", report)
	}

	// UI mode
	pcUI := startPipeServer(t, h, "9.9.9-test")
	pcUI.call("initialize", map[string]any{
		"protocolVersion": "2025-03-26",
		"capabilities": map[string]any{
			"extensions": map[string]any{
				mcp.MCPAppExtensionID: map[string]any{
					"mimeTypes": []string{mcp.MCPAppMIMEType},
				},
			},
		},
	})
	uiParsed, uiRawRes, uiRawText := pcUI.callTool("ctx_stats", map[string]any{
		"cwd":       h.wsDir,
		"sessionId": "all",
	}, nil)
	if len(uiRawText) > maxWireBytes {
		t.Fatalf("UI ctx_stats text exceeded %d bytes: got %d", maxWireBytes, len(uiRawText))
	}
	if uiParsed["uiRendered"] != true {
		t.Fatalf("expected uiRendered=true, got %v", uiParsed)
	}
	uiNetSummary, ok := uiParsed["netRoi"].(map[string]any)
	if !ok || uiNetSummary["recommendedToolLoading"] != "lazy" {
		t.Fatalf("UI summary missing netRoi lazy rec: %v", uiParsed)
	}
	sc, ok := uiRawRes["structuredContent"].(map[string]any)
	if !ok {
		t.Fatalf("UI missing structuredContent: %v", uiRawRes)
	}
	scNet, ok := sc["netRoi"].(map[string]any)
	if !ok || int64(scNet["trackedSessions"].(float64)) != 7 || scNet["recommendedToolLoading"] != "lazy" {
		t.Fatalf("UI structuredContent.netRoi unexpected: %v", sc["netRoi"])
	}
}
