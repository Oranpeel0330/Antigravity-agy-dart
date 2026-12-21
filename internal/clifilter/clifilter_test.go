package clifilter

import (
	"bytes"
	"encoding/base64"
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

func TestCompactVerdict(t *testing.T) {
	cases := []struct {
		name     string
		filtered string
		exitCode int
		want     string
	}{
		{"empty pass", "", 0, "passed (exit 0)"},
		{"empty fail", "  \r\n[agy-dart cli-filter: truncated]\r\n", 2, "failed (exit 2)"},
		{"pass last clean line crlf", "line 1\r\nok pkg/a 0.01s\r\n[agy-dart cli-filter: ok]\r\n", 0, "ok pkg/a 0.01s"},
		{"fail prefers anchor line", "FAIL: TestAlpha\r\nsummary tail line\r\n", 1, "FAIL: TestAlpha"},
		{"fail falls back to last clean", "ordinary tail\r\n", 1, "ordinary tail"},
		{"pass truncates 200", strings.Repeat("x", 260), 0, strings.Repeat("x", 200)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := compactVerdict(tc.filtered, tc.exitCode); got != tc.want {
				t.Fatalf("compactVerdict() = %q, want %q", got, tc.want)
			}
		})
	}

	var b strings.Builder
	for i := 0; i < 65000; i++ {
		b.WriteString("PASS line\n")
	}
	b.WriteString("FAIL: TestNeedle\n")
	b.WriteString("tail line\n")
	if !testRaceEnabled {
		allocs := testing.AllocsPerRun(5, func() {
			if got := compactVerdict(b.String(), 1); got != "FAIL: TestNeedle" {
				t.Fatalf("got %q, want FAIL: TestNeedle", got)
			}
		})
		if allocs != 0 {
			t.Fatalf("compactVerdict allocated %.1f times per run on 65k lines, want 0", allocs)
		}
	}
}
