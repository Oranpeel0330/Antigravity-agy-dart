package mcp

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"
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
