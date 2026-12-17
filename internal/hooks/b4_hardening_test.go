package hooks

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/checkid"
	"agy-dart/internal/config"
	"agy-dart/internal/handoff"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

func TestRunChecksSIGTERMAndEmptyBodyNoCrossCheckBleedAndBrief(t *testing.T) {
	cases := []struct {
		name      string
		bOutput   string
		wantBBody string
	}{
		{
			name:      "with_body",
			bOutput:   "## [FAIL (SIGTERM)] suite-b\n$ node b.mjs\nSIG_BODY_B",
			wantBBody: "SIG_BODY_B",
		},
		{
			name:      "empty_body",
			bOutput:   "## [FAIL (SIGTERM)] suite-b\n$ node b.mjs",
			wantBBody: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ws := t.TempDir()
			dbPath := filepath.Join(ws, "ctx.db")
			env := config.MapEnv{
				Vars: map[string]string{
					"AGY_DART_DB_PATH":                dbPath,
					"AGY_DART_IDLE_WAKEUP_GUARD":      "off",
					"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
				},
				HomeDir: ws,
				CwdDir:  ws,
			}
			convID := "conv-sigterm-" + tc.name
			failOut := "Checks: 0/2 passed, 2 failed\n\n## [FAIL (exit 1)] suite-a\n$ node a.mjs\nFAIL_A\n\n" + tc.bOutput

			code, out, errStr := runHookJSON(t, PostToolUse, map[string]any{
				"conversationId": convID,
				"cwd":            ws,
				"tool_name":      "run_checks",
				"tool_input": map[string]any{
					"cwd": ws,
					"commands": []any{
						map[string]any{"name": "suite-a", "command": "node a.mjs"},
						map[string]any{"name": "suite-b", "command": "node b.mjs"},
					},
				},
				"tool_response": map[string]any{
					"is_error": true,
					"output":   failOut,
				},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)

			db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.HookProfile)
			if err != nil {
				t.Fatal(err)
			}
			sessID := identity.SessionID(convID)
			cp, err := db.Checkpoint(sessID)
			_ = db.Close()
			if err != nil {
				t.Fatal(err)
			}
			if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 2 || len(cp.LastTest.UnresolvedFailures) != 2 {
				t.Fatalf("expected 2 unresolved failures, got %+v", cp.LastTest)
			}
			byName := map[string]store.UnresolvedFailure{}
			for _, f := range cp.LastTest.UnresolvedFailures {
				byName[f.Name] = f
			}
			fa := byName["suite-a"]
			fb := byName["suite-b"]
			if fa.ExitCode == nil || *fa.ExitCode != 1 || fa.FailureExcerpt != "FAIL_A" {
				t.Fatalf("unexpected suite-a failure: %+v", fa)
			}
			if fb.ExitCode != nil {
				t.Fatalf("suite-b SIGTERM must NOT inherit exitCode from suite-a, got %d", *fb.ExitCode)
			}
			if fb.FailureExcerpt != tc.wantBBody {
				t.Fatalf("suite-b failureExcerpt=%q, want %q", fb.FailureExcerpt, tc.wantBBody)
			}

			// Passing retry of ONLY suite-a leaves suite-b unresolved and brief must reflect it.
			code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
				"conversationId": convID,
				"cwd":            ws,
				"tool_name":      "run_checks",
				"tool_input": map[string]any{
					"cwd": ws,
					"commands": []any{
						map[string]any{"name": "suite-a", "command": "node a.mjs"},
					},
				},
				"tool_response": map[string]any{
					"is_error": false,
					"exitCode": 0,
					"output":   "Checks: 1/1 passed\n\n## [PASS] suite-a (5ms)\n$ node a.mjs\nok",
				},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)

			db2, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.HookProfile)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = db2.Close() }()
			cp2, err := db2.Checkpoint(sessID)
			if err != nil {
				t.Fatal(err)
			}
			if cp2.LastTest == nil || !cp2.LastTest.OK || cp2.LastTest.UnresolvedCount != 1 || len(cp2.LastTest.UnresolvedFailures) != 1 {
				t.Fatalf("expected OK=true with 1 unresolved failure (suite-b), got %+v", cp2.LastTest)
			}
			brief := handoff.BuildBrief(context.Background(), db2.Q, handoff.BriefOptions{
				SessionID: sessID,
				Workspace: ws,
				MaxBytes:  4096,
			})
			if strings.Contains(brief.Summary, "test=PASS") {
				t.Fatalf("brief.Summary must not report test=PASS while suite-b is unresolved: %q", brief.Summary)
			}
			if !strings.Contains(brief.Summary, "unresolved") || !strings.Contains(brief.Summary, "suite-b") {
				t.Fatalf("brief.Summary must mention unresolved suite-b, got %q", brief.Summary)
			}
			if !strings.Contains(brief.Markdown, "unresolved") || !strings.Contains(brief.Markdown, "suite-b") {
				t.Fatalf("brief.Markdown must mention unresolved suite-b, got %q", brief.Markdown)
			}
		})
	}
}

func TestRunChecksFullModeUnnamedCommandsDistinctDirs(t *testing.T) {
	ws := t.TempDir()
	dirA := filepath.Join(ws, "pkg-a")
	dirB := filepath.Join(ws, "pkg-b")
	dbPath := filepath.Join(ws, "ctx.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_IDLE_WAKEUP_GUARD":      "off",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: ws,
		CwdDir:  ws,
	}
	convID := "conv-unnamed-dirs"
	failOut := "Checks: 0/2 passed, 2 failed\n\n## [FAIL (exit 1)] check-1 (10ms)\n$ node t.mjs\nERR_A\n\n## [FAIL (exit 1)] check-2 (12ms)\n$ node t.mjs\nERR_B"

	code, out, errStr := runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": convID,
		"cwd":            ws,
		"tool_name":      "run_checks",
		"tool_input": map[string]any{
			"cwd": ws,
			"commands": []any{
				map[string]any{"cwd": dirA, "command": "node t.mjs"},
				map[string]any{"cwd": dirB, "command": "node t.mjs"},
			},
		},
		"tool_response": map[string]any{
			"is_error": true,
			"exitCode": 1,
			"output":   failOut,
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	// Retry dirA only.
	code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": convID,
		"cwd":            ws,
		"tool_name":      "run_checks",
		"tool_input": map[string]any{
			"cwd": ws,
			"commands": []any{
				map[string]any{"cwd": dirA, "command": "node t.mjs"},
			},
		},
		"tool_response": map[string]any{
			"is_error": false,
			"exitCode": 0,
			"output":   "Checks: 1/1 passed\n\n## [PASS] check-1 (5ms)\n$ node t.mjs\nok",
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.HookProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	cp, err := db.Checkpoint(identity.SessionID(convID))
	if err != nil {
		t.Fatal(err)
	}
	if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 1 || len(cp.LastTest.UnresolvedFailures) != 1 {
		t.Fatalf("expected 1 remaining unresolved failure (dirB), got %+v", cp.LastTest)
	}
	rem := cp.LastTest.UnresolvedFailures[0]
	if rem.Command != "node t.mjs" {
		t.Fatalf("expected remaining command %q, got %q", "node t.mjs", rem.Command)
	}
	wantDirB := checkid.CheckDirectoryKey(dirB, ws)
	if !strings.HasPrefix(rem.CheckKey, wantDirB) {
		t.Fatalf("expected remaining checkKey prefix %q (dirB), got %q", wantDirB, rem.CheckKey)
	}
}
