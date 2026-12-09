package islandwin

import (
	"math"
	"testing"
)

func near(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

// TestSpringPhysics ports TestSpringPhysics from
// native/island-win/tests/unit_tests.cpp.
func TestSpringPhysics(t *testing.T) {
	sp := NewSpringEngine()
	sp.ResetClock(0.0)
	if sp.NeedsAnimationLoop() {
		t.Error("idle engine needs animation loop")
	}
	if f := sp.Frame(); !near(f.ShellW, 276.0) || !near(f.PillOpacity, 1.0) || !near(f.ExpOpacity, 0.0) {
		t.Errorf("initial frame = %+v", f)
	}

	// Peek breath.
	sp.SetPeek(true)
	if !sp.NeedsAnimationLoop() {
		t.Error("peek did not start animation")
	}
	tm := 0.0
	for i := 0; i < 120; i++ {
		tm += 0.016
		sp.Step(tm)
	}
	if sp.NeedsAnimationLoop() {
		t.Error("peek did not settle")
	}
	if f := sp.Frame(); !near(f.ShellW, 284.0) { // pillW + 8
		t.Errorf("peek shellW = %v, want 284", f.ShellW)
	}

	// Expand to full card and settle with zero residual.
	sp.SetExpanded(true)
	if !sp.NeedsAnimationLoop() {
		t.Error("expand did not start animation")
	}
	for i := 0; i < 150; i++ {
		tm += 0.016
		sp.Step(tm)
	}
	if sp.NeedsAnimationLoop() {
		t.Error("expand did not settle")
	}
	f := sp.Frame()
	if !near(f.ShellW, 350.0) || !near(f.ShellH, 196.0) || !near(f.ShellR, 22.0) ||
		!near(f.PillOpacity, 0.0) || !near(f.ExpOpacity, 1.0) {
		t.Errorf("expanded frame = %+v", f)
	}

	// Busy pulse throttle (0.055s cap: throttles <55ms, never drops frames at 60-65ms Win32 timer steps).
	sp.SnapShell(false)
	sp.SetBusyPulse(true)
	if !sp.IsPulseOnlyActive() {
		t.Error("busy pulse not pulse-only")
	}
	tm += 0.01
	if r := sp.Step(tm); !(r.VisualChanged && r.PulseOnlyMode) { // first pulse emits immediately
		t.Errorf("r1 = %+v", r)
	}
	tm += 0.01
	if r := sp.Step(tm); !(!r.VisualChanged && r.StillActive) { // throttled (10ms < 55ms)
		t.Errorf("r2 = %+v", r)
	}
	tm += 0.04
	if r := sp.Step(tm); !(!r.VisualChanged && r.StillActive) { // still throttled (50ms < 55ms)
		t.Errorf("r2b = %+v", r)
	}
	tm += 0.01
	if r := sp.Step(tm); !(r.VisualChanged && r.StillActive) { // 60ms >= 55ms fires without dropping
		t.Errorf("r3 = %+v", r)
	}

	// Consecutive 60ms, 62.5ms (4x15.625ms) and 65ms ticks must all emit frames cleanly.
	for i, step := range []float64{0.060, 0.0625, 0.0625, 0.065, 0.060, 0.0625} {
		tm += step
		if r := sp.Step(tm); !(r.VisualChanged && r.StillActive && r.PulseOnlyMode) {
			t.Errorf("win step %d (%v) = %+v", i, step, r)
		}
	}

	sp.SetBusyPulse(false)
	if sp.NeedsAnimationLoop() {
		t.Error("loop still needed after busy pulse off")
	}
	if f := sp.Frame(); math.Abs(f.HaloOpacity) >= 1e-6 {
		t.Errorf("haloOpacity = %v, want 0", f.HaloOpacity)
	}
}

func BenchmarkSpringStep(b *testing.B) {
	b.Run("expand", func(b *testing.B) {
		sp := NewSpringEngine()
		sp.ResetClock(0)
		b.ReportAllocs()
		b.ResetTimer()
		tm := 0.0
		for i := 0; i < b.N; i++ {
			if i%64 == 0 {
				sp.SetExpanded(i%128 == 0)
			}
			tm += 0.016
			_ = sp.Step(tm)
		}
	})
	b.Run("pulse-only", func(b *testing.B) {
		sp := NewSpringEngine()
		sp.ResetClock(0)
		sp.SetBusyPulse(true)
		b.ReportAllocs()
		b.ResetTimer()
		tm := 0.0
		for i := 0; i < b.N; i++ {
			tm += 0.0625
			_ = sp.Step(tm)
		}
	})
}
