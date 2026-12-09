package search_test

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/native/agy-fast/internal/index"
	"agy-dart/native/agy-fast/internal/search"
	"agy-dart/native/agy-fast/internal/slice"
)

func setupFixtureRepo(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	mustWrite := func(rel, body string) {
		p := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mustWrite(".gitignore", "ignored.log\ngen/\n")
	mustWrite("ignored.log", "NeedleAlpha should be ignored\n")
	mustWrite("gen/out.js", "NeedleAlpha inside ignored dir\n")
	mustWrite(".env", "SECRET_KEY=NeedleAlpha\n")
	mustWrite(".env.example", "EXAMPLE_KEY=NeedleAlpha\n")
	mustWrite("src/alpha.js", "line1\nexport function NeedleAlpha() { return 1; }\nline3\n")
	mustWrite("src/beta.ts", "const x = 'needlealpha';\nconst y = 'NeedleAlpha';\n")
	mustWrite("src/bin.dat", "NeedleAlpha\x00binary")
	return root
}

func TestColdVsIndexedParityBothTiersAndInvalidation(t *testing.T) {
	root := setupFixtureRepo(t)
	caseFalse := false

	// Build both full tier (large budget) and trigram-only tier (1 byte budget -> forces trigram-only!).
	wsFull, err := index.BuildWorkspace(root, 48*1024*1024)
	if err != nil {
		t.Fatal(err)
	}
	if wsFull.Mode() != index.ModeFull {
		t.Fatalf("expected ModeFull, got %s", wsFull.Mode())
	}
	wsTri, err := index.BuildWorkspace(root, 1)
	if err != nil {
		t.Fatal(err)
	}
	if wsTri.Mode() != index.ModeTrigramOnly {
		t.Fatalf("expected ModeTrigramOnly, got %s", wsTri.Mode())
	}

	queries := []search.Query{
		{Type: "text", Pattern: "NeedleAlpha", DenySensitive: true, ContextLines: 1},
		{Type: "text", Pattern: "needlealpha", CaseSensitive: &caseFalse, DenySensitive: true},
		{Type: "regex", Pattern: `Needle[A-Z][a-z]+`, DenySensitive: true},
		{Type: "text", Pattern: "NeedleAlpha", OutputMode: "files_with_matches", DenySensitive: true},
		{Type: "text", Pattern: "NeedleAlpha", OutputMode: "count", DenySensitive: true},
		{Type: "glob", Pattern: "**/*.ts", DenySensitive: true},
		{Type: "fuzzy", Pattern: "alpha", DenySensitive: true},
	}

	for _, q := range queries {
		cold, err := search.ColdSearch(root, q)
		if err != nil {
			t.Fatalf("cold %+v: %v", q, err)
		}
		full, err := search.RunIndexed(wsFull, q)
		if err != nil {
			t.Fatalf("full %+v: %v", q, err)
		}
		tri, err := search.RunIndexed(wsTri, q)
		if err != nil {
			t.Fatalf("tri %+v: %v", q, err)
		}
		// Normalize engine label before deep comparison.
		cold.Engine, full.Engine, tri.Engine = "", "", ""
		cb, _ := json.Marshal(cold)
		fb, _ := json.Marshal(full)
		tb, _ := json.Marshal(tri)
		if !bytes.Equal(cb, fb) {
			t.Fatalf("cold != full for %+v:\ncold=%s\nfull=%s", q, cb, fb)
		}
		if !bytes.Equal(cb, tb) {
			t.Fatalf("cold != trigram-only for %+v:\ncold=%s\ntri=%s", q, cb, tb)
		}
		if strings.Contains(string(cb), "\".env\"") || strings.Contains(string(cb), "ignored.log") || strings.Contains(string(cb), "bin.dat") {
			t.Fatalf("sensitive/ignored/binary leaked: %s", cb)
		}
	}

	// Synchronous write invalidation must make newly written token visible immediately on both tiers.
	newFile := filepath.Join(root, "src", "fresh.js")
	if err := os.WriteFile(newFile, []byte("const BrandNewOmegaToken = 99;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := wsFull.Invalidate([]string{newFile}); err != nil {
		t.Fatal(err)
	}
	if err := wsTri.Invalidate([]string{newFile}); err != nil {
		t.Fatal(err)
	}
	for _, ws := range []*index.Workspace{wsFull, wsTri} {
		res, err := search.RunIndexed(ws, search.Query{Type: "text", Pattern: "BrandNewOmegaToken"})
		if err != nil || res.TotalMatches != 1 || len(res.Files) != 1 || res.Files[0].File != "src/fresh.js" {
			t.Fatalf("invalidation failed on %s: res=%+v err=%v", ws.Mode(), res, err)
		}
	}
}

func TestSnapshotRoundTripAndSliceSecurity(t *testing.T) {
	root := setupFixtureRepo(t)
	ws, err := index.BuildWorkspace(root, 48*1024*1024)
	if err != nil {
		t.Fatal(err)
	}
	snapPath := filepath.Join(t.TempDir(), "ws.snap")
	if err := ws.SaveSnapshot(snapPath); err != nil {
		t.Fatal(err)
	}
	loaded, err := index.LoadSnapshot(snapPath, root, 48*1024*1024)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Mode() != index.ModeTrigramOnly {
		t.Fatalf("loaded snapshot should start in trigram-only mode, got %s", loaded.Mode())
	}
	res, err := search.RunIndexed(loaded, search.Query{Type: "text", Pattern: "NeedleAlpha", DenySensitive: true})
	if err != nil || res.TotalMatches != 2 {
		t.Fatalf("snapshot search mismatch: res=%+v err=%v", res, err)
	}

	// Slice security: boundary escape & sensitive file must be refused; valid slice succeeds.
	if _, err := slice.Read(ws, slice.Request{Cwd: root, Path: "../outside.txt", Ranges: []slice.Range{{Start: 1, End: 2}}}); err == nil {
		t.Fatal("expected boundary escape error")
	}
	if _, err := slice.Read(ws, slice.Request{Cwd: root, Path: ".env", Ranges: []slice.Range{{Start: 1, End: 2}}, DenySensitive: true}); err == nil {
		t.Fatal("expected sensitive file deny error")
	}
	sRes, err := slice.Read(ws, slice.Request{Cwd: root, Path: "src/alpha.js", Ranges: []slice.Range{{Start: 2, End: 2}}})
	if err != nil || len(sRes.Segments) != 1 || len(sRes.Segments[0].Lines) != 1 || !strings.Contains(sRes.Segments[0].Lines[0], "NeedleAlpha") {
		t.Fatalf("unexpected slice result: %+v err=%v", sRes, err)
	}
}
