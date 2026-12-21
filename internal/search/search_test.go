package search

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/index"
	"agy-dart/internal/pathutil"
)

func setupTestWorkspace(t *testing.T) (string, *index.Workspace) {
	t.Helper()
	dir := t.TempDir()
	files := map[string]string{
		"src/app.go":         "package main\n\nfunc HelloWorld() string {\n\treturn \"Hello World\"\n}\n",
		"src/util.go":        "package main\n\nfunc helperFunc() {}\nfunc AnotherLine() {}\n",
		"docs/readme.md":     "# Project\nhello world\nsecond line\nthird line\n",
		".env":               "API_KEY=sk-ant-12345678901234567890\n",
		"secrets.json":       `{"API_KEY":"secret"}` + "\n",
		"public.env.example": "API_KEY=placeholder\n",
		"bin/data.bin":       "abc\x00def",
	}
	for rel, content := range files {
		abs := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(abs, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now()
	if err := os.Chtimes(filepath.Join(dir, "src", "app.go"), now.Add(-2*time.Hour), now.Add(-2*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(filepath.Join(dir, "docs", "readme.md"), now.Add(-1*time.Hour), now.Add(-1*time.Hour)); err != nil {
		t.Fatal(err)
	}

	ws, err := index.BuildWorkspace(pathutil.Abs(dir), 32<<20)
	if err != nil {
		t.Fatalf("BuildWorkspace: %v", err)
	}
	return dir, ws
}

func TestQueryCaseSensitiveDefaultFalse(t *testing.T) {
	dir, ws := setupTestWorkspace(t)

	for _, run := range []struct {
		name string
		fn   func(Query) (Result, error)
	}{
		{"indexed", func(q Query) (Result, error) { return RunIndexed(ws, q) }},
		{"cold", func(q Query) (Result, error) { return ColdSearch(dir, q) }},
	} {
		t.Run(run.name, func(t *testing.T) {
			res, err := run.fn(Query{Kind: KindText, Pattern: "hello world", DenySensitive: true})
			if err != nil {
				t.Fatalf("search failed: %v", err)
			}
			if len(res.Files) != 2 {
				t.Fatalf("expected 2 files for case-insensitive default, got %d (%+v)", len(res.Files), res.Files)
			}

			resCS, err := run.fn(Query{Kind: KindText, Pattern: "Hello World", CaseSensitive: true, DenySensitive: true})
			if err != nil {
				t.Fatalf("case-sensitive search failed: %v", err)
			}
			if len(resCS.Files) != 1 || resCS.Files[0].File != "src/app.go" {
				t.Fatalf("expected only src/app.go, got %+v", resCS.Files)
			}
		})
	}
}

func TestRegexSafetyF4AndMultiline(t *testing.T) {
	dir, ws := setupTestWorkspace(t)

	unsafePatterns := []struct {
		pat       string
		cs        bool
		multiline bool
	}{
		{`[^a]+A+[^a]+A+!`, true, false},
		{`.+$.+$.+$.+!`, false, true},
		{`\p{L}+\p{L}+!`, false, true},
		{`(\u03c2|\u03c3)+!`, false, false},
	}
	for _, tc := range unsafePatterns {
		q := Query{Kind: KindRegex, Pattern: tc.pat, CaseSensitive: tc.cs, Multiline: tc.multiline}
		if _, err := RunIndexed(ws, q); err == nil || !strings.Contains(err.Error(), "ERROR: Unsafe regex:") {
			t.Fatalf("expected ERROR: Unsafe regex for %q, got %v", tc.pat, err)
		}
		if _, err := ColdSearch(dir, q); err == nil || !strings.Contains(err.Error(), "ERROR: Unsafe regex:") {
			t.Fatalf("cold: expected ERROR: Unsafe regex for %q, got %v", tc.pat, err)
		}
	}

	if err := os.WriteFile(filepath.Join(dir, "docs", "escape.txt"), []byte("foo-bar\nalpha\nbeta\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	resEsc, err := ColdSearch(dir, Query{Kind: KindRegex, Pattern: `foo\-bar`, Multiline: true})
	if err != nil {
		t.Fatalf("expected valid regex for foo\\-bar, got %v", err)
	}
	if resEsc.TotalMatches != 1 || resEsc.Files[0].File != "docs/escape.txt" {
		t.Fatalf("unexpected escape match result: %+v", resEsc)
	}

	resML, err := ColdSearch(dir, Query{Kind: KindRegex, Pattern: `alpha\nbeta`, Multiline: true})
	if err != nil {
		t.Fatalf("multiline regex failed: %v", err)
	}
	if resML.TotalMatches != 1 || resML.Files[0].File != "docs/escape.txt" {
		t.Fatalf("expected multiline match in docs/escape.txt, got %+v", resML)
	}
}

func TestFuzzyMultiTokenAndBasenameBonus(t *testing.T) {
	if s := FuzzyScore("app", "src/app.go"); s <= 0 {
		t.Fatalf("expected positive score for app in src/app.go, got %d", s)
	}
	if s := FuzzyScore("src app", "src/app.go"); s <= 0 {
		t.Fatalf("expected positive multi-token score, got %d", s)
	}
	if s := FuzzyScore("src missing", "src/app.go"); s >= 0 {
		t.Fatalf("expected -1 when any token misses, got %d", s)
	}
	exactBase := FuzzyScore("app.go", "deep/nested/app.go")
	partialBase := FuzzyScore("app.go", "deep/nested/app.go.bak")
	if exactBase <= partialBase {
		t.Fatalf("expected exact basename bonus (%d) > partial (%d)", exactBase, partialBase)
	}

	dir, ws := setupTestWorkspace(t)
	res, err := RunIndexed(ws, Query{Kind: KindFuzzy, Pattern: "src app"})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Files) == 0 || res.Files[0].File != "src/app.go" {
		t.Fatalf("expected src/app.go top fuzzy hit, got %+v", res.Files)
	}
	_ = dir
}

func TestOutputModesContextSortAndSensitive(t *testing.T) {
	dir, ws := setupTestWorkspace(t)

	resCount, err := RunIndexed(ws, Query{Kind: KindText, Pattern: "line", Output: OutputCount, DenySensitive: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(resCount.Files) != 2 || resCount.Files[0].File != "docs/readme.md" || resCount.Files[0].Count != 2 {
		t.Fatalf("unexpected OutputCount result: %+v", resCount)
	}

	resFWM, err := RunIndexed(ws, Query{Kind: KindText, Pattern: "line", Output: OutputFilesWithMatches, DenySensitive: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(resFWM.Files) != 2 || resFWM.Files[0].Count != 1 {
		t.Fatalf("unexpected OutputFilesWithMatches result: %+v", resFWM)
	}

	resCtx, err := RunIndexed(ws, Query{Kind: KindText, Pattern: "second", ContextLines: 1, DenySensitive: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(resCtx.Files) != 1 || len(resCtx.Files[0].Lines) != 3 {
		t.Fatalf("expected 3 lines with ContextLines=1, got %+v", resCtx.Files)
	}

	resMtime, err := ColdSearch(dir, Query{Kind: KindText, Pattern: "hello world", Sort: SortMtime, DenySensitive: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(resMtime.Files) != 2 || resMtime.Files[0].File != "docs/readme.md" {
		t.Fatalf("expected newer docs/readme.md first with SortMtime, got %+v", resMtime.Files)
	}

	resSens, err := RunIndexed(ws, Query{Kind: KindText, Pattern: "API_KEY", DenySensitive: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(resSens.Files) != 1 || resSens.Files[0].File != "public.env.example" {
		t.Fatalf("expected only public.env.example when DenySensitive=true, got %+v", resSens.Files)
	}
}

func TestKindGit(t *testing.T) {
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
	if err := os.WriteFile(filepath.Join(dir, "hello.txt"), []byte("hello git search\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit("add", "hello.txt")
	runGit("commit", "-m", "initial")

	res, err := Run(context.Background(), nil, pathutil.Abs(dir), Query{
		Kind:    KindGit,
		GitArgs: []string{"grep", "-n", "hello"},
	})
	if err != nil {
		t.Fatalf("KindGit failed: %v", err)
	}
	if !strings.Contains(res.GitOutput, "hello.txt:1:hello git search") {
		t.Fatalf("unexpected GitOutput: %q", res.GitOutput)
	}

	if _, err := Run(context.Background(), nil, pathutil.Abs(dir), Query{
		Kind:    KindGit,
		GitArgs: []string{"-c", "core.pager=cat", "status"},
	}); err == nil {
		t.Fatal("expected unsafe -c flag to be rejected")
	}
}

func TestUnicodeFoldCJKCRLFAndRegexNarrowing(t *testing.T) {
	dir := t.TempDir()
	files := map[string]string{
		"kelvin.txt": "line1\r\nvar \u212aelvin = 42\r\nline3\r\n",
		"dotted.txt": "header\r\n\u0130stanbul\r\nfooter\r\n",
		"longs.txt":  "alpha \u017fample beta\r\n",
		"cjk.txt":    "第一行\r\n目標 tokenAlpha 在這裡\r\n第三行\r\n",
		"alt.txt":    "only branchBeta here\r\n",
	}
	for rel, content := range files {
		if err := os.WriteFile(filepath.Join(dir, rel), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	ws, err := index.BuildWorkspace(pathutil.Abs(dir), 32<<20)
	if err != nil {
		t.Fatal(err)
	}

	resK, err := RunIndexed(ws, Query{Kind: KindText, Pattern: "kelvin", CaseSensitive: false})
	if err != nil || len(resK.Files) != 1 || resK.Files[0].File != "kelvin.txt" || resK.Files[0].Lines[0].Text != "var \u212aelvin = 42" {
		t.Fatalf("Kelvin U+212A case-insensitive search failed: res=%+v err=%v", resK, err)
	}

	resKRe, err := RunIndexed(ws, Query{Kind: KindRegex, Pattern: `kelvin`, CaseSensitive: false})
	if err != nil || len(resKRe.Files) != 1 || resKRe.Files[0].File != "kelvin.txt" {
		t.Fatalf("Kelvin U+212A regex search failed: res=%+v err=%v", resKRe, err)
	}

	resI, err := RunIndexed(ws, Query{Kind: KindText, Pattern: "istanbul", CaseSensitive: false})
	if err != nil || len(resI.Files) != 1 || resI.Files[0].File != "dotted.txt" {
		t.Fatalf("Turkish dotted I case-insensitive search failed: res=%+v err=%v", resI, err)
	}

	resS, err := RunIndexed(ws, Query{Kind: KindRegex, Pattern: `sample`, CaseSensitive: false})
	if err != nil || len(resS.Files) != 1 || resS.Files[0].File != "longs.txt" {
		t.Fatalf("Latin long s regex search failed: res=%+v err=%v", resS, err)
	}

	resCJK, err := RunIndexed(ws, Query{Kind: KindText, Pattern: "tokenAlpha", ContextLines: 1})
	if err != nil || len(resCJK.Files) != 1 || len(resCJK.Files[0].Lines) != 3 {
		t.Fatalf("CJK CRLF context search failed: res=%+v err=%v", resCJK, err)
	}
	if resCJK.Files[0].Lines[0].Text != "第一行" || resCJK.Files[0].Lines[2].Text != "第三行" {
		t.Fatalf("CJK CRLF context trimming failed: %+v", resCJK.Files[0].Lines)
	}

	resAlt, err := RunIndexed(ws, Query{Kind: KindRegex, Pattern: `tokenAlpha|branchBeta`, CaseSensitive: true})
	if err != nil || len(resAlt.Files) != 2 {
		t.Fatalf("regex alternate narrowing failed: res=%+v err=%v", resAlt, err)
	}

	resConcat, err := RunIndexed(ws, Query{Kind: KindRegex, Pattern: `branchBeta\s+here`, CaseSensitive: true})
	if err != nil || len(resConcat.Files) != 1 || resConcat.Files[0].File != "alt.txt" {
		t.Fatalf("regex concat narrowing failed: res=%+v err=%v", resConcat, err)
	}

	resFWM, err := RunIndexed(ws, Query{Kind: KindText, Pattern: "branchBeta", Output: OutputFilesWithMatches})
	if err != nil || len(resFWM.Files) != 1 || resFWM.Files[0].File != "alt.txt" {
		t.Fatalf("files_with_matches search failed: res=%+v err=%v", resFWM, err)
	}

	resCount, err := RunIndexed(ws, Query{Kind: KindText, Pattern: "第三行", Output: OutputCount})
	if err != nil || len(resCount.Files) != 1 || resCount.Files[0].Count != 1 {
		t.Fatalf("non-ASCII count search failed: res=%+v err=%v", resCount, err)
	}
}

func TestSearchLineAnchoredRegexUnicodeFoldMultilineCRLF(t *testing.T) {
	dir := t.TempDir()
	files := map[string]string{
		"char_only_miss.txt": "line1\r\n\u212a \u017f\r\nline3\r\n",
		"kelvin_lf.txt":      "line1\n\u212aelvin\nline3\n",
		"kelvin_crlf.txt":    "line1\r\n\u212aelvin\r\nline3\r\n",
		"kelvin_ascii.txt":   "line1\r\nkelvin\r\nline3\r\n",
		"kelvin_miss.txt":    "line1\r\n\u212aelvin extra\r\nline3\r\n",
		"socks_lf.txt":       "line1\n\u017focks\nline3\n",
		"socks_crlf.txt":     "line1\r\n\u017focks\r\nline3\r\n",
		"socks_ascii.txt":    "line1\r\nsocks\r\nline3\r\n",
		"socks_miss.txt":     "line1\r\n\u017focks extra\r\nline3\r\n",
	}
	for rel, content := range files {
		if err := os.WriteFile(filepath.Join(dir, rel), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	ws, err := index.BuildWorkspace(pathutil.Abs(dir), 32<<20)
	if err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name      string
		pattern   string
		wantFiles []string
		wantLine  int
	}{
		{
			name:      "anchored_kelvin",
			pattern:   `^kelvin$`,
			wantFiles: []string{"kelvin_ascii.txt", "kelvin_crlf.txt", "kelvin_lf.txt"},
			wantLine:  2,
		},
		{
			name:      "anchored_socks",
			pattern:   `^socks$`,
			wantFiles: []string{"socks_ascii.txt", "socks_crlf.txt", "socks_lf.txt"},
			wantLine:  2,
		},
		{
			name:      "literal_kelvin_no_false_positive",
			pattern:   `kelvin`,
			wantFiles: []string{"kelvin_ascii.txt", "kelvin_crlf.txt", "kelvin_lf.txt", "kelvin_miss.txt"},
			wantLine:  2,
		},
		{
			name:      "literal_socks_no_false_positive",
			pattern:   `socks`,
			wantFiles: []string{"socks_ascii.txt", "socks_crlf.txt", "socks_lf.txt", "socks_miss.txt"},
			wantLine:  2,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			for _, runner := range []struct {
				label string
				fn    func(Query) (Result, error)
			}{
				{"indexed", func(q Query) (Result, error) { return RunIndexed(ws, q) }},
				{"cold", func(q Query) (Result, error) { return ColdSearch(dir, q) }},
			} {
				res, err := runner.fn(Query{
					Kind:          KindRegex,
					Pattern:       tc.pattern,
					CaseSensitive: false,
					Multiline:     false,
				})
				if err != nil {
					t.Fatalf("%s: unexpected error: %v", runner.label, err)
				}
				if len(res.Files) != len(tc.wantFiles) {
					t.Fatalf("%s: got %d files (%+v), want %v", runner.label, len(res.Files), res.Files, tc.wantFiles)
				}
				for i, wantFile := range tc.wantFiles {
					fm := res.Files[i]
					if fm.File != wantFile {
						t.Fatalf("%s: file[%d] = %q, want %q", runner.label, i, fm.File, wantFile)
					}
					if len(fm.Lines) != 1 || fm.Lines[0].LineNumber != tc.wantLine {
						t.Fatalf("%s: %s lines = %+v, want single match on line %d", runner.label, wantFile, fm.Lines, tc.wantLine)
					}
				}
			}
		})
	}
}
