package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"

	"agy-dart/native/agy-fast/internal/index"
	"agy-dart/native/agy-fast/internal/search"
	"agy-dart/native/agy-fast/internal/slice"
)

const version = "0.1.0"

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type searchParams struct {
	Cwd        string         `json:"cwd"`
	Queries    []search.Query `json:"queries"`
	WaitIndex  bool           `json:"waitIndex,omitempty"`
	AsyncBuild bool           `json:"asyncBuild,omitempty"`
}

type invalidateParams struct {
	Cwd   string   `json:"cwd"`
	Paths []string `json:"paths,omitempty"`
}

type statsParams struct {
	Cwd string `json:"cwd"`
}

func budgetFromEnv() int64 {
	raw := strings.TrimSpace(os.Getenv("AGY_FAST_FULL_BUDGET_MIB"))
	if raw == "" {
		return index.DefaultFullBudgetBytes
	}
	mib, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || mib <= 0 {
		return index.DefaultFullBudgetBytes
	}
	return mib * 1024 * 1024
}

func serve(r io.Reader, w io.Writer) error {
	pool := index.NewPool(index.DefaultMaxWorkspaces, budgetFromEnv())
	br := bufio.NewReaderSize(r, 256*1024)
	bw := bufio.NewWriterSize(w, 256*1024)

	writeResp := func(resp rpcResponse) error {
		b, err := json.Marshal(resp)
		if err != nil {
			return err
		}
		if _, err := bw.Write(b); err != nil {
			return err
		}
		if err := bw.WriteByte('\n'); err != nil {
			return err
		}
		return bw.Flush()
	}

	for {
		line, err := br.ReadBytes('\n')
		if len(line) > 0 {
			trimmed := strings.TrimSpace(string(line))
			if trimmed != "" {
				var req rpcRequest
				if uErr := json.Unmarshal([]byte(trimmed), &req); uErr != nil {
					_ = writeResp(rpcResponse{
						JSONRPC: "2.0",
						ID:      json.RawMessage("null"),
						Error:   &rpcError{Code: -32700, Message: "parse error"},
					})
				} else {
					resp, shouldExit := handleRPC(pool, req)
					if len(req.ID) > 0 {
						if wErr := writeResp(resp); wErr != nil {
							return wErr
						}
					}
					if shouldExit {
						return nil
					}
				}
			}
		}
		if err != nil {
			if err == io.EOF {
				return nil
			}
			return err
		}
	}
}

func handleRPC(pool *index.Pool, req rpcRequest) (resp rpcResponse, shouldExit bool) {
	ok := func(res any) rpcResponse {
		return rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: res}
	}
	fail := func(code int, msg string) rpcResponse {
		return rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: &rpcError{Code: code, Message: msg}}
	}
	defer func() {
		if r := recover(); r != nil {
			resp = fail(-32603, fmt.Sprintf("internal error: %v", r))
			shouldExit = false
		}
	}()

	switch req.Method {
	case "ping":
		return ok(map[string]any{"pong": true, "version": version, "platform": runtime.GOOS}), false
	case "shutdown":
		return ok(map[string]any{"ok": true}), true
	case "search":
		var p searchParams
		if err := json.Unmarshal(req.Params, &p); err != nil || strings.TrimSpace(p.Cwd) == "" {
			return fail(-32602, "invalid search params"), false
		}
		var ws *index.Workspace
		if p.WaitIndex {
			var err error
			ws, err = pool.GetOrBuild(p.Cwd)
			if err != nil {
				return fail(-32000, err.Error()), false
			}
		} else {
			ws = pool.Get(p.Cwd)
		}
		results := make([]search.Result, len(p.Queries))
		for i, q := range p.Queries {
			var r search.Result
			var err error
			if ws != nil {
				r, err = search.RunIndexed(ws, q)
			} else {
				r, err = search.ColdSearch(p.Cwd, q)
			}
			if err != nil {
				return fail(-32000, err.Error()), false
			}
			results[i] = r
		}
		if ws == nil && p.AsyncBuild {
			pool.EnsureAsync(p.Cwd)
		}
		return ok(map[string]any{"results": results}), false
	case "slice":
		var p slice.Request
		if err := json.Unmarshal(req.Params, &p); err != nil || strings.TrimSpace(p.Cwd) == "" || strings.TrimSpace(p.Path) == "" {
			return fail(-32602, "invalid slice params"), false
		}
		ws := pool.Get(p.Cwd)
		res, err := slice.Read(ws, p)
		if err != nil {
			return fail(-32000, err.Error()), false
		}
		return ok(res), false
	case "invalidate":
		var p invalidateParams
		if err := json.Unmarshal(req.Params, &p); err != nil || strings.TrimSpace(p.Cwd) == "" {
			return fail(-32602, "invalid invalidate params"), false
		}
		if err := pool.Invalidate(p.Cwd, p.Paths); err != nil {
			return fail(-32000, err.Error()), false
		}
		return ok(map[string]any{"ok": true}), false
	case "stats":
		var p statsParams
		if err := json.Unmarshal(req.Params, &p); err != nil || strings.TrimSpace(p.Cwd) == "" {
			return fail(-32602, "invalid stats params"), false
		}
		ws := pool.Get(p.Cwd)
		if ws == nil {
			return ok(map[string]any{"indexed": false}), false
		}
		return ok(map[string]any{"indexed": true, "stats": ws.Stats()}), false
	default:
		return fail(-32601, "method not found"), false
	}
}

