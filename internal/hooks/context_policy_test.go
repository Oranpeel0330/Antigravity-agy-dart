package hooks

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"agy-dart/internal/config"
	"agy-dart/internal/lease"
	"agy-dart/internal/notify"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/proc"
	"agy-dart/internal/store"
)

type fakeStopRemote struct {
	msgs []notify.Message
}

func (f *fakeStopRemote) Send(_ context.Context, msg notify.Message) error {
	f.msgs = append(f.msgs, msg)
	return nil
}

func (f *fakeStopRemote) TestSend(_ context.Context) error { return nil }
func (f *fakeStopRemote) State() notify.BreakerState       { var s notify.BreakerState; return s }

func TestPreInvocationAndStopModelProfileAndCalibration(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	dbAbs, _ := pathutil.Resolve("", dbPath)
	nowMs := time.Date(2026, 12, 28, 9, 30, 0, 0, time.UTC).UnixMilli()

	// Seed calibration history for gemini-4-512k (empirical 3600s).
	db, err := store.Open(dbAbs, store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SetMeta(db.Q, store.KeyTTLCalibration("gemini-4-512k"), store.TTLCalibrationRecord{
		V:         1,
		ProfileID: "gemini-4-512k",
		Warm: []store.TTLSample{
			{GapSec: 2665, AtMs: nowMs - 3600*1000, Conv: "prev-1"},
			{GapSec: 2700, AtMs: nowMs - 1800*1000, Conv: "prev-2"},
		},
		Cold:      []store.TTLSample{{GapSec: 9088, AtMs: nowMs - 1200*1000, Conv: "prev-3"}},
		UpdatedTs: nowMs - 1200*1000,
	}); err != nil {
		t.Fatal(err)
	}
	_ = db.Close()

	runPre := func(payload map[string]any, atMs int64) map[string]any {
		t.Helper()
		env := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                   dbPath,
				"AGY_DART_STALL_WATCHDOG":            "1",
				"AGY_DART_CACHE_WATCH":               "1",
				"AGY_DART_CACHE_WATCH_INLINE_ALERTS": "1",
			},
			HomeDir: tmp,
			CwdDir:  tmp,
		}
		raw, _ := json.Marshal(payload)
		var out, errBuf bytes.Buffer
		code := runHandler(PreInvocation, preInvocationHandler{}, proc.Stdio{In: bytes.NewReader(raw), Out: &out, Err: &errBuf}, env, func() int64 { return atMs })
		return assertSingleJSONLineZeroStderr(t, code, out.String(), errBuf.String())
	}

	// 1. PreInvocation on Neon at 186k: must NOT trigger 130k/160k inline alert and must populate 512k / 3600s on lease.
	neonTx := filepath.Join(tmp, "neon.jsonl")
	baseT := time.UnixMilli(nowMs - 600*1000).UTC()
	_ = os.WriteFile(neonTx, []byte(
		`{"type":"PLANNER_RESPONSE","model":"gemini-4-neon-xhigh","created_at":"`+baseT.Format(time.RFC3339Nano)+`","input_tokens":186000,"cache_read_tokens":0,"output_tokens":50}`+"\n",
	), 0o644)

	preRes := runPre(map[string]any{
		"conversationId": "conv-neon",
		"cwd":            tmp,
		"transcriptPath": neonTx,
	}, nowMs)
	if _, hasMsg := preRes["systemMessage"]; hasMsg {
		t.Fatalf("Neon at 186k/512k (36%%) must not fire inline alert, got %v", preRes)
	}

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	lNeon, ok, _ := store.GetMeta(db.Q, store.KeyWatchdogLease("conv-neon"))
	_ = db.Close()
	if !ok || lNeon.Model != "gemini-4-neon-xhigh" || lNeon.WindowTokens != 512000 || lNeon.WarnTokens != 332800 || lNeon.CriticalTokens != 409600 || lNeon.CacheTtlSec != 3600 || lNeon.TtlSource != "empirical" {
		t.Fatalf("unexpected Neon lease populated by PreInvocation: ok=%v lease=%+v", ok, lNeon)
	}

	// 2. PreInvocation after /compact must not resurrect 445k pre-compaction tokens.
	compTx := filepath.Join(tmp, "compact.jsonl")
	_ = os.WriteFile(compTx, []byte(
		`{"type":"PLANNER_RESPONSE","model":"gemini-4-neon-xhigh","input_tokens":445235,"output_tokens":50}`+"\n"+
			`{"type":"CHECKPOINT","content":"Compacted"}`+"\n",
	), 0o644)
	_ = runPre(map[string]any{
		"conversationId": "conv-comp",
		"cwd":            tmp,
		"transcriptPath": compTx,
	}, nowMs)
	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	lComp, _, _ := store.GetMeta(db.Q, store.KeyWatchdogLease("conv-comp"))
	_ = db.Close()
	if lComp.ContextTokens != 0 {
		t.Fatalf("compacted conversation resurrected ContextTokens=%d, want 0", lComp.ContextTokens)
	}

	// 3. Stop model-switch guard (Claude -> Neon with delayed stale Claude transcript retains Neon).
	desk := &fakeStopDesktop{}
	rem := &fakeStopRemote{}
	sh := stopHandler{desktop: desk, remote: rem}
	runStop := func(payload map[string]any, atMs int64) {
		t.Helper()
		env := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                  dbPath,
				"AGY_DART_STALL_WATCHDOG":           "1",
				"AGY_DART_WATERMARK_DESKTOP_NOTIFY": "1",
				"AGY_DART_REMOTE_NOTIFY":            "1",
			},
			HomeDir: tmp,
			CwdDir:  tmp,
		}
		raw, _ := json.Marshal(payload)
		var out, errBuf bytes.Buffer
		code := runHandler(Stop, sh, proc.Stdio{In: bytes.NewReader(raw), Out: &out, Err: &errBuf}, env, func() int64 { return atMs })
		assertSingleJSONLineZeroStderr(t, code, out.String(), errBuf.String())
	}

	staleClaudeTx := filepath.Join(tmp, "stale-claude.jsonl")
	_ = os.WriteFile(staleClaudeTx, []byte(
		`{"type":"PLANNER_RESPONSE","model":"claude-sonnet-4","created_at":"`+time.UnixMilli(nowMs-60*1000).UTC().Format(time.RFC3339Nano)+`","input_tokens":180000,"output_tokens":50}`+"\n",
	), 0o644)
	_ = runPre(map[string]any{
		"conversationId": "conv-switch",
		"cwd":            tmp,
		"model":          "gemini-4-neon-xhigh",
		"contextTokens":  180000,
	}, nowMs)
	runStop(map[string]any{
		"conversationId": "conv-switch",
		"cwd":            tmp,
		"transcriptPath": staleClaudeTx,
	}, nowMs+1000)

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	lSw, _, _ := store.GetMeta(db.Q, store.KeyWatchdogLease("conv-switch"))
	_ = db.Close()
	if lSw.Model != "gemini-4-neon-xhigh" || lSw.WindowTokens != 512000 || lSw.Watermark != "ok" {
		t.Fatalf("stale Claude transcript rolled back Neon model: %+v", lSw)
	}
	if len(desk.msgs) != 0 || len(rem.msgs) != 0 {
		t.Fatalf("180k on Neon must not send watermark notification: desk=%d rem=%d", len(desk.msgs), len(rem.msgs))
	}

	// 4. Switch Neon -> Claude with fresh Claude transcript updates model/window/TTL and fires critical notification with Metrics.
	freshClaudeTx := filepath.Join(tmp, "fresh-claude.jsonl")
	_ = os.WriteFile(freshClaudeTx, []byte(
		`{"type":"PLANNER_RESPONSE","model":"claude-sonnet-4","created_at":"`+time.UnixMilli(nowMs+5000).UTC().Format(time.RFC3339Nano)+`","input_tokens":175000,"output_tokens":50}`+"\n",
	), 0o644)
	runStop(map[string]any{
		"conversationId": "conv-switch",
		"cwd":            tmp,
		"transcriptPath": freshClaudeTx,
	}, nowMs+6000)

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	lSw, _, _ = store.GetMeta(db.Q, store.KeyWatchdogLease("conv-switch"))
	_ = db.Close()
	if lSw.Model != "claude-sonnet-4" || lSw.WindowTokens != 200000 || lSw.CacheTtlSec != 300 || lSw.Watermark != "critical" {
		t.Fatalf("Neon -> Claude switch did not clear old limits/TTL: %+v", lSw)
	}
	if len(rem.msgs) != 1 || rem.msgs[0].Metrics["contextTokens"] != 175000 || rem.msgs[0].Metrics["windowTokens"] != 200000 {
		t.Fatalf("remote critical notification missing Metrics: %+v", rem.msgs)
	}

	// 5. Downward critical -> warn -> critical persists warn silently, then re-notifies on critical, and dedupes repeat critical.
	runStop(map[string]any{
		"conversationId": "conv-switch",
		"cwd":            tmp,
		"model":          "gemini-4-neon-xhigh",
		"contextTokens":  350000, // warn on 512k (332800..409599)
	}, nowMs+10000)
	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	lSw, _, _ = store.GetMeta(db.Q, store.KeyWatchdogLease("conv-switch"))
	_ = db.Close()
	if lSw.Watermark != "warn" {
		t.Fatalf("downward critical -> warn was not persisted, got %q", lSw.Watermark)
	}
	if len(desk.msgs) != 1 {
		t.Fatalf("downward transition must not notify, got %d", len(desk.msgs))
	}

	runStop(map[string]any{
		"conversationId": "conv-switch",
		"cwd":            tmp,
		"model":          "gemini-4-neon-xhigh",
		"contextTokens":  420000, // critical on 512k
	}, nowMs+12000)
	if len(desk.msgs) != 2 || len(rem.msgs) != 2 {
		t.Fatalf("warn -> critical must re-notify: desk=%d rem=%d", len(desk.msgs), len(rem.msgs))
	}
	// Repeat critical Stop must be deduped.
	runStop(map[string]any{
		"conversationId": "conv-switch",
		"cwd":            tmp,
		"model":          "gemini-4-neon-xhigh",
		"contextTokens":  420000,
	}, nowMs+13000)
	if len(desk.msgs) != 2 || len(rem.msgs) != 2 {
		t.Fatalf("repeat critical Stop must be deduped: desk=%d rem=%d", len(desk.msgs), len(rem.msgs))
	}

	// 6. Stop persists a new >=180s warm gap into ttl_calibration and dedupes on repeat Stop.
	calTx := filepath.Join(tmp, "cal-obs.jsonl")
	t0 := time.UnixMilli(nowMs + 20000).UTC()
	t1 := t0.Add(720 * time.Second)
	_ = os.WriteFile(calTx, []byte(
		`{"type":"PLANNER_RESPONSE","model":"deepseek-chat-1m","created_at":"`+t0.Format(time.RFC3339Nano)+`","input_tokens":15000,"cache_read_tokens":0,"output_tokens":20}`+"\n"+
			`{"type":"PLANNER_RESPONSE","model":"deepseek-chat-1m","created_at":"`+t1.Format(time.RFC3339Nano)+`","input_tokens":3000,"cache_read_tokens":15000,"output_tokens":20}`+"\n",
	), 0o644)
	runStop(map[string]any{
		"conversationId": "conv-cal",
		"cwd":            tmp,
		"transcriptPath": calTx,
	}, t1.UnixMilli()+1000)

	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	calRec, hasCal, _ := store.GetMeta(db.Q, store.KeyTTLCalibration("deepseek-1m"))
	_ = db.Close()
	if !hasCal || len(calRec.Warm) != 1 || calRec.Warm[0].GapSec != 720 {
		t.Fatalf("expected persisted 720s warm sample for deepseek-1m, has=%v rec=%+v", hasCal, calRec)
	}
	firstUpdated := calRec.UpdatedTs
	// Repeat Stop with same transcript must NOT rewrite/bump UpdatedTs.
	runStop(map[string]any{
		"conversationId": "conv-cal",
		"cwd":            tmp,
		"transcriptPath": calTx,
	}, t1.UnixMilli()+9000)
	db, _ = store.Open(dbAbs, store.MustExist, store.HookProfile)
	calRec2, _, _ := store.GetMeta(db.Q, store.KeyTTLCalibration("deepseek-1m"))
	_ = db.Close()
	if calRec2.UpdatedTs != firstUpdated || len(calRec2.Warm) != 1 {
		t.Fatalf("duplicate Stop observation mutated calibration record: prev=%+v cur=%+v", calRec, calRec2)
	}
	var _ lease.Lease
}
