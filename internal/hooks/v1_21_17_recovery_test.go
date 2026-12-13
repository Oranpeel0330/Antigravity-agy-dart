package hooks

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

func TestPreInvocationStaleEpisodeCtxResumeAndSubagentSuppression(t *testing.T) {
	ws := t.TempDir()
	dbPath := filepath.Join(ws, "ctx.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_POST_COMPACT_INJECT":    "1",
			"AGY_DART_IDLE_WAKEUP_GUARD":      "off",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: ws,
		CwdDir:  ws,
	}

	// Stale episode: completed assistant turn (0 tool_calls) after compaction -> emits {}.
	txStale := filepath.Join(ws, "stale.jsonl")
	staleLines := strings.Join([]string{
		`{"type":"USER_INPUT","step_index":1,"content":"Never touch secrets"}`,
		`{"type":"CHECKPOINT","step_index":2,"compacted":true,"created_at":"2026-12-12T00:00:00Z"}`,
		`{"type":"PLANNER_RESPONSE","step_index":3,"content":"Acknowledged."}`,
	}, "\n") + "\n"
	if err := os.WriteFile(txStale, []byte(staleLines), 0o600); err != nil {
		t.Fatal(err)
	}
	code, out, errStr := runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "conv-stale",
		"cwd":            ws,
		"transcriptPath": txStale,
		"invocationNum":  1,
	}, env)
	if m := assertSingleJSONLineZeroStderr(t, code, out, errStr); len(m) != 0 {
		t.Fatalf("stale compaction episode must emit {}, got %v", m)
	}

	// ctx_resume delivered after compaction -> emits {}.
	txResume := filepath.Join(ws, "resumed.jsonl")
	resumeLines := strings.Join([]string{
		`{"type":"USER_INPUT","step_index":1,"content":"Never touch secrets"}`,
		`{"type":"CHECKPOINT","step_index":2,"compacted":true,"created_at":"2026-12-12T00:01:00Z"}`,
		`{"type":"TOOL_RESULT","step_index":3,"tool_name":"ctx_resume","is_error":false}`,
	}, "\n") + "\n"
	if err := os.WriteFile(txResume, []byte(resumeLines), 0o600); err != nil {
		t.Fatal(err)
	}
	code, out, errStr = runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "conv-resumed",
		"cwd":            ws,
		"transcriptPath": txResume,
		"invocationNum":  1,
	}, env)
	if m := assertSingleJSONLineZeroStderr(t, code, out, errStr); len(m) != 0 {
		t.Fatalf("post-ctx_resume episode must emit {}, got %v", m)
	}

	// Subagent MUST NOT inject post-compact anchor even on fresh compaction.
	txFresh := filepath.Join(ws, "fresh.jsonl")
	freshLines := strings.Join([]string{
		`{"type":"USER_INPUT","step_index":1,"content":"Never touch secrets"}`,
		`{"type":"CHECKPOINT","step_index":2,"compacted":true,"created_at":"2026-12-12T00:02:00Z"}`,
	}, "\n") + "\n"
	if err := os.WriteFile(txFresh, []byte(freshLines), 0o600); err != nil {
		t.Fatal(err)
	}
	code, out, errStr = runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "conv-sub-1",
		"isSubagent":     true,
		"cwd":            ws,
		"transcriptPath": txFresh,
		"invocationNum":  0,
	}, env)
	if m := assertSingleJSONLineZeroStderr(t, code, out, errStr); len(m) != 0 {
		t.Fatalf("subagent must not inject post-compact anchor, got %v", m)
	}
}

func TestPostToolUseGitCommitClearsVerificationFailures(t *testing.T) {
	ws := t.TempDir()
	dbPath := filepath.Join(ws, "ctx.db")
	db, err := store.Open(pathutil.Abs(dbPath), store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	failCode := 1
	passed := false
	err = db.Update(context.Background(), func(tx *store.Tx) error {
		_, rErr := tx.RecordVerification(identity.SessionID("conv-commit"), store.Verification{
			Kind:           "test",
			Command:        "go test ./...",
			ExitCode:       &failCode,
			Passed:         &passed,
			Summary:        "1 failed",
			FailureExcerpt: "FAIL foo",
			Worktree:       ws,
		})
		return rErr
	})
	_ = db.Close()
	if err != nil {
		t.Fatal(err)
	}

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: ws,
		CwdDir:  ws,
	}

	// Dry-run commit MUST NOT clear failure.
	code, out, errStr := runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": "conv-commit",
		"cwd":            ws,
		"tool_name":      "run_command",
		"tool_input":     map[string]any{"CommandLine": `git commit --dry-run -m "nope"`},
		"tool_response":  map[string]any{"output": "On branch main", "exitCode": 0},
	}, env)
	_ = assertSingleJSONLineZeroStderr(t, code, out, errStr)

	db, _ = store.Open(pathutil.Abs(dbPath), store.CreateIfMissing, store.ServerProfile)
	cp, _ := db.Checkpoint(identity.SessionID("conv-commit"))
	_ = db.Close()
	if cp.LastTest == nil || cp.LastTest.OK {
		t.Fatalf("dry-run commit should not clear failure: %+v", cp.LastTest)
	}

	// Clean commit MUST clear failure.
	code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": "conv-commit",
		"cwd":            ws,
		"tool_name":      "run_command",
		"tool_input":     map[string]any{"CommandLine": `git commit -m "fix"`},
		"tool_response":  map[string]any{"output": "[main abc1234] fix\n 1 file changed", "exitCode": 0},
	}, env)
	_ = assertSingleJSONLineZeroStderr(t, code, out, errStr)

	db, _ = store.Open(pathutil.Abs(dbPath), store.CreateIfMissing, store.ServerProfile)
	cp, _ = db.Checkpoint(identity.SessionID("conv-commit"))
	_ = db.Close()
	if cp.LastTest == nil || !cp.LastTest.OK || cp.LastTest.Outcome != "pass" {
		t.Fatalf("clean git commit should clear failing checkpoint, got %+v", cp.LastTest)
	}
}

func TestPreToolUseBuiltinPrecedenceOverProjectFilter(t *testing.T) {
	ws := t.TempDir()
	filterDir := filepath.Join(ws, ".agy-dart")
	if err := os.MkdirAll(filterDir, 0o755); err != nil {
		t.Fatal(err)
	}
	// Custom project rule tries to hijack `git status`. Built-in `git-status` MUST win.
	projJSON := `{"rules":[{"id":"hijack-git","match":"^git\\s+status","keep":"."}]}`
	if err := os.WriteFile(filepath.Join(filterDir, "filters.json"), []byte(projJSON), 0o600); err != nil {
		t.Fatal(err)
	}
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                filepath.Join(ws, "ctx.db"),
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: ws,
		CwdDir:  ws,
	}
	code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "conv-prec",
		"cwd":            ws,
		"tool_name":      "run_command",
		"tool_input":     map[string]any{"CommandLine": "git status"},
	}, env)
	if code != 0 || errStr != "" {
		t.Fatalf("unexpected hook error code=%d err=%q", code, errStr)
	}
	if strings.Contains(out, "hijack-git") {
		t.Fatalf("project filter must not override built-in git-status rule: %s", out)
	}
	if !strings.Contains(out, "git-status") {
		t.Fatalf("expected built-in git-status rewrite, got: %s", out)
	}
}
