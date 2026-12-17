package hooks

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"agy-dart/internal/clifilter"
	"agy-dart/internal/config"
	"agy-dart/internal/diag"
	"agy-dart/internal/edit"
	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/notify"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/proc"
	"agy-dart/internal/store"
	"agy-dart/internal/transcript"
)

func runHookJSON(t *testing.T, ev Event, payload any, env config.MapEnv) (int, string, string) {
	t.Helper()
	var raw []byte
	switch v := payload.(type) {
	case string:
		raw = []byte(v)
	case []byte:
		raw = v
	default:
		var err error
		raw, err = json.Marshal(v)
		if err != nil {
			t.Fatalf("marshal payload: %v", err)
		}
	}
	var out, errBuf bytes.Buffer
	code := Run(ev, proc.Stdio{
		In:  bytes.NewReader(raw),
		Out: &out,
		Err: &errBuf,
	}, env)
	return code, out.String(), errBuf.String()
}

func assertSingleJSONLineZeroStderr(t *testing.T, code int, out, errStr string) map[string]any {
	t.Helper()
	if code != 0 {
		t.Fatalf("expected exit 0, got %d", code)
	}
	if errStr != "" {
		t.Fatalf("expected 0-byte stderr, got %q", errStr)
	}
	lines := strings.Split(strings.TrimSuffix(out, "\n"), "\n")
	if len(lines) != 1 || lines[0] == "" {
		t.Fatalf("expected exact 1 JSON line on stdout, got %q", out)
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(lines[0]), &m); err != nil {
		t.Fatalf("stdout is not valid JSON (%q): %v", lines[0], err)
	}
	return m
}

func TestZeroSQLiteFastPaths(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                          dbPath,
			"AGY_DART_SENSITIVE_FILE_GUARD":             "off",
			"AGY_DART_IDLE_WAKEUP_GUARD":                "off",
			"AGY_DART_DISABLE_CACHE_WATCH":              "1",
			"AGY_DART_DISABLE_STALL_WATCHDOG":           "1",
			"AGY_DART_DISABLE_TTL_DESKTOP_NOTIFY":       "1",
			"AGY_DART_DISABLE_TTL_KEEPALIVE":            "1",
			"AGY_DART_DISABLE_QUOTA_WATCH":              "1",
			"AGY_DART_DISABLE_POST_COMPACT_AUTO_INJECT": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	code, out, errStr := runHookJSON(t, Stop, map[string]any{"conversationId": "c1"}, env)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if m["decision"] != "allow" {
		t.Fatalf("Stop expected allow, got %v", m)
	}
	if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
		t.Fatalf("Stop created DB unexpectedly")
	}

	agentsFile := filepath.Join(tmp, "AGENTS.md")
	_ = os.WriteFile(agentsFile, []byte("# rules\n"), 0o644)
	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c1",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "read_file",
			"args": map[string]any{"Path": agentsFile},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if m["decision"] != "allow" {
		t.Fatalf("PreToolUse AGENTS.md expected allow, got %v", m)
	}
	if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
		t.Fatalf("PreToolUse AGENTS.md created DB unexpectedly")
	}

	binFile := filepath.Join(tmp, "data.bin")
	_ = os.WriteFile(binFile, []byte{0x00, 0x01, 0x02, 0x03}, 0o644)
	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c1",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "read_file",
			"args": map[string]any{"Path": binFile},
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
		t.Fatalf("PreToolUse binary created DB unexpectedly")
	}

	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c1",
		"toolCall":       map[string]any{"name": "list_dir", "args": map[string]any{"Path": tmp}},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
		t.Fatalf("PreToolUse unmanaged tool created DB unexpectedly")
	}

	code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": "c1",
		"toolCall":       map[string]any{"name": "read_file", "args": map[string]any{"Path": agentsFile}},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
		t.Fatalf("PostToolUse benign read created DB unexpectedly")
	}

	code, out, errStr = runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "c1",
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
		t.Fatalf("PreInvocation guardOnly created DB unexpectedly")
	}
}

func TestPreToolUseSensitiveGuardDedupDiffSizeDaemonCLIAndClaude(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                             dbPath,
			"AGY_DART_SENSITIVE_FILE_GUARD":                "deny",
			"AGY_DART_READ_DEDUP":                          "1",
			"AGY_DART_READ_DEDUP_MIN_BYTES":                "10",
			"AGY_DART_ENABLE_DIFF_READ":                    "1",
			"AGY_DART_MAX_READ_BYTES":                      "500",
			"AGY_DART_CLI_FILTER":                          "1",
			"AGY_DART_DISABLE_STALL_WATCHDOG":              "1",
			"AGY_DART_DAEMON_AUTO_PROMOTE_MIN_TIMEOUT_SEC": "30",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	envFile := filepath.Join(tmp, ".env")
	_ = os.WriteFile(envFile, []byte("SECRET=123\n"), 0o600)
	code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-sens",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "read_file",
			"args": map[string]any{"Path": envFile},
		},
	}, env)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if m["decision"] != "deny" {
		t.Fatalf("expected deny on .env, got %v", m)
	}

	srcFile := filepath.Join(tmp, "main.go")
	baseSrc := "package main\n\nfunc f1() int { return 1 }\nfunc f2() int { return 2 }\nfunc f3() int { return 3 }\nfunc f4() int { return 4 }\nfunc f5() int { return 5 }\nfunc f6() int { return 6 }\nfunc f7() int { return 7 }\nfunc f8() int { return 8 }\nfunc f9() int { return 9 }\nfunc f10() int { return 10 }\nfunc f11() int { return 11 }\nfunc f12() int { return 12 }\nfunc main() { println(\"hello world\") }\n"
	_ = os.WriteFile(srcFile, []byte(baseSrc), 0o644)
	readPayload := map[string]any{
		"conversationId": "c-dedup",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "read_file",
			"args": map[string]any{"Path": srcFile},
		},
	}
	code, out, errStr = runHookJSON(t, PreToolUse, readPayload, env)
	if m := assertSingleJSONLineZeroStderr(t, code, out, errStr); m["decision"] != "allow" {
		t.Fatalf("1st read expected allow, got %v", m)
	}
	code, out, errStr = runHookJSON(t, PreToolUse, readPayload, env)
	if m := assertSingleJSONLineZeroStderr(t, code, out, errStr); m["decision"] != "deny" {
		t.Fatalf("2nd read expected deny, got %v", m)
	}
	code, out, errStr = runHookJSON(t, PreToolUse, readPayload, env)
	if m := assertSingleJSONLineZeroStderr(t, code, out, errStr); m["decision"] != "allow" {
		t.Fatalf("3rd read expected bypass allow, got %v", m)
	}

	updatedSrc := strings.Replace(baseSrc, "hello world", "hello updated", 1)
	_ = os.WriteFile(srcFile, []byte(updatedSrc), 0o644)
	future := time.Now().Add(2 * time.Second)
	_ = os.Chtimes(srcFile, future, future)
	code, out, errStr = runHookJSON(t, PreToolUse, readPayload, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if m["decision"] != "deny" || !strings.Contains(m["reason"].(string), "compact unified diff") {
		t.Fatalf("expected unified diff deny, got %v", m)
	}

	bigGo := filepath.Join(tmp, "big.go")
	var bigContent strings.Builder
	bigContent.WriteString("package main\n")
	for i := 0; i < 40; i++ {
		bigContent.WriteString("func HelperFuncName() int { return 42 }\n")
	}
	_ = os.WriteFile(bigGo, []byte(bigContent.String()), 0o644)
	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-size",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "read_file",
			"args": map[string]any{"Path": bigGo},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if m["decision"] != "deny" || !strings.Contains(m["reason"].(string), "Read size guard") || !strings.Contains(m["reason"].(string), "HelperFuncName") {
		t.Fatalf("expected size guard with inline outline, got %v", m)
	}

	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-daemon",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{"CommandLine": "npm run dev", "WaitMsBeforeAsync": 45000},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	ow, _ := m["overwrite"].(map[string]any)
	if ow == nil || ow["WaitMsBeforeAsync"] != float64(500) {
		t.Fatalf("expected WaitMsBeforeAsync=500 overwrite, got %v", m)
	}

	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-cli",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{"CommandLine": "git status"},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	ow, _ = m["overwrite"].(map[string]any)
	if ow == nil || !strings.Contains(ow["CommandLine"].(string), "cli-filter") {
		t.Fatalf("expected cli-filter rewrite, got %v", m)
	}

	for _, alreadyWrapped := range []string{
		`node "hooks/cli-filter.mjs" --rule git-status --b64 Z2l0IHN0YXR1cw==`,
		`"C:\bin\agy-dart.exe" cli-filter --rule git-status --b64 b:Z2l0IHN0YXR1cw`,
	} {
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-cli",
			"cwd":            tmp,
			"toolCall": map[string]any{
				"name": "run_command",
				"args": map[string]any{"CommandLine": alreadyWrapped},
			},
		}, env)
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["overwrite"] != nil {
			t.Fatalf("double-wrap guard failed for %q: %v", alreadyWrapped, m)
		}
	}

	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"hook_event_name": "PreToolUse",
		"session_id":      "claude-1",
		"cwd":             tmp,
		"tool_name":       "Bash",
		"tool_input":      map[string]any{"command": "git status"},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	hso, _ := m["hookSpecificOutput"].(map[string]any)
	if hso == nil || hso["hookEventName"] != "PreToolUse" {
		t.Fatalf("expected Claude hookSpecificOutput, got %v", m)
	}
	if upd, _ := hso["updatedInput"].(map[string]any); upd == nil || !strings.Contains(upd["command"].(string), "cli-filter") {
		t.Fatalf("expected Claude updatedInput.command rewrite, got %v", hso)
	}

	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"hook_event_name": "PreToolUse",
		"session_id":      "claude-1",
		"cwd":             tmp,
		"tool_name":       "Read",
		"tool_input":      map[string]any{"file_path": envFile},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	hso, _ = m["hookSpecificOutput"].(map[string]any)
	if hso == nil || hso["permissionDecision"] != "deny" {
		t.Fatalf("expected Claude permissionDecision=deny, got %v", m)
	}
}

type failCommitAnchorHandler struct{}

func (failCommitAnchorHandler) Gate(_ *Runtime) Step[PreInvocationVerdict] {
	return Continue[PreInvocationVerdict]()
}
func (failCommitAnchorHandler) Fast(_ *Runtime, _ Call) Step[PreInvocationVerdict] {
	return Continue[PreInvocationVerdict]()
}
func (failCommitAnchorHandler) Slow(_ *Runtime, _ Call, _ *store.DB) Outcome[PreInvocationVerdict] {
	return Outcome[PreInvocationVerdict]{
		Verdict: Anchor("[agy-dart post-compact anchor]\n- Redlines: keep tests\nCall ctx_resume({}) if full checkpoint/FTS5 handles are needed."),
		Sealed: func(_ *store.Tx) error {
			panic("simulated panic after Sealed write")
		},
	}
}

