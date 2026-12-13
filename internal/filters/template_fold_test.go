package filters

import (
	"fmt"
	"strings"
	"testing"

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
