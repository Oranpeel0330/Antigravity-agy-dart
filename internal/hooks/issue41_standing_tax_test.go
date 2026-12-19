package hooks

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/sqlite"
	"agy-dart/internal/store"
)

func TestIssue41ReadSizeGuardCapsEventButKeepsGhostFileSize(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(tmp, "context.db")
	bigFile := filepath.Join(ws, "big.go")
	content := strings.Repeat("func f() { return }\n", 5000) // 100,000 bytes
	if err := os.WriteFile(bigFile, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	realSize := int64(len(content))
	if realSize <= store.DefaultCutoffBytes {
		t.Fatalf("expected file > %d bytes, got %d", store.DefaultCutoffBytes, realSize)
	}

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_MAX_READ_BYTES":         "16384",
			"AGY_DART_SENSITIVE_FILE_GUARD":   "off",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  ws,
	}

	code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
		"conversationId": "c-i41-size",
		"cwd":            ws,
		"toolCall": map[string]any{
			"name": "read_file",
			"args": map[string]any{"Path": bigFile},
		},
	}, env)
	m := assertSingleJSONLineZeroStderr(t, code, out, errStr)
	if m["decision"] != "deny" {
		t.Fatalf("expected deny from read_size_guard, got %v", m)
	}

	db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.HookProfile)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer func() { _ = db.Close() }()

	evs, err := db.RecentEvents(identity.SessionID("c-i41-size"), 10)
	if err != nil || len(evs) != 1 {
		t.Fatalf("expected 1 event, got %d (err=%v)", len(evs), err)
	}
	ev := evs[0]
	if ev.Kind != "interception" || ev.Key != "read_size_guard" {
		t.Fatalf("unexpected event kind/key: %+v", ev)
	}
	if ev.Bytes != store.DefaultCutoffBytes || ev.SandboxBytes != store.DefaultCutoffBytes {
		t.Fatalf("expected capped bytes=%d, got bytes=%d sandbox_bytes=%d", store.DefaultCutoffBytes, ev.Bytes, ev.SandboxBytes)
	}

	rawDB, err := sqlite.Open(dbPath, sqlite.Options{})
	if err != nil {
		t.Fatalf("sqlite.Open: %v", err)
	}
	defer func() { _ = rawDB.Close() }()
	var ghostCount int
	var ghostFileSize int64
	if err := rawDB.QueryRow(`SELECT COUNT(*), COALESCE(MAX(file_size), 0) FROM ghost_interceptions WHERE session_id = ?`, "c-i41-size").Scan(&ghostCount, &ghostFileSize); err != nil {
		t.Fatalf("query ghost_interceptions: %v", err)
	}
	if ghostCount != 1 {
		t.Fatalf("expected 1 ghost interception, got %d", ghostCount)
	}
	if ghostFileSize != realSize {
		t.Fatalf("expected ghost FileSize=%d (uncapped), got %d", realSize, ghostFileSize)
	}
}

