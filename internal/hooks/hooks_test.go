package hooks

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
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
	if cp.LastBuild != nil {
		t.Fatalf("expected apply_edits verify 'go test ./...' not to write LastBuild, got %+v", cp.LastBuild)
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

func TestPreToolUseSecurityAndFastPathRegressions(t *testing.T) {
	tmp := t.TempDir()
	envPath := filepath.Join(tmp, ".env")
	if err := os.WriteFile(envPath, []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	linkPath := filepath.Join(tmp, "notes.txt")
	if err := os.Symlink(envPath, linkPath); err != nil {
		t.Skipf("symlink unsupported: %v", err)
	}
	agentsPath := filepath.Join(tmp, "AGENTS.md")
	if err := os.WriteFile(agentsPath, []byte("# Agents\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	dbPath := filepath.Join(tmp, "guard.db")
	envDeny := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_SENSITIVE_FILE_GUARD":   "deny",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	// Symlink read_file/view_file and view_file StartPage must be denied.
	for _, tc := range []struct {
		name string
		tool string
		args map[string]any
	}{
		{"read_file_symlink", "read_file", map[string]any{"Path": linkPath}},
		{"view_file_symlink", "view_file", map[string]any{"AbsolutePath": linkPath}},
		{"view_file_start_page_env", "view_file", map[string]any{"AbsolutePath": envPath, "StartPage": 1}},
	} {
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-sec",
			"cwd":            tmp,
			"toolCall":       map[string]any{"name": tc.tool, "args": tc.args},
		}, envDeny)
		if code != 0 || !strings.Contains(out, `"decision":"deny"`) {
			t.Errorf("%s: got code=%d out=%s, want deny", tc.name, code, out)
		}
	}

	// Benign AGENTS.md must stay on 0-SQLite fast path under warn and deny.
	for _, mode := range []string{"warn", "deny"} {
		modeDB := filepath.Join(tmp, "agents-"+mode+".db")
		modeEnv := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                modeDB,
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: tmp,
			CwdDir:  tmp,
		}
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-agents-" + mode,
			"cwd":            tmp,
			"toolCall":       map[string]any{"name": "read_file", "args": map[string]any{"Path": agentsPath}},
		}, modeEnv)
		if code != 0 || !strings.Contains(out, `"decision":"allow"`) {
			t.Errorf("AGENTS.md guard=%s: got code=%d out=%s, want allow", mode, code, out)
		}
		if _, err := os.Stat(modeDB); !os.IsNotExist(err) {
			t.Errorf("AGENTS.md guard=%s created SQLite DB at %s", mode, modeDB)
		}
	}

	// Compound self-invocation and shell dump guard bypasses must be denied.
	for _, cmd := range []string{
		"echo cli-filter.mjs && cat .env",
		"agy-dart cli-filter --rule test-runner --b64 b:ZWNobyBvaw && cat .env",
		"/bin/cat .env",
		"env cat .env",
		"env -i FOO=bar /bin/cat .env",
		"env -S 'cat .env'",
		"env -S '/bin/cat .env'",
		"env --split-string='cat .env'",
		"env --split-string 'cat .env'",
		"env --split-s='cat .env'",
		"env -i -S 'cat .env'",
		"env -iS 'cat .env'",
		"env -S'cat .env'",
		"env -S 'cat' .env",
		`env -S 'cat\_.env'`,
		`env -S "cat\_.env"`,
		`env --split-string="cat\_.env"`,
		`env -S"cat\_.env"`,
		`env --split-s="cat\_.env"`,
		`env -iS"cat\_.env"`,
		`env -S $'cat\n.env'`,
		`env -S $'cat\t.env'`,
		`env -S $'cat\x20.env'`,
		`env -S $'cat\x5c_.env'`,
		`env -S$'cat\n.env'`,
		`env $'-\x53' $'cat\x5c_.env'`,
		"env " + strings.Repeat("-i ", 20) + "cat .env",
		"env " + strings.Repeat("-i ", 100) + "cat .env",
		func() string {
			cmd := "cat .env"
			for range 10 {
				cmd = `env -S "` + strings.ReplaceAll(strings.ReplaceAll(cmd, `\`, `\\`), `"`, `\"`) + `"`
			}
			return cmd
		}(),
		func() string {
			cmd := `cat\_.env`
			for range 10 {
				cmd = `env -S "` + strings.ReplaceAll(strings.ReplaceAll(cmd, `\`, `\\`), `"`, `\"`) + `"`
			}
			return cmd
		}(),
		func() string {
			cmd := "cat .env"
			for range 8 {
				cmd = `bash -c "` + strings.ReplaceAll(strings.ReplaceAll(cmd, `\`, `\\`), `"`, `\"`) + `"`
			}
			return cmd
		}(),
		"env -S 'head .env'",
		"env -S 'xxd .env'",
		"env -S 'FOO=.env env'",
		`env -S 'python3 -c "print(open(\".env\").read())"'`,
		`env -S 'cat .env\cignored'`,
		"env -S 'cat .env # ignored'",
		"env -S 'env -i cat .env'",
		`env -S "bash -lc 'cat .env'"`,
		`env -S 'bash -lc "cat .env"'`,
		`env --unset=FOO --split-string="bash -lc 'cat .env'"`,
		"env -u FOO bash -lc 'cat .env'",
		"env -C /tmp bash -lc 'cat .env'",
		"env bash -lc 'cat .env'",
		"command bash -lc 'cat .env'",
		"exec bash -lc 'cat .env'",
		"nohup cat .env",
		"nohup -- bash -lc 'cat .env'",
		"FOO=bar cat .env",
		"FOO=bar bash -lc 'cat .env'",
		"agy-dart cli-filter --rule git-status | cat .env",
		"agy-dart cli-filter --rule git-status |& env -S 'cat .env'",
		"echo ok | bash -lc 'cat .env'",
		"agy-dart cli-filter --rule <(cat .env)",
		"agy-dart cli-filter --rule >(cat .env)",
		"node cli-filter.mjs --rule <(cat .env)",
		"command cat .env",
		"exec cat .env",
		"bash -lc 'cat .env'",
		"bash -ec 'cat .env'",
		"bash -O extglob -c 'cat .env'",
		"bash --rcfile /dev/null -c 'cat .env'",
		"bash -c -- 'cat .env'",
		`bash -c -- "cat .env"`,
		`bash -c $'cat\x20.env'`,
		`bash -c $'cat\t.env'`,
		"sh -eu -c 'cat .env'",
		`cat .e\nv`,
		`c\at .env`,
	} {
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cmd",
			"cwd":            tmp,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, envDeny)
		if code != 0 || !strings.Contains(out, `"decision":"deny"`) {
			t.Errorf("run_command %q: got code=%d out=%s, want deny", cmd, code, out)
		}
	}
	// Warn mode: env -S sensitive fallback warns once and confirms on re-run; benign stays 0-SQLite allow.
	warnDB := filepath.Join(tmp, "warn-fallback.db")
	envWarn := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                warnDB,
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			"AGY_DART_SENSITIVE_FILE_GUARD":   "warn",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}
	if code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "conv-warn-benign",
		"cwd":            tmp,
		"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "env -S 'echo hello'"}},
	}, envWarn); code != 0 || !strings.Contains(out, `"decision":"allow"`) {
		t.Errorf("warn benign env -S: got code=%d out=%s, want allow", code, out)
	}
	if _, err := os.Stat(warnDB); !os.IsNotExist(err) {
		t.Errorf("warn benign env -S created SQLite DB at %s", warnDB)
	}
	warnPayload := map[string]any{
		"conversationId": "conv-warn-env-s",
		"cwd":            tmp,
		"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": `env -S "head\_.env"`}},
	}
	if code, out, _ := runHookJSON(t, PreToolUse, warnPayload, envWarn); code != 0 || !strings.Contains(out, `"decision":"deny"`) || !strings.Contains(out, "Re-run") {
		t.Errorf("warn env -S first call: got code=%d out=%s, want warn deny", code, out)
	}
	if code, out, _ := runHookJSON(t, PreToolUse, warnPayload, envWarn); code != 0 || !strings.Contains(out, `"decision":"allow"`) {
		t.Errorf("warn env -S second call (confirm): got code=%d out=%s, want allow", code, out)
	}
	// POSIX double-quote backslash preservation keeps Windows quoted paths intact.
	if tok, _ := readShellLeadToken(`"C:\bin\agy-dart.exe"`); tok != `C:\bin\agy-dart.exe` {
		t.Errorf(`readShellLeadToken("\"C:\\bin\\agy-dart.exe\"") = %q, want C:\bin\agy-dart.exe`, tok)
	}
	if tok, _ := readShellLeadToken(`"$env:TEMP\a.txt"`); tok != `$env:TEMP\a.txt` {
		t.Errorf(`readShellLeadToken("\"$env:TEMP\\a.txt\"") = %q, want $env:TEMP\a.txt`, tok)
	}
	// Benign wrapper, stdin passthrough, quoted pipe, and paged dump controls must remain allowed.
	bigNonSensitive := filepath.Join(tmp, "big.log")
	if err := os.WriteFile(bigNonSensitive, []byte(strings.Repeat("ok line\n", 4000)), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, cmd := range []string{
		"command -v cat",
		"env -S 'command -v cat'",
		"env -S 'echo hello'",
		"env -S 'echo --env=dev'",
		`env -S 'echo "C:\bin\agy-dart.exe"'`,
		`env -S 'echo $env:TEMP\a.txt'`,
		"env " + strings.Repeat("-i ", 20) + "echo hello",
		func() string {
			cmd := "echo hello"
			for range 5 {
				cmd = `env -S "` + strings.ReplaceAll(strings.ReplaceAll(cmd, `\`, `\\`), `"`, `\"`) + `"`
			}
			return cmd
		}(),
		`echo "env -S .env"`,
		"echo ok | cat",
		`echo "foo | cat .env"`,
		"cat big.log | head -n 50",
	} {
		if code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cmd-allow",
			"cwd":            tmp,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, envDeny); code != 0 || !strings.Contains(out, `"decision":"allow"`) {
			t.Errorf("benign command %q: got code=%d out=%s, want allow", cmd, code, out)
		}
	}
}

func TestPreToolUseEnvChdirSymlinkGuard(t *testing.T) {
	tmp := t.TempDir()
	fixtureDir := filepath.Join(tmp, "fixture")
	subDir := filepath.Join(fixtureDir, "sub")
	spaceDir := filepath.Join(tmp, "fixture space")
	otherDir := filepath.Join(tmp, "other")
	for _, dir := range []string{subDir, spaceDir, otherDir} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}

	fixtureEnv := filepath.Join(fixtureDir, ".env")
	if err := os.WriteFile(fixtureEnv, []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	fixtureSym := filepath.Join(fixtureDir, "sym.txt")
	if err := os.Symlink(fixtureEnv, fixtureSym); err != nil {
		t.Skipf("symlink unsupported: %v", err)
	}
	if err := os.WriteFile(filepath.Join(fixtureDir, "benign.txt"), []byte("SAFE=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(fixtureDir, "only_in_other.txt"), []byte("SAFE=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	agentsPath := filepath.Join(fixtureDir, "AGENTS.md")
	if err := os.WriteFile(agentsPath, []byte("# Agents\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	spaceEnv := filepath.Join(spaceDir, ".env")
	if err := os.WriteFile(spaceEnv, []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(spaceEnv, filepath.Join(spaceDir, "sym.txt")); err != nil {
		t.Fatal(err)
	}

	otherEnv := filepath.Join(otherDir, ".env")
	if err := os.WriteFile(otherEnv, []byte("OTHER_SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(otherEnv, filepath.Join(otherDir, "only_in_other.txt")); err != nil {
		t.Fatal(err)
	}

	dbPath := filepath.Join(tmp, "env-chdir-deny.db")
	envDeny := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_SENSITIVE_FILE_GUARD":   "deny",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  otherDir,
	}

	for _, cmd := range []string{
		`env -C ` + fixtureDir + ` -S 'cat\_sym.txt' | head -n 5`,
		`env -C ` + fixtureDir + ` -S 'head\_sym.txt'`,
		`env -C ` + fixtureDir + ` cat sym.txt | head -n 5`,
		`env -C ` + fixtureDir + ` cat sym.txt`,
		`env --chdir=` + fixtureDir + ` -S 'cat\_sym.txt' | head -n 5`,
		`env --chdir=` + fixtureDir + ` -S 'head\_sym.txt'`,
		`env --chdir ` + fixtureDir + ` -S 'cat\_sym.txt' | head -n 5`,
		`env -C` + fixtureDir + ` -S 'cat\_sym.txt' | head -n 5`,
		`env -iC ` + fixtureDir + ` -S 'cat\_sym.txt' | head -n 5`,
		`env -iC` + fixtureDir + ` -S 'cat\_sym.txt' | head -n 5`,
		`env --ch=` + fixtureDir + ` -S 'cat\_sym.txt' | head -n 5`,
		`env -C ../fixture -S 'cat\_sym.txt' | head -n 5`,
		`env -C ` + subDir + ` env -C .. -S 'cat\_sym.txt' | head -n 5`,
		`env -C ` + fixtureDir + ` env -S 'cat\_sym.txt' | head -n 5`,
		`env -C ` + fixtureDir + ` bash -c 'cat sym.txt | head -n 5'`,
		`env -C ` + fixtureDir + ` -u FOO -S 'cat\_sym.txt' | head -n 5`,
		`cd ` + tmp + ` && env -C fixture -S 'cat\_sym.txt' | head -n 5`,
		`env -C "` + spaceDir + `" -S 'cat\_sym.txt' | head -n 5`,
		`env --chdir="` + spaceDir + `" -S 'head\_sym.txt'`,
	} {
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-env-chdir-deny",
			"cwd":            otherDir,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, envDeny)
		if code != 0 || !strings.Contains(out, `"decision":"deny"`) || !strings.Contains(out, "[agy-dart sensitive-file]") {
			t.Errorf("deny %q: got code=%d out=%s, want sensitive-file deny", cmd, code, out)
		}
	}

	warnDB := filepath.Join(tmp, "env-chdir-warn.db")
	envWarn := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                warnDB,
			"AGY_DART_SENSITIVE_FILE_GUARD":   "warn",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  otherDir,
	}

	for i, cmd := range []string{
		`env -C ` + fixtureDir + ` -S 'cat\_sym.txt' | head -n 5`,
		`env -C ` + fixtureDir + ` -S 'head\_sym.txt'`,
		`env --chdir=` + fixtureDir + ` -S 'head\_sym.txt'`,
	} {
		convID := "conv-env-chdir-warn-" + strconv.Itoa(i)
		payload := map[string]any{
			"conversationId": convID,
			"cwd":            otherDir,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}
		code, out, _ := runHookJSON(t, PreToolUse, payload, envWarn)
		if code != 0 || !strings.Contains(out, `"decision":"deny"`) || !strings.Contains(out, "[agy-dart sensitive-file]") || !strings.Contains(out, "Re-run") {
			t.Errorf("warn first %q: got code=%d out=%s, want sensitive-file warn deny", cmd, code, out)
		}
		code, out, _ = runHookJSON(t, PreToolUse, payload, envWarn)
		if code != 0 || !strings.Contains(out, `"decision":"allow"`) {
			t.Errorf("warn second %q: got code=%d out=%s, want allow", cmd, code, out)
		}
	}

	for _, mode := range []string{"deny", "warn"} {
		benignDB := filepath.Join(tmp, "env-chdir-benign-"+mode+".db")
		benignEnv := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                benignDB,
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: tmp,
			CwdDir:  otherDir,
		}
		for _, cmd := range []string{
			`env -C ` + fixtureDir + ` -S 'cat\_benign.txt' | head -n 5`,
			`env --chdir=` + fixtureDir + ` -S 'cat\_benign.txt' | head -n 5`,
			`env -C ` + fixtureDir + ` -S 'cat\_only_in_other.txt' | head -n 5`,
			`env -u ` + fixtureDir + ` -S 'echo hello'`,
		} {
			code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "conv-env-chdir-benign-" + mode,
				"cwd":            otherDir,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, benignEnv)
			if code != 0 || !strings.Contains(out, `"decision":"allow"`) {
				t.Errorf("benign mode=%s %q: got code=%d out=%s, want allow", mode, cmd, code, out)
			}
		}
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-env-chdir-agents-" + mode,
			"cwd":            otherDir,
			"toolCall":       map[string]any{"name": "read_file", "args": map[string]any{"Path": agentsPath}},
		}, benignEnv)
		if code != 0 || !strings.Contains(out, `"decision":"allow"`) {
			t.Errorf("AGENTS.md mode=%s: got code=%d out=%s, want allow", mode, code, out)
		}
		if _, err := os.Stat(benignDB); !os.IsNotExist(err) {
			t.Errorf("benign mode=%s created SQLite DB at %s", mode, benignDB)
		}
	}
}

func TestPreToolUseEnvChdirLastWinsAndChained(t *testing.T) {
	cwd := t.TempDir()
	dirA := filepath.Join(cwd, "dirA")
	dirB := filepath.Join(cwd, "dirB")
	dirADirB := filepath.Join(dirA, "dirB")
	sub1Sub2 := filepath.Join(cwd, "sub1", "sub2")
	for _, dir := range []string{dirB, dirADirB, sub1Sub2} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}

	dirBEnv := filepath.Join(dirB, ".env")
	if err := os.WriteFile(dirBEnv, []byte("SECRET=dirB\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(dirBEnv, filepath.Join(dirB, "target.txt")); err != nil {
		t.Skipf("symlink unsupported: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dirB, "target2.txt"), []byte("SAFE=dirB\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	dirADirBEnv := filepath.Join(dirADirB, ".env")
	if err := os.WriteFile(dirADirBEnv, []byte("SECRET=dirA_dirB\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dirADirB, "target.txt"), []byte("SAFE=dirA_dirB\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(dirADirBEnv, filepath.Join(dirADirB, "target2.txt")); err != nil {
		t.Fatal(err)
	}

	subEnv := filepath.Join(sub1Sub2, ".env")
	if err := os.WriteFile(subEnv, []byte("SECRET=sub\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(subEnv, filepath.Join(sub1Sub2, "sym.txt")); err != nil {
		t.Fatal(err)
	}

	envDeny := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                filepath.Join(cwd, "last-wins-deny.db"),
			"AGY_DART_SENSITIVE_FILE_GUARD":   "deny",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: cwd,
		CwdDir:  cwd,
	}

	for _, cmd := range []string{
		`env -C dirA -C dirB cat target.txt | head -n 5`,
		`env --chdir=dirA --chdir=dirB -S 'cat\_target.txt' | head -n 5`,
		`env -C dirA -S '-C dirB cat\_target.txt' | head -n 5`,
		`env -C dirA -C dirB -S 'cat\_target.txt' | head -n 5`,
		`env -C dirA -C dirB bash -c 'cat target.txt | head -n 5'`,
		`env -C no-such-dir -C dirB cat target.txt | head -n 5`,
		`env -C sub1 env -C sub2 cat sym.txt | head -n 5`,
		`env -C sub1 env -C sub2 -S 'cat\_sym.txt' | head -n 5`,
		`env -C dirA env -C dirB cat target2.txt | head -n 5`,
		`env -C dirB -C dirA env -C dirB cat target2.txt | head -n 5`,
	} {
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-env-chdir-lastwins-deny",
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, envDeny)
		if code != 0 || !strings.Contains(out, `"decision":"deny"`) || !strings.Contains(out, "[agy-dart sensitive-file]") {
			t.Errorf("deny %q: got code=%d out=%s, want sensitive-file deny", cmd, code, out)
		}
	}

	for _, cmd := range []string{
		`env -C dirA -C dirB cat target2.txt | head -n 5`,
		`env --chdir=dirA --chdir=dirB -S 'cat\_target2.txt' | head -n 5`,
		`env -C dirA -S '-C dirB cat\_target2.txt' | head -n 5`,
		`env -C dirA env -C dirB cat target.txt | head -n 5`,
		`env -C dirB -C dirA env -C dirB cat target.txt | head -n 5`,
	} {
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-env-chdir-lastwins-allow",
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, envDeny)
		if code != 0 || !strings.Contains(out, `"decision":"allow"`) {
			t.Errorf("allow %q: got code=%d out=%s, want allow", cmd, code, out)
		}
	}

	envWarn := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                filepath.Join(cwd, "last-wins-warn.db"),
			"AGY_DART_SENSITIVE_FILE_GUARD":   "warn",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: cwd,
		CwdDir:  cwd,
	}

	for i, cmd := range []string{
		`env --chdir=dirA --chdir=dirB -S 'cat\_target.txt' | head -n 5`,
		`env -C dirA -S '-C dirB cat\_target.txt' | head -n 5`,
		`env -C sub1 env -C sub2 -S 'cat\_sym.txt' | head -n 5`,
	} {
		payload := map[string]any{
			"conversationId": "conv-env-chdir-lastwins-warn-" + strconv.Itoa(i),
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}
		code, out, _ := runHookJSON(t, PreToolUse, payload, envWarn)
		if code != 0 || !strings.Contains(out, `"decision":"deny"`) || !strings.Contains(out, "[agy-dart sensitive-file]") || !strings.Contains(out, "Re-run") {
			t.Errorf("warn first %q: got code=%d out=%s, want sensitive-file warn deny", cmd, code, out)
		}
		code, out, _ = runHookJSON(t, PreToolUse, payload, envWarn)
		if code != 0 || !strings.Contains(out, `"decision":"allow"`) {
			t.Errorf("warn second %q: got code=%d out=%s, want allow", cmd, code, out)
		}
	}

	warnBenignDB := filepath.Join(cwd, "last-wins-warn-benign.db")
	envWarnBenign := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                warnBenignDB,
			"AGY_DART_SENSITIVE_FILE_GUARD":   "warn",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: cwd,
		CwdDir:  cwd,
	}
	for _, cmd := range []string{
		`env -C dirA -C dirB cat target2.txt | head -n 5`,
		`env --chdir=dirA --chdir=dirB -S 'cat\_target2.txt' | head -n 5`,
		`env -C dirA -S '-C dirB cat\_target2.txt' | head -n 5`,
	} {
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-env-chdir-lastwins-warn-benign",
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, envWarnBenign)
		if code != 0 || !strings.Contains(out, `"decision":"allow"`) {
			t.Errorf("warn benign %q: got code=%d out=%s, want allow", cmd, code, out)
		}
	}
	if _, err := os.Stat(warnBenignDB); !os.IsNotExist(err) {
		t.Errorf("warn benign created SQLite DB at %s", warnBenignDB)
	}
}

func TestPreToolUseEnvDashSignalAndWarnIsolation(t *testing.T) {
	cwd := t.TempDir()
	otherCwd := t.TempDir()
	dir2 := filepath.Join(cwd, "dir2")
	if err := os.MkdirAll(dir2, 0o700); err != nil {
		t.Fatal(err)
	}
	envFile := filepath.Join(cwd, ".env")
	if err := os.WriteFile(envFile, []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(otherCwd, ".env"), []byte("SECRET=2\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(envFile, filepath.Join(dir2, "sym.txt")); err != nil {
		t.Skipf("symlink unsupported: %v", err)
	}

	envDeny := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                filepath.Join(cwd, "env-dash-deny.db"),
			"AGY_DART_SENSITIVE_FILE_GUARD":   "deny",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: cwd,
		CwdDir:  cwd,
	}

	for _, cmd := range []string{
		`env - cat .env`,
		`env - FOO=1 cat .env`,
		`env - FOO=1 bar=2 cat .env`,
		`env -- FOO=1 cat .env`,
		`env -C dir2 - cat sym.txt | head -n 5`,
		`env -i - cat .env`,
		`env -i0v cat .env`,
		`env --ignore-signal=PIPE - cat .env`,
		`env --block-signal cat .env`,
		`env --block-signal=PIPE cat .env`,
		`env --b=INT cat .env`,
		`env --default-signal cat .env`,
		`env --default-signal=PIPE cat .env`,
		`env --def=PIPE cat .env`,
		`env --ignore-signal cat .env`,
		`env --ignore-signal=PIPE cat .env`,
		`env --ignore-s=PIPE cat .env`,
		`env --list-signal-handling cat .env`,
		`env --l cat .env`,
		`env --debug cat .env`,
		`env --deb cat .env`,
		`env --ignore-environment cat .env`,
		`env --ignore-e cat .env`,
		`env --null cat .env`,
		`env --n cat .env`,
		`env -C dir2 --block-signal cat sym.txt | head -n 5`,
		`env -C dir2 --ignore-signal=PIPE cat sym.txt | head -n 5`,
		`env -C dir2 -S '-i - cat sym.txt'`,
	} {
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-env-dash-deny",
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, envDeny)
		if code != 0 || !strings.Contains(out, `"decision":"deny"`) || !strings.Contains(out, "[agy-dart sensitive-file]") {
			t.Errorf("deny %q: got code=%d out=%s, want sensitive-file deny", cmd, code, out)
		}
	}

	for _, cmd := range []string{
		`env - -C dir2 cat sym.txt`,
		`env -- -C dir2 cat sym.txt`,
		`env - --ignore-environment cat .env`,
		`env --de cat .env`,
		`env --ignore-environment=1 cat .env`,
		`env --list-signal-handling=1 cat .env`,
		`env --unknown-flag cat .env`,
		`env -x cat .env`,
	} {
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-env-dash-allow",
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, envDeny)
		if code != 0 || !strings.Contains(out, `"decision":"allow"`) {
			t.Errorf("allow %q: got code=%d out=%s, want allow", cmd, code, out)
		}
	}

	warnDB := filepath.Join(cwd, "warn-iso.db")
	envWarn := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                warnDB,
			"AGY_DART_SENSITIVE_FILE_GUARD":   "warn",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: cwd,
		CwdDir:  cwd,
	}
	cmdA := `env -S "head\_.env"`
	cmdATrimmed := `  env -S "head\_.env"  `
	cmdB := `env -S "tail\_.env"`
	callWarn := func(dir, cmd string) string {
		t.Helper()
		code, out, _ := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-warn-iso",
			"cwd":            dir,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, envWarn)
		if code != 0 {
			t.Fatalf("warn %q in %s: exit code %d, out=%s", cmd, dir, code, out)
		}
		return out
	}

	if out := callWarn(cwd, cmdA); !strings.Contains(out, `"decision":"deny"`) || !strings.Contains(out, "Re-run") {
		t.Fatalf("cmdA first in cwd: got %s, want warn deny", out)
	}
	if out := callWarn(cwd, cmdB); !strings.Contains(out, `"decision":"deny"`) || !strings.Contains(out, "Re-run") {
		t.Fatalf("cmdB first in cwd (same .env): got %s, want warn deny", out)
	}
	if out := callWarn(otherCwd, cmdA); !strings.Contains(out, `"decision":"deny"`) || !strings.Contains(out, "Re-run") {
		t.Fatalf("cmdA first in otherCwd: got %s, want warn deny", out)
	}
	if out := callWarn(cwd, cmdATrimmed); !strings.Contains(out, `"decision":"allow"`) {
		t.Fatalf("cmdA second in cwd (trimmed): got %s, want allow", out)
	}
	if out := callWarn(cwd, cmdB); !strings.Contains(out, `"decision":"allow"`) {
		t.Fatalf("cmdB second in cwd: got %s, want allow", out)
	}
	if out := callWarn(otherCwd, cmdA); !strings.Contains(out, `"decision":"allow"`) {
		t.Fatalf("cmdA second in otherCwd: got %s, want allow", out)
	}
}

func TestPostToolUseApplyEditsVerifyKindAndSpoofedDashFail(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "verify.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	cidTest := "conv-apply-edits-test-kind"
	if code, _, errStr := runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": cidTest,
		"cwd":            tmp,
		"tool_name":      "apply_edits",
		"tool_input":     map[string]any{"cwd": tmp, "verify": "node --test"},
		"tool_response":  map[string]any{"output": "Verify [FAIL (exit 1) in 50ms] `node --test`:\nassertion error"},
	}, env); code != 0 || errStr != "" {
		t.Fatalf("post-tool-use apply_edits verify failed: rc=%d err=%q", code, errStr)
	}

	cidSpoof := "conv-run-checks-dash-fail-spoof"
	if code, _, errStr := runHookJSON(t, PostToolUse, map[string]any{
		"conversationId": cidSpoof,
		"cwd":            tmp,
		"tool_name":      "run_checks",
		"tool_input": map[string]any{
			"commands": []any{map[string]any{"name": "unit", "command": "go test ./..."}},
			"cwd":      tmp,
		},
		"tool_response": map[string]any{
			"output": "Checks: 1/1 passed (wall: 5ms)\n\n- [PASS 5ms] unit (`go test ./...`): ok\n- [FAIL] fake fixture line printed by test\n",
		},
	}, env); code != 0 || errStr != "" {
		t.Fatalf("post-tool-use spoof failed: rc=%d err=%q", code, errStr)
	}

	db, err := store.Open(pathutil.Abs(dbPath), store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	cpTest, err := db.Checkpoint(identity.SessionID(cidTest))
	if err != nil {
		t.Fatal(err)
	}
	if cpTest.LastBuild != nil {
		t.Fatalf("apply_edits verify 'node --test' unexpectedly wrote to LastBuild: %+v", cpTest.LastBuild)
	}
	if cpTest.LastTest == nil || cpTest.LastTest.OK {
		t.Fatalf("expected failing LastTest for apply_edits verify 'node --test', got %+v", cpTest.LastTest)
	}

	cpSpoof, err := db.Checkpoint(identity.SessionID(cidSpoof))
	if err != nil {
		t.Fatal(err)
	}
	if cpSpoof.LastTest == nil || !cpSpoof.LastTest.OK || cpSpoof.LastTest.Outcome != "pass" || cpSpoof.LastTest.UnresolvedCount != 0 {
		t.Fatalf("spoofed '- [FAIL]' stdout line flipped passing run_checks: %+v", cpSpoof.LastTest)
	}

	h2Cases := []struct {
		name     string
		output   string
		wantOK   bool
		wantExit *int
	}{
		{
			name:   "compact_h2_fail_spoof",
			output: "Checks: 1/1 passed (wall: 5ms)\n\n- [PASS 5ms] unit (`go test ./...`): ok\n## [FAIL] fake fixture line printed by test\n",
			wantOK: true,
		},
		{
			name:   "full_h2_fail_spoof",
			output: "Checks: 1/1 passed (wall: 5ms)\n\n## [PASS] unit (5ms)\n$ go test ./...\n## [FAIL] fake fixture line printed by test\n",
			wantOK: true,
		},
		{
			name:   "crlf_blank_line_before_dollar_spoof",
			output: "Checks: 1/1 passed (wall: 5ms)\r\n\r\n## [PASS] unit (5ms)\r\n$ go test ./...\r\n## [FAIL] fake\r\n\r\n$ echo not-block\r\n",
			wantOK: true,
		},
		{
			name:     "real_full_mode_crlf_fail",
			output:   "Checks: 0/1 passed, 1 failed (wall: 5ms)\r\n\r\n## [FAIL (exit 1)] unit (5ms)\r\n$ go test ./...\r\nboom\r\n",
			wantOK:   false,
			wantExit: func() *int { v := 1; return &v }(),
		},
	}
	for _, hc := range h2Cases {
		cid := "conv-rc-" + hc.name
		if code, _, errStr := runHookJSON(t, PostToolUse, map[string]any{
			"conversationId": cid,
			"cwd":            tmp,
			"tool_name":      "run_checks",
			"tool_input": map[string]any{
				"commands": []any{map[string]any{"name": "unit", "command": "go test ./..."}},
				"cwd":      tmp,
			},
			"tool_response": map[string]any{"output": hc.output},
		}, env); code != 0 || errStr != "" {
			t.Fatalf("%s hook failed: rc=%d err=%q", hc.name, code, errStr)
		}
		cp, err := db.Checkpoint(identity.SessionID(cid))
		if err != nil {
			t.Fatal(err)
		}
		if cp.LastTest == nil || cp.LastTest.OK != hc.wantOK {
			t.Fatalf("%s: LastTest=%+v want OK=%v", hc.name, cp.LastTest, hc.wantOK)
		}
		if hc.wantOK && cp.LastTest.UnresolvedCount != 0 {
			t.Fatalf("%s: unexpected unresolved failures: %+v", hc.name, cp.LastTest)
		}
		if hc.wantExit != nil && (cp.LastTest.ExitCode == nil || *cp.LastTest.ExitCode != *hc.wantExit) {
			t.Fatalf("%s: ExitCode=%v want %d", hc.name, cp.LastTest.ExitCode, *hc.wantExit)
		}
	}
}

func TestPreToolUseLinearEnvWrapperCap(t *testing.T) {
	cwd := t.TempDir()
	if err := os.WriteFile(filepath.Join(cwd, ".env"), []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, meta := skipEnvWrapperArgs(strings.Repeat("-i ", 520) + "echo ok"); !meta.hitDepthCap {
		t.Fatalf("expected hitDepthCap=true for 520 -i flags")
	}
	if _, meta := skipEnvWrapperArgs(strings.Repeat("-i ", 510) + "echo ok"); meta.hitDepthCap {
		t.Fatalf("expected hitDepthCap=false for 510 -i flags")
	}

	const (
		wantCapDeny = "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."
		wantCapWarn = "Command exceeds wrapper/shell inspection depth limit and cannot be verified"
	)

	makeEnv := func(mode, dbPath string) config.MapEnv {
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: cwd,
			CwdDir:  cwd,
		}
	}

	assertCapFailClosed := func(t *testing.T, name, cmd string) {
		t.Helper()
		denyDB := filepath.Join(t.TempDir(), "deny.db")
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cap-deny-" + name,
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, makeEnv("deny", denyDB))
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" || m["reason"] != wantCapDeny {
			t.Fatalf("%s deny: got %v, want reason %q", name, m, wantCapDeny)
		}
		if _, err := os.Stat(denyDB); !os.IsNotExist(err) {
			t.Fatalf("%s deny created SQLite DB at %s", name, denyDB)
		}

		warnDB := filepath.Join(t.TempDir(), "warn.db")
		code1, out1, err1 := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cap-warn-" + name,
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, makeEnv("warn", warnDB))
		m1 := assertSingleJSONLineZeroStderr(t, code1, out1, err1)
		r1, _ := m1["reason"].(string)
		if m1["decision"] != "deny" || !strings.Contains(r1, wantCapWarn) || !strings.Contains(r1, "Re-run") {
			t.Fatalf("%s warn strike 1: got %v", name, m1)
		}
		code2, out2, err2 := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cap-warn-" + name,
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, makeEnv("warn", warnDB))
		m2 := assertSingleJSONLineZeroStderr(t, code2, out2, err2)
		if m2["decision"] != "allow" {
			t.Fatalf("%s warn strike 2: got %v", name, m2)
		}
		code3, out3, err3 := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cap-warn-" + name,
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd + " #diff"}},
		}, makeEnv("warn", warnDB))
		m3 := assertSingleJSONLineZeroStderr(t, code3, out3, err3)
		r3, _ := m3["reason"].(string)
		if m3["decision"] != "deny" || !strings.Contains(r3, wantCapWarn) || !strings.Contains(r3, "Re-run") {
			t.Fatalf("%s warn diff cmd: got %v", name, m3)
		}

		offDB := filepath.Join(t.TempDir(), "off.db")
		codeOff, outOff, errOff := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cap-off-" + name,
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
		}, makeEnv("off", offDB))
		mOff := assertSingleJSONLineZeroStderr(t, codeOff, outOff, errOff)
		if mOff["decision"] != "allow" {
			t.Fatalf("%s off: got %v", name, mOff)
		}
		if _, err := os.Stat(offDB); !os.IsNotExist(err) {
			t.Fatalf("%s off created SQLite DB at %s", name, offDB)
		}
	}

	wrapNestedEnvS := func(inner string, n int) string {
		cmd := inner
		for range n {
			cmd = `env -S "` + strings.ReplaceAll(strings.ReplaceAll(cmd, `\`, `\\`), `"`, `\"`) + `"`
		}
		return cmd
	}
	nested5EnvS := wrapNestedEnvS("echo hello", 5)
	nested6EnvS := wrapNestedEnvS("echo hello", 6)
	nested10EnvS := wrapNestedEnvS("echo hello", 10)
	nested6DashS := "echo"
	for range 6 {
		nested6DashS = `-S "` + strings.ReplaceAll(strings.ReplaceAll(nested6DashS, `\`, `\\`), `"`, `\"`) + `"`
	}
	nested6DashS = "env " + nested6DashS

	for _, tc := range []struct {
		name string
		cmd  string
	}{
		{"linear_env_flags", "env " + strings.Repeat("-i ", 520) + "cat .env"},
		{"repeated_env_wrappers", strings.Repeat("env -i ", 520) + "cat .env"},
		{"linear_env_flags_echo_ok", "env " + strings.Repeat("-i ", 520) + "echo ok"},
		{"repeated_env_wrappers_echo_ok", strings.Repeat("env -i ", 520) + "echo ok"},
		{"linear_assignments_513_echo_ok", strings.Repeat("A=1 ", 513) + "echo ok"},
		{"linear_env_command_514_echo_ok", strings.Repeat("env command ", 257) + "echo ok"},
		{"linear_command_513_echo_ok", strings.Repeat("command ", 513) + "echo ok"},
		{"nested_6x_env_S_echo_hello", nested6EnvS},
		{"nested_6x_dash_S_echo", nested6DashS},
		{"nested_10x_env_S_echo_hello", nested10EnvS},
	} {
		t.Run("cap_"+tc.name, func(t *testing.T) {
			assertCapFailClosed(t, tc.name, tc.cmd)
		})
	}

	for _, mode := range []string{"deny", "warn", "off"} {
		for _, tc := range []struct {
			name string
			cmd  string
		}{
			{"env_i_i", "env -i -i echo ok"},
			{"env_S_echo", "env -S 'echo hello'"},
			{"env_S_cmd_v", "env -S 'command -v cat'"},
			{"assign_8", "A=1 B=2 C=3 D=4 E=5 F=6 G=7 H=8 echo ok"},
			{"assign_8_env_i", "A=1 B=2 C=3 D=4 E=5 F=6 G=7 H=8 env -i echo ok"},
			{"env_cmd_4x", "env command env command env command env command echo ok"},
			{"assign_512", strings.Repeat("A=1 ", 512) + "echo ok"},
			{"env_cmd_256x", strings.Repeat("env command ", 256) + "echo ok"},
			{"nested_5x_env_S", nested5EnvS},
		} {
			t.Run("benign_"+mode+"_"+tc.name, func(t *testing.T) {
				benignDB := filepath.Join(t.TempDir(), "benign-"+mode+".db")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "conv-cap-benign-" + mode,
					"cwd":            cwd,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv(mode, benignDB))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("benign (%s) %q: got %v", mode, tc.cmd, m)
				}
				if _, err := os.Stat(benignDB); !os.IsNotExist(err) {
					t.Fatalf("benign (%s) created SQLite DB at %s", mode, benignDB)
				}
			})
		}
	}
}

func TestPreToolUseStage0PipeLimiterPropagation(t *testing.T) {
	cwdNoEnv := t.TempDir()
	cwdWithFiles := t.TempDir()
	if err := os.WriteFile(filepath.Join(cwdWithFiles, ".env"), []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cwdWithFiles, "big.log"), []byte(strings.Repeat("ok line\n", 4000)), 0o600); err != nil {
		t.Fatal(err)
	}
	makeEnv := func(home, mode, dbPath string) config.MapEnv {
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: home,
			CwdDir:  home,
		}
	}

	for _, dirCase := range []struct {
		name string
		dir  string
	}{
		{"absent_env", cwdNoEnv},
		{"present_env", cwdWithFiles},
	} {
		for _, cmd := range []string{
			"cat .env | head -n 5",
			"env -i cat .env | head -n 5",
			"env -S 'cat .env' | head -n 5",
			`env -S "sh -c 'cat .env'" | head -n 5`,
		} {
			t.Run("warn_two_strike_"+dirCase.name+"_"+cmd, func(t *testing.T) {
				warnDB := filepath.Join(t.TempDir(), "warn.db")
				payload := map[string]any{
					"conversationId": "conv-stage0-warn",
					"cwd":            dirCase.dir,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}
				c1, o1, e1 := runHookJSON(t, PreToolUse, payload, makeEnv(dirCase.dir, "warn", warnDB))
				m1 := assertSingleJSONLineZeroStderr(t, c1, o1, e1)
				r1, _ := m1["reason"].(string)
				if m1["decision"] != "deny" || !strings.Contains(r1, "[agy-dart sensitive-file]") || !strings.Contains(r1, "Re-run") {
					t.Fatalf("%s %q strike 1: got %v, want sensitive-file warn deny", dirCase.name, cmd, m1)
				}
				c2, o2, e2 := runHookJSON(t, PreToolUse, payload, makeEnv(dirCase.dir, "warn", warnDB))
				m2 := assertSingleJSONLineZeroStderr(t, c2, o2, e2)
				if m2["decision"] != "allow" {
					t.Fatalf("%s %q strike 2: got %v, want allow", dirCase.name, cmd, m2)
				}
			})
		}
	}

	denyDB := filepath.Join(t.TempDir(), "deny.db")
	for _, cmd := range []string{
		`env -S "sh -c 'cat .env'" | head -n 5`,
		"env -S 'cat .env' | head -n 5",
	} {
		t.Run("deny_"+cmd, func(t *testing.T) {
			c, o, e := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "conv-stage0-deny",
				"cwd":            cwdNoEnv,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
			}, makeEnv(cwdNoEnv, "deny", denyDB))
			m := assertSingleJSONLineZeroStderr(t, c, o, e)
			r, _ := m["reason"].(string)
			if m["decision"] != "deny" || !strings.Contains(r, "[agy-dart sensitive-file]") {
				t.Fatalf("deny %q: got %v, want sensitive-file deny", cmd, m)
			}
		})
	}

	t.Run("warn_non_limiter_pipe_absent_env", func(t *testing.T) {
		warnUnpagedDB := filepath.Join(t.TempDir(), "warn-unpaged.db")
		c, o, e := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-stage0-warn-unpaged",
			"cwd":            cwdNoEnv,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "env -S 'cat .env' | cat"}},
		}, makeEnv(cwdNoEnv, "warn", warnUnpagedDB))
		m := assertSingleJSONLineZeroStderr(t, c, o, e)
		if r, _ := m["reason"].(string); m["decision"] != "deny" || !strings.Contains(r, "[agy-dart protection]") {
			t.Fatalf("warn non-limiter pipe: got %v, want [agy-dart protection] deny", m)
		}
	})

	for _, mode := range []string{"deny", "warn", "off"} {
		for _, cmd := range []string{
			"sh -c 'cat big.log' | head -n 5",
			`env -S "sh -c 'cat big.log'" | head -n 5`,
		} {
			t.Run("paged_"+mode+"_"+cmd, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "paged.db")
				c, o, e := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "conv-stage0-paged-" + mode,
					"cwd":            cwdWithFiles,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv(cwdWithFiles, mode, dbPath))
				m := assertSingleJSONLineZeroStderr(t, c, o, e)
				if m["decision"] != "allow" {
					t.Fatalf("paged (%s) %q: got %v, want allow", mode, cmd, m)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("paged (%s) %q created SQLite DB at %s", mode, cmd, dbPath)
				}
			})
		}

		for _, cmd := range []string{
			"sh -c 'cat big.log'",
			"env -S 'cat big.log'",
		} {
			t.Run("unpaged_"+mode+"_"+cmd, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "unpaged.db")
				c, o, e := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "conv-stage0-unpaged-" + mode,
					"cwd":            cwdWithFiles,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": cmd}},
				}, makeEnv(cwdWithFiles, mode, dbPath))
				m := assertSingleJSONLineZeroStderr(t, c, o, e)
				if r, _ := m["reason"].(string); m["decision"] != "deny" || !strings.Contains(r, "[agy-dart protection]") {
					t.Fatalf("unpaged (%s) %q: got %v, want [agy-dart protection] deny", mode, cmd, m)
				}
			})
		}
	}
}

func TestPreToolUseLinearEnvWrapperCapTrailingChdir(t *testing.T) {
	cwd := t.TempDir()
	benignWS := filepath.Join(cwd, "benign")
	symDir := filepath.Join(cwd, "symdir")
	if err := os.MkdirAll(benignWS, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(symDir, 0o700); err != nil {
		t.Fatal(err)
	}
	envFile := filepath.Join(cwd, ".env")
	if err := os.WriteFile(envFile, []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(envFile, filepath.Join(symDir, "sym.txt")); err != nil {
		t.Skipf("symlink unsupported: %v", err)
	}

	const (
		wantCapDeny = "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."
		wantCapWarn = "Command exceeds wrapper/shell inspection depth limit and cannot be verified"
	)

	makeEnv := func(mode, dbPath string) config.MapEnv {
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: cwd,
			CwdDir:  cwd,
		}
	}

	cases := []struct {
		name string
		cmd  string
	}{
		{"trailing_C_after_520_i", "env " + strings.Repeat("-i ", 520) + "-C " + symDir + " cat sym.txt"},
		{"leading_benign_C_then_520_i_then_sym_C", "env -C " + benignWS + " " + strings.Repeat("-i ", 520) + "-C " + symDir + " cat sym.txt"},
		{"trailing_gnu_ch_eq_after_520_i", "env " + strings.Repeat("-i ", 520) + "--ch=" + symDir + " cat sym.txt"},
		{"trailing_iC_attached_after_520_i", "env " + strings.Repeat("-i ", 520) + "-iC" + symDir + " cat sym.txt"},
		{"trailing_gnu_c_space_after_520_i", "env " + strings.Repeat("-i ", 520) + "--c " + symDir + " cat sym.txt"},
		{"capped_env_symdir_echo_ok", "env " + strings.Repeat("-i ", 520) + "-C " + symDir + " echo ok"},
	}
	for _, tc := range cases {
		denyDB := filepath.Join(t.TempDir(), "deny-chdir.db")
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cap-chdir-deny-" + tc.name,
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
		}, makeEnv("deny", denyDB))
		m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
		if m["decision"] != "deny" || m["reason"] != wantCapDeny {
			t.Fatalf("%s deny: got %v, want %q", tc.name, m, wantCapDeny)
		}
		if _, err := os.Stat(denyDB); !os.IsNotExist(err) {
			t.Fatalf("%s deny created SQLite DB at %s", tc.name, denyDB)
		}

		warnDB := filepath.Join(t.TempDir(), "warn-chdir.db")
		code1, out1, err1 := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cap-chdir-warn-" + tc.name,
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
		}, makeEnv("warn", warnDB))
		m1 := assertSingleJSONLineZeroStderr(t, code1, out1, err1)
		r1, _ := m1["reason"].(string)
		if m1["decision"] != "deny" || !strings.Contains(r1, wantCapWarn) || !strings.Contains(r1, "Re-run") {
			t.Fatalf("%s warn strike 1: got %v", tc.name, m1)
		}
		code2, out2, err2 := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cap-chdir-warn-" + tc.name,
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
		}, makeEnv("warn", warnDB))
		m2 := assertSingleJSONLineZeroStderr(t, code2, out2, err2)
		if m2["decision"] != "allow" {
			t.Fatalf("%s warn strike 2: got %v", tc.name, m2)
		}

		offDB := filepath.Join(t.TempDir(), "off-chdir.db")
		codeOff, outOff, errOff := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": "conv-cap-chdir-off-" + tc.name,
			"cwd":            cwd,
			"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
		}, makeEnv("off", offDB))
		mOff := assertSingleJSONLineZeroStderr(t, codeOff, outOff, errOff)
		if mOff["decision"] != "allow" {
			t.Fatalf("%s off: got %v", tc.name, mOff)
		}
		if _, err := os.Stat(offDB); !os.IsNotExist(err) {
			t.Fatalf("%s off created SQLite DB at %s", tc.name, offDB)
		}
	}
}

func TestPreToolUseInspectionCapFailClosed(t *testing.T) {
	ws := t.TempDir()
	envFile := filepath.Join(ws, ".env")
	if err := os.WriteFile(envFile, []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	symDir := filepath.Join(t.TempDir(), "symdir")
	if err := os.MkdirAll(symDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(envFile, filepath.Join(symDir, "sym.txt")); err != nil {
		t.Skipf("symlink unsupported: %v", err)
	}
	parentDir := t.TempDir()
	subDir := filepath.Join(parentDir, "sub")
	if err := os.MkdirAll(subDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(envFile, filepath.Join(subDir, "sym.txt")); err != nil {
		t.Fatal(err)
	}
	spaceSymDir := filepath.Join(t.TempDir(), "sym dir")
	if err := os.MkdirAll(spaceSymDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(envFile, filepath.Join(spaceSymDir, "sym.txt")); err != nil {
		t.Fatal(err)
	}

	makeNestedSpaceDir := func(tag string, targetLen int) string {
		cur := filepath.Join(t.TempDir(), tag)
		if err := os.MkdirAll(cur, 0o700); err != nil {
			t.Fatal(err)
		}
		for {
			rem := targetLen - len(cur) - 1
			if rem <= 180 {
				cur = filepath.Join(cur, "x "+strings.Repeat("z", rem-2))
				if len(cur) != targetLen {
					t.Fatalf("path len=%d want=%d", len(cur), targetLen)
				}
				if err := os.MkdirAll(cur, 0o700); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(envFile, filepath.Join(cur, "sym.txt")); err != nil {
					t.Fatal(err)
				}
				return cur
			}
			cur = filepath.Join(cur, "p "+strings.Repeat("m", 160))
			if err := os.MkdirAll(cur, 0o700); err != nil {
				t.Fatal(err)
			}
		}
	}

	dir512 := makeNestedSpaceDir("l512", 512)
	dir513 := makeNestedSpaceDir("l513", 513)
	dir530 := makeNestedSpaceDir("l530", 530)

	dirNames := make([]string, 20)
	uFlags := make([]string, 16)
	spaceDecoys := make([]string, 16)
	quotePOSIX := func(s string) string {
		return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
	}
	for i := range dirNames {
		name := fmt.Sprintf("d%02d", i)
		dirNames[i] = name
		if err := os.MkdirAll(filepath.Join(ws, name), 0o700); err != nil {
			t.Fatal(err)
		}
		if i < len(uFlags) {
			uFlags[i] = "-u " + name
			sp := filepath.Join(ws, fmt.Sprintf("sp decoy %02d", i))
			if err := os.MkdirAll(sp, 0o700); err != nil {
				t.Fatal(err)
			}
			spaceDecoys[i] = quotePOSIX(sp)
		}
	}
	distinctTokens := make([]string, 1025)
	for i := range distinctTokens {
		distinctTokens[i] = fmt.Sprintf("tok%04d", i)
	}

	quoteDoublePOSIX := func(s string) string {
		r := strings.NewReplacer(`\`, `\\`, `"`, `\"`, `$`, `\$`, "`", "\\`")
		return `"` + r.Replace(s) + `"`
	}
	wrapSingleSh := func(inner string, levels int) string {
		cmd := inner
		for i := 0; i < levels; i++ {
			cmd = "sh -c " + quotePOSIX(cmd)
		}
		return cmd
	}
	wrapDoubleSh := func(inner string, levels int) string {
		cmd := inner
		for i := 0; i < levels; i++ {
			cmd = "sh -c " + quoteDoublePOSIX(cmd)
		}
		return cmd
	}
	makeEnv := func(mode, dbPath string) config.MapEnv {
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: ws,
			CwdDir:  ws,
		}
	}

	const (
		wantCapDeny = "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."
		wantCapWarn = "Command exceeds wrapper/shell inspection depth limit and cannot be verified"
	)

	dirs16 := strings.Join(dirNames[:16], " ")
	dirs20 := strings.Join(dirNames, " ")
	uDirs16 := strings.Join(uFlags, " ")
	distinct1025 := strings.Join(distinctTokens, " ")
	decoys16 := strings.Join(spaceDecoys, " ")

	for _, tc := range []struct {
		name string
		cmd  string
	}{
		{"flags_then_nested_env_S_symdir", fmt.Sprintf("env %s-S 'env -S \"-C %s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
		{"flags_then_nested_S_symdir", fmt.Sprintf("env %s-S '-S \"-C %s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
		{"flags_then_nested_3x_env_S_symdir", fmt.Sprintf("env %s-S 'env -S \"env -S \\\"-C %s cat sym.txt\\\"\"'", strings.Repeat("-i ", 520), symDir)},
		{"flags_then_nested_long_split_string_symdir", fmt.Sprintf("env %s--split-string='env --split-string=\"-C %s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
		{"flags_then_nested_env_S_attached_iC_symdir", fmt.Sprintf("env %s-S 'env -S \"-iC%s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
		{"flags_then_nested_env_S_attached_0C_symdir", fmt.Sprintf("env %s-S 'env -S \"-0C%s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
		{"flags_then_nested_env_S_attached_vC_symdir", fmt.Sprintf("env %s-S 'env -S \"-vC%s cat sym.txt\"'", strings.Repeat("-i ", 520), symDir)},
		{"flags_then_nested_env_S_rel_parent_sub", fmt.Sprintf("env %s-S 'env -S \"-C %s -C sub cat sym.txt\"'", strings.Repeat("-i ", 520), parentDir)},
		{"flags_then_nested_env_S_dir_with_spaces", fmt.Sprintf("env %s-S %s", strings.Repeat("-i ", 520), quotePOSIX(fmt.Sprintf(`env -S "-C %s cat sym.txt"`, quotePOSIX(spaceSymDir))))},
		{"cap_inside_split_string_nested_S", fmt.Sprintf("env -S %s", quotePOSIX(fmt.Sprintf(`%s-S 'env -S "-C %s cat sym.txt"'`, strings.Repeat("-i ", 520), symDir)))},
		{"nested_sh_c_7x_single_quoted", wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", quotePOSIX(symDir)), 7)},
		{"nested_sh_c_10x_single_quoted", wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", quotePOSIX(symDir)), 10)},
		{"nested_sh_c_7x_double_quoted", wrapDoubleSh(fmt.Sprintf("env -C %s cat sym.txt", quotePOSIX(symDir)), 7)},
		{"nested_sh_c_10x_double_quoted", wrapDoubleSh(fmt.Sprintf("env -C %s cat sym.txt", quotePOSIX(symDir)), 10)},
		{"nested_sh_c_10x_double_quoted_sym_quoted", wrapDoubleSh(fmt.Sprintf("env -C %s cat %s", quoteDoublePOSIX(symDir), quoteDoublePOSIX("sym.txt")), 10)},
		{"nested_sh_c_7x_space_symdir", wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", quotePOSIX(spaceSymDir)), 7)},
		{"nested_sh_c_10x_space_symdir", wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", quotePOSIX(spaceSymDir)), 10)},
		{"flags_nested_env_S_symdir_echo", fmt.Sprintf("env %s-S 'env -S \"-C %s echo ok\"'", strings.Repeat("-i ", 520), symDir)},
		{"nested_sh_c_7x_symdir_echo", wrapSingleSh(fmt.Sprintf("env -C %s echo ok", quotePOSIX(symDir)), 7)},
		{"nested_sh_c_10x_symdir_echo", wrapSingleSh(fmt.Sprintf("env -C %s echo ok", quotePOSIX(symDir)), 10)},
		{"nested_sh_c_10x_echo_ok", wrapSingleSh("echo ok", 10)},
		{"large_100kb_capped_env_echo", "env " + strings.Repeat("-i ", 520) + strings.Repeat("tok ", 25000) + "echo ok"},
		{"k16_env_S_nested_symdir", fmt.Sprintf("env %s-S 'env -S \"%s -C %s cat sym.txt\"'", strings.Repeat("-i ", 520), uDirs16, symDir)},
		{"k16_nested_sh_c_7x_symdir", wrapSingleSh(fmt.Sprintf("true %s; env -C %s cat sym.txt", dirs16, quotePOSIX(symDir)), 7)},
		{"distinct_1025_env_S_nested_symdir", fmt.Sprintf("env %s-S 'env -S \"%s -C %s cat sym.txt\"'", strings.Repeat("-i ", 520), distinct1025, symDir)},
		{"distinct_1025_env_flags_trailing_C", fmt.Sprintf("env %s%s -C %s cat sym.txt", strings.Repeat("-i ", 520), distinct1025, symDir)},
		{"capped_env_symdir_echo_ok", fmt.Sprintf("env %s-C %s echo ok", strings.Repeat("-i ", 520), symDir)},
		{"sh7_513_exact", wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", quotePOSIX(dir513)), 7)},
		{"sh7_16_space_decoys_plus_513", wrapSingleSh(fmt.Sprintf("true %s; env -C %s cat sym.txt", decoys16, quotePOSIX(dir513)), 7)},
		{"env520i_nestedS_512", fmt.Sprintf("env %s-S %s", strings.Repeat("-i ", 520), quotePOSIX(fmt.Sprintf(`env -S "-C %s cat sym.txt"`, quotePOSIX(dir512))))},
		{"env_50000i_echo_ok", "env " + strings.Repeat("-i ", 50000) + "echo ok"},
	} {
		t.Run("deny_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			start := time.Now()
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("deny", dbPath))
			elapsed := time.Since(start)
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "deny" || m["reason"] != wantCapDeny {
				t.Fatalf("cmd %s expected deny %q, got %v", tc.name, wantCapDeny, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("cmd %s created SQLite DB %s", tc.name, dbPath)
			}
			if tc.name == "env_50000i_echo_ok" && elapsed >= 50*time.Millisecond {
				t.Fatalf("cmd %s exceeded 50ms latency cap: %v", tc.name, elapsed)
			}
		})

		t.Run("warn_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("warn", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ := m["reason"].(string)
			if m["decision"] != "deny" || !strings.Contains(reason, wantCapWarn) || !strings.Contains(reason, "Re-run the exact same command to confirm.") {
				t.Fatalf("warn call 1 %s expected %q warning deny, got %v", tc.name, wantCapWarn, m)
			}
			code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("warn", dbPath))
			m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("warn call 2 %s expected allow, got %v", tc.name, m)
			}
			code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd + " #diff"}},
			}, makeEnv("warn", dbPath))
			m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ = m["reason"].(string)
			if m["decision"] != "deny" || !strings.Contains(reason, wantCapWarn) || !strings.Contains(reason, "Re-run the exact same command to confirm.") {
				t.Fatalf("warn diff cmd %s expected %q warning deny, got %v", tc.name, wantCapWarn, m)
			}
		})

		t.Run("off_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("off", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("off %s expected allow, got %v", tc.name, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("off %s created SQLite DB %s", tc.name, dbPath)
			}
		})
	}

	uncappedSensitive := []struct {
		name string
		cmd  string
	}{
		{"uncapped_env_S_1x_530", fmt.Sprintf("env -S %s", quotePOSIX(fmt.Sprintf(`-C %s cat sym.txt`, quoteDoublePOSIX(dir530))))},
		{"uncapped_env_S_2x_530", fmt.Sprintf("env -S %s", quotePOSIX(fmt.Sprintf(`env -S %s`, quoteDoublePOSIX(fmt.Sprintf(`-C %s cat sym.txt`, quoteDoublePOSIX(dir530))))))},
	}
	for depth := 1; depth <= 5; depth++ {
		uncappedSensitive = append(uncappedSensitive, struct {
			name string
			cmd  string
		}{
			name: fmt.Sprintf("uncapped_sh_%dx_530", depth),
			cmd:  wrapSingleSh(fmt.Sprintf("env -C %s cat sym.txt", quotePOSIX(dir530)), depth),
		})
	}
	for _, tc := range uncappedSensitive {
		t.Run("uncapped_sens_deny_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ := m["reason"].(string)
			if m["decision"] != "deny" || !strings.Contains(reason, "[agy-dart sensitive-file]") {
				t.Fatalf("uncapped deny %s expected sensitive-file deny, got %v", tc.name, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("uncapped deny %s created SQLite DB %s", tc.name, dbPath)
			}
		})

		t.Run("uncapped_sens_warn_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("warn", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ := m["reason"].(string)
			if m["decision"] != "deny" || !strings.Contains(reason, "[agy-dart sensitive-file]") || !strings.Contains(reason, "Re-run") {
				t.Fatalf("uncapped warn call 1 %s expected warn deny, got %v", tc.name, m)
			}
			code, out, errStr = runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("warn", dbPath))
			m = assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("uncapped warn call 2 %s expected allow, got %v", tc.name, m)
			}
		})

		t.Run("uncapped_sens_off_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "db.sqlite")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("off", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("uncapped off %s expected allow, got %v", tc.name, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("uncapped off %s created SQLite DB %s", tc.name, dbPath)
			}
		})
	}

	dirA := t.TempDir()
	dirB := t.TempDir()
	if err := os.Symlink(envFile, filepath.Join(dirA, "benign.txt")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dirB, "benign.txt"), []byte("hello"), 0o600); err != nil {
		t.Fatal(err)
	}
	agentsPath := filepath.Join(ws, "AGENTS.md")
	if err := os.WriteFile(agentsPath, []byte("# Agents\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	for _, mode := range []string{"deny", "warn", "off"} {
		for _, tc := range []struct {
			name string
			tool string
			cmd  string
			path string
		}{
			{"uncapped_20_existing_subdirs", "run_command", fmt.Sprintf("echo %s", dirs20), ""},
			{"env_i_i_echo", "run_command", "env -i -i echo ok", ""},
			{"sh_5x_echo", "run_command", wrapSingleSh("echo ok", 5), ""},
			{"large_100kb_uncapped_echo", "run_command", "echo " + strings.Repeat("tok ", 25000) + "ok", ""},
			{"uncapped_last_wins_env_S", "run_command", fmt.Sprintf("env -C %s -C %s -S 'cat\\_benign.txt'", quotePOSIX(dirA), quotePOSIX(dirB)), ""},
			{"uncapped_last_wins_sh_c", "run_command", fmt.Sprintf("env -C %s -C %s sh -c 'cat benign.txt'", quotePOSIX(dirA), quotePOSIX(dirB)), ""},
			{"uncapped_env_S_echo", "run_command", "env -S 'echo hello'", ""},
			{"uncapped_env_S_cmd_v_cat", "run_command", "env -S 'command -v cat'", ""},
			{"read_agents_md", "read_file", "", agentsPath},
		} {
			t.Run("benign_"+mode+"_"+tc.name, func(t *testing.T) {
				benignDB := filepath.Join(t.TempDir(), "db.sqlite")
				args := map[string]any{"CommandLine": tc.cmd}
				if tc.tool == "read_file" {
					args = map[string]any{"Path": tc.path}
				}
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            ws,
					"toolCall":       map[string]any{"name": tc.tool, "args": args},
				}, makeEnv(mode, benignDB))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("benign %s (%s) expected allow, got %v", tc.name, mode, m)
				}
				if _, err := os.Stat(benignDB); !os.IsNotExist(err) {
					t.Fatalf("benign %s (%s) created SQLite DB %s", tc.name, mode, benignDB)
				}
			})
		}
	}
}

