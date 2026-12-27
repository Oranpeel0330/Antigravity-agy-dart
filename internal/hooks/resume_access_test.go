package hooks

import (
	"encoding/json"
	"path/filepath"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

func TestPostResumeClearsOnlyConfirmedOwner(t *testing.T) {
	ws := t.TempDir()
	path := filepath.Join(ws, "store.db")
	env := config.MapEnv{Vars: map[string]string{"AGY_DART_DB_PATH": path, "AGY_DART_DISABLE_STALL_WATCHDOG": "1"}, CwdDir: ws, HomeDir: ws}
	db, err := store.Open(pathutil.Abs(path), store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, tc := range []struct {
		name, direct, query, reply string
		failed, wrapped, clear     bool
	}{
		{"own", "child", "child", "child", false, false, true},
		{"wrapped", "child", "", "child", false, true, true},
		{"failed", "child", "", "child", true, false, false},
		{"other", "child", "parent", "parent", false, false, false},
		{"wrapped-other", "child", "parent", "child", false, true, false},
		{"wrong-reply", "child", "child", "parent", false, true, false},
		{"no-result", "child", "", "", false, false, false},
		{"anonymous", "", "child", "child", false, false, false},
		{"wrong-workspace", "child", "", "child", false, false, false},
		{"flat-error", "child", "", "child", false, false, false},
		{"nested-error", "child", "", "child", false, true, false},
		{"unverified", "child", "", "child", false, true, false},
		{"bare-id", "child", "", "child", false, true, false},
		{"seq", "child", "", "child", false, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, id := range []identity.ConvID{"child", "parent"} {
				if err := store.SetMeta(db.Q, store.KeyCtxTokens(id), store.Timed[int64]{V: 1}); err != nil {
					t.Fatal(err)
				}
				if err := store.SetMeta(db.Q, store.KeySessionWorkspace(id), store.SessionWorkspace{Workspace: ws}); err != nil {
					t.Fatal(err)
				}
			}
			args := map[string]any{"sessionId": tc.query, "cwd": ws}
			if tc.name == "seq" {
				args["seq"] = 1
			}
			if tc.name == "wrong-workspace" {
				args["cwd"] = t.TempDir()
			}
			tool := "ctx_resume"
			if tc.wrapped {
				raw, _ := json.Marshal(args)
				args = map[string]any{"ToolName": tool, "Arguments": string(raw)}
				tool = "call_mcp_tool"
			}
			payload := map[string]any{"conversationId": tc.direct, "sessionId": "child", "rootConversationId": "parent", "cwd": ws, "tool_name": tool, "tool_input": args}
			if tc.reply != "" {
				payload["tool_response"] = map[string]any{"output": "{\"sessionId\":\"" + tc.reply + "\",\"sessionCheckpoint\":{}}", "is_error": tc.failed}
			}
			switch tc.name {
			case "flat-error":
				payload["tool_response"] = "{\"sessionId\":\"child\",\"sessionCheckpoint\":{}}"
				payload["is_error"] = true
			case "nested-error":
				payload["tool_response"] = map[string]any{"result": map[string]any{"isError": true, "content": []map[string]any{{"type": "text", "text": `{"sessionId":"child","sessionCheckpoint":{}}`}}}}
			case "unverified":
				payload["tool_response"] = map[string]any{"output": `{"sessionId":"child","readOnly":true,"sessionCheckpoint":{}}`}
			case "bare-id":
				payload["tool_response"] = map[string]any{"output": `{"sessionId":"child"}`}
			}
			code, out, stderr := runHookJSON(t, PostToolUse, payload, env)
			assertSingleJSONLineZeroStderr(t, code, out, stderr)
			for _, id := range []identity.ConvID{"child", "parent"} {
				if _, ok, err := store.GetMeta(db.Q, store.KeyCtxTokens(id)); err != nil || (!ok) != (tc.clear && id == "child") {
					t.Errorf("%s cache present=%t err=%v", id, ok, err)
				}
			}
		})
	}
}
