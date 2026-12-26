package watchdog

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
	"agy-dart/internal/transcript"
)

func writeJSONLSteps(t *testing.T, p string, steps []string) {
	t.Helper()
	if err := os.WriteFile(p, []byte(strings.Join(steps, "\n")+"\n"), 0o600); err != nil {
		t.Fatalf("write transcript: %v", err)
	}
}

func TestAutoKeepaliveSkipsPostCompactStaleLease(t *testing.T) {
	db := openTestDB(t)
	cid := identity.ConvID("conv-post-compact-445k")
	txPath := filepath.Join(t.TempDir(), "transcript.jsonl")
	preCompact := []string{
		`{"step_index":0,"type":"USER_INPUT","content":"build both vpks"}`,
		`{"step_index":1,"type":"PLANNER_RESPONSE","model":"gemini-4-neon-medium","input_tokens":4464,"cache_read_tokens":440771,"output_tokens":1346}`,
		`{"step_index":2,"type":"USER_INPUT","content":"<USER_REQUEST> /compact </USER_REQUEST>"}`,
		`{"step_index":3,"type":"CHECKPOINT","input_tokens":2256,"cache_read_tokens":445236,"output_tokens":4917}`,
	}
	writeJSONLSteps(t, txPath, preCompact)

	now := int64(1_797_779_000_000)
	anchor := now - 240_000
	mono := 10 * time.Second
	if err := db.Update(context.Background(), func(tx *store.Tx) error {
		return store.SetMeta(tx.Q, store.KeyWatchdogLease(cid), lease.Lease{
			V:              1,
			ConversationID: cid,
			Phase:          lease.Idle,
			Subphase:       "stopped",
			StopReason:     "end_turn",
			CacheTtlSec:    300,
			ContextTokens:  445_235,
			IdleAnchorTs:   anchor,
			CacheOriginTs:  anchor,
			UpdatedTs:      anchor,
			TranscriptPath: txPath,
		})
	}); err != nil {
		t.Fatal(err)
	}

	host := &fakeHost{}
	cfg := newTestConfigProvider(t, map[string]string{
		"AGY_DART_TTL_KEEPALIVE":              "1",
		"AGY_DART_TTL_KEEPALIVE_MAX_COUNT":    "4",
		"AGY_DART_TTL_KEEPALIVE_INTERVAL_SEC": "240",
	})
	m := New(Deps{
		DB:        db,
		Config:    cfg,
		Host:      host,
		NowWallMs: func() int64 { return now },
		NowMono:   func() time.Duration { return mono },
	})

	m.Tick(context.Background())
	if len(host.sends) != 0 {
		t.Fatalf("must skip auto-keepalive after /compact + CHECKPOINT, got %d sends", len(host.sends))
	}
	if info := m.KeepaliveInfo(cid); info.UsedCount != 0 {
		t.Fatalf("must not consume keepalive quota, got used=%d", info.UsedCount)
	}
	gotLease, _, _ := store.GetMeta(db.Q, store.KeyWatchdogLease(cid))
	if gotLease.ContextTokens != 0 {
		t.Fatalf("expected stale contextTokens cleared to 0, got %d", gotLease.ContextTokens)
	}
	readsAfterFirst := m.TailReadCount()
	if readsAfterFirst < 1 {
		t.Fatalf("expected at least 1 tail read, got %d", readsAfterFirst)
	}

	// Next tick on same idleAnchorTs must reuse cached postCompact with 0 extra reads.
	now += 10_000
	mono += 10 * time.Second
	m.Tick(context.Background())
	if len(host.sends) != 0 || m.TailReadCount() != readsAfterFirst {
		t.Fatalf("expected 0 sends and 0 extra reads, got sends=%d reads=%d (was %d)", len(host.sends), m.TailReadCount(), readsAfterFirst)
	}

	// Even with explicit custom override (MinTokens effectively bypassed), still skip.
	en := true
	if _, err := m.Act(context.Background(), UserAction{Kind: ActionSetTTLKeepalive, ConversationID: cid, Enabled: &en}); err != nil {
		t.Fatal(err)
	}
	now += 5_000
	mono += 5 * time.Second
	m.Tick(context.Background())
	if len(host.sends) != 0 || m.TailReadCount() != readsAfterFirst {
		t.Fatalf("custom override must still skip post-compact session, got sends=%d reads=%d", len(host.sends), m.TailReadCount())
	}

	// Once a real post-compact planner turn completes, keepalive resumes normally.
	if _, err := m.Act(context.Background(), UserAction{Kind: ActionResetTTLKeepaliveOverride, ConversationID: cid}); err != nil {
		t.Fatal(err)
	}
	writeJSONLSteps(t, txPath, append(preCompact,
		`{"step_index":4,"type":"USER_INPUT","content":"implement fix"}`,
		`{"step_index":5,"type":"PLANNER_RESPONSE","model":"gemini-4-neon-medium","input_tokens":120000,"output_tokens":400}`,
	))
	newAnchor := now + 20_000
	if err := db.Update(context.Background(), func(tx *store.Tx) error {
		return store.SetMeta(tx.Q, store.KeyWatchdogLease(cid), lease.Lease{
			V:              1,
			ConversationID: cid,
			Phase:          lease.Idle,
			Subphase:       "stopped",
			StopReason:     "end_turn",
			CacheTtlSec:    300,
			ContextTokens:  120_000,
			IdleAnchorTs:   newAnchor,
			CacheOriginTs:  newAnchor,
			UpdatedTs:      newAnchor,
			TranscriptPath: txPath,
		})
	}); err != nil {
		t.Fatal(err)
	}
	now = newAnchor + 240_000
	mono += 260 * time.Second
	m.Tick(context.Background())
	if len(host.sends) != 1 {
		t.Fatalf("expected keepalive to resume after post-compact turn, got %d sends", len(host.sends))
	}
}

