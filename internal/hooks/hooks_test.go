package hooks

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"agy-dart/internal/config"
	"agy-dart/internal/diag"
	"agy-dart/internal/edit"
	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/notify"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/proc"
	"agy-dart/internal/store"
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
		t.Fatalf("expected passing LastTest verification for go test verify, got %+v (lastBuild=%+v)", cp.LastTest, cp.LastBuild)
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
	_ = os.WriteFile(bigLog, bytes.Repeat([]byte("line of log output\n"), 1200), 0o644)

	agentsMD := filepath.Join(tmp, "AGENTS.md")
	_ = os.WriteFile(agentsMD, bytes.Repeat([]byte("# rule line\n"), 2000), 0o644)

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

	if _, err := db.Q.RecordModifiedFile("conv-prim", []string{"main.go"}, tmp, "write_file"); err != nil {
		t.Fatalf("RecordModifiedFile: %v", err)
	}
	_ = db.Close()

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

	_ = runStop(map[string]any{
		"conversationId": "conv-prim",
		"sessionId":      "sess-primary",
		"cwd":            tmp,
		"transcriptPath": primTx,
	}, nil)
	if len(desk.msgs) != 1 {
		t.Fatalf("expected watermark notification deduped on repeat Stop, got %d", len(desk.msgs))
	}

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
	_ = os.WriteFile(bigLog, bytes.Repeat([]byte("line of log output\n"), 1200), 0o644)

	subDir := filepath.Join(tmp, "sub")
	_ = os.MkdirAll(subDir, 0o755)
	_ = os.WriteFile(filepath.Join(subDir, "big.log"), bytes.Repeat([]byte("sub log output\n"), 1400), 0o644)

	agentsMD := filepath.Join(tmp, "AGENTS.md")
	_ = os.WriteFile(agentsMD, bytes.Repeat([]byte("# rule line\n"), 2000), 0o644)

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

	bigBytes := bytes.Repeat([]byte("line of big output\n"), 1200)
	medBytes := bytes.Repeat([]byte("medium line\n"), 900)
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

func TestPostCompactAnchorDropsRevokedPermission(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "state.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                  dbPath,
			"AGY_DART_CONFIG_DIR":               filepath.Join(tmp, "cfg"),
			"AGY_DART_LOG_DIR":                  filepath.Join(tmp, "logs"),
			"AGY_DART_POST_COMPACT_AUTO_INJECT": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	txPath := filepath.Join(tmp, "revoked.jsonl")
	steps := strings.Join([]string{
		`{"type":"CORTEX_STEP_TYPE_USER_INPUT","metadata":{"createdAt":"2026-01-01T00:00:00Z"},"userInput":{"items":[{"text":"You may edit a.ts"}]}}`,
		`{"type":"CORTEX_STEP_TYPE_USER_INPUT","metadata":{"createdAt":"2026-01-01T00:01:00Z"},"userInput":{"items":[{"text":"Inspect tests"}]}}`,
		`{"type":"CORTEX_STEP_TYPE_USER_INPUT","metadata":{"createdAt":"2026-01-01T00:02:00Z"},"userInput":{"items":[{"text":"Summarize"}]}}`,
		`{"type":"CORTEX_STEP_TYPE_USER_INPUT","metadata":{"createdAt":"2026-01-01T00:03:00Z"},"userInput":{"items":[{"text":"Do not edit a.ts"}]}}`,
		`{"type":"CORTEX_STEP_TYPE_CHECKPOINT","metadata":{"createdAt":"2026-01-01T00:04:00Z"},"checkpoint":{"compaction":true,"prevContextTokens":150000,"currContextTokens":20000}}`,
	}, "\n") + "\n"
	if err := os.WriteFile(txPath, []byte(steps), 0o644); err != nil {
		t.Fatal(err)
	}

	code, out, errStr := runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "c-revoke",
		"transcriptPath": txPath,
		"invocationNum":  0,
	}, env)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	injectSteps, _ := m["injectSteps"].([]any)
	if len(injectSteps) != 1 {
		t.Fatalf("expected 1 injectStep for Anchor, got %v", m)
	}
	sm := injectSteps[0].(map[string]any)["systemMessage"].(map[string]any)
	msg, _ := sm["systemMessage"].(string)
	if !strings.Contains(msg, "[agy-dart post-compact anchor]") {
		t.Fatalf("expected post-compact anchor, got %q", msg)
	}
	if strings.Contains(msg, "You may edit a.ts") {
		t.Fatalf("revoked permission must NOT appear in post-compact anchor: %q", msg)
	}
	if !strings.Contains(msg, "Do not edit a.ts") {
		t.Fatalf("expected current restriction Do not edit a.ts in post-compact anchor: %q", msg)
	}
}

func TestPreInvocation_4MiBRowMixedShapesAndForeignConvFilter(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	db, err := store.Open(pathutil.Abs(dbPath), store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	_ = db.Close()

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                  dbPath,
			"AGY_DART_CONFIG_DIR":               filepath.Join(tmp, "cfg"),
			"AGY_DART_LOG_DIR":                  filepath.Join(tmp, "logs"),
			"AGY_DART_POST_COMPACT_INJECT":      "1",
			"AGY_DART_POST_COMPACT_AUTO_INJECT": "1",
			"AGY_DART_DISABLE_STALL_WATCHDOG":   "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	big4M := strings.Repeat("x", 4*1024*1024)
	tx1 := filepath.Join(tmp, "long-mixed.jsonl")
	body1 := strings.Join([]string{
		`{"step_index":0,"type":"USER_INPUT","content":"You may edit a.ts","created_at":"2026-12-17T00:00:00Z"}`,
		`{"step_index":1,"type":"TOOL_RESULT","tool_call_id":"t1","status":"DONE","content":"` + big4M + `","created_at":"2026-12-17T00:01:00Z"}`,
		`{"step_index":2,"type":"CORTEX_STEP_TYPE_USER_INPUT","userInput":{"items":[{"text":"Do not edit a.ts"}]},"metadata":{"createdAt":"2026-12-17T00:02:00Z"}}`,
		`{"step_index":3,"type":"PLANNER_RESPONSE","model":"gemini-4-neon","usage":{"input_tokens":155000,"cache_read_tokens":70000},"created_at":"2026-12-17T00:03:00Z"}`,
		`{"step_index":4,"type":"PLANNER_RESPONSE","model":"gemini-4-neon","usage":{"input_tokens":4500,"cache_read_tokens":80},"created_at":"2026-12-17T00:04:00Z"}`,
	}, "\n") + "\n"
	if err := os.WriteFile(tx1, []byte(body1), 0o644); err != nil {
		t.Fatal(err)
	}
	code, out, errStr := runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "c-4m-mixed",
		"transcriptPath": tx1,
		"invocationNum":  0,
	}, env)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	injectSteps, _ := m["injectSteps"].([]any)
	if len(injectSteps) != 1 {
		t.Fatalf("expected 1 injectStep for 4MiB usage-drop anchor, got %v", m)
	}
	msg, _ := injectSteps[0].(map[string]any)["systemMessage"].(map[string]any)["systemMessage"].(string)
	if strings.Contains(msg, "You may edit a.ts") || !strings.Contains(msg, "Do not edit a.ts") {
		t.Fatalf("expected Do not edit a.ts without stale grant, got %q", msg)
	}

	tx2 := filepath.Join(tmp, "foreign-b.jsonl")
	body2 := strings.Join([]string{
		`{"step_index":0,"type":"USER_INPUT","conversation_id":"conv-B","content":"FOREIGN_B_SECRET: You may delete prod.","created_at":"2026-12-17T00:00:00Z"}`,
		`{"step_index":1,"type":"CHECKPOINT","compacted":true,"conversation_id":"conv-A","created_at":"2026-12-17T00:01:00Z"}`,
	}, "\n") + "\n"
	if err := os.WriteFile(tx2, []byte(body2), 0o644); err != nil {
		t.Fatal(err)
	}
	code2, out2, errStr2 := runHookJSON(t, PreInvocation, map[string]any{
		"conversationId": "conv-A",
		"transcriptPath": tx2,
		"invocationNum":  0,
	}, env)
	if code2 != 0 || errStr2 != "" {
		t.Fatalf("unexpected pre-invocation error rc=%d err=%q", code2, errStr2)
	}
	if strings.Contains(out2, "FOREIGN_B_SECRET") {
		t.Fatalf("foreign conversation_id B leaked into A anchor: %q", out2)
	}
}

