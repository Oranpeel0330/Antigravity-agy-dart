package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"agy-dart/internal/mcpipc"
)

type syncBuf struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (s *syncBuf) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.buf.Write(p)
}

func (s *syncBuf) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.buf.String()
}

func (s *syncBuf) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.buf.Len()
}

type shimClient struct {
	t      *testing.T
	cmd    *exec.Cmd
	inW    io.WriteCloser
	outR   *bufio.Reader
	errBuf *syncBuf
	useCL  bool
	nextID int
}

func buildTestBinaries(t *testing.T) (mainBin, shimBin string) {
	t.Helper()
	dir := t.TempDir()
	ext := ""
	if runtime.GOOS == "windows" {
		ext = ".exe"
	}
	mainBin = filepath.Join(dir, "agy-dart"+ext)
	shimBin = filepath.Join(dir, "agy-dart-shim"+ext)

	build := func(out, pkg string) {
		cmd := exec.Command("go", "build", "-ldflags=-s -w", "-o", out, pkg)
		cmd.Env = append(os.Environ(), "CGO_ENABLED=0")
		if raw, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("go build %s failed: %v\n%s", pkg, err, string(raw))
		}
	}
	build(mainBin, "agy-dart/cmd/agy-dart")
	build(shimBin, "agy-dart/cmd/agy-dart-shim")
	return mainBin, shimBin
}

func isolatedShimEnv(homeDir, dbPath, cfgPath, stateDir string, extra ...string) []string {
	skip := map[string]bool{
		"HOME":                             true,
		"USERPROFILE":                      true,
		"HOMEDRIVE":                        true,
		"HOMEPATH":                         true,
		"AGY_DART_DB_PATH":                 true,
		"AGY_DART_CONFIG_PATH":             true,
		"AGY_DART_MCP_DAEMON_DIR":          true,
		"AGY_DART_MCP_DAEMON_IDLE_MS":      true,
		"AGY_DART_SHIM_DIRECT":             true,
		"AGY_DART_DAEMON_BIN":              true,
		"AGY_DART_SANDBOX_TMP":             true,
		"AGY_DART_SHIM_NO_DIRECT_FALLBACK": true,
	}
	var out []string
	for _, kv := range os.Environ() {
		k, _, ok := strings.Cut(kv, "=")
		if !ok {
			continue
		}
		if skip[strings.ToUpper(k)] {
			continue
		}
		out = append(out, kv)
	}
	out = append(out,
		"HOME="+homeDir,
		"USERPROFILE="+homeDir,
		"AGY_DART_DB_PATH="+dbPath,
		"AGY_DART_CONFIG_PATH="+cfgPath,
		"AGY_DART_MCP_DAEMON_DIR="+stateDir,
	)
	out = append(out, extra...)
	return out
}

func killDaemonInStateDir(stateDir string) {
	entries, err := os.ReadDir(stateDir)
	if err != nil {
		return
	}
	for _, ent := range entries {
		if !strings.HasSuffix(ent.Name(), ".json") {
			continue
		}
		st, err := mcpipc.ReadState(filepath.Join(stateDir, ent.Name()))
		if err != nil || st.PID <= 0 {
			continue
		}
		if proc, err := os.FindProcess(st.PID); err == nil {
			_ = proc.Kill()
		}
	}
}

func readActiveDaemonStates(stateDir string) []mcpipc.DaemonState {
	entries, err := os.ReadDir(stateDir)
	if err != nil {
		return nil
	}
	var out []mcpipc.DaemonState
	for _, ent := range entries {
		if !strings.HasSuffix(ent.Name(), ".json") {
			continue
		}
		if st, err := mcpipc.ReadState(filepath.Join(stateDir, ent.Name())); err == nil {
			out = append(out, st)
		}
	}
	return out
}

func startShimClient(t *testing.T, shimBin string, env []string, dir string, useCL bool, args ...string) *shimClient {
	t.Helper()
	cmd := exec.Command(shimBin, args...)
	cmd.Dir = dir
	cmd.Env = env
	inW, err := cmd.StdinPipe()
	if err != nil {
		t.Fatalf("stdin pipe: %v", err)
	}
	outR, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatalf("stdout pipe: %v", err)
	}
	var errBuf syncBuf
	cmd.Stderr = &errBuf
	if err := cmd.Start(); err != nil {
		t.Fatalf("start shim %v: %v", args, err)
	}
	c := &shimClient{
		t:      t,
		cmd:    cmd,
		inW:    inW,
		outR:   bufio.NewReaderSize(outR, 64*1024),
		errBuf: &errBuf,
		useCL:  useCL,
	}
	t.Cleanup(func() {
		_ = inW.Close()
		ch := make(chan error, 1)
		go func() { ch <- cmd.Wait() }()
		select {
		case <-ch:
		case <-time.After(4 * time.Second):
			_ = cmd.Process.Kill()
			<-ch
		}
	})
	return c
}