func TestIssue41ReadDedupRangeSliceCJKAndBypass(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(tmp, "context.db")
	target := filepath.Join(ws, "notes.txt")
	line1 := "header line\n"
	line2 := "你好，世界！\n" // 6 CJK/punct UTF-8 chars (18B) + '\n' = 19 bytes
	line3 := "第二行測試資料\n"
	pad := strings.Repeat("padding line for large file test\n", 1600)
	if err := os.WriteFile(target, []byte(line1+line2+line3+pad), 0o644); err != nil {
		t.Fatal(err)
	}
	wantSliceBytes := len(line2) + len(line3)

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_ENABLE_READ_DEDUP":      "1",
			"AGY_DART_READ_DEDUP_MIN_BYTES":   "1",
			"AGY_DART_SENSITIVE_FILE_GUARD":   "off",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  ws,
	}
	call := map[string]any{
		"conversationId": "c-i41-dedup-cjk",
		"cwd":            ws,
		"toolCall": map[string]any{
			"name": "read_file",
			"args": map[string]any{
				"Path":      target,
				"StartLine": 2,
				"EndLine":   3,
			},
		},
	}

	// 1st read: allowed and recorded.
	c1, o1, e1 := runHookJSON(t, PreToolUse, call, env)
	m1 := assertSingleJSONLineZeroStderr(t, c1, o1, e1)
	if m1["decision"] != "allow" {
		t.Fatalf("1st read expected allow, got %v", m1)
	}
	// 2nd read: blocked as duplicate, arms bypass.
	c2, o2, e2 := runHookJSON(t, PreToolUse, call, env)
	m2 := assertSingleJSONLineZeroStderr(t, c2, o2, e2)
	if m2["decision"] != "deny" {
		t.Fatalf("2nd read expected deny (read_dedup), got %v", m2)
	}
	// 3rd read: bypass fires and is allowed.
	c3, o3, e3 := runHookJSON(t, PreToolUse, call, env)
	m3 := assertSingleJSONLineZeroStderr(t, c3, o3, e3)
	if m3["decision"] != "allow" {
		t.Fatalf("3rd read expected allow (dedup_bypass), got %v", m3)
	}

	db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.HookProfile)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer func() { _ = db.Close() }()

	sess := identity.SessionID("c-i41-dedup-cjk")
	evs, err := db.RecentEvents(sess, 10)
	if err != nil || len(evs) != 2 {
		t.Fatalf("expected 2 events (read_dedup + dedup_bypass), got %d (err=%v): %+v", len(evs), err, evs)
	}

	var dedupEv, bypassEv *store.EventRow
	for i := range evs {
		switch evs[i].Key {
		case "read_dedup":
			dedupEv = &evs[i]
		case "dedup_bypass":
			bypassEv = &evs[i]
		}
	}
	if dedupEv == nil {
		t.Fatalf("missing read_dedup event in %+v", evs)
	}
	if dedupEv.Bytes != wantSliceBytes || dedupEv.SandboxBytes != wantSliceBytes {
		t.Fatalf("expected CJK slice bytes=%d, got bytes=%d sandbox_bytes=%d", wantSliceBytes, dedupEv.Bytes, dedupEv.SandboxBytes)
	}
	if bypassEv == nil {
		t.Fatalf("missing dedup_bypass event in %+v", evs)
	}
	if bypassEv.Kind != "dedup" || bypassEv.Bytes != 0 || bypassEv.SandboxBytes != 0 || bypassEv.ReturnedBytes != 0 {
		t.Fatalf("unexpected dedup_bypass event: %+v", bypassEv)
	}

	roi, err := db.FeatureROI(sess, 0)
	if err != nil {
		t.Fatalf("FeatureROI: %v", err)
	}
	rd := roi.Features["read_dedup"]
	if rd.Calls != 1 || rd.Bypasses != 1 || rd.BypassRate != 1.0 {
		t.Fatalf("expected read_dedup calls=1 bypasses=1 bypassRate=1.0, got %+v", rd)
	}
	if rd.SavedBytes > int64(wantSliceBytes) {
		t.Fatalf("read_dedup SavedBytes=%d inflated beyond slice bytes %d", rd.SavedBytes, wantSliceBytes)
	}
}

