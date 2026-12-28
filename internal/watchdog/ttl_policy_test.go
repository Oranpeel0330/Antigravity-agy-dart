package watchdog

import (
	"testing"
	"time"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/keepalive"
	"agy-dart/internal/lease"
)

func TestDecideKeepaliveModelTTLAndConfigPrecedence(t *testing.T) {
	nowMs := time.Date(2026, 12, 28, 9, 0, 0, 0, time.UTC).UnixMilli()
	anchor := nowMs - 250*1000 // 250s idle, 60s lead -> 300s TTL fires, 600s TTL waits.

	baseLease := func(model string, cacheTtl int) lease.Lease {
		return lease.Lease{
			ConversationID: "conv-ka",
			Phase:          lease.Idle,
			Subphase:       "stopped",
			Model:          model,
			ContextTokens:  100000,
			CacheTtlSec:    cacheTtl,
			IdleAnchorTs:   anchor,
			CacheOriginTs:  anchor,
			UpdatedTs:      anchor,
		}
	}

	mkInput := func(cfgTTL *float64) planInput {
		cfg := config.Snapshot{
			TTLKeepalive:             true,
			TTLKeepaliveMaxCount:     3,
			TTLKeepaliveLeadSec:      60,
			TTLKeepaliveMinRemainSec: 15,
			TTLKeepaliveMinTokens:    4000,
			CacheTTLSec:              cfgTTL,
		}
		maxC := 3
		return planInput{
			Config:             cfg,
			GlobalKeepaliveMax: &maxC,
			GlobalKeepaliveSet: true,
			NowMs:              nowMs,
		}
	}

	// 1. Default 300s model at 250s elapsed (50s rem <= 65s trigger lead) must fire.
	dec300, _, _ := decideKeepalive(identity.ConvID("conv-ka"), baseLease("claude-sonnet-4", 0), convObservation{}, nil, mkInput(nil))
	if dec300.Kind != keepalive.Fire || dec300.Timing.EffectiveTTLSec != 300 {
		t.Fatalf("300s model at 250s idle: got (%v, ttl=%d), want (Fire, 300)", dec300.Kind, dec300.Timing.EffectiveTTLSec)
	}

	// 2. DeepSeek 600s model (l.CacheTtlSec=0) at 250s elapsed (350s rem > 65s) must wait.
	dec600, _, _ := decideKeepalive(identity.ConvID("conv-ka"), baseLease("deepseek-chat-1m", 0), convObservation{}, nil, mkInput(nil))
	if dec600.Kind != keepalive.Skip || dec600.Reason != "not_due" || dec600.Timing.EffectiveTTLSec != 600 {
		t.Fatalf("600s model at 250s idle: got (%v, %q, ttl=%d), want (Skip, not_due, 600)", dec600.Kind, dec600.Reason, dec600.Timing.EffectiveTTLSec)
	}

	// 3. Explicit config.CacheTTLSec=300 must override stale lease CacheTtlSec=3600.
	override := 300.0
	decOver, _, _ := decideKeepalive(identity.ConvID("conv-ka"), baseLease("gemini-4-neon-xhigh", 3600), convObservation{}, nil, mkInput(&override))
	if decOver.Kind != keepalive.Fire || decOver.Timing.EffectiveTTLSec != 300 {
		t.Fatalf("explicit config CacheTTLSec=300 must override lease 3600: got (%v, ttl=%d)", decOver.Kind, decOver.Timing.EffectiveTTLSec)
	}
}
