package mcp

import (
	"bytes"
	"context"
	"io"
	"strings"
	"testing"
	"time"
)

func TestFramerShortNDJSONDoesNotStall(t *testing.T) {
	pr, pw := io.Pipe()
	defer pw.Close()
	defer pr.Close()

	srv := NewServer(Options{Name: "t", Version: "1"})
	var out bytes.Buffer
	done := make(chan struct{})
	go func() {
		defer close(done)
		srv.ServeStream(context.Background(), pr, &out)
	}()

	errCh := make(chan error, 1)
	go func() {
		_, err := pw.Write([]byte("[]\n"))
		errCh <- err
	}()
	if err := <-errCh; err != nil {
		t.Fatal(err)
	}

	_ = pr.Close()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("ServeStream stalled on short NDJSON frame")
	}
	if !strings.Contains(out.String(), `-32600`) {
		t.Fatalf("expected -32600 response for empty batch, got %q", out.String())
	}
}

func TestFramerShortNDJSONImmediateResponseBeforeEOF(t *testing.T) {
	pr, pw := io.Pipe()
	outR, outW := io.Pipe()
	defer pw.Close()
	defer pr.Close()
	defer outR.Close()

	srv := NewServer(Options{Name: "t", Version: "1"})
	go func() {
		defer outW.Close()
		srv.ServeStream(context.Background(), pr, outW)
	}()

	if _, err := pw.Write([]byte("[]\n")); err != nil {
		t.Fatal(err)
	}
	resCh := make(chan string, 1)
	go func() {
		buf := make([]byte, 512)
		n, _ := outR.Read(buf)
		resCh <- string(buf[:n])
	}()

	select {
	case got := <-resCh:
		if !strings.Contains(got, `-32600`) {
			t.Fatalf("expected immediate -32600, got %q", got)
		}
	case <-time.After(1 * time.Second):
		t.Fatal("timed out waiting for immediate response to short NDJSON frame")
	}
}

func TestFramerOversizedNDJSONDrainsTrailingPayload(t *testing.T) {
	smuggled := strings.Repeat(" ", maxFrameBytes+65536) + `{"jsonrpc":"2.0","id":99,"method":"ping"}` + "\n"
	followUp := `{"jsonrpc":"2.0","id":100,"method":"ping"}` + "\n"

	srv := NewServer(Options{Name: "t", Version: "1"})
	var out bytes.Buffer
	srv.ServeStream(context.Background(), strings.NewReader(smuggled+followUp), &out)

	got := out.String()
	if !strings.Contains(got, `"code":-32600`) {
		t.Fatalf("expected oversized frame error, got %q", got)
	}
	if strings.Contains(got, `"id":99`) {
		t.Fatalf("smuggled trailing payload on oversized line executed: %q", got)
	}
	if !strings.Contains(got, `"id":100`) {
		t.Fatalf("expected valid next line (id=100) to succeed after drain, got %q", got)
	}
}

func TestFramerContentLengthHeaderStillWorks(t *testing.T) {
	body := `{"jsonrpc":"2.0","id":7,"method":"ping"}`
	wire := "Content-Length: " + "40" + "\r\n\r\n" + body
	if len(body) != 40 {
		t.Fatalf("unexpected body len %d", len(body))
	}
	srv := NewServer(Options{Name: "t", Version: "1"})
	var out bytes.Buffer
	srv.ServeStream(context.Background(), strings.NewReader(wire), &out)
	if !strings.Contains(out.String(), "Content-Length:") || !strings.Contains(out.String(), `"id":7`) {
		t.Fatalf("expected Content-Length ping response, got %q", out.String())
	}
}
