package devtools

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/config"
	"agy-dart/internal/security"
)

func writeDiscoverTranscriptFile(t *testing.T, brainRoot, convID, filename string, rawLines []string, mtime time.Time) string {
	t.Helper()
	dir := filepath.Join(brainRoot, convID, ".system_generated", "logs")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, filename)
	if err := os.WriteFile(file, []byte(strings.Join(rawLines, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(file, mtime, mtime); err != nil {
		t.Fatal(err)
	}
	return file
}

func marshalStepLines(t *testing.T, steps []map[string]any) []string {
	t.Helper()
	out := make([]string, 0, len(steps))
	for _, st := range steps {
		b, err := json.Marshal(st)
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, string(b))
	}
	return out
}

func TestCLIDiscoverDefaultAuditZeroScanAndNoDBRequired(t *testing.T) {
	tmp := t.TempDir()
	brainRoot := filepath.Join(tmp, "brain")
	dbPath := filepath.Join(tmp, "missing-context.db")
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

	body := strings.Repeat("container log line\n", 300) // ~5.7 KB
	writeDiscoverTranscriptFile(t, brainRoot, "conv-no-db", "transcript_full.jsonl", marshalStepLines(t, []map[string]any{
		{
			"type": "PLANNER_RESPONSE",
			"tool_calls": []any{
				map[string]any{"id": "c1", "name": "run_command", "args": map[string]any{"CommandLine": "docker logs web-app"}},
			},
		},
		{
			"type":         "TOOL_RESULT",
			"tool_call_id": "c1",
			"exit_code":    0,
			"content":      "Created At: 2026-12-20T00:00:00Z\nCompleted At: 2026-12-20T00:00:01Z\nCommand exited with code 0.\n\nCommand output:\n" + body,
		},
	}), now.Add(-time.Hour))

	env := config.MapEnv{
		HomeDir: tmp,
		CwdDir:  tmp,
		Vars:    map[string]string{"AGY_DART_DB_PATH": dbPath},
	}

	// Default audit cli (Discover=false) must stay on SQLite ledger and never scan transcripts.
	ledgerOut, err := RunCLIAudit(context.Background(), env, CLIAuditOptions{
		JSON:       true,
		BrainRoots: []string{brainRoot},
		NowMs:      now.UnixMilli(),
	})
	if err != nil {
		t.Fatalf("default RunCLIAudit failed: %v", err)
	}
	if strings.Contains(ledgerOut, "docker logs") || strings.Contains(ledgerOut, `"mode": "discover"`) {
		t.Fatalf("default audit cli must not scan transcripts:\n%s", ledgerOut)
	}

	// Discover mode works without SQLite DB and must not create one.
	discOut, err := RunCLIAudit(context.Background(), env, CLIAuditOptions{
		Discover:   true,
		JSON:       true,
		BrainRoots: []string{brainRoot},
		NowMs:      now.UnixMilli(),
	})
	if err != nil {
		t.Fatalf("RunCLIAudit --discover failed: %v", err)
	}
	if _, statErr := os.Stat(dbPath); !os.IsNotExist(statErr) {
		t.Fatalf("audit cli --discover must not create SQLite DB at %s", dbPath)
	}
	var rep CLIDiscoverReport
	if err := json.Unmarshal([]byte(discOut), &rep); err != nil {
		t.Fatalf("invalid discover JSON: %v\n%s", err, discOut)
	}
	if rep.Mode != "discover" || rep.Summary.Missed != 1 || len(rep.Missed) != 1 || rep.Missed[0].Family != "docker logs" {
		t.Fatalf("unexpected discover report: %+v", rep)
	}
	if rep.Missed[0].TotalObservedBytes != int64(len(body)) {
		t.Fatalf("observed bytes mismatch: got %d, want %d", rep.Missed[0].TotalObservedBytes, len(body))
	}
}

func TestCLIDiscoverIDPairingFourCategoriesRedactionAndReadOnlySuggest(t *testing.T) {
	tmp := t.TempDir()
	brainRoot := filepath.Join(tmp, "brain")
	ws := filepath.Join(tmp, "secret-project")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

	secretTok := "sk-ant-api03-SUPERSECRETTOKEN12345678901234567890"
	secretPath := filepath.Join(ws, "private-dir", "creds.txt")
	spilledFile := filepath.Join(tmp, "spilled-output.txt")
	if err := os.WriteFile(spilledFile, []byte("DO_NOT_READ_EXTERNAL_SPILL_FILE "+strings.Repeat("x", 9000)), 0o644); err != nil {
		t.Fatal(err)
	}

	dockerBody1 := strings.Repeat("INFO service started ok\n", 200)  // 4800 B
	dockerBody2 := strings.Repeat("INFO request handled 200\n", 100) // 2500 B
	curlBody := strings.Repeat("<html>ok</html>\n", 300)             // 4800 B

	// Session 1: out-of-order ID pairing + all 4 categories + secret/path redaction.
	writeDiscoverTranscriptFile(t, brainRoot, "sess-1", "transcript_full.jsonl", marshalStepLines(t, []map[string]any{
		{"type": "USER_INPUT", "cwd": ws, "content": "audit commands"},
		{
			"type": "PLANNER_RESPONSE",
			"cwd":  ws,
			"tool_calls": []any{
				// Filtered: self_invocation
				map[string]any{"id": "f-self", "name": "run_command", "args": map[string]any{"CommandLine": `agy-dart cli-filter --rule git-status --b64 Z2l0IHN0YXR1cw`}},
				// Filtered: matched builtin rule (including gradle -i exception)
				map[string]any{"id": "f-rule1", "name": "run_command", "args": map[string]any{"CommandLine": "go test ./..."}},
				map[string]any{"id": "f-rule2", "name": "Bash", "args": map[string]any{"command": "./gradlew build -i -s"}},
				// Filtered: unmatched command whose historical output has cli-filter marker
				map[string]any{"id": "f-mark", "name": "exec_command", "args": map[string]any{"cmd": "customtool status"}},
				// Exempt: daemon, async WaitMsBeforeAsync string, unsafe pipe, coreSkipFlag, ruleSkipFlag, short -i
				map[string]any{"id": "e-daemon", "name": "run_command", "args": map[string]any{"CommandLine": "docker logs web", "IsDaemon": true}},
				map[string]any{"id": "e-async", "name": "run_command", "args": map[string]any{"CommandLine": "docker logs web", "WaitMsBeforeAsync": "1500"}},
				map[string]any{"id": "e-pipe", "name": "run_command", "args": map[string]any{"CommandLine": "docker logs web | grep ERROR"}},
				map[string]any{"id": "e-core", "name": "run_command", "args": map[string]any{"CommandLine": "docker logs --json web"}},
				map[string]any{"id": "e-rskip", "name": "run_command", "args": map[string]any{"CommandLine": "kubectl logs pod-1 -f"}},
				map[string]any{"id": "e-shorti", "name": "run_command", "args": map[string]any{"CommandLine": "docker logs -i web"}},
				// Missed (out-of-order results below): docker logs with secret + curl with URL credentials
				map[string]any{"id": "m-docker", "name": "run_command", "args": map[string]any{"CommandLine": "docker logs prod-api-" + secretTok + " " + secretPath, "WaitMsBeforeAsync": "5000"}},
				map[string]any{"id": "m-curl", "name": "pwsh", "args": map[string]any{"command": `C:\Tools\curl.exe https://admin:` + secretTok + `@internal.local/secret`}},
				// Insufficient: unpaired, duplicate ID, conflicting ID, spilled output, truncated_fields
				map[string]any{"id": "i-unpaired", "name": "run_command", "args": map[string]any{"CommandLine": "mvn test"}},
				map[string]any{"id": "i-dup", "name": "run_command", "args": map[string]any{"CommandLine": "mvn compile"}},
				map[string]any{"id": "i-dup", "name": "run_command", "args": map[string]any{"CommandLine": "mvn package"}},
				map[string]any{"id": "i-conf1", "call_id": "i-conf2", "name": "run_command", "args": map[string]any{"CommandLine": "mvn verify"}},
				map[string]any{"id": "i-spill", "name": "run_command", "args": map[string]any{"CommandLine": "docker ps"}},
				map[string]any{"id": "i-trunc", "name": "run_command", "args": map[string]any{"CommandLine": "docker images"}},
			},
		},
		// Out-of-order results!
		{"type": "TOOL_RESULT", "tool_call_id": "m-curl", "exit_code": 0, "content": curlBody},
		{"type": "TOOL_RESULT", "tool_call_id": "f-mark", "exit_code": 0, "content": "ok\n[agy-dart cli-filter: rule=custom:old, 4000B -> 200B (-95%)]"},
		{"type": "TOOL_RESULT", "tool_call_id": "m-docker", "exit_code": 0, "content": "Created At: 2026-12-20T00:00:00Z\nCompleted At: 2026-12-20T00:00:01Z\nCommand exited with code 0.\n\nCommand output:\n" + dockerBody1},
		{"type": "TOOL_RESULT", "tool_call_id": "i-dup", "exit_code": 0, "content": "should not pair"},
		{"type": "TOOL_RESULT", "tool_call_id": "i-spill", "exit_code": 0, "content": "Created At: 2026-12-20T00:00:00Z\nThe tool's output was truncated due to being too long. You can find the full output in a file at file:///" + filepath.ToSlash(spilledFile) + ".\n\nCommand output:\npreview"},
		{"type": "TOOL_RESULT", "tool_call_id": "i-trunc", "exit_code": 0, "truncated_fields": []any{"content"}, "content": "preview\n<truncated 1000 bytes>\ntail"},
	}), now.Add(-2*time.Hour))

	// Session 2: second session for `docker logs` so it becomes complete_multi_session.
	writeDiscoverTranscriptFile(t, brainRoot, "sess-2", "transcript_full.jsonl", marshalStepLines(t, []map[string]any{
		{"type": "USER_INPUT", "cwd": ws, "content": "check logs again"},
		{
			"type": "PLANNER_RESPONSE",
			"cwd":  ws,
			"tool_calls": []any{
				map[string]any{"id": "d2", "name": "run_command", "args": map[string]any{"CommandLine": "docker.exe logs worker-2"}},
			},
		},
		{"type": "TOOL_RESULT", "tool_call_id": "d2", "exit_code": 0, "content": dockerBody2},
	}), now.Add(-time.Hour))

	env := config.MapEnv{HomeDir: tmp, CwdDir: ws}
	jsonOut, err := RunCLIDiscover(context.Background(), env, CLIAuditOptions{
		Discover:       true,
		SuggestFilters: true,
		JSON:           true,
		Workspace:      ws,
		BrainRoots:     []string{brainRoot},
		NowMs:          now.UnixMilli(),
	})
	if err != nil {
		t.Fatalf("RunCLIDiscover JSON: %v", err)
	}
	mdOut, err := RunCLIDiscover(context.Background(), env, CLIAuditOptions{
		Discover:       true,
		SuggestFilters: true,
		JSON:           false,
		Workspace:      ws,
		BrainRoots:     []string{brainRoot},
		NowMs:          now.UnixMilli(),
	})
	if err != nil {
		t.Fatalf("RunCLIDiscover Markdown: %v", err)
	}

	// Verify strict redaction: no secrets, no paths, no URLs, no spilled file content.
	for name, txt := range map[string]string{"JSON": jsonOut, "MD": mdOut} {
		for _, forbidden := range []string{secretTok, "private-dir", "creds.txt", "internal.local", "DO_NOT_READ_EXTERNAL_SPILL_FILE", "prod-api"} {
			if strings.Contains(txt, forbidden) {
				t.Fatalf("%s output leaked sensitive token %q:\n%s", name, forbidden, txt)
			}
		}
	}

	// Verify read-only: neither global nor project filters.json created.
	for _, p := range []string{
		filepath.Join(tmp, ".agy-dart", "filters.json"),
		filepath.Join(ws, ".agy-dart", "filters.json"),
	} {
		if _, statErr := os.Stat(p); !os.IsNotExist(statErr) {
			t.Fatalf("--suggest-filters must never create %s", p)
		}
	}

	var rep CLIDiscoverReport
	if err := json.Unmarshal([]byte(jsonOut), &rep); err != nil {
		t.Fatalf("invalid discover JSON: %v", err)
	}
	if rep.Summary.Filtered != 4 {
		t.Fatalf("want 4 filtered, got %d (%+v)", rep.Summary.Filtered, rep.Summary.FilteredByReason)
	}
	if rep.Summary.Exempt != 6 {
		t.Fatalf("want 6 exempt, got %d (%+v)", rep.Summary.Exempt, rep.Summary.ExemptByReason)
	}
	if rep.Summary.Missed != 3 {
		t.Fatalf("want 3 missed calls (2 docker logs + 1 curl), got %d (%+v)", rep.Summary.Missed, rep.Missed)
	}
	if rep.Summary.Insufficient != 6 {
		t.Fatalf("want 6 insufficient calls, got %d (%+v)", rep.Summary.Insufficient, rep.Summary.InsufficientByReason)
	}
	if rep.Summary.IDPaired < 4 || rep.Summary.TurnVerified != 0 {
		t.Fatalf("unexpected pairing counters: idPaired=%d turnVerified=%d", rep.Summary.IDPaired, rep.Summary.TurnVerified)
	}

	// Ranking: docker logs (7300 B, 2 calls, 2 sessions) before curl (4800 B, 1 call, 1 session).
	if len(rep.Missed) != 2 || rep.Missed[0].Family != "docker logs" || rep.Missed[1].Family != "curl" {
		t.Fatalf("unexpected missed ranking: %+v", rep.Missed)
	}
	if rep.Missed[0].Sessions != 2 || rep.Missed[0].SampleStatus != "complete_multi_session" || rep.Missed[0].TotalObservedBytes != int64(len(dockerBody1)+len(dockerBody2)) {
		t.Fatalf("unexpected docker logs stats: %+v", rep.Missed[0])
	}

	// Validate suggested filters regex safety via security.CompileUserRegex.
	if rep.SuggestedFilters == nil || !rep.SuggestedFilters.ReadOnly || len(rep.SuggestedFilters.Rules) != 2 {
		t.Fatalf("unexpected suggestedFilters: %+v", rep.SuggestedFilters)
	}
	for _, s := range rep.SuggestedFilters.Rules {
		re, cErr := security.CompileUserRegex(s.Match, false, false)
		if cErr != nil {
			t.Fatalf("suggested rule %q failed CompileUserRegex(%q): %v", s.ID, s.Match, cErr)
		}
		if !re.MatchString(s.Family) {
			t.Fatalf("suggested regex %q did not match family %q", s.Match, s.Family)
		}
	}
}

func TestCLIDiscoverAntigravityTurnVerifiedStrictBoundaries(t *testing.T) {
	tmp := t.TempDir()
	brainRoot := filepath.Join(tmp, "brain")
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

	ansiBody := "\x1b[32mLINE 1\x1b[0m\r\n  indented line 2  \r\n"

	// Good Antigravity native turn: 1 shell + 2 read_file, 3 GENERIC results, sole exit_code at exact index 1.
	// Also tests double-JSON-quoted CommandLine and string WaitMsBeforeAsync="5000".
	// Plus a second turn with explicit No output from the command. (0 bytes).
	// Plus a third turn with background launch receipt -> exempt(background_launch).
	goodLines := marshalStepLines(t, []map[string]any{
		{
			"step_index": 1,
			"type":       "PLANNER_RESPONSE",
			"tool_calls": []any{
				map[string]any{"name": "read_file", "args": map[string]any{"Path": `"/repo/a.go"`}},
				map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": `"docker ps --all"`, "WaitMsBeforeAsync": "5000"}},
				map[string]any{"name": "read_file", "args": map[string]any{"Path": `"/repo/b.go"`}},
			},
		},
		{"step_index": 2, "type": "GENERIC", "status": "DONE", "content": "Created At: 2026-12-20T00:00:00Z\nShowing lines 1-10 of 10\nCommand output:\nfake text in file"},
		{"step_index": 3, "type": "GENERIC", "status": "DONE", "exit_code": 0, "content": "Created At: 2026-12-20T00:00:00Z\nCompleted At: 2026-12-20T00:00:01Z\nCommand exited with code 0.\n\nCommand output:\n" + ansiBody},
		{"step_index": 4, "type": "GENERIC", "status": "DONE", "content": "Created At: 2026-12-20T00:00:00Z\nShowing lines 1-5 of 5\npackage b"},
		// Turn 2: explicit No output -> 0 bytes observed.
		{
			"step_index": 5,
			"type":       "PLANNER_RESPONSE",
			"tool_calls": []any{
				map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "mvn clean", "WaitMsBeforeAsync": 5000}},
			},
		},
		{"step_index": 6, "type": "GENERIC", "status": "DONE", "exit_code": 0, "content": "Created At: 2026-12-20T00:00:02Z\nCommand exited with code 0.\n\nNo output from the command.\n"},
		// Turn 3: background launch receipt -> exempt(background_launch).
		{
			"step_index": 7,
			"type":       "PLANNER_RESPONSE",
			"tool_calls": []any{
				map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "mvn test", "WaitMsBeforeAsync": 5000}},
			},
		},
		{"step_index": 8, "type": "GENERIC", "status": "DONE", "content": "Created At: 2026-12-20T00:00:03Z\nTool is running as a background task with task id: conv/task-1\n"},
	})
	writeDiscoverTranscriptFile(t, brainRoot, "agy-good", "transcript_full.jsonl", goodLines, now.Add(-time.Hour))

	// Bad / ambiguous Antigravity turns without IDs: ALL must be rejected into insufficient!
	badSteps := marshalStepLines(t, []map[string]any{
		// Bad 1: Two parallel shell calls without ID (even with exit_code on both).
		{
			"type": "PLANNER_RESPONSE",
			"tool_calls": []any{
				map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "docker ps"}},
				map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "docker images"}},
			},
		},
		{"type": "GENERIC", "exit_code": 0, "content": "Command exited with code 0.\n\nCommand output:\nok1"},
		{"type": "GENERIC", "exit_code": 0, "content": "Command exited with code 0.\n\nCommand output:\nok2"},
		// Bad 2: Call count != result count.
		{
			"type": "PLANNER_RESPONSE",
			"tool_calls": []any{
				map[string]any{"name": "read_file", "args": map[string]any{"Path": "a.go"}},
				map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "helm list"}},
			},
		},
		{"type": "GENERIC", "exit_code": 0, "content": "Command exited with code 0.\n\nCommand output:\nok"},
		// Bad 3: Sole shell receipt is at wrong index (index 0 instead of index 1).
		{
			"type": "PLANNER_RESPONSE",
			"tool_calls": []any{
				map[string]any{"name": "read_file", "args": map[string]any{"Path": "a.go"}},
				map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "helm status app"}},
			},
		},
		{"type": "GENERIC", "exit_code": 0, "content": "Command exited with code 0.\n\nCommand output:\nwrong-slot"},
		{"type": "GENERIC", "content": "Showing lines 1-2 of 2\nhello"},
		// Bad 4: Only body text says Command output:, no structured exit_code.
		{
			"type": "PLANNER_RESPONSE",
			"tool_calls": []any{
				map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "helm version"}},
			},
		},
		{"type": "GENERIC", "content": "Command output:\nno exit code field"},
	})
	// Bad 5: Malformed JSON line breaks turn contiguity.
	badSteps = append(badSteps,
		`{"type":"PLANNER_RESPONSE","tool_calls":[{"name":"run_command","args":{"CommandLine":"helm env"}}]}`,
		`{not-valid-json-continuity-break`,
		`{"type":"GENERIC","exit_code":0,"content":"Command exited with code 0.\n\nCommand output:\nbroken"}`,
	)
	writeDiscoverTranscriptFile(t, brainRoot, "agy-bad", "transcript_full.jsonl", badSteps, now.Add(-30*time.Minute))

	env := config.MapEnv{HomeDir: tmp, CwdDir: tmp}
	rep := AuditCLIDiscover(context.Background(), env, CLIAuditOptions{
		Discover:   true,
		BrainRoots: []string{brainRoot},
		NowMs:      now.UnixMilli(),
	})

	if rep.Summary.TurnVerified != 3 || rep.Summary.IDPaired != 0 {
		t.Fatalf("expected 3 turnVerified (2 missed + 1 bg launch exempt) and 0 idPaired, got turnVerified=%d idPaired=%d",
			rep.Summary.TurnVerified, rep.Summary.IDPaired)
	}
	if rep.Summary.Missed != 2 || rep.Summary.Exempt != 1 || rep.Summary.ExemptByReason["background_launch"] != 1 {
		t.Fatalf("unexpected good turn classification: summary=%+v missed=%+v", rep.Summary, rep.Missed)
	}
	if rep.Summary.Insufficient != 6 {
		t.Fatalf("expected all 6 bad calls to be insufficient, got %d (%+v)", rep.Summary.Insufficient, rep.Summary.InsufficientByReason)
	}
	if rep.Missed[0].Family != "docker ps" || rep.Missed[0].TotalObservedBytes != int64(len(ansiBody)) {
		t.Fatalf("expected exact ANSI/whitespace byte count %d for docker ps, got %+v", len(ansiBody), rep.Missed[0])
	}
	if rep.Missed[1].Family != "mvn clean" || rep.Missed[1].TotalObservedBytes != 0 {
		t.Fatalf("expected 0 observed bytes for mvn clean no-output, got %+v", rep.Missed[1])
	}
}

