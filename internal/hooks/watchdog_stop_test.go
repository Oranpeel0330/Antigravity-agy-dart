package hooks

import (
	"os"
	"path/filepath"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

func watchdogHookFixture(t *testing.T) (*store.DB, config.MapEnv) {
	t.Helper()
	tmp := t.TempDir()
	path := pathutil.Abs(filepath.Join(tmp, "context.db"))
	db, err := store.Open(path, store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	env := config.MapEnv{HomeDir: tmp, CwdDir: tmp, Vars: map[string]string{
		"AGY_DART_DB_PATH": string(path), "AGY_DART_STALL_WATCHDOG": "1",
	}}
	return db, env
}

func TestWatchdogHooksPersistTranscriptPath(t *testing.T) {
	db, env := watchdogHookFixture(t)
	tmp := env.Cwd()
	root := filepath.Join(tmp, ".gemini", "antigravity", "brain")
	for _, tc := range []struct {
		id    identity.ConvID
		event Event
		dir   string
		owned bool
	}{
		{"watch-pre", PreInvocation, filepath.Join(root, "watch-pre", ".system_generated", "logs"), true},
		{"watch-stop", Stop, filepath.Join(root, "watch-stop"), true},
		{"watch-mismatch", PreInvocation, filepath.Join(root, "other"), false},
		{"watch-unknown", Stop, filepath.Join(tmp, "watch-unknown"), false},
	} {
		if err := os.MkdirAll(tc.dir, 0700); err != nil {
			t.Fatal(err)
		}
		log := filepath.Join(tc.dir, "transcript.jsonl")
		if err := os.WriteFile(log, []byte(`{"type":"USER_INPUT","content":"hello"}`), 0600); err != nil {
			t.Fatal(err)
		}
		code, out, stderr := runHookJSON(t, tc.event, map[string]any{
			"conversationId": tc.id, "cwd": tmp, "transcriptPath": log, "invocationNum": 0,
		}, env)
		assertSingleJSONLineZeroStderr(t, code, out, stderr)
		want := pathutil.Abs("")
		if tc.owned {
			var err error
			want, err = pathutil.Real(pathutil.Abs(log))
			if err != nil {
				t.Fatal(err)
			}
		}
		l, ok, err := store.GetMeta(db.Q, store.KeyWatchdogLease(tc.id))
		if err != nil || !ok || l.TranscriptPath != string(want) {
			t.Errorf("%s transcript=%q, ok=%v err=%v, want %q", tc.id, l.TranscriptPath, ok, err, want)
		}
	}
}

func TestStopFullyIdleReachesWatchdogLease(t *testing.T) {
	db, env := watchdogHookFixture(t)
	for _, tc := range []struct {
		id, key string
		value   any
		reason  string
		want    string
	}{
		{"pending", "fullyIdle", false, "end_turn", "stopped_bg_pending"},
		{"alias", "fully_idle", false, "end_turn", "stopped_bg_pending"},
		{"done", "fullyIdle", true, "end_turn", "stopped"},
		{"missing", "", nil, "end_turn", "stopped"},
		{"invalid", "fullyIdle", "false", "end_turn", "stopped"},
		{"abort", "fullyIdle", false, "USER_CANCELED", "stopped"},
	} {
		t.Run(tc.id, func(t *testing.T) {
			id := identity.ConvID("stop-" + tc.id)
			payload := map[string]any{"conversationId": id, "cwd": env.Cwd(), "terminationReason": tc.reason}
			if tc.key != "" {
				payload[tc.key] = tc.value
			}
			code, out, stderr := runHookJSON(t, Stop, payload, env)
			assertSingleJSONLineZeroStderr(t, code, out, stderr)
			l, ok, err := store.GetMeta(db.Q, store.KeyWatchdogLease(id))
			if err != nil || !ok || l.Subphase != tc.want {
				t.Fatalf("lease subphase = %q, ok=%v err=%v, want %q", l.Subphase, ok, err, tc.want)
			}
		})
	}
}

func TestWatchdogHooksLateBackgroundPost(t *testing.T) {
	db, env := watchdogHookFixture(t)
	for _, tc := range []struct {
		id    identity.ConvID
		wait  int
		phase lease.Phase
	}{
		{"new-sync", 10000, lease.ToolRunning},
		{"new-bg", 500, lease.SubagentBG},
	} {
		call := func(event Event, toolID string, wait int) {
			t.Helper()
			payload := map[string]any{"conversationId": tc.id, "cwd": env.Cwd()}
			if toolID != "" {
				payload["toolCall"] = map[string]any{
					"name": "run_command", "id": toolID,
					"args": map[string]any{"CommandLine": "echo test", "WaitMsBeforeAsync": wait},
				}
			}
			code, out, stderr := runHookJSON(t, event, payload, env)
			assertSingleJSONLineZeroStderr(t, code, out, stderr)
		}
		call(PreToolUse, "old-bg", 500)
		call(Stop, "", 0)
		call(PreToolUse, string(tc.id), tc.wait)
		call(PostToolUse, "old-bg", 500)
		l, ok, err := store.GetMeta(db.Q, store.KeyWatchdogLease(tc.id))
		if err != nil || !ok || l.Phase != tc.phase || l.ActiveToolCallID != string(tc.id) {
			t.Errorf("late post left %s/%q ok=%v err=%v, want %s/%s", l.Phase, l.ActiveToolCallID, ok, err, tc.phase, tc.id)
		}
	}
}
