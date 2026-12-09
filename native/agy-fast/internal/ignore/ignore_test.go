package ignore

import (
	"os"
	"path/filepath"
	"testing"
)

func TestGlobMatchAndGitignoreRules(t *testing.T) {
	if !GlobMatch("**/*.ts", "a/b/c.ts") || !GlobMatch("**/*.ts", "c.ts") {
		t.Fatal("expected **/*.ts to match nested and root .ts")
	}
	if GlobMatch("**/*.ts", "a/b/c.js") {
		t.Fatal("unexpected match for .js")
	}
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, ".gitignore"), []byte("*.log\n!keep.log\nbuild-out/\n/toponly.txt\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	m := LoadForRoot(root)
	if !m.IsIgnored("app.log", false) {
		t.Fatal("expected app.log ignored")
	}
	if m.IsIgnored("keep.log", false) {
		t.Fatal("expected !keep.log unignored")
	}
	if !m.IsIgnored("build-out/a.js", false) {
		t.Fatal("expected file under build-out/ ignored")
	}
	if !m.IsIgnored("toponly.txt", false) || m.IsIgnored("sub/toponly.txt", false) {
		t.Fatal("expected anchored /toponly.txt to match root only")
	}
}

func TestSensitiveAndBinaryDetection(t *testing.T) {
	for _, p := range []string{
		".env", "dir/.env.local", "prod.env", ".envrc", "secrets.yaml", "secrets.json", "secrets.toml",
		"keys/server.pem", "app.keystore", "id_rsa", ".ssh/id_ed25519", ".aws/credentials", ".kube/config",
		".git-credentials", "_netrc", "credentials.json", "service_account_prod.json", "application_default_credentials.json",
	} {
		if !IsSensitivePath(p) {
			t.Fatalf("expected sensitive: %s", p)
		}
	}
	for _, p := range []string{".env.example", ".env.template", "src/index.ts", "README.md"} {
		if IsSensitivePath(p) {
			t.Fatalf("expected non-sensitive: %s", p)
		}
	}
	if !IsLikelyBinary([]byte("abc\x00def")) {
		t.Fatal("expected NUL buffer to be binary")
	}
	if IsLikelyBinary([]byte("hello world\n\tUTF-8 中文\n")) {
		t.Fatal("expected UTF-8 text not to be binary")
	}
}
