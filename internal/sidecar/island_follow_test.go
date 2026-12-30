package sidecar

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/store"
	"agy-dart/internal/watchdog"
)

func writeIslandView(t *testing.T, dir, id, title string, viewed, modified int64, archived bool) {
	t.Helper()
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	name := filepath.Join(dir, id+".pbtxt")
	body := fmt.Sprintf("title: %q\narchived: %t\nlast_user_view_time { seconds: %d nanos: %d }\n",
		title, archived, viewed/1000, viewed%1000*1_000_000)
	if err := os.WriteFile(name, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	mt := time.UnixMilli(modified)
	if err := os.Chtimes(name, mt, mt); err != nil {
		t.Fatal(err)
	}
}

func islandFollowFixture(t *testing.T) (*Service, string, int64) {
	t.Helper()
	db, dir := newTestDB(t), t.TempDir()
	env := config.MapEnv{HomeDir: t.TempDir(), Vars: map[string]string{"AGY_DART_ANNOTATIONS_DIR": dir}}
	now := time.Now().UnixMilli()
	base := now - 20_000
	for _, l := range []lease.Lease{
		{ConversationID: "a", Phase: lease.LLMInflight, ConvTitle: "A", LastUserTurnTs: base, UpdatedTs: now - 100, ContextTokens: 10000},
		{ConversationID: "b", Phase: lease.Idle, WorkspaceLabel: "project", LastUserTurnTs: base - 1000, UpdatedTs: base - 500, ContextTokens: 20000},
	} {
		if err := store.SetMeta(db.Q, store.KeyWatchdogLease(l.ConversationID), l); err != nil {
			t.Fatal(err)
		}
	}
	cfg := config.NewProvider(env)
	wd := watchdog.New(watchdog.Deps{DB: db, Config: cfg})
	wd.Tick(t.Context())
	return NewService(ServiceDeps{DB: db, Env: env, Watchdog: wd, Config: cfg, StreamPoll: 200 * time.Millisecond}), dir, base
}

func TestIslandFollowSwitchWithoutPrompt(t *testing.T) {
	s, dir, base := islandFollowFixture(t)
	writeIslandView(t, dir, "a", "A", base, base, false)
	snapshot := func(want string) IslandSnapshotResponse {
		t.Helper()
		got := s.buildIslandSnapshot(t.Context(), "", true)
		if got.ActiveConversationID != want {
			t.Fatalf("want %q, got %q (%q)", want, got.ActiveConversationID, got.ActiveConversationTitle)
		}
		return got
	}
	snapshot("a")
	// The host can write the departing conversation last, within the same burst.
	writeIslandView(t, dir, "b", "海棠 B", base+5000, base+5000, false)
	writeIslandView(t, dir, "a", "A", base+5070, base+5080, false)
	for range 3 {
		got := snapshot("b")
		if got.ActiveConversationTitle != "海棠 B" || got.ContextTokens != 20000 || got.IsBusy {
			t.Fatalf("wrong conversation details: title=%q tokens=%d busy=%v", got.ActiveConversationTitle, got.ContextTokens, got.IsBusy)
		}
	}
	// Ticks, keepalives and new tool activity are not user selections.
	if err := store.SetMeta(s.deps.DB.Q, store.KeyWatchdogLease("a"), lease.Lease{
		ConversationID: "a", Phase: lease.ToolRunning, LastUserTurnTs: base, LastTurnSynthetic: true, UpdatedTs: time.Now().UnixMilli(),
	}); err != nil {
		t.Fatal(err)
	}
	s.deps.Watchdog.Tick(t.Context())
	snapshot("b")
	writeIslandView(t, dir, "a", "A", base+9000, base+9000, false)
	writeIslandView(t, dir, "b", "海棠 B", base+9000, base+9050, false)
	snapshot("a")
	snapshot("a")
}

func TestIslandFollowLockAndNoLease(t *testing.T) {
	s, dir, base := islandFollowFixture(t)
	writeIslandView(t, dir, "a", "A", base, base, false)
	s.buildIslandSnapshot(t.Context(), "", true)
	writeIslandView(t, dir, "new", "刚打开", base+5000, base+5000, false)
	if got := s.buildIslandSnapshot(t.Context(), "a", false); got.ActiveConversationID != "a" || got.ContextTokens != 10000 {
		t.Fatalf("manual lock changed to %q", got.ActiveConversationID)
	}
	got := s.buildIslandSnapshot(t.Context(), "", true)
	if got.ActiveConversationID != "new" || got.ActiveConversationTitle != "刚打开" || got.HasUsage || got.IsBusy {
		t.Fatalf("unlocked = %q, title=%q usage=%t busy=%t", got.ActiveConversationID, got.ActiveConversationTitle, got.HasUsage, got.IsBusy)
	}
	writeIslandView(t, dir, "a", "A", base+6000, base+6000, false)
	if pinned := s.buildIslandSnapshot(t.Context(), "new", false); pinned.ActiveConversationTitle != "刚打开" {
		t.Fatalf("locking a conversation without a lease lost its title: %q", pinned.ActiveConversationTitle)
	}
	// Even with no Watchdog tick, a newer primary turn supersedes an earlier view.
	if err := store.SetMeta(s.deps.DB.Q, store.KeyLastPrimaryTurn(), store.LastPrimaryTurn{ConversationID: "c", UpdatedTs: base + 7000}); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "c" {
			t.Fatalf("new primary turn lost to %q", got.ActiveConversationID)
		}
	}
}

