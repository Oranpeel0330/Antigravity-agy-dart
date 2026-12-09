package ignore

import (
	"bytes"
	"os"
	"path"
	"path/filepath"
	"strings"
)

const MaxFileBytes = 2 * 1024 * 1024

var DefaultPrunedDirs = map[string]bool{
	".git":         true,
	".hg":          true,
	".svn":         true,
	"node_modules": true,
	".worktrees":   true,
	"dist":         true,
	"build":        true,
	"out":          true,
	"target":       true,
	"coverage":     true,
	"__pycache__":  true,
	".venv":        true,
	"venv":         true,
	".next":        true,
	".nuxt":        true,
	".svelte-kit":  true,
	".cache":       true,
	".turbo":       true,
}

type rule struct {
	negated  bool
	dirOnly  bool
	anchored bool
	hasSlash bool
	pattern  string
}

type Matcher struct {
	rules []rule
}

func LoadForRoot(root string) *Matcher {
	m := &Matcher{}
	for _, name := range []string{".gitignore", ".antigravityignore"} {
		p := filepath.Join(root, name)
		data, err := os.ReadFile(p)
		if err != nil || len(data) == 0 || len(data) > 256*1024 {
			continue
		}
		m.parseLines(string(data))
	}
	return m
}

func (m *Matcher) parseLines(content string) {
	for _, raw := range strings.Split(content, "\n") {
		line := strings.TrimRight(raw, "\r")
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		r := rule{}
		if strings.HasPrefix(trimmed, "!") {
			r.negated = true
			trimmed = trimmed[1:]
		}
		if strings.HasSuffix(trimmed, "/") {
			r.dirOnly = true
			trimmed = strings.TrimSuffix(trimmed, "/")
		}
		if strings.HasPrefix(trimmed, "/") {
			r.anchored = true
			trimmed = strings.TrimPrefix(trimmed, "/")
		}
		if trimmed == "" {
			continue
		}
		r.hasSlash = strings.Contains(trimmed, "/")
		r.pattern = trimmed
		m.rules = append(m.rules, r)
	}
}

func (m *Matcher) IsIgnored(relPosix string, isDir bool) bool {
	if m == nil || len(m.rules) == 0 {
		return false
	}
	relPosix = strings.TrimPrefix(relPosix, "/")
	base := path.Base(relPosix)
	ignored := false
	for _, r := range m.rules {
		if r.dirOnly && !isDir {
			// Also ignore files inside an ignored directory prefix.
			if matchPrefixDir(relPosix, r.pattern, r.anchored) {
				ignored = !r.negated
			}
			continue
		}
		if matchRule(relPosix, base, r) {
			ignored = !r.negated
		}
	}
	return ignored
}

func matchPrefixDir(relPosix, pat string, anchored bool) bool {
	parts := strings.Split(relPosix, "/")
	for i := 0; i < len(parts)-1; i++ {
		if anchored && i > 0 {
			break
		}
		if GlobMatch(pat, parts[i]) {
			return true
		}
		prefix := strings.Join(parts[:i+1], "/")
		if GlobMatch(pat, prefix) {
			return true
		}
	}
	return false
}

func matchRule(relPosix, base string, r rule) bool {
	if r.anchored {
		return GlobMatch(r.pattern, relPosix)
	}
	if r.hasSlash {
		if GlobMatch(r.pattern, relPosix) {
			return true
		}
		if strings.HasPrefix(r.pattern, "**/") {
			return GlobMatch(strings.TrimPrefix(r.pattern, "**/"), relPosix)
		}
		return GlobMatch("**/"+r.pattern, relPosix)
	}
	return GlobMatch(r.pattern, base)
}

// GlobMatch implements linear-time glob matching supporting *, ?, and ** across POSIX paths.
func GlobMatch(pattern, target string) bool {
	return globMatchSegs(strings.Split(pattern, "/"), strings.Split(target, "/"))
}

