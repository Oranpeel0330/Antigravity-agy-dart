package sidecar

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	agydart "agy-dart"
)

func TestUITraversalRejected(t *testing.T) {
	assets := agydart.Dashboard()
	page, err := NewPageRenderer(assets, "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	h := NewHandler(nil, StandaloneFront("tok"), assets, page, nil)
	for _, p := range []string{
		"/ui/../index.html",
		"/ui/../popout-island-mac.js",
		"/ui/..%2findex.html",
		"/ui/sub/../../index.html",
		`/ui\..\index.html`,
	} {
		req := httptest.NewRequest(http.MethodGet, p, nil)
		req.Host = "127.0.0.1:8765"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Errorf("GET %s: got status %d, want 404 (bodyLen=%d)", p, rec.Code, rec.Body.Len())
		}
	}
}

func TestWindowsIslandCommandFiltersEnvAndPreservesIsolationKeys(t *testing.T) {
	t.Setenv("AGY_DART_ISLAND_DEMO", "1")
	t.Setenv("AGY_DART_ISLAND_DEMO_DUMP_DIR", `C:\Temp\dump`)
	t.Setenv("AGY_DART_ISLAND_SMOKE_EXIT_MS", "200")
	t.Setenv("AGY_DART_ISLAND_CONV_ID", "stale-conv")
	t.Setenv("AGY_DART_ISLAND_MUTEX_SUFFIX", "e2e-suffix")
	t.Setenv("AGY_DART_ISLAND_LOG_PATH", `C:\Temp\e2e.log`)
	t.Setenv("agy_dart_island_token", "stale-token")

	st := PopoutStatus{Theme: "light", Palette: "macaron", Lang: "en", AlwaysOnTop: true, ShowQuota: true, HostOnly: true}
	islandEnv := buildWindowsIslandEnv("http://127.0.0.1:43210", "fresh-token", st, PopoutRequest{}, 4242)
	cmd := windowsIslandCommand("agy-dart.exe", islandEnv)

	counts := map[string]int{}
	vals := map[string]string{}
	for _, kv := range cmd.Env {
		k, v, ok := strings.Cut(kv, "=")
		if !ok {
			continue
		}
		upper := strings.ToUpper(k)
		counts[upper]++
		vals[upper] = v
	}

	for _, stripped := range []string{
		"AGY_DART_ISLAND_DEMO",
		"AGY_DART_ISLAND_DEMO_DUMP_DIR",
		"AGY_DART_ISLAND_SMOKE_EXIT_MS",
		"AGY_DART_ISLAND_CONV_ID",
	} {
		if _, exists := vals[stripped]; exists {
			t.Errorf("expected %s to be stripped, got %q", stripped, vals[stripped])
		}
	}
	if vals["AGY_DART_ISLAND_MUTEX_SUFFIX"] != "e2e-suffix" {
		t.Errorf("expected AGY_DART_ISLAND_MUTEX_SUFFIX preserved, got %q", vals["AGY_DART_ISLAND_MUTEX_SUFFIX"])
	}
	if vals["AGY_DART_ISLAND_LOG_PATH"] != `C:\Temp\e2e.log` {
		t.Errorf("expected AGY_DART_ISLAND_LOG_PATH preserved, got %q", vals["AGY_DART_ISLAND_LOG_PATH"])
	}
	if counts["AGY_DART_ISLAND_TOKEN"] != 1 || vals["AGY_DART_ISLAND_TOKEN"] != "fresh-token" {
		t.Errorf("expected deduplicated fresh token, count=%d val=%q", counts["AGY_DART_ISLAND_TOKEN"], vals["AGY_DART_ISLAND_TOKEN"])
	}
}