func (c *shimClient) call(method string, params any) map[string]any {
	c.t.Helper()
	c.nextID++
	req := map[string]any{
		"jsonrpc": "2.0",
		"id":      c.nextID,
		"method":  method,
	}
	if params != nil {
		req["params"] = params
	}
	raw, _ := json.Marshal(req)
	if err := mcpipc.WriteFramed(c.inW, raw, c.useCL); err != nil {
		c.t.Fatalf("write frame %s: %v", method, err)
	}
	type res struct {
		msg []byte
		err error
	}
	ch := make(chan res, 1)
	go func() {
		fr := mcpipc.NewFramer(c.outR)
		m, _, err := fr.Next()
		ch <- res{msg: m, err: err}
	}()
	select {
	case r := <-ch:
		if r.err != nil {
			c.t.Fatalf("read frame for %s: %v (stderr=%q)", method, r.err, c.errBuf.String())
		}
		var doc map[string]any
		if err := json.Unmarshal(r.msg, &doc); err != nil {
			c.t.Fatalf("unmarshal response for %s: %v\nraw=%s", method, err, string(r.msg))
		}
		return doc
	case <-time.After(15 * time.Second):
		c.t.Fatalf("timeout waiting for response to %s (stderr=%q)", method, c.errBuf.String())
		return nil
	}
}

func TestShimRoutesUnifiedFastContextAndZeroStderr(t *testing.T) {
	_, shimBin := buildTestBinaries(t)
	home := t.TempDir()
	ws := t.TempDir()
	stateDir := filepath.Join(home, ".agy-dart", "mcp-daemon")
	t.Cleanup(func() { killDaemonInStateDir(stateDir) })

	if err := os.WriteFile(filepath.Join(ws, "hello.txt"), []byte("hello shim daemon needle\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	env := isolatedShimEnv(
		home,
		filepath.Join(home, ".agy-dart", "context.db"),
		filepath.Join(home, ".agy-dart", "config.json"),
		stateDir,
	)

	cases := []struct {
		name         string
		args         []string
		useCL        bool
		wantSrvName  string
		wantMinTools int
	}{
		{"default-unified-ndjson", nil, false, "agy-dart", 12},
		{"explicit-unified-cl", []string{"mcp", "unified"}, true, "agy-dart", 12},
		{"fast-compat", []string{"mcp", "fast"}, false, "agy-dart_fast", 4},
		{"context-compat", []string{"context"}, true, "agy-dart_context", 8},
	}

	var daemonPID int
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := startShimClient(t, shimBin, env, ws, tc.useCL, tc.args...)
			initResp := c.call("initialize", map[string]any{
				"protocolVersion": "2025-03-26",
				"capabilities":    map[string]any{},
			})
			result := initResp["result"].(map[string]any)
			srvInfo := result["serverInfo"].(map[string]any)
			if srvInfo["name"] != tc.wantSrvName {
				t.Fatalf("serverInfo.name = %v, want %q", srvInfo["name"], tc.wantSrvName)
			}

			listResp := c.call("tools/list", nil)
			tools := listResp["result"].(map[string]any)["tools"].([]any)
			if len(tools) != tc.wantMinTools {
				t.Fatalf("tools/list count = %d, want %d", len(tools), tc.wantMinTools)
			}

			if tc.wantSrvName == "agy-dart_fast" || tc.wantSrvName == "agy-dart" {
				callResp := c.call("tools/call", map[string]any{
					"name": "batch_search",
					"arguments": map[string]any{
						"cwd":     ws,
						"queries": []any{map[string]any{"pattern": "needle"}},
					},
				})
				raw, _ := json.Marshal(callResp)
				if !strings.Contains(string(raw), "hello.txt") {
					t.Fatalf("batch_search did not find hello.txt: %s", string(raw))
				}
			}
			if tc.wantSrvName == "agy-dart_context" || tc.wantSrvName == "agy-dart" {
				callResp := c.call("tools/call", map[string]any{
					"name":      "ctx_doctor",
					"arguments": map[string]any{},
				})
				if _, hasErr := callResp["error"]; hasErr {
					t.Fatalf("ctx_doctor returned error: %+v", callResp)
				}
			}

			if c.errBuf.Len() != 0 {
				t.Fatalf("expected 0B stderr on shim, got %d B: %q", c.errBuf.Len(), c.errBuf.String())
			}

			states := readActiveDaemonStates(stateDir)
			if len(states) != 1 {
				t.Fatalf("expected exactly 1 shared daemon state, got %d", len(states))
			}
			if daemonPID == 0 {
				daemonPID = states[0].PID
			} else if states[0].PID != daemonPID {
				t.Fatalf("expected all routes to reuse single daemon PID %d, got %d", daemonPID, states[0].PID)
			}
		})
	}
}

