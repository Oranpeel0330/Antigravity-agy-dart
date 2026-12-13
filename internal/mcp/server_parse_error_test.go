package mcp

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"
	"time"
)

func TestServerMalformedJSONReturnsParseError32700(t *testing.T) {
	srv := NewServer(Options{Name: "test", Version: "1.0.0"})
	var out bytes.Buffer
	in := strings.NewReader("not json at all\n42\n")
	if rc := srv.ServeStream(context.Background(), in, &out); rc != 0 {
		t.Fatalf("ServeStream rc = %d, want 0", rc)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected 2 error responses, got %d: %q", len(lines), out.String())
	}
	var r1, r2 struct {
		Error struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal([]byte(lines[0]), &r1); err != nil {
		t.Fatalf("unmarshal resp 1: %v", err)
	}
	if r1.Error.Code != -32700 {
		t.Fatalf("malformed JSON code = %d, want -32700 (%s)", r1.Error.Code, lines[0])
	}
	if err := json.Unmarshal([]byte(lines[1]), &r2); err != nil {
		t.Fatalf("unmarshal resp 2: %v", err)
	}
	if r2.Error.Code != -32600 {
		t.Fatalf("non-object valid JSON code = %d, want -32600 (%s)", r2.Error.Code, lines[1])
	}
}

func TestServerShortNDJSONFrameDoesNotBlockWaitingFor16Bytes(t *testing.T) {
	srv := NewServer(Options{Name: "test", Version: "1.0.0"})
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	done := make(chan int, 1)
	go func() {
		done <- srv.ServeStream(context.Background(), inR, outW)
		_ = outW.Close()
	}()

	// Write a 3-byte NDJSON frame WITHOUT closing stdin; server must respond immediately.
	if _, err := io.WriteString(inW, "42\n"); err != nil {
		t.Fatal(err)
	}
	lineCh := make(chan string, 1)
	go func() {
		line, _ := bufio.NewReader(outR).ReadString('\n')
		lineCh <- line
	}()

	select {
	case line := <-lineCh:
		var r struct {
			Error struct {
				Code int `json:"code"`
			} `json:"error"`
		}
		if err := json.Unmarshal([]byte(strings.TrimSpace(line)), &r); err != nil {
			t.Fatalf("unmarshal short frame resp: %v (%q)", err, line)
		}
		if r.Error.Code != -32600 {
			t.Fatalf("short frame code = %d, want -32600", r.Error.Code)
		}
	case <-time.After(2 * time.Second):
		_ = inW.Close()
		t.Fatal("short 3-byte NDJSON frame blocked waiting for more bytes")
	}
	_ = inW.Close()
	<-done
}