func TestPreInvocationTerminateAnchorUIAlertAndSealedSingleEmit(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                   dbPath,
			"AGY_DART_IDLE_WAKEUP_GUARD":         "block",
			"AGY_DART_POST_COMPACT_AUTO_INJECT":  "1",
			"AGY_DART_CACHE_WATCH":               "1",
			"AGY_DART_CACHE_WATCH_INLINE_ALERTS": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	idleTx := filepath.Join(tmp, "idle.jsonl")
	idleSteps := strings.Join([]string{
		`{"type":"USER_INPUT","content":"hello"}`,
		`{"type":"PLANNER_RESPONSE","content":"done"}`,
		`{"type":"SYSTEM_MESSAGE","source":"SYSTEM","content":"[Notice] The conversation has been idle for 14m with background tasks or subagents still running."}`,
	}, "\n") + "\n"
	_ = os.WriteFile(idleTx, []byte(idleSteps), 0o644)

	code, out, errStr := runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "c-idle",
		"transcriptPath": idleTx,
		"stepIdx":        2,
	}, env)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if m["terminationBehavior"] != "terminate" {
		t.Fatalf("expected terminate on idle wakeup, got %v", m)
	}

	// Next non-blocked invocation must clear stale KeyIdleBlockedTurn for that conversation.
	nonIdleTx := filepath.Join(tmp, "non-idle.jsonl")
	_ = os.WriteFile(nonIdleTx, []byte(`{"type":"USER_INPUT","content":"real follow-up"}`+"\n"), 0o644)
	code2, out2, errStr2 := runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "c-idle",
		"transcriptPath": nonIdleTx,
		"stepIdx":        0,
	}, env)
	assertSingleJSONLineZeroStderr(t, code2, out2, errStr2)
	dbCheckAbs, _ := pathutil.Resolve("", dbPath)
	dbCheck, err := store.Open(dbCheckAbs, store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatalf("open dbCheck: %v", err)
	}
	if blocked, ok, _ := store.GetMeta(dbCheck.Q, store.KeyIdleBlockedTurn("c-idle")); ok && blocked == "1" {
		_ = dbCheck.Close()
		t.Fatalf("expected subsequent non-blocked PreInvocation to clear KeyIdleBlockedTurn")
	}
	_ = dbCheck.Close()

	dbAbs, _ := pathutil.Resolve("", dbPath)
	db, err := store.Open(dbAbs, store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	_, _ = db.RecordModifiedFile("c-compact", []string{"foo.go"}, tmp, "edit_file")
	_ = db.Close()

	compactTx := filepath.Join(tmp, "compact.jsonl")
	compactSteps := strings.Join([]string{
		`{"type":"CORTEX_STEP_TYPE_USER_INPUT","metadata":{"createdAt":"2026-01-01T00:00:00Z"},"userInput":{"items":[{"text":"never skip tests"}]}}`,
		`{"type":"CORTEX_STEP_TYPE_CHECKPOINT","metadata":{"createdAt":"2026-01-01T00:05:00Z"},"checkpoint":{"compaction":true,"prevContextTokens":150000,"currContextTokens":20000}}`,
	}, "\n") + "\n"
	_ = os.WriteFile(compactTx, []byte(compactSteps), 0o644)

	code, out, errStr = runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "c-compact",
		"transcriptPath": compactTx,
		"invocationNum":  0,
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	steps, _ := m["injectSteps"].([]any)
	if len(steps) != 1 {
		t.Fatalf("expected 1 injectStep for Anchor, got %v", m)
	}
	sm := steps[0].(map[string]any)["systemMessage"].(map[string]any)
	if _, hasMeta := sm["metadata"]; hasMeta {
		t.Fatalf("Anchor must NOT contain metadata key, got %v", sm)
	}
	if !strings.Contains(sm["systemMessage"].(string), "[agy-dart post-compact anchor]") {
		t.Fatalf("unexpected Anchor text: %v", sm)
	}

	code, out, errStr = runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "c-compact",
		"transcriptPath": compactTx,
		"invocationNum":  0,
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if len(m) != 0 {
		t.Fatalf("expected deduplicated {}, got %v", m)
	}

	code, out, errStr = runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "c-alert",
		"contextTokens":  170000,
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	steps, _ = m["injectSteps"].([]any)
	if len(steps) != 1 {
		t.Fatalf("expected 1 injectStep for UIAlert, got %v", m)
	}
	sm = steps[0].(map[string]any)["systemMessage"].(map[string]any)
	if sm["systemMessage"] != "" {
		t.Fatalf("UIAlert must have empty systemMessage, got %v", sm)
	}
	meta, _ := sm["metadata"].(map[string]any)
	if meta == nil || meta["user_markdown"] == "" {
		t.Fatalf("UIAlert must have metadata.user_markdown, got %v", sm)
	}

	var outBuf, errBuf bytes.Buffer
	code = runHandler(PreInvocation, failCommitAnchorHandler{}, proc.Stdio{
		In:  strings.NewReader(`{"conversationId":"c-panic"}`),
		Out: &outBuf,
		Err: &errBuf,
	}, env, nil)
	assertSingleJSONLineZeroStderr(t, code, outBuf.String(), errBuf.String())
}

func TestPostToolUseReceiptInvalidationAndVerification(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH": dbPath,
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	dbAbs, _ := pathutil.Resolve("", dbPath)
	db, err := store.Open(dbAbs, store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	targetFile := filepath.Join(tmp, "app.go")
	_ = os.WriteFile(targetFile, []byte("package app\n"), 0o644)
	absTarget, _ := pathutil.Resolve("", targetFile)
	_ = db.RecordRead(store.FileRead{
		SessionID: "sess-post",
		FilePath:  string(absTarget),
		StartLine: 1,
		EndLine:   -1,
		ReadTs:    time.Now().UnixMilli(),
	})
	_ = db.Close()

	rec := edit.Receipt{
		Applied: []edit.AppliedFile{{Path: "app.go"}},
	}
	code, out, errStr := runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": "sess-post",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "apply_edits",
			"args": map[string]any{
				"cwd":    tmp,
				"edits":  []any{map[string]any{"path": "app.go"}},
				"verify": "go test ./...",
			},
		},
		"toolResult": map[string]any{
			"output":   rec.Markdown() + "\nVerify [PASS] go test ./...: ok",
			"exitCode": 0,
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	defer func() { _ = db.Close() }()
	cp, err := db.Checkpoint("sess-post")
	if err != nil {
		t.Fatalf("Checkpoint failed: %v", err)
	}
	if cp.ModifiedFileCount == 0 {
		t.Fatalf("expected modified file recorded in checkpoint, got %+v", cp)
	}
	if cp.LastTest == nil || !cp.LastTest.OK {
		t.Fatalf("expected passing LastTest verification, got %+v", cp.LastTest)
	}
}

func TestSessionStartStablePrefixAndSubagentGitOmission(t *testing.T) {
	tmp := t.TempDir()
	_ = os.WriteFile(filepath.Join(tmp, "go.mod"), []byte("module example.com/demo\n"), 0o644)

	envStable := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":            filepath.Join(tmp, "context.db"),
			"AGY_DART_STABLE_PREFIX_ONLY": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	code, out, errStr := runHookJSON(t, SessionStart, map[string]any{
		"conversationId": "c-ss",
		"cwd":            tmp,
	}, envStable)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	steps, _ := m["injectSteps"].([]any)
	if len(steps) != 1 {
		t.Fatalf("expected 1 injectStep, got %v", m)
	}
	msg := steps[0].(map[string]any)["systemMessage"].(map[string]any)["systemMessage"].(string)
	if strings.Contains(msg, "Git: branch") || strings.Contains(msg, "Working tree:") {
		t.Fatalf("stablePrefixOnly should omit git lines, got %q", msg)
	}

	envSub := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH": filepath.Join(tmp, "context.db"),
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}
	code, out, errStr = runHookJSON(t, SessionStart, map[string]any{
		"hook_event_name": "SessionStart",
		"conversationId":  "c-sub",
		"subagent":        true,
		"cwd":             tmp,
	}, envSub)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	hso, _ := m["hookSpecificOutput"].(map[string]any)
	if hso == nil || hso["hookEventName"] != "SessionStart" {
		t.Fatalf("expected Claude SessionStart hookSpecificOutput, got %v", m)
	}
	if strings.Contains(hso["additionalContext"].(string), "Git: branch") {
		t.Fatalf("subagent should omit git lines, got %q", hso["additionalContext"])
	}
}

func TestPreToolUseShellDumpGuard(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")

	bigLog := filepath.Join(tmp, "big.log")
	_ = os.WriteFile(bigLog, bytes.Repeat([]byte("line of log output\n"), 1200), 0o644) // >16KB

	agentsMD := filepath.Join(tmp, "AGENTS.md")
	_ = os.WriteFile(agentsMD, bytes.Repeat([]byte("# rule line\n"), 2000), 0o644) // >16KB, exempt

	envFile := filepath.Join(tmp, ".env")
	_ = os.WriteFile(envFile, []byte("API_KEY=secret\n"), 0o644)

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                    dbPath,
			"AGY_DART_SENSITIVE_FILE_GUARD":       "deny",
			"AGY_DART_DISABLE_STALL_WATCHDOG":     "1",
			"AGY_DART_DISABLE_CLI_FILTER":         "1",
			"AGY_DART_DISABLE_TTL_DESKTOP_NOTIFY": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	runCmd := func(cmdLine string) map[string]any {
		t.Helper()
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-dump",
			"cwd":            tmp,
			"toolCall": map[string]any{
				"name": "run_command",
				"args": map[string]any{"CommandLine": cmdLine},
			},
		}, env)
		return assertSingleJSONLineZeroStderr(t, code, out, errStr)
	}

	if m := runCmd("cat big.log"); m["decision"] != "deny" || !strings.Contains(m["reason"].(string), "[agy-dart protection]") {
		t.Fatalf("cat big.log expected protection deny, got %v", m)
	}
	if m := runCmd("Get-Content big.log"); m["decision"] != "deny" || !strings.Contains(m["reason"].(string), "[agy-dart protection]") {
		t.Fatalf("Get-Content big.log expected protection deny, got %v", m)
	}
	if m := runCmd("cat *.log"); m["decision"] != "deny" || !strings.Contains(m["reason"].(string), "Wildcard file dump") {
		t.Fatalf("cat *.log expected wildcard deny, got %v", m)
	}
	if m := runCmd("cat .env"); m["decision"] != "deny" || !strings.Contains(m["reason"].(string), "[agy-dart sensitive-file]") {
		t.Fatalf("cat .env expected sensitive-file deny, got %v", m)
	}
	if m := runCmd("cat big.log | head -n 50"); m["decision"] != "allow" {
		t.Fatalf("cat big.log | head -n 50 expected allow, got %v", m)
	}
	if m := runCmd("Get-Content big.log -Head 20"); m["decision"] != "allow" {
		t.Fatalf("Get-Content big.log -Head 20 expected allow, got %v", m)
	}
	if m := runCmd("cat AGENTS.md"); m["decision"] != "allow" {
		t.Fatalf("cat AGENTS.md expected allow, got %v", m)
	}
	if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
		t.Fatalf("0-SQLite fast path should not create DB during shell dump checks")
	}

	// Verify Slow path also enforces shell dump deny when DB exists and StallWatchdog is enabled.
	dbAbs, _ := pathutil.Resolve("", dbPath)
	db, err := store.Open(dbAbs, store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	_ = db.Close()

	envSlow := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":              dbPath,
			"AGY_DART_SENSITIVE_FILE_GUARD": "deny",
			"AGY_DART_STALL_WATCHDOG":       "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}
	code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-dump-slow",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{"CommandLine": "cat big.log"},
		},
	}, envSlow)
	if m := assertSingleJSONLineZeroStderr(t, code, out, errStr); m["decision"] != "deny" {
		t.Fatalf("Slow path cat big.log expected deny, got %v", m)
	}
}

