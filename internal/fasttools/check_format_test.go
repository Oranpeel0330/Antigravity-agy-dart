package fasttools

import (
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"

	"agy-dart/internal/utf8cap"
)

func TestFormatGenericPassingOutputShortVerbatimAndDecisions(t *testing.T) {
	// Short output is preserved verbatim.
	short := "status: ok\napproved: true\n"
	if got := formatGenericPassingOutput(short, 400, 400); got != short {
		t.Fatalf("short receipt should be verbatim, got %q", got)
	}

	// Oversized output emits omission notice and preserves conflicting EN & ZH decision lines in original order.
	var lines []string
	lines = append(lines, "header: rollout-check start")
	lines = append(lines, "deploy: denied (early security freeze)")
	for i := 0; i < 40; i++ {
		lines = append(lines, fmt.Sprintf("progress=%d verbose filler line with lots of padding characters to force compaction", i))
	}
	lines = append(lines, "禁止上线: 存在未修复高危漏洞")
	for i := 40; i < 80; i++ {
		lines = append(lines, fmt.Sprintf("step=%d more filler text with padding characters to overflow budget", i))
	}
	lines = append(lines, "deploy: approved (override check)")
	lines = append(lines, "allowed: false")
	lines = append(lines, "allowed: true")
	lines = append(lines, "summary: completed")

	raw := strings.Join(lines, "\n")
	out := formatGenericPassingOutput(raw, 420, 420)
	if utf8cap.EscapedLen(out) > 420 || utf8.RuneCountInString(out) > 420 {
		t.Fatalf("exceeded budget: escaped=%d runes=%d\n%s", utf8cap.EscapedLen(out), utf8.RuneCountInString(out), out)
	}
	if !strings.Contains(out, "[output omitted, run_checks outputMode=full if safe]") {
		t.Fatalf("expected omission notice, got:\n%s", out)
	}
	if !strings.Contains(out, "deploy: denied") || !strings.Contains(out, "deploy: approved") {
		t.Fatalf("expected both sides of conflicting deploy decision preserved:\n%s", out)
	}
	if !strings.Contains(out, "禁止上线") {
		t.Fatalf("expected ZH rollout decision preserved:\n%s", out)
	}
	idxDenied := strings.Index(out, "deploy: denied")
	idxZH := strings.Index(out, "禁止上线")
	idxApproved := strings.Index(out, "deploy: approved")
	if !(idxDenied < idxZH && idxZH < idxApproved) {
		t.Fatalf("expected original order preserved (denied=%d, zh=%d, approved=%d):\n%s", idxDenied, idxZH, idxApproved, out)
	}
}

func TestFitCompactFailurePreservesRealFailureOverTapDirectiveFlood(t *testing.T) {
	var lines []string
	lines = append(lines, "TAP version 13")
	for i := 1; i <= 40; i++ {
		lines = append(lines, fmt.Sprintf("ok %d - skipped test %02d # SKIP environment missing credentials", i, i))
		lines = append(lines, "  ---", "  duration_ms: 0.2", "  ...")
	}
	lines = append(lines,
		"not ok 41 - real payment failure",
		"  ---",
		"  error: 'AssertionError: expected 200 got 500 in charge.go:88'",
		"  ...",
	)
	for i := 42; i <= 70; i++ {
		lines = append(lines, fmt.Sprintf("not ok %d - todo case %02d # TODO pending spec", i, i))
		lines = append(lines, "  ---", "  error: 'todo noise'", "  ...")
	}

	raw := strings.Join(lines, "\n")
	fitted := fitCompactFailure(raw, 600, 600)
	if utf8cap.EscapedLen(fitted) > 600 || utf8.RuneCountInString(fitted) > 600 {
		t.Fatalf("fitCompactFailure exceeded budget: escaped=%d runes=%d", utf8cap.EscapedLen(fitted), utf8.RuneCountInString(fitted))
	}
	if !strings.Contains(fitted, "expected 200 got 500 in charge.go:88") {
		t.Fatalf("real failure was evicted by TAP SKIP/TODO flood:\n%s", fitted)
	}
	if !strings.Contains(fitted, "... [TAP details omitted]") {
		t.Fatalf("expected TAP details omitted marker:\n%s", fitted)
	}
}

func TestFormatPassingCheckOutputGradleReportTask(t *testing.T) {
	var lines []string
	lines = append(lines, "> Task :app:compileKotlin UP-TO-DATE")
	lines = append(lines, "compileClasspath - Compile classpath")
	for i := 0; i < 40; i++ {
		lines = append(lines, fmt.Sprintf("+--- com.example:dep-%02d:1.0.0 padding text", i))
	}
	lines = append(lines, `\--- com.example:final-dep:2.0.0`)
	out, _ := formatPassingCheckOutput("./gradlew :app:dependencies", strings.Join(lines, "\n"), 0, 500, 500)
	if utf8cap.EscapedLen(out) > 500 {
		t.Fatalf("exceeded budget: %d", utf8cap.EscapedLen(out))
	}
	if !strings.Contains(out, "compileClasspath") || !strings.Contains(out, "final-dep:2.0.0") {
		t.Fatalf("expected gradle dependencies report ends preserved:\n%s", out)
	}
}
