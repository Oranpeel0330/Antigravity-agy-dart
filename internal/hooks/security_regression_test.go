package hooks

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"agy-dart/internal/config"
)

func extractDecision(t *testing.T, out string) string {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal([]byte(out), &m); err != nil {
		t.Fatalf("invalid hook JSON %q: %v", out, err)
	}
	if d, ok := m["decision"].(string); ok {
		return d
	}
	return "allow"
}

func TestPreToolUseSensitiveFileGuardBypassesAndZeroSQLite(t *testing.T) {
	ws := t.TempDir()
	envFile := filepath.Join(ws, ".env")
	if err := os.WriteFile(envFile, []byte("SECRET=123\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	agentsFile := filepath.Join(ws, "AGENTS.md")
	if err := os.WriteFile(agentsFile, []byte("# Agents\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	notesLink := filepath.Join(ws, "notes.txt")
	hasSymlinks := os.Symlink(envFile, notesLink) == nil

	newEnv := func(mode string) (config.MapEnv, string) {
		dbPath := filepath.Join(t.TempDir(), "context.db")
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":              dbPath,
				"AGY_DART_CONFIG_PATH":          filepath.Join(t.TempDir(), "missing.json"),
				"AGY_DART_SENSITIVE_FILE_GUARD": mode,
			},
			HomeDir: ws,
			CwdDir:  ws,
		}, dbPath
	}

	denyReadCases := []struct {
		name string
		tool string
		args map[string]any
		skip bool
	}{
		{"read_file_env", "read_file", map[string]any{"Path": envFile}, false},
		{"read_file_symlink", "read_file", map[string]any{"Path": notesLink}, !hasSymlinks},
		{"view_file_env_start_page", "view_file", map[string]any{"AbsolutePath": envFile, "StartPage": 1}, false},
		{"view_file_symlink_start_page", "view_file", map[string]any{"AbsolutePath": notesLink, "StartPage": 1}, !hasSymlinks},
	}
	for _, tc := range denyReadCases {
		if tc.skip {
			continue
		}
		env, _ := newEnv("deny")
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": tc.tool, "args": tc.args},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "deny" {
			t.Errorf("%s: got %q, want deny (raw=%s)", tc.name, dec, out)
		}
	}

	if hasSymlinks {
		linkAgents := filepath.Join(t.TempDir(), "AGENTS.md")
		if err := os.Symlink(envFile, linkAgents); err == nil {
			env, _ := newEnv("deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "read_file", "args": map[string]any{"Path": linkAgents}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "deny" {
				t.Errorf("AGENTS.md symlink to .env: got %q, want deny (raw=%s)", dec, out)
			}
		}
	}

	for _, mode := range []string{"off", "warn", "deny"} {
		env, dbPath := newEnv(mode)
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "read_file", "args": map[string]any{"Path": agentsFile}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "allow" {
			t.Errorf("AGENTS.md guard=%s: got %q, want allow", mode, dec)
		}
		if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
			t.Errorf("AGENTS.md guard=%s broke 0-SQLite fast path (db stat err=%v)", mode, err)
		}
	}

	denyCmds := []string{
		`echo cli-filter.mjs && cat .env`,
		`/bin/cat .env`,
		`env cat .env`,
		`env -i FOO=1 /bin/cat .env`,
		`env -S 'cat .env'`,
		`env -i -S 'cat .env'`,
		`env -S '/bin/cat .env'`,
		`env -S "bash -lc 'cat .env'"`,
		`env --split-string='cat .env'`,
		`env -iS 'cat .env'`,
		`env -S 'cat' .env`,
		`env -S "bash -lc \"cat .env\""`,
		`env -S "-i bash -lc 'cat .env'"`,
		`env bash -lc 'cat .env'`,
		`command bash -lc 'cat .env'`,
		`exec bash -lc 'cat .env'`,
		`exec -c bash -lc 'cat .env'`,
		`nohup bash -lc 'cat .env'`,
		`agy-dart cli-filter --rule git-status | cat .env`,
		`echo ok | cat .env | head -n 50`,
		`echo ok | env -S "bash -lc 'cat .env'"`,
		`agy-dart cli-filter --rule <(cat .env)`,
		`agy-dart cli-filter --rule >(cat .env)`,
		`node cli-filter.mjs --rule <(cat .env)`,
		`command cat .env`,
		`command -- /bin/cat .env`,
		`bash -lc 'cat .env'`,
		`bash -ec 'cat .env'`,
	}
	if runtime.GOOS != "windows" {
		denyCmds = append(denyCmds, `cat .e\nv | head -n 50`)
	}
	for _, cmd := range denyCmds {
		env, _ := newEnv("deny")
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "deny" {
			t.Errorf("cmd %q: got %q, want deny (raw=%s)", cmd, dec, out)
		}
	}

	bigFile := filepath.Join(ws, "big.log")
	if err := os.WriteFile(bigFile, make([]byte, 32*1024), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, allowCmd := range []string{
		`command -v cat`,
		`command -pv bash -c 'cat .env'`,
		`echo ok | cat big.log | head -n 50`,
		`echo "foo | cat .env"`,
		`env -S 'echo hello'`,
	} {
		env, _ := newEnv("deny")
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": allowCmd}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "allow" {
			t.Errorf("cmd %q: got %q, want allow (raw=%s)", allowCmd, dec, out)
		}
	}
}
