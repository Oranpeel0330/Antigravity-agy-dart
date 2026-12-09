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

func TestJudgeBlockersSensitiveJunctionInvalidateAndUnicodeFold(t *testing.T) {
	root := setupFixtureRepo(t)
	outside := t.TempDir()
	outsideFile := filepath.Join(outside, "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("OUTSIDE SECRET\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "prod.env"), []byte("TOKEN=LeakProbe123\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "secrets.yaml"), []byte("api_key: LeakProbe123\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "node_modules"), 0o755); err != nil {
		t.Fatal(err)
	}
	nmFile := filepath.Join(root, "node_modules", "m.js")
	if err := os.WriteFile(nmFile, []byte("const LeakProbe123 = 1;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "src", "unicode.txt"), []byte("ÄBCD value\n\u212Aey kelvin\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	wsFull, err := index.BuildWorkspace(root, 48*1024*1024)
	if err != nil {
		t.Fatal(err)
	}
	wsTri, err := index.BuildWorkspace(root, 1)
	if err != nil {
		t.Fatal(err)
	}

	// 1. Invalidate must NOT admit hidden (.env), ignored (ignored.log), or pruned (node_modules/m.js) paths.
	badPaths := []string{filepath.Join(root, ".env"), filepath.Join(root, "ignored.log"), nmFile}
	if err := wsFull.Invalidate(badPaths); err != nil {
		t.Fatal(err)
	}
	if err := wsTri.Invalidate(badPaths); err != nil {
		t.Fatal(err)
	}
	for _, ws := range []*index.Workspace{wsFull, wsTri} {
		r, err := search.RunIndexed(ws, search.Query{Type: "text", Pattern: "LeakProbe123", DenySensitive: true})
		if err != nil || r.TotalMatches != 0 {
			t.Fatalf("sensitive/ignored/pruned leaked on %s: res=%+v err=%v", ws.Mode(), r, err)
		}
		if _, err := slice.Read(ws, slice.Request{Cwd: root, Path: "prod.env", Ranges: []slice.Range{{Start: 1, End: 1}}, DenySensitive: true}); err == nil {
			t.Fatal("expected prod.env slice denied")
		}
		if _, err := slice.Read(ws, slice.Request{Cwd: root, Path: "secrets.yaml", Ranges: []slice.Range{{Start: 1, End: 1}}, DenySensitive: true}); err == nil {
			t.Fatal("expected secrets.yaml slice denied")
		}
	}

	// 2. Non-ASCII case-insensitive parity across cold, full, and trigram-only tiers (umlaut + Kelvin sign).
	caseFalse := false
	for _, pat := range []string{"äbcd", "key"} {
		q := search.Query{Type: "text", Pattern: pat, CaseSensitive: &caseFalse, DenySensitive: true}
		cold, err := search.ColdSearch(root, q)
		if err != nil || cold.TotalMatches != 1 {
			t.Fatalf("cold unicode fold failed for %q: res=%+v err=%v", pat, cold, err)
		}
		for _, ws := range []*index.Workspace{wsFull, wsTri} {
			got, err := search.RunIndexed(ws, q)
			if err != nil || got.TotalMatches != cold.TotalMatches {
				t.Fatalf("%s unicode fold mismatch for %q: got=%+v cold=%+v err=%v", ws.Mode(), pat, got, cold, err)
			}
		}
	}

	// 3. Symlink/junction escape in slice.Read must be blocked.
	linkPath := filepath.Join(root, "extlink")
	if os.Symlink(outside, linkPath) == nil {
		if _, err := slice.Read(wsFull, slice.Request{Cwd: root, Path: "extlink/secret.txt", Ranges: []slice.Range{{Start: 1, End: 1}}}); err == nil {
			t.Fatal("expected symlink escape error in slice.Read")
		}
	}
}
