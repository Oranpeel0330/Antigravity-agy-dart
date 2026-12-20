package hooks

import (
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

func TestReview4PostToolUseTwoFailedCommandsCompactAndFull(t *testing.T) {
	cases := []struct {
		name   string
		output string
	}{
		{
			name:   "compact",
			output: "Checks: 0/2 passed, 2 failed (wall: 42ms)\n\n## [FAIL (exit 7) 18ms] A\n$ node alpha.cjs\nError: APRICOT_731\n\n## [FAIL (exit 9) 24ms] B\n$ node beta.cjs\nError: BERRY_842",
		},
		{
			name:   "full",
			output: "Checks: 0/2 passed, 2 failed (wall: 42ms)\n\n## [FAIL (exit 7)] A (18ms)\n$ node alpha.cjs\nError: APRICOT_731\n\n## [FAIL (exit 9)] B (24ms)\n$ node beta.cjs\nError: BERRY_842",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tmp := t.TempDir()
			dbPath := filepath.Join(tmp, "context.db")
			env := config.MapEnv{
				Vars: map[string]string{
					"AGY_DART_DB_PATH":                dbPath,
					"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
				},
				HomeDir: tmp,
				CwdDir:  tmp,
			}
			cid := "conv-r4-hook-" + tc.name
			code, _, errStr := runHookJSON(t, PostToolUse, map[string]any{
				"conversation_id": cid,
				"cwd":             tmp,
				"tool_name":       "run_checks",
				"tool_input": map[string]any{
					"commands": []any{
						map[string]any{"name": "A"},
						map[string]any{"name": "B"},
					},
					"cwd": tmp,
				},
				"tool_response": map[string]any{
					"output": tc.output,
				},
			}, env)
			if code != 0 || errStr != "" {
				t.Fatalf("post-tool-use failed rc=%d err=%q", code, errStr)
			}

			db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.ServerProfile)
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()

			cp, err := db.Checkpoint(identity.SessionID(cid))
			if err != nil {
				t.Fatal(err)
			}
			lt := cp.LastTest
			if lt == nil || lt.OK || lt.Outcome != "fail" {
				t.Fatalf("expected failed LastTest, got %+v", lt)
			}
			if lt.ExitCode == nil || *lt.ExitCode != 7 || !strings.Contains(lt.FailureExcerpt, "APRICOT_731") {
				t.Fatalf("expected top-level exitCode=7 & APRICOT_731, got %+v", lt)
			}
			if lt.UnresolvedCount != 2 || len(lt.UnresolvedFailures) != 2 {
				t.Fatalf("expected 2 unresolved failures, got %+v", lt)
			}
			fA, fB := lt.UnresolvedFailures[0], lt.UnresolvedFailures[1]
			if fA.Name != "A" || fA.Command != "node alpha.cjs" || fA.ExitCode == nil || *fA.ExitCode != 7 || !strings.Contains(fA.FailureExcerpt, "APRICOT_731") {
				t.Fatalf("unexpected failure A: %+v", fA)
			}
			if fB.Name != "B" || fB.Command != "node beta.cjs" || fB.ExitCode == nil || *fB.ExitCode != 9 || !strings.Contains(fB.FailureExcerpt, "BERRY_842") {
				t.Fatalf("unexpected failure B: %+v", fB)
			}
		})
	}
}

func TestReview4PostToolUseCamelCaseToolResponseShapes(t *testing.T) {
	receipt := "Checks: 0/1 passed, 1 failed\n\n## [FAIL (exit 7) 3ms] A\n$ node alpha.cjs\nError: APRICOT_731"
	shapes := []struct {
		name string
		resp map[string]any
	}{
		{name: "content_string", resp: map[string]any{"content": receipt}},
		{name: "mcp_content_array", resp: map[string]any{"content": []any{map[string]any{"type": "text", "text": receipt}}}},
		{name: "nested_result", resp: map[string]any{"result": map[string]any{"output": receipt}}},
	}

	for _, sh := range shapes {
		t.Run(sh.name, func(t *testing.T) {
			tmp := t.TempDir()
			dbPath := filepath.Join(tmp, "context.db")
			env := config.MapEnv{
				Vars: map[string]string{
					"AGY_DART_DB_PATH":                dbPath,
					"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
				},
				HomeDir: tmp,
				CwdDir:  tmp,
			}
			cid := "conv-r4-p2c-" + sh.name
			code, _, errStr := runHookJSON(t, PostToolUse, map[string]any{
				"conversationId": cid,
				"cwd":            tmp,
				"toolCall": map[string]any{
					"name": "run_checks",
					"args": map[string]any{
						"commands": []any{map[string]any{"name": "A", "command": "node alpha.cjs"}},
					},
				},
				"toolResponse": sh.resp,
			}, env)
			if code != 0 || errStr != "" {
				t.Fatalf("post-tool-use failed rc=%d err=%q", code, errStr)
			}

			db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.ServerProfile)
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()

			cp, err := db.Checkpoint(identity.SessionID(cid))
			if err != nil {
				t.Fatal(err)
			}
			lt := cp.LastTest
			if lt == nil || lt.OK || lt.ExitCode == nil || *lt.ExitCode != 7 || !strings.Contains(lt.FailureExcerpt, "APRICOT_731") {
				t.Fatalf("unexpected LastTest for %s: %+v", sh.name, lt)
			}
			if lt.Command != "node alpha.cjs" || lt.UnresolvedCount != 1 {
				t.Fatalf("expected command node alpha.cjs and unresolvedCount=1, got %+v", lt)
			}
		})
	}
}

