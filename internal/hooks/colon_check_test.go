package hooks

import (
	"path/filepath"
	"testing"

	"agy-dart/internal/config"
)

func TestPostColonCheckKeepsUnrelatedFailure(t *testing.T) {
	ws := t.TempDir()
	path := filepath.Join(ws, "store.db")
	env := config.MapEnv{Vars: map[string]string{"AGY_DART_DB_PATH": path, "AGY_DART_DISABLE_STALL_WATCHDOG": "1"}, CwdDir: ws, HomeDir: ws}
	const id = "colon-check"
	check := func(name, command, out string, failed bool, want int) {
		t.Helper()
		code, result, stderr := runHookJSON(t, PostToolUse, map[string]any{
			"conversationId": id, "cwd": ws, "tool_name": "run_checks",
			"tool_input":    map[string]any{"cwd": ws, "commands": []map[string]string{{"name": name, "command": command}}},
			"tool_response": map[string]any{"output": out, "is_error": failed},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, result, stderr)
		cp := v1227ReadCheckpoint(t, path, id)
		if cp.LastTest == nil || cp.LastTest.UnresolvedCount != want || (want > 0 && cp.LastTest.OK) {
			t.Errorf("receipt %q: got %+v, want %d unresolved", out, cp.LastTest, want)
		}
	}
	const cmd = "node --test tests/a.js"
	check("test", cmd, "Checks: 0/1 passed, 1 failed\n## [FAIL (exit 1)] test\n$ "+cmd+"\nFAIL-A", true, 1)
	check("test:unit", "echo ok", "Checks: 1/1 passed\n- [PASS] test:unit (`echo ok`): ok", false, 1)
	check("verify:pkg", "npm test || true", "Checks: 1/1 passed", false, 1)
	check("verify:pkg", "cd sub && echo ok", "Checks: 1/1 passed", false, 1)
	check("verify:pkg", "cd sub && npm test | tail -1", "Checks: 1/1 passed", false, 1)
	check("test", cmd, "Checks: 1/1 passed\n- [PASS 2ms] test:unit: ok", false, 1)
	check("verify:pkg", cmd, "Checks: 1/1 passed\n- [PASS 2ms] verify:pkg (`node --test tests/b.js`): ok", false, 1)
	check("test", cmd, "Checks: 1/1 passed\n- [PASS 2ms] test:unit", false, 1)
	check("test:unit", cmd, "Checks: 1/1 passed\n- [PASS 2ms] test:unit (`"+cmd+"`): ok", false, 0)
}
