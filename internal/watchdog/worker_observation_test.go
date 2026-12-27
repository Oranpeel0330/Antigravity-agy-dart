package watchdog

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/store"
)

func TestWatchdogPrimaryAssistantObservation(t *testing.T) {
	const cid identity.ConvID = "primary"
	for _, tc := range []struct {
		name, step          string
		assistant, terminal bool
	}{
		{"user only", `{"type":"USER_INPUT"}`, false, false},
		{"result only", `{"type":"TOOL_RESULT"}`, false, false},
		{"swarm terminal", `{"type":"PLANNER_RESPONSE","isSwarmWorker":true}`, false, false},
		{"context worker", `{"type":"PLANNER_RESPONSE","metadata":{"isContextWorker":true}}`, false, false},
		{"primary tool pending", `{"type":"PLANNER_RESPONSE","tool_calls":[{"id":"main"}]}
{"type":"PLANNER_RESPONSE","isSwarmWorker":true}`, true, false},
		{"undated primary with worker", `{"type":"PLANNER_RESPONSE"}
{"type":"PLANNER_RESPONSE","isSwarmWorker":true}`, true, false},
		{"assistant", `{"role":"assistant"}`, true, false},
		{"primary terminal", `{"type":"PLANNER_RESPONSE"}`, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "transcript.jsonl")
			writeJSONLSteps(t, path, []string{tc.step})
			m := New(Deps{})
			rows := []store.LeaseRow{{ConvID: cid, Lease: lease.Lease{Phase: lease.LLMInflight, TranscriptPath: path}}}
			for i := 0; i < 2; i++ {
				o := m.observe(context.Background(), rows, config.Snapshot{}, 0, false, time.Now().UnixMilli())[cid]
				if o.HasAssistantSteps != tc.assistant || o.Terminal != tc.terminal {
					t.Fatalf("pass %d: assistant=%v terminal=%v, want %v/%v", i, o.HasAssistantSteps, o.Terminal, tc.assistant, tc.terminal)
				}
			}
		})
	}
}

func TestWorkerTranscriptCannotHealActivePrimaryLease(t *testing.T) {
	const cid identity.ConvID = "parent"
	db := openTestDB(t)
	now := time.Now().UnixMilli()
	path := filepath.Join(t.TempDir(), "transcript.jsonl")
	writeJSONLSteps(t, path, []string{
		`{"type":"PLANNER_RESPONSE","tool_calls":[{"id":"run"}]}`,
		`{"type":"TOOL_RESULT","tool_call_id":"run","isSwarmWorker":true}`,
		`{"type":"PLANNER_RESPONSE","isSwarmWorker":true}`,
	})
	l := lease.Lease{V: 1, ConversationID: cid, Phase: lease.ToolRunning, ActiveToolCallID: "run", UpdatedTs: now, TranscriptPath: path}
	if err := store.SetMeta(db.Q, store.KeyWatchdogLease(cid), l); err != nil {
		t.Fatal(err)
	}
	m := New(Deps{DB: db, Config: newTestConfigProvider(t, nil)})
	m.Tick(context.Background())
	got, ok, err := store.GetMeta(db.Q, store.KeyWatchdogLease(cid))
	if err != nil || !ok || got.Phase != l.Phase || got.ActiveToolCallID != "run" {
		t.Fatalf("worker triggered self-heal: phase=%s tool=%q ok=%v err=%v", got.Phase, got.ActiveToolCallID, ok, err)
	}
}

func TestPreviousTerminalCannotHealANewTurn(t *testing.T) {
	const cid identity.ConvID = "primary"
	now := time.Now().UnixMilli()
	old := time.UnixMilli(now - 60000)
	for _, tc := range []struct {
		name  string
		steps []string
	}{
		{"previous file", []string{`{"type":"PLANNER_RESPONSE"}`}},
		{"worker appended", []string{
			fmt.Sprintf(`{"type":"PLANNER_RESPONSE","created_at":%q}`, old.UTC().Format(time.RFC3339Nano)),
			`{"type":"PLANNER_RESPONSE","isContextWorker":true}`,
		}},
		{"new user row", []string{`{"type":"PLANNER_RESPONSE"}`, `{"type":"USER_INPUT","content":"next"}`}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "transcript.jsonl")
			writeJSONLSteps(t, path, tc.steps)
			if len(tc.steps) == 1 {
				if err := os.Chtimes(path, old, old); err != nil {
					t.Fatal(err)
				}
			}
			m := New(Deps{})
			rows := []store.LeaseRow{{ConvID: cid, Lease: lease.Lease{Phase: lease.LLMInflight, TranscriptPath: path, StartedTs: now}}}
			for i := 0; i < 2; i++ {
				o := m.observe(context.Background(), rows, config.Snapshot{}, 0, false, now)[cid]
				if o.Terminal || o.HasAssistantSteps {
					t.Fatalf("pass %d: previous turn leaked: terminal=%v assistant=%v", i, o.Terminal, o.HasAssistantSteps)
				}
			}
		})
	}
}

