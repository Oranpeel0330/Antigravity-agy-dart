package hooks

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"testing"
	"time"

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
	if err := os.WriteFile(filepath.Join(ws, ".env.example"), []byte("SECRET=example\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	agentsFile := filepath.Join(ws, "AGENTS.md")
	if err := os.WriteFile(agentsFile, []byte("# Agents\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	notesLink := filepath.Join(ws, "notes.txt")
	hasSymlinks := os.Symlink(envFile, notesLink) == nil

	benignCwd := t.TempDir()
	chdirDir := t.TempDir()
	chdirEnvFile := filepath.Join(chdirDir, ".env")
	if err := os.WriteFile(chdirEnvFile, []byte("SECRET=456\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	chdirSym := filepath.Join(chdirDir, "sym.txt")
	hasChdirSymlink := os.Symlink(chdirEnvFile, chdirSym) == nil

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
		`env -S 'cat\_.env'`,
		`env -S "cat\_.env"`,
		`env -S 'cat\t.env'`,
		`env -S 'cat\n.env'`,
		`env -S 'cat\v.env'`,
		`env -S 'cat\f.env'`,
		`env -S 'cat\_.env\cignored'`,
		`env -i -S 'cat .env'`,
		`env -S '/bin/cat .env'`,
		`env -S "bash -lc 'cat .env'"`,
		`env -S 'bash\_-lc\_"cat\_.env"'`,
		`env -S "bash\_-lc\_\"cat\_.env\""`,
		`env --split-string='cat .env'`,
		`env --split-string='cat\_.env'`,
		`env --split-string="cat\_.env"`,
		`env --s='cat\_.env'`,
		`env --split='cat\_.env'`,
		`env -iS 'cat .env'`,
		`env -iS 'cat\_.env'`,
		`env -iS'cat\_.env'`,
		`env -S $'cat\n.env'`,
		`env -S $'cat\t.env'`,
		`env -S $'cat\x0b.env'`,
		`env -S $'cat\x0c.env'`,
		`env -S $'cat\r.env'`,
		`env -S $'cat\x20.env'`,
		`env -S $'\143\141\164\040\056\145\156\166'`,
		`env -iS$'cat\x20.env'`,
		`env --split-string=$'cat\x20.env'`,
		`env -S 'echo .env'`,
		`env -S 'FOO=1' -S 'FOO=2' -S 'FOO=3' -S 'FOO=4' -S 'FOO=5' -S 'FOO=6' -S 'FOO=7' -S 'FOO=8' -S 'cat .env'`,
		`env -S 'env' -S 'env' -S 'env' -S 'env' -S 'env' -S 'env' -S 'env' -S 'env' -S 'cat .env'`,
		`env -S env -S env -S env -S env -S env -S env -S env -S env -S 'cat .env'`,
		strings.Repeat(`env -S 'env' `, 70) + `env -S 'cat .env'`,
		strings.Repeat(`env -i `, 20) + `cat .env`,
		`env ` + strings.Repeat(`-i `, 20) + `cat .env`,
		`env -S 'cat' .env`,
		`env -S "bash -lc \"cat .env\""`,
		`env -S "-i bash -lc 'cat .env'"`,
		`env bash -lc 'cat .env'`,
		`command bash -lc 'cat .env'`,
		`exec bash -lc 'cat .env'`,
		`exec -c bash -lc 'cat .env'`,
		`nohup bash -lc 'cat .env'`,
		`bash -c $'cat .env'`,
		`bash -c $'cat\x20.env'`,
		`bash -c -- 'cat .env'`,
		`bash -c -- $'cat .env'`,
		`bash -O extglob -c 'cat .env'`,
		`bash +O extglob -c 'cat .env'`,
		`bash --rcfile /dev/null -c 'cat .env'`,
		`bash --init-file /dev/null -c 'cat .env'`,
		`bash -O noclobber -c 'cat .env'`,
		`bash -Onoclobber -c 'cat .env'`,
		`bash -c 'bash -c "bash -c \"bash -c '\''bash -c \\\"bash -c \\\\\\\"bash -c \\\\\\\\\\\\\\\"cat .env\\\\\\\\\\\\\\\"\\\\\\\"\\\"'\''\""'`,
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
	wrapBashShlex := func(inner string, n int) string {
		for range n {
			inner = "bash -c '" + strings.ReplaceAll(inner, "'", `'\''`) + "'"
		}
		return inner
	}
	denyCmds = append(denyCmds,
		`bash -c '--' 'cat .env'`,
		`bash -c "--" 'cat .env'`,
		`bash -c $'--' 'cat .env'`,
		`bash -c -\- 'cat .env'`,
		`bash -c $'\x2d-' 'cat .env'`,
		`bash -lc '--' 'cat .env'`,
		`bash -O extglob -c '--' 'cat .env'`,
		`bash --norc -c '--' 'cat .env'`,
		`bash $'-c' 'cat .env'`,
		`bash $'-lc' $'--' 'cat .env'`,
		`env - cat .env`,
		`env - FOO=1 cat .env`,
		`env --block-signal cat .env`,
		`env --block-signal=INT cat .env`,
		`env --default-signal=HUP cat .env`,
		`env --ignore-signal=TERM cat .env`,
		`env --list-signal-handling cat .env`,
		`env --debug cat .env`,
		`env --ignore-environment cat .env`,
		`env --null cat .env`,
		`env --b cat .env`,
		`env --def cat .env`,
		`env --ignore-s cat .env`,
		`env --l cat .env`,
		`env --deb cat .env`,
		`env --ignore-e cat .env`,
		`env --n cat .env`,
		`env --unset=FOO cat .env`,
		strings.Repeat(`env -S 'env' `, 513)+`env -S 'cat .""env'`,
		strings.Repeat(`env -S 'env' `, 520)+`env -S 'cat .env'`,
		strings.Repeat(`env -S 'env' `, 64)+`env -S 'cat .""env'`,
		strings.Repeat(`env -S 'env' `, 64)+`env -S "cat .''env"`,
		strings.Repeat(`env -S 'env' `, 64)+`env -S 'cat' $'\x2e'env`,
		strings.Repeat(`env -S 'env' `, 65)+`env -S $'cat\x20\x2e'env`,
		strings.Repeat(`env -S 'env' `, 70)+`env -S $'cat\x20\x2e'env`,
		strings.Repeat(`env -S 'env' `, 70)+`env -S 'cat' $'\x2e'env`,
		strings.Repeat(`env -S 'env' `, 70)+`env -S 'cat' .''env`,
		strings.Repeat(`env -S 'env' `, 70)+`env -S cat .""env`,
		wrapBashShlex(`cat .""env`, 8),
		wrapBashShlex(`cat .''env`, 8),
		wrapBashShlex(`cat $'\x2e'env`, 8),
		wrapBashShlex(`cat .""env`, 6),
		wrapBashShlex(`cat .""env`, 9),
	)
	if hasSymlinks {
		denyCmds = append(denyCmds,
			`bash -c '--' 'cat notes.txt'`,
			strings.Repeat(`env -S 'env' `, 64)+`env -S 'cat "notes".txt'`,
			strings.Repeat(`env -S 'env' `, 64)+`env -S 'cat no""tes.txt'`,
			strings.Repeat(`env -S 'env' `, 70)+`env -S 'cat' 'notes'.txt`,
			wrapBashShlex(`cat "notes".txt`, 8),
		)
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
		`env -S 'command -v cat'`,
		`env -S 'cat .env.example'`,
		`env -S 'bash\_-lc\_"echo\_hello"'`,
		`env -S 'cat big.log' | head -n 50`,
		`bash -c '--'`,
		`"C:\bin\agy-dart.exe" cli-filter --rule git-status`,
		`env - -C dir2 cat sym.txt`,
		`env -a foo cat .env`,
		`env --argv0 foo cat .env`,
		`agy-dart cli-filter --rule "$env:TEMP\a.txt"`,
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

	benignWarnEnv, benignWarnDB := newEnv("warn")
	benignWarnEnv.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
	benignCode, benignOut, benignErr := runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c1",
		"cwd":            ws,
		"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": `echo hello`}},
	}, benignWarnEnv)
	assertSingleJSONLineZeroStderr(t, benignCode, benignOut, benignErr)
	if dec := extractDecision(t, benignOut); dec != "allow" {
		t.Errorf("benign warn cmd: got %q, want allow (raw=%s)", dec, benignOut)
	}
	if _, err := os.Stat(benignWarnDB); !os.IsNotExist(err) {
		t.Errorf("benign warn cmd broke 0-SQLite fast path (db stat err=%v)", err)
	}

	assertTwoStrikeWarn := func(cwd, warnCmd string) {
		t.Helper()
		env, dbPath := newEnv("warn")
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": warnCmd}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") {
			t.Errorf("warn cmd 1st %q: got %q, want sensitive-file warning deny (raw=%s)", warnCmd, dec, out)
		}
		if _, err := os.Stat(dbPath); err != nil {
			t.Errorf("warn cmd 1st %q did not persist confirm DB (err=%v)", warnCmd, err)
		}

		diffCmd := warnCmd + " # other"
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": diffCmd}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") {
			t.Errorf("warn distinct cmd %q: got %q, want warning deny not pre-confirmed (raw=%s)", diffCmd, dec, out)
		}

		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": warnCmd}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "allow" {
			t.Errorf("warn cmd 2nd %q: got %q, want allow after confirmation (raw=%s)", warnCmd, dec, out)
		}
	}

	for _, warnCmd := range []string{
		`env -S 'echo .env'`,
		`env -S 'bash\_-lc\_"cat\_.env"'`,
		strings.Repeat(`env -S 'env' `, 520) + `env -S 'cat .env'`,
		strings.Repeat(`env -S 'env' `, 64) + `env -S 'cat .""env'`,
		wrapBashShlex(`cat .''env`, 8),
	} {
		assertTwoStrikeWarn(ws, warnCmd)
	}

	for _, offCmd := range []string{
		`env -S 'echo .env'`,
	} {
		env, _ := newEnv("off")
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": offCmd}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "allow" {
			t.Errorf("off cmd %q: got %q, want allow (raw=%s)", offCmd, dec, out)
		}
	}

	if hasChdirSymlink {
		chdirDenyCmds := []string{
			`env -C ` + chdirDir + ` - cat sym.txt | head -n 5`,
			`env -C ` + chdirDir + ` - FOO=1 cat sym.txt | head -n 5`,
			`env -C ` + chdirDir + ` -S 'cat\_sym.txt' | head -n 5`,
			`env -C` + chdirDir + ` -S 'cat\_sym.txt' | head -n 5`,
			`env --chdir=` + chdirDir + ` -S 'cat\_sym.txt' | head -n 5`,
			`env --chdir ` + chdirDir + ` -S 'cat\_sym.txt' | head -n 5`,
			`env -C ` + chdirDir + ` cat sym.txt | head -n 5`,
			`env -C` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --chdir=` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --chdir ` + chdirDir + ` cat sym.txt | head -n 5`,
			`env -C ` + chdirDir + ` bash -c 'cat sym.txt | head -n 5'`,
			`env -C ` + chdirDir + ` ` + strings.Repeat(`env -S 'env' `, 64) + `env -S 'cat sy""m.txt'`,
			`env --c=` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --ch=` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --chd=` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --chdi=` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --c ` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --ch ` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --chd ` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --chdi ` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --c=` + chdirDir + ` -S 'cat\_sym.txt' | head -n 5`,
			`env --ch=` + chdirDir + ` bash -c 'cat sym.txt | head -n 5'`,
			`env --u FOO -C ` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --un FOO -C ` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --uns FOO -C ` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --unse FOO --ch=` + chdirDir + ` cat sym.txt | head -n 5`,
			`env --u=FOO -C ` + chdirDir + ` cat sym.txt | head -n 5`,
		}
		for _, cmd := range chdirDenyCmds {
			env, _ := newEnv("deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignCwd,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "[agy-dart sensitive-file]") {
				t.Errorf("chdir deny cmd %q: got %q, want sensitive-file deny (raw=%s)", cmd, dec, out)
			}
		}
		for _, cmd := range []string{
			`env -C ` + chdirDir + ` -S 'cat\_sym.txt' | head -n 5`,
			`env --chdir=` + chdirDir + ` -S 'cat\_sym.txt' | head -n 5`,
			`env --ch=` + chdirDir + ` -S 'cat\_sym.txt' | head -n 5`,
		} {
			assertTwoStrikeWarn(benignCwd, cmd)
		}
		for _, cmd := range []string{
			`env - -C ` + chdirDir + ` cat sym.txt`,
			`env -C ` + chdirDir + ` echo hello`,
			`env --ch=` + chdirDir + ` echo hello`,
			`env --u FOO echo hello`,
		} {
			env, _ := newEnv("deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignCwd,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "allow" {
				t.Errorf("chdir benign cmd %q: got %q, want allow (raw=%s)", cmd, dec, out)
			}
		}

		for _, cmd := range []string{
			`env --u FOO cat .env | head -n 5`,
			`env --un FOO cat .env | head -n 5`,
			`env --uns FOO cat .env | head -n 5`,
			`env --unse FOO cat .env | head -n 5`,
			`env --u=FOO cat .env | head -n 5`,
		} {
			env, _ := newEnv("deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "[agy-dart sensitive-file]") {
				t.Errorf("unset prefix deny cmd %q: got %q, want sensitive-file deny (raw=%s)", cmd, dec, out)
			}
		}

		chainRoot := t.TempDir()
		sub1 := filepath.Join(chainRoot, "sub1")
		sub1Sub2 := filepath.Join(sub1, "sub2")
		sub1Sens := filepath.Join(sub1, "sens")
		sub2 := filepath.Join(chainRoot, "sub2")
		topSens := filepath.Join(chainRoot, "sens")
		for _, d := range []string{sub1, sub1Sub2, sub1Sens, sub2, topSens} {
			if err := os.MkdirAll(d, 0o755); err != nil {
				t.Fatal(err)
			}
		}
		sub2Env := filepath.Join(sub2, ".env")
		sub1SensEnv := filepath.Join(sub1Sens, ".env")
		if err := os.WriteFile(sub2Env, []byte("SECRET=999\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(sub1SensEnv, []byte("SECRET=789\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(sub2Env, filepath.Join(sub2, "sym.txt")); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(sub1SensEnv, filepath.Join(sub1Sens, "sym.txt")); err != nil {
			t.Fatal(err)
		}
		for _, d := range []string{sub1, sub1Sub2, topSens} {
			if err := os.WriteFile(filepath.Join(d, "sym.txt"), []byte("BENIGN=1\n"), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		for _, cmd := range []string{
			`env -C sub1 -C sub2 cat sym.txt | head -n 5`,
			`env --c=sub1 --ch=sub2 cat sym.txt | head -n 5`,
			`env -C sub1 -S '-C sub2 cat\_sym.txt' | head -n 5`,
			`env -C sub1 env -C sens cat sym.txt | head -n 5`,
			`env -C sub1 -S 'env -C sens cat\_sym.txt' | head -n 5`,
			`env -C sub1 env -C sens bash -c 'cat sym.txt | head -n 5'`,
		} {
			env, _ := newEnv("deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            chainRoot,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "[agy-dart sensitive-file]") {
				t.Errorf("chdir precedence deny cmd %q: got %q, want sensitive-file deny (raw=%s)", cmd, dec, out)
			}
		}
		for _, cmd := range []string{
			`env -C sub2 -C sub1 cat sym.txt | head -n 5`,
			`env -C sub1 -C sens cat sym.txt | head -n 5`,
			`env -C sub1 env -C sub2 cat sym.txt | head -n 5`,
		} {
			env, _ := newEnv("deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            chainRoot,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "allow" {
				t.Errorf("chdir precedence allow cmd %q: got %q, want allow (raw=%s)", cmd, dec, out)
			}
		}
		for _, cmd := range []string{
			`env -C sub1 -S '-C sub2 cat\_sym.txt' | head -n 5`,
		} {
			assertTwoStrikeWarn(chainRoot, cmd)
		}

		manyI := strings.Repeat("-i ", 520)
		manyS := strings.Repeat("-S '' ", 513)
		cappedDenyCmds := []string{
			`env ` + manyI + `-C ` + chdirDir + ` cat sym.txt`,
			`env -C ` + benignCwd + ` ` + manyI + `-C ` + chdirDir + ` cat sym.txt`,
			`env ` + manyS + `-C ` + chdirDir + ` cat sym.txt`,
			`env -C ` + benignCwd + ` ` + manyS + `-C ` + chdirDir + ` cat sym.txt`,
			`env ` + manyI + `-C` + chdirDir + ` cat sym.txt`,
			`env ` + manyI + `-iC ` + chdirDir + ` cat sym.txt`,
			`env ` + manyI + `--ch=` + chdirDir + ` cat sym.txt`,
			`env ` + manyI + `--chdir ` + chdirDir + ` cat sym.txt`,
			`env ` + manyI + `--chdir=` + chdirDir + ` cat sym.txt`,
			strings.Repeat(`env -S 'env' `, 513) + `env -C ` + chdirDir + ` cat sym.txt`,
			strings.Repeat(`env -S 'env' `, 513) + `env -S '-C\_` + chdirDir + `\_cat\_sym.txt'`,
		}
		for _, cmd := range cappedDenyCmds {
			env, _ := newEnv("deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignCwd,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "[agy-dart sensitive-file]") {
				t.Errorf("capped env chdir deny cmd (len=%d): got %q, want sensitive-file deny (raw=%s)", len(cmd), dec, out)
			}
		}
		for _, cmd := range []string{
			`env ` + manyI + `-C ` + chdirDir + ` cat sym.txt`,
			`env -C ` + benignCwd + ` ` + manyI + `-C ` + chdirDir + ` cat sym.txt`,
			`env ` + manyS + `-C ` + chdirDir + ` cat sym.txt`,
			`env -C ` + benignCwd + ` ` + manyS + `-C ` + chdirDir + ` cat sym.txt`,
		} {
			assertTwoStrikeWarn(benignCwd, cmd)
		}
		const (
			capDenyMsg = "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."
			capWarnSub = "Command exceeds wrapper/shell inspection depth limit and cannot be verified"
		)
		assertCapFailClosed := func(st *testing.T, name, cwd, cmd string) {
			st.Helper()
			st.Run("cap_deny_"+name, func(t *testing.T) {
				env, dbPath := newEnv("deny")
				env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, capDenyMsg) {
					t.Errorf("%s deny: got %q, want %q (raw=%s)", name, dec, capDenyMsg, out)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Errorf("%s deny broke 0-SQLite fast path (db stat err=%v)", name, err)
				}
			})
			st.Run("cap_warn_"+name, func(t *testing.T) {
				env, dbPath := newEnv("warn")
				env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") || !strings.Contains(out, capWarnSub) || !strings.Contains(out, "Re-run the exact same command to confirm.") {
					t.Errorf("%s warn call 1: got %q, want cap warning deny (raw=%s)", name, dec, out)
				}
				if _, err := os.Stat(dbPath); err != nil {
					t.Errorf("%s warn call 1 did not persist confirm DB (err=%v)", name, err)
				}
				diffCmd := cmd + " # other"
				code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": diffCmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") || !strings.Contains(out, capWarnSub) {
					t.Errorf("%s warn distinct: got %q, want cap warning deny (raw=%s)", name, dec, out)
				}
				code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "allow" {
					t.Errorf("%s warn call 2: got %q, want allow (raw=%s)", name, dec, out)
				}
			})
			st.Run("cap_off_"+name, func(t *testing.T) {
				env, dbPath := newEnv("off")
				env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "allow" {
					t.Errorf("%s off: got %q, want allow (raw=%s)", name, dec, out)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Errorf("%s off broke 0-SQLite fast path (db stat err=%v)", name, err)
				}
			})
		}

		assertCapFailClosed(t, "capped_env_520i_symdir_echo_ok", benignCwd, `env `+manyI+`-C `+chdirDir+` echo ok`)
		assertCapFailClosed(t, "capped_env_520i_echo_ok", benignCwd, `env `+manyI+`echo ok`)

		quotePOSIX := func(s string) string {
			return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
		}
		quoteDoublePOSIX := func(s string) string {
			r := strings.NewReplacer(`\`, `\\`, `"`, `\"`, "$", `\$`, "`", "\\`")
			return `"` + r.Replace(s) + `"`
		}
		wrapSingleSh := func(inner string, levels int) string {
			cmd := inner
			for range levels {
				cmd = "sh -c " + quotePOSIX(cmd)
			}
			return cmd
		}
		wrapDoubleSh := func(inner string, levels int) string {
			cmd := inner
			for range levels {
				cmd = "sh -c " + quoteDoublePOSIX(cmd)
			}
			return cmd
		}
		makeNestedSpaceDir := func(totalLen int) string {
			cur := filepath.Join(t.TempDir(), fmt.Sprintf("d%d", totalLen))
			for len(cur) < totalLen {
				rem := totalLen - len(cur) - 1
				if rem <= 0 {
					break
				}
				segLen := min(rem, 120)
				if rem > 120 && rem-120 < 4 {
					segLen = 100
				}
				seg := strings.Repeat("a", segLen)
				if segLen >= 4 {
					seg = "s " + strings.Repeat("a", segLen-2)
				}
				cur = filepath.Join(cur, seg)
			}
			if len(cur) != totalLen {
				t.Fatalf("nested space dir len=%d, want %d", len(cur), totalLen)
			}
			if err := os.MkdirAll(cur, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(chdirEnvFile, filepath.Join(cur, "sym.txt")); err != nil {
				t.Fatal(err)
			}
			return cur
		}
		parentDir := t.TempDir()
		subDir := filepath.Join(parentDir, "sub")
		if err := os.MkdirAll(subDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(chdirEnvFile, filepath.Join(subDir, "sym.txt")); err != nil {
			t.Fatal(err)
		}
		spaceSymDir := filepath.Join(t.TempDir(), "sym dir")
		if err := os.MkdirAll(spaceSymDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(chdirEnvFile, filepath.Join(spaceSymDir, "sym.txt")); err != nil {
			t.Fatal(err)
		}
		spaceDir512 := makeNestedSpaceDir(512)
		spaceDir513 := makeNestedSpaceDir(513)
		spaceDir530 := makeNestedSpaceDir(530)

		spaceDecoyCwd := t.TempDir()
		spaceDecoyArgs := make([]string, 16)
		for i := range spaceDecoyArgs {
			name := fmt.Sprintf("d %02d", i)
			if err := os.MkdirAll(filepath.Join(spaceDecoyCwd, name), 0o755); err != nil {
				t.Fatal(err)
			}
			spaceDecoyArgs[i] = quotePOSIX(name)
		}

		deepFallbackDenyCmds := []struct {
			name string
			cmd  string
		}{
			{"nested_env_S_symdir", `env ` + manyI + `-S 'env -S "-C ` + chdirDir + ` cat sym.txt"'`},
			{"nested_S_symdir", `env ` + manyI + `-S '-S "-C ` + chdirDir + ` cat sym.txt"'`},
			{"nested_3x_env_S_symdir", `env ` + manyI + `-S 'env -S "env -S \"-C ` + chdirDir + ` cat sym.txt\""'`},
			{"nested_long_split_string_symdir", `env ` + manyI + `--split-string='env --split-string="-C ` + chdirDir + ` cat sym.txt"'`},
			{"nested_env_S_attached_iC", `env ` + manyI + `-S 'env -S "-iC` + chdirDir + ` cat sym.txt"'`},
			{"nested_env_S_attached_0C", `env ` + manyI + `-S 'env -S "-0C` + chdirDir + ` cat sym.txt"'`},
			{"nested_env_S_attached_vC", `env ` + manyI + `-S 'env -S "-vC` + chdirDir + ` cat sym.txt"'`},
			{"nested_env_S_rel_parent_sub", `env ` + manyI + `-S 'env -S "-C ` + parentDir + ` -C sub cat sym.txt"'`},
			{"nested_env_S_space_symdir", `env ` + manyI + `-S ` + quotePOSIX(`env -S "-C `+quotePOSIX(spaceSymDir)+` cat sym.txt"`)},
			{"cap_inside_split_string_nested_S", `env -S ` + quotePOSIX(manyI+`-S 'env -S "-C `+chdirDir+` cat sym.txt"'`)},
			{"nested_sh_c_7x_single", wrapSingleSh(`env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 7)},
			{"nested_sh_c_10x_single", wrapSingleSh(`env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 10)},
			{"nested_sh_c_7x_double", wrapDoubleSh(`env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 7)},
			{"nested_sh_c_10x_double", wrapDoubleSh(`env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 10)},
			{"nested_sh_c_10x_double_sym_quoted", wrapDoubleSh(`env -C `+quoteDoublePOSIX(chdirDir)+` cat `+quoteDoublePOSIX("sym.txt"), 10)},
			{"nested_sh_c_7x_single_space_symdir", wrapSingleSh(`env -C `+quotePOSIX(spaceSymDir)+` cat sym.txt`, 7)},
			{"nested_sh_c_10x_double_space_symdir", wrapDoubleSh(`env -C `+quotePOSIX(spaceSymDir)+` cat sym.txt`, 10)},
			{"sh7_513_exact", wrapSingleSh(`env -C `+quotePOSIX(spaceDir513)+` cat sym.txt`, 7)},
			{"env520i_nestedS_512", `env ` + manyI + `-S 'env -S "-C \"` + spaceDir512 + `\" cat sym.txt"'`},
			{"nested_env_S_symdir_echo", `env ` + manyI + `-S 'env -S "-C ` + chdirDir + ` echo ok"'`},
			{"nested_sh_c_7x_symdir_echo", wrapSingleSh(`env -C `+quotePOSIX(chdirDir)+` echo ok`, 7)},
			{"nested_sh_c_10x_symdir_echo", wrapSingleSh(`env -C `+quotePOSIX(chdirDir)+` echo ok`, 10)},
			{"nested_sh_c_10x_echo_ok", wrapSingleSh("echo ok", 10)},
			{"capped_100kb_dummy_tokens_echo", `env ` + manyI + strings.Repeat("tok ", 25000) + `echo ok`},
		}
		for _, tc := range deepFallbackDenyCmds {
			assertCapFailClosed(t, tc.name, benignCwd, tc.cmd)
		}
		assertCapFailClosed(t, "sh7_16_space_decoys_plus_513", spaceDecoyCwd, wrapSingleSh("true "+strings.Join(spaceDecoyArgs, " ")+`; env -C `+quotePOSIX(spaceDir513)+` cat sym.txt`, 7))

		assertUncappedSensitiveModes := func(st *testing.T, name, cwd, cmd string) {
			st.Helper()
			st.Run("uncapped_sens_deny_"+name, func(t *testing.T) {
				env, dbPath := newEnv("deny")
				env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "[agy-dart sensitive-file]") || strings.Contains(out, capWarnSub) {
					t.Errorf("%s deny: got %q, want direct sensitive-file deny (raw=%s)", name, dec, out)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Errorf("%s deny broke 0-SQLite fast path (db stat err=%v)", name, err)
				}
			})
			st.Run("uncapped_sens_warn_"+name, func(t *testing.T) {
				env, dbPath := newEnv("warn")
				env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") || !strings.Contains(out, "Re-run the exact same command to confirm.") || strings.Contains(out, capWarnSub) {
					t.Errorf("%s warn call 1: got %q, want direct warning deny (raw=%s)", name, dec, out)
				}
				if _, err := os.Stat(dbPath); err != nil {
					t.Errorf("%s warn call 1 did not persist confirm DB (err=%v)", name, err)
				}
				diffCmd := cmd + " # other"
				code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": diffCmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") {
					t.Errorf("%s warn distinct: got %q, want warning deny (raw=%s)", name, dec, out)
				}
				code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "allow" {
					t.Errorf("%s warn call 2: got %q, want allow (raw=%s)", name, dec, out)
				}
			})
			st.Run("uncapped_sens_off_"+name, func(t *testing.T) {
				env, dbPath := newEnv("off")
				env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "allow" {
					t.Errorf("%s off: got %q, want allow (raw=%s)", name, dec, out)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Errorf("%s off broke 0-SQLite fast path (db stat err=%v)", name, err)
				}
			})
		}

		spaceDir530Slash := filepath.ToSlash(spaceDir530)
		assertUncappedSensitiveModes(t, "env_S_1x_530", benignCwd, `env -S '-C "`+spaceDir530Slash+`" cat sym.txt'`)
		assertUncappedSensitiveModes(t, "env_S_2x_530", benignCwd, `env -S 'env -S "-C \"`+spaceDir530Slash+`\" cat sym.txt"'`)
		for level := 1; level <= 5; level++ {
			assertUncappedSensitiveModes(t, fmt.Sprintf("sh_c_%dx_530", level), benignCwd, wrapSingleSh(`env -C "`+spaceDir530+`" cat sym.txt`, level))
		}

		dirA := t.TempDir()
		dirB := t.TempDir()
		if err := os.Symlink(chdirEnvFile, filepath.Join(dirA, "benign.txt")); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dirB, "benign.txt"), []byte("hello\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		uncappedBenignCmds := []struct {
			name string
			cmd  string
		}{
			{"uncapped_env_i_i_echo_ok", `env -i -i echo ok`},
			{"uncapped_sh_c_5x_echo_ok", wrapSingleSh("echo ok", 5)},
			{"uncapped_100kb_echo_tok", `echo ` + strings.Repeat("tok ", 25000) + `ok`},
			{"uncapped_env_S_echo_hello", `env -S 'echo hello'`},
			{"uncapped_env_S_command_v_cat", `env -S 'command -v cat'`},
			{"uncapped_last_wins_cat", `env -C ` + quotePOSIX(dirA) + ` -C ` + quotePOSIX(dirB) + ` cat benign.txt`},
			{"uncapped_last_wins_env_S", `env -C ` + quotePOSIX(dirA) + ` -C ` + quotePOSIX(dirB) + ` -S 'cat\_benign.txt'`},
			{"uncapped_last_wins_sh_c", `env -C ` + quotePOSIX(dirA) + ` -C ` + quotePOSIX(dirB) + ` sh -c 'cat benign.txt'`},
		}
		for _, mode := range []string{"deny", "warn", "off"} {
			for _, tc := range uncappedBenignCmds {
				t.Run("uncapped_benign_"+mode+"_"+tc.name, func(t *testing.T) {
					env, dbPath := newEnv(mode)
					env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
					code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
						"conversationId": "c1",
						"cwd":            benignCwd,
						"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
					}, env)
					assertSingleJSONLineZeroStderr(t, code, out, errStr)
					if dec := extractDecision(t, out); dec != "allow" {
						t.Errorf("%s mode=%s: got %q, want allow (raw=%s)", tc.name, mode, dec, out)
					}
					if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
						t.Errorf("%s mode=%s broke 0-SQLite fast path (db stat err=%v)", tc.name, mode, err)
					}
				})
			}
		}

		satCwd := t.TempDir()
		decoyNames := make([]string, 20)
		for i := range decoyNames {
			decoyNames[i] = fmt.Sprintf("d%02d", i)
			if err := os.MkdirAll(filepath.Join(satCwd, decoyNames[i]), 0o755); err != nil {
				t.Fatal(err)
			}
		}
		uDecoys := func(n int) string {
			parts := make([]string, n)
			for i := 0; i < n; i++ {
				parts[i] = "-u " + decoyNames[i]
			}
			return strings.Join(parts, " ")
		}
		trueDecoys := func(n int) string {
			return "true " + strings.Join(decoyNames[:n], " ")
		}
		tok1025Parts := make([]string, 1025)
		for i := range tok1025Parts {
			tok1025Parts[i] = fmt.Sprintf("tok%04d", i)
		}
		tok1025 := strings.Join(tok1025Parts, " ")

		capSatCases := []struct {
			name string
			cmd  string
		}{
			{"k16_env_S_u_sym_cat", `env ` + manyI + `-S 'env -S "` + uDecoys(16) + ` -C ` + chdirDir + ` cat sym.txt"'`},
			{"k20_env_S_u_sym_cat", `env ` + manyI + `-S 'env -S "` + uDecoys(20) + ` -C ` + chdirDir + ` cat sym.txt"'`},
			{"k16_env_S_true_sym_cat", `env ` + manyI + `-S 'env -S "` + trueDecoys(16) + `; env -C ` + chdirDir + ` cat sym.txt"'`},
			{"k20_env_S_true_sym_cat", `env ` + manyI + `-S 'env -S "` + trueDecoys(20) + `; env -C ` + chdirDir + ` cat sym.txt"'`},
			{"k16_env_S_u_sym_echo", `env ` + manyI + `-S 'env -S "` + uDecoys(16) + ` -C ` + chdirDir + ` echo ok"'`},
			{"k20_env_S_u_echo", `env ` + manyI + `-S 'env -S "` + uDecoys(20) + ` echo ok"'`},
			{"k16_sh_c_7x_true_sym_cat", wrapSingleSh(trueDecoys(16)+`; env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 7)},
			{"k20_sh_c_7x_true_sym_cat", wrapSingleSh(trueDecoys(20)+`; env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 7)},
			{"k16_sh_c_10x_true_sym_cat", wrapSingleSh(trueDecoys(16)+`; env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 10)},
			{"k20_sh_c_10x_true_sym_cat", wrapSingleSh(trueDecoys(20)+`; env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 10)},
			{"tok1025_env_S_sym_cat", `env ` + manyI + `-S 'env -S "` + tok1025 + ` -C ` + chdirDir + ` cat sym.txt"'`},
			{"tok1025_env_S_echo", `env ` + manyI + `-S 'env -S "` + tok1025 + ` echo ok"'`},
			{"tok1025_sh_c_10x_sym_cat", wrapSingleSh(tok1025+`; env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 10)},
		}
		for _, tc := range capSatCases {
			assertCapFailClosed(t, tc.name, satCwd, tc.cmd)
		}

		dup16 := strings.Join(decoyNames[:16], " ") + " " + strings.Join(decoyNames[:16], " ")
		assertCapFailClosed(t, "capped_16_existing_dirs_with_dups", satCwd, `env `+manyI+`echo `+dup16)
		for _, mode := range []string{"deny", "warn", "off"} {
			t.Run("cap_sat_benign_"+mode+"_uncapped_echo_d00_d19", func(t *testing.T) {
				env, dbPath := newEnv(mode)
				env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            satCwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "echo " + strings.Join(decoyNames, " ")}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "allow" {
					t.Errorf("uncapped_echo_d00_d19 mode=%s: got %q, want allow (raw=%s)", mode, dec, out)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Errorf("uncapped_echo_d00_d19 mode=%s broke 0-SQLite fast path (db stat err=%v)", mode, err)
				}
			})
		}
	}
}

func TestInspectionCapBoundaries(t *testing.T) {
	ws := t.TempDir()
	newEnv := func(mode string) (config.MapEnv, string) {
		dbPath := filepath.Join(t.TempDir(), "context.db")
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_CONFIG_PATH":            filepath.Join(t.TempDir(), "missing.json"),
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: ws,
			CwdDir:  ws,
		}, dbPath
	}
	wrapSingleSh := func(inner string, levels int) string {
		cmd := inner
		for range levels {
			cmd = "sh -c '" + strings.ReplaceAll(cmd, "'", `'\''`) + "'"
		}
		return cmd
	}
	wrapSingleEnvS := func(inner string, levels int) string {
		cmd := inner
		for range levels {
			cmd = "env -S '" + strings.ReplaceAll(cmd, "'", `'\''`) + "'"
		}
		return cmd
	}
	wrapDoubleEnvS := func(inner string, levels int) string {
		cmd := inner
		for range levels {
			escaped := strings.ReplaceAll(cmd, `\`, `\\`)
			escaped = strings.ReplaceAll(escaped, `"`, `\"`)
			cmd = `env -S "` + escaped + `"`
		}
		return cmd
	}
	wrapAlternating := func(inner string, startWithEnv bool, levels int) string {
		cmd := inner
		for i := levels - 1; i >= 0; i-- {
			isEnv := (i%2 == 0) == startWithEnv
			if isEnv {
				cmd = "env -S '" + strings.ReplaceAll(cmd, "'", `'\''`) + "'"
			} else {
				cmd = "sh -c '" + strings.ReplaceAll(cmd, "'", `'\''`) + "'"
			}
		}
		return cmd
	}

	const capDenyMsg = "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."
	for _, tc := range []struct {
		name string
		cmd  string
		want string
	}{
		{"env_511_i_allow", "env " + strings.Repeat("-i ", 511) + "echo ok", "allow"},
		{"env_512_i_deny", "env " + strings.Repeat("-i ", 512) + "echo ok", "deny"},
		{"env_8_assigns_allow", "A=1 B=2 C=3 D=4 E=5 F=6 G=7 H=8 echo ok", "allow"},
		{"env_4_command_allow", "env command env command env command env command echo ok", "allow"},
		{"sh_5_allow", wrapSingleSh("echo ok", 5), "allow"},
		{"sh_6_deny", wrapSingleSh("echo ok", 6), "deny"},
		{"env_5_nested_s_single_allow", wrapSingleEnvS("echo ok", 5), "allow"},
		{"env_6_nested_s_single_deny", wrapSingleEnvS("echo ok", 6), "deny"},
		{"env_5_nested_s_double_allow", wrapDoubleEnvS("echo ok", 5), "allow"},
		{"env_6_nested_s_double_deny", wrapDoubleEnvS("echo ok", 6), "deny"},
		{"alt_5_env_first_allow", wrapAlternating("echo ok", true, 5), "allow"},
		{"alt_5_sh_first_allow", wrapAlternating("echo ok", false, 5), "allow"},
		{"alt_6_env_first_deny", wrapAlternating("echo ok", true, 6), "deny"},
		{"alt_6_sh_first_deny", wrapAlternating("echo ok", false, 6), "deny"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env, dbPath := newEnv("deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			dec := extractDecision(t, out)
			if dec != tc.want {
				t.Fatalf("%s: got %q, want %q (raw=%s)", tc.name, dec, tc.want, out)
			}
			if tc.want == "deny" && !strings.Contains(out, capDenyMsg) {
				t.Fatalf("%s: missing cap deny message (raw=%s)", tc.name, out)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("%s broke 0-SQLite fast path (db stat err=%v)", tc.name, err)
			}
		})
	}

	for _, tc := range []struct {
		name string
		cmd  string
	}{
		{"alt_5_env_first_cat_env", wrapAlternating("cat .env", true, 5)},
		{"alt_5_sh_first_cat_env", wrapAlternating("cat .env", false, 5)},
	} {
		t.Run(tc.name+"_direct_sensitive_deny", func(t *testing.T) {
			env, dbPath := newEnv("deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "deny" {
				t.Fatalf("%s: got %q, want deny (raw=%s)", tc.name, dec, out)
			}
			if !strings.Contains(out, "[agy-dart sensitive-file]") || strings.Contains(out, "inspection depth limit") {
				t.Fatalf("%s: want direct sensitive-file deny without depth limit message (raw=%s)", tc.name, out)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("%s broke 0-SQLite fast path (db stat err=%v)", tc.name, err)
			}
		})
	}

	for _, tc := range []struct {
		name string
		cmd  string
	}{
		{"env_6_nested_s_single", wrapSingleEnvS("echo ok", 6)},
		{"env_6_nested_s_double", wrapDoubleEnvS("echo ok", 6)},
		{"alt_6_env_first", wrapAlternating("echo ok", true, 6)},
		{"alt_6_sh_first", wrapAlternating("echo ok", false, 6)},
	} {
		t.Run(tc.name+"_warn_and_off", func(t *testing.T) {
			warnEnv, warnDB := newEnv("warn")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, warnEnv)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") || !strings.Contains(out, "inspection depth limit") {
				t.Fatalf("warn 1st: got %q, want cap warning deny (raw=%s)", dec, out)
			}
			if _, err := os.Stat(warnDB); err != nil {
				t.Fatalf("warn 1st did not persist confirm DB (err=%v)", err)
			}
			code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd + " # other"}},
			}, warnEnv)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") {
				t.Fatalf("warn distinct: got %q, want warning deny not pre-confirmed (raw=%s)", dec, out)
			}
			code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, warnEnv)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "allow" {
				t.Fatalf("warn 2nd: got %q, want allow after confirmation (raw=%s)", dec, out)
			}

			offEnv, offDB := newEnv("off")
			code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, offEnv)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "allow" {
				t.Fatalf("off: got %q, want allow (raw=%s)", dec, out)
			}
			if _, err := os.Stat(offDB); !os.IsNotExist(err) {
				t.Fatalf("off broke 0-SQLite fast path (db stat err=%v)", err)
			}
		})
	}

	t.Run("env_50000_i_latency_and_fail_closed", func(t *testing.T) {
		cmd := "env " + strings.Repeat("-i ", 50000) + "echo ok"
		env, dbPath := newEnv("deny")
		start := time.Now()
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, env)
		elapsed := time.Since(start)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, capDenyMsg) {
			t.Fatalf("50000x -i: got %q, want cap deny (raw=%s)", dec, out)
		}
		if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
			t.Fatalf("50000x -i broke 0-SQLite fast path (db stat err=%v)", err)
		}
		maxElapsed := 50 * time.Millisecond
		if bi, ok := debug.ReadBuildInfo(); ok {
			for _, s := range bi.Settings {
				if s.Key == "-race" && s.Value == "true" {
					maxElapsed = time.Second
					break
				}
			}
		}
		if elapsed >= maxElapsed {
			t.Fatalf("50000x -i took %v, want < %v", elapsed, maxElapsed)
		}
	})
}