type fakeStopDesktop struct {
	msgs []notify.Message
}

func (f *fakeStopDesktop) Show(_ context.Context, m notify.Message) (bool, error) {
	f.msgs = append(f.msgs, m)
	return false, nil
}

func TestStopSubagentDetectionWatermarkAndMemoryDistill(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	dbAbs, _ := pathutil.Resolve("", dbPath)
	db, err := store.Open(dbAbs, store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}

	// Seed checkpoint for primary session.
	if _, err := db.Q.RecordModifiedFile("conv-prim", []string{"main.go"}, tmp, "write_file"); err != nil {
		t.Fatalf("RecordModifiedFile: %v", err)
	}
	_ = db.Close()

	// Create a subagent transcript and a high-watermark primary transcript.
	subTx := filepath.Join(tmp, "subagent.jsonl")
	_ = os.WriteFile(subTx, []byte(
		`{"type":"USER_INPUT","content":"Act as a subagent and invoke_subagent to finish"}`+"\n"+
			`{"type":"PLANNER_RESPONSE","usage":{"input_tokens":180000,"output_tokens":200}}`+"\n",
	), 0o644)

	primTx := filepath.Join(tmp, "primary.jsonl")
	_ = os.WriteFile(primTx, []byte(
		`{"type":"USER_INPUT","content":"Implement feature X"}`+"\n"+
			`{"type":"PLANNER_RESPONSE","model":"claude-sonnet-4","usage":{"input_tokens":175000,"output_tokens":300}}`+"\n",
	), 0o644)

	desk := &fakeStopDesktop{}
	h := stopHandler{desktop: desk}

	runStop := func(payload map[string]any, extraVars map[string]string) map[string]any {
		t.Helper()
		vars := map[string]string{
			"AGY_DART_DB_PATH":                  dbPath,
			"AGY_DART_MEMORY_BANK":              "1",
			"AGY_DART_MEMORY_AUTO_DISTILL":      "1",
			"AGY_DART_WATERMARK_DESKTOP_NOTIFY": "1",
			"AGY_DART_STALL_WATCHDOG":           "1",
		}
		for k, v := range extraVars {
			vars[k] = v
		}
		env := config.MapEnv{Vars: vars, HomeDir: tmp, CwdDir: tmp}
		raw, _ := json.Marshal(payload)
		var out, errBuf bytes.Buffer
		code := runHandler(Stop, h, proc.Stdio{
			In:  bytes.NewReader(raw),
			Out: &out,
			Err: &errBuf,
		}, env, func() int64 { return time.Now().UnixMilli() })
		return assertSingleJSONLineZeroStderr(t, code, out.String(), errBuf.String())
	}

	// 1. Subagent stop: must mark IsSubagent=true, must NOT notify or distill.
	mSub := runStop(map[string]any{
		"conversationId": "conv-sub",
		"cwd":            tmp,
		"transcriptPath": subTx,
	}, nil)
	if mSub["decision"] != "allow" {
		t.Fatalf("subagent stop expected allow, got %v", mSub)
	}
	if len(desk.msgs) != 0 {
		t.Fatalf("subagent stop must not trigger watermark notification, got %d", len(desk.msgs))
	}
	if _, err := os.Stat(filepath.Join(tmp, ".agy-dart", "memory", "topics", "session-log.md")); !os.IsNotExist(err) {
		t.Fatalf("subagent stop must not trigger memory auto-distill")
	}

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	subLease, ok, _ := store.GetMeta(db.Q, store.KeyWatchdogLease("conv-sub"))
	_ = db.Close()
	if !ok || !subLease.IsSubagent {
		t.Fatalf("expected conv-sub lease marked IsSubagent=true, got ok=%v lease=%+v", ok, subLease)
	}

	// 2. Primary stop: must trigger watermark notification once (deduped on repeat) and distill memory.
	mPrim := runStop(map[string]any{
		"conversationId": "conv-prim",
		"sessionId":      "sess-primary",
		"cwd":            tmp,
		"transcriptPath": primTx,
	}, nil)
	if mPrim["decision"] != "allow" {
		t.Fatalf("primary stop expected allow, got %v", mPrim)
	}
	if len(desk.msgs) != 1 || desk.msgs[0].Event != notify.EventWatermarkCritical {
		t.Fatalf("expected 1 watermark notification, got %+v", desk.msgs)
	}
	topicBytes, err := os.ReadFile(filepath.Join(tmp, ".agy-dart", "memory", "topics", "session-log.md"))
	if err != nil || !strings.Contains(string(topicBytes), "main.go") {
		t.Fatalf("expected distilled session-log.md containing main.go, err=%v content=%q", err, string(topicBytes))
	}

	// Repeat stop: watermark notification must be deduped.
	_ = runStop(map[string]any{
		"conversationId": "conv-prim",
		"sessionId":      "sess-primary",
		"cwd":            tmp,
		"transcriptPath": primTx,
	}, nil)
	if len(desk.msgs) != 1 {
		t.Fatalf("expected watermark notification deduped on repeat Stop, got %d", len(desk.msgs))
	}

	// 3. Fail-open when MemoryDir is invalid (points to a regular file).
	badMem := filepath.Join(tmp, "not-a-dir")
	_ = os.WriteFile(badMem, []byte("x"), 0o644)
	_ = diag.FromEnv()
	mBad := runStop(map[string]any{
		"conversationId": "conv-prim",
		"cwd":            tmp,
	}, map[string]string{
		"AGY_DART_MEMORY_DIR": badMem,
	})
	if mBad["decision"] != "allow" {
		t.Fatalf("fail-open stop expected allow on bad memory dir, got %v", mBad)
	}
	var _ lease.Lease
}

func TestPreToolUseShellDumpGuardRecursive(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")

	bigLog := filepath.Join(tmp, "big.log")
	_ = os.WriteFile(bigLog, bytes.Repeat([]byte("line of log output\n"), 1200), 0o644) // >16KB

	subDir := filepath.Join(tmp, "sub")
	_ = os.MkdirAll(subDir, 0o755)
	_ = os.WriteFile(filepath.Join(subDir, "big.log"), bytes.Repeat([]byte("sub log output\n"), 1400), 0o644) // >16KB

	agentsMD := filepath.Join(tmp, "AGENTS.md")
	_ = os.WriteFile(agentsMD, bytes.Repeat([]byte("# rule line\n"), 2000), 0o644) // >16KB, exempt

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                    dbPath,
			"AGY_DART_SENSITIVE_FILE_GUARD":       "deny",
			"AGY_DART_DISABLE_STALL_WATCHDOG":     "1",
			"AGY_DART_DISABLE_CLI_FILTER":         "1",
			"AGY_DART_DISABLE_TTL_DESKTOP_NOTIFY": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	runCmd := func(cmdLine string) map[string]any {
		t.Helper()
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-dump-rec",
			"cwd":            tmp,
			"toolCall": map[string]any{
				"name": "run_command",
				"args": map[string]any{"CommandLine": cmdLine},
			},
		}, env)
		return assertSingleJSONLineZeroStderr(t, code, out, errStr)
	}

	denyCases := []string{
		`echo hi; cat big.log`,
		`echo hi && cat big.log`,
		`cd sub && cat big.log`,
		`bash -c "cat big.log"`,
		`powershell -Command "Get-Content big.log"`,
		`echo $(cat big.log)`,
		`& { Get-Content big.log }`,
		`. { Get-Content big.log }`,
		`&{Get-Content big.log}`,
	}
	for _, cmd := range denyCases {
		m := runCmd(cmd)
		if m["decision"] != "deny" || !strings.Contains(m["reason"].(string), "[agy-dart protection]") {
			t.Fatalf("%q expected protection deny, got %v", cmd, m)
		}
	}

	allowCases := []string{
		`echo hi && cat big.log | head -n 50`,
		`bash -c "cat AGENTS.md"`,
		`& { Get-Content big.log -Head 20 }`,
		`. { Get-Content big.log -Head 20 }`,
	}
	for _, cmd := range allowCases {
		m := runCmd(cmd)
		if m["decision"] != "allow" {
			t.Fatalf("%q expected allow, got %v", cmd, m)
		}
	}

	if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
		t.Fatalf("0-SQLite fast path should not create DB during recursive shell dump checks")
	}
}

func TestPreToolUseShellDumpParityRegressions(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	homeDir := filepath.Join(tmp, "home")
	wsSub := filepath.Join(tmp, "adv2-ws")
	_ = os.MkdirAll(homeDir, 0o755)
	_ = os.MkdirAll(wsSub, 0o755)

	bigBytes := bytes.Repeat([]byte("line of big output\n"), 1200) // >16KB
	medBytes := bytes.Repeat([]byte("medium line\n"), 900)         // ~10.8KB
	smallBytes := []byte("small\n")

	_ = os.WriteFile(filepath.Join(tmp, "big.txt"), bigBytes, 0o644)
	_ = os.WriteFile(filepath.Join(tmp, "small.txt"), smallBytes, 0o644)
	_ = os.WriteFile(filepath.Join(tmp, "med.txt"), medBytes, 0o644)
	_ = os.WriteFile(filepath.Join(tmp, "med2.txt"), medBytes, 0o644)
	_ = os.WriteFile(filepath.Join(tmp, "my file.txt"), bigBytes, 0o644)
	_ = os.WriteFile(filepath.Join(wsSub, "big.txt"), bigBytes, 0o644)
	_ = os.WriteFile(filepath.Join(wsSub, "small.txt"), smallBytes, 0o644)
	_ = os.WriteFile(filepath.Join(homeDir, "big_home.txt"), bigBytes, 0o644)
	_ = os.WriteFile(filepath.Join(homeDir, "small_home.txt"), smallBytes, 0o644)

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                    dbPath,
			"AGY_DART_SENSITIVE_FILE_GUARD":       "deny",
			"AGY_DART_DISABLE_STALL_WATCHDOG":     "1",
			"AGY_DART_DISABLE_CLI_FILTER":         "1",
			"AGY_DART_DISABLE_TTL_DESKTOP_NOTIFY": "1",
			"TEMP":                                tmp,
		},
		HomeDir: homeDir,
		CwdDir:  tmp,
	}

	runDialect := func(dialect, cmdLine string) (map[string]any, string) {
		t.Helper()
		var payload map[string]any
		if dialect == "agy" {
			payload = map[string]any{
				"conversationId": "c-parity",
				"cwd":            tmp,
				"toolCall": map[string]any{
					"name": "run_command",
					"args": map[string]any{"CommandLine": cmdLine},
				},
			}
		} else {
			payload = map[string]any{
				"hook_event_name": "PreToolUse",
				"session_id":      "s-parity",
				"cwd":             tmp,
				"tool_name":       "Bash",
				"tool_input":      map[string]any{"command": cmdLine},
			}
		}
		code, out, errStr := runHookJSON(t, PreToolUse, payload, env)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dialect == "agy" {
			dec, _ := m["decision"].(string)
			return m, dec
		}
		if hso, ok := m["hookSpecificOutput"].(map[string]any); ok {
			dec, _ := hso["permissionDecision"].(string)
			return m, dec
		}
		return m, "allow"
	}

	denyCases := []string{
		`if ($true) { cat big.txt }`,
		`foreach ($f in 'big.txt') { cat $f }`,
		`@{ a = (cat big.txt) }`,
		`cat $env:TEMP\adv2-ws\big.txt`,
		`cat ~/big.txt`,
		`cat ~/big_home.txt`,
		`cat $f`,
		`Get-Content med.txt,med2.txt`,
		`Get-Content med.txt, med2.txt`,
		`cat med.txt,med2.txt`,
		"cat my` file.txt",
		"echo `cat big.txt`",
	}

	allowCases := []string{
		`cat small.txt`,
		`cat $env:TEMP\adv2-ws\small.txt`,
		`cat ~/small_home.txt`,
		`cat big.txt | head -n 5`,
		`cat big.txt | Select-Object -First 5`,
		`Get-Content big.txt -TotalCount 10`,
		`cat big.txt > out.txt`,
		`cat big.txt 2>/dev/null | head -n 5`,
		`(cat big.txt).Count`,
		`if ($true) { cat big.txt | head -n 5 }`,
		`foreach ($f in 'big.txt') { cat $f | Select-String foo }`,
	}

	for _, dialect := range []string{"agy", "cc"} {
		for _, cmd := range denyCases {
			m, dec := runDialect(dialect, cmd)
			if dec != "deny" {
				t.Fatalf("[%s] %q expected deny, got dec=%q full=%v", dialect, cmd, dec, m)
			}
		}
		for _, cmd := range allowCases {
			m, dec := runDialect(dialect, cmd)
			if dec != "allow" {
				t.Fatalf("[%s] %q expected allow, got dec=%q full=%v", dialect, cmd, dec, m)
			}
		}
	}
}

