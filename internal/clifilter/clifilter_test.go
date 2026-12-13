package clifilter

import (
	"bytes"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/proc"
	"agy-dart/internal/store"
	"agy-dart/internal/utf8cap"
)

func TestInvocationArgvParseRoundTrip(t *testing.T) {
	orig := Invocation{
		Rule:     "test-runner",
		Command:  "go test ./...",
		Original: "cd sub && go test ./...",
		Session:  identity.SessionID("sess-123"),
		Note:     "auto-rewritten",
	}
	argv := orig.Argv("/usr/local/bin/agy-dart")
	if argv[0] != "/usr/local/bin/agy-dart" || argv[1] != "cli-filter" {
		t.Fatalf("unexpected prefix: %v", argv)
	}

	parsed, err := ParseArgv(argv[2:])
	if err != nil {
		t.Fatalf("ParseArgv(flags) failed: %v", err)
	}
	if parsed != orig {
		t.Fatalf("round-trip mismatch:\ngot:  %+v\nwant: %+v", parsed, orig)
	}

	parsedWithVerb, err := ParseArgv(argv[1:])
	if err != nil {
		t.Fatalf("ParseArgv(with verb) failed: %v", err)
	}
	if parsedWithVerb != orig {
		t.Fatalf("round-trip with verb mismatch:\ngot:  %+v\nwant: %+v", parsedWithVerb, orig)
	}
}

func TestParseArgvStandardBase64AndBase64URL(t *testing.T) {
	cmd := "git status --short"
	std := base64.StdEncoding.EncodeToString([]byte(cmd))
	burl := "b:" + base64.RawURLEncoding.EncodeToString([]byte(cmd))

	for _, enc := range []string{std, burl} {
		inv, err := ParseArgv([]string{"--rule", "git-status", "--b64", enc})
		if err != nil {
			t.Fatalf("ParseArgv(%q) failed: %v", enc, err)
		}
		if inv.Command != cmd || inv.Original != cmd || inv.Rule != "git-status" {
			t.Fatalf("unexpected parsed invocation: %+v", inv)
		}
	}
}

func TestMainMissingB64WritesStderrAndExits2(t *testing.T) {
	var out, errBuf bytes.Buffer
	env := config.MapEnv{Vars: map[string]string{}, HomeDir: t.TempDir(), CwdDir: t.TempDir()}
	code := Main([]string{"--rule", "git-status"}, proc.Stdio{
		In:  strings.NewReader(""),
		Out: &out,
		Err: &errBuf,
	}, env)

	if code != 2 {
		t.Fatalf("expected exit 2, got %d", code)
	}
	if !strings.Contains(errBuf.String(), "missing --b64 command") {
		t.Fatalf("expected stderr diagnostic, got %q", errBuf.String())
	}
	if out.Len() != 0 {
		t.Fatalf("expected empty stdout, got %q", out.String())
	}
}

func TestMainPreservesExitCodeIndexesFTSAndCheckpoints(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "context.db")
	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH": dbPath,
		},
		HomeDir: tmp,
		CwdDir:  tmp,
	}

	bigLine := strings.Repeat("A", 2200)
	cmd := "echo " + bigLine + "; echo AKIAIOSFODNN7EXAMPLE; exit 7"
	inv := Invocation{
		Rule:    "test-runner",
		Command: cmd,
		Session: identity.SessionID("sess-verify"),
	}
	var out, errBuf bytes.Buffer
	code := Main(inv.Argv("agy-dart")[2:], proc.Stdio{
		In:  strings.NewReader(""),
		Out: &out,
		Err: &errBuf,
	}, env)

	if code != 7 {
		t.Fatalf("expected exit code 7, got %d (stderr: %s)", code, errBuf.String())
	}
	if out.Len() > utf8cap.MaxWireBytes {
		t.Fatalf("stdout exceeded wire cap: %d > %d", out.Len(), utf8cap.MaxWireBytes)
	}
	if strings.Contains(out.String(), "AKIAIOSFODNN7EXAMPLE") {
		t.Fatalf("secret leaked in stdout: %s", out.String())
	}

	dbAbs, err := pathutil.Resolve("", dbPath)
	if err != nil {
		t.Fatalf("resolve dbPath: %v", err)
	}
	db, err := store.Open(dbAbs, store.MustExist, store.HookProfile)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer func() { _ = db.Close() }()

	cp, err := db.Checkpoint(inv.Session)
	if err != nil {
		t.Fatalf("Checkpoint failed: %v", err)
	}
	if cp.LastTest == nil || cp.LastTest.OK || cp.LastTest.ExitCode == nil || *cp.LastTest.ExitCode != 7 {
		t.Fatalf("expected failed LastTest checkpoint with exit 7, got %+v", cp.LastTest)
	}
	sources, err := db.RecentSources(inv.Session, 5)
	if err != nil || len(sources) == 0 {
		t.Fatalf("expected FTS5 source indexed, got len=%d err=%v", len(sources), err)
	}
}