func TestPostToolUse_RunChecksFailurePreserved(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	db, err := store.Open(pathutil.Abs(dbPath), store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	_ = db.Close()

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	cid := "conv-run-checks-fail"
	rcOut := "Checks: 0/1 passed, 1 failed (wall: 250ms)\n\n## [FAIL (exit 1)] check-1 (200ms)\n$ node --test fail.test.js\nTESTFAILK21\nexit status 1\n"
	code, _, errStr := runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": cid,
		"cwd":            tmp,
		"tool_name":      "run_checks",
		"tool_input": map[string]any{
			"commands": []any{map[string]any{"command": "node --test fail.test.js"}},
			"cwd":      tmp,
		},
		"tool_response": map[string]any{
			"output": rcOut,
		},
	}, env)
	if code != 0 || errStr != "" {
		t.Fatalf("post-tool-use failed rc=%d err=%q", code, errStr)
	}

	db2, err := store.Open(pathutil.Abs(dbPath), store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer db2.Close()

	cp, err := db2.Checkpoint(identity.SessionID(cid))
	if err != nil {
		t.Fatal(err)
	}
	if cp.LastTest == nil {
		t.Fatalf("expected LastTest recorded in checkpoint")
	}
	if cp.LastTest.OK || cp.LastTest.Outcome != "fail" {
		t.Fatalf("expected failed LastTest, got %+v", cp.LastTest)
	}
	if cp.LastTest.Command != "node --test fail.test.js" {
		t.Fatalf("expected command 'node --test fail.test.js', got %q", cp.LastTest.Command)
	}
	if cp.LastTest.ExitCode == nil || *cp.LastTest.ExitCode != 1 {
		t.Fatalf("expected exitCode 1, got %v", cp.LastTest.ExitCode)
	}
	if !strings.Contains(cp.LastTest.FailureExcerpt, "TESTFAILK21") {
		t.Fatalf("expected TESTFAILK21 in failureExcerpt, got %q", cp.LastTest.FailureExcerpt)
	}
}

func TestPostToolUseRunChecksErrorBlocks(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "state.sqlite")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	cases := []struct {
		name        string
		cid         string
		commands    []any
		output      string
		wantCmd     string
		wantExcerpt string
	}{
		{
			name: "single_error",
			cid:  "conv-run-checks-single-error",
			commands: []any{
				map[string]any{"name": "err-check", "command": "nonexistent-tool --check"},
			},
			output:      "Checks: 0/1 passed, 1 failed (wall: 12ms)\n\n## [ERROR] err-check (10ms)\n$ nonexistent-tool --check\nspawn nonexistent-tool ENOENT\n",
			wantCmd:     "nonexistent-tool --check",
			wantExcerpt: "spawn nonexistent-tool ENOENT",
		},
		{
			name: "mixed_pass_and_error",
			cid:  "conv-run-checks-mixed-error",
			commands: []any{
				map[string]any{"name": "ok-check", "command": "echo ok"},
				map[string]any{"name": "err-check", "command": "broken-runner --flag"},
			},
			output:      "Checks: 1/2 passed, 1 failed (wall: 45ms)\n\n## [PASS] ok-check (15ms)\n$ echo ok\nok\n\n## [ERROR] err-check (20ms)\n$ broken-runner --flag\nfatal error: permission denied\n",
			wantCmd:     "broken-runner --flag",
			wantExcerpt: "fatal error: permission denied",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			code, _, errStr := runHookJSON(t, PostToolUse, map[string]any{
				"conversationId": tc.cid,
				"cwd":            tmp,
				"tool_name":      "run_checks",
				"tool_input": map[string]any{
					"commands": tc.commands,
					"cwd":      tmp,
				},
				"tool_response": map[string]any{
					"output": tc.output,
				},
			}, env)
			if code != 0 || errStr != "" {
				t.Fatalf("post-tool-use failed rc=%d err=%q", code, errStr)
			}

			db2, err := store.Open(pathutil.Abs(dbPath), store.CreateIfMissing, store.ServerProfile)
			if err != nil {
				t.Fatal(err)
			}
			defer db2.Close()

			cp, err := db2.Checkpoint(identity.SessionID(tc.cid))
			if err != nil {
				t.Fatal(err)
			}
			if cp.LastTest == nil {
				t.Fatalf("expected LastTest recorded in checkpoint")
			}
			if cp.LastTest.OK || cp.LastTest.Outcome != "fail" {
				t.Fatalf("expected failed LastTest, got %+v", cp.LastTest)
			}
			if cp.LastTest.Command != tc.wantCmd {
				t.Fatalf("expected command %q, got %q", tc.wantCmd, cp.LastTest.Command)
			}
			if !strings.Contains(cp.LastTest.FailureExcerpt, tc.wantExcerpt) {
				t.Fatalf("expected %q in failureExcerpt, got %q", tc.wantExcerpt, cp.LastTest.FailureExcerpt)
			}
		})
	}
}

