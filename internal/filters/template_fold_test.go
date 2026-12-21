package filters

import (
	"fmt"
	"regexp"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/utf8cap"
)

func TestApplyWithOptionsPreservesTailAndFooterOnLargeOutputs(t *testing.T) {
	// Distinct non-foldable lines so truncation (not template folding) exercises fitBodyWithFooter.
	var sbASCII, sbNonASCII strings.Builder
	for i := 0; i < 600; i++ {
		fmt.Fprintf(&sbASCII, "entry-%04d alpha=%c beta=%c unique=%s\n", i, 'a'+(i%26), 'A'+((i*7)%26), strings.Repeat("x", 1+(i%17)))
		fmt.Fprintf(&sbNonASCII, "條目-%04d café=%c 中文=%c unique=%s\n", i, 'a'+(i%26), 'A'+((i*7)%26), strings.Repeat("字", 1+(i%9)))
	}
	sbASCII.WriteString("FINAL_TAIL_MARKER_ASCII\n")
	sbNonASCII.WriteString("FINAL_TAIL_MARKER_NONASCII\n")

	rule := Rule{ID: "generic"}
	budget := utf8cap.Budget(8799)

	for _, tc := range []struct {
		name   string
		input  string
		marker string
	}{
		{"ascii", sbASCII.String(), "FINAL_TAIL_MARKER_ASCII"},
		{"nonascii", sbNonASCII.String(), "FINAL_TAIL_MARKER_NONASCII"},
	} {
		out := ApplyWithOptions(rule, []byte(tc.input), 0, budget, FilterOptions{SourceID: "s_test_1"})
		if len(out) > int(budget) {
			t.Fatalf("%s: len=%d exceeds budget %d", tc.name, len(out), budget)
		}
		if utf8cap.EscapedLen(out) > int(budget) {
			t.Fatalf("%s: escapedLen=%d exceeds budget %d", tc.name, utf8cap.EscapedLen(out), budget)
		}
		if !strings.Contains(out, "[agy-dart cli-filter:") {
			t.Fatalf("%s: footer missing from output tail: %q", tc.name, out[max(0, len(out)-200):])
		}
		if !strings.Contains(out, "full output indexed as s_test_1 (query via agy-dart_context ctx_search)") {
			t.Fatalf("%s: sourceId hint missing from footer: %q", tc.name, out[max(0, len(out)-240):])
		}
		if !strings.Contains(out, tc.marker) {
			t.Fatalf("%s: tail marker %q was dropped", tc.name, tc.marker)
		}
	}
}

func TestApplyWithOptionsTemplateFoldJSONCrushAndRounding(t *testing.T) {
	// 1. Repetitive failing log -> template-folded + sourceId hint
	var sb strings.Builder
	for i := 0; i < 500; i++ {
		fmt.Fprintf(&sb, "line %d some log text\n", i)
	}
	sb.WriteString("Error: build broke\n")
	buildRule := ResolveRuleByID("build-lint", "", MatchOptions{})
	if buildRule.ID != "build-lint" {
		t.Fatalf("build-lint rule not found: %+v", buildRule)
	}
	outFold := ApplyWithOptions(buildRule, []byte(sb.String()), 2, utf8cap.Budget(8799), FilterOptions{SourceID: "s_fold_1"})
	if !strings.Contains(outFold, "template-folded") || !strings.Contains(outFold, "Error: build broke") {
		t.Fatalf("expected template-folded + error line, got:\n%s", outFold)
	}
	if !strings.Contains(outFold, "full output indexed as s_fold_1") {
		t.Fatalf("expected sourceId in footer, got:\n%s", outFold)
	}

	// 2. Large JSON array -> json-crushed
	var jarr strings.Builder
	jarr.WriteString("[\n")
	for i := 0; i < 200; i++ {
		if i > 0 {
			jarr.WriteString(",\n")
		}
		fmt.Fprintf(&jarr, `  {"id": %d, "name": "item-%d", "status": "ok", "payload": "%s"}`, i, i, strings.Repeat("x", 40))
	}
	jarr.WriteString("\n]\n")
	outJSON := ApplyWithOptions(Rule{ID: "generic"}, []byte(jarr.String()), 0, utf8cap.Budget(8799), FilterOptions{SourceID: "s_json_1"})
	if !strings.Contains(outJSON, `"_crushed"`) || !strings.Contains(outJSON, "json-crushed") || !strings.Contains(outJSON, "[agy-dart cli-filter:") {
		t.Fatalf("expected json-crushed + footer, got:\n%s", outJSON)
	}

	// 3. Footer percentage rounds half-up (701 / 940 = 74.57% -> -75%)
	raw := strings.Repeat("a", 940)
	rule := Rule{
		ID: "round-test",
		filterFn: func(_ string, _ int, _ *FilterOptions) string {
			return strings.Repeat("b", 239)
		},
	}
	outRound := ApplyWithOptions(rule, []byte(raw), 1, utf8cap.Budget(8799), FilterOptions{})
	if !strings.Contains(outRound, "(-75%)") {
		t.Fatalf("expected rounded (-75%%) in footer, got:\n%s", outRound)
	}
}