func TestIslandFollowSwitchAcrossTwoPolls(t *testing.T) {
	for _, first := range []string{"a", "b"} {
		t.Run(first+"-written-first", func(t *testing.T) {
			s, dir, base := islandFollowFixture(t)
			writeIslandView(t, dir, "a", "A", base, base, false)
			s.buildIslandSnapshot(t.Context(), "", true)
			other := "a"
			if first == "a" {
				other = "b"
			}
			// The two files of one switch may straddle a stream poll.
			for _, id := range []string{first, other} {
				ts := base + 5000
				if id == "a" {
					ts += 70
				}
				writeIslandView(t, dir, id, id, ts, ts, false)
				s.buildIslandSnapshot(t.Context(), "", true)
			}
			for range 2 {
				if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "b" {
					t.Fatalf("split view update left island on %q", got.ActiveConversationID)
				}
			}
		})
	}
}

func TestIslandFollowManualWhileSwitching(t *testing.T) {
	s, dir, base := islandFollowFixture(t)
	writeIslandView(t, dir, "a", "A", base, base, false)
	s.buildIslandSnapshot(t.Context(), "", true)
	for _, delta := range []int64{2000, 4000} {
		writeIslandView(t, dir, "a", "A", base+delta, base+delta, false)
		writeIslandView(t, dir, "b", "B", base+delta, base+delta+50, false)
		if got := s.buildIslandSnapshot(t.Context(), "a", false); got.ActiveConversationID != "a" || got.ActiveConversationTitle != "A" {
			t.Fatalf("pinned client followed %q (%q)", got.ActiveConversationID, got.ActiveConversationTitle)
		}
	}
	if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "a" {
		t.Fatalf("unlock inverted the switch: %q", got.ActiveConversationID)
	}
}

func TestIslandFollowIsolationAndPaths(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, ".gemini", "antigravity", "annotations")
	base := time.Now().Add(-time.Minute).UnixMilli()
	writeIslandView(t, dir, "unrelated", "unrelated", base, base, false)
	db := newTestDB(t)
	env := config.MapEnv{HomeDir: home, Vars: map[string]string{}}
	get := func() string {
		return NewService(ServiceDeps{DB: db, Env: env}).buildIslandSnapshot(t.Context(), "", true).ActiveConversationID
	}
	if got := get(); got != "" {
		t.Fatalf("isolated DB followed default profile: %q", got)
	}
	override := t.TempDir()
	writeIslandView(t, filepath.Join(override, "annotations"), "chosen", "chosen", base-1000, base-1000, false)
	env.Vars["AGY_DART_SUMMARY_DB_PATH"] = filepath.Join(override, "conversation_summaries.db")
	if got := get(); got != "chosen" {
		t.Fatalf("explicit summary directory selected %q", got)
	}
}

