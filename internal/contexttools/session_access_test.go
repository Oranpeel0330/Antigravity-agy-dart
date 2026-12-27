package contexttools

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/mcp"
	"agy-dart/internal/store"
	"agy-dart/internal/workspace"
)

func TestSessionReadAuthority(t *testing.T) {
	f := newV1225Fixture(t, "child")
	other := t.TempDir()
	env := f.deps.Env.(*config.MapEnv)
	env.Vars["ANTIGRAVITY_WORKSPACE_ROOT"] = f.cwd
	f.deps.Workspace = workspace.NewResolver(nil, env)
	f.deps.issuedInstructions = newIssuedInstructionCache()
	for id, root := range map[identity.ConvID]string{"child": f.cwd, "peer": f.cwd, "parent": other} {
		if err := store.SetMeta(f.db.Q, store.KeySessionWorkspace(id), store.SessionWorkspace{Workspace: root}); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.SetMeta(f.db.Q, store.KeyWatchdogLease("child"), lease.Lease{ConversationID: "child", RootSessionID: "parent"}); err != nil {
		t.Fatal(err)
	}
	// Old material referencing the current directory must not overrule a different Hook binding.
	ref, err := f.db.IndexContent(store.IndexInput{SessionID: "parent", Worktree: f.cwd, Kind: "text", Label: "foreignsource", Content: "foreignmarker"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.db.RecordModifiedFile("parent", []string{"foreignfile.go"}, f.cwd, "write_file"); err != nil {
		t.Fatal(err)
	}
	seq, err := f.db.RecordEvent(store.Event{SessionID: "parent", Worktree: other, Kind: "tool", Body: "foreignevent"})
	if err != nil {
		t.Fatal(err)
	}
	f.write("transcript.jsonl", []map[string]any{{"type": "USER_INPUT", "content": "禁止修改 privatechild.ts。"}, {"type": "CHECKPOINT"}})
	owner := mcp.Meta{ConversationID: "child", RootConversationID: "parent"}
	read := func(meta mcp.Meta, resume bool, args map[string]any) string {
		t.Helper()
		raw, _ := json.Marshal(args)
		fn := f.deps.callSearch
		if resume {
			fn = f.deps.callResume
		}
		return fn(t.Context(), mcp.Call{Args: raw, Meta: meta}).Fit(8800).Text
	}
	for _, args := range []map[string]any{{"scope": "worktree", "sourceId": ref.SourceID, "ord": 0}, {"scope": "worktree", "queries": []string{"foreignmarker"}}} {
		got := read(owner, false, args)
		if !strings.Contains(got, "\"returned\":0") || strings.Contains(got, "foreignsource") {
			t.Errorf("conflicting worktree: %s", got)
		}
	}
	anon := identity.AnonymousSession(other)
	if _, err := f.db.RecordEvent(store.Event{SessionID: anon, Worktree: other, Kind: "tool", Body: "anotherworkspace"}); err != nil {
		t.Fatal(err)
	}
	if got := read(mcp.Meta{}, true, map[string]any{"cwd": other}); strings.Contains(got, "anotherworkspace") {
		t.Errorf("anonymous workspace replaced: %s", got)
	}
	if err := os.WriteFile(filepath.Join(f.cwd, "doc.txt"), []byte("ordinaryjit"), 0600); err != nil {
		t.Fatal(err)
	}
	jit := read(mcp.Meta{}, false, map[string]any{"sessionId": "child", "cwd": f.cwd, "path": "doc.txt", "queries": []string{"ordinaryjit"}})
	var hits v1225SearchResp
	if json.Unmarshal([]byte(jit), &hits) != nil || len(hits.Hits) != 1 {
		t.Fatalf("standalone path lookup failed: %s", jit)
	}
	for _, id := range []string{"child", "peer"} {
		got := read(mcp.Meta{}, false, map[string]any{"sessionId": id, "cwd": f.cwd, "sourceId": hits.Hits[0].SourceID, "ord": 0})
		if strings.Contains(got, "ordinaryjit") != (id == "child") {
			t.Errorf("JIT expansion %s: %s", id, got)
		}
	}
	if refs, _ := f.db.RecentSources("child", 5); len(refs) > 0 {
		t.Errorf("lookup indexed into named target: %v", refs)
	}
	self := read(owner, true, map[string]any{"sessionId": "child", "cwd": f.cwd})
	var doc struct{ UserConstraintLookup struct{ SourceID string } }
	if json.Unmarshal([]byte(self), &doc) != nil || doc.UserConstraintLookup.SourceID == "" || !strings.Contains(self, "privatechild.ts") {
		t.Fatalf("own evidence missing: %s", self)
	}
	if strings.Contains(self, "foreignfile") {
		t.Errorf("parent checkpoint included: %s", self)
	}
	for _, q := range []string{"child", "parent"} {
		for _, cwd := range []string{f.cwd, other} {
			for _, args := range []map[string]any{{"sourceId": ref.SourceID, "ord": 0}, {"queries": []string{"foreignmarker"}}} {
				args["sessionId"], args["cwd"] = q, cwd
				if got := read(owner, false, args); strings.Contains(got, "foreignsource") || strings.Contains(got, "\"body\":\"foreignmarker") || strings.Contains(got, "\"totalMatches\":1") {
					t.Errorf("search %s %s: %s", q, cwd, got)
				}
			}
			for _, args := range []map[string]any{{"seq": seq}, {}} {
				args["sessionId"], args["cwd"] = q, cwd
				if got := read(owner, true, args); strings.Contains(got, "foreign") {
					t.Errorf("resume %s %s: %s", q, cwd, got)
				}
			}
		}
	}
	for _, meta := range []mcp.Meta{{}, {SessionID: "child"}, {RootConversationID: "child"}, {ConversationID: "peer"}} {
		for _, args := range []map[string]any{{}, {"sourceId": doc.UserConstraintLookup.SourceID, "ord": 0}, {"queries": []string{"privatechild"}}} {
			resume := len(args) == 0
			args["sessionId"], args["cwd"] = "child", f.cwd
			if got := read(meta, resume, args); strings.Contains(got, "privatechild.ts") {
				t.Errorf("private evidence exposed to %+v: %s", meta, got)
			}
		}
	}
	if got := read(owner, false, map[string]any{"scope": "all", "sourceId": ref.SourceID, "ord": 0, "cwd": f.cwd}); !strings.Contains(got, "foreignmarker") {
		t.Errorf("scope all contract lost: %s", got)
	}
	if got := read(owner, true, map[string]any{"sessionId": "child", "cwd": other}); strings.Contains(got, "privatechild.ts") {
		t.Errorf("cwd overruled host: %s", got)
	}
	if raw, ok := f.db.GetReadHistoryMeta("child"); !ok || strings.Contains(raw, "\"ambiguousWorkspace\":true") {
		t.Errorf("wrong workspace rewrote owner metadata: %s", raw)
	}
}

func TestCrossSessionReadOnly(t *testing.T) {
	f := newV1225Fixture(t, "caller")
	for _, id := range []identity.ConvID{"caller", "target"} {
		if err := store.SetMeta(f.db.Q, store.KeySessionWorkspace(id), store.SessionWorkspace{Workspace: f.cwd}); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.SetMeta(f.db.Q, store.KeyCtxTokens("target"), store.Timed[int64]{V: 42}); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(f.cwd, ".agy-dart", "memory")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "MEMORY.md"), []byte("memorymarker"), 0600); err != nil {
		t.Fatal(err)
	}
	f.deps.Env.(*config.MapEnv).Vars["AGY_DART_MEMORY_BANK"] = "true"
	if _, err := f.db.IndexContent(store.IndexInput{SessionID: "target", Worktree: f.cwd, Kind: "text", Content: "peermarker"}); err != nil {
		t.Fatal(err)
	}
	before, _ := f.db.Stats("target", 0)
	args, _ := json.Marshal(map[string]any{"sessionId": "target", "cwd": f.cwd, "queries": []string{"peermarker", "memorymarker"}})
	call := mcp.Call{Args: args, Meta: mcp.Meta{ConversationID: "caller"}}
	result := f.deps.callSearch(t.Context(), call).Fit(8800)
	if result.IsError || !strings.Contains(result.Text, "\"totalMatches\":1") {
		t.Errorf("expected ordinary, read-only search: %s", result.Text)
	}
	if reply := f.deps.callResume(t.Context(), call).Fit(8800); reply.IsError {
		t.Error(reply.Text)
	}
	after, _ := f.db.Stats("target", 0)
	if before.Calls != after.Calls {
		t.Errorf("target charged for lookup: %d -> %d", before.Calls, after.Calls)
	}
	if _, ok, _ := store.GetMeta(f.db.Q, store.KeyCtxTokens("target")); !ok {
		t.Error("target reads cleared")
	}
	all, err := f.db.Search(store.SearchQuery{Scope: "all", Queries: []string{"memorymarker"}})
	if err != nil || len(all.Hits) > 0 {
		t.Errorf("cross-session lookup synchronized memory: %v %v", all, err)
	}
}

func TestPrivateReadHistoryRequiresDirectWorkspaceOwner(t *testing.T) {
	f := newV1225Fixture(t, "owner")
	if err := os.WriteFile(filepath.Join(f.cwd, "record.txt"), []byte("CURRENT"), 0600); err != nil {
		t.Fatal(err)
	}
	f.write("transcript.jsonl", []map[string]any{
		v1225Planner(v1225Slice("record.txt", ":1")),
		v1225Reply(v1225Header("record.txt", "historicalmarker"), nil),
		{"type": "CHECKPOINT"},
	})
	f.resume()
	hits := f.search(map[string]any{"queries": []string{"historicalmarker"}})
	if len(hits.Hits) != 1 {
		t.Fatal(hits)
	}
	old, ok := f.db.GetReadHistoryMeta("owner")
	if !ok {
		t.Fatal("missing read-history metadata")
	}
	env := f.deps.Env.(*config.MapEnv)
	env.Vars["ANTIGRAVITY_CONVERSATION_ID"] = "owner"
	other := t.TempDir()
	for _, tc := range []struct {
		meta mcp.Meta
		root string
		want bool
	}{
		{mcp.Meta{}, f.cwd, false},
		{mcp.Meta{SessionID: "owner"}, f.cwd, false},
		{mcp.Meta{RootConversationID: "owner"}, f.cwd, false},
		{mcp.Meta{ConversationID: "peer"}, f.cwd, false},
		{mcp.Meta{ConversationID: "owner"}, other, false},
		{mcp.Meta{ConversationID: "owner"}, "", false},
		{mcp.Meta{ConversationID: "owner"}, f.cwd, true},
	} {
		env.Vars["ANTIGRAVITY_WORKSPACE_ROOT"] = tc.root
		for _, args := range []map[string]any{{"sourceId": hits.Hits[0].SourceID, "ord": 0}, {"queries": []string{"historicalmarker"}}} {
			args["cwd"], args["sessionId"] = f.cwd, "owner"
			data, _ := json.Marshal(args)
			got := f.deps.callSearch(t.Context(), mcp.Call{Meta: tc.meta, Args: data}).Fit(8800)
			if strings.Contains(got.Text, "\"returned\":1") != tc.want {
				t.Errorf("meta=%+v host=%q want=%t got %s", tc.meta, tc.root, tc.want, got.Text)
			}
		}
	}
	if meta, ok := f.db.GetReadHistoryMeta("owner"); !ok || meta != old {
		t.Error("read-history metadata changed without authorization")
	}
}

func TestProcessWorkspaceFallbackIsReadOnlyAndFixed(t *testing.T) {
	f := newV1225Fixture(t, "child")
	delete(f.deps.Env.(*config.MapEnv).Vars, "ANTIGRAVITY_WORKSPACE_ROOT")
	other := t.TempDir()
	if _, err := f.db.RecordEvent(store.Event{SessionID: identity.AnonymousSession(other), Worktree: other, Kind: "tool", Body: "othermarker"}); err != nil {
		t.Fatal(err)
	}
	if err := store.SetMeta(f.db.Q, store.KeySessionWorkspace("child"), store.SessionWorkspace{Workspace: f.cwd}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.RecordEvent(store.Event{SessionID: "child", Worktree: f.cwd, Kind: "tool", Body: "dshmarker"}); err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(map[string]any{"cwd": other})
	if got := f.deps.callResume(t.Context(), mcp.Call{Args: data}).Fit(8800); strings.Contains(got.Text, "othermarker") {
		t.Errorf("model cwd replaced process root: %s", got.Text)
	}
	data, _ = json.Marshal(map[string]any{"cwd": f.cwd, "sessionId": "child"})
	got := f.deps.callResume(t.Context(), mcp.Call{Args: data}).Fit(8800)
	if !strings.Contains(got.Text, "dshmarker") || !strings.Contains(got.Text, "\"readOnly\":true") {
		t.Errorf("no ordinary DSH data: %s", got.Text)
	}
}

func TestSessionWorkspaceAliasMatchesActualCheck(t *testing.T) {
	t.Run("alias host", func(t *testing.T) { verifyWorkspaceAlias(t, false) })
	t.Run("alias hook", func(t *testing.T) { verifyWorkspaceAlias(t, true) })
}

func verifyWorkspaceAlias(t *testing.T, hookAlias bool) {
	f := newV1225Fixture(t, "owner")
	alias := filepath.Join(f.dir, "linked")
	if runtime.GOOS == "windows" {
		if out, err := exec.Command("cmd", "/c", "mklink", "/J", alias, f.cwd).CombinedOutput(); err != nil {
			t.Fatalf("%s %v", out, err)
		}
	} else if err := os.Symlink(f.cwd, alias); err != nil {
		t.Fatal(err)
	}
	real, err := filepath.EvalSymlinks(f.cwd)
	if err != nil {
		t.Fatal(err)
	}
	host, recorded := alias, real
	if hookAlias {
		host, recorded = real, alias
	}
	f.deps.Env.(*config.MapEnv).Vars["ANTIGRAVITY_WORKSPACE_ROOT"] = host
	if err := store.SetMeta(f.db.Q, store.KeySessionWorkspace("owner"), store.SessionWorkspace{Workspace: recorded}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.RecordModifiedFile("owner", []string{"real.go"}, recorded, "write_file"); err != nil {
		t.Fatal(err)
	}
	ref, err := f.db.IndexContent(store.IndexInput{SessionID: "owner", Worktree: recorded, Kind: "execution", Content: "actualfailure"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.RecordEvent(store.Event{SessionID: "owner", Worktree: recorded, Kind: "tool", Body: "actualevent"}); err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(map[string]any{"cwd": host})
	call := mcp.Call{Args: data, Meta: mcp.Meta{ConversationID: "owner"}}
	got := f.deps.callResume(t.Context(), call).Fit(8800)
	for _, marker := range []string{"real.go", "actualevent", ref.SourceID} {
		if !strings.Contains(got.Text, marker) {
			t.Errorf("%s missing: %s", marker, got.Text)
		}
	}
	for _, scope := range []string{"session", "worktree"} {
		for _, args := range []map[string]any{{"queries": []string{"actualfailure"}}, {"sourceId": ref.SourceID, "ord": 0}} {
			args["cwd"], args["scope"] = host, scope
			call.Args, _ = json.Marshal(args)
			got = f.deps.callSearch(t.Context(), call).Fit(8800)
			if !strings.Contains(got.Text, "\"returned\":1") {
				t.Errorf("%s missing: %s", scope, got.Text)
			}
		}
	}
}
