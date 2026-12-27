package installer

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/pathutil"
)

func TestLiveTargetOwnersNeverExpire(t *testing.T) {
	const old = `{"pid":123,"startedAt":1,"token":"live"}`
	for _, guard := range []bool{false, true} {
		path := filepath.Join(t.TempDir(), "targets.lock")
		held := path
		if guard {
			seedMigration(t, path, "99999902")
			held += ".reclaim"
		}
		seedMigration(t, held, old)
		h, err := AcquireTargetsLock(pathutil.Abs(path), LockOptions{
			ProbePID:     func(pid int) bool { return pid == 123 },
			StaleLockAge: time.Nanosecond,
			RetryDelay:   time.Millisecond, MaxRetries: 2,
		})
		if err == nil {
			h.Release()
			t.Errorf("reclaimed live owner of %s", held)
		} else if got := readMigration(t, held); got != old {
			t.Errorf("lock rewritten: %q", got)
		}
	}
}

func TestLockReleaseRequiresOwnToken(t *testing.T) {
	for _, replacement := range []string{"", "123", `{"pid":123}`, `{"pid":123,"token":"other"}`, "incomplete"} {
		p := pathutil.Abs(filepath.Join(t.TempDir(), "targets.lock.reclaim"))
		h, err := AcquireTargetsLock(p, LockOptions{})
		if err != nil {
			t.Fatal(err)
		}
		seedMigration(t, string(p), replacement)
		h.Release()
		got, err := os.ReadFile(string(p))
		if err != nil || string(got) != replacement {
			t.Errorf("removed replacement %q: got=%q err=%v", replacement, got, err)
		}
	}
}

