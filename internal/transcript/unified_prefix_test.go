package transcript

import "testing"

func TestUnifiedMCPPrefixNormalization(t *testing.T) {
	checkCases := []struct {
		in   string
		want string
	}{
		{"mcp_agy-dart_fast_run_checks", "run_checks"},
		{"mcp_agy-dart_unified_run_checks", "run_checks"},
		{"mcp_agy-dart_agy-dart_run_checks", "run_checks"},
		{"mcp_agy-dart_run_checks", "run_checks"},
		{"mcp__agy-dart__apply_edits", "apply_edits"},
		{"mcp_agy-dart_agy-dart_apply_edits", "apply_edits"},
	}
	for _, tc := range checkCases {
		if got := unprefixFastCheckTool(tc.in); got != tc.want {
			t.Fatalf("unprefixFastCheckTool(%q) = %q, want %q", tc.in, got, tc.want)
		}
		if got := stripTXHostNamespace(tc.in); got != tc.want {
			t.Fatalf("stripTXHostNamespace(%q) = %q, want %q", tc.in, got, tc.want)
		}
		if got := normalizeToolName(tc.in); got != tc.want {
			t.Fatalf("normalizeToolName(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}

	if got := stripTXHostNamespace("mcp_agy-dart_agy-dart_ctx_execute"); got != "ctx_execute" {
		t.Fatalf("stripTXHostNamespace unified ctx_execute = %q", got)
	}

	for _, srv := range []string{"agy-dart_fast", "agy-dart", "agy-dart_unified", "agy-dart_agy-dart"} {
		paths, _ := extractReadTargets(map[string]any{
			"name": "call_mcp_tool",
			"arguments": map[string]any{
				"ServerName": srv,
				"ToolName":   "read_slices",
				"Arguments": map[string]any{
					"outlines": []any{"foo.go"},
				},
			},
		}, "", nil)
		if len(paths) != 1 || paths[0] != "foo.go" {
			t.Fatalf("extractReadTargets for ServerName=%q got %v, want [foo.go]", srv, paths)
		}
	}
}
