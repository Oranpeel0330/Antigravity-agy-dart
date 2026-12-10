package workspace

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/config"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

type stubRootsLister struct {
	roots []string
	err   error
	delay time.Duration
}

func (s *stubRootsLister) ListRoots(ctx context.Context) ([]string, error) {
	if s.delay > 0 {
		select {
		case <-time.After(s.delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return s.roots, s.err
}

func TestResolverPrecedenceAndUnconfirmedPluginFallback(t *testing.T) {
	explicitDir := t.TempDir()
	rootsDir := t.TempDir()
	vscodeDir := t.TempDir()
	cfgDir := t.TempDir()
	pluginBase := t.TempDir()
	pluginCwd := filepath.Join(pluginBase, ".gemini", "antigravity", "plugins", "agy-dart")
	if err := os.MkdirAll(pluginCwd, 0o755); err != nil {
		t.Fatal(err)
	}

	env := config.MapEnv{
		Vars: map[string]string{
			"VSCODE_CWD":         vscodeDir,
			"AGY_DART_WORKSPACE": cfgDir,
		},
		HomeDir: t.TempDir(),
		CwdDir:  pluginCwd,
	}
	cfg := config.NewProvider(env)
	res := NewResolver(cfg, env)

	cr, confirmed, err := res.Root(context.Background(), explicitDir, &stubRootsLister{roots: []string{rootsDir}})
	if err != nil || !confirmed || pathutil.Key(cr.Logical()) != pathutil.Key(pathutil.Abs(explicitDir)) {
		t.Fatalf("explicit cwdArg failed: cr=%+v confirmed=%v err=%v", cr, confirmed, err)
	}

	uri := "file:///" + filepath.ToSlash(rootsDir)
	if filepath.Separator == '/' {
		uri = "file://" + rootsDir
	}
	cr, confirmed, err = res.Root(context.Background(), "", &stubRootsLister{roots: []string{uri}})
	if err != nil || !confirmed || pathutil.Key(cr.Logical()) != pathutil.Key(pathutil.Abs(rootsDir)) {
		t.Fatalf("roots/list failed: cr=%+v confirmed=%v err=%v", cr, confirmed, err)
	}

	res.Invalidate()
	cr, confirmed, err = res.Root(context.Background(), "", &stubRootsLister{err: errors.New("unsupported")})
	if err != nil || !confirmed || pathutil.Key(cr.Logical()) != pathutil.Key(pathutil.Abs(vscodeDir)) {
		t.Fatalf("VSCODE_CWD fallback failed: cr=%+v confirmed=%v err=%v", cr, confirmed, err)
	}

	delete(env.Vars, "VSCODE_CWD")
	res2 := NewResolver(config.NewProvider(env), env)
	cr, confirmed, err = res2.Root(context.Background(), "", nil)
	if err != nil || !confirmed || pathutil.Key(cr.Logical()) != pathutil.Key(pathutil.Abs(cfgDir)) {
		t.Fatalf("config.DefaultCwd fallback failed: cr=%+v confirmed=%v err=%v", cr, confirmed, err)
	}

	delete(env.Vars, "AGY_DART_WORKSPACE")
	res3 := NewResolver(config.NewProvider(env), env)
	cr, confirmed, err = res3.Root(context.Background(), "", &stubRootsLister{delay: 2 * time.Second})
	if err != nil || confirmed {
		t.Fatalf("expected unconfirmed fallback inside plugin dir, got cr=%+v confirmed=%v err=%v", cr, confirmed, err)
	}
}

func TestResolverZeroSQLiteFastPathAndStoreFallbacks(t *testing.T) {
	pluginBase := t.TempDir()
	pluginCwd := filepath.Join(pluginBase, ".gemini", "config", "plugins", "agy-dart")
	if err := os.MkdirAll(pluginCwd, 0o755); err != nil {
		t.Fatal(err)
	}
	homeDir := t.TempDir()
	missingDB := pathutil.Abs(filepath.Join(t.TempDir(), "nonexistent.db"))

	env := config.MapEnv{
		Vars:    map[string]string{},
		HomeDir: homeDir,
		CwdDir:  pluginCwd,
	}
	res := NewResolver(config.NewProvider(env), env)
	res.SetExistingStore(func() (*store.DB, error) {
		return store.Open(missingDB, store.MustExist, store.ServerProfile)
	})

	// 0-SQLite fast path: missing DB must NOT be created on disk, and Resolve must fail fast inside plugin dir.
	_, err := res.Resolve(context.Background(), ResolveOptions{ConversationID: "conv-missing"})
	if err == nil || !strings.Contains(err.Error(), "inside plugin directory") || !strings.Contains(err.Error(), "'cwd'") {
		t.Fatalf("expected inside-plugin fail-fast error, got: %v", err)
	}
	if _, statErr := os.Stat(string(missingDB)); !os.IsNotExist(statErr) {
		t.Fatalf("0-SQLite invariant violated: DB file was created (statErr=%v)", statErr)
	}

	// Now create an existing DB with session_workspace and active primary records.
	dbPath := pathutil.Abs(filepath.Join(t.TempDir(), "existing.db"))
	db, err := store.Open(dbPath, store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()

	wsSess := t.TempDir()
	wsPrimary1 := t.TempDir()
	wsPrimary2 := t.TempDir()
	active := true
	nowMs := time.Now().UnixMilli()
	if err := store.SetMeta(db.Q, store.KeySessionWorkspace("conv-explicit"), store.SessionWorkspace{
		Cwd:       wsSess,
		Active:    &active,
		UpdatedTs: nowMs,
	}); err != nil {
		t.Fatal(err)
	}
	if err := store.SetMeta(db.Q, store.KeySessionWorkspace("conv-p1"), store.SessionWorkspace{
		Cwd:       wsPrimary1,
		Active:    &active,
		UpdatedTs: nowMs,
	}); err != nil {
		t.Fatal(err)
	}

	res.SetExistingStore(func() (*store.DB, error) { return db, nil })

	// Explicit session ID resolves via session_workspace:*
	gotSess, err := res.Resolve(context.Background(), ResolveOptions{ConversationID: "conv-explicit"})
	if err != nil || !gotSess.Confirmed || pathutil.Key(gotSess.Root.Logical()) != pathutil.Key(pathutil.Abs(wsSess)) {
		t.Fatalf("session workspace fallback failed: got=%+v err=%v", gotSess, err)
	}

	// Omitted session ID inside plugin dir resolves when unique active primary exists.
	// Note: conv-explicit and conv-p1 are two distinct active primary workspaces -> ambiguous!
	_, err = res.Resolve(context.Background(), ResolveOptions{})
	if err == nil || !strings.Contains(err.Error(), "active workspaces detected") {
		t.Fatalf("expected ambiguous workspace error with 2 active primaries, got: %v", err)
	}

	// Mark conv-explicit inactive -> only conv-p1 remains active -> unique!
	inactive := false
	if err := store.SetMeta(db.Q, store.KeySessionWorkspace("conv-explicit"), store.SessionWorkspace{
		Cwd:       wsSess,
		Active:    &inactive,
		UpdatedTs: nowMs + 1000,
	}); err != nil {
		t.Fatal(err)
	}
	gotUnique, err := res.Resolve(context.Background(), ResolveOptions{})
	if err != nil || !gotUnique.Confirmed || pathutil.Key(gotUnique.Root.Logical()) != pathutil.Key(pathutil.Abs(wsPrimary1)) {
		t.Fatalf("unique active workspace fallback failed: got=%+v err=%v", gotUnique, err)
	}

	// Adding a second active primary makes it ambiguous again.
	if err := store.SetMeta(db.Q, store.KeySessionWorkspace("conv-p2"), store.SessionWorkspace{
		Cwd:       wsPrimary2,
		Active:    &active,
		UpdatedTs: nowMs + 1000,
	}); err != nil {
		t.Fatal(err)
	}
	_, err = res.Resolve(context.Background(), ResolveOptions{})
	if err == nil || !strings.Contains(err.Error(), "active workspaces detected") {
		t.Fatalf("expected ambiguous workspace error, got: %v", err)
	}
}