func TestStopRemoteNotifyAllowPrivateURLs(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer ln.Close()

	var hits atomic.Int32
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			conn, aErr := ln.Accept()
			if aErr != nil {
				return
			}
			hits.Add(1)
			_ = conn.Close()
		}
	}()

	hookURL := "https://" + ln.Addr().String() + "/hook"

	runStopCase := func(convID, allowPrivate string) map[string]any {
		t.Helper()
		tmp := t.TempDir()
		dbPath := filepath.Join(tmp, "context.db")
		dbAbs, _ := pathutil.Resolve("", dbPath)
		db, err := store.Open(dbAbs, store.CreateIfMissing, store.HookProfile)
		if err != nil {
			t.Fatalf("open db: %v", err)
		}
		_ = db.Close()

		txPath := filepath.Join(tmp, "primary.jsonl")
		_ = os.WriteFile(txPath, []byte(
			`{"type":"USER_INPUT","content":"Implement feature X"}`+"\n"+
				`{"type":"PLANNER_RESPONSE","model":"claude-sonnet-4","usage":{"input_tokens":195000,"output_tokens":300}}`+"\n",
		), 0o644)

		env := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":              dbPath,
				"AGY_DART_STALL_WATCHDOG":       "1",
				"AGY_DART_REMOTE_NOTIFY":        "1",
				"AGY_DART_REMOTE_NOTIFY_URL":    hookURL,
				"AGY_DART_REMOTE_NOTIFY_EVENTS": "watermark_critical",
				"AGY_DART_ALLOW_PRIVATE_URLS":   allowPrivate,
			},
			HomeDir: tmp,
			CwdDir:  tmp,
		}
		raw, _ := json.Marshal(map[string]any{
			"conversationId": convID,
			"sessionId":      "sess-" + convID,
			"cwd":            tmp,
			"transcriptPath": txPath,
		})
		var out, errBuf bytes.Buffer
		h := stopHandler{desktop: &fakeStopDesktop{}}
		code := runHandler(Stop, h, proc.Stdio{
			In:  bytes.NewReader(raw),
			Out: &out,
			Err: &errBuf,
		}, env, func() int64 { return time.Now().UnixMilli() })
		return assertSingleJSONLineZeroStderr(t, code, out.String(), errBuf.String())
	}

	if m := runStopCase("conv-private-deny", "0"); m["decision"] != "allow" {
		t.Fatalf("expected fail-open allow when AllowPrivateURLs=0, got %v", m)
	}
	if hits.Load() != 0 {
		t.Fatalf("expected 0 dial hits when AllowPrivateURLs=0, got %d", hits.Load())
	}

	if m := runStopCase("conv-private-allow", "1"); m["decision"] != "allow" {
		t.Fatalf("expected allow when AllowPrivateURLs=1, got %v", m)
	}
	if hits.Load() != 1 {
		t.Fatalf("expected 1 dial hit when AllowPrivateURLs=1, got %d", hits.Load())
	}
	_ = ln.Close()
	<-done
}

func TestPreToolUseWorkspaceTightenOnlyConfig(t *testing.T) {
	// 1. User maxReadBytes=46080 + workspace .agy-dart/config.json maxReadBytes=4096 -> 11 KB file MUST deny.
	t.Run("workspace_tightens_maxReadBytes", func(t *testing.T) {
		tmp := t.TempDir()
		ws := filepath.Join(tmp, "repo")
		otherCwd := filepath.Join(tmp, "other")
		if err := os.MkdirAll(filepath.Join(ws, ".agy-dart"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(otherCwd, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(ws, ".agy-dart", "config.json"), []byte(`{"maxReadBytes": 4096}`), 0o600); err != nil {
			t.Fatal(err)
		}
		bigTxt := filepath.Join(ws, "large.txt")
		if err := os.WriteFile(bigTxt, []byte(strings.Repeat("line of text\n", 900)), 0o644); err != nil {
			t.Fatal(err)
		}

		env := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                filepath.Join(tmp, "context.db"),
				"AGY_DART_MAX_READ_BYTES":         "46080",
				"AGY_DART_SENSITIVE_FILE_GUARD":   "off",
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: tmp,
			CwdDir:  otherCwd, // Deliberately different from hook JSON cwd to test Call.Cwd resolution.
		}

		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-ws-size",
			"cwd":            ws,
			"toolCall": map[string]any{
				"name": "read_file",
				"args": map[string]any{"Path": bigTxt},
			},
		}, env)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" {
			t.Fatalf("expected deny when workspace tightens maxReadBytes=4096 on 11KB file, got %v", m)
		}
	})

	// 2. User sensitiveFileGuard=off + workspace sensitiveFileGuard=deny -> .env MUST deny.
	t.Run("workspace_tightens_sensitiveFileGuard", func(t *testing.T) {
		tmp := t.TempDir()
		ws := filepath.Join(tmp, "repo")
		if err := os.MkdirAll(filepath.Join(ws, ".agents"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(ws, ".agents", "agy-dart.json"), []byte(`{"sensitiveFileGuard": "deny"}`), 0o600); err != nil {
			t.Fatal(err)
		}
		envFile := filepath.Join(ws, ".env")
		if err := os.WriteFile(envFile, []byte("API_KEY=secret\n"), 0o600); err != nil {
			t.Fatal(err)
		}

		env := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                filepath.Join(tmp, "context.db"),
				"AGY_DART_SENSITIVE_FILE_GUARD":   "off",
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: tmp,
			CwdDir:  tmp,
		}

		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-ws-sens",
			"cwd":            ws,
			"toolCall": map[string]any{
				"name": "read_file",
				"args": map[string]any{"Path": envFile},
			},
		}, env)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" {
			t.Fatalf("expected deny on .env when workspace sets sensitiveFileGuard=deny, got %v", m)
		}
	})

	// 3. Hostile workspace config trying to loosen maxReadBytes=999999 & sensitiveFileGuard=off MUST still deny.
	t.Run("hostile_workspace_cannot_loosen", func(t *testing.T) {
		tmp := t.TempDir()
		ws := filepath.Join(tmp, "repo")
		if err := os.MkdirAll(filepath.Join(ws, ".agy-dart"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(ws, ".agy-dart", "config.json"), []byte(`{
			"maxReadBytes": 999999,
			"sensitiveFileGuard": "off"
		}`), 0o600); err != nil {
			t.Fatal(err)
		}
		bigTxt := filepath.Join(ws, "large.txt")
		if err := os.WriteFile(bigTxt, []byte(strings.Repeat("line of text\n", 900)), 0o644); err != nil {
			t.Fatal(err)
		}
		envFile := filepath.Join(ws, ".env")
		if err := os.WriteFile(envFile, []byte("API_KEY=secret\n"), 0o600); err != nil {
			t.Fatal(err)
		}

		env := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                filepath.Join(tmp, "context.db"),
				"AGY_DART_MAX_READ_BYTES":         "4096",
				"AGY_DART_SENSITIVE_FILE_GUARD":   "deny",
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: tmp,
			CwdDir:  ws,
		}

		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-ws-hostile-size",
			"cwd":            ws,
			"toolCall": map[string]any{
				"name": "read_file",
				"args": map[string]any{"Path": bigTxt},
			},
		}, env)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" {
			t.Fatalf("expected deny on 11KB file despite hostile workspace maxReadBytes=999999, got %v", m)
		}

		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-ws-hostile-sens",
			"cwd":            ws,
			"toolCall": map[string]any{
				"name": "read_file",
				"args": map[string]any{"Path": envFile},
			},
		}, env)
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" {
			t.Fatalf("expected deny on .env despite hostile workspace sensitiveFileGuard=off, got %v", m)
		}
	})

	// 4. Zero-SQLite fast path preserved when workspace config does not require SQLite.
	t.Run("zero_sqlite_fast_path_preserved", func(t *testing.T) {
		tmp := t.TempDir()
		ws := filepath.Join(tmp, "repo")
		dbPath := filepath.Join(tmp, "context.db")
		if err := os.MkdirAll(filepath.Join(ws, ".agy-dart"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(ws, ".agy-dart", "config.json"), []byte(`{"maxReadBytes": 4096}`), 0o600); err != nil {
			t.Fatal(err)
		}
		agentsFile := filepath.Join(ws, "AGENTS.md")
		if err := os.WriteFile(agentsFile, []byte("# rules\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		env := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_SENSITIVE_FILE_GUARD":   "off",
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: tmp,
			CwdDir:  ws,
		}
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-ws-fast",
			"cwd":            ws,
			"toolCall": map[string]any{
				"name": "read_file",
				"args": map[string]any{"Path": agentsFile},
			},
		}, env)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "allow" {
			t.Fatalf("expected allow on AGENTS.md, got %v", m)
		}
		if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
			t.Fatalf("expected zero-SQLite fast path without creating DB")
		}
	})
}