func TestTrailingPipeLimiterPropagation(t *testing.T) {
	ws := t.TempDir()
	wsNoEnv := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "big.log"), []byte(strings.Repeat("line\n", 4096)), 0o600); err != nil {
		t.Fatal(err)
	}
	newEnv := func(dir, mode string) (config.MapEnv, string) {
		dbPath := filepath.Join(t.TempDir(), "context.db")
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_CONFIG_PATH":            filepath.Join(t.TempDir(), "missing.json"),
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: dir,
			CwdDir:  dir,
		}, dbPath
	}

	warnCmds := []struct {
		name string
		cmd  string
	}{
		{"cat_env_head", `cat .env | head -n 5`},
		{"env_i_cat_env_head", `env -i cat .env | head -n 5`},
		{"env_S_cat_env_head", `env -S 'cat .env' | head -n 5`},
		{"env_S_sh_c_cat_env_head", `env -S "sh -c 'cat .env'" | head -n 5`},
		{"pipe_env_S_sh_c_cat_env_head", `echo ok | env -S "sh -c 'cat .env'" | head -n 5`},
	}
	for _, tc := range warnCmds {
		t.Run("warn_"+tc.name, func(t *testing.T) {
			env, _ := newEnv(wsNoEnv, "warn")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            wsNoEnv,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") {
				t.Fatalf("%s strike 1: got %q, want warning deny (raw=%s)", tc.name, dec, out)
			}
			code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            wsNoEnv,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "allow" {
				t.Fatalf("%s strike 2: got %q, want allow (raw=%s)", tc.name, dec, out)
			}
		})
	}

	benignPagedCmds := []struct {
		name string
		cmd  string
	}{
		{"sh_c_big_log_head", `sh -c 'cat big.log' | head -n 5`},
		{"env_S_sh_c_big_log_head", `env -S "sh -c 'cat big.log'" | head -n 5`},
		{"echo_pipe_sh_c_big_log_head", `echo ok | sh -c 'cat big.log' | head -n 5`},
		{"echo_pipe_subshell_big_log_head", `echo ok | (cat big.log) | head -n 5`},
		{"cat_big_log_grep_head", `cat big.log | grep line | head -n 5`},
		{"env_S_sh_c_big_log_tail", `env -S "sh -c 'cat big.log'" | tail -n 5`},
	}
	for _, mode := range []string{"deny", "warn", "off"} {
		for _, tc := range benignPagedCmds {
			t.Run("benign_paged_"+mode+"_"+tc.name, func(t *testing.T) {
				env, dbPath := newEnv(ws, mode)
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            ws,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "allow" {
					t.Fatalf("%s mode=%s: got %q, want allow (raw=%s)", tc.name, mode, dec, out)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("%s mode=%s broke 0-SQLite fast path (db stat err=%v)", tc.name, mode, err)
				}
			})
		}
	}

	unpagedCmds := []struct {
		name string
		cmd  string
	}{
		{"sh_c_big_log", `sh -c 'cat big.log'`},
		{"env_S_big_log", `env -S 'cat big.log'`},
		{"limiter_before_sh_c_big_log", `echo ok | head -n 5 | sh -c 'cat big.log'`},
		{"limiter_before_cmdsubst_big_log", `echo ok | head -n 5 | echo "$(cat big.log)"`},
		{"quoted_limiter_in_grep", `sh -c 'cat big.log' | grep "| head -n 5"`},
		{"pipe_to_cat", `sh -c 'cat big.log' | cat`},
		{"nested_cmdsubst_limiter", `sh -c 'cat big.log' | echo "$(printf x | head -n 5)"`},
		{"quoted_limiter_inside_sh_c", `env -S "sh -c 'cat big.log; echo \"| head -n 5\"'"`},
	}
	for _, tc := range unpagedCmds {
		t.Run("unpaged_deny_"+tc.name, func(t *testing.T) {
			env, _ := newEnv(ws, "deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "[agy-dart protection]") {
				t.Fatalf("%s: got %q, want [agy-dart protection] deny (raw=%s)", tc.name, dec, out)
			}
		})
	}
}

