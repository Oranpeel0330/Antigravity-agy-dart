package installer

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/coexist"
	"agy-dart/internal/pathutil"
)

func TestInstallerDeploysShimAndSupportsUnifiedTopology(t *testing.T) {
	ctx := context.Background()
	env, srcBin := testEnvAndSourceBin(t)

	// Place sibling agy-dart-shim binary next to fake agy-dart binary.
	srcShim := filepath.Join(filepath.Dir(srcBin), shimBinaryFileName())
	if err := os.WriteFile(srcShim, []byte("fake-agy-dart-shim-binary"), 0o755); err != nil {
		t.Fatalf("write fake shim binary: %v", err)
	}

	// 1. Default split topology uses agy-dart-shim for MCP and agy-dart for hooks/sidecar.
	res, err := Install(ctx, env, Options{
		Targets:      []TargetName{TargetAgy},
		SourceBinary: srcBin,
	})
	if err != nil {
		t.Fatalf("Install agy with shim: %v", err)
	}
	installedShim := filepath.Join(res.PluginRoot, "bin", shimBinaryFileName())
	if _, err := os.Stat(installedShim); err != nil {
		t.Fatalf("expected installed shim binary %s: %v", installedShim, err)
	}
	mcpRaw, err := os.ReadFile(filepath.Join(res.PluginRoot, "mcp_config.json"))
	if err != nil {
		t.Fatalf("read mcp_config.json: %v", err)
	}
	var mcpDoc struct {
		MCPServers map[string]struct {
			Command string   `json:"command"`
			Args    []string `json:"args"`
		} `json:"mcpServers"`
	}
	if err := json.Unmarshal(mcpRaw, &mcpDoc); err != nil {
		t.Fatalf("unmarshal mcp_config.json: %v", err)
	}
	if normFileKey(pathutil.Abs(mcpDoc.MCPServers["fast"].Command)) != normFileKey(pathutil.Abs(installedShim)) ||
		normFileKey(pathutil.Abs(mcpDoc.MCPServers["context"].Command)) != normFileKey(pathutil.Abs(installedShim)) {
		t.Fatalf("expected mcp_config.json commands pointing to %s, got %+v", installedShim, mcpDoc.MCPServers)
	}

	// 2. Unified topology emits single "agy-dart" server using shim + "unified" and is detected by coexist.
	if _, err := Install(ctx, env, Options{
		Targets:      []TargetName{TargetAgy},
		SourceBinary: srcBin,
		MCPTopology:  "unified",
		ToolLoading:  ToolLoadingFastEager,
	}); err != nil {
		t.Fatalf("Install agy unified: %v", err)
	}
	mcpRaw, err = os.ReadFile(filepath.Join(res.PluginRoot, "mcp_config.json"))
	if err != nil {
		t.Fatalf("read unified mcp_config.json: %v", err)
	}
	mcpDoc.MCPServers = nil
	if err := json.Unmarshal(mcpRaw, &mcpDoc); err != nil {
		t.Fatalf("unmarshal unified mcp_config.json: %v", err)
	}
	uni, ok := mcpDoc.MCPServers["agy-dart"]
	if !ok || len(mcpDoc.MCPServers) != 1 {
		t.Fatalf("expected single 'agy-dart' server in unified mcp_config.json, got %+v", mcpDoc.MCPServers)
	}
	if normFileKey(pathutil.Abs(uni.Command)) != normFileKey(pathutil.Abs(installedShim)) {
		t.Fatalf("expected unified command %s, got %s", installedShim, uni.Command)
	}
	if !strings.Contains(strings.Join(uni.Args, " "), "unified") ||
		!strings.Contains(strings.Join(uni.Args, " "), "--schema-profile compact") {
		t.Fatalf("expected unified compact args, got %v", uni.Args)
	}
	mode, ok := coexist.DetectToolLoadingFromMCPConfigs([]string{filepath.Dir(res.PluginRoot)})
	if !ok || mode != "fast-eager" {
		t.Fatalf("coexist.DetectToolLoadingFromMCPConfigs unified = (%q, %v), want (fast-eager, true)", mode, ok)
	}

	// SetToolLoading preserves unified topology.
	if _, err := SetToolLoading(ctx, env, Options{
		ToolLoading:  ToolLoadingEager,
		SourceBinary: srcBin,
	}); err != nil {
		t.Fatalf("SetToolLoading eager on unified: %v", err)
	}
	mode, ok = coexist.DetectToolLoadingFromMCPConfigs([]string{filepath.Dir(res.PluginRoot)})
	if !ok || mode != "eager" {
		t.Fatalf("after SetToolLoading eager, detected (%q, %v), want (eager, true)", mode, ok)
	}

	// Uninstall removes both agy-dart and agy-dart-shim cleanly.
	if _, err := Uninstall(ctx, env, Options{
		Targets:      []TargetName{TargetAgy},
		SourceBinary: srcBin,
	}); err != nil {
		t.Fatalf("Uninstall agy with shim: %v", err)
	}
	if _, err := os.Stat(installedShim); !os.IsNotExist(err) {
		t.Fatalf("expected shim binary removed on uninstall, err=%v", err)
	}
}
