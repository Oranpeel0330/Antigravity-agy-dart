package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestServeStdioJSONRPCLifecycle(t *testing.T) {
	root := t.TempDir()
	srcPath := filepath.Join(root, "hello.js")
	if err := os.WriteFile(srcPath, []byte("line1\nexport const GoFastSentinel = 123;\nline3\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	reqs := []map[string]any{
		{"jsonrpc": "2.0", "id": 1, "method": "ping"},
		{"jsonrpc": "2.0", "id": 2, "method": "search", "params": map[string]any{
			"cwd":       root,
			"waitIndex": true,
			"queries":   []map[string]any{{"type": "text", "pattern": "GoFastSentinel"}},
		}},
		{"jsonrpc": "2.0", "id": 3, "method": "stats", "params": map[string]any{"cwd": root}},
		{"jsonrpc": "2.0", "id": 4, "method": "slice", "params": map[string]any{
			"cwd":    root,
			"path":   "hello.js",
			"ranges": []map[string]int{{"start": 2, "end": 2}},
		}},
		{"jsonrpc": "2.0", "id": 5, "method": "shutdown"},
	}

	var in bytes.Buffer
	for _, r := range reqs {
		b, _ := json.Marshal(r)
		in.Write(b)
		in.WriteByte('\n')
	}

	var out bytes.Buffer
	if err := serve(&in, &out); err != nil {
		t.Fatalf("serve failed: %v", err)
	}

	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != len(reqs) {
		t.Fatalf("expected %d responses, got %d:\n%s", len(reqs), len(lines), out.String())
	}
	for i, line := range lines {
		var resp rpcResponse
		if err := json.Unmarshal([]byte(line), &resp); err != nil {
			t.Fatalf("resp %d invalid JSON: %v", i+1, err)
		}
		if resp.Error != nil {
			t.Fatalf("resp %d returned error: %+v", i+1, resp.Error)
		}
	}
	if !strings.Contains(lines[1], "GoFastSentinel") || !strings.Contains(lines[2], `"indexed":true`) || !strings.Contains(lines[3], `"fromIndex":true`) {
		t.Fatalf("unexpected RPC payloads:\n%s", out.String())
	}
}
