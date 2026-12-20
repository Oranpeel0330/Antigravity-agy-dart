package hooks

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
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
		for _, mode := range []string{"deny", "warn"} {
			env, dbPath := newEnv(mode)
			env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
			cmd := `env ` + manyI + `-C ` + chdirDir + ` echo ok`
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignCwd,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if dec := extractDecision(t, out); dec != "allow" {
				t.Errorf("capped env benign mode=%s: got %q, want allow (raw=%s)", mode, dec, out)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Errorf("capped env benign mode=%s broke 0-SQLite fast path (db stat err=%v)", mode, err)
			}
		}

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
		}
		assertTwoStrikeWarnSub := func(st *testing.T, cwd, warnCmd string) {
			st.Helper()
			env, dbPath := newEnv("warn")
			code, out, errStr := runHookJSON(st, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            cwd,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": warnCmd}},
			}, env)
			assertSingleJSONLineZeroStderr(st, code, out, errStr)
			if dec := extractDecision(st, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") {
				st.Errorf("warn cmd 1st %q: got %q, want sensitive-file warning deny (raw=%s)", warnCmd, dec, out)
			}
			if _, err := os.Stat(dbPath); err != nil {
				st.Errorf("warn cmd 1st %q did not persist confirm DB (err=%v)", warnCmd, err)
			}

			diffCmd := warnCmd + " # other"
			code, out, errStr = runHookJSON(st, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            cwd,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": diffCmd}},
			}, env)
			assertSingleJSONLineZeroStderr(st, code, out, errStr)
			if dec := extractDecision(st, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") {
				st.Errorf("warn distinct cmd %q: got %q, want warning deny not pre-confirmed (raw=%s)", diffCmd, dec, out)
			}

			code, out, errStr = runHookJSON(st, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            cwd,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": warnCmd}},
			}, env)
			assertSingleJSONLineZeroStderr(st, code, out, errStr)
			if dec := extractDecision(st, out); dec != "allow" {
				st.Errorf("warn cmd 2nd %q: got %q, want allow after confirmation (raw=%s)", warnCmd, dec, out)
			}
		}
		for _, tc := range deepFallbackDenyCmds {
			t.Run("deep_deny_"+tc.name, func(t *testing.T) {
				env, _ := newEnv("deny")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            benignCwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "[agy-dart sensitive-file]") {
					t.Errorf("%s: got %q, want sensitive-file deny (raw=%s)", tc.name, dec, out)
				}
			})
			t.Run("deep_warn_"+tc.name, func(t *testing.T) {
				assertTwoStrikeWarnSub(t, benignCwd, tc.cmd)
			})
		}

		dirA := t.TempDir()
		dirB := t.TempDir()
		if err := os.Symlink(chdirEnvFile, filepath.Join(dirA, "benign.txt")); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dirB, "benign.txt"), []byte("hello\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		deepBenignCmds := []struct {
			name string
			cmd  string
		}{
			{"nested_env_S_symdir_echo", `env ` + manyI + `-S 'env -S "-C ` + chdirDir + ` echo ok"'`},
			{"nested_sh_c_7x_symdir_echo", wrapSingleSh(`env -C `+quotePOSIX(chdirDir)+` echo ok`, 7)},
			{"nested_sh_c_10x_symdir_echo", wrapSingleSh(`env -C `+quotePOSIX(chdirDir)+` echo ok`, 10)},
			{"uncapped_last_wins_env_S", `env -C ` + quotePOSIX(dirA) + ` -C ` + quotePOSIX(dirB) + ` -S 'cat\_benign.txt'`},
			{"uncapped_last_wins_sh_c", `env -C ` + quotePOSIX(dirA) + ` -C ` + quotePOSIX(dirB) + ` sh -c 'cat benign.txt'`},
			{"large_100kb_dummy_tokens_echo", `env ` + manyI + strings.Repeat("tok ", 25000) + `echo ok`},
		}
		for _, mode := range []string{"deny", "warn"} {
			for _, tc := range deepBenignCmds {
				t.Run("deep_benign_"+mode+"_"+tc.name, func(t *testing.T) {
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
			name       string
			cmd        string
			wantBudget bool
		}{
			{"k16_env_S_u_sym_cat", `env ` + manyI + `-S 'env -S "` + uDecoys(16) + ` -C ` + chdirDir + ` cat sym.txt"'`, false},
			{"k20_env_S_u_sym_cat", `env ` + manyI + `-S 'env -S "` + uDecoys(20) + ` -C ` + chdirDir + ` cat sym.txt"'`, false},
			{"k16_env_S_true_sym_cat", `env ` + manyI + `-S 'env -S "` + trueDecoys(16) + `; env -C ` + chdirDir + ` cat sym.txt"'`, false},
			{"k20_env_S_true_sym_cat", `env ` + manyI + `-S 'env -S "` + trueDecoys(20) + `; env -C ` + chdirDir + ` cat sym.txt"'`, false},
			{"k16_env_S_u_sym_echo", `env ` + manyI + `-S 'env -S "` + uDecoys(16) + ` -C ` + chdirDir + ` echo ok"'`, true},
			{"k20_env_S_u_echo", `env ` + manyI + `-S 'env -S "` + uDecoys(20) + ` echo ok"'`, true},
			{"k16_sh_c_7x_true_sym_cat", wrapSingleSh(trueDecoys(16)+`; env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 7), true},
			{"k20_sh_c_7x_true_sym_cat", wrapSingleSh(trueDecoys(20)+`; env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 7), true},
			{"k16_sh_c_10x_true_sym_cat", wrapSingleSh(trueDecoys(16)+`; env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 10), true},
			{"k20_sh_c_10x_true_sym_cat", wrapSingleSh(trueDecoys(20)+`; env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 10), true},
			{"tok1025_env_S_sym_cat", `env ` + manyI + `-S 'env -S "` + tok1025 + ` -C ` + chdirDir + ` cat sym.txt"'`, false},
			{"tok1025_env_S_echo", `env ` + manyI + `-S 'env -S "` + tok1025 + ` echo ok"'`, true},
			{"tok1025_sh_c_10x_sym_cat", wrapSingleSh(tok1025+`; env -C `+quotePOSIX(chdirDir)+` cat sym.txt`, 10), true},
		}
		for _, tc := range capSatCases {
			t.Run("cap_sat_deny_"+tc.name, func(t *testing.T) {
				env, dbPath := newEnv("deny")
				env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            satCwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				dec := extractDecision(t, out)
				if dec != "deny" || !strings.Contains(out, "[agy-dart sensitive-file]") {
					t.Errorf("%s deny: got %q, want sensitive-file deny (raw=%s)", tc.name, dec, out)
				}
				if tc.wantBudget && !strings.Contains(out, "fallback directory/candidate inspection limit") {
					t.Errorf("%s deny: expected fallback budget limit reason (raw=%s)", tc.name, out)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Errorf("%s deny broke 0-SQLite fast path (db stat err=%v)", tc.name, err)
				}
			})
			t.Run("cap_sat_warn_"+tc.name, func(t *testing.T) {
				env, dbPath := newEnv("warn")
				env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            satCwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") || !strings.Contains(out, "Re-run the exact same command to confirm.") {
					t.Errorf("%s warn call 1: got %q, want warning deny (raw=%s)", tc.name, dec, out)
				}
				if tc.wantBudget && !strings.Contains(out, "fallback directory/candidate inspection limit") {
					t.Errorf("%s warn call 1: expected fallback budget limit reason (raw=%s)", tc.name, out)
				}
				if _, err := os.Stat(dbPath); err != nil {
					t.Errorf("%s warn call 1 did not persist confirm DB (err=%v)", tc.name, err)
				}
				diffCmd := tc.cmd + " # other"
				code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            satCwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": diffCmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "deny" || !strings.Contains(out, "Sensitive file guard warning") {
					t.Errorf("%s warn distinct: got %q, want warning deny (raw=%s)", tc.name, dec, out)
				}
				code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            satCwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "allow" {
					t.Errorf("%s warn call 2: got %q, want allow (raw=%s)", tc.name, dec, out)
				}
			})
			t.Run("cap_sat_off_"+tc.name, func(t *testing.T) {
				env, dbPath := newEnv("off")
				env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            satCwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, env)
				assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if dec := extractDecision(t, out); dec != "allow" {
					t.Errorf("%s off: got %q, want allow (raw=%s)", tc.name, dec, out)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Errorf("%s off broke 0-SQLite fast path (db stat err=%v)", tc.name, err)
				}
			})
		}

		dup16 := strings.Join(decoyNames[:16], " ") + " " + strings.Join(decoyNames[:16], " ")
		capSatBenign := []struct {
			name string
			cmd  string
		}{
			{"uncapped_echo_d00_d19", "echo " + strings.Join(decoyNames, " ")},
			{"capped_env_symdir_echo_ok", `env ` + manyI + `-C ` + chdirDir + ` echo ok`},
			{"nested_sh_c_10x_echo_ok", wrapSingleSh("echo ok", 10)},
			{"capped_100kb_repeated_tok_echo", `env ` + manyI + strings.Repeat("tok ", 25000) + `echo ok`},
			{"capped_16_existing_dirs_with_dups", `env ` + manyI + `echo ` + dup16},
		}
		for _, mode := range []string{"deny", "warn"} {
			for _, tc := range capSatBenign {
				t.Run("cap_sat_benign_"+mode+"_"+tc.name, func(t *testing.T) {
					env, dbPath := newEnv(mode)
					env.Vars["AGY_DART_DISABLE_STALL_WATCHDOG"] = "1"
					code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
						"conversationId": "c1",
						"cwd":            satCwd,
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
	}
}

func TestFallbackBudgetOverflowBoundaries(t *testing.T) {
	exact1024 := make([]string, maxFallbackDirCandidates)
	for i := range exact1024 {
		exact1024[i] = fmt.Sprintf("cand%04d", i)
	}
	withDups := strings.Join(exact1024, " ") + " . / \\ " + exact1024[0] + " " + exact1024[1023]
	got, truncated := extractSensitiveFallbackCandidatesBounded(maxFallbackDirCandidates, withDups)
	if truncated || len(got) != maxFallbackDirCandidates {
		t.Fatalf("exact 1024 with dups: got len=%d truncated=%v, want len=%d truncated=false", len(got), truncated, maxFallbackDirCandidates)
	}

	with1025 := strings.Join(exact1024, " ") + " cand1024"
	got, truncated = extractSensitiveFallbackCandidatesBounded(maxFallbackDirCandidates, with1025)
	if !truncated || len(got) != maxFallbackDirCandidates {
		t.Fatalf("1025 unique: got len=%d truncated=%v, want len=%d truncated=true", len(got), truncated, maxFallbackDirCandidates)
	}

	got, truncated = extractSensitiveFallbackCandidatesBounded(0, with1025)
	if truncated || len(got) != maxFallbackDirCandidates+1 {
		t.Fatalf("unbounded 1025: got len=%d truncated=%v, want len=%d truncated=false", len(got), truncated, maxFallbackDirCandidates+1)
	}

	rt := &Runtime{Config: config.Snapshot{SensitiveFileGuard: "deny"}}
	quotedOverflow := strings.Join(exact1024[:maxFallbackDirCandidates-2], " ") + " 'alpha beta'"
	_, exceeded := collectFallbackExistingDirs(rt, t.TempDir(), "", quotedOverflow)
	if !exceeded {
		t.Fatalf("quoted dir span pushing dirCands to 1025 did not set budgetExceeded")
	}

	ws := t.TempDir()
	names := make([]string, maxFallbackExistingDirs+1)
	for i := range names {
		names[i] = fmt.Sprintf("dir%02d", i)
		if err := os.MkdirAll(filepath.Join(ws, names[i]), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	dup16 := strings.Join(names[:maxFallbackExistingDirs], " ") + " " + strings.Join(names[:maxFallbackExistingDirs], " ")
	dirs, exceeded := collectFallbackExistingDirs(rt, ws, ws, dup16)
	if exceeded || len(dirs) != maxFallbackExistingDirs {
		t.Fatalf("16 existing dirs with duplicates: got len=%d exceeded=%v, want len=%d exceeded=false", len(dirs), exceeded, maxFallbackExistingDirs)
	}
	overflow17 := dup16 + " " + names[maxFallbackExistingDirs]
	dirs, exceeded = collectFallbackExistingDirs(rt, ws, ws, overflow17)
	if !exceeded || len(dirs) != maxFallbackExistingDirs {
		t.Fatalf("17th existing dir after duplicates: got len=%d exceeded=%v, want len=%d exceeded=true", len(dirs), exceeded, maxFallbackExistingDirs)
	}
}
