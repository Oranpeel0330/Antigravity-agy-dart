package mcpipc

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestValidateLoopbackAddr(t *testing.T) {
	valid := []string{"127.0.0.1:1234", "[::1]:4321"}
	for _, a := range valid {
		if !ValidateLoopbackAddr(a) {
			t.Fatalf("expected %q to be valid loopback addr", a)
		}
	}
	invalid := []string{"", "0.0.0.0:1234", "192.168.1.2:1234", "example.com:443", "127.0.0.1:0", "127.0.0.1:99999", "not-an-addr"}
	for _, a := range invalid {
		if ValidateLoopbackAddr(a) {
			t.Fatalf("expected %q to be rejected as non-loopback", a)
		}
	}
}

func TestStateKeyDeterminismAndIsolation(t *testing.T) {
	k1 := StateKey("/home/u1", "/home/u1/a.db", "/home/u1/cfg.json", false, "/bin/agy-dart")
	k2 := StateKey("/home/u1", "/home/u1/a.db", "/home/u1/cfg.json", false, "/bin/agy-dart")
	if k1 != k2 || len(k1) != 16 {
		t.Fatalf("expected deterministic 16-hex key, got %q vs %q", k1, k2)
	}
	kOtherDB := StateKey("/home/u1", "/home/u1/b.db", "/home/u1/cfg.json", false, "/bin/agy-dart")
	kSandbox := StateKey("/home/u1", "/home/u1/a.db", "/home/u1/cfg.json", true, "/bin/agy-dart")
	if k1 == kOtherDB || k1 == kSandbox {
		t.Fatalf("expected distinct keys for different db/sandbox: %q, %q, %q", k1, kOtherDB, kSandbox)
	}

	// Creating the DB file under an existing temp directory must not change StateKey
	// (guards against Windows 8.3 short-path / macOS /var symlink drift).
	tmpHome := t.TempDir()
	dbFile := filepath.Join(tmpHome, ".agy-dart", "context.db")
	cfgFile := filepath.Join(tmpHome, ".agy-dart", "config.json")
	before := StateKey(tmpHome, dbFile, cfgFile, false, "/bin/agy-dart")
	if err := os.MkdirAll(filepath.Dir(dbFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dbFile, []byte("db"), 0o600); err != nil {
		t.Fatal(err)
	}
	after := StateKey(tmpHome, dbFile, cfgFile, false, "/bin/agy-dart")
	if before != after {
		t.Fatalf("StateKey drifted after creating db file: before=%q after=%q", before, after)
	}
}

func TestStateRoundTripAndOwnerRemove(t *testing.T) {
	dir := t.TempDir()
	stateFile, _, _ := StatePaths(dir, "testkey")
	st := DaemonState{
		Protocol:   ProtocolVersion,
		Version:    "v2.0.0",
		BinaryPath: "/bin/agy-dart",
		PID:        os.Getpid(),
		Addr:       "127.0.0.1:54321",
		Token:      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		StartedAt:  time.Now().UnixMilli(),
	}
	if err := WriteStateAtomic(stateFile, st); err != nil {
		t.Fatalf("WriteStateAtomic: %v", err)
	}
	got, err := ReadState(stateFile)
	if err != nil {
		t.Fatalf("ReadState: %v", err)
	}
	if got.Addr != st.Addr || got.Token != st.Token || got.PID != st.PID {
		t.Fatalf("state mismatch: got %+v want %+v", got, st)
	}

	// Wrong token must NOT delete state file.
	RemoveStateIfOwned(stateFile, st.PID, "wrong-token")
	if _, err := os.Stat(stateFile); err != nil {
		t.Fatalf("wrong token should not remove state file: %v", err)
	}

	// Matching owner removes state file.
	RemoveStateIfOwned(stateFile, st.PID, st.Token)
	if _, err := os.Stat(stateFile); !os.IsNotExist(err) {
		t.Fatalf("expected state file removed by owner, err=%v", err)
	}
}

func TestFileLockAcquireAndDeadPIDReclaim(t *testing.T) {
	lockPath := filepath.Join(t.TempDir(), "test.lock")

	// Seed a stale lock held by an obviously dead PID.
	stale := `{"pid":99999999,"startedAt":1,"nonce":1}` + "\n"
	if err := os.WriteFile(lockPath, []byte(stale), 0o600); err != nil {
		t.Fatalf("write stale lock: %v", err)
	}

	lk, err := AcquireLock(lockPath, 2*time.Second, 10*time.Second)
	if err != nil {
		t.Fatalf("AcquireLock should reclaim dead PID lock: %v", err)
	}
	defer lk.Release()

	// Second acquire while live PID holds lock should time out quickly.
	if _, err := AcquireLock(lockPath, 60*time.Millisecond, 10*time.Second); err == nil {
		t.Fatalf("expected AcquireLock to fail while lock is actively held")
	}

	lk.Release()
	if _, err := os.Stat(lockPath); !os.IsNotExist(err) {
		t.Fatalf("expected lock file removed on release, err=%v", err)
	}
}

func TestFramerNDJSONAndContentLength(t *testing.T) {
	var buf bytes.Buffer
	msg1 := []byte(`{"jsonrpc":"2.0","id":1,"method":"initialize"}`)
	msg2 := []byte(`{"jsonrpc":"2.0","id":"abc","method":"ping"}`)
	if err := WriteFramed(&buf, msg1, false); err != nil {
		t.Fatalf("WriteFramed ndjson: %v", err)
	}
	if err := WriteFramed(&buf, msg2, true); err != nil {
		t.Fatalf("WriteFramed CL: %v", err)
	}

	fr := NewFramer(&buf)
	got1, cl1, err := fr.Next()
	if err != nil || cl1 || string(got1) != string(msg1) {
		t.Fatalf("frame 1 mismatch: got=%q cl=%v err=%v", got1, cl1, err)
	}
	m1 := InspectMessage(got1)
	if m1.Method != "initialize" || !m1.HasID || m1.IsResponse || m1.IDKey != "r:1" {
		t.Fatalf("unexpected msg1 meta: %+v", m1)
	}

	got2, cl2, err := fr.Next()
	if err != nil || !cl2 || string(got2) != string(msg2) {
		t.Fatalf("frame 2 mismatch: got=%q cl=%v err=%v", got2, cl2, err)
	}
	m2 := InspectMessage(got2)
	if m2.Method != "ping" || !m2.HasID || m2.IsResponse || m2.IDKey != "s:abc" {
		t.Fatalf("unexpected msg2 meta: %+v", m2)
	}

	resp := []byte(`{"jsonrpc":"2.0","id":"abc","result":{}}`)
	mr := InspectMessage(resp)
	if !mr.IsResponse || mr.IDKey != CanonicalIDKey(json.RawMessage(`"abc"`)) {
		t.Fatalf("unexpected response meta: %+v", mr)
	}
}
