package store

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"agy-dart/internal/diag"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
)

// Each pair uses separate handles, as do MCP and post-tool-use. Do not rely on
// a particular completion order, only on both successful writes surviving.
func TestLedgerConcurrentWriters(t *testing.T) {
	first := openTestDB(t)
	other, err := Open(pathutil.Abs(first.DBPath()), MustExist, ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	for _, kind := range []string{"file", "failure"} {
		t.Run(kind, func(t *testing.T) {
			for i := range 8 {
				sid := identity.SessionID(fmt.Sprintf("%s-%d", kind, i))
				start := make(chan struct{})
				done := make(chan error, 2)
				for name, db := range map[string]*DB{"alpha": first, "beta": other} {
					go func() {
						<-start
						var err error
						if kind == "file" {
							_, err = db.RecordModifiedFile(sid, []string{name + ".ts"}, "", "write_file")
						} else {
							_, err = db.RecordVerification(sid, Verification{Kind: "test", Command: "node --test " + name + ".test.js", FailureExcerpt: "error " + name})
						}
						done <- err
					}()
				}
				close(start)
				a, b := <-done, <-done
				if a != nil || b != nil {
					t.Fatalf("writer errors %v, %v", a, b)
				}
				got, err := first.Checkpoint(sid)
				if err != nil {
					t.Fatal(err)
				}
				if kind == "file" && (!slices.Contains(got.ModifiedFiles, "alpha.ts") || !slices.Contains(got.ModifiedFiles, "beta.ts")) {
					t.Fatalf("lost file %v", got.ModifiedFiles)
				}
				if kind == "failure" && (got.LastTest == nil || got.LastTest.UnresolvedCount != 2) {
					t.Fatalf("lost check %+v", got.LastTest)
				}
			}
		})
	}
}

func TestLedgerAtomicMixedBatch(t *testing.T) {
	db := openTestDB(t)
	if _, err := db.RecordModifiedFile("rollback", []string{"saved.ts"}, "", "edit"); err != nil {
		t.Fatal(err)
	}
	// The second slot cannot be committed. The first must not leak through.
	if _, err := db.raw.Exec("CREATE TRIGGER reject_build BEFORE UPDATE ON session_checkpoints WHEN NEW.last_build_json IS NOT NULL BEGIN SELECT RAISE(ABORT, 'reject'); END"); err != nil {
		t.Fatal(err)
	}
	_, err := db.RecordVerification("rollback", Verification{RuleID: "run_checks", FailedCommands: []BatchCheckItem{{Name: "test", Command: "node test.cjs"}, {Name: "lint", Command: "node lint.cjs"}}})
	if err == nil {
		t.Fatal("write error was swallowed")
	}
	cp, err := db.Checkpoint("rollback")
	if err != nil || cp.LastBuild != nil || cp.LastTest != nil || !slices.Equal(cp.ModifiedFiles, []string{"saved.ts"}) {
		t.Fatalf("partially applied %#v, %v", cp, err)
	}
}

func TestLedgerIsolatedRetry(t *testing.T) {
	for _, testFails := range []bool{false, true} {
		db := openTestDB(t)
		one, two := 1, 2
		a := BatchCheckItem{Name: "test", Command: "node test.cjs"}
		if testFails {
			a.ExitCode, a.FailureExcerpt = &one, "ERR_TEST"
		}
		b := BatchCheckItem{Name: "lint", Command: "node lint.cjs", ExitCode: &two, FailureExcerpt: "ERR_LINT"}
		initial := Verification{Kind: "test", RuleID: "run_checks", Summary: "old batch failed", BatchCommands: []BatchCheckItem{a, b}, FailedCommands: []BatchCheckItem{b}, PassedCommands: []BatchCheckItem{a}}
		if testFails {
			initial.PassedCommands = nil
			initial.FailedCommands = []BatchCheckItem{a, b}
		}
		if _, err := db.RecordVerification("retry", initial); err != nil {
			t.Fatal(err)
		}
		if testFails {
			timeout := Verification{Kind: "test", RuleID: "run_checks", TimedOut: true, Outcome: "timeout", BatchCommands: []BatchCheckItem{b}}
			cp, err := db.RecordVerification("retry", timeout)
			if err != nil || cp.LastTest == nil || cp.LastTest.Command != a.Command || cp.LastBuild == nil || !cp.LastBuild.TimedOut || cp.LastBuild.PreviousFailure == nil || cp.LastBuild.PreviousFailure.FailureExcerpt != "ERR_LINT" {
				t.Fatalf("lint timeout lost prior evidence: test=%+v build=%+v err=%v", cp.LastTest, cp.LastBuild, err)
			}
		}
		pass := true
		b.ExitCode = nil
		b.FailureExcerpt = ""
		retry := Verification{Kind: "test", Command: b.Command, RuleID: "run_checks", Summary: "lint ok", Passed: &pass, PassedCommands: []BatchCheckItem{b}, BatchCommands: []BatchCheckItem{b}}
		for range 2 {
			got, err := db.RecordVerification("retry", retry)
			if err != nil {
				t.Fatal(err)
			}
			if got.LastTest == nil || got.LastTest.Command != a.Command || got.LastTest.OK == testFails || testFails && (got.LastTest.FailureExcerpt != "ERR_TEST" || got.LastTest.UnresolvedCount != 1) {
				t.Errorf("test after lint retry %+v", got.LastTest)
			}
			if got.LastBuild == nil || got.LastBuild.Command != b.Command || !got.LastBuild.OK || got.LastBuild.Summary != "lint ok" || got.LastBuild.UnresolvedCount != 0 {
				t.Errorf("lint after retry %+v", got.LastBuild)
			}
		}
	}
}

// A legacy aggregate with no per-command outcomes needs a complete retry.
func TestLedgerPriorMixedReceipt(t *testing.T) {
	db := openTestDB(t)
	cmds := []BatchCheckItem{{Name: "test", Command: "node test.cjs"}, {Name: "lint", Command: "node lint.cjs"}}
	v := Verification{RuleID: "run_checks", BatchCommands: cmds, BatchTotalCount: 2, MissingDetails: true, MissingFailureCount: 2}
	if _, err := db.RecordVerification("mixed", v); err != nil {
		t.Fatal(err)
	}
	pass := true
	for _, n := range []int{1, 2} {
		run := Verification{RuleID: "run_checks", Passed: &pass, PassedCommands: cmds[:n], BatchCommands: cmds[:n], BatchTotalCount: n}
		cp, err := db.RecordVerification("mixed", run)
		if err != nil || cp.LastTest == nil || (cp.LastTest.UnresolvedCount == 0) != (n == 2) {
			t.Fatalf("retry of %d commands: %+v, %v", n, cp.LastTest, err)
		}
	}
}

func TestLedgerLegacyHistoryAndAnonymousExpiry(t *testing.T) {
	db := openTestDB(t)
	stamp := time.Now().Add(-7 * time.Hour).UTC().Format(time.RFC3339)
	for _, sid := range []identity.SessionID{"workspace:old", "named"} {
		raw := fmt.Sprintf("{\"at\":%q,\"command\":\"node stale.js\",\"outcome\":\"fail\",\"ok\":false}", stamp)
		if _, err := db.raw.Exec("INSERT INTO session_checkpoints(session_id,modified_files_json,last_test_json,updated_ts,updated_at) VALUES(?,?,?,0,?)", string(sid), "[\"old.ts\",{\"path\":\"current.ts\"}]", raw, stamp); err != nil {
			t.Fatal(err)
		}
		cp, err := db.Checkpoint(sid)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(cp.ModifiedFiles, []string{"current.ts", "old.ts"}) || (cp.LastTest == nil) != (sid == "workspace:old") {
			t.Errorf("historical %s: %+v", sid, cp)
		}
		cp, err = db.RecordModifiedFile(sid, []string{"new.ts"}, "", "write_file")
		if err != nil || !slices.Equal(cp.ModifiedFiles, []string{"new.ts", "current.ts", "old.ts"}) {
			t.Errorf("file merge %s: %+v %v", sid, cp, err)
		}
		pass := true
		cp, err = db.RecordVerification(sid, Verification{Kind: "test", Command: "node other.js", Passed: &pass})
		if err != nil || cp.LastTest == nil || (cp.LastTest.UnresolvedCount == 0) != (sid == "workspace:old") {
			t.Errorf("failure merge %s: %+v %v", sid, cp.LastTest, err)
		}
	}
}

func TestLedgerBusyDiagnostics(t *testing.T) {
	db := openTestDB(t)
	if _, err := db.RecordModifiedFile("busy", []string{"keep.ts"}, "", "write_file"); err != nil {
		t.Fatal(err)
	}
	h, err := Open(pathutil.Abs(db.DBPath()), MustExist, HookProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	p := filepath.Join(t.TempDir(), "diagnostics.log")
	h.SetDiag(diag.New(p))
	err = db.Update(t.Context(), func(tx *Tx) error {
		if _, e := h.RecordModifiedFile("busy", []string{"other.ts"}, "", "write_file"); e == nil {
			t.Error("write unexpectedly succeeded with held lock")
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if info, e := os.Stat(p); e != nil || info.Size() == 0 {
		t.Error("failed write missing from opt-in diagnostic log")
	}
	cp, err := db.Checkpoint("busy")
	if err != nil || !slices.Equal(cp.ModifiedFiles, []string{"keep.ts"}) {
		t.Fatalf("prior history changed: %v, %v", cp.ModifiedFiles, err)
	}
}

func TestLedgerCorruptionIsNotEmptyHistory(t *testing.T) {
	db := openTestDB(t)
	const bad = "[{"
	if _, err := db.raw.Exec("INSERT INTO session_checkpoints(session_id,modified_files_json,last_test_json,updated_ts,updated_at) VALUES('bad',?,?,0,'')", bad, bad); err != nil {
		t.Fatal(err)
	}
	if _, err := db.RecordModifiedFile("bad", []string{"new.ts"}, "", "edit"); err == nil {
		t.Error("damaged file history was overwritten")
	}
	if _, err := db.RecordVerification("bad", Verification{Command: "node newer.js"}); err == nil {
		t.Error("damaged check history was overwritten")
	}
	var files, checks string
	if err := db.raw.QueryRow("SELECT modified_files_json,last_test_json FROM session_checkpoints WHERE session_id='bad'").Scan(&files, &checks); err != nil || files != bad || checks != bad {
		t.Fatalf("damaged history not retained: %q %q %v", files, checks, err)
	}
}

func TestLedgerNewBuildAndPriorLint(t *testing.T) {
	db := openTestDB(t)
	code := 2
	lint := BatchCheckItem{Name: "lint", Command: "npm run lint", ExitCode: &code, FailureExcerpt: "LINT_FAILED"}
	unit := BatchCheckItem{Name: "test", Command: "npm test", ExitCode: &code, FailureExcerpt: "TEST_FAILED"}
	build := BatchCheckItem{Name: "build", Command: "npm run build"}
	if _, err := db.RecordVerification("mixed", Verification{RuleID: "run_checks", BatchCommands: []BatchCheckItem{lint}, FailedCommands: []BatchCheckItem{lint}}); err != nil {
		t.Fatal(err)
	}
	cp, err := db.RecordVerification("mixed", Verification{RuleID: "run_checks", BatchCommands: []BatchCheckItem{unit, build}, FailedCommands: []BatchCheckItem{unit}, PassedCommands: []BatchCheckItem{build}})
	b := cp.LastBuild
	if err != nil || b == nil || !b.OK || b.Command != build.Command || b.UnresolvedCount != 1 || len(b.UnresolvedFailures) != 1 || b.UnresolvedFailures[0].Command != lint.Command {
		t.Fatalf("lost build result or unresolved lint: %+v %v", b, err)
	}
}