func TestCLIDiscoverPrefersFullTranscriptAndReportsTailTruncation(t *testing.T) {
	tmp := t.TempDir()
	brainRoot := filepath.Join(tmp, "brain")
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

	fullBody := strings.Repeat("full-output-row-0123456789\n", 250) // ~6.75 KB
	// Session A has BOTH compact (truncated_fields) and full (complete output).
	writeDiscoverTranscriptFile(t, brainRoot, "sess-full-pref", "transcript.jsonl", marshalStepLines(t, []map[string]any{
		{"type": "PLANNER_RESPONSE", "tool_calls": []any{map[string]any{"id": "c1", "name": "run_command", "args": map[string]any{"CommandLine": "docker logs api"}}}},
		{"type": "TOOL_RESULT", "tool_call_id": "c1", "exit_code": 0, "truncated_fields": []any{"content"}, "content": "head\n<truncated 5000 bytes>\ntail"},
	}), now.Add(-time.Hour))
	writeDiscoverTranscriptFile(t, brainRoot, "sess-full-pref", "transcript_full.jsonl", marshalStepLines(t, []map[string]any{
		{"type": "PLANNER_RESPONSE", "tool_calls": []any{map[string]any{"id": "c1", "name": "run_command", "args": map[string]any{"CommandLine": "docker logs api"}}}},
		{"type": "TOOL_RESULT", "tool_call_id": "c1", "exit_code": 0, "content": fullBody},
	}), now.Add(-time.Hour))

	// Session B has ONLY compact transcript.jsonl and exceeds 2 MiB to trigger tail truncation.
	// Use a few large filler lines plus generous MaxBudgetMs so slow -race CI runners
	// test tail truncation deterministically without tripping the default wall-clock budget.
	filler := strings.Repeat("x", 256*1024)
	bigLines := make([]string, 0, 14)
	for i := 0; i < 10; i++ {
		bigLines = append(bigLines, `{"type":"USER_INPUT","content":"`+filler+`"}`)
	}
	tailSteps := marshalStepLines(t, []map[string]any{
		{"type": "PLANNER_RESPONSE", "tool_calls": []any{map[string]any{"id": "t1", "name": "run_command", "args": map[string]any{"CommandLine": "mvn test"}}}},
		{"type": "TOOL_RESULT", "tool_call_id": "t1", "exit_code": 0, "content": "Tests run: 42\n"},
	})
	bigLines = append(bigLines, tailSteps...)
	writeDiscoverTranscriptFile(t, brainRoot, "sess-compact-big", "transcript.jsonl", bigLines, now.Add(-30*time.Minute))

	env := config.MapEnv{HomeDir: tmp, CwdDir: tmp}
	rep := AuditCLIDiscover(context.Background(), env, CLIAuditOptions{
		Discover:    true,
		BrainRoots:  []string{brainRoot},
		NowMs:       now.UnixMilli(),
		MaxBudgetMs: 10000,
	})

	if rep.FullSessions != 1 || rep.CompactSessions != 1 || rep.TailTruncatedSessions != 1 || !rep.Truncated {
		t.Fatalf("unexpected session/truncation counts: full=%d compact=%d tailTrunc=%d trunc=%v",
			rep.FullSessions, rep.CompactSessions, rep.TailTruncatedSessions, rep.Truncated)
	}
	if rep.Summary.Missed != 2 {
		t.Fatalf("expected 2 missed (full docker logs + tail mvn test), got %d (%+v)", rep.Summary.Missed, rep.Missed)
	}
	if rep.Missed[0].Family != "docker logs" || rep.Missed[0].TotalObservedBytes != int64(len(fullBody)) {
		t.Fatalf("expected full transcript_full.jsonl bytes %d, got %+v", len(fullBody), rep.Missed[0])
	}
}

