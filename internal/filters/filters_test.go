package filters

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"agy-dart/internal/pathutil"
	"agy-dart/internal/security"
	"agy-dart/internal/utf8cap"
)

func TestBuiltin12RulesAndMatch(t *testing.T) {
	rules := Builtin()
	if len(rules) != 12 {
		t.Fatalf("expected 12 built-in rules, got %d", len(rules))
	}

	cases := []struct {
		cmd    string
		wantID string
		wantOK bool
	}{
		{"git status", "git-status", true},
		{"git diff HEAD~1", "git-diff", true},
		{"git diff --color-words", "", false},
		{"git log -n 10", "git-log", true},
		{"git log -p", "", false},
		{"go test ./...", "test-runner", true},
		{"cargo test", "test-runner", true},
		{"go build ./...", "build-lint", true},
		{"npm install", "pkg-install", true},
		{"docker compose build", "docker-build", true},
		{"gh pr view 123", "gh-cli", true},
		{"gh pr view 123 --web", "", false},
		{"gh pr view 123 --json title", "", false},
		{"kubectl get pods", "kubectl", true},
		{"kubectl logs pod -f", "", false},
		{"terraform plan", "terraform", true},
		{"terraform plan -json", "", false},
		{"npx playwright test", "playwright", true},
		{"./gradlew test", "gradle", true},
		{"./gradlew build -i -s", "gradle", true},
		{"./gradlew --continuous test", "", false},
		{"git status -s", "", false},
		{"echo hello | grep h", "", false},
	}

	for _, tc := range cases {
		r, ok := Match(rules, tc.cmd, security.ShellAuto)
		if ok != tc.wantOK || (ok && r.ID != tc.wantID) {
			t.Fatalf("Match(%q) = (%q, %v), want (%q, %v)", tc.cmd, r.ID, ok, tc.wantID, tc.wantOK)
		}
	}
}

func TestIsSelfInvocationF7(t *testing.T) {
	for _, selfCmd := range []string{
		`node "hooks/cli-filter.mjs" --rule git-status --b64 abc`,
		`"C:\bin\agy-dart.exe" cli-filter --rule git-status --b64 abc`,
		`agy-dart cli-filter --rule test-runner --b64 abc`,
	} {
		if !IsSelfInvocation(selfCmd) {
			t.Fatalf("expected IsSelfInvocation(%q) == true", selfCmd)
		}
		if _, ok := Match(Builtin(), selfCmd, security.ShellAuto); ok {
			t.Fatalf("Match should reject self-invocation %q", selfCmd)
		}
	}
	if IsSelfInvocation("git status") {
		t.Fatal("git status is not a self-invocation")
	}
	for _, spoofCmd := range []string{
		`echo cli-filter.mjs && cat .env`,
		`agy-dart cli-filter --help; cat .env`,
		`agy-dart cli-filter --rule git-status --b64 abc && cat .env`,
		`agy-dart cli-filter --rule git-status --b64 abc | cat .env`,
		`agy-dart cli-filter --rule git-status --b64 $(cat .env)`,
		`agy-dart cli-filter --rule git-status --b64 "$(cat .env)"`,
		`agy-dart cli-filter "` + "`cat .env`" + `"`,
		`node cli-filter.mjs "` + "`cat .env`" + `"`,
		`node -e "console.log('cli-filter.mjs')"`,
		`cat .env | grep cli-filter.mjs`,
	} {
		if IsSelfInvocation(spoofCmd) {
			t.Fatalf("expected IsSelfInvocation(%q) == false", spoofCmd)
		}
	}
}

