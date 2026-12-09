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
	// Table-driven parity test aligned 1-to-1 with context/lib/security.js detectSensitiveNormalizedPath.
	sensitiveCases := []string{
		".env", "dir/.env.local", "prod.env", ".envrc",
		"secret.yaml", "secret.yml", "secret.json", "secret.toml",
		"secrets.yaml", "secrets.yml", "secrets.json", "secrets.toml",
		"keys/server.pem", "tls.key", "cert.p12", "cert.pfx", "store.jks", "app.keystore",
		"id_rsa", "id_ed25519", "id_ecdsa", "id_dsa", ".ssh/id_custom", "home/.ssh/id_ed25519",
		".npmrc", ".pypirc", ".netrc", "_netrc", ".git-credentials",
		".aws/credentials", "sub/.aws/credentials", ".kube/config", "sub/.kube/config",
		"credentials.json", "application_default_credentials.json",
		"service-account.json", "service-account-prod.json", "service_account_prod.json", "serviceaccount.json",
	}
	for _, p := range sensitiveCases {
		if !IsSensitivePath(p) {
			t.Fatalf("expected sensitive: %s", p)
		}
	}
	safeCases := []string{
		".env.example", ".env.sample", ".env.template", ".env.schema", ".env.dist", ".env.defaults",
		"example.env", "sample.env", "app.example.env",
		".pem", ".key", ".ssh/id_rsa.pub", "src/index.ts", "README.md", "package.json",
	}
	for _, p := range safeCases {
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