func TestCLIDiscoverWindowsJunctionBrainRoot(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("windows NTFS junction regression test")
	}
	tmp := t.TempDir()
	targetRoot := filepath.Join(tmp, "real-brain")
	junctionRoot := filepath.Join(tmp, "junction-brain")
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

	body := "CONTAINER ID   IMAGE\nabc123         alpine\n"
	writeDiscoverTranscriptFile(t, targetRoot, "conv-junc-1", "transcript_full.jsonl", marshalStepLines(t, []map[string]any{
		{"type": "PLANNER_RESPONSE", "tool_calls": []any{map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "docker ps"}}}},
		{"type": "GENERIC", "status": "DONE", "exit_code": 0, "content": "Created At: 2026-12-20T00:00:00Z\nCommand exited with code 0.\n\nCommand output:\n" + body},
	}), now.Add(-time.Hour))

	if out, err := exec.Command("cmd", "/c", "mklink", "/J", junctionRoot, targetRoot).CombinedOutput(); err != nil {
		t.Skipf("mklink /J unavailable: %v (%s)", err, string(out))
	}

	env := config.MapEnv{HomeDir: tmp, CwdDir: tmp}
	rep := AuditCLIDiscover(context.Background(), env, CLIAuditOptions{
		Discover:   true,
		BrainRoots: []string{junctionRoot},
		NowMs:      now.UnixMilli(),
	})
	if rep.SessionsDiscovered != 1 || rep.Summary.Missed != 1 || len(rep.Missed) != 1 || rep.Missed[0].Family != "docker ps" {
		t.Fatalf("expected junction brain root to discover session cleanly, got: %+v", rep)
	}
}