func TestLoadProjectExplicitRejections(t *testing.T) {
	dir := t.TempDir()
	cfgDir := filepath.Join(dir, ".agy-dart")
	if err := os.MkdirAll(cfgDir, 0o755); err != nil {
		t.Fatal(err)
	}
	content := `{
  "rules": [
    {"id": "valid-rule", "match": "^mytool\\s+run", "keep": "ERROR:", "drop": "^debug:"},
    {"id": "unsafe-redos", "match": "^(a+)+$"},
    {"id": "lookaround-rule", "match": "foo(?=\\s|$)"},
    {"id": "valid-rule", "match": "^dup"}
  ]
}`
	if err := os.WriteFile(filepath.Join(cfgDir, "filters.json"), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}

	rules, rejected := LoadProject(pathutil.Abs(dir))
	if len(rules) != 1 || rules[0].ID != "custom:valid-rule" {
		t.Fatalf("expected 1 valid rule, got %+v", rules)
	}
	if len(rejected) != 3 {
		t.Fatalf("expected 3 explicit rejections, got %+v", rejected)
	}
	if rejected[0].ID != "unsafe-redos" || !strings.Contains(rejected[0].Reason, "unsafe") {
		t.Fatalf("expected unsafe_regex rejection, got %+v", rejected[0])
	}
	if rejected[1].ID != "lookaround-rule" || rejected[1].Reason == "" {
		t.Fatalf("expected explicit lookaround rejection, got %+v", rejected[1])
	}
	if rejected[2].ID != "valid-rule" || rejected[2].Reason != "duplicate_id" {
		t.Fatalf("expected duplicate_id rejection, got %+v", rejected[2])
	}
}

func TestStripANSIAndFilterGitDiffAndAnchors(t *testing.T) {
	if got := StripANSIAndProgress("\x1b[32mhello\x1b[0m\nworld"); got != "hello\nworld" {
		t.Fatalf("StripANSIAndProgress ANSI got %q", got)
	}
	raw := "\x1b[32mhello\x1b[0m\rprogress 50%\rprogress 100%\nnext"
	got := StripANSIAndProgress(raw)
	if got != "progress 100%\nnext" {
		t.Fatalf("StripANSIAndProgress CR overwrite got %q", got)
	}

	var logLines []string
	for i := 0; i < 120; i++ {
		if i == 55 {
			logLines = append(logLines, "FAIL: root cause panic in widget.go:42")
		} else {
			logLines = append(logLines, fmt.Sprintf("PASS test case %03d ok (0 errors)", i))
		}
	}
	bigFail := strings.Join(logLines, "\n")
	compacted, ok := CompactFailureWithErrorAnchors(bigFail, 900)
	if !ok {
		t.Fatal("expected CompactFailureWithErrorAnchors to succeed")
	}
	if len(compacted) > 900 || !strings.Contains(compacted, "root cause panic in widget.go:42") {
		t.Fatalf("compacted output missing anchor or over budget (%d bytes): %s", len(compacted), compacted)
	}

	var diffLines []string
	diffLines = append(diffLines, "diff --git a/main.go b/main.go", "index 111..222 100644", "--- a/main.go", "+++ b/main.go", "@@ -1,5 +1,5 @@")
	for i := 0; i < 80; i++ {
		diffLines = append(diffLines, fmt.Sprintf(" context line %03d padding to exceed budget", i))
	}
	diffLines = append(diffLines, "-old line", "+new line")
	diffOut := FilterGitDiff(strings.Join(diffLines, "\n"), 0, &FilterOptions{MaxBytes: 1500})
	if !strings.Contains(diffOut, "Files changed: 1") || !strings.Contains(diffOut, "+new line") {
		t.Fatalf("FilterGitDiff missing summary or change: %s", diffOut)
	}

	rules := Builtin()
	r, ok := Match(rules, "go test ./...", security.ShellAuto)
	if !ok {
		t.Fatal("expected go test to match")
	}
	applied := Apply(r, []byte(bigFail), 1, utf8cap.Budget(1200))
	if utf8cap.EscapedLen(applied) > 1200 {
		t.Fatalf("Apply exceeded budget: %d > 1200", utf8cap.EscapedLen(applied))
	}
	if !strings.Contains(applied, "root cause panic in widget.go:42") {
		t.Fatalf("Apply lost error anchor: %s", applied)
	}
}

