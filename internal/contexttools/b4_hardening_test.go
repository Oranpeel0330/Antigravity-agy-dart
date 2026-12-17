package contexttools

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/mcp"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
	"agy-dart/internal/utf8cap"
)

func TestCtxResumeTwelveLongFailuresValidJSONUnderBudget(t *testing.T) {
	ws := t.TempDir()
	dbPath := filepath.Join(ws, "state.sqlite")
	db, err := store.Open(pathutil.Abs(dbPath), store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}

	sess := identity.SessionID("conv-twelve-long-failures")
	failCode := 1
	passedFalse := false
	excerpt500 := strings.Repeat("E", 500)
	var batchCmds []store.BatchCheckItem
	var failedCmds []store.BatchCheckItem
	for i := 1; i <= 12; i++ {
		scriptName := fmt.Sprintf("scripts/long_verification_script_%02d_aaaaaaaaaaaaa.mjs", i)
		cmd := "node " + scriptName
		name := fmt.Sprintf("check-%02d", i)
		batchCmds = append(batchCmds, store.BatchCheckItem{Name: name, Command: cmd, Cwd: ws})
		failedCmds = append(failedCmds, store.BatchCheckItem{
			Name:           name,
			Command:        cmd,
			Cwd:            ws,
			ExitCode:       &failCode,
			FailureExcerpt: excerpt500,
		})
	}

	if _, err := db.RecordVerification(sess, store.Verification{
		Kind:            "test",
		Command:         batchCmds[0].Command,
		RuleID:          "run_checks",
		ExitCode:        &failCode,
		Passed:          &passedFalse,
		Outcome:         "fail",
		Summary:         "Checks: 0/12 passed, 12 failed",
		FailureExcerpt:  excerpt500,
		Worktree:        ws,
		Cwd:             ws,
		BatchCommands:   batchCmds,
		FailedCommands:  failedCmds,
		BatchTotalCount: 12,
	}); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db2, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db2.Close() }()

	d := Deps{
		Store: func() (*store.DB, error) { return db2, nil },
		Env: &config.MapEnv{
			Vars:    map[string]string{"AGY_DART_DB_PATH": dbPath},
			HomeDir: ws,
			CwdDir:  ws,
		},
		DisableDefaultBrainRoots: true,
	}
	argsJSON, _ := json.Marshal(map[string]any{"cwd": ws, "sessionId": string(sess)})
	pay := d.callResume(context.Background(), mcp.Call{
		Args: argsJSON,
		Meta: mcp.Meta{ConversationID: string(sess)},
	}).Fit(utf8cap.Budget(8800))
	if pay.IsError {
		t.Fatalf("ctx_resume returned error: %s", pay.Text)
	}
	if utf8cap.EscapedLen(pay.Text) > 8800 || len(pay.Text) > 8800 {
		t.Fatalf("ctx_resume exceeded 8800 byte budget: len=%d escaped=%d", len(pay.Text), utf8cap.EscapedLen(pay.Text))
	}

	var doc struct {
		SessionCheckpoint struct {
			LastTest struct {
				UnresolvedCount           int                       `json:"unresolvedCount"`
				UnresolvedFailuresOmitted int                       `json:"unresolvedFailuresOmitted"`
				UnresolvedFailures        []store.UnresolvedFailure `json:"unresolvedFailures"`
				SourceID                  string                    `json:"sourceId"`
			} `json:"lastTest"`
		} `json:"sessionCheckpoint"`
	}
	if err := json.Unmarshal([]byte(pay.Text), &doc); err != nil {
		t.Fatalf("ctx_resume output must be valid JSON: %v\npayload=%s", err, pay.Text)
	}
	lt := doc.SessionCheckpoint.LastTest
	if lt.UnresolvedCount != 12 {
		t.Fatalf("expected unresolvedCount=12, got %d (payload=%s)", lt.UnresolvedCount, pay.Text)
	}
	if len(lt.UnresolvedFailures)+lt.UnresolvedFailuresOmitted != 12 {
		t.Fatalf("expected kept(%d)+omitted(%d)==12", len(lt.UnresolvedFailures), lt.UnresolvedFailuresOmitted)
	}
	if lt.SourceID == "" {
		t.Fatalf("expected sourceId for retrieving omitted failure details, got empty")
	}

	// Under a tighter budget (e.g. 2500B), items must be trimmed structurally with explicit omission count.
	tightPay := d.callResume(context.Background(), mcp.Call{
		Args: argsJSON,
		Meta: mcp.Meta{ConversationID: string(sess)},
	}).Fit(utf8cap.Budget(2500))
	if utf8cap.EscapedLen(tightPay.Text) > 2500 || len(tightPay.Text) > 2500 {
		t.Fatalf("tight ctx_resume exceeded 2500 byte budget: len=%d", len(tightPay.Text))
	}
	var tightDoc struct {
		SessionCheckpoint struct {
			LastTest struct {
				UnresolvedCount           int                       `json:"unresolvedCount"`
				UnresolvedFailuresOmitted int                       `json:"unresolvedFailuresOmitted"`
				UnresolvedFailures        []store.UnresolvedFailure `json:"unresolvedFailures"`
			} `json:"lastTest"`
		} `json:"sessionCheckpoint"`
	}
	if err := json.Unmarshal([]byte(tightPay.Text), &tightDoc); err != nil {
		t.Fatalf("tight ctx_resume output must be valid JSON: %v\npayload=%s", err, tightPay.Text)
	}
	if tightDoc.SessionCheckpoint.LastTest.UnresolvedCount != 12 || tightDoc.SessionCheckpoint.LastTest.UnresolvedFailuresOmitted <= 0 {
		t.Fatalf("expected unresolvedCount=12 and unresolvedFailuresOmitted>0 under tight budget, got %+v", tightDoc.SessionCheckpoint.LastTest)
	}
	if len(tightDoc.SessionCheckpoint.LastTest.UnresolvedFailures)+tightDoc.SessionCheckpoint.LastTest.UnresolvedFailuresOmitted != 12 {
		t.Fatalf("expected tight kept+omitted==12, got %+v", tightDoc.SessionCheckpoint.LastTest)
	}

	srchArgs, _ := json.Marshal(map[string]any{
		"cwd":       ws,
		"sessionId": string(sess),
		"sourceId":  lt.SourceID,
		"queries":   []string{"script_12"},
	})
	srchPay := d.callSearch(context.Background(), mcp.Call{Args: srchArgs}).Fit(utf8cap.Budget(8800))
	if srchPay.IsError || !strings.Contains(srchPay.Text, "script_12") {
		t.Fatalf("expected ctx_search(sourceId=%q) to retrieve script_12 details, got isErr=%v text=%s", lt.SourceID, srchPay.IsError, srchPay.Text)
	}
}
