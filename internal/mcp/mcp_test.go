package mcp

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/stablejson"
	"agy-dart/internal/utf8cap"
)

func TestDualFramingAndBatch(t *testing.T) {
	srv := NewServer(Options{
		Name:    "test-mcp",
		Version: "1.0.0",
		Tools: []Tool{
			{
				Name: "echo",
				Call: func(_ context.Context, c Call) Reply {
					return Text(string(c.Args))
				},
			},
		},
	})

	var inBuf bytes.Buffer
	inBuf.WriteString(`{"jsonrpc":"2.0","id":1,"method":"ping"}` + "\n")
	inBuf.WriteString(`[]` + "\n")
	clReq := `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"echo","arguments":"{\"ok\":true}"}}`
	inBuf.WriteString(fmt.Sprintf("Content-Length: %d\r\n\r\n%s", len(clReq), clReq))

	var outBuf bytes.Buffer
	code := srv.ServeStream(context.Background(), &inBuf, &outBuf)
	if code != 0 {
		t.Fatalf("ServeStream exit code = %d", code)
	}

	outStr := outBuf.String()
	if !strings.Contains(outStr, `"id":1`) || !strings.Contains(outStr, `-32600`) {
		t.Fatalf("missing NDJSON ping or empty batch -32600 in output: %s", outStr)
	}
	if !strings.Contains(outStr, "Content-Length:") || !strings.Contains(outStr, `{\"ok\":true}`) {
		t.Fatalf("expected Content-Length reply for stringified args, got: %s", outStr)
	}
}

func TestBidirectionalRootsListAndListChanged(t *testing.T) {
	clientInR, serverOutW := io.Pipe()
	serverInR, clientOutW := io.Pipe()

	rootCh := make(chan []string, 1)
	epochCh := make(chan uint64, 1)

	srv := NewServer(Options{
		Name:    "roots-mcp",
		Version: "1.0.0",
		Tools: []Tool{
			{
				Name: "probe_roots",
				Call: func(ctx context.Context, c Call) Reply {
					roots, err := c.Session.ListRoots(ctx)
					if err != nil {
						return Errorf("roots err: %v", err)
					}
					rootCh <- roots
					epochCh <- c.Session.RootsEpoch()
					return Text(strings.Join(roots, ","))
				},
			},
		},
	})

	done := make(chan int, 1)
	go func() {
		done <- srv.ServeStream(context.Background(), serverInR, serverOutW)
	}()

	sendCL := func(body string) {
		_, _ = fmt.Fprintf(clientOutW, "Content-Length: %d\r\n\r\n%s", len(body), body)
	}
	readCL := func(br *bufio.Reader) map[string]any {
		var cl int
		for {
			line, err := br.ReadString('\n')
			if err != nil {
				t.Fatalf("read header: %v", err)
			}
			line = strings.TrimRight(line, "\r\n")
			if line == "" {
				break
			}
			if strings.HasPrefix(strings.ToLower(line), "content-length:") {
				cl, _ = strconv.Atoi(strings.TrimSpace(strings.SplitN(line, ":", 2)[1]))
			}
		}
		buf := make([]byte, cl)
		if _, err := io.ReadFull(br, buf); err != nil {
			t.Fatalf("read body: %v", err)
		}
		var m map[string]any
		if err := json.Unmarshal(buf, &m); err != nil {
			t.Fatalf("unmarshal body: %v (%s)", err, string(buf))
		}
		return m
	}

	br := bufio.NewReader(clientInR)
	sendCL(`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{"roots":{"listChanged":true}}}}`)
	_ = readCL(br)

	sendCL(`{"jsonrpc":"2.0","method":"notifications/roots/list_changed"}`)
	sendCL(`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"probe_roots","arguments":{}}}`)

	probeReq := readCL(br)
	if probeReq["method"] != "roots/list" {
		t.Fatalf("expected server->client roots/list, got %+v", probeReq)
	}
	reqID := probeReq["id"]
	respJSON, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      reqID,
		"result": map[string]any{
			"roots": []map[string]string{{"uri": "file:///workspace/repo"}},
		},
	})
	sendCL(string(respJSON))

	toolResp := readCL(br)
	if toolResp["id"] != float64(2) {
		t.Fatalf("expected tool response id 2, got %+v", toolResp)
	}
	select {
	case roots := <-rootCh:
		if len(roots) != 1 || roots[0] != "file:///workspace/repo" {
			t.Fatalf("unexpected roots: %+v", roots)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for roots")
	}
	if ep := <-epochCh; ep < 1 {
		t.Fatalf("expected rootsEpoch >= 1 after list_changed, got %d", ep)
	}

	_ = clientOutW.Close()
	<-done
}