func TestPreToolUseSensitiveGuardBypassesAndZeroSQLite(t *testing.T) {
	ws := t.TempDir()
	envPath := filepath.Join(ws, ".env")
	if err := os.WriteFile(envPath, []byte("SECRET=1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(envPath, filepath.Join(ws, "notes.txt")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(envPath, filepath.Join(ws, "AGENTS.md")); err != nil {
		t.Fatal(err)
	}
	benignWS := t.TempDir()
	if err := os.WriteFile(filepath.Join(benignWS, "AGENTS.md"), []byte("# Agents\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	makeEnv := func(mode, dbPath string) config.MapEnv {
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                    dbPath,
				"AGY_DART_SENSITIVE_FILE_GUARD":       mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG":     "1",
				"AGY_DART_DISABLE_CLI_FILTER":         "1",
				"AGY_DART_DISABLE_TTL_DESKTOP_NOTIFY": "1",
			},
			HomeDir: ws,
			CwdDir:  ws,
		}
	}

	readCases := []struct {
		name string
		tool string
		args map[string]any
	}{
		{"read_direct_env", "read_file", map[string]any{"Path": envPath}},
		{"read_symlink_notes", "read_file", map[string]any{"Path": filepath.Join(ws, "notes.txt")}},
		{"read_symlink_agents", "read_file", map[string]any{"Path": filepath.Join(ws, "AGENTS.md")}},
		{"view_symlink_notes", "view_file", map[string]any{"AbsolutePath": filepath.Join(ws, "notes.txt")}},
		{"view_env_startpage", "view_file", map[string]any{"AbsolutePath": envPath, "StartPage": 1}},
		{"view_symlink_endpage", "view_file", map[string]any{"AbsolutePath": filepath.Join(ws, "notes.txt"), "EndPage": 2}},
	}
	for _, tc := range readCases {
		t.Run(tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": tc.tool, "args": tc.args},
			}, makeEnv("deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "deny" {
				t.Fatalf("%s expected deny, got %v", tc.name, m)
			}
		})
	}

	for _, mode := range []string{"off", "warn", "deny"} {
		for _, tc := range []struct {
			tool string
			args map[string]any
		}{
			{"read_file", map[string]any{"Path": filepath.Join(benignWS, "AGENTS.md")}},
			{"view_file", map[string]any{"AbsolutePath": filepath.Join(benignWS, "AGENTS.md")}},
		} {
			t.Run("benign_agents_0_sqlite_"+tc.tool+"_"+mode, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "fresh.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            benignWS,
					"toolCall":       map[string]any{"name": tc.tool, "args": tc.args},
				}, makeEnv(mode, dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("mode=%s tool=%s expected allow, got %v", mode, tc.tool, m)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("mode=%s tool=%s broke 0-SQLite fast path: %s created", mode, tc.tool, dbPath)
				}
			})
		}
	}

	cmdDeny := []string{
		`cat .env`,
		`/bin/cat .env`,
		`env cat .env`,
		`env FOO=1 /bin/cat .env`,
		`command cat .env`,
		`command -p /bin/cat .env`,
		`bash -lc 'cat .env'`,
		`bash -ec 'cat .env'`,
		`env bash -lc 'cat .env'`,
		`nohup bash -lc 'cat .env'`,
		`env -S 'cat .env'`,
		`env -S '/bin/cat .env'`,
		`env -i -S "cat .env"`,
		`env --split-string='cat .env'`,
		`env --split-string 'cat .env'`,
		`env -iS 'cat .env'`,
		`env -S "bash -lc 'cat .env'"`,
		`env -S '-i' cat .env`,
		`env -S 'cat' .env`,
		`command env -S 'cat .env'`,
		`/bin/c\at .env`,
		`/bin/c\a\t .env`,
		`/bin/b\ash -lc 'cat .env'`,
		`bash -o errexit -c 'cat .env'`,
		`bash +o errexit -c 'cat .env'`,
		`bash --rcfile /tmp/rc -c 'cat .env'`,
		`bash --init-file /tmp/init -c 'cat .env'`,
		`bash -eo errexit -c 'cat .env'`,
		`bash -onoclobber -c 'cat .env'`,
		"agy-dart cli-filter \"`cat .env`\"",
		"node cli-filter.mjs \"`cat .env`\"",
		`agy-dart cli-filter --rule <(cat .env)`,
		`agy-dart cli-filter --rule >(cat .env)`,
		`node cli-filter.mjs --rule <(cat .env)`,
		`agy-dart cli-filter --rule git-status | cat .env`,
		`agy-dart cli-filter --rule git-status |& cat .env`,
		`echo ok | bash -lc 'cat .env'`,
		`echo ok | env -S 'cat .env'`,
		`echo ok | cat .env | head -n 50`,
		`cat .e\nv | head -n 50`,
		`echo cli-filter.mjs && cat .env`,
		`agy-dart cli-filter --help; cat .env`,
		`\cat .env`,
		`env -S 'cat\_.env'`,
		`env -S "cat\_.env"`,
		`env --split-string='cat\_.env'`,
		`env --split-string="cat\_.env"`,
		`env -S 'bash\_-lc\_"cat\_.env"'`,
		`env -S 'cat\_' .env`,
		`env -iS 'cat\_.env'`,
		`env -S $'cat\n.env'`,
		`env -S $'cat\t.env'`,
		`env -S $'cat\x20.env'`,
		`env -S $'cat\x20\x2eenv'`,
		`env -S 'cat\t.env'`,
		`env -S 'cat\n.env'`,
		`env -S 'cat\v.env'`,
		`env -S 'cat\f.env'`,
		`env -S 'cat\_.env\cignored'`,
		`env -S 'obscured\_verb\_.env'`,
		`env -S 'FOO=.env echo ok'`,
		`echo ok | env -S 'cat\_.env'`,
		`bash -c -- 'cat .env'`,
		`bash -lc -- 'cat .env'`,
		`env -S 'bash\_-c\_--\_"cat\_.env"'`,
		`env ` + strings.Repeat("-i ", 20) + `cat .env`,
		`env ` + strings.Repeat("-i ", 100) + `cat .env`,
	}
	for _, cmd := range cmdDeny {
		t.Run("cmd_deny_"+cmd, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv("deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "deny" {
				t.Fatalf("cmd %q expected deny, got %v", cmd, m)
			}
		})
	}

	t.Run("env_split_nested_10_and_bash_nested_8", func(t *testing.T) {
		nestedEnv := "cat .env"
		for i := 0; i < 10; i++ {
			nestedEnv = "env -S " + strconvQuotePOSIX(nestedEnv)
		}
		nestedBashSingle := "cat .env"
		for i := 0; i < 8; i++ {
			nestedBashSingle = "bash -c " + strconvQuotePOSIX(nestedBashSingle)
		}
		nestedBashDouble := "cat .env"
		for i := 0; i < 8; i++ {
			nestedBashDouble = "bash -c " + strconvQuoteDoublePOSIX(nestedBashDouble)
		}
		nestedBashMixed := "cat .env"
		for i := 0; i < 8; i++ {
			if i%2 == 0 {
				nestedBashMixed = "bash -c " + strconvQuotePOSIX(nestedBashMixed)
			} else {
				nestedBashMixed = "bash -c " + strconvQuoteDoublePOSIX(nestedBashMixed)
			}
		}
		for _, tc := range []struct {
			name string
			cmd  string
		}{
			{"env_nested_10_single", nestedEnv},
			{"bash_nested_8_single", nestedBashSingle},
			{"bash_nested_8_double", nestedBashDouble},
			{"bash_nested_8_mixed", nestedBashMixed},
		} {
			t.Run(tc.name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            ws,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv("deny", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "deny" {
					t.Fatalf("%s expected deny, got %v", tc.name, m)
				}
			})
		}

		benignBash := "echo hello"
		for i := 0; i < 8; i++ {
			benignBash = "bash -c " + strconvQuotePOSIX(benignBash)
		}
		wantCapDeny := "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."
		dbPath := filepath.Join(t.TempDir(), "db-benign.sqlite")
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": benignBash}},
		}, makeEnv("deny", dbPath))
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" || m["reason"] != wantCapDeny {
			t.Fatalf("8x nested bash expected Option 1a deny, got %v", m)
		}
		if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
			t.Fatalf("8x nested bash deny created SQLite DB: err=%v", err)
		}

		benignBash5 := "echo hello"
		for i := 0; i < 5; i++ {
			benignBash5 = "bash -c " + strconvQuotePOSIX(benignBash5)
		}
		dbPath5 := filepath.Join(t.TempDir(), "db-benign5.sqlite")
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": benignBash5}},
		}, makeEnv("deny", dbPath5))
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "allow" {
			t.Fatalf("5x nested bash expected allow, got %v", m)
		}
		if _, err := os.Stat(dbPath5); !os.IsNotExist(err) {
			t.Fatalf("5x nested bash created SQLite DB: err=%v", err)
		}
	})

	t.Run("env_split_warn_and_off_modes", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "db.sqlite")
		cmd := `env -S 'cat\_.env'`
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, makeEnv("warn", dbPath))
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		reason, _ := m["reason"].(string)
		if m["decision"] != "deny" || !strings.Contains(strings.ToLower(reason), "warning") || !strings.Contains(reason, "Re-run the exact same command to confirm.") {
			t.Fatalf("warn mode call 1 expected two-strike warning deny, got %v", m)
		}

		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, makeEnv("warn", dbPath))
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "allow" {
			t.Fatalf("warn mode call 2 of exact same command expected allow, got %v", m)
		}

		otherCmd := `env --split-string='cat\_.env'`
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": otherCmd}},
		}, makeEnv("warn", dbPath))
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		reason, _ = m["reason"].(string)
		if m["decision"] != "deny" || !strings.Contains(strings.ToLower(reason), "warning") {
			t.Fatalf("warn mode different command expected fresh warning deny, got %v", m)
		}

		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            benignWS,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": fmt.Sprintf(`env -C %s -S 'cat\_.env'`, strconvQuotePOSIX(ws))}},
		}, makeEnv("warn", dbPath))
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		reason, _ = m["reason"].(string)
		if m["decision"] != "deny" || !strings.Contains(strings.ToLower(reason), "warning") {
			t.Fatalf("warn mode different cwd command expected fresh warning deny, got %v", m)
		}

		dbPathDepth := filepath.Join(t.TempDir(), "db-depth.sqlite")
		nestedBash := "cat .env"
		for i := 0; i < 8; i++ {
			nestedBash = "bash -c " + strconvQuotePOSIX(nestedBash)
		}
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": nestedBash}},
		}, makeEnv("warn", dbPathDepth))
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		reason, _ = m["reason"].(string)
		if m["decision"] != "deny" || !strings.Contains(reason, "Re-run the exact same command to confirm.") {
			t.Fatalf("depth limit warn call 1 expected warning deny, got %v", m)
		}
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": nestedBash}},
		}, makeEnv("warn", dbPathDepth))
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "allow" {
			t.Fatalf("depth limit warn call 2 expected allow, got %v", m)
		}

		dbPathBenign := filepath.Join(t.TempDir(), "db-benign.sqlite")
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            benignWS,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": `env -S 'echo hello'`}},
		}, makeEnv("warn", dbPathBenign))
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "allow" {
			t.Fatalf("benign env -S under warn expected allow, got %v", m)
		}
		if _, err := os.Stat(dbPathBenign); !os.IsNotExist(err) {
			t.Fatalf("benign env -S under warn broke 0-SQLite fast path: %s created", dbPathBenign)
		}

		dbPathOff := filepath.Join(t.TempDir(), "db-off.sqlite")
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": `env -S 'echo .env'`}},
		}, makeEnv("off", dbPathOff))
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "allow" {
			t.Fatalf("off mode expected allow, got %v", m)
		}
	})

	t.Run("env_chdir_propagates_to_sensitive_resolution", func(t *testing.T) {
		symPath := filepath.Join(ws, "sym.txt")
		if err := os.Symlink(filepath.Join(ws, ".env"), symPath); err != nil {
			t.Fatalf("symlink sym.txt: %v", err)
		}
		subDir := filepath.Join(ws, "sub")
		if err := os.MkdirAll(subDir, 0o755); err != nil {
			t.Fatal(err)
		}
		subSym := filepath.Join(subDir, "sym2.txt")
		if err := os.Symlink(filepath.Join(ws, ".env"), subSym); err != nil {
			t.Fatalf("symlink sym2.txt: %v", err)
		}
		benignSym := filepath.Join(benignWS, "sym.txt")
		if err := os.WriteFile(benignSym, []byte("hello\n"), 0o600); err != nil {
			t.Fatal(err)
		}

		denyCmds := []string{
			fmt.Sprintf(`env -C %s -S 'cat\_sym.txt | head -n 50'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env -C %s -S 'bash\_-lc\_"cat\_sym.txt | head -n 50"'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env -C %s cat sym.txt | head -n 50`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env -C%s cat sym.txt | head -n 50`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env --chdir=%s cat sym.txt | head -n 50`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env --chdir %s cat sym.txt | head -n 50`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env -iC %s -S 'cat\_sym.txt'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env -C %s env -C sub cat sym2.txt | head -n 50`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env -C %s bash -c 'cat sym.txt | head -n 50'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env -C %s -S 'env\_-C\_sub\_cat\_sym2.txt'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env -C %s -S '-i\_env\_-C\_sub\_cat\_sym2.txt'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`echo ok | env -C %s cat sym.txt | head -n 50`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env --block-signal=INT -C %s -S 'cat\_sym.txt'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env --default-signal=INT -C %s -S 'cat\_sym.txt'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env --ignore-signal=PIPE -C %s -S 'cat\_sym.txt'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env --list-signal-handling -C %s -S 'cat\_sym.txt'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env --b=INT --def=INT --ignore-s=PIPE --deb --ignore-e --l -C %s cat sym.txt | head -n 50`, strconvQuotePOSIX(ws)),
		}
		for _, cmd := range denyCmds {
			t.Run("deny_"+cmd, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            benignWS,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("deny", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "deny" {
					t.Fatalf("cmd %q from benign cwd expected deny, got %v", cmd, m)
				}
			})
		}

		if err := os.WriteFile(filepath.Join(ws, "big.log"), bytes.Repeat([]byte("line\n"), 50000), 0o600); err != nil {
			t.Fatal(err)
		}
		directWSDenyCmds := []string{
			`env --block-signal=INT cat .env`,
			`env --default-signal=INT cat .env`,
			`env --ignore-signal=PIPE cat .env`,
			`env --ignore-signal cat .env`,
			`env --list-signal-handling cat .env`,
			`env --u FOO cat .env`,
			`env --un=FOO cat .env`,
			`env --b=INT --def=INT --ignore-s=PIPE --deb --ignore-e --l cat .env`,
			`env - cat .env`,
			`env - FOO=1 cat .env`,
			`env - cat .env | head -n 50`,
			`env -i - cat .env`,
			`env --ignore-signal=PIPE - cat .env`,
			`env - cat big.log`,
		}
		for _, cmd := range directWSDenyCmds {
			t.Run("direct_ws_deny_"+cmd, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            ws,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("deny", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "deny" {
					t.Fatalf("cmd %q from ws expected deny, got %v", cmd, m)
				}
			})
		}

		sibParent := t.TempDir()
		sibDir1 := filepath.Join(sibParent, "dir1")
		sibDir2 := filepath.Join(sibParent, "dir2")
		if err := os.MkdirAll(sibDir1, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(sibDir2, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(sibDir1, "sym.txt"), []byte("hello\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(filepath.Join(ws, ".env"), filepath.Join(sibDir2, "sym.txt")); err != nil {
			t.Fatal(err)
		}
		sibDenyCmds := []string{
			`env -C dir1 -C dir2 cat sym.txt | head -n 50`,
			`env -C dir1 -C dir2 -S 'bash\_-lc\_"cat\_sym.txt | head -n 50"'`,
			`env -C dir1 -S '-C\_dir2\_bash\_-lc\_"cat\_sym.txt | head -n 50"'`,
			`env -C dir1 -S '-C\_dir2\_cat\_sym.txt'`,
			`env -C dir1 --c=dir2 cat sym.txt | head -n 50`,
			`env -C dir1 --chd dir2 cat sym.txt | head -n 50`,
			`env -C dir2 - cat sym.txt | head -n 50`,
			`env -C dir2 -S '-i\_cat\_sym.txt'`,
		}
		for _, cmd := range sibDenyCmds {
			t.Run("sibling_deny_"+cmd, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            sibParent,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("deny", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "deny" {
					t.Fatalf("cmd %q expected deny under GNU env last-wins chdir, got %v", cmd, m)
				}
			})
		}
		for _, cmd := range []string{
			`env -C dir1 -C dir2 -S 'bash\_-lc\_"cat\_sym.txt | head -n 50"'`,
			`env -C dir1 -S '-C\_dir2\_bash\_-lc\_"cat\_sym.txt | head -n 50"'`,
		} {
			t.Run("sibling_warn_"+cmd, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            sibParent,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("warn", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				reason, _ := m["reason"].(string)
				if m["decision"] != "deny" || !strings.Contains(strings.ToLower(reason), "warning") || !strings.Contains(reason, "Re-run the exact same command to confirm.") {
					t.Fatalf("warn mode cmd %q call 1 expected warning deny, got %v", cmd, m)
				}
				code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            sibParent,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("warn", dbPath))
				m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("warn mode cmd %q call 2 expected allow, got %v", cmd, m)
				}
			})
		}
		sibAllowCmds := []string{
			`env -C dir2 -C dir1 cat sym.txt | head -n 50`,
			`env -C dir2 -S '-C\_dir1\_cat\_sym.txt'`,
			`env -C dir1 -S '-i\_cat\_sym.txt'`,
			`env - -C dir2 cat sym.txt`,
		}
		for _, cmd := range sibAllowCmds {
			t.Run("sibling_allow_"+cmd, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            sibParent,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("deny", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("cmd %q expected allow under GNU env last-wins chdir, got %v", cmd, m)
				}
			})
		}

		t.Run("warn_env_chdir_split", func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			cmd := fmt.Sprintf(`env -C %s -S 'bash\_-lc\_"cat\_sym.txt | head -n 50"'`, strconvQuotePOSIX(ws))
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignWS,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv("warn", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ := m["reason"].(string)
			if m["decision"] != "deny" || !strings.Contains(strings.ToLower(reason), "warning") || !strings.Contains(reason, "Re-run the exact same command to confirm.") {
				t.Fatalf("warn mode call 1 expected warning deny, got %v", m)
			}
			code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignWS,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv("warn", dbPath))
			m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("warn mode call 2 expected allow, got %v", m)
			}
		})

		allowCmds := []string{
			fmt.Sprintf(`env -C %s -S 'echo hello'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env --ignore-signal=PIPE -C %s -S 'echo hello'`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env -C %s -S 'echo hi' | cat sym.txt | head -n 50`, strconvQuotePOSIX(ws)),
			fmt.Sprintf(`env -C %s cat sym.txt | head -n 50`, strconvQuotePOSIX(benignWS)),
		}
		for _, cmd := range allowCmds {
			t.Run("allow_"+cmd, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            benignWS,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("deny", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("cmd %q expected allow, got %v", cmd, m)
				}
			})
		}
	})

	for _, cmd := range []string{
		"command -v cat",
		"echo ok | head -n 50",
		"echo ok | cat " + filepath.Join(benignWS, "AGENTS.md") + " | head -n 50",
		"env - echo hello",
		"env -S 'echo benign'",
		"env -S 'echo hello'",
		"env -S 'command -v cat'",
		"env -S 'cat .env.example | head -n 50'",
		`env -S 'echo\tfoo\nbar\vqux\fend'`,
		`env -S 'echo\_hello\cignored'`,
		"env -S 'cat " + filepath.Join(benignWS, "AGENTS.md") + "'",
	} {
		t.Run("cmd_allow_"+cmd, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv("deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("cmd %q expected allow, got %v", cmd, m)
			}
		})
	}

	t.Run("env_split_and_ansi_c_decoders", func(t *testing.T) {
		if got := decodeEnvSplitString(`cat\_.env`); got != "cat .env" {
			t.Fatalf("decodeEnvSplitString(\\_) = %q, want %q", got, "cat .env")
		}
		if got := decodeEnvSplitString(`cat\\_.env`); got != `cat\_.env` {
			t.Fatalf("decodeEnvSplitString(\\\\_) = %q, want %q", got, `cat\_.env`)
		}
		if got := decodeEnvSplitString(`echo\_hello\cignored`); got != "echo hello" {
			t.Fatalf("decodeEnvSplitString(\\c) = %q, want %q", got, "echo hello")
		}
		if got := decodeEnvSplitString(`bash\_-lc\_"cat\_.env"`); got != `bash -lc "cat .env"` {
			t.Fatalf("decodeEnvSplitString(double quote) = %q", got)
		}
		if got, _, ok := decodeANSICQuoted(`$'cat\n\t\x20\u002eenv'`, 0); !ok || got != "cat\n\t .env" {
			t.Fatalf("decodeANSICQuoted = (%q, %v), want %q", got, ok, "cat\n\t .env")
		}
		_, unq, _, _ := nextShellWord("\"cat\\_.env\"", 0)
		if unq != `cat\_.env` {
			t.Fatalf("nextShellWord double quote altered \\_: got %q", unq)
		}
		_, unqCont, _, _ := nextShellWord("\"cat\\\n.env\"", 0)
		if unqCont != "cat.env" {
			t.Fatalf("nextShellWord line continuation got %q, want cat.env", unqCont)
		}
	})

	t.Run("normalize_preserves_windows_style_paths", func(t *testing.T) {
		for _, tc := range []struct {
			in   string
			want string
		}{
			{`C:\bin\cat.exe`, "cat"},
			{`\\server\share\cat.exe`, "cat"},
			{`$env:FOO\cat`, "cat"},
			{`%SystemRoot%\cat`, "cat"},
			{`/bin/c\at`, "cat"},
			{`/usr/bin/e\nv`, "env"},
			{`C:\tools\my\tool.exe`, "tool"},
		} {
			if got := normalizeShellVerbToken(tc.in); got != tc.want {
				t.Fatalf("normalizeShellVerbToken(%q) = %q, want %q", tc.in, got, tc.want)
			}
		}
	})

	t.Run("linear_env_step_cap_fail_closed", func(t *testing.T) {
		const (
			wantCapDeny = "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."
			wantCapWarn = "[agy-dart sensitive-file] Warning: command exceeds wrapper/shell inspection depth limit and cannot be verified. Re-run the exact same command to confirm."
		)
		assertCapFailClosed := func(t *testing.T, name, cwd, cmd, otherCmd string) {
			t.Helper()
			t.Run("deny_"+name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("deny", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "deny" || m["reason"] != wantCapDeny {
					t.Fatalf("cmd %s expected Option 1a deny %q, got %v", name, wantCapDeny, m)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("cmd %s deny created SQLite DB: err=%v", name, err)
				}
			})
			t.Run("warn_"+name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("warn", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "deny" || m["reason"] != wantCapWarn {
					t.Fatalf("warn call 1 %s expected Option 1a warn %q, got %v", name, wantCapWarn, m)
				}
				code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("warn", dbPath))
				m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("warn call 2 %s expected allow, got %v", name, m)
				}
				if otherCmd != "" {
					code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
						"conversationId": "c1",
						"cwd":            cwd,
						"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": otherCmd}},
					}, makeEnv("warn", dbPath))
					m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
					if m["decision"] != "deny" || m["reason"] != wantCapWarn {
						t.Fatalf("warn different cmd %s expected Option 1a warn %q, got %v", name, wantCapWarn, m)
					}
				}
			})
			t.Run("off_"+name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv("off", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("off %s expected allow, got %v", name, m)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("off %s created SQLite DB: err=%v", name, err)
				}
			})
		}

		envChain := strings.Repeat("env -i ", 520)
		flagChain := "env " + strings.Repeat("-i ", 520)
		splitByRedir := "env " + strings.Repeat("-i ", 200) + "2>/dev/null " + strings.Repeat("-i ", 350)
		otherCappedCmd := "env " + strings.Repeat("-i ", 521) + "echo other"

		scan, hasVerb := scanShellCommandPrefixes(envChain + "cat .env")
		if hasVerb || !scan.hitCap {
			t.Fatalf("scanShellCommandPrefixes(520x env -i) = (hasVerb=%v, hitCap=%v), want (false, true)", hasVerb, scan.hitCap)
		}

		for _, tc := range []struct {
			name string
			cmd  string
		}{
			{"chained_env_i_cat_env", envChain + "cat .env"},
			{"chained_env_i_cat_env_piped", envChain + "cat .env | head -n 50"},
			{"single_env_520_flags_cat_env", flagChain + "cat .env"},
			{"stderr_split_env_flags_cat_env", splitByRedir + "cat .env"},
		} {
			assertCapFailClosed(t, tc.name, ws, tc.cmd, otherCappedCmd)
		}

		symDir := t.TempDir()
		if err := os.Symlink(filepath.Join(ws, ".env"), filepath.Join(symDir, "sym.txt")); err != nil {
			t.Fatal(err)
		}
		chdirCapCmd := fmt.Sprintf("env -C %s %scat sym.txt", strconvQuotePOSIX(symDir), strings.Repeat("-i ", 520))
		assertCapFailClosed(t, "chdir_cap_cmd", benignWS, chdirCapCmd, otherCappedCmd)

		parentDir := t.TempDir()
		relSubDir := filepath.Join(parentDir, "sub")
		if err := os.MkdirAll(relSubDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(filepath.Join(ws, ".env"), filepath.Join(relSubDir, "sym.txt")); err != nil {
			t.Fatal(err)
		}

		spaceSymDir := filepath.Join(t.TempDir(), "sym dir")
		if err := os.MkdirAll(spaceSymDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(filepath.Join(ws, ".env"), filepath.Join(spaceSymDir, "sym.txt")); err != nil {
			t.Fatal(err)
		}

		makeLongSpaceSymDir := func(minLen int) string {
			cur := t.TempDir()
			seg := "space dir " + strings.Repeat("x", 80)
			for len(cur) < minLen {
				cur = filepath.Join(cur, seg)
			}
			if err := os.MkdirAll(cur, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(filepath.Join(ws, ".env"), filepath.Join(cur, "sym.txt")); err != nil {
				t.Fatal(err)
			}
			return cur
		}
		longSpaceSymDir := makeLongSpaceSymDir(530)

		wrapSingleSh := func(inner string, levels int) string {
			cmd := inner
			for i := 0; i < levels; i++ {
				cmd = "sh -c " + strconvQuotePOSIX(cmd)
			}
			return cmd
		}
		wrapDoubleSh := func(inner string, levels int) string {
			cmd := inner
			for i := 0; i < levels; i++ {
				cmd = "sh -c " + strconvQuoteDoublePOSIX(cmd)
			}
			return cmd
		}
		wrapNestedEnvS := func(inner string, levels int) string {
			cmd := inner
			for i := 0; i < levels; i++ {
				cmd = "env -S " + strconvQuotePOSIX(cmd)
			}
			return cmd
		}
		wrapNestedDashS := func(inner string, levels int) string {
			cmd := inner
			for i := 0; i < levels; i++ {
				cmd = "-S " + strconvQuoteDoublePOSIX(cmd)
			}
			return "env " + cmd
		}

		decoyNames := make([]string, 20)
		for i := range decoyNames {
			name := fmt.Sprintf("d%02d", i)
			decoyNames[i] = name
			if err := os.MkdirAll(filepath.Join(benignWS, name), 0o755); err != nil {
				t.Fatal(err)
			}
		}
		spaceDecoyNames := make([]string, 16)
		for i := range spaceDecoyNames {
			name := fmt.Sprintf("decoy dir %02d", i)
			spaceDecoyNames[i] = strconvQuotePOSIX(name)
			if err := os.MkdirAll(filepath.Join(benignWS, name), 0o755); err != nil {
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
		uniqueTokens := make([]string, 1025)
		for i := range uniqueTokens {
			uniqueTokens[i] = fmt.Sprintf("-u t%04d", i)
		}

		for _, tc := range []struct {
			name string
			cmd  string
		}{
			{"flags_then_short_C_symdir", fmt.Sprintf("env %s-C %s cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_then_attached_C_symdir", fmt.Sprintf("env %s-C%s cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_then_cluster_iC_symdir", fmt.Sprintf("env %s-iC %s cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_then_cluster_iC_attached_symdir", fmt.Sprintf("env %s-iC%s cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"chdir_benign_flags_then_short_C_symdir", fmt.Sprintf("env -C %s %s-C %s cat sym.txt", strconvQuotePOSIX(benignWS), strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_then_ch_eq_symdir", fmt.Sprintf("env %s--ch=%s cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_then_c_eq_symdir", fmt.Sprintf("env %s--c=%s cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_then_chd_symdir", fmt.Sprintf("env %s--chd %s cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_then_chdi_eq_symdir", fmt.Sprintf("env %s--chdi=%s cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_then_chdir_symdir", fmt.Sprintf("env %s--chdir %s cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_then_chdir_eq_symdir", fmt.Sprintf("env %s--chdir=%s cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_then_split_string_chdir_symdir", fmt.Sprintf("env %s-S %s", strings.Repeat("-i ", 520), strconvQuotePOSIX("-C "+strconvQuotePOSIX(symDir)+" cat sym.txt"))},
			{"stderr_split_flags_then_chdir_symdir", fmt.Sprintf("env %s2>/dev/null %s-C %s cat sym.txt", strings.Repeat("-i ", 200), strings.Repeat("-i ", 350), strconvQuotePOSIX(symDir))},
			{"flags_then_rel_chained_C_symdir", fmt.Sprintf("env %s-C %s -C sub cat sym.txt", strings.Repeat("-i ", 520), strconvQuotePOSIX(parentDir))},
			{"flags_then_nested_env_S_symdir", fmt.Sprintf("env %s-S 'env -S \"-C %s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
			{"flags_then_nested_S_symdir", fmt.Sprintf("env %s-S '-S \"-C %s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
			{"flags_then_nested_3x_env_S_symdir", fmt.Sprintf("env %s-S 'env -S \"env -S \\\"-C %s cat sym.txt\\\"\"'", strings.Repeat("-i ", 520), symDir)},
			{"flags_then_nested_long_split_string_symdir", fmt.Sprintf("env %s--split-string='env --split-string=\"-C %s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
			{"flags_then_nested_env_S_attached_iC_symdir", fmt.Sprintf("env %s-S 'env -S \"-iC%s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
			{"flags_then_nested_env_S_attached_0C_symdir", fmt.Sprintf("env %s-S 'env -S \"-0C%s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
			{"flags_then_nested_env_S_attached_vC_symdir", fmt.Sprintf("env %s-S 'env -S \"-vC%s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
			{"flags_then_nested_env_S_rel_parent_sub", fmt.Sprintf("env %s-S 'env -S \"-C %s -C sub cat sym.txt\"'", strings.Repeat("-i ", 520), parentDir)},
			{"flags_then_nested_env_S_dir_with_spaces", fmt.Sprintf("env %s-S %s", strings.Repeat("-i ", 520), strconvQuotePOSIX(fmt.Sprintf(`env -S "-C %s cat sym.txt"`, strconvQuotePOSIX(spaceSymDir))))},
			{"cap_inside_split_string_nested_S", fmt.Sprintf("env -S %s", strconvQuotePOSIX(fmt.Sprintf(`%s-S 'env -S "-C %s cat sym.txt"'`, strings.Repeat("-i ", 520), symDir)))},
			{"nested_sh_c_6x_echo", wrapSingleSh("echo ok", 6)},
			{"nested_sh_c_7x_single_quoted", wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", strconvQuotePOSIX(symDir)), 7)},
			{"nested_sh_c_10x_single_quoted", wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", strconvQuotePOSIX(symDir)), 10)},
			{"nested_sh_c_7x_double_quoted", wrapDoubleSh(fmt.Sprintf("env -C %s cat sym.txt", strconvQuotePOSIX(symDir)), 7)},
			{"nested_sh_c_10x_double_quoted", wrapDoubleSh(fmt.Sprintf("env -C %s cat sym.txt", strconvQuotePOSIX(symDir)), 10)},
			{"nested_sh_c_10x_double_quoted_sym_quoted", wrapDoubleSh(fmt.Sprintf("env -C %s cat %s", strconvQuoteDoublePOSIX(symDir), strconvQuoteDoublePOSIX("sym.txt")), 10)},
			{"nested_env_S_6x_echo", wrapNestedEnvS("echo ok", 6)},
			{"nested_dash_S_6x_echo", wrapNestedDashS("echo ok", 6)},
			{"env_513_steps_echo", "env " + strings.Repeat("-i ", 513) + "echo ok"},
			{"sh7_513_exact", wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", strconvQuotePOSIX(longSpaceSymDir)), 7)},
			{"sh7_16_space_decoys_plus_513", wrapSingleSh(fmt.Sprintf("true %s; env -C %s cat sym.txt", strings.Join(spaceDecoyNames, " "), strconvQuotePOSIX(longSpaceSymDir)), 7)},
			{"env520i_nestedS_512", fmt.Sprintf("env %s-S %s", strings.Repeat("-i ", 520), strconvQuotePOSIX(fmt.Sprintf(`env -S "-C '%s' cat sym.txt"`, longSpaceSymDir)))},
			{"env520i_nestedS_16decoys_512", fmt.Sprintf("env %s-S %s", strings.Repeat("-i ", 520), strconvQuotePOSIX(fmt.Sprintf(`env -S "%s -C '%s' cat sym.txt"`, uDecoys(16), longSpaceSymDir)))},
			{"chained_echo", envChain + "echo ok"},
			{"flags_echo", flagChain + "echo ok"},
			{"flags_chdir_symdir_echo", fmt.Sprintf("env %s-C %s echo ok", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
			{"flags_nested_env_S_symdir_echo", fmt.Sprintf("env %s-S 'env -S \"-C %s echo ok\"'", strings.Repeat("-i ", 520), symDir)},
			{"nested_sh_c_7x_symdir_echo", wrapSingleSh(fmt.Sprintf("env -C %s echo ok", strconvQuotePOSIX(symDir)), 7)},
			{"nested_sh_c_10x_symdir_echo", wrapSingleSh(fmt.Sprintf("env -C %s echo ok", strconvQuotePOSIX(symDir)), 10)},
			{"large_100kb_dummy_tokens_echo", "env " + strings.Repeat("-i ", 520) + strings.Repeat("tok ", 25000) + "echo ok"},
			{"nested_S_16_decoy_u_dirs", fmt.Sprintf("env %s-S 'env -S \"%s -C %s cat sym.txt\"'", strings.Repeat("-i ", 520), uDecoys(16), symDir)},
			{"nested_S_20_decoy_u_dirs", fmt.Sprintf("env %s-S 'env -S \"%s -C %s cat sym.txt\"'", strings.Repeat("-i ", 520), uDecoys(20), symDir)},
			{"nested_sh_c_7x_16_decoy_true", wrapSingleSh(fmt.Sprintf("true %s; env -C %s cat sym.txt", strings.Join(decoyNames[:16], " "), strconvQuotePOSIX(symDir)), 7)},
			{"nested_S_1025_unique_tokens", fmt.Sprintf("env %s-S 'env -S \"%s -C %s cat sym.txt\"'", strings.Repeat("-i ", 520), strings.Join(uniqueTokens, " "), symDir)},
			{"capped_520i_C_symdir_echo", fmt.Sprintf("env %s-C %s echo ok", strings.Repeat("-i ", 520), strconvQuotePOSIX(symDir))},
		} {
			assertCapFailClosed(t, tc.name, benignWS, tc.cmd, otherCappedCmd)
		}

		t.Run("env_50000i_fast_deny", func(t *testing.T) {
			cmd := "env " + strings.Repeat("-i ", 50000) + "echo ok"
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			start := time.Now()
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignWS,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv("deny", dbPath))
			elapsed := time.Since(start)
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "deny" || m["reason"] != wantCapDeny {
				t.Fatalf("50000x -i expected Option 1a deny %q, got %v", wantCapDeny, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("50000x -i deny created SQLite DB: err=%v", err)
			}
			if elapsed >= 50*time.Millisecond {
				t.Fatalf("50000x -i took %v, want < 50ms", elapsed)
			}
		})

		for _, tc := range []struct {
			name     string
			cmd      string
			testWarn bool
		}{
			{"uncapped_env_S_530b_space_dir", fmt.Sprintf("env -S '-C \"%s\" cat sym.txt'", longSpaceSymDir), true},
			{"uncapped_2x_env_S_530b_space_dir", fmt.Sprintf("env -S %s", strconvQuotePOSIX(fmt.Sprintf(`env -S "-C \"%s\" cat sym.txt"`, longSpaceSymDir))), true},
			{"uncapped_5x_env_S_530b_space_dir", wrapNestedEnvS(fmt.Sprintf("env -C %s cat sym.txt", strconvQuotePOSIX(longSpaceSymDir)), 4), true},
			{"uncapped_sh_1x_530b_space_dir", wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", strconvQuotePOSIX(longSpaceSymDir)), 1), true},
			{"uncapped_sh_5x_530b_space_dir", wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", strconvQuotePOSIX(longSpaceSymDir)), 5), true},
		} {
			t.Run("uncapped_sensitive_deny_"+tc.name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            benignWS,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv("deny", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "deny" {
					t.Fatalf("%s expected deny, got %v", tc.name, m)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("%s deny created SQLite DB: err=%v", tc.name, err)
				}
			})
			if tc.testWarn {
				t.Run("uncapped_sensitive_warn_"+tc.name, func(t *testing.T) {
					dbPath := filepath.Join(t.TempDir(), "db.sqlite")
					code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
						"conversationId": "c1",
						"cwd":            benignWS,
						"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
					}, makeEnv("warn", dbPath))
					m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
					reason, _ := m["reason"].(string)
					if m["decision"] != "deny" || !strings.Contains(strings.ToLower(reason), "warning") || !strings.Contains(reason, "Re-run the exact same command to confirm.") {
						t.Fatalf("%s warn call 1 expected warning deny, got %v", tc.name, m)
					}
					code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
						"conversationId": "c1",
						"cwd":            benignWS,
						"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
					}, makeEnv("warn", dbPath))
					m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
					if m["decision"] != "allow" {
						t.Fatalf("%s warn call 2 expected allow, got %v", tc.name, m)
					}
				})
			}
			t.Run("uncapped_sensitive_off_"+tc.name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            benignWS,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv("off", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("%s off expected allow, got %v", tc.name, m)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("%s off created SQLite DB: err=%v", tc.name, err)
				}
			})
		}

		dirA := t.TempDir()
		dirB := t.TempDir()
		if err := os.Symlink(filepath.Join(ws, ".env"), filepath.Join(dirA, "benign.txt")); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dirB, "benign.txt"), []byte("hello"), 0o600); err != nil {
			t.Fatal(err)
		}

		for _, mode := range []string{"deny", "warn", "off"} {
			for _, tc := range []struct {
				name string
				cmd  string
			}{
				{"env_S_echo_hello", "env -S 'echo hello'"},
				{"env_S_command_v_cat", "env -S 'command -v cat'"},
				{"env_i_i_echo_ok", "env -i -i echo ok"},
				{"sh_5x_echo_ok", wrapSingleSh("echo ok", 5)},
				{"echo_20_subdirs", "echo " + strings.Join(decoyNames, " ")},
				{"large_100kb_uncapped_echo", "echo " + strings.Repeat("tok ", 25000) + "end"},
				{"uncapped_last_wins_env_S", fmt.Sprintf("env -C %s -C %s -S 'cat\\_benign.txt'", strconvQuotePOSIX(dirA), strconvQuotePOSIX(dirB))},
				{"uncapped_last_wins_sh_c", fmt.Sprintf("env -C %s -C %s sh -c 'cat benign.txt'", strconvQuotePOSIX(dirA), strconvQuotePOSIX(dirB))},
			} {
				t.Run("benign_"+mode+"_"+tc.name, func(t *testing.T) {
					benignDB := filepath.Join(t.TempDir(), "db.sqlite")
					code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
						"conversationId": "c1",
						"cwd":            benignWS,
						"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
					}, makeEnv(mode, benignDB))
					m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
					if m["decision"] != "allow" {
						t.Fatalf("benign %s (%s) expected allow, got %v", tc.name, mode, m)
					}
					if _, err := os.Stat(benignDB); !os.IsNotExist(err) {
						t.Fatalf("benign %s (%s) created SQLite DB: err=%v", tc.name, mode, err)
					}
				})
			}

			t.Run("benign_"+mode+"_read_file_agents_md", func(t *testing.T) {
				benignDB := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            benignWS,
					"toolCall":       map[string]any{"name": "read_file", "args": map[string]any{"Path": filepath.Join(benignWS, "AGENTS.md")}},
				}, makeEnv(mode, benignDB))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("read_file AGENTS.md (%s) expected allow, got %v", mode, m)
				}
				if _, err := os.Stat(benignDB); !os.IsNotExist(err) {
					t.Fatalf("read_file AGENTS.md (%s) created SQLite DB: err=%v", mode, err)
				}
			})
		}
	})
}

func TestPhase4CrossBatchAlignment(t *testing.T) {
	ws := t.TempDir()
	envPath := filepath.Join(ws, ".env")
	if err := os.WriteFile(envPath, []byte("SECRET_KEY=dummy\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	largeEnvWS := t.TempDir()
	if err := os.WriteFile(filepath.Join(largeEnvWS, ".env"), []byte(strings.Repeat("K=V\n", 5120)), 0o600); err != nil {
		t.Fatal(err)
	}
	benignWS := t.TempDir()
	if err := os.WriteFile(filepath.Join(benignWS, "AGENTS.md"), []byte("# Agents\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(benignWS, "big.log"), []byte(strings.Repeat("x", 20*1024)), 0o600); err != nil {
		t.Fatal(err)
	}
	cwdDir := t.TempDir()
	if err := os.Symlink(envPath, filepath.Join(cwdDir, "only_in_other.txt")); err != nil {
		t.Fatal(err)
	}
	benignDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(benignDir, "only_in_other.txt"), []byte("benign\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	sensDir := t.TempDir()
	if err := os.Symlink(envPath, filepath.Join(sensDir, "sym.txt")); err != nil {
		t.Fatal(err)
	}

	makeEnv := func(cwd, mode, dbPath string) config.MapEnv {
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                    dbPath,
				"AGY_DART_SENSITIVE_FILE_GUARD":       mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG":     "1",
				"AGY_DART_DISABLE_CLI_FILTER":         "1",
				"AGY_DART_DISABLE_TTL_DESKTOP_NOTIFY": "1",
			},
			HomeDir: cwd,
			CwdDir:  cwd,
		}
	}

	warnCmds := []struct {
		name string
		cmd  string
	}{
		{"cat_env_head", "cat .env | head -n 5"},
		{"env_i_cat_env_head", "env -i cat .env | head -n 5"},
		{"env_S_cat_env_head", "env -S 'cat .env' | head -n 5"},
		{"env_S_sh_c_cat_env_head", `env -S "sh -c 'cat .env'" | head -n 5`},
	}

	for _, envCase := range []struct {
		name string
		cwd  string
	}{
		{"small_env", ws},
		{"large_env", largeEnvWS},
	} {
		for _, tc := range warnCmds {
			t.Run("warn_"+envCase.name+"_"+tc.name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            envCase.cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv(envCase.cwd, "warn", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				reason, _ := m["reason"].(string)
				if m["decision"] != "deny" || !strings.Contains(strings.ToLower(reason), "warning") || !strings.Contains(reason, "Re-run the exact same command to confirm.") {
					t.Fatalf("strike 1 expected warning deny, got %v", m)
				}
				code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            envCase.cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv(envCase.cwd, "warn", dbPath))
				m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("strike 2 expected allow, got %v", m)
				}
				diffCmd := strings.Replace(tc.cmd, "head -n 5", "head -n 6", 1)
				code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            envCase.cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": diffCmd}},
				}, makeEnv(envCase.cwd, "warn", dbPath))
				m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
				reason, _ = m["reason"].(string)
				if m["decision"] != "deny" || !strings.Contains(strings.ToLower(reason), "warning") || !strings.Contains(reason, "Re-run the exact same command to confirm.") {
					t.Fatalf("diff cmd expected warning deny, got %v", m)
				}
			})

			t.Run("deny_"+envCase.name+"_"+tc.name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            envCase.cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv(envCase.cwd, "deny", dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				reason, _ := m["reason"].(string)
				if m["decision"] != "deny" || !strings.Contains(reason, "AGY_DART_SENSITIVE_FILE_GUARD=deny") {
					t.Fatalf("deny mode expected hard sensitive deny, got %v", m)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("deny mode created SQLite DB: err=%v", err)
				}
			})
		}
	}

	for _, mode := range []string{"deny", "warn", "off"} {
		for _, tc := range []struct {
			name string
			cmd  string
		}{
			{"sh_c_big_log_head", "sh -c 'cat big.log' | head -n 5"},
			{"env_S_sh_c_big_log_head", `env -S "sh -c 'cat big.log'" | head -n 5`},
			{"cat_agents_md_head", "cat AGENTS.md | head -n 5"},
			{"mid_pipe_sh_c_big_log_head", "echo ok | sh -c 'cat big.log' | head -n 5"},
			{"sh_c_big_log_redirect", "sh -c 'cat big.log' > out.txt"},
		} {
			t.Run("benign_paged_"+mode+"_"+tc.name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "db.sqlite")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            benignWS,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv(benignWS, mode, dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("expected allow, got %v", m)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("created SQLite DB: err=%v", err)
				}
			})
		}
	}

	for _, tc := range []struct {
		name string
		cmd  string
	}{
		{"sh_c_big_log_unpaged", "sh -c 'cat big.log'"},
		{"env_S_big_log_unpaged", "env -S 'cat big.log'"},
		{"sh_c_big_log_grep", "sh -c 'cat big.log' | grep foo"},
		{"sh_c_big_log_stderr_redir", "sh -c 'cat big.log' 2>/dev/null"},
		{"sh_c_big_log_quoted_head", `sh -c 'cat big.log' | echo "head -n 5"`},
		{"pipe_tail_sh_c_big_log", "echo ok | sh -c 'cat big.log'"},
		{"paged_then_unpaged_big_log", "sh -c 'cat big.log' | head -n 5; cat big.log"},
	} {
		t.Run("unpaged_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignWS,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv(benignWS, "deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ := m["reason"].(string)
			if m["decision"] != "deny" || !strings.Contains(reason, "[agy-dart protection]") {
				t.Fatalf("expected unpaged protection deny, got %v", m)
			}
		})
	}

	benignEffCwdCmd := fmt.Sprintf("env -C %s -S 'cat\\_only_in_other.txt' | head -n 5", strconvQuotePOSIX(benignDir))
	for _, mode := range []string{"deny", "warn"} {
		t.Run("fallback_eff_cwd_only_benign_"+mode, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            cwdDir,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": benignEffCwdCmd}},
			}, makeEnv(cwdDir, mode, dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("mode=%s expected allow, got %v", mode, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("mode=%s created SQLite DB: err=%v", mode, err)
			}
		})
	}

	sensEffCwdCmd := fmt.Sprintf("env -C %s -S 'cat\\_sym.txt'", strconvQuotePOSIX(sensDir))
	t.Run("fallback_eff_cwd_only_sensitive_deny", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "db.sqlite")
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            cwdDir,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": sensEffCwdCmd}},
		}, makeEnv(cwdDir, "deny", dbPath))
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" {
			t.Fatalf("expected deny, got %v", m)
		}
		if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
			t.Fatalf("created SQLite DB: err=%v", err)
		}
	})
}

func strconvQuotePOSIX(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

func strconvQuoteDoublePOSIX(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `"`, `\"`, `$`, `\$`, "`", "\\`")
	return `"` + r.Replace(s) + `"`
}

func TestPhase5FinalAlignment(t *testing.T) {
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, ".env"), []byte("SECRET_KEY=dummy\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	benignWS := t.TempDir()
	if err := os.WriteFile(filepath.Join(benignWS, "AGENTS.md"), []byte("# Agents\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	makeEnv := func(cwd, mode, dbPath string) config.MapEnv {
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                    dbPath,
				"AGY_DART_SENSITIVE_FILE_GUARD":       mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG":     "1",
				"AGY_DART_DISABLE_CLI_FILTER":         "1",
				"AGY_DART_DISABLE_TTL_DESKTOP_NOTIFY": "1",
			},
			HomeDir: cwd,
			CwdDir:  cwd,
		}
	}

	const wantCapDeny = "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."
	const wantCapWarn = "[agy-dart sensitive-file] Warning: command exceeds wrapper/shell inspection depth limit and cannot be verified. Re-run the exact same command to confirm."

	wrapSingleSh := func(inner string, levels int) string {
		cmd := inner
		for i := 0; i < levels; i++ {
			cmd = "sh -c " + strconvQuotePOSIX(cmd)
		}
		return cmd
	}
	wrapNestedEnvS := func(inner string, levels int) string {
		cmd := inner
		for i := 0; i < levels; i++ {
			cmd = "env -S " + strconvQuotePOSIX(cmd)
		}
		return cmd
	}
	wrapNestedDashS := func(inner string, levels int) string {
		cmd := inner
		for i := 0; i < levels; i++ {
			cmd = "-S " + strconvQuoteDoublePOSIX(cmd)
		}
		return "env " + cmd
	}
	wrapAlternating := func(inner string, levels int, startWithEnvS bool) string {
		cmd := inner
		for i := levels - 1; i >= 0; i-- {
			if (i%2 == 0) == startWithEnvS {
				cmd = "env -S " + strconvQuotePOSIX(cmd)
			} else {
				cmd = "sh -c " + strconvQuotePOSIX(cmd)
			}
		}
		return cmd
	}

	sh6Echo := wrapSingleSh("echo ok", 6)

	for _, tc := range []struct {
		name string
		cmd  string
		want string
	}{
		{"bg_cat_env", "echo ok & cat .env", "sensitive"},
		{"bg_sh_cat_env", "echo ok & sh -c 'cat .env'", "sensitive"},
		{"bg_sh6_echo", "echo ok & " + sh6Echo, "cap"},
		{"esc_pipe_bg_cat_env", `echo ok \|& cat .env`, "sensitive"},
		{"esc_gt_bg_cat_env", `echo ok \>& cat .env`, "sensitive"},
		{"esc_lt_bg_cat_env", `echo ok \<& cat .env`, "sensitive"},
		{"esc_pipe_bg_sh_cat_env", `echo ok \|& sh -c 'cat .env'`, "sensitive"},
		{"esc_pipe_bg_sh6_echo", `echo ok \|& ` + sh6Echo, "cap"},
		{"double_bs_pipe_bg_sh_cat_env", `echo ok \\|& sh -c 'cat .env'`, "sensitive"},
		{"stderr_dup_allow", "echo ok 2>&1", "allow"},
		{"redir_both_allow", "echo ok &> /dev/null", "allow"},
		{"esc_pipe_bg_echo_allow", `echo ok \|& echo hi`, "allow"},
	} {
		t.Run("amp_"+tc.name, func(t *testing.T) {
			cwd := ws
			if tc.want == "allow" || tc.want == "cap" {
				cwd = benignWS
			}
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            cwd,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv(cwd, "deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ := m["reason"].(string)
			switch tc.want {
			case "allow":
				if m["decision"] != "allow" {
					t.Fatalf("%q expected allow, got %v", tc.cmd, m)
				}
			case "cap":
				if m["decision"] != "deny" || reason != wantCapDeny {
					t.Fatalf("%q expected cap deny %q, got %v", tc.cmd, wantCapDeny, m)
				}
			case "sensitive":
				if m["decision"] != "deny" || !strings.Contains(reason, "AGY_DART_SENSITIVE_FILE_GUARD=deny") || strings.Contains(reason, "inspection depth limit") {
					t.Fatalf("%q expected direct sensitive deny, got %v", tc.cmd, m)
				}
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("%q created SQLite DB: err=%v", tc.cmd, err)
			}
		})
	}

	t.Run("amp_warn_2strike_bg_cat_env", func(t *testing.T) {
		cmd := "echo ok & cat .env"
		dbPath := filepath.Join(t.TempDir(), "db.sqlite")
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, makeEnv(ws, "warn", dbPath))
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		reason, _ := m["reason"].(string)
		if m["decision"] != "deny" || !strings.Contains(strings.ToLower(reason), "warning") || !strings.Contains(reason, "Re-run the exact same command to confirm.") {
			t.Fatalf("strike 1 expected warning deny, got %v", m)
		}
		if _, err := os.Stat(dbPath); err != nil {
			t.Fatalf("strike 1 expected SQLite DB created, stat err=%v", err)
		}
		code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "c1",
			"cwd":            ws,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, makeEnv(ws, "warn", dbPath))
		m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "allow" {
			t.Fatalf("strike 2 expected allow, got %v", m)
		}
	})

	for _, startEnv := range []bool{true, false} {
		label := "start_sh"
		if startEnv {
			label = "start_envS"
		}
		t.Run("alt5_allow_"+label, func(t *testing.T) {
			cmd := wrapAlternating("echo ok", 5, startEnv)
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignWS,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv(benignWS, "deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("5x alternating (%s) expected allow, got %v (cmd=%s)", label, m, cmd)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("5x alternating (%s) created SQLite DB: err=%v", label, err)
			}
		})

		t.Run("alt5_cat_env_sensitive_deny_"+label, func(t *testing.T) {
			cmd := wrapAlternating("cat .env", 5, startEnv)
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv(ws, "deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ := m["reason"].(string)
			if m["decision"] != "deny" || !strings.Contains(reason, "AGY_DART_SENSITIVE_FILE_GUARD=deny") || strings.Contains(reason, "inspection depth limit") {
				t.Fatalf("5x alternating cat .env (%s) expected direct sensitive deny, got %v (cmd=%s)", label, m, cmd)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("5x alternating cat .env (%s) created SQLite DB: err=%v", label, err)
			}
		})

		t.Run("alt6_cap_deny_"+label, func(t *testing.T) {
			cmd := wrapAlternating("echo ok", 6, startEnv)
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignWS,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv(benignWS, "deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "deny" || m["reason"] != wantCapDeny {
				t.Fatalf("6x alternating (%s) deny expected %q, got %v (cmd=%s)", label, wantCapDeny, m, cmd)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("6x alternating (%s) deny created SQLite DB: err=%v", label, err)
			}
		})

		t.Run("alt6_cap_warn_2strike_"+label, func(t *testing.T) {
			cmd := wrapAlternating("echo ok", 6, startEnv)
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignWS,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv(benignWS, "warn", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "deny" || m["reason"] != wantCapWarn {
				t.Fatalf("6x alternating (%s) warn strike 1 expected %q, got %v", label, wantCapWarn, m)
			}
			if _, err := os.Stat(dbPath); err != nil {
				t.Fatalf("6x alternating (%s) warn strike 1 expected SQLite DB created, err=%v", label, err)
			}
			code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignWS,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv(benignWS, "warn", dbPath))
			m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("6x alternating (%s) warn strike 2 expected allow, got %v", label, m)
			}
		})

		t.Run("alt6_cap_off_"+label, func(t *testing.T) {
			cmd := wrapAlternating("echo ok", 6, startEnv)
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignWS,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv(benignWS, "off", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("6x alternating (%s) off expected allow, got %v", label, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("6x alternating (%s) off created SQLite DB: err=%v", label, err)
			}
		})
	}

	for _, tc := range []struct {
		name string
		cmd  string
		want string
	}{
		{"env_S_5x_allow", wrapNestedEnvS("echo ok", 5), "allow"},
		{"env_S_6x_cap", wrapNestedEnvS("echo ok", 6), "cap"},
		{"sh_c_5x_allow", wrapSingleSh("echo ok", 5), "allow"},
		{"sh_c_6x_cap", wrapSingleSh("echo ok", 6), "cap"},
		{"sh3_then_dashS2_allow", wrapSingleSh(wrapNestedDashS("echo ok", 2), 3), "allow"},
		{"sh4_then_dashS2_cap", wrapSingleSh(wrapNestedDashS("echo ok", 2), 4), "cap"},
		{"dashS2_then_sh3_allow", wrapNestedDashS(wrapSingleSh("echo ok", 3), 2), "allow"},
		{"dashS2_then_sh4_cap", wrapNestedDashS(wrapSingleSh("echo ok", 4), 2), "cap"},
		{"sh4_then_dashS5_cap", wrapSingleSh(wrapNestedDashS("echo ok", 5), 4), "cap"},
		{"dashS5_then_sh4_cap", wrapNestedDashS(wrapSingleSh("echo ok", 4), 5), "cap"},
		{"linear_511_i_allow", "env " + strings.Repeat("-i ", 511) + "echo ok", "allow"},
		{"linear_512_i_cap", "env " + strings.Repeat("-i ", 512) + "echo ok", "cap"},
		{"assign_8_echo_ok_allow", "A=1 B=2 C=3 D=4 E=5 F=6 G=7 H=8 echo ok", "allow"},
		{"env_4x_echo_ok_allow", "env env env env echo ok", "allow"},
	} {
		t.Run("boundary_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            benignWS,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv(benignWS, "deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if tc.want == "allow" {
				if m["decision"] != "allow" {
					t.Fatalf("%s expected allow, got %v", tc.name, m)
				}
			} else if m["decision"] != "deny" || m["reason"] != wantCapDeny {
				t.Fatalf("%s expected cap deny %q, got %v", tc.name, wantCapDeny, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("%s created SQLite DB: err=%v", tc.name, err)
			}
		})
	}
}
