package hooks

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

func makeNumberedLines(n int) []byte {
	var b bytes.Buffer
	for i := 1; i <= n; i++ {
		fmt.Fprintf(&b, "line %04d content\n", i)
	}
	return b.Bytes()
}

func TestReadDedupAntigravityPaginationAndInvertedRange(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "ws")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	bigPath := filepath.Join(ws, "big1200.txt")
	if err := os.WriteFile(bigPath, makeNumberedLines(1200), 0o644); err != nil {
		t.Fatal(err)
	}
	smallPath := filepath.Join(ws, "small200.txt")
	if err := os.WriteFile(smallPath, makeNumberedLines(200), 0o644); err != nil {
		t.Fatal(err)
	}

	readFile := func(t *testing.T, dbPath, convID, path string, extraArgs map[string]any) map[string]any {
		t.Helper()
		args := map[string]any{"Path": path}
		for k, v := range extraArgs {
			args[k] = v
		}
		env := config.MapEnv{
			Vars: map[string]string{
				"AGY_DART_DB_PATH":                    dbPath,
				"AGY_DART_READ_DEDUP":                 "1",
				"AGY_DART_READ_DEDUP_MIN_BYTES":       "1",
				"AGY_DART_DISABLE_STALL_WATCHDOG":     "1",
				"AGY_DART_DISABLE_TTL_DESKTOP_NOTIFY": "1",
				"AGY_DART_MAX_READ_BYTES":             "65536",
			},
			HomeDir: tmp,
			CwdDir:  ws,
		}
		code, out, errStr := runHookJSON(t, PreToolUse, map[string]any{
			"conversationId": convID,
			"cwd":            ws,
			"toolCall": map[string]any{
				"name": "read_file",
				"args": args,
			},
		}, env)
		return assertSingleJSONLineZeroStderr(t, code, out, errStr)
	}

	t.Run("pagination_after_unbounded_read_of_1200_line_file", func(t *testing.T) {
		dbPath := filepath.Join(tmp, "pag.db")
		conv := "conv-pag-1"

		if m := readFile(t, dbPath, conv, bigPath, nil); m["decision"] == "deny" {
			t.Fatalf("step 1 initial read denied: %v", m)
		}
		if m := readFile(t, dbPath, conv, bigPath, nil); m["decision"] != "deny" || !strings.Contains(fmt.Sprint(m["reason"]), "lines 1..800") {
			t.Fatalf("step 2 duplicate read want deny with lines 1..800, got %v", m)
		}
		if m := readFile(t, dbPath, conv, bigPath, map[string]any{"StartLine": 801}); m["decision"] == "deny" {
			t.Fatalf("step 4 StartLine=801 falsely denied: %v", m)
		}
		if m := readFile(t, dbPath, conv, bigPath, map[string]any{"StartLine": 801, "EndLine": 1200}); m["decision"] != "deny" {
			t.Fatalf("step 5b range 801..1200 after step 4 want deny, got %v", m)
		}
	})

	t.Run("subrange_1_500_hits_dedup_after_step_1_alone", func(t *testing.T) {
		dbPath := filepath.Join(tmp, "pag-sub.db")
		conv := "conv-pag-sub"
		if m := readFile(t, dbPath, conv, bigPath, nil); m["decision"] == "deny" {
			t.Fatalf("step 1 initial read denied: %v", m)
		}
		if m := readFile(t, dbPath, conv, bigPath, map[string]any{"StartLine": 1, "EndLine": 500}); m["decision"] != "deny" {
			t.Fatalf("step 3 subrange 1..500 want deny, got %v", m)
		}
	})

	t.Run("explicit_801_1200_and_795_allowed_after_step_1_alone", func(t *testing.T) {
		dbPath := filepath.Join(tmp, "pag-after1.db")
		conv := "conv-pag-2"
		if m := readFile(t, dbPath, conv, bigPath, nil); m["decision"] == "deny" {
			t.Fatalf("initial read denied: %v", m)
		}
		if m := readFile(t, dbPath, conv, bigPath, map[string]any{"StartLine": 801, "EndLine": 1200}); m["decision"] == "deny" {
			t.Fatalf("range 801..1200 after step 1 falsely denied: %v", m)
		}

		dbPath2 := filepath.Join(tmp, "pag-795.db")
		conv2 := "conv-pag-3"
		if m := readFile(t, dbPath2, conv2, bigPath, nil); m["decision"] == "deny" {
			t.Fatalf("initial read denied: %v", m)
		}
		if m := readFile(t, dbPath2, conv2, bigPath, map[string]any{"StartLine": 795}); m["decision"] == "deny" {
			t.Fatalf("StartLine=795 after step 1 falsely denied: %v", m)
		}
	})

	t.Run("200_line_file_records_unbounded_minus_one", func(t *testing.T) {
		dbPath := filepath.Join(tmp, "small.db")
		conv := "conv-small"
		if m := readFile(t, dbPath, conv, smallPath, nil); m["decision"] == "deny" {
			t.Fatalf("initial small read denied: %v", m)
		}
		if m := readFile(t, dbPath, conv, smallPath, nil); m["decision"] != "deny" {
			t.Fatalf("second small read want deny, got %v", m)
		}
		db, err := store.Open(pathutil.Abs(dbPath), store.MustExist, store.HookProfile)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = db.Close() }()
		fr, err := db.FindDuplicateRead(store.ReadKey{
			SessionID: identity.SessionID(conv),
			FilePath:  pathutil.Abs(smallPath),
			StartLine: 1,
			EndLine:   -1,
			MtimeMs:   float64(mustStat(t, smallPath).ModTime().UnixMilli()),
			FileSize:  mustStat(t, smallPath).Size(),
		}, store.DedupWindow{})
		if err != nil || fr == nil || fr.EndLine != -1 {
			t.Fatalf("expected stored EndLine=-1 for 200-line file, got fr=%+v err=%v", fr, err)
		}
	})

	t.Run("inverted_range_passes_through_without_recording", func(t *testing.T) {
		dbPath := filepath.Join(tmp, "inv.db")
		conv := "conv-inv"
		if m := readFile(t, dbPath, conv, bigPath, nil); m["decision"] == "deny" {
			t.Fatalf("initial read denied: %v", m)
		}
		for i := 0; i < 2; i++ {
			if m := readFile(t, dbPath, conv, bigPath, map[string]any{"StartLine": 151, "EndLine": 120}); m["decision"] == "deny" {
				t.Fatalf("attempt %d inverted range 151..120 falsely denied: %v", i+1, m)
			}
		}
	})
}

func TestFileHasMoreThanLinesBoundary(t *testing.T) {
	tmp := t.TempDir()
	cases := []struct {
		name     string
		content  []byte
		maxLines int
		want     bool
	}{
		{"empty_file", nil, 800, false},
		{"exact_800_trailing_nl", makeNumberedLines(800), 800, false},
		{"exact_800_no_trailing_nl", bytes.TrimSuffix(makeNumberedLines(800), []byte("\n")), 800, false},
		{"801_trailing_nl", makeNumberedLines(801), 800, true},
		{"801_no_trailing_nl", bytes.TrimSuffix(makeNumberedLines(801), []byte("\n")), 800, true},
		{"1200_from_801", makeNumberedLines(1200), 1600, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p := filepath.Join(tmp, tc.name+".txt")
			if err := os.WriteFile(p, tc.content, 0o644); err != nil {
				t.Fatal(err)
			}
			if got := fileHasMoreThanLines(p, tc.maxLines); got != tc.want {
				t.Fatalf("fileHasMoreThanLines(%s, %d)=%v, want %v", tc.name, tc.maxLines, got, tc.want)
			}
		})
	}
}

func mustStat(t *testing.T, path string) os.FileInfo {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return info
}