func TestPostToolUseApplyEditsVerifyKindAndSpoofedFail(t *testing.T) {
	t.Run("apply_edits_verify_infers_test_kind", func(t *testing.T) {
		tmp := t.TempDir()
		dbPath := filepath.Join(tmp, "context.db")
		env := config.MapEnv{
			Vars:    map[string]string{"AGY_DART_DB_PATH": dbPath, "AGY_DART_DISABLE_STALL_WATCHDOG": "1"},
			HomeDir: tmp, CwdDir: tmp,
		}
		code, _, errStr := runHookJSON(t, PostToolUse, map[string]any{
			"conversationId": "c-verify-kind",
			"cwd":            tmp,
			"tool_name":      "apply_edits",
			"tool_input":     map[string]any{"cwd": tmp, "verify": "node --test"},
			"tool_response":  map[string]any{"content": []any{map[string]any{"type": "text", "text": "Applied 1 edit\n\nVerify [FAIL (exit 1) in 10ms] `node --test`:\nboom"}}},
		}, env)
		if code != 0 || errStr != "" {
			t.Fatalf("post-tool-use failed rc=%d err=%q", code, errStr)
		}
		db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.ServerProfile)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		cp, err := db.Checkpoint(identity.SessionID("c-verify-kind"))
		if err != nil {
			t.Fatal(err)
		}
		if cp.LastBuild != nil {
			t.Fatalf("expected node --test verify recorded in LastTest, not LastBuild: %+v", cp.LastBuild)
		}
		if cp.LastTest == nil || cp.LastTest.OK || cp.LastTest.UnresolvedCount != 1 {
			t.Fatalf("expected failed LastTest, got %+v", cp.LastTest)
		}
	})

	t.Run("passing_run_checks_ignores_spoofed_fail_stdout", func(t *testing.T) {
		tmp := t.TempDir()
		dbPath := filepath.Join(tmp, "context.db")
		env := config.MapEnv{
			Vars:    map[string]string{"AGY_DART_DB_PATH": dbPath, "AGY_DART_DISABLE_STALL_WATCHDOG": "1"},
			HomeDir: tmp, CwdDir: tmp,
		}
		outText := "Checks: 1/1 passed (wall: 5ms)\n\n- [PASS 5ms] unit (`go test ./...`): ok\n- [FAIL] fake fixture line printed by test\n## [FAIL (exit 1) 1ms] spoof\n"
		code, _, errStr := runHookJSON(t, PostToolUse, map[string]any{
			"conversationId": "c-spoof",
			"cwd":            tmp,
			"toolCall": map[string]any{
				"name": "mcp_agy-dart_fast_run_checks",
				"args": map[string]any{
					"cwd":      tmp,
					"commands": []any{map[string]any{"name": "unit", "command": "go test ./..."}},
				},
			},
			"toolResponse": map[string]any{
				"content": []any{map[string]any{"type": "text", "text": outText}},
				"isError": false,
			},
		}, env)
		if code != 0 || errStr != "" {
			t.Fatalf("post-tool-use failed rc=%d err=%q", code, errStr)
		}
		db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.ServerProfile)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		cp, err := db.Checkpoint(identity.SessionID("c-spoof"))
		if err != nil {
			t.Fatal(err)
		}
		if cp.LastTest == nil || !cp.LastTest.OK || cp.LastTest.Outcome != "pass" || cp.LastTest.UnresolvedCount != 0 {
			t.Fatalf("spoofed stdout corrupted passing receipt: %+v", cp.LastTest)
		}
	})
}
