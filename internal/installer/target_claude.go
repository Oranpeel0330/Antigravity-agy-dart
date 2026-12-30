package installer

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	agydart "agy-dart"
	"agy-dart/internal/pathutil"
)

type claudeTarget struct{}

func (claudeTarget) Name() TargetName { return TargetClaude }

func (claudeTarget) Detect(l Layout) bool {
	for _, p := range []string{".claude", ".claude.json"} {
		if _, err := os.Stat(filepath.Join(string(l.Home), p)); err == nil {
			return true
		}
	}
	return false
}

func (claudeTarget) Precondition(l Layout, _ Options, readFile func(pathutil.Abs) ([]byte, error)) error {
	if readFile == nil {
		readFile = readFileSafe
	}
	for _, rel := range []string{".claude.json", filepath.Join(".claude", "settings.json")} {
		p := pathutil.Abs(filepath.Join(string(l.Home), rel))
		raw, err := readFile(p)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return err
		}
		if len(bytes.TrimSpace(raw)) == 0 {
			continue
		}
		var obj map[string]any
		if err := json.Unmarshal(raw, &obj); err != nil || obj == nil {
			return fmt.Errorf("expected a JSON configuration object in %s", p)
		}
	}
	return nil
}

func claudeRuntimeBin(l Layout) string {
	if l.Bin != "" {
		return string(l.Bin)
	}
	return filepath.Join(string(l.Runtime), "bin", binaryFileName())
}

func runtimeShimBin(l Layout) pathutil.Abs {
	if l.ShimBin != "" {
		return l.ShimBin
	}
	return pathutil.Abs(filepath.Join(string(l.Runtime), "bin", shimBinaryFileName()))
}

func (claudeTarget) Desired(l Layout, o Options) []Artifact {
	binPath := pathutil.Abs(claudeRuntimeBin(l))
	shimSrc := resolveSourceShimBinary(o)
	shimBinPath := runtimeShimBin(l)
	mcpBinStr := string(binPath)
	if shimSrc != "" {
		mcpBinStr = string(shimBinPath)
	}
	out := []Artifact{
		Binary{Dst: binPath, SrcPath: o.SourceBinary},
	}
	if shimSrc != "" {
		out = append(out, Binary{Dst: shimBinPath, SrcPath: shimSrc})
	}
	out = append(out, Tree{
		Dst:       pathutil.Abs(filepath.Join(string(l.Home), ".claude", "skills", "agy-dart")),
		Src:       agydart.Bundle(),
		SrcPrefix: "skills/agy-dart",
	})
	for _, e := range claudeEntriesWithMCP(l, string(binPath), mcpBinStr, false) {
		out = append(out, e)
	}
	return out
}

func claudeEntries(l Layout, exe string, node bool) []JSONEntry {
	return claudeEntriesWithMCP(l, exe, exe, node)
}

func claudeEntriesWithMCP(l Layout, exe, mcpExe string, node bool) []JSONEntry {
	settings := pathutil.Abs(filepath.Join(string(l.Home), ".claude", "settings.json"))
	hook := func(name, matcher, event string) JSONEntry {
		cmd := hookCommandString(exe, event)
		if node {
			cmd = quoteShellArg(exe) + " " + quoteShellArg(filepath.Join(string(l.Runtime), "hooks", event+".mjs"))
		}
		item := map[string]any{"matcher": matcher, "hooks": []any{map[string]any{"type": "command", "command": cmd}}}
		return JSONEntry{Path: settings, Pointer: []string{"hooks", name}, IsArray: true, ArrayItems: []any{item}}
	}
	server := func(name, script string) map[string]any {
		args := []string{"mcp", name}
		cmdExe := mcpExe
		if node {
			args = []string{filepath.Join(string(l.Runtime), script)}
			cmdExe = exe
		}
		return map[string]any{"command": cmdExe, "args": args}
	}
	return []JSONEntry{
		{Path: pathutil.Abs(filepath.Join(string(l.Home), ".claude.json")), Pointer: []string{"mcpServers"},
			Value: map[string]any{"agy-dart_fast": server("fast", "fast/mcp-server.mjs"), "agy-dart_context": server("context", "context/server.js")}},
		hook("PreToolUse", "Read|Bash", "pre-tool-use"),
		hook("PostToolUse", "Read", "post-tool-use"),
		hook("PostToolUseFailure", "Read", "post-tool-use"),
	}
}