func TestKeepaliveRetryAndManualRollbackSeeCompaction(t *testing.T) {
	cases := []struct {
		name   string
		manual bool
	}{
		{"auto_retry_cooldown", false},
		{"manual_rollback", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			db := openTestDB(t)
			cid := identity.ConvID("conv-" + tc.name)
			txPath := filepath.Join(t.TempDir(), "transcript.jsonl")
			baseSteps := []string{
				`{"type":"USER_INPUT","content":"hello"}`,
				`{"type":"PLANNER_RESPONSE","input_tokens":150000,"output_tokens":100}`,
			}
			writeJSONLSteps(t, txPath, baseSteps)

			anchor := int64(1_797_779_000_000)
			now := anchor + 240_000
			if tc.manual {
				now = anchor + 120_000
			}
			mono := 5 * time.Second
			if err := db.Update(context.Background(), func(tx *store.Tx) error {
				return store.SetMeta(tx.Q, store.KeyWatchdogLease(cid), lease.Lease{
					V:              1,
					ConversationID: cid,
					Phase:          lease.Idle,
					Subphase:       "stopped",
					StopReason:     "end_turn",
					CacheTtlSec:    300,
					ContextTokens:  150_000,
					IdleAnchorTs:   anchor,
					CacheOriginTs:  anchor,
					UpdatedTs:      anchor,
					TranscriptPath: txPath,
				})
			}); err != nil {
				t.Fatal(err)
			}

			host := &fakeHost{sendErr: errors.New("offline")}
			cfg := newTestConfigProvider(t, map[string]string{
				"AGY_DART_TTL_KEEPALIVE":              "1",
				"AGY_DART_TTL_KEEPALIVE_INTERVAL_SEC": "240",
			})
			m := New(Deps{
				DB:        db,
				Config:    cfg,
				Host:      host,
				NowWallMs: func() int64 { return now },
				NowMono:   func() time.Duration { return mono },
			})

			if tc.manual {
				_, _ = m.Act(context.Background(), UserAction{Kind: ActionManualKeepalive, ConversationID: cid})
			} else {
				m.Tick(context.Background())
			}
			if len(host.sends) != 1 {
				t.Fatalf("expected 1 failed attempt, got %d", len(host.sends))
			}

			writeJSONLSteps(t, txPath, append(baseSteps, `{"type":"CHECKPOINT"}`))
			now = anchor + 266_000
			mono += 30 * time.Second
			host.sendErr = nil
			m.Tick(context.Background())
			if len(host.sends) != 1 {
				t.Fatalf("must not retry after compaction, got %d sends", len(host.sends))
			}
			gotLease, _, _ := store.GetMeta(db.Q, store.KeyWatchdogLease(cid))
			if gotLease.ContextTokens != 0 {
				t.Fatalf("expected stale contextTokens cleared to 0, got %d", gotLease.ContextTokens)
			}
		})
	}
}

