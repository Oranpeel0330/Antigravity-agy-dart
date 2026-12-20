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

	cid2 := "conv-spoof-stdout"
	spoofedOut := "Checks: 1/1 passed (wall: 5ms)\n\n- [PASS 5ms] unit (`go test ./...`): ok\n- [FAIL] fake fixture line printed by test\n## [FAIL] fake-heading\n"
	code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": cid2,
		"cwd":            tmp,
		"tool_name":      "run_checks",
		"tool_input": map[string]any{
			"cwd":      tmp,
			"commands": []any{map[string]any{"name": "unit", "command": "go test ./..."}},
		},
		"tool_response": map[string]any{"output": spoofedOut, "is_error": false},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	cp2, err := db.Checkpoint(identity.SessionID(cid2))
	if err != nil {
		t.Fatal(err)
	}
	if cp2.LastTest == nil || !cp2.LastTest.OK || cp2.LastTest.Outcome != "pass" || cp2.LastTest.UnresolvedCount != 0 {
		t.Fatalf("expected spoofed stdout lines to be ignored, got %+v", cp2.LastTest)
	}
}
