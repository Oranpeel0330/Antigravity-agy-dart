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