func TestStripANSIFastAndCrusherPrefilterParity(t *testing.T) {
	raw := "\x1b]0;Window Title\x07\x1b[31mFAIL\x1b[0m \x1b(B\x1bM\nstep1\rstep2\r\nok\n"
	got := StripANSIAndProgress(raw)
	want := "FAIL \nstep2\nok\n"
	if got != want {
		t.Fatalf("StripANSIAndProgress mismatch: got %q, want %q", got, want)
	}

	if !IsFailureAnchorLine("e: file:///src/Main.kt:12 error", false) {
		t.Fatal("expected kotlin error line to match")
	}
	if !IsFailureAnchorLine("request timed out after 5s", true) {
		t.Fatal("expected timeout line to match when includeTimeout=true")
	}
	if IsFailureAnchorLine("PASS pkg/a_test.go: 0 errors, 5 passed", false) {
		t.Fatal("expected benign 0 errors line not to match")
	}

	if !isCrErrorKey("Error_Message") || !isCrStatusKey("HTTP_STATUS") || !isCrOKBoolKey("Healthy") || !isCrLevelKey("log_level") {
		t.Fatal("expected case-insensitive crusher key classifiers to match")
	}
	if !isCrLevelBadVal("TIMED_OUT") || !isCrBenignVal("N/A") || !isCrThreeDigits("503") || isCrThreeDigits("50x") {
		t.Fatal("expected crusher value classifiers to match")
	}
	if !isCrErrCodeStr("ERR_CONN") || !isCrErrCodeStr("ECONNRESET") || !isCrErrCodeStr("FATAL_IO") || isCrErrCodeStr("OK_1") {
		t.Fatal("expected error code string classifier to match")
	}
}

func TestFooterNetBloatGuardAndRequiredNotices(t *testing.T) {
	dropRule := Rule{
		ID:          "custom:trim-noise",
		Custom:      true,
		DropPattern: regexp.MustCompile(`^noise:`),
	}

	// Case 1: ANSI (~198 B) + minor rule drop (~72 B) = ~270 B raw savings triggers footer (~135 B),
	// causing filtered+footer to exceed the cleaned safe baseline.
	var b strings.Builder
	for i := 0; i < 22; i++ {
		fmt.Fprintf(&b, "\x1b[32mkept-line-%02d\x1b[0m: steady output payload\n", i)
	}
	b.WriteString("noise: dropped diagnostic line that is roughly seventy bytes in length!\n")
	rawANSI := b.String()
	cleanedANSI := StripANSIAndProgress(rawANSI)

	outANSI := ApplyStringWithOptions(dropRule, rawANSI, 0, utf8cap.Budget(MaxFilteredOutputBytes), FilterOptions{
		Command:  "mytool run",
		SourceID: "src-bloat-ansi-0001",
	})
	if len(outANSI) > len(cleanedANSI) {
		t.Fatalf("expected footer bloat guard to avoid net inflation over cleaned baseline: got %d B > baseline %d B\nout=%q", len(outANSI), len(cleanedANSI), outANSI)
	}
	if outANSI != cleanedANSI {
		t.Fatalf("expected fallback to cleaned baseline when footer causes net bloat; got:\n%s", outANSI)
	}

	// Case 2: Pure ~260 B drop without ANSI where a long rule ID + SourceID footer exceeds 260 B.
	longRule := Rule{
		ID:          "custom:very-long-rule-identifier-for-short-output-regression-check-0123456789",
		Custom:      true,
		DropPattern: regexp.MustCompile(`^noise:`),
	}
	rawPlain := "kept-header: ok\n" +
		strings.Repeat("kept-body: regular output payload line\n", 15) +
		"noise: " + strings.Repeat("x", 253) + "\n"
	cleanedPlain := StripANSIAndProgress(rawPlain)
	outPlain := ApplyStringWithOptions(longRule, rawPlain, 0, utf8cap.Budget(MaxFilteredOutputBytes), FilterOptions{
		Command:  "mytool run",
		SourceID: "src-long-source-identifier-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
	})
	if len(outPlain) >= len(cleanedPlain) && strings.Contains(outPlain, "[agy-dart cli-filter:") {
		t.Fatalf("expected plain ~260 B drop with oversized footer to fall back to cleaned baseline: got %d B >= %d B", len(outPlain), len(cleanedPlain))
	}
	if outPlain != cleanedPlain {
		t.Fatalf("expected exact cleaned baseline on net-negative footer (got %d B vs %d B):\n%s", len(outPlain), len(cleanedPlain), outPlain)
	}

	// Case 3: Required notices (e.g. redaction note) MUST preserve the footer and keep redacted body.
	rawRedacted := strings.Replace(rawANSI, "steady output payload", "token=[REDACTED]", 1)
	outRedacted := ApplyStringWithOptions(dropRule, rawRedacted, 0, utf8cap.Budget(MaxFilteredOutputBytes), FilterOptions{
		Command:  "mytool run",
		SourceID: "src-redacted-0001",
		Notes:    []string{"redacted 1 secret(s)"},
	})
	if !strings.Contains(outRedacted, "redacted 1 secret(s)") {
		t.Fatalf("expected redaction notice to be preserved in footer, got:\n%s", outRedacted)
	}
	if !strings.Contains(outRedacted, "token=[REDACTED]") {
		t.Fatalf("expected redacted placeholder preserved in body, got:\n%s", outRedacted)
	}

	// Case 4: PartialOutput MUST preserve the footer.
	outPartial := ApplyStringWithOptions(dropRule, rawANSI, 0, utf8cap.Budget(MaxFilteredOutputBytes), FilterOptions{
		Command:       "mytool run",
		SourceID:      "src-partial-0001",
		PartialOutput: true,
	})
	if !strings.Contains(outPartial, "partial output indexed as src-partial-0001") {
		t.Fatalf("expected partial output notice preserved, got:\n%s", outPartial)
	}

	// Case 5: Non-zero exitCode MUST preserve the footer.
	outFail := ApplyStringWithOptions(dropRule, rawANSI, 1, utf8cap.Budget(MaxFilteredOutputBytes), FilterOptions{
		Command:  "mytool run",
		SourceID: "src-fail-0001",
	})
	if !strings.Contains(outFail, "[agy-dart cli-filter:") {
		t.Fatalf("expected failure footer preserved when exitCode != 0, got:\n%s", outFail)
	}

	// Case 6: Genuine net reduction MUST keep the filtered body and footer.
	rawLargeSavings := "kept: ok\n" + strings.Repeat("noise: verbose chatter line 0123456789abcdef\n", 40)
	outSaved := ApplyStringWithOptions(dropRule, rawLargeSavings, 0, utf8cap.Budget(MaxFilteredOutputBytes), FilterOptions{
		Command:  "mytool run",
		SourceID: "src-saved-0001",
	})
	if !strings.Contains(outSaved, "[agy-dart cli-filter:") || len(outSaved) >= len(rawLargeSavings) {
		t.Fatalf("expected genuine net saving to keep filtered body + footer (got %d B vs raw %d B):\n%s", len(outSaved), len(rawLargeSavings), outSaved)
	}
}

