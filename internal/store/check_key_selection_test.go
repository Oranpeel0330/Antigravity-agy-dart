package store

import (
	"encoding/json"
	"strings"
	"testing"

	"agy-dart/internal/identity"
)

func TestCheckKeySelectionPreservesFiltersAndCase(t *testing.T) {
	ws := t.TempDir()
	dirKey := checkDirectoryKey(ws, ws)

	goBadEq := buildCheckKey("test", "SCOPE", "go test -run=TestBad .", ws, ws)
	goBadSp := buildCheckKey("test", "SCOPE", "go test -run TestBad .", ws, ws)
	goGood := buildCheckKey("test", "SCOPE", "go test -run=TestGood .", ws, ws)
	goBadLower := buildCheckKey("test", "SCOPE", "go test -run=testbad .", ws, ws)
	goSkip := buildCheckKey("test", "SCOPE", "go test -skip=TestSlow .", ws, ws)
	goShort := buildCheckKey("test", "SCOPE", "go test -short .", ws, ws)
	goPkg := buildCheckKey("test", "SCOPE", "go test -run=TestBad ./pkg", ws, ws)
	goAll := buildCheckKey("test", "", "go test ./...", ws, ws)

	if !isSelectionKey(goBadEq) {
		t.Fatalf("expected selection:<64-hex> key for go -run=TestBad, got %q", goBadEq)
	}
	if goBadEq != goBadSp {
		t.Fatalf("expected -run=TestBad and -run TestBad to share key: %q vs %q", goBadEq, goBadSp)
	}
	if goBadEq == goGood {
		t.Fatalf("TestBad and TestGood collided: %q", goBadEq)
	}
	if goBadEq == goBadLower {
		t.Fatalf("filter matching must be case-sensitive: %q vs %q", goBadEq, goBadLower)
	}
	if goBadEq == goSkip || goBadEq == goShort || goBadEq == goPkg {
		t.Fatalf("distinct Go selectors collided with %q", goBadEq)
	}
	if got, want := goAll, dirKey+"test:go-test:*"; got != want {
		t.Fatalf("unfiltered go test ./... key mismatch: got %q, want %q", got, want)
	}

	nodeBadEq := buildCheckKey("test", "SCOPE", "node --test --test-name-pattern=TestBad unit.cjs", ws, ws)
	nodeBadSp := buildCheckKey("test", "SCOPE", "node --test --test-name-pattern TestBad unit.cjs", ws, ws)
	nodeGood := buildCheckKey("test", "SCOPE", "node --test --test-name-pattern=TestGood unit.cjs", ws, ws)
	nodeSkip := buildCheckKey("test", "SCOPE", "node --test --test-skip-pattern=TestBad unit.cjs", ws, ws)
	nodeOnly := buildCheckKey("test", "SCOPE", "node --test --test-only unit.cjs", ws, ws)
	nodeTimeout := buildCheckKey("test", "SCOPE", "node --test --test-timeout 5000 unit.cjs", ws, ws)
	nodePlain := buildCheckKey("test", "SCOPE", "node --test unit.cjs", ws, ws)

	if !isSelectionKey(nodeBadEq) {
		t.Fatalf("expected selection key for node --test-name-pattern, got %q", nodeBadEq)
	}
	if nodeBadEq != nodeBadSp {
		t.Fatalf("expected --test-name-pattern= and space forms to match: %q vs %q", nodeBadEq, nodeBadSp)
	}
	if nodeBadEq == nodeGood || nodeBadEq == nodeSkip || nodeBadEq == nodeOnly || nodeBadEq == nodePlain {
		t.Fatalf("distinct node --test selectors collided with %q", nodeBadEq)
	}
	if nodeTimeout != nodePlain {
		t.Fatalf("--test-timeout value was misparsed as target: %q vs %q", nodeTimeout, nodePlain)
	}

	jestShort := buildCheckKey("test", "", "jest -t foo", ws, ws)
	jestLong := buildCheckKey("test", "", "jest --testNamePattern=foo", ws, ws)
	if jestShort != jestLong {
		t.Fatalf("expected jest -t and --testNamePattern to normalize identically: %q vs %q", jestShort, jestLong)
	}
	pytestK := buildCheckKey("test", "", "pytest -k alpha", ws, ws)
	pytestM := buildCheckKey("test", "", "pytest -m slow", ws, ws)
	if !isSelectionKey(pytestK) || !isSelectionKey(pytestM) || pytestK == pytestM {
		t.Fatalf("expected distinct pytest selection keys: %q vs %q", pytestK, pytestM)
	}
	vitestCfg := buildCheckKey("test", "", "vitest run --config vitest.unit.config.ts", ws, ws)
	vitestPlain := buildCheckKey("test", "", "vitest run", ws, ws)
	if !isSelectionKey(vitestCfg) || vitestCfg == vitestPlain {
		t.Fatalf("expected vitest --config to emit distinct selection key: %q vs %q", vitestCfg, vitestPlain)
	}
}

