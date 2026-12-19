package coexist

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

const (
	SeverityHigh   = "high"
	SeverityMedium = "medium"

	KindDuplicateFastMCPAndSessionStart = "duplicate_fast_mcp_and_session_start"
	KindDuplicateContextGuard           = "duplicate_context_guard"
	KindDuplicateReadGuardHook          = "duplicate_read_guard_hook"

	maxMetadataBytes = 256 * 1024
)

type Warning struct {
	Plugin         string `json:"plugin"`
	Severity       string `json:"severity"`
	Kind           string `json:"kind"`
	Path           string `json:"path"`
	Reason         string `json:"reason"`
	Recommendation string `json:"recommendation"`
}

// ScanDirs inspects one or more Antigravity plugin root directories (read-only)
// and returns deduplicated coexistence warnings sorted by plugin name.
func ScanDirs(pluginsDirs ...string) []Warning {
	seenPaths := make(map[string]struct{})
	var warnings []Warning

	for _, rawDir := range pluginsDirs {
		dir := strings.TrimSpace(rawDir)
		if dir == "" {
			continue
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, ent := range entries {
			name := ent.Name()
			if strings.HasPrefix(name, ".") {
				continue
			}
			subDir := filepath.Join(dir, name)
			st, sErr := os.Stat(subDir)
			if sErr != nil || !st.IsDir() {
				continue
			}
			key := canonicalPathKey(subDir)
			if _, dup := seenPaths[key]; dup {
				continue
			}
			seenPaths[key] = struct{}{}

			if w, ok := inspectPluginDir(subDir, name); ok {
				warnings = append(warnings, w)
			}
		}
	}

	sort.Slice(warnings, func(i, j int) bool {
		if warnings[i].Plugin != warnings[j].Plugin {
			return warnings[i].Plugin < warnings[j].Plugin
		}
		if warnings[i].Kind != warnings[j].Kind {
			return warnings[i].Kind < warnings[j].Kind
		}
		return warnings[i].Path < warnings[j].Path
	})
	return warnings
}

func inspectPluginDir(subDir, dirName string) (Warning, bool) {
	dirLower := strings.ToLower(strings.TrimSpace(dirName))
	metaLower := readPluginMetaName(filepath.Join(subDir, "plugin.json"))

	hasName := func(target string) bool {
		return dirLower == target || metaLower == target
	}
	if hasName("agy-dart") {
		return Warning{}, false
	}

	displayName := metaLower
	if displayName == "" {
		displayName = dirLower
	}
	absPath, err := filepath.Abs(subDir)
	if err != nil {
		absPath = filepath.Clean(subDir)
	}

	switch {
	case hasName("agy-fast"):
		return Warning{
			Plugin:         displayName,
			Severity:       SeverityHigh,
			Kind:           KindDuplicateFastMCPAndSessionStart,
			Path:           absPath,
			Reason:         "Overlaps agy-dart with 4-5 duplicate eager MCP tools and a duplicate SessionStart snapshot (~2,200+ wasted tokens per step plus extra resident memory).",
			Recommendation: "Disable or remove agy-fast; agy-dart already includes its batch tools.",
		}, true

	case hasName("context-mode") || hasName("antigravity-plugin-context-mode"):
		return Warning{
			Plugin:         displayName,
			Severity:       SeverityHigh,
			Kind:           KindDuplicateContextGuard,
			Path:           absPath,
			Reason:         "Duplicates PreToolUse interception and FTS5 context MCP services alongside agy-dart.",
			Recommendation: "Choose either agy-dart or context-mode instead of running both together.",
		}, true

	case hasName("tokless"):
		if !hasPreToolUseHook(filepath.Join(subDir, "hooks.json")) {
			return Warning{}, false
		}
		return Warning{
			Plugin:         displayName,
			Severity:       SeverityMedium,
			Kind:           KindDuplicateReadGuardHook,
			Path:           absPath,
			Reason:         "hooks.json defines a PreToolUse hook (--with-guard), causing duplicate read_file PreToolUse interception alongside agy-dart.",
			Recommendation: "Switch tokless to CLI-only mode or disable --with-guard.",
		}, true

	default:
		return Warning{}, false
	}
}

func readPluginMetaName(path string) string {
	data, ok := readBoundedFile(path, maxMetadataBytes)
	if !ok {
		return ""
	}
	var doc struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return ""
	}
	return strings.ToLower(strings.TrimSpace(doc.Name))
}

func hasPreToolUseHook(hooksPath string) bool {
	data, ok := readBoundedFile(hooksPath, maxMetadataBytes)
	if !ok || len(bytes.TrimSpace(data)) == 0 {
		return false
	}
	var root any
	if err := json.Unmarshal(data, &root); err != nil {
		return false
	}
	return jsonHasNonEmptyKey(root, "PreToolUse")
}

func jsonHasNonEmptyKey(v any, key string) bool {
	switch cur := v.(type) {
	case map[string]any:
		for k, child := range cur {
			if k == key && isNonEmptyHookValue(child) {
				return true
			}
			if jsonHasNonEmptyKey(child, key) {
				return true
			}
		}
	case []any:
		for _, elem := range cur {
			if jsonHasNonEmptyKey(elem, key) {
				return true
			}
		}
	}
	return false
}

func isNonEmptyHookValue(v any) bool {
	switch cur := v.(type) {
	case []any:
		return len(cur) > 0
	case map[string]any:
		return len(cur) > 0
	case string:
		return strings.TrimSpace(cur) != ""
	case bool:
		return cur
	default:
		return false
	}
}

func readBoundedFile(path string, limit int64) ([]byte, bool) {
	f, err := os.Open(path)
	if err != nil {
		return nil, false
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() || st.Size() > limit {
		return nil, false
	}
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, false
	}
	return data, true
}

func canonicalPathKey(p string) string {
	abs, err := filepath.Abs(p)
	if err != nil {
		abs = filepath.Clean(p)
	}
	canonical := abs
	if real, err := filepath.EvalSymlinks(abs); err == nil && real != "" {
		canonical = real
	}
	if runtime.GOOS == "windows" {
		return strings.ToLower(canonical)
	}
	return canonical
}