func TestCanonicalToolsListAndUINegotiation(t *testing.T) {
	toolA := Tool{
		Name: "alpha",
		Schema: Schema{
			Compact:     json.RawMessage(`{"properties":{"z":{"type":"string"},"a":{"type":"number"}},"type":"object"}`),
			Full:        json.RawMessage(`{"properties":{"z":{"type":"string","description":"z"},"a":{"type":"number"}},"type":"object"}`),
			Annotations: json.RawMessage(`{"readOnlyHint":true}`),
		},
		UI: &UIResource{ResourceURI: "ui://agy-dart/diagnostics.html"},
	}
	toolB := Tool{
		Name: "beta",
		Schema: Schema{
			Compact: json.RawMessage(`{"type":"object"}`),
		},
	}

	s1 := NewServer(Options{Name: "s", Version: "1", Profile: Compact, Tools: []Tool{toolB, toolA}})
	s2 := NewServer(Options{Name: "s", Version: "1", Profile: Compact, Tools: []Tool{toolA, toolB}})

	sessNoUI := newSession(nil)
	f1 := s1.handleToolsList(sessNoUI, json.RawMessage("1"))
	f2 := s2.handleToolsList(sessNoUI, json.RawMessage("1"))
	if stablejson.SHA256Hex(f1) != stablejson.SHA256Hex(f2) {
		t.Fatalf("tools/list SHA-256 mismatch across tool order:\n%s\nvs\n%s", string(f1), string(f2))
	}
	if strings.Contains(string(f1), "_meta") {
		t.Fatalf("non-UI client must not receive _meta.ui: %s", string(f1))
	}

	sUI := NewServer(Options{
		Name:    "s",
		Version: "1",
		Profile: Full,
		Tools:   []Tool{toolA, toolB},
		Resources: []Resource{
			{
				URI:    "ui://agy-dart/diagnostics.html",
				Name:   "Diagnostics",
				MIME:   MCPAppMIMEType,
				UIOnly: true,
				Read:   func() ([]byte, error) { return []byte("<html>ok</html>"), nil },
			},
		},
	})
	sessUI := newSession(nil)
	initResp := sUI.handleInitialize(sessUI, json.RawMessage("1"), json.RawMessage(`{
		"protocolVersion":"2025-11-25",
		"capabilities":{"extensions":{"io.modelcontextprotocol/ui":{"mimeTypes":["text/html;profile=mcp-app"]}}}
	}`))
	if !strings.Contains(string(initResp), MCPAppExtensionID) || !sessUI.SupportsUI() {
		t.Fatalf("expected UI negotiation to succeed: %s", string(initResp))
	}
	toolsUI := sUI.handleToolsList(sessUI, json.RawMessage("2"))
	if !strings.Contains(string(toolsUI), "ui://agy-dart/diagnostics.html") || !strings.Contains(string(toolsUI), "annotations") {
		t.Fatalf("expected _meta.ui and Full annotations for UI client: %s", string(toolsUI))
	}
	resList := sUI.handleResourcesList(sessUI, json.RawMessage("3"))
	if !strings.Contains(string(resList), "ui://agy-dart/diagnostics.html") {
		t.Fatalf("expected UI resource in resources/list: %s", string(resList))
	}
	resRead := sUI.handleResourcesRead(json.RawMessage("4"), json.RawMessage(`{"uri":"ui://agy-dart/diagnostics.html"}`))
	if !strings.Contains(string(resRead), "<html>ok</html>") {
		t.Fatalf("expected HTML content from resources/read: %s", string(resRead))
	}
}

func TestEncodeBoundedWireCapInvariant3(t *testing.T) {
	cjk := strings.Repeat("繁體中文測試🚀", 1200)
	secret := "sk-ant-12345678901234567890123456"
	bigStruct := json.RawMessage(fmt.Sprintf(`{"big":%q}`, strings.Repeat("x", 10000)))

	fr := encodeBounded(json.RawMessage("99"), Fitted(func(b utf8cap.Budget) Payload {
		return Payload{
			Text:       secret + "\n" + cjk,
			Structured: bigStruct,
		}
	}), DefaultWireCap)

	if len(fr)+1 > DefaultWireCap {
		t.Fatalf("wire frame + newline exceeded %d bytes: got %d", DefaultWireCap, len(fr)+1)
	}
	if strings.Contains(string(fr), secret) {
		t.Fatal("secret was not redacted by encodeBounded")
	}
	if strings.Contains(string(fr), "structuredContent") {
		t.Fatal("oversized structuredContent should have been dropped")
	}
	if !json.Valid(fr) {
		t.Fatal("truncated wire frame is not valid JSON")
	}
}

func TestHostArrayDecodingAndCorruption(t *testing.T) {
	type item struct {
		Path string `json:"path"`
	}

	var a HostArray[item]
	if err := json.Unmarshal([]byte(`[{"path":"a.go"}]`), &a); err != nil || len(a) != 1 || a[0].Path != "a.go" {
		t.Fatalf("direct array decode failed: %+v err=%v", a, err)
	}

	var b HostArray[item]
	if err := json.Unmarshal([]byte(`"[{\"path\":\"b.go\"}]"`), &b); err != nil || len(b) != 1 || b[0].Path != "b.go" {
		t.Fatalf("stringified array decode failed: %+v err=%v", b, err)
	}

	for _, bad := range []string{`[""]`, `[null]`, `[123]`, `"not-an-array"`, `{}`} {
		var c HostArray[item]
		err := json.Unmarshal([]byte(bad), &c)
		if !errors.Is(err, ErrHostCorruption) {
			t.Fatalf("expected ErrHostCorruption for %s, got %v", bad, err)
		}
	}
}

func TestRootsListChangedAfterStdinClosedDoesNotReopenSession(t *testing.T) {
	srv := NewServer(Options{Name: "test", Version: "1.0.0"})
	sess := newSession(func(outboundMsg) bool { return true })
	sess.cancelAllPending(errors.New("stdin closed"))

	srv.handleMessage(context.Background(), sess, []byte(`{"jsonrpc":"2.0","method":"notifications/roots/list_changed"}`))

	sess.mu.Lock()
	ended := sess.stdinEnded
	sess.mu.Unlock()
	if !ended {
		t.Fatal("stdinEnded must remain true after notifications/roots/list_changed on closed session")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	if _, err := sess.ListRoots(ctx); err == nil || !strings.Contains(err.Error(), "closed") {
		t.Fatalf("expected closed session error from ListRoots, got %v", err)
	}
}
