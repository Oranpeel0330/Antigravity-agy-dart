package search

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/pathutil"
)

func TestRunGitSensitiveFileGuards(t *testing.T) {
	dir := t.TempDir()
	runGit := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
		}
	}

	runGit("init")
	runGit("config", "user.email", "test@example.com")
	runGit("config", "user.name", "Test")

	if err := os.WriteFile(filepath.Join(dir, "safe.txt"), []byte("CUSTOM_FLAG=hello\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit("add", "safe.txt")
	runGit("commit", "-m", "add safe")

	if err := os.WriteFile(filepath.Join(dir, ".env"), []byte("CUSTOM_FLAG=secret_env_val\nAPI_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "safe.txt"), []byte("CUSTOM_FLAG=hello\nsafe_line=world\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit("add", "-f", ".env", "safe.txt")
	runGit("commit", "-m", "touch env and safe")

	root := pathutil.Abs(dir)

	blockedCases := []struct {
		name string
		args []string
	}{
		{name: "grep -h", args: []string{"grep", "-h", "CUSTOM_FLAG"}},
		{name: "grep -nh", args: []string{"grep", "-nh", "CUSTOM_FLAG"}},
		{name: "grep --heading", args: []string{"grep", "--heading", "CUSTOM_FLAG"}},
		{name: "grep pathspec .env", args: []string{"grep", "CUSTOM_FLAG", ".env"}},
		{name: "grep -- .env", args: []string{"grep", "-e", "CUSTOM_FLAG", "--", ".env"}},
		{name: "show HEAD:.env", args: []string{"show", "HEAD:.env"}},
		{name: "show :0:.env", args: []string{"show", ":0:.env"}},
		{name: "show HEAD:./.env", args: []string{"show", "HEAD:./.env"}},
		{name: "cat-file -p HEAD:.env", args: []string{"cat-file", "-p", "HEAD:.env"}},
		{name: "blame .env", args: []string{"blame", ".env"}},
		{name: "log -- .env", args: []string{"log", "--", ".env"}},
		{name: "diff HEAD~1 -- .env", args: []string{"diff", "HEAD~1", "--", ".env"}},
	}

	for _, tc := range blockedCases {
		t.Run("blocked_"+tc.name, func(t *testing.T) {
			res, err := RunGit(context.Background(), root, tc.args, 40, true)
			if err == nil {
				t.Fatalf("expected error for %v, got nil (output=%q)", tc.args, res.GitOutput)
			}
		})
	}

	t.Run("show HEAD strips sensitive diff hunk", func(t *testing.T) {
		res, err := RunGit(context.Background(), root, []string{"show", "HEAD"}, 40, true)
		if err != nil {
			t.Fatalf("show HEAD failed: %v", err)
		}
		if strings.Contains(res.GitOutput, ".env") || strings.Contains(res.GitOutput, "secret_env_val") {
			t.Fatalf("expected .env diff section to be stripped, got %q", res.GitOutput)
		}
		if !strings.Contains(res.GitOutput, "safe.txt") || !strings.Contains(res.GitOutput, "safe_line=world") {
			t.Fatalf("expected safe.txt diff section to remain, got %q", res.GitOutput)
		}
	})

	t.Run("diff HEAD~1 HEAD strips sensitive diff hunk", func(t *testing.T) {
		res, err := RunGit(context.Background(), root, []string{"diff", "HEAD~1", "HEAD"}, 40, true)
		if err != nil {
			t.Fatalf("diff HEAD~1 HEAD failed: %v", err)
		}
		if strings.Contains(res.GitOutput, ".env") || strings.Contains(res.GitOutput, "secret_env_val") {
			t.Fatalf("expected .env diff section to be stripped, got %q", res.GitOutput)
		}
		if !strings.Contains(res.GitOutput, "safe.txt") || !strings.Contains(res.GitOutput, "safe_line=world") {
			t.Fatalf("expected safe.txt diff section to remain, got %q", res.GitOutput)
		}
	})

	t.Run("safe grep -n works", func(t *testing.T) {
		res, err := RunGit(context.Background(), root, []string{"grep", "-n", "CUSTOM_FLAG"}, 40, true)
		if err != nil {
			t.Fatalf("grep -n failed: %v", err)
		}
		if strings.Contains(res.GitOutput, ".env:") || strings.Contains(res.GitOutput, "secret_env_val") {
			t.Fatalf("expected .env match to be filtered out, got %q", res.GitOutput)
		}
		if !strings.Contains(res.GitOutput, "safe.txt:1:CUSTOM_FLAG=hello") {
			t.Fatalf("expected safe.txt match, got %q", res.GitOutput)
		}
	})

	t.Run("safe show HEAD:safe.txt works", func(t *testing.T) {
		res, err := RunGit(context.Background(), root, []string{"show", "HEAD:safe.txt"}, 40, true)
		if err != nil {
			t.Fatalf("show HEAD:safe.txt failed: %v", err)
		}
		if !strings.Contains(res.GitOutput, "safe_line=world") {
			t.Fatalf("expected safe.txt contents, got %q", res.GitOutput)
		}
	})
}