func TestTargetLocksRecoverAfterProcessExit(t *testing.T) {
	const childPath = "AGY_TEST_CHILD_LOCK_PATH"
	if p := os.Getenv(childPath); p != "" {
		// Simulate an interrupted install by exiting without releasing either lock.
		for _, suffix := range []string{"", ".reclaim"} {
			if _, err := AcquireTargetsLock(pathutil.Abs(p+suffix), LockOptions{}); err != nil {
				t.Fatal(err)
			}
		}
		return
	}
	p := pathutil.Abs(filepath.Join(t.TempDir(), "targets.lock"))
	child := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestTargetLocksRecoverAfterProcessExit$")
	child.Env = append(os.Environ(), childPath+"="+string(p))
	if out, err := child.CombinedOutput(); err != nil {
		t.Fatalf("child: %v, %s", err, out)
	}
	h, err := AcquireTargetsLock(p, LockOptions{MaxRetries: 1, RetryDelay: time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	h.Release()
	if leftovers, err := os.ReadDir(filepath.Dir(string(p))); err != nil || len(leftovers) != 0 {
		t.Errorf("leftover locks: %v, %v", leftovers, err)
	}
}

func TestReclaimRejectsUncertainOwnership(t *testing.T) {
	for _, tc := range []string{"empty", "malformed", "target-replaced", "guard-replaced", "guard-lost"} {
		t.Run(tc, func(t *testing.T) {
			lp := filepath.Join(t.TempDir(), "targets.lock")
			guard := lp + ".reclaim"
			const live = `{"pid":123,"token":"live"}`
			seedMigration(t, lp, "99999902")
			wantPath, want := lp, live
			switch tc {
			case "empty", "malformed":
				want = `{"pid":123,"token":[]}`
				if tc == "empty" {
					want = ""
				}
				seedMigration(t, lp, want)
				old := time.Unix(1, 0)
				if err := os.Chtimes(lp, old, old); err != nil {
					t.Fatal(err)
				}
			case "guard-replaced":
				wantPath = guard
				seedMigration(t, guard, "99999903")
			case "guard-lost":
				want = "99999902"
			}
			probes := 0
			h, err := AcquireTargetsLock(pathutil.Abs(lp), LockOptions{
				MaxRetries: 2, RetryDelay: time.Millisecond,
				ProbePID: func(pid int) bool {
					probes++
					if probes == 2 {
						switch tc {
						case "target-replaced":
							seedMigration(t, lp, live)
						case "guard-replaced", "guard-lost":
							seedMigration(t, guard, live)
						}
					}
					return pid == 123
				},
			})
			if err == nil {
				h.Release()
				t.Fatal("reclaimed lock without proof of ownership")
			}
			if got := readMigration(t, wantPath); got != want {
				t.Fatalf("lock changed: got=%q want=%q", got, want)
			}
		})
	}
}

func TestLegacyPluginTargetLocksCoverInstallAndUninstall(t *testing.T) {
	for _, tc := range []string{"primary", "project", "secondary"} {
		t.Run(tc, func(t *testing.T) {
			env, src := testEnvAndSourceBin(t)
			opts := Options{SourceBinary: src}
			if tc == "project" {
				opts.Project = pathutil.Abs(env.Home())
			}
			l, err := ResolveLayout(env, opts)
			if err != nil {
				t.Fatal(err)
			}
			dir := string(l.PluginRoot)
			if tc == "secondary" {
				other := filepath.Join(env.Home(), "other")
				env.Vars["GEMINI_HOME"] = other
				dir = filepath.Join(other, "config", "plugins", "agy-dart")
			}
			hold := func() *LockHandle {
				h, err := AcquireTargetsLock(pathutil.Abs(dir+".install.lock"), LockOptions{})
				if err != nil {
					t.Fatal(err)
				}
				return h
			}
			owner := hold()
			_, err = Install(t.Context(), env, opts)
			owner.Release()
			if err == nil {
				t.Error("install bypassed a plugin lock")
			}
			if _, err := os.Stat(string(l.PluginBin)); !os.IsNotExist(err) {
				t.Error("plugin was written before all locks were held")
			}
			if _, err := Install(t.Context(), env, opts); err != nil {
				t.Fatal(err)
			}
			owner = hold()
			_, err = Uninstall(t.Context(), env, opts)
			owner.Release()
			if err == nil {
				t.Error("uninstall bypassed a plugin lock")
			}
			if _, err := os.Stat(string(l.PluginBin)); err != nil {
				t.Error("plugin was removed before all locks were held")
			}
			if _, err := Uninstall(t.Context(), env, opts); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestDSHRejectsUnsafeDocumentsWithoutWriting(t *testing.T) {
	for _, raw := range []string{
		"---\nkey: value\n", "-key: value\n", "  - id: indented\n",
		"- id: first\nkey: value\n", "- id: first\n---\n- id: second\n",
		"- &first {id: x}\n- *first\n", "- id: 'unterminated\n",
		"# comment\rkey: value\r",
	} {
		env, src := testEnvAndSourceBin(t)
		p := filepath.Join(env.Home(), ".dsh", "profiles", "desktop", "cordis.patch.yml")
		seedMigration(t, p, raw)
		_, err := Install(t.Context(), env, Options{Targets: []TargetName{TargetDSH}, SourceBinary: src})
		if got := readMigration(t, p); err == nil || got != raw {
			t.Errorf("accepted or rewrote unsupported document %q: %v", raw, err)
		}
	}
}

func TestDSHRejectsNestedManagedText(t *testing.T) {
	for _, raw := range []string{
		"- key: |\n  " + managedBlockStart + "\n  - insert: []\n  " + managedBlockEnd + "\n",
		"- key:\n" + managedBlockStart + "\n  - insert: []\n" + managedBlockEnd + "\n",
	} {
		if _, err := removeDSHBlock([]byte(raw), nil); err == nil {
			t.Errorf("accepted nested managed text %q", raw)
		}
	}
}

func TestDSHCompatibleDocumentRoundTripAndRefusal(t *testing.T) {
	env, src := testEnvAndSourceBin(t)
	p := filepath.Join(env.Home(), ".dsh", "profiles", "desktop", "cordis.patch.yml")
	const raw = "# existing\r\n- insert:\r\n    - id: custom\r\n      name: 'keep'\r\n"
	seedMigration(t, p, raw)
	opts := Options{Targets: []TargetName{TargetDSH}, SourceBinary: src}
	if _, err := Install(t.Context(), env, opts); err != nil {
		t.Fatal(err)
	}
	installed := readMigration(t, p)
	if !strings.HasPrefix(installed, raw) {
		t.Fatalf("user content changed: %q", installed)
	}
	changed := installed + "---\nkey: value\n"
	seedMigration(t, p, changed)
	if _, err := Uninstall(t.Context(), env, opts); err == nil || readMigration(t, p) != changed {
		t.Errorf("uninstall accepted an ambiguous document: %v", err)
	}
	seedMigration(t, p, installed)
	if _, err := Uninstall(t.Context(), env, opts); err != nil || readMigration(t, p) != raw {
		t.Errorf("valid YAML failed round trip: %v", err)
	}
}