func TestNormalizeLogTemplateLineParity(t *testing.T) {
	refISO := regexp.MustCompile(`\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b`)
	refClock := regexp.MustCompile(`\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b`)
	refUUID := regexp.MustCompile(`(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b`)
	refHex := regexp.MustCompile(`(?i)\b0x[0-9a-f]+\b`)
	refDur := regexp.MustCompile(`(?i)\b\d+(?:\.\d+)?\s*(?:ms|µs|us|ns|s)\b`)
	refNum := regexp.MustCompile(`\b\d+(?:\.\d+)?\b`)
	refSpaces := regexp.MustCompile(`\s+`)

	refNormalize := func(line string, isAnchor bool) string {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			return ""
		}
		s := refISO.ReplaceAllString(trimmed, "<TS>")
		s = refClock.ReplaceAllString(s, "<TIME>")
		s = refUUID.ReplaceAllString(s, "<UUID>")
		s = refHex.ReplaceAllString(s, "<HEX>")
		s = refDur.ReplaceAllString(s, "<DUR>")
		if !isAnchor {
			s = refNum.ReplaceAllString(s, "<NUM>")
		}
		return refSpaces.ReplaceAllString(s, " ")
	}

	cases := []string{
		"",
		"   \t\r\n  ",
		"PASS",
		"ok plain line",
		"no digits single space",
		"two  spaces   and\ttabs\fhere",
		"  leading and trailing   spaces  ",
		"\u00a0nbsp\u00a0kept\u00a0here  double",
		"2026-01-02T03:04:05Z",
		"2026-01-02T03:04:05z",
		"2026-01-02T03:04:05.123456Z",
		"2026-01-02 03:04:05+08:00",
		"2026-01-02 03:04:05-0500",
		"2026-01-02T03:04:05",
		"2026-01-02T03:04:05.123",
		"2026-01-02T03:04:05Zfoo",
		"2026-01-02T03:04:05.123foo",
		"2026-01-02T03:04:05+08:00foo",
		"2026-01-02T03:04:05+0800x",
		"2026-01-02T03:04:05.12+08:00x",
		"2026-01-02T03:04:05.12Zfoo",
		"2026-01-02T03:04:05+08:00.1",
		"2026-01-02T03:04:05.123ms",
		"2026-01-02 03:04:05ms",
		"2026-01-02\t03:04:05",
		"2026-01-02   03:04:05",
		"a2026-01-02T03:04:05Z",
		"_2026-01-02T03:04:05Z",
		"03:04:05",
		"03:04:05.123",
		"12:34:56.123ms",
		"12:34:56.123s",
		"12:34:56.123foo",
		"12:34:56.123 000",
		"12:34:56.12:34:56",
		"12:34:56.2026-01-02T03:04:05",
		"12:34:56.2026-01-02T03:04:05Z",
		"12:34:56.12345678-1234-1234-1234-123456789012",
		"12:34:56a",
		"a12:34:56",
		"12345678-1234-1234-1234-123456789012",
		"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
		"AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE",
		"deadbeef-cafe-babe-0123-456789abcdef",
		"12345678-1234-1234-1234-12345678901g",
		"12345678-1234-1234-1234-123456789012x",
		"x12345678-1234-1234-1234-123456789012",
		"1234-56789012-1234-1234-1234-123456789012",
		"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee extra",
		"prefix-deadbeef-1234-5678-9abc-def012345678-suffix",
		"not-a-uuid-at-all-just-hyphens-here-today",
		"0x0",
		"0xdeadbeef",
		"0XDEADBEEF",
		"0x1234ms",
		"0x1234g",
		"0x",
		"foo0x1234",
		"ptr=0x7fff5fbff8c0, len=42",
		"12.0xabc",
		"0.00s",
		"12ms",
		"12MS",
		"12 ms",
		"12\tms",
		"12   ms",
		"3µs",
		"3 µs",
		"3Μs",
		"4us",
		"4US",
		"5ns",
		"5NS",
		"6s",
		"6S",
		"12.345s",
		"12.345 ms",
		"12.345msx",
		"12.345 mx",
		"12.34\t12ms",
		"12.34.56ms",
		"12.34.56 ms",
		"1.123ms",
		"=== RUN   TestRoutineWorker_00001",
		"--- PASS: TestRoutineWorker_00001 (0.00s)",
		"--- FAIL: TestRoutineWorker_00002 (1.23ms)",
		"127.0.0.1",
		"127.0.0.1:8080",
		"foo-123",
		"bar_456",
		"baz456",
		"456baz",
		"go1.22.0-rc1",
		"1.2-beta",
		"1.2026-01-02T03:04:05",
		"1.2026-01-02T03:04:05+08:00",
		"1.12:34:56",
		"1.12345678-1234-1234-1234-123456789012",
		"1234.56789012-1234-1234-1234-123456789012",
		"1.2345abcd-1234-1234-1234-123456789012",
		"12.34_foo",
		"12.34.56",
		"1.2026",
		"123",
		"123.456",
		"123.",
		".456",
		"100%",
		"中文測試 123 與 0xab 耗時 45ms 於 2026-12-21T00:00:00Z",
		"日本語ログ\t12:34:56.789  abcdef01-2345-6789-abcd-ef0123456789  3µs",
		"ERROR: failed after 12.34ms at 2026-01-02T03:04:05Z code=500 addr=0xbeef",
		"warn 00:01:02.500 retry=3 uuid=01234567-89ab-cdef-0123-456789abcdef wait=10 ms",
		"multi\nline\r\nwith\fws 99",
		"2026-01-02T03:04:05.999-07:30 2026-01-02 03:04:05 03:04:05.1 0x1A 7ns 8",
	}

	for _, isAnchor := range []bool{false, true} {
		for idx, in := range cases {
			want := refNormalize(in, isAnchor)
			got := normalizeLogTemplateLine(in, isAnchor)
			if got != want {
				t.Errorf("case[%d] isAnchor=%v in=%q: got=%q want=%q", idx, isAnchor, in, got, want)
			}
		}
	}
}