func TestSubsetPassNeverClearsUnrelatedFailureAndBroaderPassRules(t *testing.T) {
	ws := t.TempDir()
	db := openTestDB(t)
	sess := identity.SessionID("conv-subset-guard")
	fail1, pass0 := 1, 0
	passed, failed := true, false

	// Fail Go TestBad
	cp, err := db.RecordVerification(sess, Verification{
		Kind:           "test",
		Name:           "SCOPE",
		Command:        "go test -run=TestBad .",
		RuleID:         "run_checks",
		ExitCode:       &fail1,
		Passed:         &failed,
		Outcome:        "fail",
		FailureExcerpt: "APRICOT_731",
		Cwd:            ws,
		Worktree:       ws,
		BatchCommands:  []BatchCheckItem{{Name: "SCOPE", Command: "go test -run=TestBad .", Cwd: ws}},
		FailedCommands: []BatchCheckItem{{Name: "SCOPE", Command: "go test -run=TestBad .", Cwd: ws, ExitCode: &fail1, FailureExcerpt: "APRICOT_731"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 1 {
		t.Fatalf("expected 1 unresolved failure, got %+v", cp.LastTest)
	}

	// Pass Go TestGood -> must NOT clear TestBad
	cp, err = db.RecordVerification(sess, Verification{
		Kind:           "test",
		Name:           "SCOPE",
		Command:        "go test -run=TestGood .",
		RuleID:         "run_checks",
		ExitCode:       &pass0,
		Passed:         &passed,
		Outcome:        "pass",
		Cwd:            ws,
		Worktree:       ws,
		BatchCommands:  []BatchCheckItem{{Name: "SCOPE", Command: "go test -run=TestGood .", Cwd: ws}},
		PassedCommands: []BatchCheckItem{{Name: "SCOPE", Command: "go test -run=TestGood .", Cwd: ws}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 1 || !strings.Contains(cp.LastTest.UnresolvedFailures[0].FailureExcerpt, "APRICOT_731") {
		t.Fatalf("subset pass cleared unrelated Go failure: %+v", cp.LastTest)
	}

	// Non-broad `go test .` with name SCOPE must NOT clear filtered TestBad (matches Node v1.22.8)
	cp, err = db.RecordVerification(sess, Verification{
		Kind:           "test",
		Name:           "SCOPE",
		Command:        "go test .",
		RuleID:         "run_checks",
		ExitCode:       &pass0,
		Passed:         &passed,
		Outcome:        "pass",
		Cwd:            ws,
		Worktree:       ws,
		BatchCommands:  []BatchCheckItem{{Name: "SCOPE", Command: "go test .", Cwd: ws}},
		PassedCommands: []BatchCheckItem{{Name: "SCOPE", Command: "go test .", Cwd: ws}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 1 {
		t.Fatalf("named go test . should not clear filtered failure (Node v1.22.8 parity): %+v", cp.LastTest)
	}

	// Node filtered failure resolved by unfiltered same-file pass, NOT other file
	sessNode := identity.SessionID("conv-node-broad")
	_, err = db.RecordVerification(sessNode, Verification{
		Kind:           "test",
		Name:           "SCOPE",
		Command:        "node --test --test-name-pattern=TestBad unit.cjs",
		RuleID:         "run_checks",
		ExitCode:       &fail1,
		Passed:         &failed,
		Outcome:        "fail",
		FailureExcerpt: "APRICOT_731",
		Cwd:            ws,
		Worktree:       ws,
		BatchCommands:  []BatchCheckItem{{Name: "SCOPE", Command: "node --test --test-name-pattern=TestBad unit.cjs", Cwd: ws}},
		FailedCommands: []BatchCheckItem{{Name: "SCOPE", Command: "node --test --test-name-pattern=TestBad unit.cjs", Cwd: ws, ExitCode: &fail1, FailureExcerpt: "APRICOT_731"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	cpOther, err := db.RecordVerification(sessNode, Verification{
		Kind:           "test",
		Name:           "SCOPE",
		Command:        "node --test other.cjs",
		RuleID:         "run_checks",
		ExitCode:       &pass0,
		Passed:         &passed,
		Outcome:        "pass",
		Cwd:            ws,
		Worktree:       ws,
		BatchCommands:  []BatchCheckItem{{Name: "SCOPE", Command: "node --test other.cjs", Cwd: ws}},
		PassedCommands: []BatchCheckItem{{Name: "SCOPE", Command: "node --test other.cjs", Cwd: ws}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cpOther.LastTest == nil || cpOther.LastTest.UnresolvedCount != 1 {
		t.Fatalf("other.cjs pass cleared unit.cjs failure: %+v", cpOther.LastTest)
	}
	cpUnit, err := db.RecordVerification(sessNode, Verification{
		Kind:           "test",
		Name:           "SCOPE",
		Command:        "node --test unit.cjs",
		RuleID:         "run_checks",
		ExitCode:       &pass0,
		Passed:         &passed,
		Outcome:        "pass",
		Cwd:            ws,
		Worktree:       ws,
		BatchCommands:  []BatchCheckItem{{Name: "SCOPE", Command: "node --test unit.cjs", Cwd: ws}},
		PassedCommands: []BatchCheckItem{{Name: "SCOPE", Command: "node --test unit.cjs", Cwd: ws}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cpUnit.LastTest == nil || len(cpUnit.LastTest.UnresolvedFailures) != 0 {
		t.Fatalf("unfiltered node --test unit.cjs should clear filtered unit.cjs failure: %+v", cpUnit.LastTest)
	}
}

func TestLegacyNodeV1227FilterAndV1228SelectionMigration(t *testing.T) {
	ws := t.TempDir()
	db := openTestDB(t)
	dirKey := checkDirectoryKey(ws, ws)
	exit1, pass0 := 1, 0
	passed := true

	// Node v1.22.8 selection key resolved by identical Go pass
	sess1228 := identity.SessionID("conv-legacy-1228")
	v1228Key := buildCheckKey("test", "SCOPE", "go test -run=TestBad .", ws, ws)
	if !strings.HasSuffix(v1228Key, ":selection:15910404a3ee8683e8004dc2598f87d8f322642a86961fc5a00487b05692f1cf") {
		t.Fatalf("unexpected Node v1.22.8 selection hash: %q", v1228Key)
	}
	slot1228 := VerificationSlot{
		Command: "run_checks",
		RuleID:  "run_checks",
		OK:      false,
		Outcome: "fail",
		At:      "2026-12-19T00:00:00Z",
		UnresolvedFailures: []UnresolvedFailure{
			{Kind: "test", Name: "SCOPE", Command: "go test -run=TestBad .", CheckKey: v1228Key, ExitCode: &exit1},
		},
	}
	raw1228, _ := json.Marshal(slot1228)
	if _, err := db.qe.Exec(`INSERT INTO session_checkpoints(session_id, worktree, modified_files_json, last_test_json, updated_ts, updated_at) VALUES (?, ?, '[]', ?, 1, '2026-12-19T00:00:00Z')`, string(sess1228), ws, string(raw1228)); err != nil {
		t.Fatal(err)
	}
	cp1228, err := db.RecordVerification(sess1228, Verification{
		Kind:           "test",
		RuleID:         "run_checks",
		Command:        "run_checks",
		Passed:         &passed,
		ExitCode:       &pass0,
		Cwd:            ws,
		Worktree:       ws,
		PassedCommands: []BatchCheckItem{{Name: "SCOPE", Command: "go test -run=TestBad .", Cwd: ws}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cp1228.LastTest == nil || len(cp1228.LastTest.UnresolvedFailures) != 0 {
		t.Fatalf("Node v1.22.8 selection key not resolved by identical Go pass: %+v", cp1228.LastTest)
	}

	// Node v1.22.7 legacy filter:<lower> key resolved by matching Go pass
	sess1227 := identity.SessionID("conv-legacy-1227")
	v1227Key := extractCheckIdentity("test", "SCOPE", "go test -run=TestBad .", dirKey, true, false).checkKey
	if !strings.Contains(v1227Key, "filter:testbad") {
		t.Fatalf("expected legacy v1.22.7 filter:testbad key, got %q", v1227Key)
	}
	slot1227 := VerificationSlot{
		Command: "run_checks",
		RuleID:  "run_checks",
		OK:      false,
		Outcome: "fail",
		At:      "2026-12-19T00:00:00Z",
		UnresolvedFailures: []UnresolvedFailure{
			{Kind: "test", Name: "SCOPE", Command: "go test -run=TestBad .", CheckKey: v1227Key, ExitCode: &exit1},
		},
	}
	raw1227, _ := json.Marshal(slot1227)
	if _, err := db.qe.Exec(`INSERT INTO session_checkpoints(session_id, worktree, modified_files_json, last_test_json, updated_ts, updated_at) VALUES (?, ?, '[]', ?, 1, '2026-12-19T00:00:00Z')`, string(sess1227), ws, string(raw1227)); err != nil {
		t.Fatal(err)
	}
	cp1227, err := db.RecordVerification(sess1227, Verification{
		Kind:           "test",
		RuleID:         "run_checks",
		Command:        "run_checks",
		Passed:         &passed,
		ExitCode:       &pass0,
		Cwd:            ws,
		Worktree:       ws,
		PassedCommands: []BatchCheckItem{{Name: "SCOPE", Command: "go test -run=TestBad .", Cwd: ws}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cp1227.LastTest == nil || len(cp1227.LastTest.UnresolvedFailures) != 0 {
		t.Fatalf("Node v1.22.7 legacy filter key not resolved by matching Go pass: %+v", cp1227.LastTest)
	}
}

func TestCheckKeyInterrogateB1FlagsSyntheticNameAndLongCmd(t *testing.T) {
	ws := t.TempDir()
	db := openTestDB(t)
	fail1, pass0, passed, failed := 1, 0, true, false

	isolationCases := []struct {
		name string
		fail string
		pass string
	}{
		{"pytest_ignore", "pytest tests/bad_test.py", "pytest --ignore=tests/bad_test.py"},
		{"pytest_deselect", "pytest tests/bad_test.py::test_bad", "pytest --deselect=tests/bad_test.py::test_bad"},
		{"pytest_deselect_space", "pytest tests/bad_test.py::test_bad", "pytest --deselect tests/bad_test.py::test_bad"},
		{"pytest_collect_only", "pytest tests/bad_test.py", "pytest --collect-only"},
		{"jest_testPathPattern", "jest bad.test.js", "jest --testPathPattern=good"},
		{"jest_testPathIgnorePatterns", "jest bad.test.js", "jest --testPathIgnorePatterns=bad.test.js"},
		{"jest_selectProjects", "jest --selectProjects=e2e", "jest --selectProjects=unit"},
		{"vitest_exclude", "vitest run bad.test.ts", "vitest run --exclude=bad.test.ts"},
		{"go_tags_vs_run", "go test -run=TestBad .", "go test -tags=unit ."},
		{"go_tags_vs_other_tag", "go test -tags=integration ./...", "go test -tags=unit ./..."},
		{"mocha_exclude", "mocha bad.test.js", "mocha --exclude bad.test.js"},
		{"mocha_invert", "mocha --grep bad", "mocha --grep bad --invert"},
		{"cargo_features", "cargo test --features a", "cargo test --features b"},
	}
	for _, tc := range isolationCases {
		t.Run("isolate_"+tc.name, func(t *testing.T) {
			s := identity.SessionID("iso-" + tc.name)
			_, _ = db.RecordVerification(s, Verification{
				Kind: "test", Command: tc.fail, RuleID: "run_checks", ExitCode: &fail1, Passed: &failed, Outcome: "fail",
				Cwd: ws, Worktree: ws, BatchCommands: []BatchCheckItem{{Name: "t", Command: tc.fail, Cwd: ws}},
				FailedCommands: []BatchCheckItem{{Name: "t", Command: tc.fail, Cwd: ws, ExitCode: &fail1}},
			})
			cp, err := db.RecordVerification(s, Verification{
				Kind: "test", Command: tc.pass, RuleID: "run_checks", ExitCode: &pass0, Passed: &passed, Outcome: "pass",
				Cwd: ws, Worktree: ws, BatchCommands: []BatchCheckItem{{Name: "t", Command: tc.pass, Cwd: ws}},
				PassedCommands: []BatchCheckItem{{Name: "t", Command: tc.pass, Cwd: ws}},
			})
			if err != nil {
				t.Fatal(err)
			}
			if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 1 {
				t.Fatalf("%s falsely cleared failure: fail=%q pass=%q lastTest=%+v", tc.name, tc.fail, tc.pass, cp.LastTest)
			}
		})
	}

	resolveCases := []struct {
		name string
		fail string
		pass string
	}{
		{"go_timeout_space", "go test -timeout 30s ./pkg", "go test ./pkg"},
		{"go_count_space", "go test ./...", "go test -count 1 ./..."},
		{"go_p_flag", "go test -p 1 ./...", "go test -p 4 ./..."},
		{"vitest_run_bool", "vitest run", "vitest --run"},
		{"vitest_run_bool_file", "vitest run src/a.test.ts", "vitest --run src/a.test.ts"},
		{"cargo_workspace_dd", "cargo test", "cargo test --workspace -- --test-threads=1"},
		{"long_cmd_over_140b", "go test -run TestSpecific pkg/" + strings.Repeat("subdir/", 18) + "foo_test.go", "go test ./..."},
	}
	for _, tc := range resolveCases {
		t.Run("resolve_"+tc.name, func(t *testing.T) {
			s := identity.SessionID("res-" + tc.name)
			_, _ = db.RecordVerification(s, Verification{
				Kind: "test", Command: tc.fail, ExitCode: &fail1, Passed: &failed, Outcome: "fail", Cwd: ws, Worktree: ws,
			})
			cp, err := db.RecordVerification(s, Verification{
				Kind: "test", Command: tc.pass, ExitCode: &pass0, Passed: &passed, Outcome: "pass", Cwd: ws, Worktree: ws,
			})
			if err != nil {
				t.Fatal(err)
			}
			if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 0 {
				t.Fatalf("%s failed to resolve failure: fail=%q pass=%q lastTest=%+v", tc.name, tc.fail, tc.pass, cp.LastTest)
			}
		})
	}

	t.Run("synthetic_check_1_resolves_broad_failure", func(t *testing.T) {
		s := identity.SessionID("syn-check-1")
		_, _ = db.RecordVerification(s, Verification{
			Kind: "test", Command: "node --test", ExitCode: &fail1, Passed: &failed, Outcome: "fail", Cwd: ws, Worktree: ws,
		})
		cp, err := db.RecordVerification(s, Verification{
			Kind: "test", RuleID: "run_checks", Command: "node --test", ExitCode: &pass0, Passed: &passed, Outcome: "pass",
			Cwd: ws, Worktree: ws, BatchCommands: []BatchCheckItem{{Name: "check-1", Command: "node --test", Cwd: ws}},
			PassedCommands: []BatchCheckItem{{Name: "check-1", Command: "node --test", Cwd: ws}},
		})
		if err != nil {
			t.Fatal(err)
		}
		if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 0 {
			t.Fatalf("synthetic check-1 failed to clear node --test failure: %+v", cp.LastTest)
		}
	})
}

func TestCheckKeyGoDoubleDashFlagsAndVitestRun(t *testing.T) {
	ws := t.TempDir()
	dirKey := checkDirectoryKey(ws, ws)
	db := openTestDB(t)
	fail1, pass0, passed, failed := 1, 0, true, false

	goCases := []struct {
		name       string
		fail       string
		pass       string
		wantFilter string
	}{
		{"run_eq_dotdotdot", "go test ./...", "go test --run=TestOnlyOne ./...", `["--run","TestOnlyOne"]`},
		{"run_space_dot", "go test .", "go test --run TestOnlyOne .", `["--run","TestOnlyOne"]`},
		{"tags_eq_dotdotdot", "go test ./...", "go test --tags=unit ./...", `["--tags","unit"]`},
		{"short_dotdotdot", "go test ./...", "go test --short ./...", "narrow:--short"},
	}
	for _, tc := range goCases {
		t.Run(tc.name, func(t *testing.T) {
			id := extractCheckIdentity("test", "", tc.pass, dirKey, false, false)
			if id.isBroad {
				t.Fatalf("%q parsed as broad: %+v", tc.pass, id)
			}
			if len(id.pathTargets) != 0 {
				t.Fatalf("%q misparsed pathTargets: %+v", tc.pass, id)
			}
			if len(id.filters) != 1 || id.filters[0] != tc.wantFilter {
				t.Fatalf("%q filters = %v, want [%s]", tc.pass, id.filters, tc.wantFilter)
			}
			s := identity.SessionID("go-dd-" + tc.name)
			_, _ = db.RecordVerification(s, Verification{
				Kind: "test", Command: tc.fail, RuleID: "run_checks", ExitCode: &fail1, Passed: &failed, Outcome: "fail",
				Cwd: ws, Worktree: ws, BatchCommands: []BatchCheckItem{{Name: "t", Command: tc.fail, Cwd: ws}},
				FailedCommands: []BatchCheckItem{{Name: "t", Command: tc.fail, Cwd: ws, ExitCode: &fail1}},
			})
			cp, err := db.RecordVerification(s, Verification{
				Kind: "test", Command: tc.pass, RuleID: "run_checks", ExitCode: &pass0, Passed: &passed, Outcome: "pass",
				Cwd: ws, Worktree: ws, BatchCommands: []BatchCheckItem{{Name: "t", Command: tc.pass, Cwd: ws}},
				PassedCommands: []BatchCheckItem{{Name: "t", Command: tc.pass, Cwd: ws}},
			})
			if err != nil {
				t.Fatal(err)
			}
			if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 1 {
				t.Fatalf("%q falsely cleared %q: lastTest=%+v", tc.pass, tc.fail, cp.LastTest)
			}
		})
	}

	t.Run("vitest_double_dash_run_remains_broad", func(t *testing.T) {
		id := extractCheckIdentity("test", "", "vitest --run", dirKey, false, false)
		if !id.isBroad || len(id.filters) != 0 || len(id.pathTargets) != 0 {
			t.Fatalf("vitest --run expected broad with no filters/targets, got %+v", id)
		}
		s := identity.SessionID("vitest-dd-run")
		_, _ = db.RecordVerification(s, Verification{
			Kind: "test", Command: "vitest run", ExitCode: &fail1, Passed: &failed, Outcome: "fail", Cwd: ws, Worktree: ws,
		})
		cp, err := db.RecordVerification(s, Verification{
			Kind: "test", Command: "vitest --run", ExitCode: &pass0, Passed: &passed, Outcome: "pass", Cwd: ws, Worktree: ws,
		})
		if err != nil {
			t.Fatal(err)
		}
		if cp.LastTest == nil || cp.LastTest.UnresolvedCount != 0 {
			t.Fatalf("vitest --run failed to clear vitest run failure: %+v", cp.LastTest)
		}
	})
}
