package mcpdaemon

import (
	"bufio"
	"context"
	"net"
	"os"
	"testing"
	"time"

	"agy-dart/internal/mcp"
	"agy-dart/internal/mcpipc"
)

func TestDaemonRejectsUnauthorizedAndHTTPAndReclaimsIdle(t *testing.T) {
	stateDir := t.TempDir()
	stateKey := "unit-test"
	stateFile, _, _ := mcpipc.StatePaths(stateDir, stateKey)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	done := make(chan error, 1)
	go func() {
		done <- Serve(ctx, Options{
			StateDir:    stateDir,
			StateKey:    stateKey,
			BinaryPath:  "/bin/agy-dart",
			Version:     "test-1",
			IdleTimeout: 180 * time.Millisecond,
			BuildServer: func(req mcpipc.HandshakeRequest) (*mcp.Server, error) {
				return mcp.NewServer(mcp.Options{
					Name:    "agy-dart-" + req.Server,
					Version: "test-1",
				}), nil
			},
		})
	}()

	var st mcpipc.DaemonState
	deadline := time.Now().Add(3 * time.Second)
	for {
		var err error
		st, err = mcpipc.ReadState(stateFile)
		if err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("daemon did not publish state file: %v", err)
		}
		time.Sleep(15 * time.Millisecond)
	}

	// 1. Wrong token rejected.
	c1, err := net.DialTimeout("tcp", st.Addr, time.Second)
	if err != nil {
		t.Fatalf("dial daemon: %v", err)
	}
	_ = mcpipc.WriteLine(c1, mcpipc.HandshakeRequest{
		Protocol: mcpipc.ProtocolVersion,
		Token:    "wrong-token",
		Server:   "unified",
	})
	var r1 mcpipc.HandshakeResponse
	if err := mcpipc.ReadLine(bufio.NewReader(c1), mcpipc.MaxHandshakeLineBytes, &r1); err != nil {
		t.Fatalf("read unauthorized response: %v", err)
	}
	_ = c1.Close()
	if r1.OK || r1.Error != "unauthorized" {
		t.Fatalf("expected unauthorized response, got %+v", r1)
	}

	// 2. Cross-origin HTTP probe rejected cleanly.
	c2, err := net.DialTimeout("tcp", st.Addr, time.Second)
	if err != nil {
		t.Fatalf("dial daemon for HTTP probe: %v", err)
	}
	_, _ = c2.Write([]byte("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"))
	var r2 mcpipc.HandshakeResponse
	_ = mcpipc.ReadLine(bufio.NewReader(c2), mcpipc.MaxHandshakeLineBytes, &r2)
	_ = c2.Close()
	if r2.OK {
		t.Fatalf("HTTP probe must never succeed")
	}

	// 3. Second Serve() on same state exits cleanly without taking over.
	if err := Serve(context.Background(), Options{
		StateDir:    stateDir,
		StateKey:    stateKey,
		BinaryPath:  "/bin/agy-dart",
		Version:     "test-1",
		IdleTimeout: 5 * time.Second,
		BuildServer: func(req mcpipc.HandshakeRequest) (*mcp.Server, error) {
			return mcp.NewServer(mcp.Options{Name: "dup"}), nil
		},
	}); err != nil {
		t.Fatalf("second Serve should exit nil when first daemon is live, got %v", err)
	}

	// 4. Control status & graceful shutdown work cleanly.
	stResp, _, err := Control(stateFile, "status")
	if err != nil || !stResp.OK || stResp.PID == 0 {
		t.Fatalf("Control(status) failed: resp=%+v err=%v", stResp, err)
	}

	// 5. Idle timeout exits cleanly and cleans up state file.
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("daemon Serve returned error on idle exit: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatalf("daemon did not exit after idle timeout")
	}
	if _, err := os.Stat(stateFile); !os.IsNotExist(err) {
		t.Fatalf("expected state file removed on idle exit, err=%v", err)
	}
}

func TestDaemonRejectsNonLoopbackListenAddr(t *testing.T) {
	err := Serve(context.Background(), Options{
		StateDir:   t.TempDir(),
		StateKey:   "bad-addr",
		ListenAddr: "0.0.0.0:12345",
		BuildServer: func(req mcpipc.HandshakeRequest) (*mcp.Server, error) {
			return mcp.NewServer(mcp.Options{Name: "x"}), nil
		},
	})
	if err == nil {
		t.Fatalf("expected non-loopback listen addr to be rejected")
	}
}
