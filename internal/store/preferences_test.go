package store

import (
	"agy-dart/internal/config"
	"testing"
)

func TestDashboardPurgeRollback(t *testing.T) {
	db := openTestDB(t)
	if _, err := db.RecordModifiedFile("current", []string{"keep.ts"}, "", "edit"); err != nil {
		t.Fatal(err)
	}
	ref, err := db.IndexContent(IndexInput{SessionID: "current", Label: "keep", Content: "SURVIVES"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.raw.Exec("CREATE TRIGGER refuse BEFORE DELETE ON session_checkpoints BEGIN SELECT RAISE(ABORT,'stop'); END"); err != nil {
		t.Fatal(err)
	}
	for _, scope := range []PurgeScope{PurgeSession, PurgeApp, PurgeAll} {
		err = db.Update(t.Context(), func(tx *Tx) error {
			_, err := tx.Purge(PurgeSpec{Scope: scope, SessionID: "current", SinceTs: 1})
			return err
		})
		if err == nil {
			t.Fatal("purge succeeded despite abort", scope)
		}
		w, err := db.ChunkWindow(ChunkWindowQuery{SourceID: ref.SourceID, SessionID: "current", Scope: "session"})
		if err != nil || w == nil || len(w.Chunks) == 0 {
			t.Fatalf("%s partial delete %v %v", scope, w, err)
		}
	}
}

func TestDashboardPreferencePriority(t *testing.T) {
	db := openTestDB(t)
	env := config.MapEnv{HomeDir: t.TempDir(), CwdDir: t.TempDir(), Vars: map[string]string{}}
	cfg := config.Load(env)
	check := func(want int) {
		t.Helper()
		p, e := db.Preferences("mine", cfg)
		if e != nil || p.Config.MaxReadBytes != want {
			t.Fatalf("want %d got %d err=%v", want, p.Config.MaxReadBytes, e)
		}
	}
	check(cfg.MaxReadBytes)
	if err := db.SavePreference("all", "cutoff", 16384); err != nil {
		t.Fatal(err)
	}
	check(16384)
	if err := db.SavePreference("app", "cutoff", 8192); err != nil {
		t.Fatal(err)
	}
	check(8192)
	if err := db.SavePreference("mine", "cutoff", 4096); err != nil {
		t.Fatal(err)
	}
	check(4096)
	env.Vars["AGY_DART_MAX_READ_BYTES"] = "22000"
	cfg = config.Load(env)
	check(22000)
	if err := SetMeta(db.Q, KeyAutoUpdateInstall(), AutoUpdateInstall{Version: "1.2.3"}); err != nil {
		t.Fatal(err)
	}
	p, e := db.Preferences("mine", cfg)
	if e != nil || p.Config.AutoUpdateInstall {
		t.Fatal("install receipt is not consent", e)
	}
	if err := db.SavePreference("all", "auto_update:install", true); err != nil {
		t.Fatal(err)
	}
	old, ok, err := GetMeta(db.Q, KeyAutoUpdateInstall())
	if err != nil || !ok || old.Version != "1.2.3" {
		t.Fatal("lost legacy receipt", old, err)
	}
	p, e = db.Preferences("mine", cfg)
	if e != nil || !p.Config.AutoUpdateInstall {
		t.Fatal("lost preference", e)
	}
}