func TestIslandFollowRejectsUnrelatedViews(t *testing.T) {
	s, dir, base := islandFollowFixture(t)
	writeIslandView(t, dir, "b", "B", base+2000, base+2000, false)
	writeIslandView(t, dir, "archived", "archived", base+5000, base+5000, true)
	writeIslandView(t, dir, "worker", "worker", base+6000, base+6000, false)
	writeIslandView(t, dir, "all", "reserved", base+7000, base+7000, false)
	writeIslandView(t, dir, "global", "reserved", base+8000, base+8000, false)
	if err := store.SetMeta(s.deps.DB.Q, store.KeySessionWorkspace("worker"), store.SessionWorkspace{IsSubagent: true}); err != nil {
		t.Fatal(err)
	}
	if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "b" {
		t.Fatalf("eligible selection = %q", got.ActiveConversationID)
	}
}

func TestIslandFollowOlderViewCannotOverrideUserTurn(t *testing.T) {
	s, dir, base := islandFollowFixture(t)
	writeIslandView(t, dir, "b", "old", base-2000, base+5000, false)
	for range 2 {
		if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "a" {
			t.Fatalf("old view won: %q", got.ActiveConversationID)
		}
	}
}

func TestIslandFollowViewJustBehindKnownTurn(t *testing.T) {
	s, dir, base := islandFollowFixture(t)
	writeIslandView(t, dir, "b", "old", base-3000, base-3000, false)
	if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "a" {
		t.Fatalf("initial selection = %q", got.ActiveConversationID)
	}
	// A fresh desktop switch can be timestamped just before a turn already
	// observed by the plugin. It should not revert on the next poll.
	writeIslandView(t, dir, "b", "B", base-306, base+100, false)
	for range 2 {
		if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "b" {
			t.Fatalf("new focus with timestamp skew lost to %q", got.ActiveConversationID)
		}
	}
	if err := store.SetMeta(s.deps.DB.Q, store.KeyLastPrimaryTurn(), store.LastPrimaryTurn{ConversationID: "a", UpdatedTs: base + 150}); err != nil {
		t.Fatal(err)
	}
	if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "a" {
		t.Fatalf("later primary turn lost to %q", got.ActiveConversationID)
	}
}

func TestIslandFollowFallbackIgnoresWorkerAndKeepalive(t *testing.T) {
	for _, worker := range []bool{false, true} {
		t.Run(fmt.Sprintf("worker=%t", worker), func(t *testing.T) {
			s, _, base := islandFollowFixture(t)
			if err := store.SetMeta(s.deps.DB.Q, store.KeySessionWorkspace("a"), store.SessionWorkspace{IsSubagent: worker}); err != nil {
				t.Fatal(err)
			}
			if !worker {
				if err := store.SetMeta(s.deps.DB.Q, store.KeyWatchdogLease("a"), lease.Lease{
					ConversationID: "a", Phase: lease.LLMInflight, LastTurnSynthetic: true, UpdatedTs: base + 5000,
				}); err != nil {
					t.Fatal(err)
				}
				s.deps.Watchdog.Tick(t.Context())
			}
			if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "b" {
				t.Fatalf("fallback followed %q", got.ActiveConversationID)
			}
		})
	}
}