func TestShimConcurrentColdStartSingleDaemon(t *testing.T) {
	_, shimBin := buildTestBinaries(t)
	home := t.TempDir()
	ws := t.TempDir()
	stateDir := filepath.Join(home, ".agy-dart", "mcp-daemon")
	t.Cleanup(func() { killDaemonInStateDir(stateDir) })

	if err := os.WriteFile(filepath.Join(ws, "sample.go"), []byte("package sample\nconst MagicToken = 42\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	env := isolatedShimEnv(
		home,
		filepath.Join(home, ".agy-dart", "context.db"),
		filepath.Join(home, ".agy-dart", "config.json"),
		stateDir,
	)

	const numClients = 8
	routes := [][]string{
		{"unified"},
		{"fast"},
		{"context"},
		{"mcp", "unified"},
		{"mcp", "fast"},
		{"mcp", "context"},
		nil,
		{"unified"},
	}

	startGate := make(chan struct{})
	var wg sync.WaitGroup
	errs := make(chan error, numClients)

	for i := 0; i < numClients; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-startGate
			c := startShimClient(t, shimBin, env, ws, idx%2 == 1, routes[idx]...)
			initResp := c.call("initialize", map[string]any{
				"protocolVersion": "2025-03-26",
				"capabilities":    map[string]any{},
			})
			if _, ok := initResp["result"]; !ok {
				errs <- fmt.Errorf("client %d init failed: %+v", idx, initResp)
				return
			}
			pingResp := c.call("ping", nil)
			if _, ok := pingResp["result"]; !ok {
				errs <- fmt.Errorf("client %d ping failed: %+v", idx, pingResp)
				return
			}
			listResp := c.call("tools/list", nil)
			if _, ok := listResp["result"]; !ok {
				errs <- fmt.Errorf("client %d tools/list failed: %+v", idx, listResp)
				return
			}
			if c.errBuf.Len() != 0 {
				errs <- fmt.Errorf("client %d wrote %d B to stderr: %q", idx, c.errBuf.Len(), c.errBuf.String())
				return
			}
		}(i)
	}

	close(startGate)
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}

	states := readActiveDaemonStates(stateDir)
	if len(states) != 1 {
		t.Fatalf("expected exactly 1 shared daemon after %d-way concurrent cold start, got %d", numClients, len(states))
	}
	if !mcpipc.ProcessAlive(states[0].PID) {
		t.Fatalf("shared daemon PID %d not alive", states[0].PID)
	}
}

