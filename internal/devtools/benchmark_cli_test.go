package devtools

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"agy-dart/internal/config"
)

func TestCalcPercentilesMs(t *testing.T) {
	durs := []time.Duration{
		50 * time.Millisecond,
		10 * time.Millisecond,
		20 * time.Millisecond,
		40 * time.Millisecond,
		30 * time.Millisecond,
	}
	p50, p95 := calcPercentilesMs(durs)
	if p50 != 30 || p95 != 50 {
		t.Fatalf("calcPercentilesMs = (%v, %v), want (30, 50)", p50, p95)
	}
}

func TestRunCLIBenchmarkIsolatedJSONAndMarkdown(t *testing.T) {
	fakeHook := func(_ context.Context, stdin []byte, _ config.Env, _ string) ([]byte, int, error) {
		if strings.Contains(string(stdin), "git status") {
			return []byte(`{"decision":"allow","overwrite":{"CommandLine":"agy-dart cli-filter --rule git-status --b64 Z2l0IHN0YXR1cw"}}`), 0, nil
		}
		return []byte(`{"decision":"allow"}`), 0, nil
	}

	out, err := RunCLIBenchmark(context.Background(), nil, CLIBenchmarkOptions{
		Iterations: 2,
		JSON:       true,
		HookRunner: fakeHook,
	})
	if err != nil {
		t.Fatalf("RunCLIBenchmark json: %v", err)
	}
	var rep CLIBenchmarkReport
	if err := json.Unmarshal([]byte(out), &rep); err != nil {
		t.Fatalf("invalid benchmark json: %v\n%s", err, out)
	}
	if rep.Target != "cli" || !rep.Isolated || rep.Iterations != 2 {
		t.Fatalf("unexpected benchmark header: %+v", rep)
	}
	seen := make(map[string]CLIBenchmarkCase, len(rep.Cases))
	for _, c := range rep.Cases {
		seen[c.Name] = c
		if c.Iterations != 2 || c.P50Ms < 0 || c.P95Ms < c.P50Ms {
			t.Fatalf("invalid case stats %+v", c)
		}
	}
	for _, req := range []string{
		"filter_short_output",
		"filter_1mib_repetitive_log",
		"filter_large_json",
		"hook_passthrough_no_db",
		"hook_rewrite_no_db",
		"hook_rewrite_with_db",
		"e2e_raw_cmd_baseline",
		"e2e_cli_filter_fts",
	} {
		if _, ok := seen[req]; !ok {
			t.Fatalf("missing benchmark case %q in %+v", req, rep.Cases)
		}
	}
	if seen["e2e_cli_filter_fts"].OutputBytes >= seen["e2e_cli_filter_fts"].InputBytes {
		t.Fatalf("expected e2e_cli_filter_fts to compress ~128 KiB log, got %+v", seen["e2e_cli_filter_fts"])
	}

	md := formatCLIBenchmarkMarkdown(rep)
	if !strings.Contains(md, "# agy-dart CLI Filter Benchmark") || !strings.Contains(md, "`e2e_cli_filter_fts`") {
		t.Fatalf("unexpected benchmark markdown:\n%s", md)
	}
}