func TestTranscriptGrowthRearmsStallWithCooldown(t *testing.T) {
	const cid identity.ConvID = "growing"
	db := openTestDB(t)
	start := time.Now().UnixMilli()
	now := start
	path := filepath.Join(t.TempDir(), "transcript.jsonl")
	steps := []string{`{"type":"USER_INPUT"}`}
	writeJSONLSteps(t, path, steps)
	old := time.UnixMilli(start - 200000)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}
	l := lease.Lease{
		V: 1, ConversationID: cid, Phase: lease.LLMInflight, TranscriptPath: path,
		UpdatedTs: old.UnixMilli(), LastHeartbeatTs: old.UnixMilli(), PhaseChangedTs: old.UnixMilli(),
	}
	if err := store.SetMeta(db.Q, store.KeyWatchdogLease(cid), l); err != nil {
		t.Fatal(err)
	}
	desk := &fakeDesktop{}
	m := New(Deps{
		DB: db, Notifiers: Notifiers{Desktop: desk},
		Config:    newTestConfigProvider(t, map[string]string{"AGY_DART_WATCHDOG_DESKTOP_NOTIFY": "1"}),
		NowWallMs: func() int64 { return now },
		NowMono:   func() time.Duration { return time.Duration(now-start) * time.Millisecond },
	})
	tick := func(elapsed int64, want int) {
		t.Helper()
		now = start + elapsed
		m.Tick(context.Background())
		if len(desk.msgs) != want {
			t.Fatalf("after %dms got %d alerts, want %d", elapsed, len(desk.msgs), want)
		}
	}
	tick(0, 1)
	writeJSONLSteps(t, path, append(steps, `{"type":"GENERIC"}`))
	tick(5000, 1)
	tick(210000, 1) // Re-stalled, but within the five-minute cooldown.
	tick(320000, 2)
	tick(640000, 2) // No further growth.
}

func TestKeepaliveColdReadIsRecordedPerConversation(t *testing.T) {
	db := openTestDB(t)
	host := &fakeHost{}
	const sent = int64(1_700_000_000_000)
	now := sent
	deps := Deps{
		DB: db, Host: host,
		Config: newTestConfigProvider(t, map[string]string{
			"AGY_DART_TTL_KEEPALIVE": "1", "AGY_DART_TTL_KEEPALIVE_MAX_COUNT": "3",
		}),
		NowWallMs: func() int64 { return now },
		NowMono:   func() time.Duration { return time.Duration(now-sent) * time.Millisecond },
	}
	ctx := context.Background()
	cases := []struct {
		cid                  identity.ConvID
		prompt, usage, extra string
		earlier              bool
	}{
		{"cold", keepalivePingPrompt, `,"cache_read_tokens":0`, `{"type":"PLANNER_RESPONSE","isSwarmWorker":true,"cache_read_tokens":123}`, false},
		{"warm", keepalivePingPrompt, `,"cache_read_tokens":123`, `{"type":"PLANNER_RESPONSE","isSwarmWorker":true,"cache_read_tokens":0}`, false},
		{"missing", keepalivePingPrompt, "", "", false},
		{"previous", keepalivePingPrompt, `,"cache_read_tokens":0`, "", true},
		{"human", "please continue", `,"cache_read_tokens":0`, "", false},
	}
	leases := make(map[identity.ConvID]lease.Lease)
	for _, tc := range cases {
		anchor := now - 260000
		l := lease.Lease{V: 1, ConversationID: tc.cid, Phase: lease.Idle, Subphase: "stopped",
			CacheTtlSec: 300, ContextTokens: 20000, IdleAnchorTs: anchor, UpdatedTs: anchor, CacheOriginTs: anchor,
			TranscriptPath: filepath.Join(t.TempDir(), "transcript.jsonl")}
		if err := store.SetMeta(db.Q, store.KeyWatchdogLease(tc.cid), l); err != nil {
			t.Fatal(err)
		}
		leases[tc.cid] = l
	}
	m := New(deps)
	m.Tick(ctx)
	if len(host.sends) != len(cases) {
		t.Fatalf("got %d initial sends, want %d", len(host.sends), len(cases))
	}
	now += 5000
	for _, tc := range cases {
		l, _ := lease.Transition(leases[tc.cid], lease.PreInvocation{Synthetic: tc.prompt == keepalivePingPrompt}, sent+1000)
		l, _ = lease.Transition(l, lease.Stop{Reason: "end_turn"}, now)
		at := time.UnixMilli(sent + 2000)
		if tc.earlier {
			at = at.Add(-time.Hour)
		}
		writeJSONLSteps(t, l.TranscriptPath, []string{
			fmt.Sprintf(`{"type":"USER_INPUT","content":%q}`, tc.prompt),
			fmt.Sprintf(`{"type":"PLANNER_RESPONSE","created_at":%q,"input_tokens":20000%s}`, at.UTC().Format(time.RFC3339Nano), tc.usage),
			tc.extra,
		})
		if err := store.SetMeta(db.Q, store.KeyWatchdogLease(tc.cid), l); err != nil {
			t.Fatal(err)
		}
	}
	m.Tick(ctx)
	if !m.KeepaliveInfo("cold").ColdMissTripped {
		t.Error("explicit zero cache read on completed keepalive was not recorded")
	}
	now += 260000
	m = New(deps) // The breaker must survive a monitor restart.
	if !m.KeepaliveInfo("cold").ColdMissTripped {
		t.Error("cold miss disappeared on restart")
	}
	m.Tick(ctx)
	counts := map[identity.ConvID]int{}
	for _, cid := range host.sends {
		counts[cid]++
	}
	for _, tc := range cases {
		want := 2
		if tc.cid == "cold" {
			want = 1
		}
		if counts[tc.cid] != want {
			t.Errorf("%s sends=%d, want %d", tc.cid, counts[tc.cid], want)
		}
	}
	if _, err := m.Act(ctx, UserAction{Kind: ActionResetTTLKeepalive, ConversationID: "cold"}); err != nil {
		t.Fatal(err)
	}
	before := len(host.sends)
	m.Tick(ctx)
	if len(host.sends) != before+1 || host.sends[before] != "cold" {
		t.Errorf("reset did not re-enable the cold session: %v", host.sends)
	}
}

