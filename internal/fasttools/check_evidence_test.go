package fasttools

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/mcp"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
	"agy-dart/internal/workspace"
)

func TestRunChecksNonVerifyingSuccessPreservesFailure(t *testing.T) {
	ws := t.TempDir()
	db, err := store.Open(pathutil.Abs(filepath.Join(t.TempDir(), "checks.db")), store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	env := config.MapEnv{HomeDir: ws, CwdDir: ws}
	cfg := config.NewProvider(env)
	d := Deps{Config: cfg, Workspace: workspace.NewResolver(cfg, env), Store: func() (*store.DB, error) { return db, nil }}
	id := "check-owner"
	exit := 1
	if _, err := db.RecordVerification("check-owner", store.Verification{Kind: "test", Command: "node --test a.js", Summary: "failing", ExitCode: &exit, Worktree: ws}); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(map[string]any{"cwd": ws, "commands": []map[string]string{{"name": "test:unit", "command": "echo ok"}}})
	result := findTool(t, d, "run_checks").Call(t.Context(), mcp.Call{Args: raw, Meta: mcp.Meta{ConversationID: id}}).Fit(defaultInlineCap)
	if result.IsError || !strings.Contains(result.Text, "1/1 passed") {
		t.Fatalf("command output lost: %s", result.Text)
	}
	cp, err := db.Checkpoint("check-owner")
	if err != nil || cp.LastTest == nil || cp.LastTest.OK || cp.LastTest.Command != "node --test a.js" {
		t.Fatalf("non-verification replaced failure: %+v, %v", cp.LastTest, err)
	}
}