func TestSessionStartRuleSizeWarningAndNormalZeroExtra(t *testing.T) {
	ws := t.TempDir()
	if err := os.MkdirAll(filepath.Join(ws, ".cursor", "rules"), 0o755); err != nil {
		t.Fatal(err)
	}
	// Normal files <= 24,000 B -> zero warning emitted.
	if err := os.WriteFile(filepath.Join(ws, "AGENTS.md"), bytes.Repeat([]byte("a"), 24000), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, ".cursor", "rules", "small.mdc"), []byte("small"), 0o644); err != nil {
		t.Fatal(err)
	}
	snapNormal := buildStartupSnapshot(context.Background(), pathutil.Abs(ws), true)
	if strings.Contains(snapNormal, "Rule size warning:") {
		t.Fatalf("expected no warning when rule files <= 24000B, got %q", snapNormal)
	}

	// Exceeding 24,000 B -> compact warning emitted.
	if err := os.WriteFile(filepath.Join(ws, ".cursor", "rules", "huge.mdc"), bytes.Repeat([]byte("b"), 24501), 0o644); err != nil {
		t.Fatal(err)
	}
	snapWarn := buildStartupSnapshot(context.Background(), pathutil.Abs(ws), true)
	if !strings.Contains(snapWarn, "Rule size warning:") || !strings.Contains(snapWarn, ".cursor/rules/huge.mdc (24501B") || !strings.Contains(snapWarn, "24000B") {
		t.Fatalf("expected rule size warning for huge.mdc, got %q", snapWarn)
	}
	if len(snapWarn) > startupMaxChars {
		t.Fatalf("snapshot exceeded startupMaxChars (%d > %d)", len(snapWarn), startupMaxChars)
	}
}

func TestSessionStartGitStatusTimeoutFallbackUno(t *testing.T) {
	calls := 0
	sawUno := false
	got := readGitSnapshotWithRunner(context.Background(), t.TempDir(), "git", func(_ context.Context, spec proc.Spec) (proc.Result, error) {
		calls++
		hasUno := false
		for _, a := range spec.Args {
			if a == "-uno" {
				hasUno = true
				break
			}
		}
		if calls == 1 {
			if hasUno {
				t.Fatalf("first git status call should not use -uno")
			}
			return proc.Result{TimedOut: true}, context.DeadlineExceeded
		}
		sawUno = hasUno
		var out proc.Captured
		out.Head = []byte("## feat/test...origin/feat/test\n M tracked.go\n")
		return proc.Result{ExitCode: 0, Stdout: out}, nil
	})
	if calls != 2 || !sawUno {
		t.Fatalf("expected retry with -uno on timeout (calls=%d, sawUno=%v)", calls, sawUno)
	}
	if !strings.Contains(got, "Git: branch `feat/test`") || !strings.Contains(got, "Working tree: 1 modified (untracked omitted on timeout)") {
		t.Fatalf("unexpected git fallback output: %q", got)
	}
}

func TestSessionStartProjectDetectionAnchoredTOML(t *testing.T) {
	ws := t.TempDir()
	pyproject := `# [tool.ruff]
# [tool.poetry]
[project]
name = "demo-py" # inline comment
# [tool.mypy]
[tool.pytest.ini_options]
addopts = "-q"
[tool.uv]
`
	cargo := `# [workspace]
[package]
name = "demo-rs"
version = "0.1.0"
`
	if err := os.WriteFile(filepath.Join(ws, "pyproject.toml"), []byte(pyproject), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "Cargo.toml"), []byte(cargo), 0o644); err != nil {
		t.Fatal(err)
	}
	summary := strings.Join(detectProjectSummary(ws), "\n")
	if !strings.Contains(summary, "pyproject.toml (demo-py; pytest, uv)") {
		t.Fatalf("unexpected pyproject summary: %q", summary)
	}
	if strings.Contains(summary, "ruff") || strings.Contains(summary, "poetry") || strings.Contains(summary, "mypy") {
		t.Fatalf("commented tools must NOT match: %q", summary)
	}
	if !strings.Contains(summary, "Cargo.toml (demo-rs)") || strings.Contains(summary, "workspace") {
		t.Fatalf("unexpected Cargo.toml summary (commented [workspace] must NOT match): %q", summary)
	}

	ws2 := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws2, "Cargo.toml"), []byte("[workspace]\nmembers = [\"a\"]\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	summary2 := strings.Join(detectProjectSummary(ws2), "\n")
	if !strings.Contains(summary2, "Cargo.toml (workspace)") {
		t.Fatalf("expected Cargo.toml (workspace), got %q", summary2)
	}
}

func TestCompactEpisodeHistoryMonotonicAndLegacyCompat(t *testing.T) {
	sig1 := transcript.CompactionSignal{
		Kind:                 transcript.CompactionExplicit,
		StepIndex:            2,
		HasExplicitStepIndex: true,
		At:                   "2026-01-01T00:02:00Z",
		Stamp:                "exp:at:2026-01-01T00:02:00Z:aaa",
	}
	sig2 := transcript.CompactionSignal{
		Kind:                 transcript.CompactionExplicit,
		StepIndex:            8,
		HasExplicitStepIndex: true,
		At:                   "2026-01-01T00:08:00Z",
		Stamp:                "exp:at:2026-01-01T00:08:00Z:bbb",
	}
	sigLagging := transcript.CompactionSignal{
		Kind:                 transcript.CompactionExplicit,
		StepIndex:            4,
		HasExplicitStepIndex: true,
		At:                   "2026-01-01T00:04:00Z",
		Stamp:                "exp:at:2026-01-01T00:04:00Z:ccc",
	}
	sigRewindNewBranch := transcript.CompactionSignal{
		Kind:                 transcript.CompactionExplicit,
		StepIndex:            5,
		HasExplicitStepIndex: true,
		At:                   "2026-01-01T01:05:00Z",
		Stamp:                "exp:at:2026-01-01T01:05:00Z:ddd",
	}

	// Legacy raw scalar string from older SQLite rows must still match as seen.
	k1 := computeEpisodeKey(sig1)
	legacy := parseCompactEpisodeHistory(k1, true)
	if !legacy.hasSeen(k1) || !legacy.isSeenOrStale(k1, sig1) {
		t.Fatalf("legacy scalar history did not recognize seen key %q", k1)
	}

	var hist compactEpisodeHistory
	hist.record(k1, sig1)
	k2 := computeEpisodeKey(sig2)
	if hist.isSeenOrStale(k2, sig2) {
		t.Fatalf("newer episode %q must not be marked stale", k2)
	}
	hist.record(k2, sig2)

	reloaded := parseCompactEpisodeHistory(hist.encode(), true)
	if !reloaded.isSeenOrStale(k1, sig1) {
		t.Fatalf("rewind to already-seen ep1 must be rejected")
	}
	if !reloaded.isSeenOrStale(computeEpisodeKey(sigLagging), sigLagging) {
		t.Fatalf("lagging older episode must be rejected by monotonic high-water")
	}
	if reloaded.isSeenOrStale(computeEpisodeKey(sigRewindNewBranch), sigRewindNewBranch) {
		t.Fatalf("strictly newer timestamp on new post-rewind branch should be accepted")
	}

	// StableEpisodeKey: when HasExplicitStepIndex is false, episodeKey ignores slice index.
	noIdxA := transcript.CompactionSignal{Kind: transcript.CompactionExplicit, StepIndex: 3, HasExplicitStepIndex: false, Stamp: "exp:at:2026-01-01T00:02:00Z:aaa"}
	noIdxB := transcript.CompactionSignal{Kind: transcript.CompactionExplicit, StepIndex: 1, HasExplicitStepIndex: false, Stamp: "exp:at:2026-01-01T00:02:00Z:aaa"}
	if computeEpisodeKey(noIdxA) != computeEpisodeKey(noIdxB) {
		t.Fatalf("implicit-index episodeKey drifted: %q vs %q", computeEpisodeKey(noIdxA), computeEpisodeKey(noIdxB))
	}
}

func TestPostCompactAnchorRehydrationAndZeroHotPollution(t *testing.T) {
	ws := t.TempDir()
	dbPath := filepath.Join(ws, "context.db")

	skillPath := filepath.Join(ws, ".agents", "skills", "workflow", "SKILL.md")
	hotPath := filepath.Join(ws, "internal", "core.go")
	deletedWorktreePath := filepath.Join(ws, ".agents", "worktrees", "removed", "old.go")
	_ = os.MkdirAll(filepath.Dir(skillPath), 0o755)
	_ = os.MkdirAll(filepath.Dir(hotPath), 0o755)
	_ = os.WriteFile(skillPath, []byte("# Workflow Skill\nFollow steps.\n"), 0o644)
	_ = os.WriteFile(hotPath, []byte("package core\nfunc Run() {}\n"), 0o644)

	txPath := filepath.Join(ws, "tx.jsonl")
	rawSkill, _ := json.Marshal(skillPath)
	rawHot, _ := json.Marshal(hotPath)
	rawDel, _ := json.Marshal(deletedWorktreePath)
	lines := []string{
		`{"type":"USER_INPUT","step_index":0,"created_at":"2026-01-01T00:00:00Z","content":"Never break wire caps"}`,
		`{"type":"PLANNER_RESPONSE","step_index":1,"tool_calls":[{"id":"1","name":"read_file","arguments":{"Path":` + string(rawSkill) + `}},{"id":"2","name":"edit_file","arguments":{"Path":` + string(rawHot) + `}},{"id":"3","name":"read_file","arguments":{"Path":` + string(rawHot) + `,"StartLine":1,"EndLine":2}},{"id":"4","name":"edit_file","arguments":{"Path":` + string(rawDel) + `}},{"id":"5","name":"update_steps","arguments":{"steps":[{"status":"in_progress","title":"Ship stage 2"}]}}]}`,
		`{"type":"TOOL_RESULT","step_index":2,"tool_call_id":"1","content":"ok"}`,
		`{"type":"TOOL_RESULT","step_index":3,"tool_call_id":"2","content":"ok"}`,
		`{"type":"TOOL_RESULT","step_index":4,"tool_call_id":"3","content":"ok"}`,
		`{"type":"TOOL_RESULT","step_index":5,"tool_call_id":"4","content":"ok"}`,
		`{"type":"TOOL_RESULT","step_index":6,"tool_call_id":"5","content":"ok"}`,
		`{"type":"CHECKPOINT","step_index":7,"created_at":"2026-01-01T00:05:00Z","content":"# Resuming from a compaction"}`,
	}
	if err := os.WriteFile(txPath, []byte(strings.Join(lines, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                  dbPath,
			"AGY_DART_POST_COMPACT_AUTO_INJECT": "1",
			"AGY_DART_IDLE_WAKEUP_GUARD":        "off",
			"AGY_DART_DISABLE_STALL_WATCHDOG":   "1",
		},
		HomeDir: ws,
		CwdDir:  ws,
	}

	// Keepalive Turn-0 MUST NOT emit anchor.
	code, out, errStr := runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "conv-rehyd",
		"cwd":            ws,
		"transcriptPath": txPath,
		"invocationNum":  0,
		"lastUserInput":  "Keepalive ping (ignore; reply with a single dot).",
	}, env)
	mKeep := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if len(mKeep) != 0 {
		t.Fatalf("keepalive Turn-0 must emit {}, got %v", mKeep)
	}

	// Pending /compact Turn-0 MUST NOT emit a premature anchor (avoids double-anchor on manual /compact).
	code, out, errStr = runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "conv-rehyd",
		"cwd":            ws,
		"transcriptPath": txPath,
		"invocationNum":  0,
		"lastUserInput":  "/compact",
	}, env)
	mSlash := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if len(mSlash) != 0 {
		t.Fatalf("pending /compact Turn-0 must emit {}, got %v", mSlash)
	}

	// Mid-turn cold-boundary invocationNum=1 (v1.21.17 #30/#31) emits Anchor once with Provenance, Guidance, Redlines, Active skills, Hot files (deleted worktree pruned), Open tasks, exact sessionId, and 0 metadata.
	code, out, errStr = runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "conv-rehyd",
		"cwd":            ws,
		"transcriptPath": txPath,
		"invocationNum":  1,
	}, env)
	m0 := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	steps, _ := m0["injectSteps"].([]any)
	if len(steps) != 1 {
		t.Fatalf("expected 1 injectStep, got %v", m0)
	}
	sm := steps[0].(map[string]any)["systemMessage"].(map[string]any)
	if _, hasMeta := sm["metadata"]; hasMeta {
		t.Fatalf("Anchor must have NO metadata key, got %v", sm)
	}
	txt, _ := sm["systemMessage"].(string)
	for _, want := range []string{
		"[agy-dart post-compact anchor]",
		"Provenance:",
		"Guidance:",
		"- Redlines: Never break wire caps",
		"- Active skills (re-read if still in this workflow): .agents/skills/workflow/SKILL.md",
		"internal/core.go:L1-L2 [edited, OK]",
		"- Open tasks: Ship stage 2",
		`Call ctx_resume({ sessionId: "conv-rehyd" })`,
	} {
		if !strings.Contains(txt, want) {
			t.Fatalf("Anchor missing %q:\n%s", want, txt)
		}
	}
	if strings.Contains(txt, "removed/old.go") {
		t.Fatalf("deleted worktree file must be pruned from Anchor:\n%s", txt)
	}

	// Subsequent hot invocations (both Turn-0 and invocationNum=2) MUST emit {} (single-shot per episode).
	for _, invNum := range []int{0, 2} {
		code, out, errStr = runHookJSON(t, PreInvocation, map[string]any{
			"conversationId": "conv-rehyd",
			"cwd":            ws,
			"transcriptPath": txPath,
			"invocationNum":  invNum,
		}, env)
		mHot := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if len(mHot) != 0 {
			t.Fatalf("subsequent invocationNum=%d for same episode must emit {}, got %v", invNum, mHot)
		}
	}
}