func TestHasFailureLineHintParity(t *testing.T) {
	refHasHint := func(s string, includeTimeout bool) bool {
		if containsFoldASCII(s, "err") ||
			containsFoldASCII(s, "fail") ||
			containsFoldASCII(s, "fatal") ||
			containsFoldASCII(s, "panic") ||
			containsFoldASCII(s, "except") ||
			containsFoldASCII(s, "trace") ||
			containsFoldASCII(s, "enoent") ||
			containsFoldASCII(s, "eacces") ||
			containsFoldASCII(s, "econnrefused") ||
			containsFoldASCII(s, "segfault") ||
			containsFoldASCII(s, "segmentation") ||
			containsFoldASCII(s, "not") ||
			strings.Contains(s, "e:") ||
			strings.Contains(s, "✖") ||
			strings.Contains(s, "✗") {
			return true
		}
		return includeTimeout && containsFoldASCII(s, "timed")
	}

	cases := []string{
		"",
		"ok",
		"PASS",
		"=== RUN   TestRoutineWorker_00001",
		"--- PASS: TestRoutineWorker_00001 (0.00s)",
		"error",
		"ERR",
		"ErR",
		"failure",
		"FAIL",
		"fatal",
		"FATAL",
		"panic",
		"PaNiC",
		"exception",
		"EXCEPT",
		"traceback",
		"TRACE",
		"enoent",
		"ENOENT",
		"eacces",
		"EACCES",
		"econnrefused",
		"ECONNREFUSED",
		"segfault",
		"SEGFAULT",
		"segmentation",
		"SEGMENTATION",
		"not ok",
		"NOT",
		"e: file:///foo.kt:1:2",
		"E: uppercase colon is not kotlin hint",
		"✖ test failed",
		"✗ bad",
		"✔ ok",
		"timed out",
		"TIMED OUT",
		"time",
		"tim",
		"e",
		"f",
		"p",
		"t",
		"s",
		"n",
		"\xe2",
		"\xe2\x9c",
		"\xe2\x9c\x95",
		"\xe2\x9c\x96",
		"\xe2\x9c\x97",
		"中文輸出無錯誤關鍵字",
		"econnrefuse",
		"segmentatio",
		"excep",
	}

	for _, includeTimeout := range []bool{false, true} {
		for _, in := range cases {
			want := refHasHint(in, includeTimeout)
			got := hasFailureLineHint(in, includeTimeout)
			if got != want {
				t.Errorf("includeTimeout=%v in=%q: got=%v want=%v", includeTimeout, in, got, want)
			}
		}
	}
}

