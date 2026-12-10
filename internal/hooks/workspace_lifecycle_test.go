package hooks

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

func TestSessionWorkspaceHookLifecycle(t *testing.T) {
	wsDir := t.TempDir()
	dbPath := pathutil.Abs(filepath.Join(t.TempDir(), "state.db"))
	nowMs := int64(1_700_000_000_000)

	rt := &Runtime{
		Ctx: context.Background(),
		Env: config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH": string(dbPath),
			},
			HomeDir: t.TempDir(),
			CwdDir:  wsDir,
		},
		Config: config.Load(config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH": string(dbPath),
			},
		}),
		Now: func() int64 { return nowMs },
	}

	db, err := store.Open(dbPath, store.CreateIfMissing, store.HookProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()

	call := Call{
		CwdRaw: wsDir,
		Cwd:    pathutil.Abs(wsDir),
		ID: identity.Identity{
			Direct: "conv-life-1",
			Root:   "conv-life-1",
			Role:   identity.Primary,
		},
	}

	// 1. SessionStart writes active=true
	(sessionStartHandler{}).Slow(rt, call, db)
	res := store.ResolveUniqueActiveWorkspace(db.Q, store.ActiveWorkspaceOptions{
		NowMs: nowMs + 1000,
		Home:  rt.Env.Home(),
	})
	if res.Status != store.ActiveWorkspaceUnique {
		t.Fatalf("expected unique active workspace after SessionStart, got %+v", res)
	}

	// 2. Stop marks active=false so stopped session does not stay active
	rt.Now = func() int64 { return nowMs + 2000 }
	(stopHandler{}).Slow(rt, call, db)
	resAfterStop := store.ResolveUniqueActiveWorkspace(db.Q, store.ActiveWorkspaceOptions{
		NowMs: nowMs + 3000,
		Home:  rt.Env.Home(),
	})
	if resAfterStop.Status != store.ActiveWorkspaceNone {
		t.Fatalf("expected no active workspace after Stop, got %+v", resAfterStop)
	}

	// 3. PreInvocation re-activates
	rt.Now = func() int64 { return nowMs + 4000 }
	(preInvocationHandler{}).Slow(rt, call, db)
	resAfterPre := store.ResolveUniqueActiveWorkspace(db.Q, store.ActiveWorkspaceOptions{
		NowMs: nowMs + 5000,
		Home:  rt.Env.Home(),
	})
	if resAfterPre.Status != store.ActiveWorkspaceUnique {
		t.Fatalf("expected unique active workspace after PreInvocation, got %+v", resAfterPre)
	}
	_ = os.Remove(string(dbPath))
}