func TestIssue41ReadDedupLargeRangeCapsAt46080(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(tmp, "context.db")
	target := filepath.Join(ws, "huge.txt")
	content := strings.Repeat("012345678901234567890123456789\n", 3200) // ~99,200 bytes
	if err := os.WriteFile(target, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_ENABLE_READ_DEDUP":      "1",
			"AGY_DART_READ_DEDUP_MIN_BYTES":   "1",
			"AGY_DART_SENSITIVE_FILE_GUARD":   "off",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  ws,
	}
	call := map[string]any{
		"conversationId": "c-i41-dedup-cap",
		"cwd":            ws,
		"toolCall": map[string]any{
			"name": "read_file",
			"args": map[string]any{
				"Path":      target,
				"StartLine": 1,
				"EndLine":   2500, // ~77,500 bytes (> 46080)
			},
		},
	}

	c1, o1, e1 := runHookJSON(t, PreToolUse, call, env)
	assertSingleJSONLineZeroStderr(t, c1, o1, e1)
	c2, o2, e2 := runHookJSON(t, PreToolUse, call, env)
	m2 := assertSingleJSONLineZeroStderr(t, c2, o2, e2)
	if m2["decision"] != "deny" {
		t.Fatalf("expected deny on large duplicate ranged read, got %v", m2)
	}

	db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.HookProfile)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer func() { _ = db.Close() }()

	evs, err := db.RecentEvents(identity.SessionID("c-i41-dedup-cap"), 10)
	if err != nil || len(evs) != 1 {
		t.Fatalf("expected 1 event, got %d (err=%v)", len(evs), err)
	}
	if evs[0].Bytes != store.DefaultCutoffBytes || evs[0].SandboxBytes != store.DefaultCutoffBytes {
		t.Fatalf("expected capped bytes=%d, got bytes=%d sandbox_bytes=%d", store.DefaultCutoffBytes, evs[0].Bytes, evs[0].SandboxBytes)
	}
}

func TestIssue41DiffReadRecordsModifiedDiffKeyAndCapsBytes(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(tmp, "context.db")
	target := filepath.Join(ws, "source.go")
	base := strings.Repeat("var x = 1\n", 6000) // 60,000 bytes (> 46080, < 512KB snapshot cap)
	if err := os.WriteFile(target, []byte(base), 0o644); err != nil {
		t.Fatal(err)
	}

	env := config.MapEnv{
		Vars: map[string]string{
			"AGY_DART_DB_PATH":                dbPath,
			"AGY_DART_ENABLE_DIFF_READ":       "1",
			"AGY_DART_MAX_READ_BYTES":         "65536",
			"AGY_DART_SENSITIVE_FILE_GUARD":   "off",
			"AGY_DART_DISABLE_STALL_WATCHDOG": "1",
		},
		HomeDir: tmp,
		CwdDir:  ws,
	}
	call := map[string]any{
		"conversationId": "c-i41-diff",
		"cwd":            ws,
		"toolCall": map[string]any{
			"name": "read_file",
			"args": map[string]any{
				"Path": target,
			},
		},
	}

	c1, o1, e1 := runHookJSON(t, PreToolUse, call, env)
	m1 := assertSingleJSONLineZeroStderr(t, c1, o1, e1)
	if m1["decision"] != "allow" {
		t.Fatalf("1st read expected allow, got %v", m1)
	}

	updated := "var y = 2\n" + base[len("var x = 1\n"):]
	if err := os.WriteFile(target, []byte(updated+"// touch\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	c2, o2, e2 := runHookJSON(t, PreToolUse, call, env)
	m2 := assertSingleJSONLineZeroStderr(t, c2, o2, e2)
	if m2["decision"] != "deny" {
		t.Fatalf("2nd read expected deny (diff_read), got %v", m2)
	}

	db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.HookProfile)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer func() { _ = db.Close() }()

	sess := identity.SessionID("c-i41-diff")
	evs, err := db.RecentEvents(sess, 10)
	if err != nil || len(evs) != 1 {
		t.Fatalf("expected 1 event, got %d (err=%v)", len(evs), err)
	}
	ev := evs[0]
	if ev.Kind != "dedup" || ev.Key != "modified_diff" {
		t.Fatalf("expected kind=dedup key=modified_diff, got %+v", ev)
	}
	if ev.Bytes != store.DefaultCutoffBytes || ev.SandboxBytes != store.DefaultCutoffBytes {
		t.Fatalf("expected capped bytes=%d, got bytes=%d sandbox_bytes=%d", store.DefaultCutoffBytes, ev.Bytes, ev.SandboxBytes)
	}

	roi, err := db.FeatureROI(sess, 0)
	if err != nil {
		t.Fatalf("FeatureROI: %v", err)
	}
	if roi.Features["diff_read"].Calls != 1 {
		t.Fatalf("expected diff_read Calls=1, got %+v", roi.Features["diff_read"])
	}
}
