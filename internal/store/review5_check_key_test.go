package store

import (
	"encoding/json"
	"path/filepath"
	"testing"

	"agy-dart/internal/checkid"
	"agy-dart/internal/identity"
)

func TestReview5NodeCompatibleCheckKeysAndResolution(t *testing.T) {
	ws := filepath.Join(t.TempDir(), "ws")
	otherWS := filepath.Join(t.TempDir(), "other_ws")
	cwdKey := checkid.CheckDirectoryKey(ws, "")
	alphaKey := cwdKey + "check:node:alpha.cjs"
	betaKey := cwdKey + "check:node:beta.cjs"

	if got := checkid.ClassifyCheckKind("ALPHA", "node alpha.cjs"); got != "check" {
		t.Fatalf("ClassifyCheckKind(node alpha.cjs) = %q, want check", got)
	}
	if got := ExtractCheckIdentityWithCwd("check", "ALPHA", "node alpha.cjs", cwdKey).CheckKey; got != alphaKey {
		t.Fatalf("alpha key mismatch: got %q, want %q", got, alphaKey)
	}

	db := openTestDB(t)
	sess := identity.SessionID("conv-r5-f3-b4")
	exit7, exit9 := 7, 9
	nodeSlot := VerificationSlot{
		Command: "run_checks",
		RuleID:  "run_checks",
		OK:      false,
		Outcome: "fail",
		At:      "2026-12-19T00:00:00Z",
		UnresolvedFailures: []UnresolvedFailure{
			{Kind: "check", Name: "ALPHA", Command: "node alpha.cjs", CheckKey: alphaKey, ExitCode: &exit7, FailureExcerpt: "APRICOT_731"},
			{Kind: "check", Name: "BETA", Command: "node beta.cjs", CheckKey: betaKey, ExitCode: &exit9, FailureExcerpt: "BERRY_842"},
		},
	}
	raw, err := json.Marshal(nodeSlot)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.qe.Exec(`INSERT INTO session_checkpoints(session_id, worktree, modified_files_json, last_test_json, updated_ts, updated_at) VALUES (?, ?, '[]', ?, 1, '2026-12-19T00:00:00Z')`, string(sess), ws, string(raw)); err != nil {
		t.Fatal(err)
	}

	passTrue := true
	exit0 := 0
	cp, err := db.RecordVerification(sess, Verification{
		Kind:           "test",
		RuleID:         "run_checks",
		Command:        "run_checks",
		Passed:         &passTrue,
		ExitCode:       &exit0,
		Cwd:            otherWS,
		Worktree:       otherWS,
		BatchCommands:  []BatchCheckItem{{Name: "ALPHA", Command: "node alpha.cjs", Cwd: otherWS}},
		PassedCommands: []BatchCheckItem{{Name: "ALPHA", Command: "node alpha.cjs", Cwd: otherWS}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 2 {
		t.Fatalf("other workspace pass cleared ws failure: %+v", cp.LastTest)
	}

	cp, err = db.RecordVerification(sess, Verification{
		Kind:           "test",
		RuleID:         "run_checks",
		Command:        "run_checks",
		Passed:         &passTrue,
		ExitCode:       &exit0,
		Cwd:            ws,
		Worktree:       ws,
		BatchCommands:  []BatchCheckItem{{Name: "ALPHA", Command: "node alpha.cjs", Cwd: ws}},
		PassedCommands: []BatchCheckItem{{Name: "ALPHA", Command: "node alpha.cjs", Cwd: ws}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 1 || cp.LastTest.UnresolvedFailures[0].CheckKey != betaKey {
		t.Fatalf("expected only BETA unresolved, got %+v", cp.LastTest)
	}
}