func globMatchSegs(pats, segs []string) bool {
	pi, si := 0, 0
	starPi, starSi := -1, -1
	for si < len(segs) {
		if pi < len(pats) && pats[pi] == "**" {
			starPi = pi
			starSi = si
			pi++
			continue
		}
		if pi < len(pats) && matchWildcard(pats[pi], segs[si]) {
			pi++
			si++
			continue
		}
		if starPi >= 0 {
			pi = starPi + 1
			starSi++
			si = starSi
			continue
		}
		return false
	}
	for pi < len(pats) && pats[pi] == "**" {
		pi++
	}
	return pi == len(pats)
}

func matchWildcard(pat, s string) bool {
	pi, si := 0, 0
	starPi, starSi := -1, -1
	for si < len(s) {
		if pi < len(pat) && (pat[pi] == '?' || pat[pi] == s[si]) {
			pi++
			si++
			continue
		}
		if pi < len(pat) && pat[pi] == '*' {
			starPi = pi
			starSi = si
			pi++
			continue
		}
		if starPi >= 0 {
			pi = starPi + 1
			starSi++
			si = starSi
			continue
		}
		return false
	}
	for pi < len(pat) && pat[pi] == '*' {
		pi++
	}
	return pi == len(pat)
}

// IsLikelyBinary mirrors fast/mcp-server.mjs binary detection (NUL byte or >30% control bytes in first 8 KiB).
func IsLikelyBinary(buf []byte) bool {
	n := len(buf)
	if n == 0 {
		return false
	}
	if n > 8192 {
		n = 8192
	}
	head := buf[:n]
	if bytes.IndexByte(head, 0) >= 0 {
		return true
	}
	ctrl := 0
	for _, b := range head {
		if b < 0x20 && b != '\t' && b != '\n' && b != '\r' && b != '\f' {
			ctrl++
		}
	}
	return ctrl*10 > n*3
}

var safeDotenvSuffixes = []string{".example", ".sample", ".template", ".schema", ".dist", ".defaults"}

// IsSensitivePath matches common credential/secret file paths (aligned with context/lib/security.js).
func IsSensitivePath(relPosix string) bool {
	low := strings.ToLower(strings.ReplaceAll(relPosix, "\\", "/"))
	base := path.Base(low)
	if base == ".env" || strings.HasPrefix(base, ".env.") || base == ".envrc" {
		for _, suf := range safeDotenvSuffixes {
			if strings.HasSuffix(base, suf) {
				return false
			}
		}
		return true
	}
	for _, ext := range []string{".pem", ".key", ".p12", ".pfx", ".jks", ".kdbx"} {
		if strings.HasSuffix(base, ext) {
			return true
		}
	}
	switch base {
	case "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa", ".npmrc", ".pypirc", ".netrc", "credentials.json", "service-account.json":
		return true
	}
	return false
}

var fileTypeExts = map[string][]string{
	"js":   {".js", ".mjs", ".cjs", ".jsx"},
	"ts":   {".ts", ".tsx", ".mts", ".cts"},
	"go":   {".go"},
	"py":   {".py", ".pyi"},
	"rust": {".rs"},
	"rs":   {".rs"},
	"md":   {".md", ".mdx"},
	"json": {".json", ".jsonc"},
	"yaml": {".yaml", ".yml"},
	"yml":  {".yaml", ".yml"},
	"sh":   {".sh", ".bash", ".zsh"},
	"ps1":  {".ps1", ".psm1"},
	"c":    {".c", ".h"},
	"cpp":  {".cpp", ".cc", ".cxx", ".hpp", ".hh", ".h"},
	"java": {".java"},
	"html": {".html", ".htm"},
	"css":  {".css", ".scss", ".less"},
	"sql":  {".sql"},
}

func MatchesFileType(relPosix, fileType string) bool {
	if fileType == "" {
		return true
	}
	ft := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(fileType), "."))
	ext := strings.ToLower(path.Ext(relPosix))
	if list, ok := fileTypeExts[ft]; ok {
		for _, e := range list {
			if ext == e {
				return true
			}
		}
		return false
	}
	return ext == "."+ft
}