func runBench(root string, needle string, budgetBytes int64) error {
	q := search.Query{Type: "text", Pattern: needle, MaxResults: 40}
	tCold0 := time.Now()
	coldRes, err := search.ColdSearch(root, q)
	if err != nil {
		return err
	}
	coldMs := float64(time.Since(tCold0).Microseconds()) / 1000.0

	ws, err := index.BuildWorkspace(root, budgetBytes)
	if err != nil {
		return err
	}
	const runs = 30
	warmSamples := make([]float64, runs)
	var warmRes search.Result
	tWarmTotal0 := time.Now()
	for i := 0; i < runs; i++ {
		t0 := time.Now()
		warmRes, err = search.RunIndexed(ws, q)
		if err != nil {
			return err
		}
		warmSamples[i] = float64(time.Since(t0).Nanoseconds()) / 1e6
	}
	warmAvgMs := float64(time.Since(tWarmTotal0).Nanoseconds()) / float64(runs) / 1e6
	runtime.GC()
	st := ws.Stats()
	// Sort warmSamples for p50/min
	for i := 1; i < len(warmSamples); i++ {
		v := warmSamples[i]
		j := i - 1
		for j >= 0 && warmSamples[j] > v {
			warmSamples[j+1] = warmSamples[j]
			j--
		}
		warmSamples[j+1] = v
	}
	out := map[string]any{
		"root":        root,
		"needle":      needle,
		"mode":        st.Mode,
		"files":       st.FileCount,
		"corpusMB":    float64(st.CorpusBytes) / (1024 * 1024),
		"trigramKeys": st.TrigramKeys,
		"coldMs":      coldMs,
		"walkMs":      st.WalkMs,
		"buildMs":     st.BuildMs,
		"warmAvgMs":   warmAvgMs,
		"warmMinMs":   warmSamples[0],
		"warmP50Ms":   warmSamples[len(warmSamples)/2],
		"warmMaxMs":   warmSamples[len(warmSamples)-1],
		"coldMatches": coldRes.TotalMatches,
		"warmMatches": warmRes.TotalMatches,
		"parity":      coldRes.TotalMatches == warmRes.TotalMatches && len(coldRes.Files) == len(warmRes.Files),
		"heapAllocMB": st.HeapAllocMB,
		"sysMB":       st.SysMB,
	}
	return json.NewEncoder(os.Stdout).Encode(out)
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: agy-fast <serve|bench|version>")
		os.Exit(2)
	}
	switch os.Args[1] {
	case "version":
		fmt.Printf("agy-fast %s (%s/%s)\n", version, runtime.GOOS, runtime.GOARCH)
	case "serve":
		if err := serve(os.Stdin, os.Stdout); err != nil {
			os.Exit(1)
		}
	case "bench":
		if len(os.Args) < 4 {
			fmt.Fprintln(os.Stderr, "usage: agy-fast bench <root> <needle> [budgetMiB]")
			os.Exit(2)
		}
		budget := budgetFromEnv()
		if len(os.Args) >= 5 {
			if mib, err := strconv.ParseInt(os.Args[4], 10, 64); err == nil && mib > 0 {
				budget = mib * 1024 * 1024
			}
		}
		if err := runBench(os.Args[2], os.Args[3], budget); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	default:
		fmt.Fprintf(os.Stderr, "unknown command: %s\n", os.Args[1])
		os.Exit(2)
	}
}