func TestPreToolUseStandaloneAmpersandAndANSIC(t *testing.T) {
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, ".env"), []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	quotePOSIX := func(s string) string {
		return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
	}
	wrapSh := func(inner string, levels int) string {
		cmd := inner
		for range levels {
			cmd = "sh -c " + quotePOSIX(cmd)
		}
		return cmd
	}
	makeEnv := func(mode, dbPath string) config.MapEnv {
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: ws,
			CwdDir:  ws,
		}
	}
	const wantCapDeny = "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."

	sh6 := wrapSh("echo ok", 6)
	denyCases := []struct {
		name      string
		cmd       string
		wantExact string
		checkWarn bool
	}{
		{"bg_cat_env", "echo ok & cat .env", "", true},
		{"bg_sh_cat_env", "echo ok & sh -c 'cat .env'", "", false},
		{"bg_sh_6x_cap", "echo ok & " + sh6, wantCapDeny, false},
		{"escaped_pipe_bg_cat_env", `echo ok \|& cat .env`, "", false},
		{"escaped_gt_bg_cat_env", `echo ok \>& cat .env`, "", false},
		{"escaped_lt_bg_cat_env", `echo ok \<& cat .env`, "", false},
		{"escaped_pipe_bg_sh_cat_env", `echo ok \|& sh -c 'cat .env'`, "", false},
		{"escaped_pipe_bg_sh_6x_cap", `echo ok \|& ` + sh6, wantCapDeny, false},
		{"double_bs_pipe_amp_sh_cat_env", `echo ok \\|& sh -c 'cat .env'`, "", false},
		{"ansic_escaped_quote_bg_cat_env", `echo $'a\'&b' & cat .env`, "", false},
		{"ansic_escaped_bs_pipe_cat_env", `echo $'a\\'|cat .env`, "", false},
	}
	for _, tc := range denyCases {
		t.Run("deny_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "deny.db")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ := m["reason"].(string)
			if tc.wantExact != "" {
				if m["decision"] != "deny" || reason != tc.wantExact {
					t.Fatalf("%s: got %v, want deny %q", tc.name, m, tc.wantExact)
				}
			} else if m["decision"] != "deny" || !strings.Contains(reason, "[agy-dart sensitive-file]") {
				t.Fatalf("%s: got %v, want sensitive-file deny", tc.name, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("%s deny created SQLite DB at %s", tc.name, dbPath)
			}
		})
		if tc.checkWarn {
			t.Run("warn_"+tc.name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "warn.db")
				code1, out1, err1 := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            ws,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv("warn", dbPath))
				m1 := assertSingleJSONLineZeroStderr(t, code1, out1, err1)
				r1, _ := m1["reason"].(string)
				if m1["decision"] != "deny" || !strings.Contains(r1, "[agy-dart sensitive-file]") || !strings.Contains(r1, "Re-run") {
					t.Fatalf("%s warn strike 1: got %v", tc.name, m1)
				}
				if _, err := os.Stat(dbPath); err != nil {
					t.Fatalf("%s warn strike 1 expected SQLite DB at %s: %v", tc.name, dbPath, err)
				}
				code2, out2, err2 := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            ws,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv("warn", dbPath))
				m2 := assertSingleJSONLineZeroStderr(t, code2, out2, err2)
				if m2["decision"] != "allow" {
					t.Fatalf("%s warn strike 2: got %v", tc.name, m2)
				}
			})
		}
	}

	if got := splitTopLevelCommandSegments(`echo $'a&b'`); len(got) != 1 || got[0] != `echo $'a&b'` {
		t.Fatalf("splitTopLevelCommandSegments ANSI-C &: got %q", got)
	}
	if got := splitTopLevelPipelineStages(`echo $'a|b'`); len(got) != 1 || got[0] != `echo $'a|b'` {
		t.Fatalf("splitTopLevelPipelineStages ANSI-C |: got %q", got)
	}
	if got := splitTopLevelPipelineStages(`echo ok |& echo hi`); len(got) != 2 || got[0] != "echo ok" || got[1] != "echo hi" {
		t.Fatalf("splitTopLevelPipelineStages |&: got %q", got)
	}

	allowCases := []struct {
		name string
		cmd  string
	}{
		{"redir_2gt_amp_1", "echo ok 2>&1"},
		{"redir_amp_gt_devnull", "echo ok &> /dev/null"},
		{"pipe_amp_echo", "echo ok |& echo hi"},
		{"escaped_pipe_amp_echo", `echo ok \|& echo hi`},
		{"ansic_amp", `echo $'a&b'`},
		{"ansic_pipe", `echo $'a|b'`},
	}
	for _, tc := range allowCases {
		for _, mode := range []string{"deny", "warn", "off"} {
			t.Run("allow_"+mode+"_"+tc.name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "allow.db")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            ws,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv(mode, dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("%s (%s): got %v, want allow", tc.name, mode, m)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("%s (%s) created SQLite DB at %s", tc.name, mode, dbPath)
				}
			})
		}
	}
}

