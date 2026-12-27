package contexttools

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/mcp"
)

func TestMemoryDirectoryFollowsWorkspace(t *testing.T) {
	f := newV1225Fixture(t, "memory-owner")
	env := f.deps.Env.(*config.MapEnv)
	env.Vars["AGY_DART_MEMORY_BANK"] = "true"
	for _, tc := range []struct{ dir, expect string }{
		{"", filepath.Join(f.cwd, ".agy-dart", "memory")},
		{"my-notes", filepath.Join(f.cwd, "my-notes")},
		{"~/shared", filepath.Join(f.dir, "shared")},
		{filepath.Join(f.dir, "custom"), filepath.Join(f.dir, "custom")},
	} {
		t.Run(tc.dir, func(t *testing.T) {
			if err := os.MkdirAll(tc.expect, 0700); err != nil {
				t.Fatal(err)
			}
			marker := "memory" + filepath.Base(tc.expect) + "needle"
			if err := os.WriteFile(filepath.Join(tc.expect, "MEMORY.md"), []byte(marker), 0600); err != nil {
				t.Fatal(err)
			}
			env.Vars["AGY_DART_MEMORY_DIR"] = tc.dir
			args, _ := json.Marshal(map[string]any{"queries": []string{marker}, "cwd": f.cwd})
			call := mcp.Call{Args: args, Meta: mcp.Meta{ConversationID: "memory-owner"}}
			got := f.deps.callSearch(t.Context(), call).Fit(8800)
			if got.IsError || !strings.Contains(got.Text, "\"totalMatches\":1") {
				t.Errorf("owner sync failed for %q: %s", tc.dir, got.Text)
			}
			doctor := f.deps.callDoctor(t.Context(), call).Fit(8800)
			var doc struct{ MemoryBank struct{ Dir string } }
			if err := json.Unmarshal([]byte(doctor.Text), &doc); err != nil {
				t.Fatal(err)
			}
			// A Windows runner may pass a short TEMP alias to the test binary.
			actual, gErr := os.Stat(doc.MemoryBank.Dir)
			want, wErr := os.Stat(tc.expect)
			if gErr != nil || wErr != nil || !os.SameFile(actual, want) {
				t.Errorf("directory=%q want %q", doc.MemoryBank.Dir, tc.expect)
			}
		})
	}
}
