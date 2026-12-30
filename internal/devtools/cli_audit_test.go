package devtools

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

func TestRunCLIAuditZeroSQLiteWhenMissing(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	env := config.MapEnv{
		HomeDir: tmp,
		CwdDir:  tmp,
		Vars: map[string]string{
			"AGY_DART_DB_PATH": dbPath,
		},
	}

	out, err := RunCLIAudit(context.Background(), env, CLIAuditOptions{JSON: true})
	if err != nil {
		t.Fatalf("RunCLIAudit missing DB: %v", err)
	}
	if _, statErr := os.Stat(dbPath); !os.IsNotExist(statErr) {
		t.Fatalf("audit cli must never create missing DB at %s", dbPath)
	}
	var rep store.CLIStatsReport
	if err := json.Unmarshal([]byte(out), &rep); err != nil {
		t.Fatalf("invalid JSON: %v\n%s", err, out)
	}
	if rep.Calls != 0 || rep.ByRule == nil || rep.ByDay == nil || rep.Days != store.DefaultCLIStatsDays {
		t.Fatalf("unexpected empty report: %+v", rep)
	}
}

func TestRunCLIAuditMarkdownAndJSONWithSignedNet(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	absDB, err := pathutil.Resolve(tmp, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	db, err := store.Open(absDB, store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("conv-1"),
		Kind:          "cli_filter",
		Tool:          "run_command",
		Key:           "test-runner",
		OK:            true,
		Bytes:         12000,
		SandboxBytes:  12000,
		ReturnedBytes: 2000,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("conv-1"),
		Kind:          "cli_filter",
		Tool:          "run_command",
		Key:           "git-status",
		OK:            true,
		Bytes:         300,
		SandboxBytes:  300,
		ReturnedBytes: 500,
	}); err != nil {
		t.Fatal(err)
	}
	// Incomplete capture
	if _, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("conv-1"),
		Kind:          "cli_filter",
		Tool:          "run_command",
		Key:           "docker-build",
		OK:            true,
		Bytes:         50000,
		SandboxBytes:  0,
		ReturnedBytes: 4000,
	}); err != nil {
		t.Fatal(err)
	}
	_ = db.Close()

	env := config.MapEnv{
		HomeDir: tmp,
		CwdDir:  tmp,
		Vars: map[string]string{
			"AGY_DART_DB_PATH": dbPath,
		},
	}

	md, err := RunCLIAudit(context.Background(), env, CLIAuditOptions{
		Days:      7,
		Scope:     "conversation",
		SessionID: "conv-1",
		NowMs:     time.Now().Add(time.Second).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("RunCLIAudit markdown: %v", err)
	}
	for _, want := range []string{
		"# agy-dart CLI Filter Audit",
		"`test-runner`",
		"`git-status`",
		"-200 B",
		"4 B/token equivalent, not billed usage",
		"incomplete (`bytes>0, sandbox_bytes=0`)=1",
		"## By Rule",
		"## By Day (UTC)",
	} {
		if !strings.Contains(md, want) {
			t.Fatalf("markdown missing %q:\n%s", want, md)
		}
	}

	js, err := RunCLIAudit(context.Background(), env, CLIAuditOptions{
		Days:      7,
		Scope:     "conversation",
		SessionID: "conv-1",
		JSON:      true,
		NowMs:     time.Now().Add(time.Second).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("RunCLIAudit json: %v", err)
	}
	var rep store.CLIStatsReport
	if err := json.Unmarshal([]byte(js), &rep); err != nil {
		t.Fatalf("invalid json: %v\n%s", err, js)
	}
	if rep.Calls != 2 || rep.NetSavedBytes != 9800 || rep.IncompleteCalls != 1 {
		t.Fatalf("unexpected cli audit json report: %+v", rep)
	}
}

func TestRunCLIAuditExplicitRecallMarkdownJSONAndZeroCallsLegacy(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	absDB, err := pathutil.Resolve(tmp, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	db, err := store.Open(absDB, store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}

	// 1. Pre-tracking incomplete source only (Calls == 0) must still surface LegacyIndexedSources before early return.
	if _, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("conv-legacy-only"),
		Worktree:      tmp,
		Kind:          "cli_filter",
		Tool:          "run_command",
		Key:           "docker-build",
		OK:            false,
		Bytes:         30000,
		SandboxBytes:  0,
		ReturnedBytes: 2000,
		SourceID:      "src-legacy-inc",
	}); err != nil {
		t.Fatal(err)
	}

	// 2. Trackable session with 100.0% recall on build-lint, 0 indexed on git-status, and 1 shared source.
	seq1, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("conv-recall"),
		Worktree:      tmp,
		Kind:          "cli_filter",
		Tool:          "run_command",
		Key:           "build-lint",
		OK:            false,
		Bytes:         10000,
		SandboxBytes:  10000,
		ReturnedBytes: 1200,
		SourceID:      "src-bl-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Q.EnsureCLIRecallTrackingSinceSeq(seq1); err != nil {
		t.Fatal(err)
	}
	if _, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("conv-recall"),
		Worktree:      tmp,
		Kind:          "cli_filter",
		Tool:          "run_command",
		Key:           "git-status",
		OK:            true,
		Bytes:         400,
		SandboxBytes:  400,
		ReturnedBytes: 200,
	}); err != nil {
		t.Fatal(err)
	}
	// Shared source across build-lint and test-runner
	for _, rule := range []string{"build-lint", "test-runner"} {
		if _, err := db.RecordEvent(store.Event{
			SessionID:     identity.SessionID("conv-recall"),
			Worktree:      tmp,
			Kind:          "cli_filter",
			Tool:          "run_command",
			Key:           rule,
			OK:            false,
			Bytes:         5000,
			SandboxBytes:  5000,
			ReturnedBytes: 800,
			SourceID:      "src-shared-1",
		}); err != nil {
			t.Fatal(err)
		}
	}
	// Explicit recall on src-bl-1 after cli_filter
	if _, err := db.RecordEvent(store.Event{
		SessionID:     identity.SessionID("conv-recall"),
		Worktree:      tmp,
		Kind:          "retrieval",
		Tool:          "ctx_search",
		OK:            true,
		ReturnedBytes: 640,
		SourceID:      "src-bl-1",
	}); err != nil {
		t.Fatal(err)
	}
	_ = db.Close()

	env := config.MapEnv{
		HomeDir: tmp,
		CwdDir:  tmp,
		Vars:    map[string]string{"AGY_DART_DB_PATH": dbPath},
	}

	// Zero comparable calls session still shows legacy/pre-tracking indexed source before early return.
	mdZero, err := RunCLIAudit(context.Background(), env, CLIAuditOptions{
		Scope:     "conversation",
		SessionID: "conv-legacy-only",
		NowMs:     time.Now().Add(time.Second).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("RunCLIAudit(conv-legacy-only): %v", err)
	}
	if !strings.Contains(mdZero, "legacy/pre-tracking=1") || !strings.Contains(mdZero, "No comparable `cli_filter` events") {
		t.Fatalf("expected legacy indexed source surfaced before Calls==0 early return:\n%s", mdZero)
	}

	md, err := RunCLIAudit(context.Background(), env, CLIAuditOptions{
		Scope:     "conversation",
		SessionID: "conv-recall",
		NowMs:     time.Now().Add(time.Second).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("RunCLIAudit(conv-recall): %v", err)
	}
	for _, want := range []string{
		"**Explicit Recall** (same session & worktree): 1/2 indexed sources (50.0%) | 1 calls (640 B returned)",
		"shared across rules=1",
		"| Rule | Calls | Raw | Output | Net Saved | Rate | Est. Tokens | Explicit Recall | Recall Cost |",
		"| 1/1 (100.0%) | 1 (640 B) |",
		"| — | — |",
		"| Day | Calls | Raw | Output | Net Saved | Rate | Est. Tokens |",
	} {
		if !strings.Contains(md, want) {
			t.Fatalf("markdown missing %q:\n%s", want, md)
		}
	}

	js, err := RunCLIAudit(context.Background(), env, CLIAuditOptions{
		Scope:     "conversation",
		SessionID: "conv-recall",
		JSON:      true,
		NowMs:     time.Now().Add(time.Second).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("RunCLIAudit(conv-recall json): %v", err)
	}
	var rep store.CLIStatsReport
	if err := json.Unmarshal([]byte(js), &rep); err != nil {
		t.Fatalf("invalid json: %v\n%s", err, js)
	}
	if rep.IndexedSources != 2 || rep.RecalledSources != 1 || rep.RecallRatePercent != 50.0 ||
		rep.RecallCalls != 1 || rep.RecallOutputBytes != 640 || rep.SharedDedupSources != 1 {
		t.Fatalf("unexpected recall json report: %+v", rep)
	}
}