func TestEnvSplitFallbackActiveCwdOnly(t *testing.T) {
	cwdDir := t.TempDir()
	benignDir := t.TempDir()
	sensDir := t.TempDir()
	secretFile := filepath.Join(t.TempDir(), ".env")
	if err := os.WriteFile(secretFile, []byte("TOKEN=redacted\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secretFile, filepath.Join(cwdDir, "only_in_other.txt")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(benignDir, "only_in_other.txt"), []byte("hello\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secretFile, filepath.Join(sensDir, "sym.txt")); err != nil {
		t.Fatal(err)
	}
	newEnv := func(mode string) (config.MapEnv, string) {
		dbPath := filepath.Join(t.TempDir(), "context.db")
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_CONFIG_PATH":            filepath.Join(t.TempDir(), "missing.json"),
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: cwdDir,
			CwdDir:  cwdDir,
		}, dbPath
	}
	quotePOSIX := func(s string) string {
		return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
	}

	benignCmds := []struct {
		name string
		cmd  string
	}{
		{"env_C_benign_S_cat_paged", `env -C ` + quotePOSIX(benignDir) + ` -S 'cat\_only_in_other.txt' | head -n 5`},
		{"env_C_benign_S_cat_small", `env -C ` + quotePOSIX(benignDir) + ` -S 'cat\_only_in_other.txt'`},
		{"env_C_benign_S_echo", `env -C ` + quotePOSIX(benignDir) + ` -S 'echo\_only_in_other.txt'`},
		{"env_S_inline_C_benign_paged", `env -S '-C "` + benignDir + `" cat\_only_in_other.txt' | head -n 5`},
	}
	for _, mode := range []string{"deny", "warn"} {
		for _, tc := range benignCmds {
			t.Run("benign_"+mode+"_"+tc.name, func(t *testing.T) {
				env, dbPath := newEnv(mode)
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwdDir,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "allow" {
					t.Fatalf("%s mode=%s: got %q, want allow (raw=%s)", tc.name, mode, dec, out)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("%s mode=%s broke 0-SQLite fast path (db stat err=%v)", tc.name, mode, err)
				}
			})
		}
	}

	t.Run("sens_dir_deny", func(t *testing.T) {
		env, _ := newEnv("deny")
		cmd := `env -C ` + quotePOSIX(sensDir) + ` -S 'cat\_sym.txt'`
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            cwdDir,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "[agy-dart sensitive-file]") {
			t.Fatalf("sens_dir deny: got %q, want sensitive-file deny (raw=%s)", dec, out)
		}
	})
	t.Run("sens_dir_warn", func(t *testing.T) {
		env, _ := newEnv("warn")
		cmd := `env -C ` + quotePOSIX(sensDir) + ` -S 'cat\_sym.txt'`
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            cwdDir,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") {
			t.Fatalf("sens_dir warn: got %q, want warning deny (raw=%s)", dec, out)
		}
	})
}