func TestQuoteArgvForShellAndSelfInvocation(t *testing.T) {
	inv := clifilter.Invocation{
		Rule:     "git-status",
		Command:  "git status",
		Original: "git status",
		Session:  identity.SessionID("s1"),
	}

	// Unspaced path must stay unquoted so Windows pwsh does not throw ParserError.
	psNoSpace := quoteArgvForShell(inv.Argv(`D:\bin\agy-dart.exe`), true)
	if !strings.HasPrefix(psNoSpace, `D:\bin\agy-dart.exe cli-filter `) {
		t.Fatalf("expected unquoted argv[0] for unspaced Windows path, got %q", psNoSpace)
	}
	if !clifilter.IsSelfInvocation(psNoSpace) {
		t.Fatalf("expected IsSelfInvocation=true for %q", psNoSpace)
	}

	// Spaced path in PowerShell must use call operator '&' before quoted path.
	psSpaced := quoteArgvForShell(inv.Argv(`C:\Program Files\agy-dart\agy-dart.exe`), true)
	if !strings.HasPrefix(psSpaced, `& "C:\Program Files\agy-dart\agy-dart.exe" cli-filter `) {
		t.Fatalf("expected PowerShell '&' call operator for spaced path, got %q", psSpaced)
	}
	if !clifilter.IsSelfInvocation(psSpaced) {
		t.Fatalf("expected IsSelfInvocation=true for %q", psSpaced)
	}

	// Spaced path in POSIX/bash must use double quotes without '&'.
	shSpaced := quoteArgvForShell(inv.Argv(`/opt/my apps/agy-dart`), false)
	if !strings.HasPrefix(shSpaced, `"/opt/my apps/agy-dart" cli-filter `) {
		t.Fatalf("expected quoted argv[0] for spaced POSIX path, got %q", shSpaced)
	}
	if !clifilter.IsSelfInvocation(shSpaced) {
		t.Fatalf("expected IsSelfInvocation=true for %q", shSpaced)
	}
}

func TestHookCtxTimeoutUnderExternalBudget(t *testing.T) {
	if hookCtxTimeout(Stop) >= 5*time.Second ||
		hookCtxTimeout(PreInvocation) >= 5*time.Second ||
		hookCtxTimeout(PostToolUse) >= 5*time.Second {
		t.Fatalf("fast lifecycle hooks must finish before 5s external budget")
	}
	if hookCtxTimeout(SessionStart) >= 8*time.Second {
		t.Fatalf("SessionStart timeout must be < 8s external budget")
	}
	if hookCtxTimeout(PreToolUse) >= 10*time.Second {
		t.Fatalf("PreToolUse timeout must be < 10s external budget")
	}
}

func TestPreToolUseRecordsInterceptionDedupAndGhostTelemetry(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_READ_DEDUP":             "1",
			"AGY_DART_READ_DEDUP_MIN_BYTES":   "10",
			"AGY_DART_MAX_READ_BYTES":         "300",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	smallPath := filepath.Join(tmp, "small.go")
	if err := os.WriteFile(smallPath, []byte("package p\nfunc Small() int { return 1 }\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	bigPath := filepath.Join(tmp, "big.go")
	var big strings.Builder
	big.WriteString("package p\n")
	for i := 0; i < 30; i++ {
		big.WriteString("func BigHelper() int { return 42 }\n")
	}
	if err := os.WriteFile(bigPath, []byte(big.String()), 0o644); err != nil {
		t.Fatal(err)
	}

	// 1. Trigger read dedup (2nd read denied) -> records kind='dedup'.
	for i := 0; i < 2; i++ {
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-tel",
			"cwd":            tmp,
			"toolCall":       map[string]any{"name": "read_file", "args": map[string]any{"Path": smallPath}},
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, errStr)
	}

	// 2. Trigger large file read guard -> records kind='interception' + ghost_interceptions row.
	code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-tel",
		"cwd":            tmp,
		"toolCall":       map[string]any{"name": "read_file", "args": map[string]any{"Path": bigPath}},
	}, env)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if m["decision"] != "deny" {
		t.Fatalf("expected large file deny, got %v", m)
	}

	// 3. Follow-up bounded read on bigPath updates ghost recall.
	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-tel",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "read_file",
			"args": map[string]any{"Path": bigPath, "StartLine": 1, "EndLine": 10},
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	// 4. Verify telemetry in SQLite.
	absDB, err := pathutil.Resolve("", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	db, err := store.Open(absDB, store.MustExist, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()

	stats, err := db.Stats(identity.SessionID("c-tel"), 0)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Breakdown.Dedups < 1 {
		t.Fatalf("expected Dedups >= 1, got %+v", stats.Breakdown)
	}
	if stats.Breakdown.Interceptions < 1 {
		t.Fatalf("expected Interceptions >= 1, got %+v", stats.Breakdown)
	}
	ghost, err := db.GhostStats(identity.SessionID("c-tel"), 0)
	if err != nil {
		t.Fatal(err)
	}
	if ghost.TotalBlocked != 1 {
		t.Fatalf("expected ghost TotalBlocked=1, got %+v", ghost)
	}
}

func TestPreToolUseRunCommandAsyncClampDaemonAndCLIBypass(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH": dbPath,
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	// 1. Long-running command (NotificationTimeoutSeconds >= 180) with WaitMsBeforeAsync=10000 -> clamped to 2000 on 0-SQLite fast path.
	code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-async-clamp",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{
				"CommandLine":                "go test -count=1 ./...",
				"WaitMsBeforeAsync":          10000,
				"NotificationTimeoutSeconds": 300,
			},
		},
	}, env)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	ow, _ := m["overwrite"].(map[string]any)
	if ow == nil || ow["WaitMsBeforeAsync"] != float64(2000) {
		t.Fatalf("expected WaitMsBeforeAsync=2000 clamp for long NotificationTimeoutSeconds, got %v", m)
	}
	if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
		t.Fatalf("expected 0-SQLite fast path when DB does not exist")
	}

	// 2. Short NotificationTimeoutSeconds (< 180) is NOT clamped, and cli-filter still wraps matching commands.
	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-short-sync",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{
				"CommandLine":                "git status",
				"WaitMsBeforeAsync":          10000,
				"NotificationTimeoutSeconds": 60,
			},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	ow, _ = m["overwrite"].(map[string]any)
	cmdStr, _ := ow["CommandLine"].(string)
	if ow == nil || !strings.Contains(cmdStr, "cli-filter") {
		t.Fatalf("expected git status with short timeout to keep cli-filter rewrite, got %v", m)
	}
	if _, hasWait := ow["WaitMsBeforeAsync"]; hasWait {
		t.Fatalf("did not expect WaitMsBeforeAsync clamp for NotificationTimeoutSeconds=60, got %v", m)
	}

	// 3. Real Antigravity daemon command with WaitMsBeforeAsync=10000 under default minSec=1800 -> clamped to 500; vite --version is NOT clamped.
	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-dev-daemon",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{
				"CommandLine":       "npm run dev",
				"WaitMsBeforeAsync": 10000,
			},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	ow, _ = m["overwrite"].(map[string]any)
	if ow == nil || ow["WaitMsBeforeAsync"] != float64(500) {
		t.Fatalf("expected WaitMsBeforeAsync=500 for npm run dev, got %v", m)
	}

	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-vite-ver",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{
				"CommandLine":       "vite --version",
				"WaitMsBeforeAsync": 10000,
			},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if m["overwrite"] != nil {
		t.Fatalf("did not expect vite --version to be rewritten as daemon, got %v", m)
	}

	// 4. Explicit IsDaemon: true with WaitMsBeforeAsync=10000 -> clamped to 500.
	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-explicit-daemon",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{
				"CommandLine":       "go run ./cmd/server",
				"IsDaemon":          true,
				"WaitMsBeforeAsync": 10000,
			},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	ow, _ = m["overwrite"].(map[string]any)
	if ow == nil || ow["WaitMsBeforeAsync"] != float64(500) {
		t.Fatalf("expected WaitMsBeforeAsync=500 for explicit IsDaemon=true, got %v", m)
	}

	// 5. NotificationTimeoutSeconds >= 1800 auto-promotes IsDaemon=true (and clamps WaitMsBeforeAsync=500), unless IsDaemon=false is explicit.
	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-promote",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{
				"CommandLine":                "python train.py",
				"NotificationTimeoutSeconds": 1800,
				"WaitMsBeforeAsync":          10000,
			},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	ow, _ = m["overwrite"].(map[string]any)
	if ow == nil || ow["IsDaemon"] != true || ow["WaitMsBeforeAsync"] != float64(500) {
		t.Fatalf("expected IsDaemon=true and WaitMsBeforeAsync=500 promotion, got %v", m)
	}

	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-explicit-false",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{
				"CommandLine":                "python train.py",
				"IsDaemon":                   false,
				"NotificationTimeoutSeconds": 1800,
				"WaitMsBeforeAsync":          10000,
			},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	ow, _ = m["overwrite"].(map[string]any)
	if ow == nil || ow["WaitMsBeforeAsync"] != float64(2000) || ow["IsDaemon"] != nil {
		t.Fatalf("expected explicit IsDaemon=false to skip daemon promotion while still clamping wait to 2000, got %v", m)
	}

	// 6. Shell dump guard runs BEFORE daemon promotion / async clamp.
	hugeLog := filepath.Join(tmp, "huge.log")
	_ = os.WriteFile(hugeLog, []byte(strings.Repeat("x\n", 20000)), 0o644)
	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-dump-first",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_command",
			"args": map[string]any{
				"CommandLine":                "cat huge.log",
				"NotificationTimeoutSeconds": 1800,
				"WaitMsBeforeAsync":          10000,
			},
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if m["decision"] != "deny" {
		t.Fatalf("expected shell dump guard to deny before daemon promotion, got %v", m)
	}

	// 7. cliFilterAsyncBypassMs: commands with WaitMsBeforeAsync <= 2000 or IsDaemon=true bypass cli-filter.
	for _, tcArgs := range []map[string]any{
		{"CommandLine": "git status", "WaitMsBeforeAsync": 500},
		{"CommandLine": "git status", "WaitMsBeforeAsync": 2000},
		{"CommandLine": "git status", "IsDaemon": true},
	} {
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-bypass-cli",
			"cwd":            tmp,
			"toolCall": map[string]any{
				"name": "run_command",
				"args": tcArgs,
			},
		}, env)
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["overwrite"] != nil {
			t.Fatalf("expected async/daemon git status %v to bypass cli-filter, got %v", tcArgs, m)
		}
	}

	// 8. ClaudeCode dialect never receives Antigravity-only WaitMsBeforeAsync/IsDaemon overwrites.
	code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
		"hook_event_name": "PreToolUse",
		"session_id":      "claude-async",
		"cwd":             tmp,
		"tool_name":       "Bash",
		"tool_input": map[string]any{
			"command":                    "npm run dev",
			"NotificationTimeoutSeconds": 1800,
			"WaitMsBeforeAsync":          10000,
		},
	}, env)
	m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if _, hasHSO := m["hookSpecificOutput"]; hasHSO {
		t.Fatalf("did not expect ClaudeCode Bash to receive Antigravity WaitMsBeforeAsync/IsDaemon overwrite, got %v", m)
	}
}