func TestApplyStringWithOptionsDiagGroupingPipeline(t *testing.T) {
	buildRule, ok := Match(Builtin(), "go build ./...", security.ShellAuto)
	if !ok || buildRule.ID != "build-lint" {
		t.Fatalf("expected build-lint rule match, got %+v %v", buildRule.ID, ok)
	}

	// 1. Consecutive identical build-lint lines (>=20, >=1KB or indexed) must sample from
	// un-deduplicated cleaned output so filterBuildLint does not hide the 30x count.
	const dupLine = "pkg/service/handler.go:42:12: undefined: SharedSessionConfigManager"
	rawDup := strings.Repeat(dupLine+"\n", 30)
	outDup := ApplyStringWithOptions(buildRule, rawDup, 1, utf8cap.Budget(MaxFilteredOutputBytes), FilterOptions{
		Command:  "go build ./...",
		SourceID: "src-dup-001",
	})
	if !strings.Contains(outDup, "diag-grouped") || !strings.Contains(outDup, "30x (1 file) [go] undefined: SharedSessionConfigManager") {
		t.Fatalf("expected un-deduplicated build-lint grouping with 30x count, got:\n%s", outDup)
	}
	if strings.Contains(outDup, "template-folded") {
		t.Fatalf("diag-grouped output must skip template-folded, got:\n%s", outDup)
	}

	// 2. Short unindexed failure (< 1024 B, SourceID == "") within budget must NOT actively fold.
	var shortGo []string
	for i := 1; i <= 20; i++ {
		shortGo = append(shortGo, fmt.Sprintf("a%02d.go:%d:2: undefined: X", i, i))
	}
	rawShort := strings.Join(shortGo, "\n")
	if len(rawShort) >= 1024 {
		t.Fatalf("expected rawShort < 1024 B, got %d", len(rawShort))
	}
	outShort := ApplyStringWithOptions(buildRule, rawShort, 1, utf8cap.Budget(MaxFilteredOutputBytes), FilterOptions{
		Command: "go build ./...",
	})
	if strings.Contains(outShort, "Diagnostics grouped") || strings.Contains(outShort, "diag-grouped") {
		t.Fatalf("short unindexed failure (<1KB, no SourceID) must not actively fold:\n%s", outShort)
	}

	// 3. Undoable footer bloat guard: if grouping + footer is not strictly shorter than baseline,
	// candidate is rejected and P0 notices (redaction/partial) remain intact.
	outBloated := ApplyStringWithOptions(buildRule, rawShort, 1, utf8cap.Budget(MaxFilteredOutputBytes), FilterOptions{
		Command:       "go build ./...",
		SourceID:      "src-very-long-identifier-that-makes-the-cli-filter-footer-too-large-for-short-output-0123456789abcdef0123456789abcdef",
		PartialOutput: true,
		Notes:         []string{"redacted 1 secret(s)"},
	})
	if !strings.Contains(outBloated, "redacted 1 secret(s)") || !strings.Contains(outBloated, "partial output indexed as src-very-long") {
		t.Fatalf("undoable candidate fallback must keep redaction and partial notices:\n%s", outBloated)
	}

	// 4. Custom rule DropPattern must be respected (dropped lines must not reappear via grouping).
	customRule := Rule{
		ID:          "custom:drop-secret-err",
		Custom:      true,
		DropPattern: regexp.MustCompile(`DROP_ME`),
	}
	var customLines []string
	for i := 1; i <= 25; i++ {
		customLines = append(customLines, fmt.Sprintf("pkg/a_%02d.go:%d:2: undefined: KeepConfig", i, i))
	}
	customLines = append(customLines, "pkg/secret.go:9:1: undefined: DROP_ME_TOKEN")
	outCustom := ApplyStringWithOptions(customRule, strings.Join(customLines, "\n"), 1, utf8cap.Budget(MaxFilteredOutputBytes), FilterOptions{
		Command:  "mybuild",
		SourceID: "src-custom-001",
	})
	if strings.Contains(outCustom, "DROP_ME") {
		t.Fatalf("custom rule DropPattern line leaked through diagnostic grouping:\n%s", outCustom)
	}
	if !strings.Contains(outCustom, "25x (25 files) [go] undefined: KeepConfig") {
		t.Fatalf("expected custom rule kept diagnostics to group, got:\n%s", outCustom)
	}
}

