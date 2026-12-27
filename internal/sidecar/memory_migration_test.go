package sidecar

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"agy-dart/internal/store"
)

func TestMemoryMigrationRequiresConfirmedWorkspace(t *testing.T) {
	h := newContractHarness(t, ModeStandalone, true)
	home := h.svc.deps.Env.Home()
	ws := filepath.Join(t.TempDir(), "My Project.md")
	if err := os.Mkdir(ws, 0700); err != nil {
		t.Fatal(err)
	}
	canonical, err := filepath.EvalSymlinks(ws)
	if err != nil {
		t.Fatal(err)
	}
	hashInput := canonical
	if runtime.GOOS == "windows" {
		hashInput = strings.ToLower(canonical)
	}
	// JS slices the hex string, not the digest bytes.
	jsHash := fmt.Sprintf("%x", sha256.Sum256([]byte(hashInput)))[:12]
	legacy := filepath.Join(home, ".agy-dart", "memory", "my-project-md-"+jsHash)
	dest := filepath.Join(canonical, ".agy-dart", "memory")
	if err := os.MkdirAll(filepath.Join(legacy, "topics"), 0700); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{"MEMORY.md": "# Archived\r\n", "topics/notes.md": "海棠 🌿\n", "notes.txt": "extra"}
	for p, body := range files {
		if err := os.WriteFile(filepath.Join(legacy, p), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	stats := func() map[string]any {
		body, _ := json.Marshal(map[string]string{"sessionId": "migration", "cwd": ws, "scope": "app"})
		status, obj, _ := h.doJSON(t, ModeStandalone, "POST", "/api/stats", string(body))
		if status != 200 {
			t.Fatalf("stats HTTP %d", status)
		}
		plan, _ := obj["memoryMigration"].(map[string]any)
		return plan
	}
	if stats() != nil {
		t.Fatal("caller cwd alone selected a migration")
	}
	bind := func(dir string) {
		if err := store.SetMeta(h.db.Q, store.KeySessionWorkspace("migration"), store.SessionWorkspace{Workspace: dir}); err != nil {
			t.Fatal(err)
		}
	}
	bind(ws)
	plan := stats()
	if plan["source"] != legacy || plan["destination"] != dest || plan["blocked"] != false {
		t.Fatalf("missing migration prompt: %v", plan)
	}
	submit := func(confirm bool) int {
		raw, _ := json.Marshal(map[string]any{"sessionId": "migration", "source": legacy, "destination": dest, "confirm": confirm})
		code, _, _ := h.doJSON(t, ModeStandalone, "POST", "/api/memory-migrate", string(raw))
		return code
	}
	if submit(false) == 200 {
		t.Fatal("unconfirmed migration")
	}
	bind(t.TempDir())
	if submit(true) == 200 {
		t.Fatal("stale workspace selection accepted")
	}
	bind(ws)
	if _, err := os.Stat(dest); !os.IsNotExist(err) {
		t.Fatalf("destination changed before explicit action: %v", err)
	}
	if code := submit(true); code != 200 {
		t.Fatalf("confirmed migration HTTP %d", code)
	}
	for _, dir := range []string{legacy, dest} {
		for p, body := range files {
			got, err := os.ReadFile(filepath.Join(dir, p))
			if err != nil || string(got) != body {
				t.Fatalf("%s: %q, %v", p, got, err)
			}
		}
		if _, err := os.Stat(filepath.Join(dir, ".memory.lock")); !os.IsNotExist(err) {
			t.Fatal("lock persisted")
		}
	}
	if stats() != nil {
		t.Fatal("completed migration offered again")
	}
	if _, err := os.Stat(filepath.Join(dest, ".migrated-from-js")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dest, "MEMORY.md"), []byte("new"), 0600); err != nil {
		t.Fatal(err)
	}
	if submit(true) == 200 {
		t.Fatal("stale second click accepted")
	}
	if got, _ := os.ReadFile(filepath.Join(dest, "MEMORY.md")); string(got) != "new" {
		t.Fatal("newer notes overwritten")
	}
}
