package store

import (
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
)

func TestCheckIdentityDartSuiteNoPipeAndBatchResolution(t *testing.T) {
	db := openTestDB(t)
	sess := identity.SessionID("sess-checkid-v1222")

	// 1. No-pipe fast path preserves quoted pipes and long args
	longArg := strings.Repeat("路径", 400)
	plain := `echo "` + longArg + `"`
	quotedPipe := `echo "` + longArg + `|npm test"`
	if got := firstPipeStageFast("  " + plain + "  "); got != plain {
		t.Fatalf("no-pipe fast path altered plain command")
	}
	if got := firstPipeStageFast(quotedPipe); got != quotedPipe {
		t.Fatalf("quoted pipe should not split: got %q", got)
	}
	if got := firstPipeStageFast(quotedPipe + " | rg ok"); got != quotedPipe {
		t.Fatalf("unquoted pipe split mismatch: got %q", got)
	}

	// 2. Dart/Flutter suite targets & cross-package isolation
	dartTestA := ExtractCheckIdentity("test", "dart", "dart test test/a_test.dart")
	dartTestAll := ExtractCheckIdentity("test", "dart", "dart test")
	dartFiltered := ExtractCheckIdentity("test", "dart", "dart test --name foo")
	if !strings.Contains(dartTestA.CheckKey, ":dart:suite:test/a_test.dart") {
		t.Fatalf("unexpected dart target key: %s", dartTestA.CheckKey)
	}
	if !strings.Contains(dartTestAll.CheckKey, ":dart:suite:test") {
		t.Fatalf("unexpected dart default suite key: %s", dartTestAll.CheckKey)
	}
	if !doesPassResolveFailureEnhanced(dartTestAll, dartTestA) {
		t.Fatalf("broad `dart test` should resolve `dart test test/a_test.dart`")
	}
	if doesPassResolveFailureEnhanced(dartFiltered, dartTestA) {
		t.Fatalf("filtered `dart test --name foo` must NOT resolve `dart test test/a_test.dart`")
	}

	// 3. Unfamiliar check (`company-ci run`) survives unrelated `npm test` pass
	failCode := 1
	passedFalse := false
	passedTrue := true
	zero := 0
	if _, err := db.RecordVerification(sess, Verification{
		Kind:           "test",
		Name:           "unit-test",
		Command:        "company-ci run",
		ExitCode:       &failCode,
		Passed:         &passedFalse,
		Summary:        "1 failed",
		FailureExcerpt: "failed",
	}); err != nil {
		t.Fatal(err)
	}
	cp, err := db.RecordVerification(sess, Verification{
		Kind:     "test",
		RuleID:   "test-runner",
		Command:  "npm test",
		ExitCode: &zero,
		Passed:   &passedTrue,
		Summary:  "OK",
	})
	if err != nil {
		t.Fatal(err)
	}
	if cp.LastTest == nil || len(cp.LastTest.UnresolvedFailures) != 1 || cp.LastTest.UnresolvedFailures[0].Command != "company-ci run" {
		t.Fatalf("unfamiliar check must survive unrelated npm test pass, got %+v", cp.LastTest)
	}

	// 4. Ad-hoc probe cleared by broad suite pass
	sessProbe := identity.SessionID("sess-probe")
	if _, err := db.RecordVerification(sessProbe, Verification{
		Kind:           "test",
		RuleID:         "run_checks",
		Command:        "cli-validate-name test-a",
		Name:           "neg-probe",
		ExitCode:       &failCode,
		Passed:         &passedFalse,
		Summary:        "Checks: 0/1 passed, 1 failed",
		FailedCommands: []BatchCheckItem{{Name: "neg-probe", Command: "cli-validate-name test-a"}},
	}); err != nil {
		t.Fatal(err)
	}
	cpProbe, err := db.RecordVerification(sessProbe, Verification{
		Kind:     "test",
		Command:  "npm test",
		ExitCode: &zero,
		Passed:   &passedTrue,
		Summary:  "OK",
	})
	if err != nil {
		t.Fatal(err)
	}
	if cpProbe.LastTest != nil && len(cpProbe.LastTest.UnresolvedFailures) > 0 {
		t.Fatalf("ad-hoc neg-probe should be cleared by broad npm test pass, got %+v", cpProbe.LastTest.UnresolvedFailures)
	}

	// 5. Clipped long command (>140B) must NOT be resolved by clipped prefix command
	sessLong := identity.SessionID("sess-long-cmd")
	fullCmd := "node --test tests/" + strings.Repeat("p", 160) + "/payment.test.mjs"
	clippedCmd := fullCmd[:140]
	if _, err := db.RecordVerification(sessLong, Verification{
		Kind:           "test",
		RuleID:         "run_checks",
		Command:        fullCmd,
		ExitCode:       &failCode,
		Passed:         &passedFalse,
		Summary:        "Checks: 0/1 passed, 1 failed",
		BatchCommands:  []BatchCheckItem{{Name: "unit", Command: fullCmd}},
		FailedCommands: []BatchCheckItem{{Name: "unit", Command: fullCmd}},
	}); err != nil {
		t.Fatal(err)
	}
	cpClip, err := db.RecordVerification(sessLong, Verification{
		Kind:           "test",
		RuleID:         "run_checks",
		Command:        clippedCmd,
		ExitCode:       &zero,
		Passed:         &passedTrue,
		Summary:        "Checks: 1/1 passed",
		BatchCommands:  []BatchCheckItem{{Name: "unit", Command: clippedCmd}},
		PassedCommands: []BatchCheckItem{{Name: "unit", Command: clippedCmd}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cpClip.LastTest == nil || len(cpClip.LastTest.UnresolvedFailures) != 1 {
		t.Fatalf("clipped prefix command must NOT resolve full target failure: %+v", cpClip.LastTest)
	}
	cpFull, err := db.RecordVerification(sessLong, Verification{
		Kind:           "test",
		RuleID:         "run_checks",
		Command:        fullCmd,
		ExitCode:       &zero,
		Passed:         &passedTrue,
		Summary:        "Checks: 1/1 passed",
		BatchCommands:  []BatchCheckItem{{Name: "unit", Command: fullCmd}},
		PassedCommands: []BatchCheckItem{{Name: "unit", Command: fullCmd}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cpFull.LastTest == nil || len(cpFull.LastTest.UnresolvedFailures) != 0 {
		t.Fatalf("exact full target command must resolve failure: %+v", cpFull.LastTest.UnresolvedFailures)
	}

	// 6. Missing-details batch failure cannot be resolved by an equal-size batch with different target
	sessMiss := identity.SessionID("sess-missing")
	known := []BatchCheckItem{{Name: "payments", Command: "node --test tests/payment.test.mjs"}}
	different := []BatchCheckItem{
		{Name: "payments", Command: "node --test tests/payment.test.mjs"},
		{Name: "orders", Command: "node --test tests/orders.test.mjs"},
	}
	if _, err := db.RecordVerification(sessMiss, Verification{
		Kind:                "test",
		RuleID:              "run_checks",
		Command:             "Checks: 0/2 passed, 2 failed",
		ExitCode:            &failCode,
		Passed:              &passedFalse,
		Summary:             "Checks: 0/2 passed, 2 failed",
		MissingDetails:      true,
		MissingFailureCount: 2,
		BatchTotalCount:     2,
		BatchCommands:       known,
	}); err != nil {
		t.Fatal(err)
	}
	cpMiss, err := db.RecordVerification(sessMiss, Verification{
		Kind:            "test",
		RuleID:          "run_checks",
		Command:         "Checks: 2/2 passed",
		ExitCode:        &zero,
		Passed:          &passedTrue,
		Summary:         "Checks: 2/2 passed",
		BatchTotalCount: 2,
		BatchCommands:   different,
		PassedCommands:  different,
	})
	if err != nil {
		t.Fatal(err)
	}
	if cpMiss.LastTest == nil || len(cpMiss.LastTest.UnresolvedFailures) != 1 || !cpMiss.LastTest.UnresolvedFailures[0].MissingDetails {
		t.Fatalf("equal-size batch with unknown target must NOT resolve missingDetails failure: %+v", cpMiss.LastTest)
	}
	_ = filepath.Base(t.TempDir())
	_ = pathutil.Abs("")
}