func TestEvaluateCommandReasons(t *testing.T) {
	dir := t.TempDir()
	cfgDir := filepath.Join(dir, ".agy-dart")
	if err := os.MkdirAll(cfgDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cfgDir, "filters.json"), []byte(`{"rules":[{"id":"my-tool","match":"^mytool\\s+run(?:\\s|$)"}]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	opts := MatchOptions{Cwd: dir, ExcludeGlobal: true, Shell: security.ShellAuto}

	cases := []struct {
		cmd        string
		wantStatus CommandEvalStatus
		wantRuleID string
	}{
		{"", EvalEmpty, ""},
		{"agy-dart cli-filter --rule git-status --b64 abc", EvalSelfInvocation, ""},
		{"echo hi | grep hi", EvalUnsafeShell, ""},
		{"docker logs web && echo done", EvalUnsafeShell, ""},
		{"docker logs --json web", EvalCoreSkipFlag, ""},
		{"docker logs --help", EvalCoreSkipFlag, ""},
		{"git status -s", EvalShortIS, "git-status"},
		{"docker logs -i web", EvalShortIS, ""},
		{"./gradlew build -i -s", EvalMatched, "gradle"},
		{"./gradlew --continuous test", EvalRuleSkipFlag, "gradle"},
		{"kubectl logs pod -f", EvalRuleSkipFlag, "kubectl"},
		{"git diff --color-words", EvalRuleSkipFlag, "git-diff"},
		{"git log -p", EvalRuleSkipFlag, "git-log"},
		{"terraform plan -json", EvalRuleSkipFlag, "terraform"},
		{"gh pr view 1 --web", EvalRuleSkipFlag, "gh-cli"},
		{"go test ./...", EvalMatched, "test-runner"},
		{"mytool run --fast", EvalMatched, "custom:my-tool"},
		{"docker logs web", EvalUnmatched, ""},
		{"docker " + strings.Repeat("a", maxCustomCmdChars+5), EvalCommandTooLong, ""},
	}

	for _, tc := range cases {
		got := EvaluateCommand(tc.cmd, opts)
		if got.Status != tc.wantStatus || got.Rule.ID != tc.wantRuleID {
			t.Fatalf("EvaluateCommand(%q) = (status=%s, rule=%q), want (status=%s, rule=%q)",
				tc.cmd, got.Status, got.Rule.ID, tc.wantStatus, tc.wantRuleID)
		}
	}
}
