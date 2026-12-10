package contexttools

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"agy-dart/internal/mcp"
	"agy-dart/internal/security"
	"golang.org/x/text/encoding/simplifiedchinese"
)

func encodeUTF16LEBOM(s string) []byte {
	runes := []rune(s)
	out := make([]byte, 2, 2+len(runes)*2)
	out[0] = 0xFF
	out[1] = 0xFE
	for _, r := range runes {
		var buf [2]byte
		binary.LittleEndian.PutUint16(buf[:], uint16(r))
		out = append(out, buf[:]...)
	}
	return out
}

func TestPR12JITSearchFreshnessReverseEncodingsAndANSI(t *testing.T) {
	h := newTestHarness(t, mcp.Compact, nil)

	// Workspace-local tighten-only config + rejected loosening.
	wsCfgDir := filepath.Join(h.wsDir, ".agy-dart")
	if err := os.MkdirAll(wsCfgDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(wsCfgDir, "config.json"), []byte(`{
		"maxDatabaseSizeMB": 128,
		"secretRedaction": false,
		"execEnvAllowlist": ["AWS_SECRET_ACCESS_KEY"]
	}`), 0o600); err != nil {
		t.Fatal(err)
	}

	// Mock FetchText for URL JIT search + SSRF check.
	h.deps.FetchText = func(_ context.Context, rawURL string, lim security.FetchLimits) (string, error) {
		if strings.Contains(rawURL, "127.0.0.1") && !lim.AllowPrivate {
			return "", fmt.Errorf("blocked private URL %s", rawURL)
		}
		return "Remote guide: \x1b[31msk-ant-api03-abcdefghijklmnopqrstuvwxyz123456\x1b[0m jit_url_needle_token", nil
	}

	pc := startPipeServer(t, h, "1.0.0")
	pc.call("initialize", map[string]any{
		"protocolVersion": "2025-03-26",
		"capabilities":    map[string]any{},
	})

	// 1. UTF-16 LE BOM + ANSI secret via ctx_index.
	utf16Path := filepath.Join(h.wsDir, "notes-utf16.txt")
	utf16Secret := "sk-ant-api03-utf16secretvalue1234567890abcd"
	if err := os.WriteFile(utf16Path, encodeUTF16LEBOM("UTF16_NEEDLE_OK \x1b[32m"+utf16Secret+"\x1b[0m\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	idxUTF16, _, _ := pc.callTool("ctx_index", map[string]any{"cwd": h.wsDir, "path": "notes-utf16.txt"}, nil)
	if idxUTF16["sourceId"].(string) == "" {
		t.Fatalf("expected sourceId for UTF-16 file")
	}

	// Verify ANSI secret was stripped and redacted before SQLite persistence.
	srchUTF16, _, rawUTF16 := pc.callTool("ctx_search", map[string]any{
		"cwd":     h.wsDir,
		"queries": []string{"UTF16_NEEDLE_OK"},
	}, nil)
	if int(srchUTF16["returned"].(float64)) != 1 || strings.Contains(rawUTF16, utf16Secret) || strings.Contains(rawUTF16, "\x1b[") {
		t.Fatalf("UTF-16 search leaked secret or ANSI or missed needle: %s", rawUTF16)
	}

	// 2. GB18030 file via JIT ctx_search(path).
	gbPath := filepath.Join(h.wsDir, "gb18030.txt")
	gbBytes, err := simplifiedchinese.GB18030.NewEncoder().Bytes([]byte("中文編碼測試 gb18030_jit_needle\n"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(gbPath, gbBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	srchGB, _, _ := pc.callTool("ctx_search", map[string]any{
		"cwd":     h.wsDir,
		"path":    "gb18030.txt",
		"queries": []string{"gb18030_jit_needle"},
	}, nil)
	if int(srchGB["returned"].(float64)) != 1 {
		t.Fatalf("expected GB18030 JIT hit, got %v", srchGB)
	}

	// 3. JIT freshness: unchanged file reuses sourceId; modified file re-indexes cleanly.
	codePath := filepath.Join(h.wsDir, "service.go")
	if err := os.WriteFile(codePath, []byte("package svc\n\nfunc FirstVersion() string {\n\treturn \"jit_fresh_v1\"\n}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	s1, _, _ := pc.callTool("ctx_search", map[string]any{
		"cwd":     h.wsDir,
		"path":    "service.go",
		"queries": []string{"jit_fresh_v1"},
	}, nil)
	hits1 := s1["hits"].([]any)
	if len(hits1) != 1 {
		t.Fatalf("expected 1 hit for v1, got %v", s1)
	}
	firstSrcID := hits1[0].(map[string]any)["sourceId"].(string)
	if hits1[0].(map[string]any)["context"] != "func FirstVersion" {
		t.Fatalf("expected semantic context func FirstVersion, got %v", hits1[0])
	}

	// Second call on unchanged file must reuse same sourceId.
	s1b, _, _ := pc.callTool("ctx_search", map[string]any{
		"cwd":     h.wsDir,
		"path":    "service.go",
		"queries": []string{"jit_fresh_v1"},
	}, nil)
	hits1b := s1b["hits"].([]any)
	if hits1b[0].(map[string]any)["sourceId"].(string) != firstSrcID {
		t.Fatalf("expected unchanged file to reuse sourceId %s", firstSrcID)
	}

	// Modify file on disk -> old v1 token gone, new v2 token found!
	if err := os.WriteFile(codePath, []byte("package svc\n\nfunc SecondVersion() string {\n\treturn \"jit_fresh_v2\"\n}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	s2Old, _, _ := pc.callTool("ctx_search", map[string]any{
		"cwd":     h.wsDir,
		"path":    "service.go",
		"queries": []string{"jit_fresh_v1"},
	}, nil)
	if int(s2Old["returned"].(float64)) != 0 {
		t.Fatalf("expected stale v1 token cleared after re-index, got %v", s2Old)
	}
	s2New, _, _ := pc.callTool("ctx_search", map[string]any{
		"cwd":     h.wsDir,
		"path":    "service.go",
		"queries": []string{"jit_fresh_v2"},
	}, nil)
	if int(s2New["returned"].(float64)) != 1 {
		t.Fatalf("expected v2 hit after file update, got %v", s2New)
	}

	// 4. Multi-path array (file + URL) in one call, plus ANSI secret redaction on URL.
	multiRes, _, multiRaw := pc.callTool("ctx_search", map[string]any{
		"cwd":     h.wsDir,
		"path":    []string{"service.go", "https://example.com/docs/jit"},
		"queries": []string{"jit_fresh_v2", "jit_url_needle_token"},
		"limit":   10,
	}, nil)
	if int(multiRes["returned"].(float64)) < 2 || strings.Contains(multiRaw, "abcdefghijklmnopqrstuvwxyz123456") {
		t.Fatalf("expected multi-path hits with redacted URL secret, got %s", multiRaw)
	}

	// SSRF private URL blocked in JIT path.
	ssrfResp, _ := pc.call("tools/call", map[string]any{
		"name":      "ctx_search",
		"arguments": map[string]any{"cwd": h.wsDir, "path": "http://127.0.0.1:9000/admin", "queries": []string{"admin"}},
	})
	if isErr, _ := ssrfResp["result"].(map[string]any)["isError"].(bool); !isErr {
		t.Fatalf("expected SSRF private URL blocked in ctx_search(path)")
	}

	// 5. Reverse chronological log search.
	logPath := filepath.Join(h.wsDir, "events.log")
	var logBuf strings.Builder
	for i := 0; i < 60; i++ {
		fmt.Fprintf(&logBuf, "2026-12-10 12:%02d:00 ERROR tail_order_needle seq_%02d %s\n", i, i, strings.Repeat("padding ", 20))
	}
	if err := os.WriteFile(logPath, []byte(logBuf.String()), 0o644); err != nil {
		t.Fatal(err)
	}
	revRes, _, _ := pc.callTool("ctx_search", map[string]any{
		"cwd":     h.wsDir,
		"path":    "events.log",
		"queries": []string{"tail_order_needle"},
		"reverse": true,
		"limit":   10,
	}, nil)
	if revRes["reverse"] != true {
		t.Fatalf("expected reverse=true in response: %v", revRes)
	}
	revHits := revRes["hits"].([]any)
	if len(revHits) < 2 {
		t.Fatalf("expected >=2 reverse log hits, got %v", revRes)
	}
	firstOrd := int(revHits[0].(map[string]any)["ord"].(float64))
	lastOrd := int(revHits[len(revHits)-1].(map[string]any)["ord"].(float64))
	if firstOrd <= lastOrd {
		t.Fatalf("expected descending ord in reverse search, got first=%d last=%d", firstOrd, lastOrd)
	}

	// 6. Oversized directory breakdown (`oversizedDirs`).
	bigDir := filepath.Join(h.wsDir, "many")
	for _, sub := range []string{"alpha", "beta"} {
		subDir := filepath.Join(bigDir, sub)
		if err := os.MkdirAll(subDir, 0o755); err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 60; i++ {
			if err := os.WriteFile(filepath.Join(subDir, fmt.Sprintf("f%02d.txt", i)), []byte(fmt.Sprintf("dir_needle_%s_%d %s\n", sub, i, strings.Repeat("d", 100))), 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
	dirRes, _, _ := pc.callTool("ctx_search", map[string]any{
		"cwd":     h.wsDir,
		"path":    "many",
		"queries": []string{"dir_needle_alpha_0"},
	}, nil)
	oversized, ok := dirRes["oversizedDirs"].([]any)
	if !ok || len(oversized) < 2 {
		t.Fatalf("expected oversizedDirs breakdown when >100 files, got %v", dirRes)
	}

	// 7. ctx_execute strips ANSI before redaction (output + SQLite).
	execSecret := "ghp_0123456789abcdef0123456789abcdef0123"
	var cmdCode string
	if runtime.GOOS == "windows" {
		cmdCode = fmt.Sprintf("$e=[char]27; Write-Output \"EXEC_ANSI_NEEDLE $e[31m%s$e[0m\"", execSecret)
		_, _, execRaw := pc.callTool("ctx_execute", map[string]any{
			"cwd":      h.wsDir,
			"language": "powershell",
			"code":     cmdCode,
		}, nil)
		if strings.Contains(execRaw, execSecret) {
			t.Fatalf("ctx_execute leaked ANSI secret: %s", execRaw)
		}
	} else {
		cmdCode = fmt.Sprintf("printf 'EXEC_ANSI_NEEDLE \\033[31m%s\\033[0m\\n'", execSecret)
		_, _, execRaw := pc.callTool("ctx_execute", map[string]any{
			"cwd":      h.wsDir,
			"language": "shell",
			"code":     cmdCode,
		}, nil)
		if strings.Contains(execRaw, execSecret) {
			t.Fatalf("ctx_execute leaked ANSI secret: %s", execRaw)
		}
	}
	srchExec, _, srchExecRaw := pc.callTool("ctx_search", map[string]any{
		"cwd":     h.wsDir,
		"queries": []string{"EXEC_ANSI_NEEDLE"},
	}, nil)
	if int(srchExec["returned"].(float64)) < 1 || strings.Contains(srchExecRaw, execSecret) {
		t.Fatalf("SQLite stored unredacted ANSI secret or missed needle: %s", srchExecRaw)
	}

	// 8. ctx_doctor reports maxDatabaseSizeMB and workspace overrides + rejections.
	docRes, _, _ := pc.callTool("ctx_doctor", map[string]any{"cwd": h.wsDir}, nil)
	docObj := docRes["doctor"].(map[string]any)
	if int(docObj["maxDatabaseSizeMB"].(float64)) != 128 {
		t.Fatalf("expected maxDatabaseSizeMB=128 in ctx_doctor, got %v", docObj)
	}
	cfgObj := docRes["config"].(map[string]any)
	wsObj := cfgObj["workspace"].(map[string]any)
	if wsObj["loaded"] != true {
		t.Fatalf("expected workspace config loaded=true, got %v", wsObj)
	}
	applied := wsObj["applied"].([]any)
	rejected := wsObj["rejected"].([]any)
	if len(applied) == 0 || len(rejected) < 2 {
		t.Fatalf("expected workspace applied and rejected in ctx_doctor, got applied=%v rejected=%v", applied, rejected)
	}

	// 9. ctx_purge with stale/deleted file pruning.
	if err := os.Remove(gbPath); err != nil {
		t.Fatal(err)
	}
	purgeRes, _, _ := pc.callTool("ctx_purge", map[string]any{"cwd": h.wsDir, "scope": "stale", "vacuum": true}, nil)
	if purgeRes["ok"] != true {
		t.Fatalf("ctx_purge failed: %v", purgeRes)
	}
	_ = json.RawMessage(nil)
}