func TestCLIDiscoverRedactsDBKeyAndPythonScriptArgs(t *testing.T) {
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	largeBody := strings.Repeat("row output line 0123456789\n", 200) // 5400 B (> suggest threshold)

	groups := []struct {
		name      string
		cmds      []string
		wantFams  map[string]bool
		forbidden []string
	}{
		{
			name: "db_and_kv_clis",
			cmds: []string{
				"psql acme_prod_billing",
				"mysql prod_users",
				"sqlite3 customer_records",
				"redis-cli secret_key",
			},
			wantFams: map[string]bool{
				"psql":      true,
				"mysql":     true,
				"sqlite3":   true,
				"redis-cli": true,
			},
			forbidden: []string{"acme_prod_billing", "prod_users", "customer_records", "secret_key"},
		},
		{
			name: "python_script_vs_module",
			cmds: []string{
				"python secret_deploy_job",
				"python3 private_script",
				"python3 -m my_checker",
			},
			wantFams: map[string]bool{
				"python":                true,
				"python3":               true,
				"python3 -m my_checker": true,
			},
			forbidden: []string{"secret_deploy_job", "private_script"},
		},
	}

	for _, g := range groups {
		t.Run(g.name, func(t *testing.T) {
			tmp := t.TempDir()
			brainRoot := filepath.Join(tmp, "brain")

			toolCalls := make([]any, 0, len(g.cmds))
			steps := make([]map[string]any, 0, len(g.cmds)+1)
			for idx, cmd := range g.cmds {
				id := "c" + string(rune('a'+idx))
				toolCalls = append(toolCalls, map[string]any{
					"id":   id,
					"name": "run_command",
					"args": map[string]any{"CommandLine": cmd},
				})
			}
			steps = append(steps, map[string]any{
				"type":       "PLANNER_RESPONSE",
				"tool_calls": toolCalls,
			})
			for idx := range g.cmds {
				id := "c" + string(rune('a'+idx))
				steps = append(steps, map[string]any{
					"type":         "TOOL_RESULT",
					"tool_call_id": id,
					"exit_code":    0,
					"content":      largeBody,
				})
			}
			writeDiscoverTranscriptFile(t, brainRoot, "conv-"+g.name, "transcript_full.jsonl", marshalStepLines(t, steps), now.Add(-time.Hour))

			env := config.MapEnv{HomeDir: tmp, CwdDir: tmp}
			jsonOut, err := RunCLIDiscover(context.Background(), env, CLIAuditOptions{
				Discover:       true,
				SuggestFilters: true,
				JSON:           true,
				BrainRoots:     []string{brainRoot},
				NowMs:          now.UnixMilli(),
			})
			if err != nil {
				t.Fatalf("RunCLIDiscover JSON: %v", err)
			}
			mdOut, err := RunCLIDiscover(context.Background(), env, CLIAuditOptions{
				Discover:       true,
				SuggestFilters: true,
				JSON:           false,
				BrainRoots:     []string{brainRoot},
				NowMs:          now.UnixMilli(),
			})
			if err != nil {
				t.Fatalf("RunCLIDiscover Markdown: %v", err)
			}

			for label, out := range map[string]string{"JSON": jsonOut, "MD": mdOut} {
				for _, secret := range g.forbidden {
					if strings.Contains(out, secret) {
						t.Fatalf("%s leaked positional arg %q:\n%s", label, secret, out)
					}
				}
			}

			var rep CLIDiscoverReport
			if err := json.Unmarshal([]byte(jsonOut), &rep); err != nil {
				t.Fatalf("unmarshal discover JSON: %v", err)
			}
			if len(rep.Missed) != len(g.wantFams) {
				t.Fatalf("missed count mismatch: got %d (%+v), want %d", len(rep.Missed), rep.Missed, len(g.wantFams))
			}
			for _, m := range rep.Missed {
				if !g.wantFams[m.Family] {
					t.Fatalf("unexpected missed family %q (want one of %v)", m.Family, g.wantFams)
				}
			}
			if rep.SuggestedFilters == nil || len(rep.SuggestedFilters.Rules) != len(g.wantFams) {
				t.Fatalf("suggestedFilters mismatch: got %+v, want %d rules", rep.SuggestedFilters, len(g.wantFams))
			}
			for _, r := range rep.SuggestedFilters.Rules {
				if !g.wantFams[r.Family] {
					t.Fatalf("unexpected suggested rule family %q", r.Family)
				}
				for _, secret := range g.forbidden {
					if strings.Contains(r.Family, secret) || strings.Contains(r.Match, secret) || strings.Contains(r.ID, secret) {
						t.Fatalf("suggested rule leaked %q: %+v", secret, r)
					}
				}
				re, cErr := security.CompileUserRegex(r.Match, false, false)
				if cErr != nil {
					t.Fatalf("suggested regex %q invalid: %v", r.Match, cErr)
				}
				if !re.MatchString(r.Family) {
					t.Fatalf("suggested regex %q did not match family %q", r.Match, r.Family)
				}
			}
		})
	}
}

