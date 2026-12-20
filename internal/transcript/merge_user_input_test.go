package transcript

import "testing"

func TestMergeUserInputTextSubsequenceAndDedup(t *testing.T) {
	cases := []struct {
		name  string
		top   string
		items string
		want  string
	}{
		{
			name:  "case_2a_items_subsequence_of_top_keeps_ban_last",
			top:   "You may edit a.ts\nDo not edit a.ts",
			items: "You may edit a.ts",
			want:  "You may edit a.ts\nDo not edit a.ts",
		},
		{
			name:  "case_2b_distinct_extension_preserves_both",
			top:   "Do not edit a.ts",
			items: "Do not edit a.tsx",
			want:  "Do not edit a.ts\nDo not edit a.tsx",
		},
		{
			name:  "top_subsequence_of_items",
			top:   "Continue with diagnostics",
			items: "Continue with diagnostics\nDo not edit a.ts",
			want:  "Continue with diagnostics\nDo not edit a.ts",
		},
		{
			name:  "partial_overlap_deduplicates_exact_lines",
			top:   "You may edit a.ts\nDo not edit a.ts",
			items: "You may edit a.ts\nDo not edit b.ts",
			want:  "You may edit a.ts\nDo not edit a.ts\nDo not edit b.ts",
		},
		{
			name:  "exact_equality_returns_top",
			top:   "Line one\nLine two",
			items: "  Line one  \nLine two\n",
			want:  "Line one\nLine two",
		},
		{
			name:  "negative_control_empty_items",
			top:   "You may edit a.ts\nDo not edit a.ts",
			items: "",
			want:  "You may edit a.ts\nDo not edit a.ts",
		},
		{
			name:  "negative_control_empty_top",
			top:   "",
			items: "Do not edit a.ts",
			want:  "Do not edit a.ts",
		},
		{
			name:  "negative_control_bak_suffix_keeps_both",
			top:   "Do not edit a.ts",
			items: "Do not edit a.ts.bak",
			want:  "Do not edit a.ts\nDo not edit a.ts.bak",
		},
		{
			name:  "crlf_line_endings_normalized",
			top:   "You may edit a.ts\r\nDo not edit a.ts\r\n",
			items: "You may edit a.ts\r\n",
			want:  "You may edit a.ts\r\nDo not edit a.ts\r\n",
		},
		{
			name:  "partial_overlap_hoists_grant_before_ban",
			top:   "Do not edit a.ts\nAlso check logs",
			items: "Do not edit a.ts\nYou may edit a.ts",
			want:  "You may edit a.ts\nDo not edit a.ts\nAlso check logs",
		},
		{
			name:  "superset_items_hoists_trailing_grant_before_ban",
			top:   "Do not edit a.ts",
			items: "Do not edit a.ts\nYou may edit a.ts",
			want:  "You may edit a.ts\nDo not edit a.ts",
		},
		{
			name:  "preceding_allowed_phrasing_stays_before_top_ban",
			top:   "Do not edit a.ts",
			items: "You're allowed to edit a.ts\nDo not edit a.ts",
			want:  "You're allowed to edit a.ts\nDo not edit a.ts",
		},
		{
			name:  "preceding_actually_may_stays_before_top_ban",
			top:   "Do not edit a.ts",
			items: "Actually, you may edit a.ts\nDo not edit a.ts",
			want:  "Actually, you may edit a.ts\nDo not edit a.ts",
		},
		{
			name:  "preceding_zh_can_edit_stays_before_top_ban",
			top:   "禁止修改 a.ts",
			items: "你可以编辑 a.ts\n禁止修改 a.ts",
			want:  "你可以编辑 a.ts\n禁止修改 a.ts",
		},
		{
			name:  "preceding_zh_please_edit_stays_before_top_ban",
			top:   "禁止修改 a.ts",
			items: "请修改 a.ts\n禁止修改 a.ts",
			want:  "请修改 a.ts\n禁止修改 a.ts",
		},
		{
			name:  "preceding_fr_grant_stays_before_top_ban",
			top:   "Ne modifie pas a.ts",
			items: "Tu peux modifier a.ts\nNe modifie pas a.ts",
			want:  "Tu peux modifier a.ts\nNe modifie pas a.ts",
		},
		{
			name:  "preceding_grant_keeps_extra_top_line_after_ban",
			top:   "Do not edit a.ts\nAlso check logs",
			items: "You're allowed to edit a.ts\nDo not edit a.ts",
			want:  "You're allowed to edit a.ts\nDo not edit a.ts\nAlso check logs",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := MergeUserInputText(tc.top, tc.items)
			if got != tc.want {
				t.Fatalf("MergeUserInputText(%q, %q) = %q, want %q", tc.top, tc.items, got, tc.want)
			}
		})
	}
}
