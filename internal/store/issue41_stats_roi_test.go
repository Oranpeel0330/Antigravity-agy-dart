package store

import (
	"testing"

	"agy-dart/internal/identity"
)

func TestIssue41StatsAndROICapHistoricalReadEventsOnly(t *testing.T) {
	db := openTestDB(t)
	sess := identity.SessionID("sess-i41-hist")

	events := []Event{
		// Inflated historical read_file interception -> capped at 46080.
		{SessionID: sess, Kind: "interception", Tool: "read_file", Key: "read_size_guard", Bytes: 200000, SandboxBytes: 200000, ReturnedBytes: 500},
		// Inflated historical view_file dedup -> capped at 46080.
		{SessionID: sess, Kind: "dedup", Tool: "view_file", Key: "read_dedup", Bytes: 120000, SandboxBytes: 120000, ReturnedBytes: 120},
		// Legacy diff_read key -> capped at 46080 and counted in diff_read bucket.
		{SessionID: sess, Kind: "dedup", Tool: "read_file", Key: "diff_read", Bytes: 80000, SandboxBytes: 80000, ReturnedBytes: 300},
		// New modified_diff key under cap -> exact bytes, counted in diff_read bucket.
		{SessionID: sess, Kind: "dedup", Tool: "read_file", Key: "modified_diff", Bytes: 10000, SandboxBytes: 10000, ReturnedBytes: 200},
		// dedup_bypass with non-zero bytes -> excluded from totals and read_dedup savings, counted as bypass.
		{SessionID: sess, Kind: "dedup", Tool: "read_file", Key: "dedup_bypass", Bytes: 99999, SandboxBytes: 99999, ReturnedBytes: 0},
		// Non-read tool -> NOT capped at 46080.
		{SessionID: sess, Kind: "cli_filter", Tool: "run_command", Key: "go_test", Bytes: 200000, SandboxBytes: 200000, ReturnedBytes: 500},
	}
	for _, ev := range events {
		if _, err := db.RecordEvent(ev); err != nil {
			t.Fatalf("RecordEvent(%s/%s): %v", ev.Kind, ev.Key, err)
		}
	}

	const (
		wantCalls    = 5
		wantRawBytes = 46080 + 46080 + 46080 + 10000 + 200000
		wantRetBytes = 500 + 120 + 300 + 200 + 500
		wantKept     = wantRawBytes - wantRetBytes
	)

	for _, target := range []identity.SessionID{sess, "all", "lifetime"} {
		st, err := db.Stats(target, 0)
		if err != nil {
			t.Fatalf("Stats(%q): %v", target, err)
		}
		if st.Calls != wantCalls || st.TotalRawBytes != wantRawBytes || st.TotalReturnedBytes != wantRetBytes || st.KeptOutBytes != wantKept {
			t.Fatalf("Stats(%q) got calls=%d raw=%d ret=%d kept=%d, want %d %d %d %d",
				target, st.Calls, st.TotalRawBytes, st.TotalReturnedBytes, st.KeptOutBytes,
				wantCalls, wantRawBytes, wantRetBytes, wantKept)
		}
		if st.Breakdown.DedupSavedBytes != (46080-120)+(46080-300)+(10000-200) {
			t.Fatalf("Stats(%q) DedupSavedBytes=%d, want %d", target, st.Breakdown.DedupSavedBytes, (46080-120)+(46080-300)+(10000-200))
		}
		if st.Breakdown.CLIFilterSavedBytes != 200000-500 {
			t.Fatalf("Stats(%q) CLIFilterSavedBytes=%d, want %d", target, st.Breakdown.CLIFilterSavedBytes, 200000-500)
		}

		roi, err := db.FeatureROI(target, 0)
		if err != nil {
			t.Fatalf("FeatureROI(%q): %v", target, err)
		}
		if got := roi.Features["large_file_guard"]; got.Calls != 1 || got.SavedBytes != 46080-500 {
			t.Fatalf("ROI(%q) large_file_guard=%+v", target, got)
		}
		if got := roi.Features["read_dedup"]; got.Calls != 1 || got.SavedBytes != 46080-120 || got.Bypasses != 1 || got.BypassRate != 1.0 {
			t.Fatalf("ROI(%q) read_dedup=%+v", target, got)
		}
		if got := roi.Features["diff_read"]; got.Calls != 2 || got.SavedBytes != (46080-300)+(10000-200) {
			t.Fatalf("ROI(%q) diff_read=%+v", target, got)
		}
		if got := roi.Features["cli_filter"]; got.Calls != 1 || got.SavedBytes != 200000-500 {
			t.Fatalf("ROI(%q) cli_filter=%+v", target, got)
		}
	}
}

func TestIssue41FastReadAndFastEditCountedInFastTools(t *testing.T) {
	db := openTestDB(t)
	sess := identity.SessionID("sess-i41-fast")

	events := []Event{
		{SessionID: sess, Kind: "fast_slice", Tool: "read_slices", Bytes: 10000, SandboxBytes: 10000, ReturnedBytes: 1000},
		{SessionID: sess, Kind: "fast_read", Tool: "read_slices", Bytes: 20000, SandboxBytes: 20000, ReturnedBytes: 2000},
		{SessionID: sess, Kind: "fast_check", Tool: "run_checks", Bytes: 15000, SandboxBytes: 15000, ReturnedBytes: 500},
		{SessionID: sess, Kind: "fast_search", Tool: "batch_search", Bytes: 12000, SandboxBytes: 12000, ReturnedBytes: 1200},
		{SessionID: sess, Kind: "fast_edit", Tool: "apply_edits", Bytes: 8000, SandboxBytes: 8000, ReturnedBytes: 800},
	}
	for _, ev := range events {
		if _, err := db.RecordEvent(ev); err != nil {
			t.Fatalf("RecordEvent(%s): %v", ev.Kind, err)
		}
	}

	const wantSaved = 9000 + 18000 + 14500 + 10800 + 7200
	st, err := db.Stats(sess, 0)
	if err != nil {
		t.Fatalf("Stats: %v", err)
	}
	if st.Breakdown.FastTools != 5 || st.Breakdown.FastToolSavedBytes != wantSaved {
		t.Fatalf("Breakdown fastTools=%d saved=%d, want 5 %d", st.Breakdown.FastTools, st.Breakdown.FastToolSavedBytes, wantSaved)
	}

	roi, err := db.FeatureROI(sess, 0)
	if err != nil {
		t.Fatalf("FeatureROI: %v", err)
	}
	ft := roi.Features["fast_tools"]
	if ft.Calls != 5 || ft.SavedBytes != wantSaved {
		t.Fatalf("ROI fast_tools=%+v, want calls=5 saved=%d", ft, wantSaved)
	}
}
