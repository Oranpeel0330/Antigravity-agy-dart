package hooks

import (
	"path/filepath"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

func TestPostToolUseApplyEditsKindAndRunChecksSpoof(t *testing.T) {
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

	cid1 := "conv-apply-test-kind"
	code, out, errStr := runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": cid1,
		"cwd":            tmp,
		"tool_name":      "apply_edits",
		"tool_input":     map[string]any{"cwd": tmp, "verify": "node --test"},
		"tool_response":  map[string]any{"output": "Verify [FAIL (exit 1) in 50ms] `node --test`:\nboom", "is_error": false},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	cp, err := db.Checkpoint(identity.SessionID(cid1))
	if err != nil {
		t.Fatal(err)
	}
	if cp.LastBuild != nil {
		t.Fatalf("expected apply_edits verify=node --test not to populate LastBuild, got %+v", cp.LastBuild)
	}
	if cp.LastTest == nil || cp.LastTest.OK || cp.LastTest.UnresolvedCount != 1 {
		t.Fatalf("expected failed LastTest with unresolvedCount=1, got %+v", cp.LastTest)
	}

	code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": cid1,
		"cwd":            tmp,
		"tool_name":      "run_checks",
		"tool_input":     map[string]any{"cwd": tmp, "commands": []any{"node --test"}},
		"tool_response": map[string]any{
			"output":   "Checks: 1/1 passed (wall: 20ms)\n\n- [PASS 20ms] check-1 (`node --test`): ok",
			"is_error": false,
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	cp, err = db.Checkpoint(identity.SessionID(cid1))
	if err != nil {
		t.Fatal(err)
	}
	if cp.LastTest == nil || !cp.LastTest.OK || cp.LastTest.UnresolvedCount != 0 {
		t.Fatalf("expected unnamed run_checks pass to clear LastTest failure, got %+v", cp.LastTest)
	}

	spoofCases := []struct {
		name      string
		toolInput map[string]any
		output    string
	}{
		{
			name: "compact_with_fake_dash_and_heading",
			toolInput: map[string]any{
				"cwd":      tmp,
				"commands": []any{map[string]any{"name": "unit", "command": "go test ./..."}},
			},
			output: "Checks: 1/1 passed (wall: 5ms)\n\n- [PASS 5ms] unit (`go test ./...`): ok\n- [FAIL] fake fixture line printed by test\n## [FAIL] fake-heading\n",
		},
		{
			name: "compact_h2_fail_matching_known_name_no_cmd_line",
			toolInput: map[string]any{
				"cwd":      tmp,
				"commands": []any{map[string]any{"name": "unit", "command": "go test ./..."}},
			},
			output: "Checks: 1/1 passed (wall: 5ms)\n\n- [PASS 5ms] unit (`go test ./...`): ok\n## [FAIL] unit\n",
		},
		{
			name:      "compact_h2_fail_no_commands_arg",
			toolInput: map[string]any{"cwd": tmp},
			output:    "Checks: 1/1 passed (wall: 5ms)\n\n- [PASS 5ms] unit (`go test ./...`): ok\n## [FAIL] fake fixture line printed by test\n",
		},
		{
			name: "full_h2_fail_stdout_spoof_no_cmd_line",
			toolInput: map[string]any{
				"cwd":        tmp,
				"outputMode": "full",
				"commands":   []any{map[string]any{"name": "unit", "command": "go test ./..."}},
			},
			output: "Checks: 1/1 passed (wall: 5ms)\n\n## [PASS] unit (5ms)\n$ go test ./...\n## [FAIL] unit\n\n$ fake\n",
		},
	}
	for _, sc := range spoofCases {
		cid := "conv-spoof-" + sc.name
		code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
			"conversationId": cid,
			"cwd":            tmp,
			"tool_name":      "run_checks",
			"tool_input":     sc.toolInput,
			"tool_response":  map[string]any{"output": sc.output, "is_error": false},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)

		cp2, err := db.Checkpoint(identity.SessionID(cid))
		if err != nil {
			t.Fatal(err)
		}
		if cp2.LastTest == nil || !cp2.LastTest.OK || cp2.LastTest.Outcome != "pass" || cp2.LastTest.UnresolvedCount != 0 {
			t.Fatalf("%s: expected spoofed stdout lines to be ignored, got %+v", sc.name, cp2.LastTest)
		}
	}
}