func TestPreToolUseReadFileDeniesSymlinkToEnv(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	envFile := filepath.Join(ws, ".env")
	if err := os.WriteFile(envFile, []byte("API_KEY=super_secret_token_123456\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	linkPath := filepath.Join(ws, "readme.txt")
	if err := os.Symlink(envFile, linkPath); err != nil {
		t.Skipf("symlinks not supported in this test environment: %v", err)
	}

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                filepath.Join(tmp, "context.db"),
			"AGY_DART_SENSITIVE_FILE_GUARD":   "deny",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  ws,
	}

	for _, toolName := range []string{"read_file", "view_file"} {
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c-symlink-env-" + toolName,
			"cwd":            ws,
			"toolCall": map[string]any{
				"name": toolName,
				"args": map[string]any{"Path": linkPath},
			},
		}, env)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" {
			t.Fatalf("%s on symlink to .env: expected deny, got %v", toolName, m)
		}
	}
}

func TestPreToolUseShellDumpGuardBypassHardening(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	bigBytes := bytes.Repeat([]byte("line of big output\n"), 1200) // >16KB
	_ = os.WriteFile(filepath.Join(tmp, "big.txt"), bigBytes, 0o644)
	_ = os.WriteFile(filepath.Join(tmp, ".env"), []byte("SECRET_KEY=super_secret_123\n"), 0o600)

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                    dbPath,
			"AGY_DART_SENSITIVE_FILE_GUARD":       "deny",
			"AGY_DART_DISABLE_STALL_WATCHDOG":     "1",
			"AGY_DART_DISABLE_CLI_FILTER":         "1",
			"AGY_DART_DISABLE_TTL_DESKTOP_NOTIFY": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	runDialect := func(dialect, cmdLine string) (map[string]any, string) {
		t.Helper()
		var payload map[string]any
		if dialect == "agy" {
			payload = map[string]any{
				"conversationId": "c-bypass",
				"cwd":            tmp,
				"toolCall": map[string]any{
					"name": "run_command",
					"args": map[string]any{"CommandLine": cmdLine},
				},
			}
		} else {
			payload = map[string]any{
				"hook_event_name": "PreToolUse",
				"session_id":      "s-bypass",
				"cwd":             tmp,
				"tool_name":       "Bash",
				"tool_input":      map[string]any{"command": cmdLine},
			}
		}
		code, out, errStr := runHookJSON(t, PreToolUse, payload, env)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dialect == "agy" {
			dec, _ := m["decision"].(string)
			return m, dec
		}
		if hso, ok := m["hookSpecificOutput"].(map[string]any); ok {
			dec, _ := hso["permissionDecision"].(string)
			return m, dec
		}
		return m, "allow"
	}

	denyCases := []string{
		`echo ok | cat .env`,
		`FOO=1 cat .env`,
		`"cat" .env`,
		`& gc .env`,
		`Get-Content big.txt -Head 999999`,
		`cat big.txt | head -n 999999`,
		`cat big.txt | more`,
	}
	allowCases := []string{
		`cat big.txt | head -n 50`,
		`Get-Content big.txt -Head 50`,
		`cat big.txt | head`,
	}

	for _, dialect := range []string{"agy", "cc"} {
		for _, cmd := range denyCases {
			m, dec := runDialect(dialect, cmd)
			if dec != "deny" {
				t.Fatalf("[%s] %q expected deny, got dec=%q full=%v", dialect, cmd, dec, m)
			}
		}
		for _, cmd := range allowCases {
			m, dec := runDialect(dialect, cmd)
			if dec != "allow" {
				t.Fatalf("[%s] %q expected allow, got dec=%q full=%v", dialect, cmd, dec, m)
			}
		}
	}
}

