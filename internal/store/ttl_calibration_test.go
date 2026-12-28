package store

import (
	"path/filepath"
	"testing"

	"agy-dart/internal/pathutil"
)

func TestKeyTTLCalibrationWireCompatAndMerge(t *testing.T) {
	dbAbs, err := pathutil.Resolve("", filepath.Join(t.TempDir(), "context.db"))
	if err != nil {
		t.Fatal(err)
	}
	db, err := Open(dbAbs, CreateIfMissing, ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	// Seed exact Node v1 JSON payload and verify typed read compatibility.
	rawV1 := `{"v":1,"profileId":"gemini-4-512k","warm":[{"gapSec":2700,"atMs":1798347860000,"conv":"c1"}],"cold":[{"gapSec":3547,"atMs":1798242396000,"conv":"c2"}],"seen1hWrite":false,"updatedTs":1798348221217}`
	if err := SetMeta(db.Q, raw("ttl_calibration:v1:gemini-4-512k"), rawV1); err != nil {
		t.Fatal(err)
	}

	got, ok, err := GetMeta(db.Q, KeyTTLCalibration("gemini-4-512k"))
	if err != nil || !ok {
		t.Fatalf("GetMeta KeyTTLCalibration: ok=%v err=%v", ok, err)
	}
	if got.ProfileID != "gemini-4-512k" || len(got.Warm) != 1 || got.Warm[0].GapSec != 2700 || len(got.Cold) != 1 || got.Cold[0].GapSec != 3547 {
		t.Fatalf("unexpected decoded record: %+v", got)
	}

	nowMs := int64(1798349000000)
	// Duplicate sample must return changed=false and preserve UpdatedTs.
	if _, changed := MergeTTLCalibration(got, "gemini-4-512k", &TTLSample{GapSec: 2700, AtMs: 1798347860000, Conv: "c1"}, nil, false, 300, nowMs); changed {
		t.Fatalf("expected duplicate warm sample to be a no-op")
	}

	// Sub-floor cold sample must be ignored.
	if _, changed := MergeTTLCalibration(got, "gemini-4-512k", nil, &TTLSample{GapSec: 200, AtMs: nowMs, Conv: "c3"}, false, 300, nowMs); changed {
		t.Fatalf("expected sub-floor cold sample to be rejected")
	}

	// Merging >20 warm samples must keep bounded latest 20 entries.
	rec := got
	for i := 0; i < 25; i++ {
		var changed bool
		rec, changed = MergeTTLCalibration(rec, "gemini-4-512k", &TTLSample{
			GapSec: 600 + i*10,
			AtMs:   nowMs + int64(i)*1000,
			Conv:   "ring",
		}, nil, false, 300, nowMs+int64(i)*1000)
		if !changed {
			t.Fatalf("sample %d should have merged", i)
		}
	}
	if len(rec.Warm) != ttlCalMaxSamples {
		t.Fatalf("warm ring len=%d, want %d", len(rec.Warm), ttlCalMaxSamples)
	}
	if rec.Warm[len(rec.Warm)-1].GapSec != 600+24*10 {
		t.Fatalf("newest warm sample lost: %+v", rec.Warm[len(rec.Warm)-1])
	}
}