func TestCollapseRepetitiveLogTemplates64KLines(t *testing.T) {
	const pairs = 32000
	var sbFold, sbUnique strings.Builder
	sbFold.Grow(pairs * 80)
	sbUnique.Grow(pairs * 80)
	for i := 0; i < pairs; i++ {
		fmt.Fprintf(&sbFold, "=== RUN   TestRoutineWorker %05d\n--- PASS: TestRoutineWorker %05d (0.00s)\n", i, i)
		fmt.Fprintf(&sbUnique, "=== RUN   TestRoutineWorker_%05d\n--- PASS: TestRoutineWorker_%05d (0.00s)\n", i, i)
	}

	foldInput := sbFold.String()
	start := time.Now()
	res := CollapseRepetitiveLogTemplates(foldInput)
	foldElapsed := time.Since(start)
	t.Logf("CollapseRepetitiveLogTemplates 64k foldable lines: %v (folded=%v blocks=%d lines=%d foldedLines=%d saved=%d)",
		foldElapsed, res.Folded, res.BlockGroupsFolded, res.LineGroupsFolded, res.FoldedLines, res.SavedBytes)
	if !res.Folded {
		t.Fatalf("expected 64k repetitive go test output to fold")
	}
	if res.BlockGroupsFolded != 1 {
		t.Fatalf("BlockGroupsFolded = %d, want 1", res.BlockGroupsFolded)
	}
	if res.FoldedLines != (pairs-1)*2 {
		t.Fatalf("FoldedLines = %d, want %d", res.FoldedLines, (pairs-1)*2)
	}
	if !strings.Contains(res.Text, "... [similar block repeated ×32000 total;") {
		t.Fatalf("missing block repeat marker in output: %q", res.Text)
	}

	uniqueInput := sbUnique.String()
	start = time.Now()
	uniq := CollapseRepetitiveLogTemplates(uniqueInput)
	uniqElapsed := time.Since(start)
	t.Logf("CollapseRepetitiveLogTemplates 64k underscore-unique lines: %v (folded=%v)", uniqElapsed, uniq.Folded)
	if uniq.Folded {
		t.Fatalf("expected underscore-joined unique test names not to fold")
	}
}
