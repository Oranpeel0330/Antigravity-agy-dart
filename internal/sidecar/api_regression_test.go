package sidecar

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	agydart "agy-dart"
	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/store"
	"agy-dart/internal/watchdog"
)

func TestSidecarAPIRegressions(t *testing.T) {
	ctx := context.Background()
	db := newTestDB(t)
	now := int64(1_700_000_000_000)
	env := config.MapEnv{
		HomeDir: t.TempDir(),
		CwdDir:  t.TempDir(),
		Vars: map[string]string{
			"AGY_DART_DISABLE_POPOUT_SPAWN":    "1",
			"AGY_DART_WATCHDOG_DESKTOP_NOTIFY": "1",
		},
	}
	cfg := config.NewProvider(env)
	desk := &fakeDesktopNotifier{}
	focused := 0
	wd := watchdog.New(watchdog.Deps{
		DB:        db,
		Config:    cfg,
		Host:      &fakeConversations{},
		Notifiers: watchdog.Notifiers{Desktop: desk},
		NowWallMs: func() int64 { return now },
		NowMono:   func() time.Duration { return 10 * time.Second },
		FocusFn: func(_ context.Context, _ watchdog.FocusRequest) error {
			focused++
			return nil
		},
	})
	popMgr := NewPopoutManager(env, ModeStandalone, "", "tok-reg", nil)
	popMgr.SetBaseURL("http://127.0.0.1:44444")
	t.Cleanup(popMgr.Close)

	svc := NewService(ServiceDeps{DB: db, Watchdog: wd, Config: cfg, Env: env, Popout: popMgr})
	page, err := NewPageRenderer(agydart.Dashboard(), "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	h := NewHandler(svc.Routes(), StandaloneFront("tok-reg"), agydart.Dashboard(), page, nil)

	post := func(path, body string) (int, map[string]any) {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		req.Host = "127.0.0.1:8765"
		req.Header.Set("X-Agy-Dart-Token", "tok-reg")
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		var out map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("%s invalid json: %v (%s)", path, err, rec.Body.String())
		}
		return rec.Code, out
	}

	doc := strings.Repeat("中", 90)
	if _, err := db.IndexContent(store.IndexInput{SessionID: "s-utf8", Worktree: "/tmp/ws", Kind: "text", Label: "cjk", Content: doc}); err != nil {
		t.Fatal(err)
	}
	code, sr := post("/api/search", `{"query":"`+doc+`","sessionId":"s-utf8"}`)
	if code != 200 || sr["totalMatches"] != float64(1) {
		t.Fatalf("CJK search failed: code=%d resp=%v", code, sr)
	}

	for _, bad := range []string{`{"cutoffBytes":1e30}`, `{"cutoffBytes":1.5}`, `{"cutoffBytes":-1}`, `{"cutoffBytes":1073741825}`} {
		c, _ := post("/api/cutoff", bad)
		if c != http.StatusBadRequest {
			t.Errorf("cutoff %s: got %d, want 400", bad, c)
		}
	}

	if err := store.SetMeta(db.Q, store.KeyUIAppearance(), store.UIAppearance{
		Theme:           "mocha",
		Palette:         "sakura",
		Lang:            "zh",
		HandoffGreeting: `{"mode":"partner"}`,
	}); err != nil {
		t.Fatal(err)
	}
	code, mResp := post("/api/maintenance", `{"action":"uiAppearance","theme":"light"}`)
	if code != 200 {
		t.Fatalf("uiAppearance merge failed: %d %v", code, mResp)
	}
	app := mResp["appearance"].(map[string]any)
	if app["theme"] != "light" || app["palette"] != "sakura" || app["lang"] != "zh" || app["handoffGreeting"] != `{"mode":"partner"}` {
		t.Fatalf("uiAppearance wiped omitted fields: %v", app)
	}

	code, _ = post("/api/popout", `{"action":"bogus","alwaysOnTop":true}`)
	if code != http.StatusBadRequest {
		t.Fatalf("bogus popout action: got %d, want 400", code)
	}
	if popMgr.Status().AlwaysOnTop {
		t.Fatal("bogus popout action mutated alwaysOnTop to true")
	}

	code, popOpen := post("/api/popout", `{"action":"open","hostOnly":false,"showQuota":false,"autoLaunch":true}`)
	if code != 200 || popOpen["hostOnly"] != false || popOpen["showQuota"] != false || popOpen["autoLaunch"] != true {
		t.Fatalf("popout open dropped flags: code=%d resp=%v", code, popOpen)
	}

	post("/api/exemptions", `{"action":"add","ext":".foo"}`)
	post("/api/exemptions", `{"action":"add","ext":".foo"}`)
	code, ex := post("/api/exemptions", `{"action":"toggleCategory","ext":"images"}`)
	if code != 200 || len(ex["exemptions"].([]any)) != 1+len(exemptionCategories["images"]) {
		t.Fatalf("exemptions toggleCategory on failed: code=%d resp=%v", code, ex)
	}
	code, ex = post("/api/exemptions", `{"action":"toggleCategory","ext":"images"}`)
	if code != 200 || len(ex["exemptions"].([]any)) != 1 {
		t.Fatalf("exemptions toggleCategory off failed: code=%d resp=%v", code, ex)
	}
	code, ex = post("/api/exemptions", `{"action":"reset"}`)
	if code != 200 || len(ex["exemptions"].([]any)) != 0 {
		t.Fatalf("exemptions reset failed: code=%d resp=%v", code, ex)
	}

	code, _ = post("/api/remote-notify", `{"action":"save","channel":"slack","webhook":"https://example.com/first","cooldownSec":90}`)
	if code != 200 {
		t.Fatalf("remote-notify initial save failed: %d", code)
	}
	rnCfg, ok, err := store.GetMeta(db.Q, store.KeyRemoteNotifyConfig())
	if err != nil || !ok || !rnCfg.Enabled || rnCfg.Channel != "slack" || rnCfg.Webhook != "https://example.com/first" || rnCfg.URL != "https://example.com/first" || rnCfg.CooldownSec != 90 {
		t.Fatalf("remote-notify default enabled mismatch: ok=%v err=%v cfg=%+v", ok, err, rnCfg)
	}

	code, _ = post("/api/remote-notify", `{"action":"save","channel":"webhook","url":"https://example.com/hook","enabled":false,"cooldownSec":120}`)
	if code != 200 {
		t.Fatalf("remote-notify save failed: %d", code)
	}
	rnCfg, ok, err = store.GetMeta(db.Q, store.KeyRemoteNotifyConfig())
	if err != nil || !ok || rnCfg.Enabled || rnCfg.URL != "https://example.com/hook" || rnCfg.CooldownSec != 120 {
		t.Fatalf("remote-notify config mismatch: ok=%v err=%v cfg=%+v", ok, err, rnCfg)
	}

	code, _ = post("/api/remote-notify", `{"action":"save","cooldownSec":60}`)
	if code != 200 {
		t.Fatalf("remote-notify partial cooldown update failed: %d", code)
	}
	rnCfg, ok, err = store.GetMeta(db.Q, store.KeyRemoteNotifyConfig())
	if err != nil || !ok || rnCfg.Enabled || rnCfg.Channel != "webhook" || rnCfg.Webhook != "https://example.com/hook" || rnCfg.URL != "https://example.com/hook" || rnCfg.CooldownSec != 60 {
		t.Fatalf("remote-notify partial cooldown did not preserve prior fields: ok=%v err=%v cfg=%+v", ok, err, rnCfg)
	}

	code, _ = post("/api/remote-notify", `{"action":"save","webhook":"https://example.com/second"}`)
	if code != 200 {
		t.Fatalf("remote-notify partial webhook update failed: %d", code)
	}
	rnCfg, ok, err = store.GetMeta(db.Q, store.KeyRemoteNotifyConfig())
	if err != nil || !ok || rnCfg.Enabled || rnCfg.Channel != "webhook" || rnCfg.Webhook != "https://example.com/second" || rnCfg.URL != "https://example.com/second" || rnCfg.CooldownSec != 60 {
		t.Fatalf("remote-notify partial webhook did not preserve prior fields: ok=%v err=%v cfg=%+v", ok, err, rnCfg)
	}

	code, _ = post("/api/remote-notify", `{"action":"save","enabled":null}`)
	if code != 400 {
		t.Fatalf("remote-notify enabled=null expected 400, got %d", code)
	}

	code, kaResp := post("/api/watchdog/action", `{"action":"setGlobalKeepalive","maxCount":5,"enabled":false}`)
	if code != 200 || kaResp["globalTtlKeepaliveMaxCount"] != float64(0) {
		t.Fatalf("setGlobalKeepalive enabled=false failed: code=%d resp=%v", code, kaResp)
	}

	cid := identity.ConvID("conv-wd-reg-1")
	if err := db.Update(ctx, func(tx *store.Tx) error {
		return store.SetMeta(tx.Q, store.KeyWatchdogLease(cid), lease.Lease{
			V: 1, ConversationID: cid, Phase: lease.LLMInflight,
			UpdatedTs: now - 200_000, PhaseChangedTs: now - 200_000, LastHeartbeatTs: now - 200_000,
		})
	}); err != nil {
		t.Fatal(err)
	}
	post("/api/watchdog/action", `{"action":"setDesktopNotify","enabled":false}`)
	wd.Tick(ctx)
	if len(desk.msgs) != 0 {
		t.Fatalf("setDesktopNotify=false did not suppress alert: %+v", desk.msgs)
	}
	code, snResp := post("/api/watchdog/action", `{"action":"snooze","conversationId":"conv-wd-reg-1","snoozeSec":60}`)
	if code != 200 || snResp["snoozedUntilTs"] != float64(now+60_000) {
		t.Fatalf("snoozeSec=60 failed: code=%d resp=%v", code, snResp)
	}
	code, _ = post("/api/watchdog/action", `{"action":"setConvKeepalive","conversationId":"conv-wd-reg-1","enabled":false,"maxCount":7,"intervalSec":120}`)
	if code != 200 {
		t.Fatalf("setConvKeepalive failed: %d", code)
	}
	for _, act := range []string{"setTtlKeepalive", "resetTtlKeepalive", "resetTtlKeepaliveOverride", "setConvKeepalive"} {
		badExtra := ""
		okExtra := ""
		if act == "setTtlKeepalive" || act == "setConvKeepalive" {
			badExtra = `,"enabled":false`
			okExtra = `,"enabled":true`
		}
		badConvs := []string{"global", "GLOBAL", " global ", "all", "ALL", "app", "lifetime", "../evil"}
		if act == "setConvKeepalive" {
			badConvs = append([]string{"", "   ", "default", "DEFAULT", " default "}, badConvs...)
		}
		for _, badConv := range badConvs {
			c, resp := post("/api/watchdog/action", `{"action":"`+act+`","conversationId":"`+badConv+`"`+badExtra+`}`)
			if c != http.StatusBadRequest {
				t.Errorf("%s(%q): got %d (%v), want 400", act, badConv, c, resp)
			}
			if errMsg, _ := resp["error"].(string); !strings.Contains(errMsg, "Invalid 'conversationId' value") {
				t.Errorf("%s(%q) error = %q, want Invalid 'conversationId' value", act, badConv, errMsg)
			}
		}
		okConvs := []string{"", "default", "DEFAULT", " default ", "__unbound__", " __unbound__ ", "conv-global-1", "conv-123"}
		if act == "setConvKeepalive" {
			okConvs = []string{"__unbound__", " __unbound__ ", "conv-global-1", "conv-123"}
		}
		for _, okConv := range okConvs {
			c, resp := post("/api/watchdog/action", `{"action":"`+act+`","conversationId":"`+okConv+`"`+okExtra+`}`)
			if c != http.StatusOK {
				t.Errorf("%s(%q): got %d (%v), want 200", act, okConv, c, resp)
			}
		}
	}
	ks, ok, err := store.GetMeta(db.Q, store.KeyKeepaliveConv(cid))
	if err != nil || !ok || ks.Enabled == nil || *ks.Enabled || ks.MaxCount == nil || *ks.MaxCount != 7 || ks.IntervalSec == nil || *ks.IntervalSec != 120 {
		t.Fatalf("setConvKeepalive dropped fields: ok=%v err=%v ks=%+v", ok, err, ks)
	}
	code, _ = post("/api/watchdog/action", `{"action":"focus","conversationId":"conv-wd-reg-1","skipOSFocus":true}`)
	if code != 200 || focused != 0 {
		t.Fatalf("focus skipOSFocus=true failed: code=%d focused=%d", code, focused)
	}

	code, ho := post("/api/handoff", `{"scope":"conversation","conversationId":"conv-wd-reg-1","conversationConfirmed":true,"mode":"agent","includeHandoffPrompt":true}`)
	if code != 200 || ho["scope"] != "conversation" || ho["conversationId"] != "conv-wd-reg-1" || ho["confirmedConversation"] != true {
		t.Fatalf("handoff envelope mismatch: code=%d resp=%v", code, ho)
	}
	if md, _ := ho["markdown"].(string); strings.TrimSpace(md) == "" {
		t.Fatalf("handoff missing top-level markdown: %v", ho)
	}
	if hp, _ := ho["handoffPrompt"].(map[string]any); hp == nil || hp["en"] == "" || hp["zh"] == "" {
		t.Fatalf("handoff missing handoffPrompt: %v", ho["handoffPrompt"])
	}
	if cc, _ := ho["compactCommand"].(map[string]any); cc == nil || cc["en"] == "" || cc["zh"] == "" {
		t.Fatalf("handoff missing compactCommand: %v", ho["compactCommand"])
	}

	macEnv := buildMacOSIslandEnv("http://127.0.0.1:54321", "secret-tok", PopoutStatus{Theme: "light", Palette: "macaron", Lang: "en"}, PopoutRequest{}, 1234)
	macMap := envSliceToMap(macEnv)
	if strings.Contains(macMap["AGY_DART_ISLAND_URL"], "token=") {
		t.Fatalf("buildMacOSIslandEnv leaked token in URL: %q", macMap["AGY_DART_ISLAND_URL"])
	}
}

