package store

import (
	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"encoding/json"
	"fmt"
	"testing"
)

func TestFamilyVerificationEvidence(t *testing.T) {
	const newer = "2026-01-12T12:30:00Z"
	const older = "2026-01-12T12:29:00Z"
	const check = "node a.cjs"
	last := &VerificationSlot{At: newer, Command: check, OK: true, Outcome: "pass"}
	for _, tt := range []struct {
		name, cmd, at string
		count, want   int
	}{
		{"exact later retry", check, older, 0, 0},
		{"unrelated pass", "node b.cjs", older, 0, 1},
		{"simultaneous", check, newer, 0, 1},
		{"count without details", "", older, 3, 3},
	} {
		t.Run(tt.name, func(t *testing.T) {
			parent := &VerificationSlot{At: tt.at, Command: tt.cmd, OK: tt.cmd == "", UnresolvedCount: tt.count}
			got := mergeFamilySlot(last, parent, "test")
			if !got.OK || got.Command != check || got.UnresolvedCount != tt.want || last.UnresolvedCount != 0 {
				t.Fatalf("pass and unresolved evidence diverged: %+v", got)
			}
		})
	}
}

func TestFamilyProjectsAllFilesBeforeClipping(t *testing.T) {
	db := openTestDB(t)
	workspace := t.TempDir()
	if err := SetMeta(db.Q, KeyWatchdogLease("child"), lease.Lease{ConversationID: "child", RootSessionID: "root", Cwd: workspace}); err != nil {
		t.Fatal(err)
	}
	for i, sid := range []string{"root", "child"} {
		if err := SetMeta(db.Q, KeySessionWorkspace(identity.ConvID(sid)), SessionWorkspace{Workspace: workspace}); err != nil {
			t.Fatal(err)
		}
		entries := []ModifiedFileEntry{{Path: "shared.ts"}}
		for j := 0; j < 24; j++ {
			entries = append(entries, ModifiedFileEntry{Path: fmt.Sprintf("%s-%d.ts", sid, j), UpdatedAt: fmt.Sprintf("2026-01-12T12:30:%02dZ", j*2+i)})
		}
		raw, err := json.Marshal(entries)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Q.qe.Exec("INSERT INTO session_checkpoints (session_id,worktree,modified_files_json,updated_ts,updated_at) VALUES(?,?,?,?,?)", sid, workspace, string(raw), 1, "2026-01-01T00:00:00Z"); err != nil {
			t.Fatal(err)
		}
	}
	cp, err := db.Checkpoint("child")
	if err != nil {
		t.Fatal(err)
	}
	out, incomplete := db.WithRootCheckpoint("child", workspace, cp)
	if incomplete || out.ModifiedFileCount != 49 || len(out.ModifiedFiles) != 20 || out.ModifiedFiles[0] != "child-23.ts" || out.ModifiedFiles[1] != "root-23.ts" {
		t.Fatalf("chronological view or count lost: %+v", out)
	}
}