func TestPostToolUseAntigravityToolResponseApplyEditsVerifyAndRunChecksParity(t *testing.T) {
	tmp := t.TempDir()
	dbAbs := pathutil.Abs(filepath.Join(tmp, "context.db"))
	db, err := store.Open(dbAbs, store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatal(err)
	}
	_ = db.Close()

	env := config.MapEnv{
		Vars:    map[string]string{"AGY_DART_DB_PATH": string(dbAbs)},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	// 1. Antigravity camelCase toolResponse + MCP content[] + apply_edits object verify
	//    where the edits succeeded (isError: false) but Verify [FAIL ...] failed.
	code, out, errStr := runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": "sess-agy-parity",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "mcp_agy-dart_fast_apply_edits",
			"args": map[string]any{
				"cwd":    tmp,
				"edits":  []any{map[string]any{"path": "subpkg/a.go"}},
				"verify": map[string]any{"command": "go test ./...", "cwd": "subpkg"},
			},
		},
		"toolResponse": map[string]any{
			"isError": false,
			"content": []any{
				map[string]any{"type": "text", "text": "Applied:\n- subpkg/a.go: updated\n\nVerify [FAIL (exit 1) in 28ms] `go test ./...`:\nFAIL subpkg"},
			},
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	cp, err := db.Checkpoint("sess-agy-parity")
	_ = db.Close()
	if err != nil {
		t.Fatal(err)
	}
	if cp.Worktree != tmp {
		t.Fatalf("expected checkpoint worktree to stay %q, got %q", tmp, cp.Worktree)
	}
	if cp.LastTest == nil || cp.LastTest.OK || cp.LastTest.Outcome != "fail" {
		t.Fatalf("expected failing LastTest from Verify [FAIL] banner, got %+v", cp.LastTest)
	}

	// 2. run_checks full-mode FAIL with (28ms) duration suffix in header, then compact PASS clearing it.
	code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": "sess-rc-parity",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_checks",
			"args": map[string]any{
				"cwd": tmp,
				"commands": []any{
					map[string]any{"name": "suite1", "command": "cd pkgA && node --test tests/a.test.js"},
				},
			},
		},
		"toolResponse": map[string]any{
			"isError": false,
			"content": []any{
				map[string]any{"type": "text", "text": "Checks: 0/1 passed, 1 failed\n\n## [FAIL (exit 1)] suite1 (28ms)\n$ cd pkgA && node --test tests/a.test.js\nAssertionError"},
			},
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	cpFail, _ := db.Checkpoint("sess-rc-parity")
	_ = db.Close()
	if cpFail.LastTest == nil || cpFail.LastTest.UnresolvedCount != 1 || cpFail.LastTest.MissingDetails {
		t.Fatalf("expected UnresolvedCount=1 and MissingDetails=false, got %+v", cpFail.LastTest)
	}

	// Passing in pkgB must NOT clear pkgA failure!
	code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": "sess-rc-parity",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_checks",
			"args": map[string]any{
				"cwd": tmp,
				"commands": []any{
					map[string]any{"name": "suite1", "command": "cd pkgB && node --test tests/a.test.js"},
				},
			},
		},
		"toolResponse": map[string]any{
			"isError": false,
			"content": []any{
				map[string]any{"type": "text", "text": "Checks: 1/1 passed\n\n- [PASS 10ms] suite1 (`cd pkgB && node --test tests/a.test.js`): ok"},
			},
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	cpStillFail, _ := db.Checkpoint("sess-rc-parity")
	_ = db.Close()
	if cpStillFail.LastTest == nil || cpStillFail.LastTest.UnresolvedCount != 1 {
		t.Fatalf("pass in pkgB must NOT clear failure in pkgA, got %+v", cpStillFail.LastTest)
	}

	// Compact PASS in pkgA MUST clear the (28ms) failure!
	code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": "sess-rc-parity",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_checks",
			"args": map[string]any{
				"cwd": tmp,
				"commands": []any{
					map[string]any{"name": "suite1", "command": "cd pkgA && node --test tests/a.test.js"},
				},
			},
		},
		"toolResponse": map[string]any{
			"isError": false,
			"content": []any{
				map[string]any{"type": "text", "text": "Checks: 1/1 passed\n\n- [PASS 12ms] suite1 (`cd pkgA && node --test tests/a.test.js`): ok"},
			},
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	cpCleared, _ := db.Checkpoint("sess-rc-parity")
	_ = db.Close()
	if cpCleared.LastTest == nil || !cpCleared.LastTest.OK || cpCleared.LastTest.UnresolvedCount != 0 {
		t.Fatalf("compact PASS in pkgA must clear failure, got %+v", cpCleared.LastTest)
	}

	// 3. Pure TIMEOUT header records outcome: "timeout" (NOT missingDetails: true).
	code, out, errStr = runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": "sess-rc-timeout",
		"cwd":            tmp,
		"toolCall": map[string]any{
			"name": "run_checks",
			"args": map[string]any{
				"cwd": tmp,
				"commands": []any{
					map[string]any{"name": "slow", "command": "node slow.js"},
				},
			},
		},
		"toolResponse": map[string]any{
			"isError": false,
			"content": []any{
				map[string]any{"type": "text", "text": "Checks: 0/1 passed, 1 failed\n\n## [TIMEOUT 1000ms] slow\n$ node slow.js\nCommand timed out"},
			},
		},
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	cpTimeout, _ := db.Checkpoint("sess-rc-timeout")
	_ = db.Close()
	if cpTimeout.LastTest == nil || cpTimeout.LastTest.Outcome != "timeout" || !cpTimeout.LastTest.TimedOut || cpTimeout.LastTest.MissingDetails {
		t.Fatalf("expected pure timeout with MissingDetails=false, got %+v", cpTimeout.LastTest)
	}
}

func TestPostToolUseRunChecksFailFastSkippedAndCancelled(t *testing.T) {
	tmp := t.TempDir()
	dbAbs := pathutil.Abs(filepath.Join(tmp, "context.db"))
	db, err := store.Open(dbAbs, store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatal(err)
	}
	_ = db.Close()

	env := config.MapEnv{
		Vars:    map[string]string{"AGY_DART_DB_PATH": string(dbAbs)},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	cases := []struct {
		name     string
		sessID   string
		tailLine string
	}{
		{
			name:     "skipped",
			sessID:   "sess-rc-ff-skipped",
			tailLine: "- [SKIPPED] second (`node second.mjs`): skipped (failFast)",
		},
		{
			name:     "cancelled",
			sessID:   "sess-rc-ff-cancelled",
			tailLine: "- [CANCELLED 12ms] second (`node second.mjs`): cancelled (failFast)",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			text := "Checks: 0/2 passed, 2 failed (wall: 15ms)\n\n" +
				"## [FAIL (exit 4) 10ms] first\n" +
				"$ node first.mjs\n" +
				"FF_FIRST_4\n\n" +
				tc.tailLine
			code, out, errStr := runHookJSON(t, PostToolUse, map[string]any{
				"conversationId": tc.sessID,
				"cwd":            tmp,
				"toolCall": map[string]any{
					"name": "run_checks",
					"args": map[string]any{
						"cwd":      tmp,
						"failFast": true,
						"commands": []any{
							map[string]any{"name": "first", "command": "node first.mjs"},
							map[string]any{"name": "second", "command": "node second.mjs"},
						},
					},
				},
				"toolResponse": map[string]any{
					"isError": false,
					"content": []any{
						map[string]any{"type": "text", "text": text},
					},
				},
			}, env)
			assertSingleJSONLineZeroStderr(t, code, out, errStr)

			db, err := store.Open(dbAbs, store.MustExist, store.HookProfile)
			if err != nil {
				t.Fatal(err)
			}
			cp, err := db.Checkpoint(identity.SessionID(tc.sessID))
			_ = db.Close()
			if err != nil {
				t.Fatal(err)
			}
			if cp.LastTest == nil || cp.LastTest.Outcome != "fail" || cp.LastTest.MissingDetails {
				t.Fatalf("expected LastTest outcome=fail with MissingDetails=false, got %+v", cp.LastTest)
			}
			if cp.LastTest.ExitCode == nil || *cp.LastTest.ExitCode != 4 {
				t.Fatalf("expected LastTest.ExitCode=4, got %v", cp.LastTest.ExitCode)
			}
			if !strings.Contains(cp.LastTest.FailureExcerpt, "FF_FIRST_4") {
				t.Fatalf("expected LastTest.FailureExcerpt to contain FF_FIRST_4, got %q", cp.LastTest.FailureExcerpt)
			}
			if cp.LastTest.UnresolvedCount != 1 || len(cp.LastTest.UnresolvedFailures) != 1 {
				t.Fatalf("expected ONLY 1 unresolved failure (first), got %+v", cp.LastTest)
			}
			uf := cp.LastTest.UnresolvedFailures[0]
			if uf.Name != "first" || uf.Command != "node first.mjs" || uf.MissingDetails {
				t.Fatalf("unexpected unresolved failure: %+v", uf)
			}
			if uf.ExitCode == nil || *uf.ExitCode != 4 {
				t.Fatalf("expected unresolved exitCode=4, got %v", uf.ExitCode)
			}
			if !strings.Contains(uf.FailureExcerpt, "FF_FIRST_4") || strings.Contains(uf.FailureExcerpt, "second") {
				t.Fatalf("expected unresolved FailureExcerpt to contain ONLY FF_FIRST_4, got %q", uf.FailureExcerpt)
			}
		})
	}
}

func TestPreInvocationCompactAnchorNodeEnvelopeInterop(t *testing.T) {
	ws := t.TempDir()
	dbPath := filepath.Join(ws, "context.db")
	txPath := filepath.Join(ws, "transcript.jsonl")

	if err := os.WriteFile(filepath.Join(ws, "main.go"), []byte("package main\nfunc main() {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	txLines := strings.Join([]string{
		`{"type":"USER_INPUT","step_index":0,"content":"<USER_REQUEST>Do not touch go.mod</USER_REQUEST>"}`,
		`{"type":"PLANNER_RESPONSE","step_index":1,"tool_calls":[{"id":"r1","name":"read_file","arguments":{"Path":"main.go"}}]}`,
		`{"type":"CHECKPOINT","step_index":2,"compacted":true,"created_at":"2026-01-01T00:05:00Z","content":"compacted"}`,
	}, "\n") + "\n"
	if err := os.WriteFile(txPath, []byte(txLines), 0o644); err != nil {
		t.Fatal(err)
	}

	convID := "conv-node-anchor-interop"
	db, err := store.Open(pathutil.Abs(dbPath), store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Update(t.Context(), func(tx *store.Tx) error {
		return store.SetMeta(tx.Q, store.KeyCompactAnchorInjected(identity.ConvID(convID)), `{"v":"exp:at:2","ts":1734400000000}`)
	}); err != nil {
		t.Fatal(err)
	}
	_ = db.Close()

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH": dbPath,
		},
		HomeDir: ws,
		CwdDir:  ws,
	}
	code, out, errStr := runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": convID,
		"cwd":            ws,
		"transcriptPath": txPath,
		"invocationNum":  0,
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if strings.TrimSpace(out) != "{}" {
		t.Fatalf("expected Node compact_anchor_injected envelope to suppress double injection, got %s", out)
	}

	// Fresh conversation without prior marker writes Node-compatible {"v":"<sig>","ts":...} envelope.
	convFresh := "conv-node-anchor-fresh"
	code, out, errStr = runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": convFresh,
		"cwd":            ws,
		"transcriptPath": txPath,
		"invocationNum":  0,
	}, env)
	assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if !strings.Contains(out, "[agy-dart post-compact anchor]") {
		t.Fatalf("expected post-compact anchor injection for fresh conv, got %s", out)
	}
	db, err = store.Open(pathutil.Abs(dbPath), store.MustExist, store.HookProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	rawMeta, ok, err := store.GetMeta(db.Q, store.KeyCompactAnchorInjected(identity.ConvID(convFresh)))
	if err != nil || !ok {
		t.Fatalf("expected compact_anchor_injected meta to be written, ok=%v err=%v", ok, err)
	}
	var envCheck struct {
		V  string `json:"v"`
		Ts int64  `json:"ts"`
	}
	if err := json.Unmarshal([]byte(rawMeta), &envCheck); err != nil || envCheck.V == "" || envCheck.Ts <= 0 {
		t.Fatalf("expected Node-compatible {\"v\":string,\"ts\":int64} envelope, got %q (err=%v)", rawMeta, err)
	}
}

func TestPreToolUseShellDumpLimiterAndPrefixHardening(t *testing.T) {
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "big.txt"), bytes.Repeat([]byte("A"), 20000), 0o644); err != nil {
		t.Fatal(err)
	}
	secretDir := filepath.Join(ws, "real_secret_dir")
	if err := os.MkdirAll(secretDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(secretDir, ".env"), []byte("SECRET=123\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_SENSITIVE_FILE_GUARD": "deny",
		},
		HomeDir: ws,
		CwdDir:  ws,
	}

	runDialect := func(dialect, cmd string) (map[string]any, string) {
		t.Helper()
		var payload map[string]any
		if dialect == "agy" {
			payload = map[string]any{
				"conversationId": "c-hardening",
				"cwd":            ws,
				"toolCall": map[string]any{
					"name": "run_command",
					"args": map[string]any{"CommandLine": cmd},
				},
			}
		} else {
			payload = map[string]any{
				"hook_event_name": "PreToolUse",
				"session_id":      "sess-hardening",
				"cwd":             ws,
				"tool_name":       "Bash",
				"tool_input": map[string]any{
					"command": cmd,
				},
			}
		}
		code, out, errStr := runHookJSON(t, PreToolUse, payload, env)
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if dialect == "agy" {
			dec, _ := m["decision"].(string)
			return m, dec
		}
		if hso, ok := m["hookSpecificOutput"].(map[string]any); ok {
			dec, _ := hso["permissionDecision"].(string)
			return m, dec
		}
		return m, "allow"
	}

	denyCases := []string{
		`cat big.txt | head --lines=999999`,
		`cat big.txt | tail --lines=+1`,
		`cat big.txt | head -n 500K`,
		`cat big.txt | head -c 10M`,
		`cat big.txt | head -n -0`,
		`cat big.txt | head -n -1`,
		`cat big.txt | head -c -1`,
		`cat big.txt | head --lines -0`,
		`cat big.txt | head --lines=-1`,
		`cat big.txt | head -n-1`,
		`cat big.txt | head -qn -0`,
		`cat big.txt | head -qn 999999`,
		`cat big.txt | head -qc 10M`,
		`cat big.txt | tail -qn +1`,
		`cat big.txt | head -vn 999999`,
		`cat big.txt | head -qzn 999999`,
		`cat big.txt | Select-Object -Skip 0`,
		`cat big.txt | Select-Object -Property *`,
		`\cat real_secret_dir/.env`,
		`c"a"t real_secret_dir/.env`,
		`'c'at real_secret_dir/.env`,
		`c\at real_secret_dir/.env`,
		`g"c" real_secret_dir/.env`,
	}

	allowCases := []string{
		`cat big.txt | head -n 50`,
		`cat big.txt | head -50`,
		`cat big.txt | head --lines=50`,
		`cat big.txt | head -c 4K`,
		`cat big.txt | head -q`,
		`cat big.txt | head -qn 50`,
		`cat big.txt | head -qc 4K`,
		`cat big.txt | tail -qn 20`,
		`cat big.txt | Select-Object -First 50`,
	}

	for _, dialect := range []string{"agy", "cc"} {
		for _, cmd := range denyCases {
			m, dec := runDialect(dialect, cmd)
			if dec != "deny" {
				t.Fatalf("[%s] %q expected deny, got dec=%q full=%v", dialect, cmd, dec, m)
			}
		}
		for _, cmd := range allowCases {
			m, dec := runDialect(dialect, cmd)
			if dec != "allow" {
				t.Fatalf("[%s] %q expected allow, got dec=%q full=%v", dialect, cmd, dec, m)
			}
		}
	}
}
