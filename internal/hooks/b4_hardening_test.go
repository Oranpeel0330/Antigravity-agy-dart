package hooks

import (
	"context"
	"encoding/json"
	"os"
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

func TestPostCompactInlineRehydrationRespectsMaxBytes(t *testing.T) {
	ws := t.TempDir()
	dbPath := filepath.Join(ws, "context.db")
	hotPath := filepath.Join(ws, "internal", "big.go")
	if err := os.MkdirAll(filepath.Dir(hotPath), 0o755); err != nil {
		t.Fatal(err)
	}
	bigFile := "package big\n" + strings.Repeat("func F() int { return 1 }\n", 200)
	if err := os.WriteFile(hotPath, []byte(bigFile), 0o644); err != nil {
		t.Fatal(err)
	}
	txPath := filepath.Join(ws, "tx.jsonl")
	rawHot, _ := json.Marshal(hotPath)
	lines := []string{
		`{"type":"USER_INPUT","step_index":0,"created_at":"2026-01-01T00:00:00Z","content":"Keep changes minimal"}`,
		`{"type":"PLANNER_RESPONSE","step_index":1,"tool_calls":[{"id":"1","name":"edit_file","arguments":{"Path":` + string(rawHot) + `}}]}`,
		`{"type":"TOOL_RESULT","step_index":2,"tool_call_id":"1","content":"ok"}`,
		`{"type":"CHECKPOINT","step_index":3,"created_at":"2026-01-01T00:05:00Z","content":"# Resuming from a compaction"}`,
	}
	if err := os.WriteFile(txPath, []byte(strings.Join(lines, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                          dbPath,
			"AGY_DART_POST_COMPACT_AUTO_INJECT":         "1",
			"AGY_DART_POST_COMPACT_ANCHOR_MAX_BYTES":    "1400",
			"AGY_DART_POST_COMPACT_INLINE_MAX_TOKENS":   "2000",
			"AGY_DART_IDLE_WAKEUP_GUARD":                "off",
			"AGY_DART_DISABLE_STALL_WATCHDOG":           "1",
			"AGY_DART_TEST_DISABLE_DEFAULT_BRAIN_ROOTS": "1",
		},
		HomeDir: ws,
		CwdDir:  ws,
	}

	code, out, errStr := runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "conv-inline-cap",
		"cwd":            ws,
		"transcriptPath": txPath,
		"invocationNum":  1,
	}, env)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	steps, _ := m["injectSteps"].([]any)
	if len(steps) != 1 {
		t.Fatalf("expected 1 injectStep, got %v", m)
	}
	sm := steps[0].(map[string]any)["systemMessage"].(map[string]any)
	txt, _ := sm["systemMessage"].(string)
	if len(txt) > 1400 {
		t.Fatalf("anchor+inline length %d exceeded PostCompactAnchorMaxBytes=1400:\n%s", len(txt), txt)
	}
	if !strings.Contains(txt, "Call ctx_resume(") {
		t.Fatalf("expected footer preserved in anchor:\n%s", txt)
	}
	if !strings.Contains(txt, "<rehydrated_file") {
		t.Fatalf("expected inline rehydration block to fit within remaining budget:\n%s", txt)
	}
}

func TestSessionStartNonCodeSkipsMaintenanceWrites(t *testing.T) {
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "notes.md"), []byte("# Notes\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(t.TempDir(), "context.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH": dbPath,
		},
		HomeDir: t.TempDir(),
		CwdDir:  ws,
	}
	code, out, errStr := runHookJSON(t, SessionStart, map[string]any{
		"conversationId": "conv-noncode-maint",
		"cwd":            ws,
	}, env)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if len(m) != 0 {
		t.Fatalf("expected {} for non-code dir, got %v", m)
	}
	db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.HookProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	if _, ok, _ := store.GetMeta(db.Q, store.KeyLastMaintenanceTs()); ok {
		t.Fatalf("expected non-code SessionStart to skip KeyLastMaintenanceTs / PurgeStale")
	}
	if _, ok, _ := store.GetMeta(db.Q, store.KeyLastPrimaryTurn()); ok {
		t.Fatalf("expected non-code SessionStart to skip KeyLastPrimaryTurn")
	}
	sw, ok, err := store.GetMeta(db.Q, store.KeySessionWorkspace(identity.ConvID("conv-noncode-maint")))
	if err != nil || !ok || !sw.IsActive() {
		t.Fatalf("expected non-code SessionStart to still record active SessionWorkspace, got ok=%v sw=%+v err=%v", ok, sw, err)
	}
}

func TestHooksRespectInjectedEnvOverProcessEnv(t *testing.T) {
	t.Setenv("LOCALAPPDATA", "/host/should-not-leak")
	rt := &Runtime{
		Env: config.MapEnv{
			Vars:    map[string]string{},
			HomeDir: "/fake/home",
			CwdDir:  "/fake/home",
		},
	}
	got := expandShellDumpPath(rt, `%LOCALAPPDATA%\pkg\file.txt`)
	if strings.Contains(got, "should-not-leak") {
		t.Fatalf("expandHookPath leaked process LOCALAPPDATA: %q", got)
	}
	want := filepath.Join("/fake/home", "AppData", "Local", "pkg", "file.txt")
	if got != want {
		t.Fatalf("expandHookPath=%q, want %q", got, want)
	}
}

