package sidecar

import (
	"agy-dart/internal/store"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestDashboardContinuity(t *testing.T) {
	_, s, _, db := newTestSetup(t, ModeStandalone, "test-1234567")
	ctx := t.Context()
	target := map[string]any{"scope": "conversation", "conversationId": "first", "enabled": false, "ext": ".probe", "action": "add", "cutoffBytes": float64(8192)}
	for _, op := range []string{"read-dedup", "cli-filter", "exemptions", "cutoff"} {
		var err error
		switch op {
		case "read-dedup":
			_, err = s.handleReadDedup(ctx, nil, target)
		case "cli-filter":
			_, err = s.handleCLIFilter(ctx, nil, target)
		case "exemptions":
			_, err = s.handleExemptions(ctx, nil, target)
		case "cutoff":
			_, err = s.handleCutoff(ctx, nil, target)
		}
		if err != nil {
			t.Fatal(op, err)
		}
	}
	again := NewService(ServiceDeps{DB: db, Env: s.deps.Env})
	for _, id := range []string{"first", "other"} {
		q := map[string]any{"scope": "conversation", "conversationId": id}
		res, err := again.handleStats(ctx, nil, q)
		if err != nil {
			t.Fatal(err)
		}
		st := res.(StatsResponse)
		if st.ReadDedup != (id == "other") || st.CLIFilter != (id == "other") {
			t.Errorf("%s: filter=%v dedup=%v", id, st.CLIFilter, st.ReadDedup)
		}
		ex, err := again.handleExemptions(ctx, nil, q)
		if err != nil {
			t.Fatal(err)
		}
		buf, _ := json.Marshal(ex)
		if strings.Contains(string(buf), ".probe") != (id == "first") {
			t.Errorf("%s: exemptions %s", id, buf)
		}
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := s.handleCutoff(ctx, nil, target); err == nil {
		t.Error("cutoff write failure returned success")
	}
	if _, err := s.handleCLIFilter(ctx, nil, target); err == nil {
		t.Error("filter write failure returned success")
	}
}

func TestSourceRangeAndScopedPurge(t *testing.T) {
	_, s, _, db := newTestSetup(t, ModeStandalone, "test-1234567")
	ctx := t.Context()
	ref, err := db.IndexContent(store.IndexInput{SessionID: "one", Label: "data", Content: strings.Repeat("line of sample data\n", 2900) + "ENDMARK"})
	if err != nil || ref.ChunkCount < 5 {
		t.Fatal(ref, err)
	}
	for _, ord := range []int{0, ref.ChunkCount - 1} {
		r, err := s.handleSourceChunks(ctx, nil, map[string]any{"conversationId": "one", "scope": "conversation", "sourceId": ref.SourceID, "ord": float64(ord)})
		if err != nil {
			t.Fatal(err)
		}
		b, _ := json.Marshal(r)
		var out struct {
			ChunkCount int
			HasNext    bool
		}
		json.Unmarshal(b, &out)
		if out.ChunkCount != ref.ChunkCount || out.HasNext != (ord == 0) || strings.Contains(string(b), "ENDMARK") != (ord != 0) {
			t.Errorf("range %d: have %+v want total %d", ord, out, ref.ChunkCount)
		}
	}
	if _, err := s.handlePurge(ctx, nil, map[string]any{"scope": "conversation"}); err == nil {
		t.Error("unbound purge accepted")
	}
	if _, err := db.RecordModifiedFile("old", []string{"a.ts"}, "", "edit"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(5 * time.Millisecond)
	s.startedTs = time.Now().UnixMilli()
	if _, err := db.RecordModifiedFile("new", []string{"b.ts"}, "", "edit"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.handlePurge(ctx, nil, map[string]any{"scope": "app"}); err != nil {
		t.Fatal(err)
	}
	a, _ := db.Checkpoint("old")
	b, _ := db.Checkpoint("new")
	if len(a.ModifiedFiles) != 1 || len(b.ModifiedFiles) != 0 {
		t.Fatalf("app purge lost scope: %v, %v", a, b)
	}
}