func TestShortCliffCacheAlertOnlyAndNegativeSameTick(t *testing.T) {
	db := openTestDB(t)
	cid := identity.ConvID("conv-b3-alert")
	txPath := filepath.Join(t.TempDir(), "transcript.jsonl")
	anchor := int64(1_797_779_000_000)
	t0 := anchor + 240_000
	l := lease.Lease{
		V:              1,
		ConversationID: cid,
		Phase:          lease.Idle,
		Subphase:       "stopped",
		ContextTokens:  150_000,
		IdleAnchorTs:   anchor,
		UpdatedTs:      anchor,
		TranscriptPath: txPath,
	}
	if err := db.Update(context.Background(), func(tx *store.Tx) error {
		return store.SetMeta(tx.Q, store.KeyWatchdogLease(cid), l)
	}); err != nil {
		t.Fatal(err)
	}

	steps := []json.RawMessage{
		json.RawMessage(`{"type":"USER_INPUT","content":"hi"}`),
		json.RawMessage(`{"type":"PLANNER_RESPONSE","input_tokens":150000,"output_tokens":50}`),
	}
	reads := 0
	m := New(Deps{
		DB:     db,
		Config: newTestConfigProvider(t, nil),
		ReadTailFn: func(pathutil.Abs, int64) (transcript.Tail, error) {
			reads++
			return transcript.Tail{Steps: steps}, nil
		},
	})

	// Seed a full blocked:true analysis entry.
	key := shortCliffCacheKey(cid, anchor)
	m.mu.Lock()
	m.shortCliffCache[key] = shortCliffEntry{blocked: true, checkedAt: t0, alertCheckedAt: t0, alertOnly: false}
	m.shortCliffOrder = append(m.shortCliffOrder, key)
	m.mu.Unlock()

	// Subsequent alertOnly tick checks for compaction without overwriting blocked:true.
	if g := m.evaluateShortCliffGuard(cid, txPath, anchor, t0+5_000, true); g.postCompact {
		t.Fatalf("expected postCompact=false before compaction")
	}
	if reads != 1 {
		t.Fatalf("expected 1 read on alertOnly check, got %d", reads)
	}
	// Same-tick alertOnly reuses the check with 0 extra reads.
	if g := m.evaluateShortCliffGuard(cid, txPath, anchor, t0+5_000, true); g.postCompact {
		t.Fatalf("expected postCompact=false on same-tick alertOnly")
	}
	if reads != 1 {
		t.Fatalf("expected 0 extra reads on same-tick alertOnly, got %d", reads)
	}
	// Full check on later tick MUST still hit cached blocked:true with 0 extra reads.
	if g := m.evaluateShortCliffGuard(cid, txPath, anchor, t0+10_000, false); !g.blocked || reads != 1 {
		t.Fatalf("alertOnly clobbered blocked:true analysis: g=%+v reads=%d", g, reads)
	}

	// Compaction arriving on a later alertOnly tick upgrades cache to postCompact:true and clears lease tokens.
	steps = append(steps, json.RawMessage(`{"type":"CHECKPOINT"}`))
	if !m.skipCompactedAlert(context.Background(), l, anchor, t0+15_000) {
		t.Fatalf("expected skipCompactedAlert to return true after CHECKPOINT")
	}
	if reads != 2 {
		t.Fatalf("expected 2 reads total, got %d", reads)
	}
	gotLease, _, _ := store.GetMeta(db.Q, store.KeyWatchdogLease(cid))
	if gotLease.ContextTokens != 0 {
		t.Fatalf("expected lease ContextTokens cleared to 0, got %d", gotLease.ContextTokens)
	}
	if g := m.evaluateShortCliffGuard(cid, txPath, anchor, t0+20_000, false); !g.postCompact || reads != 2 {
		t.Fatalf("expected persistent postCompact cache hit, got g=%+v reads=%d", g, reads)
	}

	// Negative full results stay scoped to the current tick only.
	cid2 := identity.ConvID("conv-neg-tick")
	if g := m.evaluateShortCliffGuard(cid2, txPath, anchor, t0, false); !g.postCompact {
		t.Fatalf("expected postCompact=true")
	}
	steps = steps[:2]
	cid3 := identity.ConvID("conv-neg-same-tick")
	if g := m.evaluateShortCliffGuard(cid3, txPath, anchor, t0, false); g.postCompact || g.blocked {
		t.Fatalf("expected clean negative result, got %+v", g)
	}
	prevReads := reads
	if g := m.evaluateShortCliffGuard(cid3, txPath, anchor, t0, false); g.postCompact || reads != prevReads {
		t.Fatalf("expected same-tick negative cache hit, got g=%+v reads=%d (was %d)", g, reads, prevReads)
	}
	if g := m.evaluateShortCliffGuard(cid3, txPath, anchor, t0+1_000, false); reads != prevReads+1 || g.postCompact {
		t.Fatalf("expected next-tick re-read for negative cache entry, got g=%+v reads=%d (was %d)", g, reads, prevReads)
	}
}
