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

func TestPipelinedResumeBeforeSearchOrdering(t *testing.T) {
	resumeEntered := make(chan struct{})
	releaseResume := make(chan struct{})
	var eventsMu bytes.Buffer
	resumedDone := false

	srv := NewServer(Options{
		Name:    "test",
		Version: "1.0.0",
		Tools: []Tool{
			{
				Name: "ctx_resume",
				Call: func(ctx context.Context, c Call) Reply {
					close(resumeEntered)
					<-releaseResume
					resumedDone = true
					eventsMu.WriteString("resume;")
					return Text("ok-resume")
				},
			},
			{
				Name: "ctx_search",
				Call: func(ctx context.Context, c Call) Reply {
					if !resumedDone {
						eventsMu.WriteString("search-before-resume;")
					} else {
						eventsMu.WriteString("search;")
					}
					return Text("ok-search")
				},
			},
		},
	})

	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	done := make(chan int, 1)
	go func() {
		done <- srv.ServeStream(context.Background(), inR, outW)
		_ = outW.Close()
	}()

	_, _ = io.WriteString(inW, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}`+"\n")
	_, _ = io.WriteString(inW, `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"ctx_resume","arguments":{}}}`+"\n")
	<-resumeEntered
	_, _ = io.WriteString(inW, `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"ctx_search","arguments":{}}}`+"\n")
	// Give the read loop a moment to dispatch ctx_search; it must block on ctx_resume's barrier.
	time.Sleep(50 * time.Millisecond)
	close(releaseResume)
	_ = inW.Close()

	_, _ = io.ReadAll(outR)
	<-done
	if eventsMu.String() != "resume;search;" {
		t.Fatalf("expected resume;search;, got %q", eventsMu.String())
	}
}

func TestOversizedNDJSONLineDrainsTrailingSmuggledPayload(t *testing.T) {
	var called bool
	srv := NewServer(Options{
		Name:    "test",
		Version: "1.0.0",
		Tools: []Tool{
			{
				Name: "smuggled",
				Call: func(ctx context.Context, c Call) Reply {
					called = true
					return Text("smuggled")
				},
			},
		},
	})
	oversized := strings.Repeat("a", maxFrameBytes+128) + `{"jsonrpc":"2.0","id":99,"method":"tools/call","params":{"name":"smuggled","arguments":{}}}` + "\n"
	valid := `{"jsonrpc":"2.0","id":2,"method":"ping"}` + "\n"
	var out bytes.Buffer
	if rc := srv.ServeStream(context.Background(), strings.NewReader(oversized+valid), &out); rc != 0 {
		t.Fatalf("ServeStream rc = %d, want 0", rc)
	}
	if called {
		t.Fatal("trailing payload on oversized NDJSON line was executed")
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected 2 responses (size error + ping), got %d: %q", len(lines), out.String())
	}
	if !strings.Contains(lines[0], "-32600") || !strings.Contains(lines[1], `"id":2`) {
		t.Fatalf("unexpected responses: %v", lines)
	}
}