func TestShimDaemonCrashAutoReconnectFailOpen(t *testing.T) {
	_, shimBin := buildTestBinaries(t)
	home := t.TempDir()
	ws := t.TempDir()
	stateDir := filepath.Join(home, ".agy-dart", "mcp-daemon")
	t.Cleanup(func() { killDaemonInStateDir(stateDir) })

	if err := os.WriteFile(filepath.Join(ws, "crash.txt"), []byte("survive crash token\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	env := isolatedShimEnv(
		home,
		filepath.Join(home, ".agy-dart", "context.db"),
		filepath.Join(home, ".agy-dart", "config.json"),
		stateDir,
	)

	c := startShimClient(t, shimBin, env, ws, false, "unified")
	initResp := c.call("initialize", map[string]any{
		"protocolVersion": "2025-03-26",
		"capabilities":    map[string]any{},
	})
	if _, ok := initResp["result"]; !ok {
		t.Fatalf("initial initialize failed: %+v", initResp)
	}

	r1 := c.call("tools/call", map[string]any{
		"name": "batch_search",
		"arguments": map[string]any{
			"cwd":     ws,
			"queries": []any{map[string]any{"pattern": "survive"}},
		},
	})
	b1, _ := json.Marshal(r1)
	if !strings.Contains(string(b1), "crash.txt") {
		t.Fatalf("pre-crash batch_search failed: %s", string(b1))
	}

	statesBefore := readActiveDaemonStates(stateDir)
	if len(statesBefore) != 1 {
		t.Fatalf("expected 1 daemon state before crash, got %d", len(statesBefore))
	}
	pidBefore := statesBefore[0].PID

	// Simulate sudden daemon crash.
	if proc, err := os.FindProcess(pidBefore); err == nil {
		_ = proc.Kill()
	}
	deadline := time.Now().Add(3 * time.Second)
	for mcpipc.ProcessAlive(pidBefore) && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if mcpipc.ProcessAlive(pidBefore) {
		t.Fatalf("failed to terminate daemon PID %d", pidBefore)
	}

	// Same shim session must transparently auto-relaunch a new daemon and keep serving.
	pingResp := c.call("ping", nil)
	if _, ok := pingResp["result"]; !ok {
		t.Fatalf("post-crash ping failed: %+v", pingResp)
	}
	r2 := c.call("tools/call", map[string]any{
		"name": "batch_search",
		"arguments": map[string]any{
			"cwd":     ws,
			"queries": []any{map[string]any{"pattern": "survive"}},
		},
	})
	b2, _ := json.Marshal(r2)
	if !strings.Contains(string(b2), "crash.txt") {
		t.Fatalf("post-crash batch_search failed: %s", string(b2))
	}

	statesAfter := readActiveDaemonStates(stateDir)
	if len(statesAfter) != 1 || statesAfter[0].PID == pidBefore {
		t.Fatalf("expected fresh daemon PID != %d after crash, got %+v", pidBefore, statesAfter)
	}
	if c.errBuf.Len() != 0 {
		t.Fatalf("expected 0B stderr across crash recovery, got %q", c.errBuf.String())
	}
}

func TestShimDirectFallbackAndFailOpenUnavailable(t *testing.T) {
	_, shimBin := buildTestBinaries(t)
	home := t.TempDir()
	ws := t.TempDir()
	stateDir := filepath.Join(home, ".agy-dart", "mcp-daemon")
	env := isolatedShimEnv(
		home,
		filepath.Join(home, ".agy-dart", "context.db"),
		filepath.Join(home, ".agy-dart", "config.json"),
		stateDir,
	)

	// 1. Explicit --direct mode works without creating any daemon state.
	cDirect := startShimClient(t, shimBin, env, ws, false, "--direct", "fast")
	initResp := cDirect.call("initialize", map[string]any{"protocolVersion": "2025-03-26"})
	if initResp["result"].(map[string]any)["serverInfo"].(map[string]any)["name"] != "agy-dart_fast" {
		t.Fatalf("unexpected direct init response: %+v", initResp)
	}
	if cDirect.errBuf.Len() != 0 {
		t.Fatalf("direct mode wrote stderr: %q", cDirect.errBuf.String())
	}
	if states := readActiveDaemonStates(stateDir); len(states) != 0 {
		t.Fatalf("direct mode should not spawn daemon, found %+v", states)
	}

	// 2. Fail-open when daemon binary is missing (no hang, 0B stderr).
	missingBin := filepath.Join(t.TempDir(), "nonexistent-agy-dart-"+strconv.Itoa(os.Getpid()))
	envFailOpen := isolatedShimEnv(
		home,
		filepath.Join(home, ".agy-dart", "context.db"),
		filepath.Join(home, ".agy-dart", "config.json"),
		stateDir,
		"AGY_DART_SHIM_NO_DIRECT_FALLBACK=1",
	)
	cFail := startShimClient(t, shimBin, envFailOpen, ws, false, "--daemon-bin", missingBin, "unified")
	fi := cFail.call("initialize", map[string]any{"protocolVersion": "2025-03-26"})
	if _, ok := fi["result"]; !ok {
		t.Fatalf("fail-open initialize should return minimal result, got %+v", fi)
	}
	fc := cFail.call("tools/call", map[string]any{"name": "ctx_stats", "arguments": map[string]any{}})
	if _, ok := fc["error"]; !ok {
		t.Fatalf("fail-open tools/call should return JSON-RPC error, got %+v", fc)
	}
	if cFail.errBuf.Len() != 0 {
		t.Fatalf("fail-open mode wrote stderr: %q", cFail.errBuf.String())
	}
}