func TestDelayedKeepaliveReadCheckedBeforeNextSend(t *testing.T) {
	db := openTestDB(t)
	const cid identity.ConvID = "slow-flush"
	const sent = int64(1_700_000_000_000)
	anchor := sent + 5000
	now := anchor
	path := filepath.Join(t.TempDir(), "transcript.jsonl")
	prompt := fmt.Sprintf(`{"type":"USER_INPUT","content":%q}`, keepalivePingPrompt)
	writeJSONLSteps(t, path, []string{prompt})
	l := lease.Lease{V: 1, ConversationID: cid, Phase: lease.Idle, Subphase: "stopped",
		ContextTokens: 30000, IdleAnchorTs: anchor, UpdatedTs: anchor, CacheOriginTs: anchor, TranscriptPath: path}
	if err := store.SetMeta(db.Q, store.KeyWatchdogLease(cid), l); err != nil {
		t.Fatal(err)
	}
	host := &fakeHost{}
	m := New(Deps{DB: db, Host: host, Config: newTestConfigProvider(t, map[string]string{
		"AGY_DART_TTL_KEEPALIVE": "1", "AGY_DART_TTL_KEEPALIVE_MAX_COUNT": "3",
	}), NowWallMs: func() int64 { return now }, NowMono: func() time.Duration { return time.Duration(now-sent) * time.Millisecond }})
	ka := &m.getOrCreateMemLocked(cid).Keepalive
	ka.LastSentTs, ka.PendingAck = sent, true
	m.Tick(context.Background())
	if m.TailReadCount() != 1 || m.KeepaliveInfo(cid).ColdMissTripped {
		t.Fatalf("unflushed reply must remain undecided: reads=%d", m.TailReadCount())
	}
	now += 5000
	m.Tick(context.Background())
	if m.TailReadCount() != 1 {
		t.Fatalf("unchanged idle anchor polled again: %d reads", m.TailReadCount())
	}
	writeJSONLSteps(t, path, []string{prompt, fmt.Sprintf(`{"type":"PLANNER_RESPONSE","created_at":%q,"cache_read_tokens":0}`, time.UnixMilli(sent+2000).UTC().Format(time.RFC3339Nano))})
	now = anchor + 260000
	m.Tick(context.Background())
	if len(host.sends) != 0 || !m.KeepaliveInfo(cid).ColdMissTripped {
		t.Fatalf("late flush missed before next dispatch: sends=%v, cold=%v", host.sends, m.KeepaliveInfo(cid).ColdMissTripped)
	}
}