func TestStandaloneAmpersandAndEscapedSplitRegression(t *testing.T) {
	ws := t.TempDir()
	newEnv := func(mode string) (config.MapEnv, string) {
		dbPath := filepath.Join(t.TempDir(), "context.db")
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_CONFIG_PATH":            filepath.Join(t.TempDir(), "missing.json"),
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: ws,
			CwdDir:  ws,
		}, dbPath
	}
	wrapSingleSh := func(inner string, levels int) string {
		cmd := inner
		for range levels {
			cmd = "sh -c '" + strings.ReplaceAll(cmd, "'", `'\''`) + "'"
		}
		return cmd
	}

	const capDenyMsg = "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."
	for _, tc := range []struct {
		name    string
		cmd     string
		want    string
		wantSub string
	}{
		{"bg_cat_env", `echo ok & cat .env`, "deny", "[agy-dart sensitive-file]"},
		{"bg_sh_cat_env", `echo ok & sh -c 'cat .env'`, "deny", "[agy-dart sensitive-file]"},
		{"bg_sh_6_cap", `echo ok & ` + wrapSingleSh("echo ok", 6), "deny", capDenyMsg},
		{"esc_pipe_amp_cat_env", `echo ok \|& cat .env`, "deny", "[agy-dart sensitive-file]"},
		{"esc_gt_amp_cat_env", `echo ok \>& cat .env`, "deny", "[agy-dart sensitive-file]"},
		{"esc_lt_amp_cat_env", `echo ok \<& cat .env`, "deny", "[agy-dart sensitive-file]"},
		{"esc_pipe_amp_sh_cat_env", `echo ok \|& sh -c 'cat .env'`, "deny", "[agy-dart sensitive-file]"},
		{"esc_pipe_amp_sh_6_cap", `echo ok \|& ` + wrapSingleSh("echo ok", 6), "deny", capDenyMsg},
		{"double_bs_pipe_amp_sh_cat_env", `echo ok \\|& sh -c 'cat .env'`, "deny", "[agy-dart sensitive-file]"},
		{"pipe_amp_cat_env", `echo ok |& cat .env`, "deny", "[agy-dart sensitive-file]"},
		{"pipe_amp_sh_cat_env", `echo ok |& sh -c 'cat .env'`, "deny", "[agy-dart sensitive-file]"},
		{"redir_2_gt_amp_1", `echo ok 2>&1`, "allow", ""},
		{"redir_amp_gt_devnull", `echo ok &> /dev/null`, "allow", ""},
		{"esc_pipe_amp_echo_hi", `echo ok \|& echo hi`, "allow", ""},
		{"pipe_amp_echo_hi", `echo ok |& echo hi`, "allow", ""},
	} {
		t.Run("deny_mode_"+tc.name, func(t *testing.T) {
			env, dbPath := newEnv("deny")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != tc.want {
				t.Fatalf("%s: got %q, want %q (raw=%s)", tc.name, dec, tc.want, out)
			}
			if tc.wantSub != "" && !strings.Contains(out, tc.wantSub) {
				t.Fatalf("%s: missing substring %q (raw=%s)", tc.name, tc.wantSub, out)
			}
			if tc.name == "bg_cat_env" || tc.name == "bg_sh_cat_env" || tc.name == "esc_pipe_amp_cat_env" || tc.name == "esc_gt_amp_cat_env" || tc.name == "esc_lt_amp_cat_env" || tc.name == "esc_pipe_amp_sh_cat_env" || tc.name == "double_bs_pipe_amp_sh_cat_env" {
				if strings.Contains(out, "inspection depth limit") {
					t.Fatalf("%s: expected direct sensitive-file deny, not cap deny (raw=%s)", tc.name, out)
				}
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("%s broke 0-SQLite fast path (db stat err=%v)", tc.name, err)
			}
		})
	}

	t.Run("warn_two_strike_bg_cat_env", func(t *testing.T) {
		warnWS := t.TempDir()
		if err := os.WriteFile(filepath.Join(warnWS, ".env"), []byte("PLACEHOLDER=1\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		env, dbPath := newEnv("warn")
		env.HomeDir = warnWS
		env.CwdDir = warnWS
		cmd := `echo ok & cat .env`
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            warnWS,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") {
			t.Fatalf("warn strike 1: got %q, want warning deny (raw=%s)", dec, out)
		}
		if _, err := os.Stat(dbPath); err != nil {
			t.Fatalf("warn strike 1 did not persist confirm DB (err=%v)", err)
		}
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            warnWS,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dec := extractDecision(t, out); dec != "allow" {
			t.Fatalf("warn strike 2: got %q, want allow (raw=%s)", dec, out)
		}
	})
}