func TestGradleVerificationClassificationAndCompactVerdict(t *testing.T) {
	cases := []struct {
		cmd      string
		wantKind string
	}{
		{"./gradlew test", "test"},
		{"./gradlew :app:testDebugUnitTest", "test"},
		{"./gradlew check", "test"},
		{"./gradlew :core:integrationTest", "test"},
		{"./gradlew compileTestKotlin", "build"},
		{"./gradlew assembleAndroidTest", "build"},
		{"./gradlew kspTestKotlin", "build"},
		{"./gradlew build", "build"},
		{`./gradlew -p test-app build`, "build"},
		{`./gradlew --project-dir="my test dir" assemble`, "build"},
		{`Set-Location C:\repo; ./gradlew :mod:test`, "test"},
	}
	for _, tc := range cases {
		kind, ok := isVerificationRule("gradle", tc.cmd)
		if !ok || kind != tc.wantKind {
			t.Errorf("isVerificationRule(gradle, %q) = (%q, %v), want (%q, true)", tc.cmd, kind, ok, tc.wantKind)
		}
	}

	verdict := compactVerdict("Starting build\nBUILD SUCCESSFUL in 3s\n12 actionable tasks: 2 executed\nsome trailing note\n", 0)
	if !strings.Contains(verdict, "actionable tasks") {
		t.Fatalf("expected passPriorityRE to prefer actionable tasks / build successful, got %q", verdict)
	}
	verdict2 := compactVerdict("Running...\nBUILD SUCCESSFUL in 2s\nextra footer info\n", 0)
	if verdict2 != "BUILD SUCCESSFUL in 2s" {
		t.Fatalf("expected BUILD SUCCESSFUL verdict, got %q", verdict2)
	}
}

func TestResolveRuleProjectGlobalAndPatternPrecedence(t *testing.T) {
	home := t.TempDir()
	proj := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".agy-dart"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(proj, ".agy-dart"), 0o755); err != nil {
		t.Fatal(err)
	}
	globalJSON := `{"rules":[{"id":"shared","match":"^tool\\b","keep":"GLOBAL"},{"id":"gonly","match":"^gonly\\b","keep":"GONLY"},{"id":"shadowed","match":"^sh\\b","keep":"GLOBAL_SH"}]}`
	projJSON := `{"rules":[{"id":"shared","match":"^tool\\b","keep":"PROJ"},{"id":"shadowed","match":"^(a+)+$","keep":"BAD"}]}`
	if err := os.WriteFile(filepath.Join(home, ".agy-dart", "filters.json"), []byte(globalJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(proj, ".agy-dart", "filters.json"), []byte(projJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	env := config.MapEnv{
		HomeDir: home,
		CwdDir:  proj,
		Vars: map[string]string{
			"HOME":        home,
			"USERPROFILE": home,
		},
	}

	// Built-in rule resolves directly.
	if r := resolveRule("gradle", "./gradlew test", proj, proj, env); r.ID != "gradle" || r.Custom {
		t.Fatalf("expected built-in gradle rule, got %+v", r)
	}
	// Project overrides global.
	if r := resolveRule("custom:shared", "tool run", proj, proj, env); r.KeepPattern == nil || !r.KeepPattern.MatchString("PROJ") {
		t.Fatalf("expected project shared rule, got %+v", r)
	}
	// Global-only resolves.
	if r := resolveRule("custom:gonly", "gonly run", proj, proj, env); r.KeepPattern == nil || !r.KeepPattern.MatchString("GONLY") {
		t.Fatalf("expected global gonly rule, got %+v", r)
	}
	// Rejected project rule does not shadow valid global rule.
	if r := resolveRule("custom:shadowed", "sh run", proj, proj, env); r.KeepPattern == nil || !r.KeepPattern.MatchString("GLOBAL_SH") {
		t.Fatalf("expected valid global rule not shadowed by rejected project rule, got %+v", r)
	}
}
