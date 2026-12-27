package contexttools

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/mcp"
	"agy-dart/internal/store"
)

func TestFamilyWorkspaceRecovery(t *testing.T) {
	f := newV1225Fixture(t, "root-session")
	other := t.TempDir()
	refs := map[string]string{}
	for _, rec := range []struct {
		id, dir string
		linked  bool
	}{
		{"root-session", f.cwd, false}, {"child-session", f.cwd, true}, {"foreign-session", other, true}, {"unrelated-session", f.cwd, false},
	} {
		cid, sid := identity.ConvID(rec.id), identity.SessionID(rec.id)
		if err := store.SetMeta(f.db.Q, store.KeySessionWorkspace(cid), store.SessionWorkspace{Workspace: rec.dir}); err != nil {
			t.Fatal(err)
		}
		if rec.linked {
			if err := store.SetMeta(f.db.Q, store.KeyWatchdogLease(cid), lease.Lease{ConversationID: cid, RootSessionID: "root-session", IsSubagent: true}); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := f.db.RecordModifiedFile(sid, []string{rec.id + ".ts"}, rec.dir, "write_file"); err != nil {
			t.Fatal(err)
		}
		exit := 1
		if _, err := f.db.RecordVerification(sid, store.Verification{Kind: "test", Command: "node " + rec.id + ".test.cjs", Summary: "ERR_" + rec.id, ExitCode: &exit, Worktree: rec.dir}); err != nil {
			t.Fatal(err)
		}
		ref, err := f.db.IndexContent(store.IndexInput{SessionID: sid, Worktree: rec.dir, Label: rec.id, Kind: "text", Content: "saffron71 回查 " + rec.id})
		if err != nil {
			t.Fatal(err)
		}
		refs[rec.id] = ref.SourceID
	}
	if err := os.WriteFile(filepath.Join(f.cwd, "parent.txt"), []byte("CURRENT CONTENT"), 0600); err != nil {
		t.Fatal(err)
	}
	f.write("transcript.jsonl", []map[string]any{
		{"type": "USER_INPUT", "content": "禁止修改 parentprivate.ts。"},
		v1225Planner(v1225Slice("parent.txt", ":1")),
		v1225Reply(v1225Header("parent.txt", "parentsecret91"), nil),
		{"type": "CHECKPOINT"},
	})
	f.resume()
	f.reopen()
	history, ok := f.db.GetReadHistoryMeta("root-session")
	private := f.search(map[string]any{"queries": []string{"parentsecret91"}})
	if !ok || len(private.Hits) != 1 {
		t.Fatalf("missing read history control %v", private)
	}
	for _, kind := range []string{"user_instructions", "read_history", "memory"} {
		ref, err := f.db.IndexContent(store.IndexInput{SessionID: "root-session", Worktree: f.cwd, Kind: kind, Content: "saffron71 " + kind})
		if err != nil {
			t.Fatal(err)
		}
		if kind == "memory" {
			continue
		}
		f.sid = "child-session"
		if expanded := f.search(map[string]any{"sourceId": ref.SourceID, "ord": 0}); len(expanded.Chunks) > 0 {
			t.Fatalf("exposed %v", kind)
		}
	}
	for _, reader := range []identity.ConvID{"root-session", "child-session"} {
		f.sid = reader
		res := f.search(map[string]any{"queries": []string{"回查"}})
		if len(res.Hits) != 2 {
			t.Errorf("%s: got %v, want 2 family hits", reader, res.Hits)
		}
		for owner, source := range refs {
			expanded := f.search(map[string]any{"sourceId": source, "ord": 0})
			want := owner == "root-session" || owner == "child-session"
			if (len(expanded.Chunks) > 0) != want {
				t.Errorf("reader=%s owner=%s want access=%t", reader, owner, want)
			}
		}
	}
	if hits := f.search(map[string]any{"queries": []string{"saffron71"}}); len(hits.Hits) != 2 {
		t.Errorf("child received private material: %v", hits)
	}
	if expanded := f.search(map[string]any{"sourceId": private.Hits[0].SourceID, "ord": 0}); len(expanded.Chunks) > 0 {
		t.Error("child received parent read_history")
	}
	if hits := f.search(map[string]any{"queries": []string{"parentprivate", "parentsecret91"}}); len(hits.Hits) > 0 {
		t.Errorf("child received parent instruction: %v", hits)
	}
	args, _ := json.Marshal(map[string]any{"cwd": f.cwd})
	pay := f.deps.callResume(context.Background(), mcp.Call{Args: args, Meta: mcp.Meta{ConversationID: string(f.sid)}}).Fit(8800)
	var reply struct {
		SessionCheckpoint store.SessionCheckpoint
		UserConstraints   []string
	}
	if err := json.Unmarshal([]byte(pay.Text), &reply); err != nil {
		t.Fatal(err)
	}
	if current, ok := f.db.GetReadHistoryMeta("root-session"); !ok || history != current {
		t.Error("child lookup changed parent read history")
	}
	if slot := reply.SessionCheckpoint.LastTest; slot == nil || slot.UnresolvedCount != 2 || !strings.Contains(pay.Text, "ERR_child-session") || !strings.Contains(pay.Text, "ERR_root-session") {
		t.Errorf("lost unresolved evidence: %s", pay.Text)
	}
	files := reply.SessionCheckpoint.ModifiedFiles
	if len(files) != 2 || !slices.Contains(files, "root-session.ts") || !slices.Contains(files, "child-session.ts") || len(reply.UserConstraints) > 0 {
		t.Fatalf("child recovery: %+v", reply)
	}
	meta := mcp.Meta{ConversationID: string(f.sid), RootConversationID: "root-session"}
	if err := store.SetMeta(f.db.Q, store.KeyCtxTokens("root-session"), store.Timed[int64]{}); err != nil {
		t.Fatal(err)
	}
	query, _ := json.Marshal(map[string]any{"cwd": f.cwd, "queries": []string{"saffron71"}})
	res := f.deps.callSearch(context.Background(), mcp.Call{Args: query, Meta: meta}).Fit(8800)
	var search v1225SearchResp
	if err := json.Unmarshal([]byte(res.Text), &search); err != nil || len(search.Hits) != 2 {
		t.Errorf("host root bypassed family scope: %s", res.Text)
	}
	withRoot := f.deps.callResume(context.Background(), mcp.Call{Args: args, Meta: meta}).Fit(8800)
	if !strings.Contains(withRoot.Text, "child-session.ts") || !strings.Contains(withRoot.Text, "root-session.ts") || strings.Contains(withRoot.Text, "parentprivate.ts") {
		t.Errorf("explicit host root lost child evidence: %s", withRoot.Text)
	}
	foreign := f.deps.callResume(context.Background(), mcp.Call{Args: args, Meta: mcp.Meta{ConversationID: "foreign-session", RootConversationID: "root-session"}}).Fit(8800)
	if strings.Contains(foreign.Text, "root-session.ts") || !strings.Contains(foreign.Text, "workspace unverified") {
		t.Errorf("workspace guard: %s", foreign.Text)
	}
	if _, ok, err := store.GetMeta(f.db.Q, store.KeyCtxTokens("root-session")); !ok || err != nil {
		t.Error("child cleared root read metadata")
	}
	raw, err := f.db.CheckpointRaw(identity.SessionID(f.sid))
	if err != nil || len(raw.ModifiedFiles) != 1 {
		t.Fatalf("merged recovery must not overwrite child row: %v %v", raw, err)
	}
}

func TestFamilyImmediateLookupWithoutLease(t *testing.T) {
	f := newV1225Fixture(t, "child-session")
	meta := mcp.Meta{ConversationID: "child-session", RootConversationID: "root-session"}
	index, _ := json.Marshal(map[string]any{"cwd": f.cwd, "content": "immediate82"})
	indexed := f.deps.callIndex(context.Background(), mcp.Call{Args: index, Meta: meta}).Fit(8800)
	var ref store.SourceRef
	if err := json.Unmarshal([]byte(indexed.Text), &ref); err != nil || ref.SourceID == "" {
		t.Fatalf("index failed: %s", indexed.Text)
	}
	expand, _ := json.Marshal(map[string]any{"cwd": f.cwd, "sourceId": ref.SourceID, "ord": 0})
	got := f.deps.callSearch(context.Background(), mcp.Call{Args: expand, Meta: meta}).Fit(8800)
	if !strings.Contains(got.Text, "immediate82") {
		t.Errorf("missing immediate read: %s", got.Text)
	}
	f.sid = "root-session"
	if res := f.search(map[string]any{"sourceId": ref.SourceID, "ord": 0}); len(res.Chunks) > 0 {
		t.Error("root read unverified child source")
	}
}
