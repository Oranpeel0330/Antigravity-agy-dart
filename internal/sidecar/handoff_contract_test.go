package sidecar

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"agy-dart/internal/handoff"
	"agy-dart/internal/identity"
	"agy-dart/internal/store"
)

func TestHandleHandoffContractAndSecurity(t *testing.T) {
	const tok = "0123456789abcdef0123456789abcdef0123456789abcdef"
	h, _, _, db := newTestSetup(t, ModeStandalone, tok)

	convID := identity.ConvID("conv-handoff-contract-1")
	wsDir := t.TempDir()
	if err := store.SetMeta(db.Q, store.KeySessionWorkspace(convID), store.SessionWorkspace{
		Cwd:       wsDir,
		UpdatedTs: 1000,
	}); err != nil {
		t.Fatal(err)
	}
	if err := store.SetMeta(db.Q, store.KeyUIAppearance(), store.UIAppearance{
		Theme:           "light",
		Palette:         "macaron",
		Lang:            "zh",
		HandoffGreeting: "partner",
	}); err != nil {
		t.Fatal(err)
	}
	exitCode := 1
	passedFalse := false
	if _, err := db.Q.RecordVerification(identity.SessionID(convID), store.Verification{
		Kind:           "test",
		Name:           "unit-test",
		Command:        "go test ./internal/sidecar",
		ExitCode:       &exitCode,
		Passed:         &passedFalse,
		Summary:        "FAIL TestHandleHandoff",
		FailureExcerpt: "FAIL TestHandleHandoff\nextra detail",
	}); err != nil {
		t.Fatal(err)
	}

	post := func(body string) (int, map[string]any) {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/handoff", strings.NewReader(body))
		req.Host = "127.0.0.1:8765"
		req.Header.Set("X-Agy-Dart-Token", tok)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		var out map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode (%s): %v (%s)", body, err, rec.Body.String())
		}
		return rec.Code, out
	}

	code, promptResp := post(`{"scope":"conversation","conversationId":"conv-handoff-contract-1","conversationConfirmed":true,"mode":"agent","includeHandoffPrompt":true}`)
	if code != http.StatusOK {
		t.Fatalf("prompt payload HTTP %d: %v", code, promptResp)
	}
	if promptResp["scope"] != "conversation" || promptResp["conversationId"] != string(convID) {
		t.Fatalf("unexpected scope/conversationId: %v", promptResp)
	}
	if promptResp["confirmedConversation"] != true || promptResp["secretRedactionEnabled"] != true {
		t.Fatalf("expected confirmedConversation=true and secretRedactionEnabled=true: %v", promptResp)
	}
	if sampled, _ := promptResp["sampledAt"].(string); sampled == "" {
		t.Fatalf("expected non-empty sampledAt: %v", promptResp)
	}
	anchors, ok := promptResp["anchors"].(map[string]any)
	if !ok || anchors["confirmed"] != true || anchors["conversationId"] != string(convID) {
		t.Fatalf("unexpected anchors: %v", promptResp["anchors"])
	}
	if _, ok := anchors["failingChecks"].([]any); !ok {
		t.Fatalf("expected failingChecks in anchors: %v", anchors)
	}
	hp, ok := promptResp["handoffPrompt"].(map[string]any)
	if !ok {
		t.Fatalf("missing handoffPrompt: %v", promptResp)
	}
	zhPrompt, _ := hp["zh"].(string)
	enPrompt, _ := hp["en"].(string)
	if !strings.Contains(zhPrompt, "伙伴") || !strings.Contains(enPrompt, "Partner") {
		t.Fatalf("expected stored partner greeting in handoffPrompt, got zh=%q en=%q", zhPrompt, enPrompt)
	}

	code, fullResp := post(`{"scope":"conversation","conversationId":"conv-handoff-contract-1","conversationConfirmed":true,"mode":"full"}`)
	if code != http.StatusOK {
		t.Fatalf("full payload HTTP %d: %v", code, fullResp)
	}
	md, _ := fullResp["markdown"].(string)
	if md == "" || int(fullResp["bytes"].(float64)) != len(md) {
		t.Fatalf("markdown/bytes mismatch: bytes=%v len=%d", fullResp["bytes"], len(md))
	}
	if _, hasPrompt := fullResp["handoffPrompt"]; hasPrompt {
		t.Fatalf("mode=full must not emit handoffPrompt")
	}
	cc, ok := fullResp["compactCommand"].(map[string]any)
	if !ok || cc["zh"] == "" || cc["en"] == "" {
		t.Fatalf("expected compactCommand {zh,en}, got %v", fullResp["compactCommand"])
	}

	code, compactResp := post(`{"scope":"conversation","conversationId":"conv-handoff-contract-1","conversationConfirmed":true,"mode":"agent"}`)
	if code != http.StatusOK {
		t.Fatalf("compact payload HTTP %d: %v", code, compactResp)
	}
	if _, hasPrompt := compactResp["handoffPrompt"]; hasPrompt {
		t.Fatalf("omitted includeHandoffPrompt must not emit handoffPrompt")
	}
	ccAgent, ok := compactResp["compactCommand"].(map[string]any)
	if !ok {
		t.Fatalf("missing compactCommand in agent mode: %v", compactResp)
	}
	if !strings.Contains(ccAgent["en"].(string), "go test ./internal/sidecar") {
		t.Fatalf("expected failing check in compactCommand.en, got %q", ccAgent["en"])
	}

	for _, body := range []string{
		`{"scope":"conversation","conversationId":"__unbound__","conversationConfirmed":true,"mode":"agent","includeHandoffPrompt":true}`,
		`{"scope":"conversation","conversationId":"default","mode":"agent","includeHandoffPrompt":true}`,
		`{"scope":"conversation","conversationId":"../escape","conversationConfirmed":true,"mode":"agent","includeHandoffPrompt":true}`,
		`{"scope":"conversation","conversationId":"conv-handoff-contract-1","conversationConfirmed":false,"mode":"agent","includeHandoffPrompt":true}`,
		`{"scope":"app","conversationId":"conv-handoff-contract-1","conversationConfirmed":true,"mode":"agent","includeHandoffPrompt":true}`,
	} {
		code, resp := post(body)
		if code != http.StatusOK {
			t.Fatalf("body=%s HTTP %d: %v", body, code, resp)
		}
		if resp["confirmedConversation"] != false {
			t.Fatalf("body=%s expected confirmedConversation=false, got %v", body, resp["confirmedConversation"])
		}
		anc := resp["anchors"].(map[string]any)
		if anc["confirmed"] != false {
			t.Fatalf("body=%s expected anchors.confirmed=false, got %v", body, anc)
		}
		if _, leaked := anc["workspace"]; leaked {
			t.Fatalf("body=%s leaked workspace in unconfirmed anchors: %v", body, anc)
		}
		if _, leaked := anc["failingChecks"]; leaked {
			t.Fatalf("body=%s leaked failingChecks in unconfirmed anchors: %v", body, anc)
		}
		if md, _ := resp["markdown"].(string); strings.Contains(md, "FAIL TestHandleHandoff") {
			t.Fatalf("body=%s leaked conversation verification failure into unconfirmed/aggregate markdown: %q", body, md)
		}
		if cc, ok := resp["compactCommand"].(map[string]any); ok {
			if zh, _ := cc["zh"].(string); strings.Contains(zh, "FAIL TestHandleHandoff") || strings.Contains(zh, "go test ./internal/sidecar") {
				t.Fatalf("body=%s leaked conversation verification into compactCommand.zh: %q", body, zh)
			}
			if en, _ := cc["en"].(string); strings.Contains(en, "FAIL TestHandleHandoff") || strings.Contains(en, "go test ./internal/sidecar") {
				t.Fatalf("body=%s leaked conversation verification into compactCommand.en: %q", body, en)
			}
		}
		hp := resp["handoffPrompt"].(map[string]any)
		if hp["zh"] != "" || hp["en"] != "" {
			t.Fatalf("body=%s expected empty handoffPrompt, got %v", body, hp)
		}
	}

	for _, body := range []string{
		`{"conversationConfirmed":123}`,
		`{"conversationConfirmed":"maybe"}`,
		`{"confirmed":[]}`,
		`{"includeHandoffPrompt":{"bad":true}}`,
		`{"fromSidecarHost":"nope"}`,
		`{"includeSafety":42}`,
	} {
		code, _ := post(body)
		if code != http.StatusBadRequest {
			t.Fatalf("body=%s: got HTTP %d, want 400", body, code)
		}
	}

	sparse := handoff.Brief{SessionID: "s"}
	if got := buildCompactCommand(sparse, true, "en"); !strings.HasPrefix(got, "/compact Preserve current task goal") {
		t.Fatalf("sparse compactCommand.en = %q", got)
	}
	big := handoff.Brief{
		OpenTasks: []string{strings.Repeat("甲", 300), strings.Repeat("乙", 300), strings.Repeat("丙", 300)},
	}
	gotBig := buildCompactCommand(big, true, "zh")
	if len([]rune(gotBig)) > compactCommandMaxRunes {
		t.Fatalf("compactCommand exceeded %d runes: got %d", compactCommandMaxRunes, len([]rune(gotBig)))
	}
}
