package filters

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"agy-dart/internal/utf8cap"
)

func TestPartialOutputHintsSurviveShortSuccessAndJSON(t *testing.T) {
	for _, id := range []string{"test-runner", "build-lint", "generic"} {
		for _, raw := range []string{"ok\n", "[" + strings.Repeat(`{"k":42},`, 2000) + "{}]"} {
			out := ApplyStringWithOptions(Rule{ID: id}, raw, 0, 3000, FilterOptions{SourceID: "src-42", PartialOutput: true})
			if !strings.Contains(out, "partial output indexed as src-42") || strings.Contains(out, "Full raw") || strings.Contains(out, "full output indexed") {
				t.Errorf("%s (%d B) misleading index hint: %s", id, len(raw), out[:min(400, len(out))])
			}
		}
	}
}

func TestPartialOutputOptionAndGradleCap(t *testing.T) {
	raw := "full output indexed as literal-in-body\n" + strings.Repeat("error line detail\n", 120)
	out := ApplyWithOptions(Rule{ID: "generic"}, []byte(raw), 1, utf8cap.Budget(1200), FilterOptions{
		Command:       "cmd",
		SourceID:      "src-42",
		PartialOutput: true,
	})
	if !strings.Contains(out, "partial output indexed as src-42") {
		t.Fatalf("expected partial output hint, got:\n%s", out)
	}
	if strings.Contains(raw, "full output indexed as literal-in-body") && strings.Contains(out, "partial output indexed as literal-in-body") {
		t.Fatalf("body literal should not be rewritten:\n%s", out)
	}

	var b strings.Builder
	b.WriteString("FAILURE: Build failed with an exception.\n")
	for i := 0; i < 400; i++ {
		b.WriteString("at com.example.UserCode.run(UserCode.java:10)\n")
	}
	capped := filterGradle(b.String(), 1, &FilterOptions{MaxBytes: 600, Command: "./gradlew test"})
	if len(capped) > 600 {
		t.Fatalf("expected filterGradle failure output capped <= 600 bytes, got %d", len(capped))
	}
	if got := StripGradleCommandPrefix("./gradlew test"); got != "test" {
		t.Fatalf("StripGradleCommandPrefix = %q, want %q", got, "test")
	}
}

func TestParseFilterFileReportsStatError(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink loop test skipped on windows")
	}
	dir := t.TempDir()
	loop := filepath.Join(dir, "filters.json")
	if err := os.Symlink(loop, loop); err != nil {
		t.Skipf("symlink creation not permitted: %v", err)
	}
	parsed := parseFilterFile(loop)
	if parsed.fileErr != "stat_error" {
		t.Fatalf("expected stat_error for symlink loop, got %+v", parsed)
	}
}