func TestSensitiveFileGuardBypassesAndZeroSQLiteFastPath(t *testing.T) {
	ws := t.TempDir()
	dbPath := filepath.Join(t.TempDir(), "ctx.db")
	envFile := filepath.Join(ws, ".env")
	pdfFile := filepath.Join(ws, "secret.pdf")
	agentsFile := filepath.Join(ws, "AGENTS.md")
	if err := os.WriteFile(envFile, []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(envFile, pdfFile); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(agentsFile, []byte("# Agents\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	envDeny := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":              dbPath,
			"AGY_DART_SENSITIVE_FILE_GUARD": "deny",
		},
		HomeDir: ws,
		CwdDir:  ws,
	}

	// view_file with page range must NOT bypass SensitiveFileGuard (including symlinks to .env).
	for _, tc := range []struct {
		name string
		args map[string]any
	}{
		{"env_with_start_page", map[string]any{"Path": envFile, "StartPage": 1}},
		{"env_symlink_with_end_page", map[string]any{"Path": pdfFile, "EndPage": 2}},
	} {
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-vf-guard",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "view_file", "args": tc.args},
		}, envDeny)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" {
			t.Fatalf("%s: expected deny, got %v", tc.name, m)
		}
	}

	// Compound self-invocation spoofs and shell-dump wrappers/escapes must be denied.
	for _, cmd := range []string{
		`echo cli-filter.mjs && cat .env`,
		`agy-dart cli-filter --help; cat .env`,
		`/bin/cat .env`,
		`env cat .env`,
		`env FOO=1 command -p /bin/cat .env`,
		`command cat .env`,
		`bash -lc 'cat .env'`,
		`bash -ec 'cat .env'`,
		`bash -O extglob -c 'cat .env'`,
		`bash +O extglob -c 'cat .env'`,
		`bash -o errexit -c 'cat .env'`,
		`bash +o errexit -c 'cat .env'`,
		`bash --rcfile /dev/null -c 'cat .env'`,
		`bash --init-file /dev/null -c 'cat .env'`,
		`bash -c -- 'cat .env'`,
		`sh -c -- 'cat .env'`,
		`bash -lc -- 'cat .env'`,
		`env --split-string='cat .env'`,
		`env --split-string='sh -c "cat .env"'`,
		`env --split-string "cat .env"`,
		`env --split-s='cat .env'`,
		`env -iS 'cat .env'`,
		`env -S'cat .env'`,
		`env -iS'cat .env'`,
		`env -S 'sh -c' 'cat .env'`,
		`env -S 'env -S "cat .env"'`,
		`agy-dart cli-filter "` + "`cat .env`" + `"`,
		`node cli-filter.mjs "` + "`cat .env`" + `"`,
		`cat .e\nv`,
	} {
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cmd-guard",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, envDeny)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" {
			t.Fatalf("cmd=%q: expected deny, got %v", cmd, m)
		}
	}

	// Benign AGENTS.md read must preserve 0-SQLite fast path under off, warn, and deny.
	for _, mode := range []string{"off", "warn", "deny"} {
		freshDB := filepath.Join(t.TempDir(), "should-not-exist-"+mode+".db")
		envMode := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":              freshDB,
				"AGY_DART_SENSITIVE_FILE_GUARD": mode,
			},
			HomeDir: ws,
			CwdDir:  ws,
		}
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-agents-" + mode,
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "read_file", "args": map[string]any{"Path": agentsFile}},
		}, envMode)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "allow" {
			t.Fatalf("mode=%s AGENTS.md expected allow, got %v", mode, m)
		}
		if _, err := os.Stat(freshDB); err == nil {
			t.Fatalf("mode=%s AGENTS.md unexpectedly created SQLite DB %s", mode, freshDB)
		}
	}

	// Benign command lookups and Windows-style paths must remain allowed.
	for _, benignCmd := range []string{
		`command -v cat`,
		`"C:\bin\agy-dart.exe" cli-filter --rule git-status --b64 b:Z2l0IHN0YXR1cw`,
		`echo $env:TEMP\notes.txt`,
	} {
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-benign-cmd",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": benignCmd}},
		}, envDeny)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "allow" {
			t.Fatalf("benign cmd=%q expected allow, got %v", benignCmd, m)
		}
	}

	// Symlink named AGENTS.md pointing to .env must still be denied.
	linkDir := t.TempDir()
	symAgents := filepath.Join(linkDir, "AGENTS.md")
	if err := os.Symlink(envFile, symAgents); err == nil {
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-sym-agents",
			"cwd":            linkDir,
			"toolCall":       map[string]any{"name": "read_file", "args": map[string]any{"Path": symAgents}},
		}, envDeny)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" {
			t.Fatalf("symlink AGENTS.md -> .env expected deny, got %v", m)
		}
	}
}