func TestIslandFollowSwitchUsesCurrentLease(t *testing.T) {
	s, dir, base := islandFollowFixture(t)
	writeIslandView(t, dir, "a", "A", base, base, false)
	s.buildIslandSnapshot(t.Context(), "", true)
	if err := store.SetMeta(s.deps.DB.Q, store.KeyWatchdogLease("b"), lease.Lease{
		ConversationID: "b", Phase: lease.ToolRunning, UpdatedTs: base + 5000, ContextTokens: 35000,
	}); err != nil {
		t.Fatal(err)
	}
	writeIslandView(t, dir, "b", "B", base+6000, base+6000, false)
	got := s.buildIslandSnapshot(t.Context(), "", true)
	if got.ActiveConversationID != "b" || !got.IsBusy || got.ContextTokens != 35000 {
		t.Fatalf("after switch to B: id=%q phase=%s tokens=%d", got.ActiveConversationID, got.ActivePhase, got.ContextTokens)
	}
}

func TestIslandFollowNextStreamSnapshot(t *testing.T) {
	s, dir, base := islandFollowFixture(t)
	writeIslandView(t, dir, "a", "A", base, base, false)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.handleIslandStream(r.Context(), w, r, Front{})
	}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/api/island-stream?autoFollow=1", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := server.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	sc := bufio.NewScanner(resp.Body)
	next := func() identity.ConvID {
		t.Helper()
		for sc.Scan() {
			if data, ok := strings.CutPrefix(sc.Text(), "data: "); ok {
				var snap IslandSnapshotResponse
				if err := json.Unmarshal([]byte(data), &snap); err != nil {
					t.Fatal(err)
				}
				return identity.ConvID(snap.ActiveConversationID)
			}
		}
		t.Fatalf("stream ended: %v", sc.Err())
		return ""
	}
	if got := next(); got != "a" {
		t.Fatalf("initial conversation = %q", got)
	}
	writeIslandView(t, dir, "b", "B", base+2000, base+2000, false)
	if got := next(); got != "b" {
		t.Fatalf("stream still shows %q after selecting B", got)
	}
}

func TestIslandFollowIgnoresSideQuestionsAndFollowsPrimaryTurnWithoutTick(t *testing.T) {
	s, dir, base := islandFollowFixture(t)
	parentBody := fmt.Sprintf(
		"title: %q\nlast_user_view_time: { seconds: %d nanos: 0 }\nside_question_cascade_ids: %q\n",
		"Parent A", (base+2000)/1000, "side-q-1",
	)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	parentPath := filepath.Join(dir, "a.pbtxt")
	if err := os.WriteFile(parentPath, []byte(parentBody), 0o600); err != nil {
		t.Fatal(err)
	}
	// Side question with newer lease, newer KeyLastPrimaryTurn, and even its own newer .pbtxt must never win.
	writeIslandView(t, dir, "side-q-1", "", base+6000, base+6000, false)
	if err := store.SetMeta(s.deps.DB.Q, store.KeyWatchdogLease("side-q-1"), lease.Lease{
		ConversationID: "side-q-1", Phase: lease.LLMInflight,
		LastUserTurnTs: base + 7000, UpdatedTs: base + 7000,
	}); err != nil {
		t.Fatal(err)
	}
	if err := store.SetMeta(s.deps.DB.Q, store.KeyLastPrimaryTurn(), store.LastPrimaryTurn{
		ConversationID: "side-q-1", UpdatedTs: base + 7000,
	}); err != nil {
		t.Fatal(err)
	}
	s.deps.Watchdog.Tick(t.Context())
	for range 3 {
		if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "a" {
			t.Fatalf("side question hijacked island across polls: %q", got.ActiveConversationID)
		}
	}

	// Genuine primary follow-up written to KeyLastPrimaryTurn switches immediately without another Watchdog tick.
	if err := store.SetMeta(s.deps.DB.Q, store.KeyLastPrimaryTurn(), store.LastPrimaryTurn{
		ConversationID: "b", UpdatedTs: base + 8000,
	}); err != nil {
		t.Fatal(err)
	}
	if got := s.buildIslandSnapshot(t.Context(), "", true); got.ActiveConversationID != "b" {
		t.Fatalf("genuine follow-up via KeyLastPrimaryTurn did not win without tick: %q", got.ActiveConversationID)
	}
}