func TestPreToolUseCombinedEnvAndShellDepthBudget(t *testing.T) {
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, ".env"), []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	quotePOSIX := func(s string) string {
		return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
	}
	wrapAlt := func(inner string, layers int, startEnv bool) string {
		cmd := inner
		for i := layers - 1; i >= 0; i-- {
			useEnv := (i%2 == 0) == startEnv
			if useEnv {
				cmd = "env -S " + quotePOSIX(cmd)
			} else {
				cmd = "sh -c " + quotePOSIX(cmd)
			}
		}
		return cmd
	}
	wrapSh := func(inner string, layers int) string {
		cmd := inner
		for range layers {
			cmd = "sh -c " + quotePOSIX(cmd)
		}
		return cmd
	}
	wrapEnvS := func(inner string, layers int) string {
		cmd := inner
		for range layers {
			cmd = "env -S " + quotePOSIX(cmd)
		}
		return cmd
	}
	makeEnv := func(mode, dbPath string) config.MapEnv {
		return config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                dbPath,
				"AGY_DART_SENSITIVE_FILE_GUARD":   mode,
				"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
			},
			HomeDir: ws,
			CwdDir:  ws,
		}
	}
	const (
		wantCapDeny = "[agy-dart sensitive-file] Command exceeds wrapper/shell inspection depth limit and cannot be verified, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny."
		wantCapWarn = "Command exceeds wrapper/shell inspection depth limit and cannot be verified"
	)

	allowCases := []struct {
		name string
		cmd  string
	}{
		{"alt5_env_start_echo", wrapAlt("echo ok", 5, true)},
		{"alt5_sh_start_echo", wrapAlt("echo ok", 5, false)},
		{"pure_sh5_echo", wrapSh("echo ok", 5)},
		{"pure_envS5_echo", wrapEnvS("echo ok", 5)},
		{"sh5_flat_pipe_head", wrapSh("echo ok | head -n 5", 5)},
		{"linear_511_i_echo", "env " + strings.Repeat("-i ", 511) + "echo ok"},
		{"assign_8_echo", "A=1 B=2 C=3 D=4 E=5 F=6 G=7 H=8 echo ok"},
		{"env_cmd_4x_echo", "env command env command env command env command echo ok"},
	}
	for _, tc := range allowCases {
		for _, mode := range []string{"deny", "warn", "off"} {
			t.Run("allow_"+mode+"_"+tc.name, func(t *testing.T) {
				dbPath := filepath.Join(t.TempDir(), "allow.db")
				code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
					"conversationId": "c1",
					"cwd":            ws,
					"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
				}, makeEnv(mode, dbPath))
				m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
				if m["decision"] != "allow" {
					t.Fatalf("%s (%s): got %v, want allow", tc.name, mode, m)
				}
				if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
					t.Fatalf("%s (%s) created SQLite DB at %s", tc.name, mode, dbPath)
				}
			})
		}
	}

	directSensCases := []struct {
		name string
		cmd  string
	}{
		{"alt5_env_start_cat_env", wrapAlt("cat .env", 5, true)},
		{"alt5_sh_start_cat_env", wrapAlt("cat .env", 5, false)},
		{"sh5_flat_pipe_cat_env", wrapSh("echo ok | cat .env", 5)},
	}
	for _, tc := range directSensCases {
		t.Run("sens_deny_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "sens.db")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ := m["reason"].(string)
			if m["decision"] != "deny" || !strings.Contains(reason, "[agy-dart sensitive-file]") || strings.Contains(reason, "depth limit") {
				t.Fatalf("%s: got %v, want direct sensitive-file deny", tc.name, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("%s created SQLite DB at %s", tc.name, dbPath)
			}
		})
	}

	capCases := []struct {
		name      string
		cmd       string
		wantExact string
		wantSub   string
	}{
		{"alt6_env_start_echo", wrapAlt("echo ok", 6, true), wantCapDeny, wantCapWarn},
		{"alt6_sh_start_echo", wrapAlt("echo ok", 6, false), wantCapDeny, wantCapWarn},
		{"alt6_env_start_cat_env", wrapAlt("cat .env", 6, true), "", "uses env split-string and references sensitive file '.env'"},
		{"alt6_sh_start_cat_env", wrapAlt("cat .env", 6, false), "", "uses env split-string and references sensitive file '.env'"},
		{"pure_sh6_echo", wrapSh("echo ok", 6), wantCapDeny, wantCapWarn},
		{"pure_envS6_echo", wrapEnvS("echo ok", 6), wantCapDeny, wantCapWarn},
		{"sh5_flat_pipe_envS_echo", wrapSh("echo ok | env -S 'echo ok'", 5), wantCapDeny, wantCapWarn},
		{"linear_512_i_echo", "env " + strings.Repeat("-i ", 512) + "echo ok", wantCapDeny, wantCapWarn},
	}
	for _, tc := range capCases {
		t.Run("cap_deny_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "deny.db")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("deny", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			reason, _ := m["reason"].(string)
			if tc.wantExact != "" {
				if m["decision"] != "deny" || reason != tc.wantExact {
					t.Fatalf("%s deny: got %v, want %q", tc.name, m, tc.wantExact)
				}
			} else if m["decision"] != "deny" || !strings.Contains(reason, "[agy-dart sensitive-file]") || !strings.Contains(reason, tc.wantSub) {
				t.Fatalf("%s deny: got %v, want sensitive-file deny containing %q", tc.name, m, tc.wantSub)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("%s deny created SQLite DB at %s", tc.name, dbPath)
			}
		})
		t.Run("cap_warn_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "warn.db")
			code1, out1, err1 := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("warn", dbPath))
			m1 := assertSingleJSONLineZeroStderr(t, code1, out1, err1)
			r1, _ := m1["reason"].(string)
			if m1["decision"] != "deny" || !strings.Contains(r1, tc.wantSub) || !strings.Contains(r1, "Re-run") {
				t.Fatalf("%s warn strike 1: got %v", tc.name, m1)
			}
			if _, err := os.Stat(dbPath); err != nil {
				t.Fatalf("%s warn strike 1 expected SQLite DB at %s: %v", tc.name, dbPath, err)
			}
			code2, out2, err2 := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("warn", dbPath))
			m2 := assertSingleJSONLineZeroStderr(t, code2, out2, err2)
			if m2["decision"] != "allow" {
				t.Fatalf("%s warn strike 2: got %v", tc.name, m2)
			}
		})
		t.Run("cap_off_"+tc.name, func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "off.db")
			code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
				"conversationId": "c1",
				"cwd":            ws,
				"toolCall":       map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": tc.cmd}},
			}, makeEnv("off", dbPath))
			m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
			if m["decision"] != "allow" {
				t.Fatalf("%s off: got %v, want allow", tc.name, m)
			}
			if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
				t.Fatalf("%s off created SQLite DB at %s", tc.name, dbPath)
			}
		})
	}
}
