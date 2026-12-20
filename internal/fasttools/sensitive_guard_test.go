package fasttools

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/mcp"
	"agy-dart/internal/workspace"
)

func TestFindGitCoChangesRespectsDenySensitive(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	dir := t.TempDir()
	runGit := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
		cmd.Env = append(os.Environ(),
			"GIT_AUTHOR_NAME=Test",
			"GIT_AUTHOR_EMAIL=test@example.com",
			"GIT_COMMITTER_NAME=Test",
			"GIT_COMMITTER_EMAIL=test@example.com",
		)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v failed: %v\n%s", args, err, out)
		}
	}
	runGit("init", "-q")
	write := func(name, content string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("app.go", "package main\nfunc main() {}\n")
	write("helper.go", "package main\nfunc help() {}\n")
	write(".env", "API_KEY=secret_cochange_value\n")
	if runtime.GOOS != "windows" {
		_ = os.Symlink(".env", filepath.Join(dir, "alias.txt"))
	}
	runGit("add", ".")
	runGit("commit", "-q", "-m", "initial")

	denied := findGitCoChanges(context.Background(), "app.go", dir, true)
	joinedDenied := strings.Join(denied, "\n")
	if strings.Contains(joinedDenied, ".env") || strings.Contains(joinedDenied, "alias.txt") {
		t.Fatalf("expected sensitive co-changes filtered when denySensitive=true, got: %v", denied)
	}
	if !strings.Contains(joinedDenied, "helper.go") {
		t.Fatalf("expected non-sensitive co-change helper.go kept, got: %v", denied)
	}

	allowed := findGitCoChanges(context.Background(), "app.go", dir, false)
	if !strings.Contains(strings.Join(allowed, "\n"), ".env") {
		t.Fatalf("expected .env returned when denySensitive=false, got: %v", allowed)
	}
}

func TestBatchSearchCacheKeyIncludesDenySensitive(t *testing.T) {
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "ok.txt"), []byte("CACHE_GUARD_TOKEN safe\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "id_rsa"), []byte("CACHE_GUARD_TOKEN=supersecret\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	cache := NewSearchCache()
	callWithGuard := func(guard string) string {
		t.Helper()
		env := config.MapEnv{
			HomeDir: ws,
			CwdDir:  ws,
			Vars: map[string]string{
				"AGY_DART_SENSITIVE_FILE_GUARD": guard,
				"AGY_DART_SEARCH_CACHE_TTL_MS":  "15000",
			},
		}
		prov := config.NewProvider(env)
		d := Deps{
			Config:    prov,
			Workspace: workspace.NewResolver(prov, env),
			Cache:     cache,
		}
		var searchTool mcp.Tool
		for _, tl := range Tools(d) {
			if tl.Name == "batch_search" {
				searchTool = tl
				break
			}
		}
		raw, _ := json.Marshal(map[string]any{
			"cwd": ws,
			"queries": []map[string]any{
				{"type": "text", "pattern": "CACHE_GUARD_TOKEN"},
			},
		})
		return searchTool.Call(context.Background(), mcp.Call{Args: raw}).Fit(defaultInlineCap).Text
	}

	offOut := callWithGuard("off")
	if !strings.Contains(offOut, "id_rsa") {
		t.Fatalf("expected id_rsa match when sensitiveFileGuard=off, got:\n%s", offOut)
	}
	denyOut := callWithGuard("deny")
	if strings.Contains(denyOut, "id_rsa") || strings.Contains(denyOut, "supersecret") {
		t.Fatalf("cache served stale id_rsa match after toggling sensitiveFileGuard=deny:\n%s", denyOut)
	}
	if !strings.Contains(denyOut, "ok.txt") {
		t.Fatalf("expected ok.txt match under deny, got:\n%s", denyOut)
	}
}