func TestCLIDiscoverCanceledResultBoundary(t *testing.T) {
	tmp := t.TempDir()
	brainRoot := filepath.Join(tmp, "brain")
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

	harnessLogBody := "INFO user canceled checkout order #42\n"
	rawCanceledBody := "command canceled\n"

	// Session 1: TurnVerified completed command whose harness stdout contains cancel prose.
	writeDiscoverTranscriptFile(t, brainRoot, "sess-turn-cancel-stdout", "transcript_full.jsonl", marshalStepLines(t, []map[string]any{
		{
			"type": "PLANNER_RESPONSE",
			"tool_calls": []any{
				map[string]any{"name": "run_command", "args": map[string]any{"CommandLine": "docker logs checkout-svc", "WaitMsBeforeAsync": 5000}},
			},
		},
		{
			"type":      "GENERIC",
			"status":    "DONE",
			"exit_code": 0,
			"content":   "Created At: 2026-12-20T00:00:00Z\nCompleted At: 2026-12-20T00:00:01Z\nCommand exited with code 0.\n\nCommand output:\n" + harnessLogBody,
		},
	}), now.Add(-2*time.Hour))

	// Session 2: ID-paired mix of stdout false-positive boundaries and genuine canceled results.
	writeDiscoverTranscriptFile(t, brainRoot, "sess-id-cancel-boundary", "transcript_full.jsonl", marshalStepLines(t, []map[string]any{
		{
			"type": "PLANNER_RESPONSE",
			"tool_calls": []any{
				// Completed with harness Command output: body mentioning user canceled -> missed
				map[string]any{"id": "ok-harness", "name": "run_command", "args": map[string]any{"CommandLine": "docker logs billing-svc"}},
				// Completed with raw stdout containing "command canceled" and exit_code: 0 -> missed
				map[string]any{"id": "ok-raw", "name": "run_command", "args": map[string]any{"CommandLine": "curl https://example.com/status"}},
				// Genuine canceled via explicit status: CANCELED -> insufficient(canceled_result)
				map[string]any{"id": "cancel-status", "name": "run_command", "args": map[string]any{"CommandLine": "helm list"}},
				// Genuine canceled via no-exit-code cancel notice -> insufficient(canceled_result)
				map[string]any{"id": "cancel-noexit", "name": "run_command", "args": map[string]any{"CommandLine": "helm status app"}},
			},
		},
		{
			"type":         "TOOL_RESULT",
			"tool_call_id": "ok-harness",
			"exit_code":    0,
			"content":      "Created At: 2026-12-20T00:00:00Z\nCommand exited with code 0.\n\nCommand output:\n" + harnessLogBody,
		},
		{
			"type":         "TOOL_RESULT",
			"tool_call_id": "ok-raw",
			"exit_code":    0,
			"content":      rawCanceledBody,
		},
		{
			"type":         "TOOL_RESULT",
			"tool_call_id": "cancel-status",
			"status":       "CANCELED",
			"exit_code":    0,
			"content":      "Created At: 2026-12-20T00:00:00Z\nCommand exited with code 0.\n\nCommand output:\npartial",
		},
		{
			"type":         "TOOL_RESULT",
			"tool_call_id": "cancel-noexit",
			"content":      "Tool execution was canceled by user",
		},
	}), now.Add(-time.Hour))

	env := config.MapEnv{HomeDir: tmp, CwdDir: tmp}
	rep := AuditCLIDiscover(context.Background(), env, CLIAuditOptions{
		Discover:   true,
		BrainRoots: []string{brainRoot},
		NowMs:      now.UnixMilli(),
	})

	if rep.Summary.Missed != 3 {
		t.Fatalf("want 3 missed calls (2 docker logs + 1 curl), got %d (summary=%+v missed=%+v)",
			rep.Summary.Missed, rep.Summary, rep.Missed)
	}
	if rep.Summary.Insufficient != 2 || rep.Summary.InsufficientByReason["canceled_result"] != 2 {
		t.Fatalf("want 2 insufficient canceled_result, got insufficient=%d (%+v)",
			rep.Summary.Insufficient, rep.Summary.InsufficientByReason)
	}

	gotMissed := make(map[string]CLIDiscoverMissedFamily, len(rep.Missed))
	for _, m := range rep.Missed {
		gotMissed[m.Family] = m
	}
	if len(gotMissed) != 2 {
		t.Fatalf("unexpected missed families: %+v", rep.Missed)
	}
	if m, ok := gotMissed["docker logs"]; !ok || m.Calls != 2 || m.TotalObservedBytes != int64(2*len(harnessLogBody)) {
		t.Fatalf("unexpected docker logs entry: %+v", gotMissed["docker logs"])
	}
	if m, ok := gotMissed["curl"]; !ok || m.Calls != 1 || m.TotalObservedBytes != int64(len(rawCanceledBody)) {
		t.Fatalf("unexpected curl entry: %+v", gotMissed["curl"])
	}
}

