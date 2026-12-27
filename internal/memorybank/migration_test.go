package memorybank

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func newMigrationFixture(t *testing.T) *Bank {
	t.Helper()
	b, err := ForWorkspace(t.TempDir(), t.TempDir(), "", WithLockTimeout(0))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(b.legacyDir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(b.legacyDir, "MEMORY.md"), []byte("archive"), 0600); err != nil {
		t.Fatal(err)
	}
	return b
}

func TestMigrationPreservesBothSidesOnFailure(t *testing.T) {
	for _, tc := range []string{"nonempty", "invalid-marker", "cancel", "old-writer", "late-link"} {
		t.Run(tc, func(t *testing.T) {
			b := newMigrationFixture(t)
			dest := string(b.Root())
			ctx := t.Context()
			var keep string
			switch tc {
			case "nonempty", "invalid-marker":
				if err := os.MkdirAll(dest, 0700); err != nil {
					t.Fatal(err)
				}
				keep = filepath.Join(dest, "MEMORY.md")
				if tc == "invalid-marker" {
					keep = filepath.Join(dest, migratedMarker)
				}
				if err := os.WriteFile(keep, []byte("new"), 0600); err != nil {
					t.Fatal(err)
				}
				if src, blocked := b.PendingMigration(); src != b.legacyDir || !blocked {
					t.Errorf("collision should be visible: %q blocked=%v", src, blocked)
				}
			case "cancel":
				var cancel context.CancelFunc
				ctx, cancel = context.WithCancel(ctx)
				cancel()
			case "old-writer":
				legacy, err := New(b.legacyDir)
				if err != nil {
					t.Fatal(err)
				}
				release, err := legacy.acquireLock()
				if err != nil {
					t.Fatal(err)
				}
				defer release()
			case "late-link":
				// Sort after MEMORY.md so the copy, not only detection, has to reject it.
				makeMigrationLink(t, t.TempDir(), filepath.Join(b.legacyDir, "topics"))
			}
			if err := b.MigrateLegacy(ctx); err == nil || (tc == "cancel" && !errors.Is(err, context.Canceled)) {
				t.Fatalf("migration error: %v", err)
			}
			if got, err := os.ReadFile(filepath.Join(b.legacyDir, "MEMORY.md")); err != nil || string(got) != "archive" {
				t.Fatalf("legacy changed: %q %v", got, err)
			}
			if keep != "" {
				if got, err := os.ReadFile(keep); err != nil || string(got) != "new" {
					t.Fatalf("destination changed: %q %v", got, err)
				}
			} else if _, err := os.Lstat(dest); !os.IsNotExist(err) {
				t.Fatalf("destination published: %v", err)
			}
			if paths, err := filepath.Glob(filepath.Join(filepath.Dir(dest), ".memory-migrate-*")); err != nil || len(paths) > 0 {
				t.Errorf("staging left behind: %v %v", paths, err)
			}
		})
	}
}

func makeMigrationLink(t *testing.T, target, link string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		if out, err := exec.Command("cmd.exe", "/d", "/c", "mklink", "/J", link, target).CombinedOutput(); err != nil {
			t.Fatalf("%s %v", out, err)
		}
	} else if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
}

func TestMemoryDirectoryGuardAndEmptyDestination(t *testing.T) {
	b := newMigrationFixture(t)
	workspace := b.workspace
	home := t.TempDir()
	makeMigrationLink(t, home, filepath.Join(workspace, "redirect"))
	for _, dir := range []string{"../escape", "redirect/notes", home, "~"} {
		if other, err := ForWorkspace(workspace, home, dir); err == nil {
			t.Errorf("accepted unsafe directory %q: %v", dir, other.root)
		}
	}
	if dir, err := ForWorkspace(workspace, home, "custom"); err != nil || dir.legacyDir != "" {
		t.Errorf("explicit directory opted into default migration: %v", err)
	}
	if err := os.MkdirAll(string(b.Root()), 0700); err != nil {
		t.Fatal(err)
	}
	if err := b.MigrateLegacy(t.Context()); err != nil {
		t.Fatal(err)
	}
	if source, _ := b.PendingMigration(); source != "" {
		t.Fatal("completed plan offered again")
	}
	if got := SanitizeTopicSlug(strings.Repeat("a", 47) + "!b"); got != strings.Repeat("a", 47) {
		t.Errorf("topic truncation changed: %q", got)
	}
}