func TestPopoutManagerSidecarAppCloseClearsURLForReopen(t *testing.T) {
	env := config.MapEnv{Vars: map[string]string{"AGY_DART_DISABLE_POPOUT_SPAWN": "1"}}
	pm := NewPopoutManager(env, ModeSidecarApp, "", "", func(_ string) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("alive"))
		})
	})
	t.Cleanup(pm.Close)

	st1 := pm.Handle(context.Background(), PopoutRequest{Action: "open"})
	r1, err := http.Get(st1.PopoutURL)
	if err != nil {
		t.Fatalf("first open unreachable: %v", err)
	}
	r1.Body.Close()

	pm.Handle(context.Background(), PopoutRequest{Action: "close"})
	st2 := pm.Handle(context.Background(), PopoutRequest{Action: "open"})
	r2, err := http.Get(st2.PopoutURL)
	if err != nil {
		t.Fatalf("reopen after close unreachable: url=%s err=%v", st2.PopoutURL, err)
	}
	r2.Body.Close()
}

func TestIsReservedIslandConvIDIncludesGlobal(t *testing.T) {
	for _, id := range []string{"", "default", "__unbound__", "all", "app", "lifetime", "global", "GLOBAL", " Global "} {
		if !isReservedIslandConvID(id) {
			t.Errorf("isReservedIslandConvID(%q) = false, want true", id)
		}
	}
	if isReservedIslandConvID("conv-global-1") {
		t.Errorf("isReservedIslandConvID(%q) = true, want false", "conv-global-1")
	}
}