func TestCLIDiscoverConflictResultIDPreviewSpillUppercaseCwdAndFullTailTruncation(t *testing.T) {
	tmp := t.TempDir()
	brainRoot := filepath.Join(tmp, "brain")
	ws := filepath.Join(tmp, "ws-upper-cwd")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	bigPreview := strings.Repeat("preview line 0123456789\n", 180) // > 4 KB

	// Session 1: workspace ONLY present in run_command args.Cwd (uppercase Cwd!),
	// plus conflicting result ID (A paired + A/B conflict), plus ID-paired truncated preview banner.
	writeDiscoverTranscriptFile(t, brainRoot, "sess-edge-1", "transcript_full.jsonl", marshalStepLines(t, []map[string]any{
		{
			"type": "PLANNER_RESPONSE",
			"tool_calls": []any{
				map[string]any{"id": "call-A", "name": "run_command", "args": map[string]any{"CommandLine": "docker ps", "Cwd": ws}},
				map[string]any{"id": "call-prev", "name": "run_command", "args": map[string]any{"CommandLine": "docker images", "Cwd": ws}},
				map[string]any{"id": "call-ok", "name": "run_command", "args": map[string]any{"CommandLine": "helm list", "Cwd": ws}},
			},
		},
		// Normal result for call-A + second conflicting result mentioning call-A and call-B -> must reject call-A!
		{"type": "TOOL_RESULT", "tool_call_id": "call-A", "exit_code": 0, "content": "CONTAINER ID\nabc\n"},
		{"type": "TOOL_RESULT", "tool_call_id": "call-A", "call_id": "call-B", "exit_code": 0, "content": "ambiguous\n"},
		// ID-paired truncated preview banner -> must classify as insufficient(output_spilled), NOT missed!
		{"type": "TOOL_RESULT", "tool_call_id": "call-prev", "exit_code": 0, "content": "Here is a preview with the middle of the output truncated:\n\nCommand output:\n" + bigPreview},
		// Valid complete command so we also confirm uppercase Cwd matched --workspace!
		{"type": "TOOL_RESULT", "tool_call_id": "call-ok", "exit_code": 0, "content": "NAME\tNAMESPACE\napp\tdefault\n"},
	}), now.Add(-time.Hour))

	// Session 2: single JSONL line > 2 MiB -> readDiscoverTranscriptLinesBounded returns 0 lines + tailTrunc=true.
	oversizedSingleLine := `{"type":"USER_INPUT","content":"` + strings.Repeat("x", maxDiscoverTranscriptBytes+1024) + `"}`
	writeDiscoverTranscriptFile(t, brainRoot, "sess-oversized-single", "transcript_full.jsonl", []string{oversizedSingleLine}, now.Add(-30*time.Minute))

	// 1. Workspace filter must match sess-edge-1 via uppercase args.Cwd, reject call-A & call-prev, keep only helm list.
	env := config.MapEnv{HomeDir: tmp, CwdDir: tmp}
	repWS := AuditCLIDiscover(context.Background(), env, CLIAuditOptions{
		Discover:       true,
		SuggestFilters: true,
		Workspace:      ws,
		BrainRoots:     []string{brainRoot},
		NowMs:          now.UnixMilli(),
		MaxBudgetMs:    10000,
	})
	if repWS.SessionsMatched != 1 {
		t.Fatalf("expected uppercase args.Cwd to match --workspace, got sessionsMatched=%d", repWS.SessionsMatched)
	}
	if repWS.Summary.Missed != 1 || len(repWS.Missed) != 1 || repWS.Missed[0].Family != "helm list" {
		t.Fatalf("expected only helm list missed, got summary=%+v missed=%+v", repWS.Summary, repWS.Missed)
	}
	if repWS.Summary.Insufficient != 2 ||
		repWS.Summary.InsufficientByReason["duplicate_tool_call_id"] != 1 ||
		repWS.Summary.InsufficientByReason["output_spilled"] != 1 {
		t.Fatalf("expected 1 duplicate_tool_call_id + 1 output_spilled, got %+v", repWS.Summary.InsufficientByReason)
	}
	if repWS.SuggestedFilters != nil && len(repWS.SuggestedFilters.Rules) != 0 {
		t.Fatalf("truncated preview must not trigger suggested filter rules: %+v", repWS.SuggestedFilters.Rules)
	}

	// 2. Without workspace filter, oversized single-line transcript must still set tailTruncatedSessions=1 and Truncated=true!
	repAll := AuditCLIDiscover(context.Background(), env, CLIAuditOptions{
		Discover:    true,
		BrainRoots:  []string{brainRoot},
		NowMs:       now.UnixMilli(),
		MaxBudgetMs: 10000,
	})
	if repAll.TailTruncatedSessions != 1 || !repAll.Truncated {
		t.Fatalf("expected oversized single-line file to report tailTruncatedSessions=1 and Truncated=true, got tail=%d trunc=%v",
			repAll.TailTruncatedSessions, repAll.Truncated)
	}
}
