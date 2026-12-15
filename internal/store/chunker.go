package store

import (
	"encoding/json"
	"fmt"
	"path"
	"regexp"
	"strings"
	"unicode"
)

type contentFormat string

const (
	fmtMarkdown contentFormat = "markdown"
	fmtGo       contentFormat = "go"
	fmtJSTS     contentFormat = "jsts"
	fmtPython   contentFormat = "python"
	fmtBrace    contentFormat = "brace"
	fmtRuby     contentFormat = "ruby"
	fmtShell    contentFormat = "shell"
	fmtSQL      contentFormat = "sql"
	fmtJSON     contentFormat = "json"
	fmtJSONL    contentFormat = "jsonl"
	fmtYAML     contentFormat = "yaml"
	fmtTOMLINI  contentFormat = "toml_ini"
	fmtHTMLXML  contentFormat = "html_xml"
	fmtCSS      contentFormat = "css"
	fmtLog      contentFormat = "log"
	fmtDiff     contentFormat = "diff"
	fmtProse    contentFormat = "prose"
)

var (
	nonMDExtMap = map[string]contentFormat{
		".py": fmtPython, ".pyw": fmtPython, ".pyi": fmtPython,
		".js": fmtJSTS, ".mjs": fmtJSTS, ".cjs": fmtJSTS, ".jsx": fmtJSTS,
		".ts": fmtJSTS, ".tsx": fmtJSTS, ".mts": fmtJSTS, ".cts": fmtJSTS,
		".go": fmtGo,
		".c":  fmtBrace, ".cc": fmtBrace, ".cpp": fmtBrace, ".cxx": fmtBrace,
		".h": fmtBrace, ".hh": fmtBrace, ".hpp": fmtBrace, ".hxx": fmtBrace,
		".java": fmtBrace, ".cs": fmtBrace, ".rs": fmtBrace,
		".kt": fmtBrace, ".kts": fmtBrace, ".swift": fmtBrace,
		".dart": fmtBrace, ".php": fmtBrace, ".phtml": fmtBrace, ".scala": fmtBrace,
		".rb": fmtRuby, ".rake": fmtRuby, ".pl": fmtRuby, ".pm": fmtRuby, ".r": fmtRuby,
		".sh": fmtShell, ".bash": fmtShell, ".zsh": fmtShell, ".ksh": fmtShell, ".fish": fmtShell,
		".ps1": fmtShell, ".psm1": fmtShell, ".psd1": fmtShell, ".bat": fmtShell, ".cmd": fmtShell,
		".sql":  fmtSQL,
		".json": fmtJSON, ".jsonc": fmtJSON, ".jsonl": fmtJSONL,
		".yaml": fmtYAML, ".yml": fmtYAML,
		".toml": fmtTOMLINI, ".ini": fmtTOMLINI, ".env": fmtTOMLINI,
		".properties": fmtTOMLINI, ".conf": fmtTOMLINI, ".cfg": fmtTOMLINI,
		".html": fmtHTMLXML, ".htm": fmtHTMLXML, ".xhtml": fmtHTMLXML,
		".xml": fmtHTMLXML, ".svg": fmtHTMLXML, ".xaml": fmtHTMLXML,
		".plist": fmtHTMLXML, ".vue": fmtHTMLXML, ".svelte": fmtHTMLXML,
		".css": fmtCSS, ".scss": fmtCSS, ".less": fmtCSS, ".sass": fmtCSS,
		".log": fmtLog, ".trace": fmtLog, ".out": fmtLog, ".err": fmtLog,
		".diff": fmtDiff, ".patch": fmtDiff,
		".txt": fmtProse, ".rst": fmtProse, ".text": fmtProse, ".csv": fmtProse, ".tsv": fmtProse,
	}

	nonMDBaseMap = map[string]contentFormat{
		"dockerfile":         fmtShell,
		"makefile":           fmtShell,
		"gnumakefile":        fmtShell,
		"justfile":           fmtShell,
		"procfile":           fmtShell,
		"jenkinsfile":        fmtBrace,
		"vagrantfile":        fmtRuby,
		"gemfile":            fmtRuby,
		"rakefile":           fmtRuby,
		".gitignore":         fmtProse,
		".ignore":            fmtProse,
		".rgignore":          fmtProse,
		".antigravityignore": fmtProse,
		".env":               fmtTOMLINI,
		".bashrc":            fmtShell,
		".zshrc":             fmtShell,
	}

	mdLinkSignalRE      = regexp.MustCompile(`\[[^\]]+\]\([^)]+\)`)
	mdListSignalRE      = regexp.MustCompile(`^(?:[-*+]|\d+\.)\s+\S`)
	mdTableSignalRE     = regexp.MustCompile(`^\|.+\|.+\|`)
	mdBlockquoteRE      = regexp.MustCompile(`^>\s+\S`)
	mdHRRE              = regexp.MustCompile(`^(?:---+|\*\*\*+|___+)\s*$`)
	codeHintLineRE      = regexp.MustCompile(`^(?:import\s+|from\s+\S+\s+import\s+|def\s+|async\s+def\s+|class\s+|package\s+|func\s+|const\s+|let\s+|var\s+|export\s+|function\s+|use\s+strict\b|library\(|require\(|FROM\s+|RUN\s+|COPY\s+|ADD\s+|WORKDIR\s+|ENV\s+|CMD\s+|ENTRYPOINT\s+|export\s+[A-Za-z_]|set\s+-[euxo]|alias\s+|elif\b|fi$|done$|esac$)`)
	tomlIniHeaderRE     = regexp.MustCompile(`^\[\[?[A-Za-z0-9_.\-"]+\]\]?\s*(?:#.*)?$`)
	yamlKVLineRE        = regexp.MustCompile(`^[a-z0-9_.-]+:\s+\S`)
	codeAssignLineRE    = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_.]*\s*=\s*\S`)
	envAssignLineRE     = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)
	makefileTargetRE    = regexp.MustCompile(`^[A-Za-z0-9_./-]+:(?:\s|$)`)
	logEntryStartRE     = regexp.MustCompile(`(?i)^(?:\[?\d{4}[-/.]\d{2}[-/.]\d{2}|\[?\d{1,2}:\d{2}:\d{2}|\[?(?:INFO|WARN|WARNING|ERROR|FATAL|DEBUG|TRACE|CRITICAL|SEVERE|NOTICE)\]?[:\s]|[A-Z][a-z]{2}\s+\d+\s+\d{2}:\d{2}:\d{2})`)
	pyDefRE             = regexp.MustCompile(`^(?:async\s+)?def\s+([A-Za-z0-9_]+)\b`)
	pyClassRE           = regexp.MustCompile(`^class\s+([A-Za-z0-9_]+)\b`)
	goFuncRE            = regexp.MustCompile(`^func\s+(?:\([^)]*?([A-Za-z0-9_*]+)\)\s+)?([A-Za-z0-9_]+)\s*(?:\[|\()`)
	goTypeRE            = regexp.MustCompile(`^type\s+([A-Za-z0-9_]+)\b`)
	goConstVarRE        = regexp.MustCompile(`^(const|var)\s*(?:\(|([A-Za-z0-9_]+))`)
	jsExportFnRE        = regexp.MustCompile(`^(?:export\s+)?(?:default\s+)?(?:async\s+)?function(?:\s*\*)?\s*([A-Za-z0-9_$]+)?\s*\(`)
	jsArrowFnRE         = regexp.MustCompile(`^(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>`)
	jsClassOrIfaceRE    = regexp.MustCompile(`^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(class|interface|type|enum)\s+([A-Za-z0-9_$]+)`)
	braceNSRE           = regexp.MustCompile(`^(?:namespace|module|package)\s+([A-Za-z0-9_.:]+)`)
	braceTypeRE         = regexp.MustCompile(`^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:(?:public|private|protected|internal|static|final|sealed|open|data|pub(?:\([^)]*\))?)\s+)*(class|interface|struct|enum|trait|impl|protocol|mixin|extension|object)\s+([A-Za-z0-9_$<>:]+)`)
	rustFnRE            = regexp.MustCompile(`^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z0-9_]+)`)
	kotlinFunRE         = regexp.MustCompile(`^(?:(?:public|private|protected|internal|override|suspend|inline)\s+)*fun\s+(?:<[^>]+>\s*)?([A-Za-z0-9_]+)`)
	swiftFuncRE         = regexp.MustCompile(`^(?:(?:public|private|internal|fileprivate|open|override|static|class|mutating)\s+)*func\s+([A-Za-z0-9_]+)`)
	phpFnRE             = regexp.MustCompile(`^(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?\s*([A-Za-z0-9_]+)`)
	scalaDefRE          = regexp.MustCompile(`^(?:(?:private|protected|override|final|implicit)\s+)*def\s+([A-Za-z0-9_]+)`)
	genericMethodRE     = regexp.MustCompile(`^(?:[A-Za-z0-9_<>\[\]*&:,.\s]+\s+)?([A-Za-z_][A-Za-z0-9_$]*)\s*\(`)
	shellFnRE           = regexp.MustCompile(`^(?:function\s+)?([A-Za-z0-9_:-]+)\s*\(\s*\)\s*\{?`)
	shellFnKwRE         = regexp.MustCompile(`^(?:function|filter|workflow)\s+([A-Za-z0-9_:-]+)`)
	dockerfileStageRE   = regexp.MustCompile(`(?i)^FROM\s+(\S+)(?:\s+AS\s+(\S+))?`)
	rubyClassModRE      = regexp.MustCompile(`^(?:class|module)\s+([A-Za-z0-9_:]+)`)
	rubyDefRE           = regexp.MustCompile(`^(?:def|sub)\s+([A-Za-z0-9_.?!]+)`)
	sqlStmtRE           = regexp.MustCompile(`(?i)^(CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|PROCEDURE|FUNCTION|INDEX|TRIGGER)|SELECT|INSERT|UPDATE|DELETE|ALTER|DROP|WITH)\b(?:\s+(?:INTO|FROM|TABLE|VIEW|INDEX|IF\s+NOT\s+EXISTS|IF\s+EXISTS)?\s*([A-Za-z0-9_."]+))?`)
	yamlTopKeyRE        = regexp.MustCompile(`^([A-Za-z0-9_.-]+):\s*(.*)$`)
	tomlSectionHeaderRE = regexp.MustCompile(`^\[\[?([^\]]+)\]\]?`)
	htmlOpenTagRE       = regexp.MustCompile(`(?i)^<(section|article|header|footer|main|nav|aside|table|form|script|style|div|template|component)\b`)
	htmlCloseTagRE      = regexp.MustCompile(`(?i)</(?:section|article|main|table|form|script|style|template)>`)
)

var braceControlKeywords = map[string]bool{
	"if": true, "else": true, "for": true, "while": true, "switch": true,
	"catch": true, "using": true, "lock": true, "fixed": true, "typeof": true,
	"sizeof": true, "new": true, "return": true, "throw": true, "when": true,
	"match": true, "synchronized": true,
}

func extractLabelExtAndBase(label string) (ext string, base string) {
	trimmed := strings.TrimSpace(label)
	if trimmed == "" {
		return "", ""
	}
	// Handle "foo :: bar" or URL query/fragment
	if idx := strings.IndexAny(trimmed, "?#"); idx > 0 && strings.Contains(trimmed[:idx], "://") {
		trimmed = trimmed[:idx]
	}
	trimmed = strings.ReplaceAll(trimmed, `\`, `/`)
	base = strings.ToLower(path.Base(trimmed))
	ext = strings.ToLower(path.Ext(base))
	return ext, base
}

func parseMarkdownFence(line string) (marker, rest string, ok bool) {
	if len(line) == 0 || len(line) > 1024 {
		return "", "", false
	}
	i := 0
	for i < len(line) {
		c := line[i]
		if c == ' ' || c == '\t' || c == '\r' || c == '\f' || c == '\v' {
			i++
			continue
		}
		break
	}
	if i >= len(line) || (line[i] != '`' && line[i] != '~') {
		return "", "", false
	}
	ch := line[i]
	j := i
	for j < len(line) && line[j] == ch {
		j++
	}
	if j-i < 3 {
		return "", "", false
	}
	return line[i:j], line[j:], true
}

func isMarkdownContent(text, label string) bool {
	ext, base := extractLabelExtAndBase(label)
	if mdExtRE.MatchString(ext) {
		return true
	}
	if _, ok := nonMDExtMap[ext]; ok {
		return false
	}
	if _, ok := nonMDBaseMap[base]; ok {
		return false
	}
	if strings.HasPrefix(base, "dockerfile.") || strings.HasPrefix(base, "makefile.") {
		return false
	}

	normalized := strings.TrimPrefix(strings.ReplaceAll(text, "\r\n", "\n"), "\xef\xbb\xbf")
	lines := strings.Split(normalized, "\n")
	return isMarkdownLines(lines)
}

func isMarkdownContentWithLines(lines []string, label string) bool {
	ext, base := extractLabelExtAndBase(label)
	if mdExtRE.MatchString(ext) {
		return true
	}
	if _, ok := nonMDExtMap[ext]; ok {
		return false
	}
	if _, ok := nonMDBaseMap[base]; ok {
		return false
	}
	if strings.HasPrefix(base, "dockerfile.") || strings.HasPrefix(base, "makefile.") {
		return false
	}
	return isMarkdownLines(lines)
}

func isMarkdownLines(lines []string) bool {
	if len(lines) == 0 {
		return false
	}
	lineAt := func(idx int) string {
		if idx == 0 {
			return strings.TrimPrefix(lines[0], "\xef\xbb\xbf")
		}
		return lines[idx]
	}

	// Skip leading empty lines to inspect first non-empty line for shebang.
	firstNonEmpty := -1
	for i := range lines {
		if strings.TrimSpace(lineAt(i)) != "" {
			firstNonEmpty = i
			break
		}
	}
	if firstNonEmpty < 0 {
		return false
	}
	if strings.HasPrefix(strings.TrimSpace(lineAt(firstNonEmpty)), "#!") {
		return false
	}

	// Allow optional YAML frontmatter at top of markdown document.
	startIdx := 0
	if strings.TrimSpace(lineAt(firstNonEmpty)) == "---" {
		for j := firstNonEmpty + 1; j < len(lines) && j < firstNonEmpty+40; j++ {
			if strings.TrimSpace(lineAt(j)) == "---" {
				startIdx = j + 1
				break
			}
		}
	}

	inFence := false
	hasCompleteFence := false
	var fenceChar byte
	fenceLen := 0
	headings := 0
	mdSignals := 0
	kvSignals := 0
	hasTabRecipe := false
	hasYamlHeader := false

	for i := startIdx; i < len(lines); i++ {
		line := lineAt(i)
		if marker, rest, ok := parseMarkdownFence(line); ok {
			if !inFence {
				if marker[0] == '~' || !strings.Contains(rest, "`") {
					inFence = true
					fenceChar = marker[0]
					fenceLen = len(marker)
					mdSignals++
					continue
				}
			} else if marker[0] == fenceChar && len(marker) >= fenceLen && strings.TrimSpace(rest) == "" {
				inFence = false
				hasCompleteFence = true
				fenceChar = 0
				fenceLen = 0
				continue
			}
		}
		if inFence {
			continue
		}

		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}

		if _, _, ok := parseMarkdownHeading(line); ok {
			headings++
			continue
		}

		if mdLinkSignalRE.MatchString(trimmed) {
			mdSignals++
		}
		if mdListSignalRE.MatchString(trimmed) {
			mdSignals++
		}
		if mdTableSignalRE.MatchString(trimmed) || mdBlockquoteRE.MatchString(trimmed) || mdHRRE.MatchString(trimmed) {
			mdSignals++
		}

		if codeHintLineRE.MatchString(trimmed) {
			return false
		}
		if tomlIniHeaderRE.MatchString(trimmed) {
			return false
		}
		if envAssignLineRE.MatchString(trimmed) && !strings.Contains(trimmed, "://") {
			return false
		}
		if codeAssignLineRE.MatchString(trimmed) && !strings.Contains(trimmed, "://") {
			kvSignals++
		}
		if strings.HasPrefix(line, "\t") && len(trimmed) > 0 {
			hasTabRecipe = true
		}
		if makefileTargetRE.MatchString(trimmed) {
			hasYamlHeader = true
		}
		if yamlKVLineRE.MatchString(trimmed) && !strings.HasPrefix(trimmed, "http:") && !strings.HasPrefix(trimmed, "https:") {
			if strings.HasPrefix(line, "  ") || strings.HasSuffix(trimmed, ":") {
				return false
			}
			kvSignals++
		}
		if strings.HasSuffix(trimmed, "{") || strings.HasSuffix(trimmed, ";") {
			return false
		}
		if strings.Contains(trimmed, "<-") && !strings.Contains(trimmed, "-->") {
			return false
		}
		if kvSignals >= 2 || (hasTabRecipe && hasYamlHeader) {
			return false
		}
	}

	if hasTabRecipe && hasYamlHeader {
		return false
	}
	if kvSignals >= 2 {
		return false
	}
	if headings >= 2 {
		return true
	}
	if headings >= 1 && (hasCompleteFence || mdSignals >= 2) {
		return true
	}
	return false
}

func detectContentFormat(text string, lines []string, label string, isMarkdown *bool) contentFormat {
	if isMarkdown != nil {
		if *isMarkdown {
			return fmtMarkdown
		}
	} else if isMarkdownContentWithLines(lines, label) {
		return fmtMarkdown
	}

	ext, base := extractLabelExtAndBase(label)
	if f, ok := nonMDExtMap[ext]; ok {
		return f
	}
	if f, ok := nonMDBaseMap[base]; ok {
		return f
	}
	if strings.HasPrefix(base, "dockerfile.") || strings.HasPrefix(base, "makefile.") {
		return fmtShell
	}

	// Content-based heuristics when label gives no extension.
	head := text
	if len(head) > 2048 {
		head = head[:2048]
	}
	trimmedHead := strings.TrimSpace(strings.TrimPrefix(head, "\xef\xbb\xbf"))
	if trimmedHead == "" {
		return fmtProse
	}

	firstLine := trimmedHead
	if nl := strings.IndexByte(firstLine, '\n'); nl >= 0 {
		firstLine = firstLine[:nl]
	}
	if strings.HasPrefix(firstLine, "#!") {
		fl := strings.ToLower(firstLine)
		switch {
		case strings.Contains(fl, "python"):
			return fmtPython
		case strings.Contains(fl, "node"), strings.Contains(fl, "deno"), strings.Contains(fl, "bun"):
			return fmtJSTS
		case strings.Contains(fl, "ruby"), strings.Contains(fl, "perl"):
			return fmtRuby
		default:
			return fmtShell
		}
	}
	if strings.HasPrefix(trimmedHead, "diff --git ") || strings.HasPrefix(trimmedHead, "--- a/") {
		return fmtDiff
	}
	if strings.HasPrefix(strings.ToLower(trimmedHead), "<!doctype html") ||
		strings.HasPrefix(strings.ToLower(trimmedHead), "<html") ||
		strings.HasPrefix(strings.ToLower(trimmedHead), "<?xml") {
		return fmtHTMLXML
	}
	if logEntryStartRE.MatchString(trimmedHead) {
		return fmtLog
	}
	if strings.HasPrefix(trimmedHead, "{") || strings.HasPrefix(trimmedHead, "[") {
		if json.Valid([]byte(strings.TrimSpace(text))) {
			return fmtJSON
		}
	}
	return fmtProse
}

func chunkSemantic(text string, maxBytes int, label string, isMarkdown *bool) []Chunk {
	if text == "" {
		return nil
	}
	if maxBytes <= 0 {
		maxBytes = MaxChunkBytes
	}
	normalized := strings.ReplaceAll(text, "\r\n", "\n")
	lines := strings.Split(normalized, "\n")
	format := detectContentFormat(normalized, lines, label, isMarkdown)

	var raw []Chunk
	switch format {
	case fmtMarkdown:
		raw = chunkMarkdownLines(lines, maxBytes)
	case fmtGo:
		raw = chunkGoLines(lines, maxBytes)
	case fmtJSTS:
		raw = chunkJSTSLines(lines, maxBytes)
	case fmtPython:
		raw = chunkPythonLines(lines, maxBytes)
	case fmtBrace:
		raw = chunkBraceLines(lines, maxBytes)
	case fmtRuby:
		raw = chunkRubyLines(lines, maxBytes)
	case fmtShell:
		raw = chunkShellLines(lines, maxBytes)
	case fmtSQL:
		raw = chunkSQLLines(lines, maxBytes)
	case fmtJSON:
		raw = chunkJSONContent(normalized, lines, maxBytes)
	case fmtJSONL:
		raw = chunkJSONLLines(lines, maxBytes)
	case fmtYAML:
		raw = chunkYAMLLines(lines, maxBytes)
	case fmtTOMLINI:
		raw = chunkTOMLINILines(lines, maxBytes)
	case fmtHTMLXML:
		raw = chunkHTMLXMLLines(lines, maxBytes)
	case fmtCSS:
		raw = chunkCSSLines(lines, maxBytes)
	case fmtLog:
		raw = chunkLogLines(lines, maxBytes)
	case fmtDiff:
		raw = chunkDiffLines(lines, maxBytes)
	default:
		raw = chunkProseLines(lines, maxBytes)
	}

	return finalizeSemanticChunks(raw, maxBytes, label)
}

func finalizeSemanticChunks(raw []Chunk, maxBytes int, label string) []Chunk {
	out := make([]Chunk, 0, len(raw))
	for _, ch := range raw {
		body := strings.TrimRight(ch.Body, " \t\r\n")
		if body == "" {
			continue
		}
		startLine := ch.StartLine
		if startLine < 1 {
			startLine = 1
		}
		endLine := ch.EndLine
		if endLine < startLine {
			endLine = startLine + strings.Count(body, "\n")
		}

		if len(body) <= maxBytes {
			out = append(out, makeFinalChunk(len(out), label, ch.Scope, body, startLine, endLine))
			continue
		}

		// Subdivide oversized chunk on line boundaries while keeping accurate line numbers.
		subLines := strings.Split(body, "\n")
		var cur []string
		curBytes := 0
		curStart := startLine
		part := 1
		for idx, line := range subLines {
			lineNum := startLine + idx
			lineBytes := len(line) + 1
			if lineBytes > maxBytes {
				if len(cur) > 0 {
					scope := annotatePart(ch.Scope, part)
					out = append(out, makeFinalChunk(len(out), label, scope, strings.Join(cur, "\n"), curStart, curStart+len(cur)-1))
					cur = nil
					curBytes = 0
					part++
				}
				for _, seg := range splitOversizedLine(line, maxBytes) {
					scope := annotatePart(ch.Scope, part)
					out = append(out, makeFinalChunk(len(out), label, scope, seg, lineNum, lineNum))
					part++
				}
				curStart = lineNum + 1
				continue
			}
			if curBytes+lineBytes > maxBytes && len(cur) > 0 {
				scope := annotatePart(ch.Scope, part)
				out = append(out, makeFinalChunk(len(out), label, scope, strings.Join(cur, "\n"), curStart, curStart+len(cur)-1))
				curStart = lineNum
				cur = []string{line}
				curBytes = lineBytes
				part++
			} else {
				if len(cur) == 0 {
					curStart = lineNum
				}
				cur = append(cur, line)
				curBytes += lineBytes
			}
		}
		if len(cur) > 0 {
			scope := ch.Scope
			if part > 1 {
				scope = annotatePart(ch.Scope, part)
			}
			out = append(out, makeFinalChunk(len(out), label, scope, strings.Join(cur, "\n"), curStart, curStart+len(cur)-1))
		}
	}
	return out
}

func annotatePart(scope string, part int) string {
	if scope == "" {
		return fmt.Sprintf("part %d", part)
	}
	return fmt.Sprintf("%s [part %d]", scope, part)
}

func makeFinalChunk(ord int, label, scope, body string, startLine, endLine int) Chunk {
	title := label
	switch {
	case label != "" && scope != "" && scope != label:
		title = label + " :: " + scope
	case scope != "":
		title = scope
	case label == "":
		title = "untitled"
	}
	return Chunk{
		Ord:       ord,
		Title:     title,
		Body:      body,
		StartLine: startLine,
		EndLine:   endLine,
		Scope:     scope,
	}
}

func chunkMarkdownLines(lines []string, maxBytes int) []Chunk {
	type heading struct {
		level int
		text  string
	}
	var chunks []Chunk
	var stack []heading
	var curLines []string
	var curInFence []bool
	curStart := 1
	curBytes := 0
	curHeadingPath := ""
	inFence := false
	var fenceChar byte
	fenceLen := 0

	headingPathStr := func() string {
		if len(stack) == 0 {
			return ""
		}
		parts := make([]string, len(stack))
		for i, h := range stack {
			parts[i] = h.text
		}
		return strings.Join(parts, " > ")
	}

	flush := func(endLine int) {
		if len(curLines) == 0 {
			return
		}
		body := strings.TrimRight(strings.Join(curLines, "\n"), " \t\r\n")
		if body != "" {
			chunks = append(chunks, Chunk{
				Scope:     curHeadingPath,
				Body:      body,
				StartLine: curStart,
				EndLine:   endLine,
			})
		}
		curLines = nil
		curInFence = nil
		curBytes = 0
	}

	for idx, line := range lines {
		lineNum := idx + 1
		if marker, rest, ok := parseMarkdownFence(line); ok {
			if !inFence {
				if marker[0] == '~' || !strings.Contains(rest, "`") {
					inFence = true
					fenceChar = marker[0]
					fenceLen = len(marker)
				}
			} else if marker[0] == fenceChar && len(marker) >= fenceLen && strings.TrimSpace(rest) == "" {
				inFence = false
				fenceChar = 0
				fenceLen = 0
			}
		}

		if !inFence {
			if lvl, hText, ok := parseMarkdownHeading(line); ok {
				prevLvl := 0
				if len(stack) > 0 {
					prevLvl = stack[len(stack)-1].level
				}
				isSiblingOrAscent := prevLvl > 0 && lvl <= prevLvl
				childThreshold := maxBytes / 5
				if childThreshold > 512 {
					childThreshold = 512
				}
				if len(curLines) > 0 && (isSiblingOrAscent || curBytes >= childThreshold) {
					flush(lineNum - 1)
				}
				for len(stack) > 0 && stack[len(stack)-1].level >= lvl {
					stack = stack[:len(stack)-1]
				}
				stack = append(stack, heading{level: lvl, text: hText})
				curHeadingPath = headingPathStr()
			}
		}

		lineBytes := len(line) + 1
		if curBytes+lineBytes > maxBytes && len(curLines) > 0 {
			splitIdx := -1
			if !inFence {
				for k := len(curLines) - 1; k >= len(curLines)/2; k-- {
					if !curInFence[k] && strings.TrimSpace(curLines[k]) == "" {
						splitIdx = k
						break
					}
				}
			}
			if splitIdx > 0 {
				head := strings.TrimRight(strings.Join(curLines[:splitIdx], "\n"), " \t\r\n")
				if head != "" {
					chunks = append(chunks, Chunk{
						Scope:     curHeadingPath,
						Body:      head,
						StartLine: curStart,
						EndLine:   curStart + splitIdx - 1,
					})
				}
				tail := append([]string{}, curLines[splitIdx+1:]...)
				tailFence := append([]bool{}, curInFence[splitIdx+1:]...)
				tailStart := curStart + splitIdx + 1
				tailPlus := append(append([]string{}, tail...), line)
				tailPlusBytes := len(strings.Join(tailPlus, "\n")) + 1
				if tailPlusBytes <= maxBytes {
					curLines = tailPlus
					curInFence = append(tailFence, inFence)
					curStart = tailStart
					curBytes = tailPlusBytes
				} else {
					tailBody := strings.TrimRight(strings.Join(tail, "\n"), " \t\r\n")
					if tailBody != "" {
						chunks = append(chunks, Chunk{
							Scope:     curHeadingPath,
							Body:      tailBody,
							StartLine: tailStart,
							EndLine:   lineNum - 1,
						})
					}
					curHeadingPath = headingPathStr()
					curLines = []string{line}
					curInFence = []bool{inFence}
					curStart = lineNum
					curBytes = lineBytes
				}
			} else {
				flush(lineNum - 1)
				curHeadingPath = headingPathStr()
				curLines = []string{line}
				curInFence = []bool{inFence}
				curStart = lineNum
				curBytes = lineBytes
			}
		} else {
			if len(curLines) == 0 {
				curHeadingPath = headingPathStr()
				curStart = lineNum
			}
			curLines = append(curLines, line)
			curInFence = append(curInFence, inFence)
			curBytes += lineBytes
		}
	}

	flush(len(lines))
	return chunks
}

func countBracesOutsideStrings(line string, inBlockComment *bool) (openCount, closeCount int) {
	inSingle := false
	inDouble := false
	inBacktick := false
	escaped := false

	for i := 0; i < len(line); i++ {
		ch := line[i]
		if *inBlockComment {
			if ch == '*' && i+1 < len(line) && line[i+1] == '/' {
				*inBlockComment = false
				i++
			}
			continue
		}
		if escaped {
			escaped = false
			continue
		}
		if (inSingle || inDouble) && ch == '\\' {
			escaped = true
			continue
		}
		if inSingle {
			if ch == '\'' {
				inSingle = false
			}
			continue
		}
		if inDouble {
			if ch == '"' {
				inDouble = false
			}
			continue
		}
		if inBacktick {
			if ch == '`' {
				inBacktick = false
			}
			continue
		}
		if ch == '/' && i+1 < len(line) {
			if line[i+1] == '/' {
				break
			}
			if line[i+1] == '*' {
				*inBlockComment = true
				i++
				continue
			}
		}
		switch ch {
		case '\'':
			inSingle = true
		case '"':
			inDouble = true
		case '`':
			inBacktick = true
		case '{':
			openCount++
		case '}':
			closeCount++
		}
	}
	return openCount, closeCount
}

func chunkGoLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	var pending []string
	pendingStart := -1
	curStart := 1
	curBytes := 0
	curScope := ""
	braceDepth := 0
	inBlockComment := false
	inDecl := false

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     curScope,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
		curScope = ""
		inDecl = false
	}

	for idx, line := range lines {
		lineNum := idx + 1
		trimmed := strings.TrimSpace(line)

		if braceDepth == 0 && !inBlockComment && (strings.HasPrefix(trimmed, "//") || strings.HasPrefix(trimmed, "/*")) {
			if len(pending) == 0 {
				pendingStart = lineNum
			}
			pending = append(pending, line)
			if strings.HasPrefix(trimmed, "/*") && !strings.Contains(trimmed, "*/") {
				inBlockComment = true
			}
			continue
		}
		if inBlockComment && braceDepth == 0 && len(cur) == 0 {
			if len(pending) == 0 {
				pendingStart = lineNum
			}
			pending = append(pending, line)
			if strings.Contains(trimmed, "*/") {
				inBlockComment = false
			}
			continue
		}

		var declScope string
		isDeclStart := false
		if braceDepth == 0 && !inBlockComment {
			if m := goFuncRE.FindStringSubmatch(trimmed); len(m) == 3 {
				isDeclStart = true
				if m[1] != "" {
					recv := strings.TrimPrefix(m[1], "*")
					declScope = "func " + recv + "." + m[2]
				} else {
					declScope = "func " + m[2]
				}
			} else if m := goTypeRE.FindStringSubmatch(trimmed); len(m) == 2 {
				isDeclStart = true
				declScope = "type " + m[1]
			} else if m := goConstVarRE.FindStringSubmatch(trimmed); len(m) == 3 {
				isDeclStart = true
				if m[2] != "" {
					declScope = m[1] + " " + m[2]
				} else {
					declScope = m[1]
				}
			}
		}

		if isDeclStart && len(cur) > 0 && (curBytes >= maxBytes/4 || strings.HasPrefix(declScope, "func ") || strings.HasPrefix(declScope, "type ")) {
			flush(lineNum - 1)
		}

		if len(pending) > 0 {
			if len(cur) == 0 {
				curStart = pendingStart
			}
			for _, pl := range pending {
				cur = append(cur, pl)
				curBytes += len(pl) + 1
			}
			pending = nil
			pendingStart = -1
		}

		if len(cur) == 0 {
			curStart = lineNum
		}
		if declScope != "" {
			if curScope == "" {
				curScope = declScope
			}
			inDecl = true
		}

		cur = append(cur, line)
		curBytes += len(line) + 1

		openB, closeB := countBracesOutsideStrings(line, &inBlockComment)
		braceDepth += openB - closeB
		if braceDepth < 0 {
			braceDepth = 0
		}

		if inDecl && braceDepth == 0 && (closeB > 0 || (trimmed == ")" && curBytes >= maxBytes/3)) {
			flush(lineNum)
		} else if braceDepth == 0 && curBytes >= maxBytes && trimmed == "" {
			flush(lineNum)
		}
	}

	if len(pending) > 0 {
		if len(cur) == 0 {
			curStart = pendingStart
		}
		cur = append(cur, pending...)
	}
	flush(len(lines))
	return chunks
}

type scopeEntry struct {
	header string
	depth  int
	isFn   bool
}

func chunkJSTSLines(lines []string, maxBytes int) []Chunk {
	return chunkBraceGeneric(lines, maxBytes, func(trimmed string) (isClass bool, isFn bool, header string) {
		if m := jsClassOrIfaceRE.FindStringSubmatch(trimmed); len(m) == 3 {
			return true, false, m[1] + " " + m[2]
		}
		if m := jsExportFnRE.FindStringSubmatch(trimmed); len(m) == 2 && m[1] != "" {
			return false, true, "function " + m[1]
		}
		if m := jsArrowFnRE.FindStringSubmatch(trimmed); len(m) == 2 {
			return false, true, "const " + m[1]
		}
		if m := genericMethodRE.FindStringSubmatch(trimmed); len(m) == 2 && !braceControlKeywords[m[1]] {
			return false, true, m[1] + "()"
		}
		return false, false, ""
	})
}

func chunkBraceLines(lines []string, maxBytes int) []Chunk {
	return chunkBraceGeneric(lines, maxBytes, func(trimmed string) (isClass bool, isFn bool, header string) {
		if m := braceNSRE.FindStringSubmatch(trimmed); len(m) == 2 {
			return true, false, m[1]
		}
		if m := braceTypeRE.FindStringSubmatch(trimmed); len(m) == 3 {
			return true, false, m[1] + " " + m[2]
		}
		if m := rustFnRE.FindStringSubmatch(trimmed); len(m) == 2 {
			return false, true, "fn " + m[1]
		}
		if m := kotlinFunRE.FindStringSubmatch(trimmed); len(m) == 2 {
			return false, true, "fun " + m[1]
		}
		if m := swiftFuncRE.FindStringSubmatch(trimmed); len(m) == 2 {
			return false, true, "func " + m[1]
		}
		if m := phpFnRE.FindStringSubmatch(trimmed); len(m) == 2 {
			return false, true, "function " + m[1]
		}
		if m := scalaDefRE.FindStringSubmatch(trimmed); len(m) == 2 {
			return false, true, "def " + m[1]
		}
		if m := genericMethodRE.FindStringSubmatch(trimmed); len(m) == 2 && !braceControlKeywords[m[1]] {
			return false, true, m[1] + "()"
		}
		return false, false, ""
	})
}

func chunkBraceGeneric(lines []string, maxBytes int, matchFn func(trimmed string) (isClass, isFn bool, header string)) []Chunk {
	var chunks []Chunk
	var cur []string
	var pending []string
	pendingStart := -1
	curStart := 1
	curBytes := 0
	braceDepth := 0
	var stack []scopeEntry
	inBlockComment := false

	scopeStr := func() string {
		if len(stack) == 0 {
			return ""
		}
		parts := make([]string, len(stack))
		for i, s := range stack {
			parts[i] = s.header
		}
		return strings.Join(parts, " > ")
	}

	flush := func(endLine int, customScope string) {
		if len(cur) == 0 {
			return
		}
		sc := customScope
		if sc == "" {
			sc = scopeStr()
		}
		chunks = append(chunks, Chunk{
			Scope:     sc,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
	}

	for idx, line := range lines {
		lineNum := idx + 1
		trimmed := strings.TrimSpace(line)

		if braceDepth <= 1 && !inBlockComment && (strings.HasPrefix(trimmed, "//") || strings.HasPrefix(trimmed, "/*") || strings.HasPrefix(trimmed, "@") || strings.HasPrefix(trimmed, "#[")) {
			if len(pending) == 0 {
				pendingStart = lineNum
			}
			pending = append(pending, line)
			if strings.HasPrefix(trimmed, "/*") && !strings.Contains(trimmed, "*/") {
				inBlockComment = true
			}
			continue
		}
		if inBlockComment && braceDepth <= 1 && len(cur) == 0 {
			if len(pending) == 0 {
				pendingStart = lineNum
			}
			pending = append(pending, line)
			if strings.Contains(trimmed, "*/") {
				inBlockComment = false
			}
			continue
		}

		isClass, isFn, hdr := matchFn(trimmed)
		if (isClass || isFn) && braceDepth <= 1 && len(cur) > 0 && curBytes >= maxBytes/3 {
			flush(lineNum-1, "")
		}

		if len(pending) > 0 {
			if len(cur) == 0 {
				curStart = pendingStart
			}
			for _, pl := range pending {
				cur = append(cur, pl)
				curBytes += len(pl) + 1
			}
			pending = nil
			pendingStart = -1
		}

		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += len(line) + 1

		openB, closeB := countBracesOutsideStrings(line, &inBlockComment)
		if openB > 0 && !inBlockComment {
			if isClass {
				stack = append(stack, scopeEntry{header: hdr, depth: braceDepth, isFn: false})
			} else if isFn {
				stack = append(stack, scopeEntry{header: hdr, depth: braceDepth, isFn: true})
			}
		}
		braceDepth += openB - closeB
		if braceDepth < 0 {
			braceDepth = 0
		}

		for len(stack) > 0 && braceDepth <= stack[len(stack)-1].depth {
			closingScope := scopeStr()
			closed := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if closed.isFn {
				flush(lineNum, closingScope)
				curStart = lineNum + 1
			}
		}
		if braceDepth == 0 && curBytes >= maxBytes && trimmed == "" {
			flush(lineNum, "")
			curStart = lineNum + 1
		}
	}

	if len(pending) > 0 {
		if len(cur) == 0 {
			curStart = pendingStart
		}
		cur = append(cur, pending...)
	}
	flush(len(lines), "")
	return chunks
}

func indentWidth(line string) int {
	w := 0
	for i := 0; i < len(line); i++ {
		if line[i] == ' ' {
			w++
		} else if line[i] == '\t' {
			w += 4
		} else {
			break
		}
	}
	return w
}

func chunkPythonLines(lines []string, maxBytes int) []Chunk {
	type pyClass struct {
		name   string
		indent int
	}
	var chunks []Chunk
	var cur []string
	var pending []string
	pendingStart := -1
	curStart := 1
	curBytes := 0
	inDef := false
	defIndent := 0
	var classStack []pyClass

	scopeFor := func(fn string) string {
		parts := make([]string, 0, len(classStack)+1)
		for _, c := range classStack {
			parts = append(parts, c.name)
		}
		if fn != "" {
			parts = append(parts, "def "+fn)
		}
		return strings.Join(parts, " > ")
	}
	curScope := ""

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     curScope,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
	}

	for idx, line := range lines {
		lineNum := idx + 1
		trimmed := strings.TrimSpace(line)
		ind := indentWidth(line)

		if !inDef && (strings.HasPrefix(trimmed, "@") || strings.HasPrefix(trimmed, "#")) {
			if len(pending) == 0 {
				pendingStart = lineNum
			}
			pending = append(pending, line)
			continue
		}

		if trimmed != "" && !strings.HasPrefix(trimmed, "#") {
			for len(classStack) > 0 && ind <= classStack[len(classStack)-1].indent {
				classStack = classStack[:len(classStack)-1]
			}
		}

		defM := pyDefRE.FindStringSubmatch(trimmed)
		clsM := pyClassRE.FindStringSubmatch(trimmed)

		if len(defM) == 2 || len(clsM) == 2 {
			if inDef {
				flush(lineNum - 1)
				inDef = false
			} else if len(cur) > 0 && (len(clsM) == 2 || curBytes >= maxBytes/2) {
				flush(lineNum - 1)
			}

			if len(clsM) == 2 {
				classStack = append(classStack, pyClass{name: "class " + clsM[1], indent: ind})
				curScope = scopeFor("")
			} else {
				inDef = true
				defIndent = ind
				curScope = scopeFor(defM[1])
			}

			if len(pending) > 0 {
				if len(cur) == 0 {
					curStart = pendingStart
				}
				for _, pl := range pending {
					cur = append(cur, pl)
					curBytes += len(pl) + 1
				}
				pending = nil
				pendingStart = -1
			} else if len(cur) == 0 {
				curStart = lineNum
			}
			cur = append(cur, line)
			curBytes += len(line) + 1
			continue
		}

		if inDef && trimmed != "" && ind <= defIndent && !strings.HasPrefix(trimmed, "#") {
			flush(lineNum - 1)
			inDef = false
			curScope = scopeFor("")
		}

		if len(pending) > 0 {
			if len(cur) == 0 {
				curStart = pendingStart
			}
			for _, pl := range pending {
				cur = append(cur, pl)
				curBytes += len(pl) + 1
			}
			pending = nil
			pendingStart = -1
		}

		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += len(line) + 1

		if !inDef && curBytes >= maxBytes && trimmed == "" {
			flush(lineNum)
		}
	}

	if len(pending) > 0 {
		if len(cur) == 0 {
			curStart = pendingStart
		}
		cur = append(cur, pending...)
	}
	flush(len(lines))
	return chunks
}

func chunkRubyLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	var stack []string

	flush := func(endLine int, sc string) {
		if len(cur) == 0 {
			return
		}
		if sc == "" && len(stack) > 0 {
			sc = strings.Join(stack, " > ")
		}
		chunks = append(chunks, Chunk{
			Scope:     sc,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
	}

	for idx, line := range lines {
		lineNum := idx + 1
		trimmed := strings.TrimSpace(line)
		if m := rubyClassModRE.FindStringSubmatch(trimmed); len(m) == 2 {
			stack = append(stack, m[1])
		} else if m := rubyDefRE.FindStringSubmatch(trimmed); len(m) == 2 {
			if len(cur) > 0 && curBytes >= maxBytes/2 {
				flush(lineNum-1, "")
			}
			stack = append(stack, "def "+m[1])
		}

		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += len(line) + 1

		if trimmed == "end" && len(stack) > 0 {
			closing := strings.Join(stack, " > ")
			stack = stack[:len(stack)-1]
			if len(stack) <= 1 && curBytes >= maxBytes/4 {
				flush(lineNum, closing)
				curStart = lineNum + 1
			}
		} else if trimmed == "" && curBytes >= maxBytes {
			flush(lineNum, "")
			curStart = lineNum + 1
		}
	}
	flush(len(lines), "")
	return chunks
}

func chunkShellLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	curScope := ""

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     curScope,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
	}

	for idx, line := range lines {
		lineNum := idx + 1
		trimmed := strings.TrimSpace(line)

		if m := shellFnRE.FindStringSubmatch(trimmed); len(m) == 2 {
			if len(cur) > 0 && curBytes >= maxBytes/4 {
				flush(lineNum - 1)
			}
			curScope = "function " + m[1]
		} else if m := shellFnKwRE.FindStringSubmatch(trimmed); len(m) == 2 {
			if len(cur) > 0 && curBytes >= maxBytes/4 {
				flush(lineNum - 1)
			}
			curScope = "function " + m[1]
		} else if m := dockerfileStageRE.FindStringSubmatch(trimmed); len(m) >= 2 {
			if len(cur) > 0 {
				flush(lineNum - 1)
			}
			if len(m) >= 3 && m[2] != "" {
				curScope = "FROM " + m[1] + " AS " + m[2]
			} else {
				curScope = "FROM " + m[1]
			}
		} else if makefileTargetRE.MatchString(trimmed) && !strings.HasPrefix(line, "\t") {
			if len(cur) > 0 && curBytes >= maxBytes/2 {
				flush(lineNum - 1)
			}
			target := strings.TrimSuffix(strings.Fields(trimmed)[0], ":")
			curScope = "target " + target
		}

		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += len(line) + 1

		if trimmed == "}" || (trimmed == "" && curBytes >= maxBytes) {
			flush(lineNum)
			curStart = lineNum + 1
			curScope = ""
		}
	}
	flush(len(lines))
	return chunks
}

func chunkSQLLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	curStmt := ""

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     curStmt,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
		curStmt = ""
	}

	for idx, line := range lines {
		lineNum := idx + 1
		trimmed := strings.TrimSpace(line)

		if curStmt == "" && trimmed != "" && !strings.HasPrefix(trimmed, "--") && !strings.HasPrefix(trimmed, "/*") {
			if m := sqlStmtRE.FindStringSubmatch(trimmed); len(m) >= 2 {
				stmt := strings.ToUpper(strings.Join(strings.Fields(m[1]), " "))
				if len(m) >= 3 && m[2] != "" {
					stmt += " " + m[2]
				}
				curStmt = stmt
			}
		}

		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += len(line) + 1

		if strings.HasSuffix(trimmed, ";") || strings.EqualFold(trimmed, "GO") {
			if curStmt != "" || curBytes >= maxBytes/2 {
				flush(lineNum)
				curStart = lineNum + 1
			}
		}
	}
	flush(len(lines))
	return chunks
}

func chunkJSONContent(normalized string, lines []string, maxBytes int) []Chunk {
	if len(normalized) <= maxBytes {
		return []Chunk{{Body: normalized, StartLine: 1, EndLine: len(lines)}}
	}

	// Single-line or deeply compact JSON: group top-level keys/items via encoding/json.
	if len(lines) <= 3 {
		var obj map[string]json.RawMessage
		if json.Unmarshal([]byte(normalized), &obj) == nil && len(obj) > 1 {
			// Preserve deterministic key order via json.Decoder.
			if ordered := chunkJSONObjectStream(normalized, maxBytes); len(ordered) > 0 {
				return ordered
			}
		}
		var arr []json.RawMessage
		if json.Unmarshal([]byte(normalized), &arr) == nil && len(arr) > 1 {
			return chunkJSONArrayItems(arr, len(lines), maxBytes)
		}
		return chunkProseLines(lines, maxBytes)
	}

	// Multi-line JSON: scan top-level object keys or array items directly so line numbers stay exact.
	type jsonSlice struct {
		startLine int
		endLine   int
		scope     string
	}
	var slices []jsonSlice
	depth := 0
	inStr := false
	escaped := false
	rootKind := byte(0)
	curStart := -1
	curKey := ""
	arrIdx := 0

	for idx, line := range lines {
		lineNum := idx + 1
		for i := 0; i < len(line); i++ {
			ch := line[i]
			if escaped {
				escaped = false
				continue
			}
			if inStr {
				if ch == '\\' {
					escaped = true
				} else if ch == '"' {
					inStr = false
				}
				continue
			}
			if ch == '"' {
				if depth == 1 && rootKind == '{' && curStart < 0 {
					// Potential top-level key starting on this line
					rest := line[i+1:]
					if endQ := findClosingQuote(rest); endQ >= 0 {
						after := strings.TrimSpace(rest[endQ+1:])
						if strings.HasPrefix(after, ":") {
							curKey = rest[:endQ]
							curStart = lineNum
						}
					}
				}
				inStr = true
				continue
			}
			if unicode.IsSpace(rune(ch)) {
				continue
			}
			if depth == 0 && (ch == '{' || ch == '[') {
				rootKind = ch
				depth = 1
				continue
			}
			if depth == 1 && rootKind == '[' && curStart < 0 && ch != ']' && ch != ',' {
				curStart = lineNum
				curKey = fmt.Sprintf("item[%d]", arrIdx)
			}
			switch ch {
			case '{', '[':
				depth++
			case '}', ']':
				depth--
				if depth == 0 && curStart > 0 {
					endL := lineNum
					if endL > curStart && (strings.TrimSpace(line) == "}" || strings.TrimSpace(line) == "]") {
						endL = lineNum - 1
					}
					slices = append(slices, jsonSlice{startLine: curStart, endLine: endL, scope: curKey})
					curStart = -1
					curKey = ""
				}
			case ',':
				if depth == 1 && curStart > 0 {
					slices = append(slices, jsonSlice{startLine: curStart, endLine: lineNum, scope: curKey})
					curStart = -1
					curKey = ""
					arrIdx++
				}
			}
		}
	}

	if len(slices) <= 1 {
		return chunkProseLines(lines, maxBytes)
	}

	var chunks []Chunk
	var batch []string
	var keys []string
	batchStart := slices[0].startLine
	batchEnd := slices[0].endLine
	batchBytes := 0

	flushBatch := func() {
		if len(batch) == 0 {
			return
		}
		scope := ""
		if len(keys) == 1 {
			scope = "key: " + keys[0]
		} else if len(keys) > 1 {
			if len(keys) <= 4 {
				scope = "keys: " + strings.Join(keys, ", ")
			} else {
				scope = fmt.Sprintf("keys: %s ... (%d)", strings.Join(keys[:3], ", "), len(keys))
			}
		}
		chunks = append(chunks, Chunk{
			Scope:     scope,
			Body:      strings.Join(batch, "\n"),
			StartLine: batchStart,
			EndLine:   batchEnd,
		})
		batch = nil
		keys = nil
		batchBytes = 0
	}

	for _, sl := range slices {
		segLines := lines[sl.startLine-1 : sl.endLine]
		segText := strings.Join(segLines, "\n")
		segBytes := len(segText) + 1
		if batchBytes+segBytes > maxBytes && len(batch) > 0 {
			flushBatch()
			batchStart = sl.startLine
		}
		if len(batch) == 0 {
			batchStart = sl.startLine
		}
		batch = append(batch, segLines...)
		batchEnd = sl.endLine
		batchBytes += segBytes
		if sl.scope != "" {
			keys = append(keys, sl.scope)
		}
	}
	flushBatch()
	return chunks
}

func findClosingQuote(s string) int {
	escaped := false
	for i := 0; i < len(s); i++ {
		if escaped {
			escaped = false
			continue
		}
		if s[i] == '\\' {
			escaped = true
			continue
		}
		if s[i] == '"' {
			return i
		}
	}
	return -1
}

func chunkJSONObjectStream(normalized string, maxBytes int) []Chunk {
	dec := json.NewDecoder(strings.NewReader(normalized))
	tok, err := dec.Token()
	if err != nil || tok != json.Delim('{') {
		return nil
	}
	type kv struct {
		key string
		val json.RawMessage
	}
	var pairs []kv
	for dec.More() {
		kTok, err := dec.Token()
		if err != nil {
			return nil
		}
		kStr, ok := kTok.(string)
		if !ok {
			return nil
		}
		var rawVal json.RawMessage
		if err := dec.Decode(&rawVal); err != nil {
			return nil
		}
		pairs = append(pairs, kv{key: kStr, val: rawVal})
	}
	if len(pairs) <= 1 {
		return nil
	}

	var chunks []Chunk
	curObj := make(map[string]json.RawMessage)
	var keys []string
	for i, p := range pairs {
		curObj[p.key] = p.val
		keys = append(keys, p.key)
		b, _ := json.MarshalIndent(curObj, "", "  ")
		if len(b) >= maxBytes/2 || i == len(pairs)-1 {
			scope := "key: " + keys[0]
			if len(keys) > 1 {
				scope = "keys: " + strings.Join(keys, ", ")
			}
			chunks = append(chunks, Chunk{
				Scope:     scope,
				Body:      string(b),
				StartLine: 1,
				EndLine:   1,
			})
			curObj = make(map[string]json.RawMessage)
			keys = nil
		}
	}
	return chunks
}

func chunkJSONArrayItems(arr []json.RawMessage, lineCount, maxBytes int) []Chunk {
	var chunks []Chunk
	var batch []json.RawMessage
	startIdx := 0
	for i, el := range arr {
		batch = append(batch, el)
		b, _ := json.MarshalIndent(batch, "", "  ")
		if len(b) >= maxBytes/2 || i == len(arr)-1 {
			chunks = append(chunks, Chunk{
				Scope:     fmt.Sprintf("items [%d..%d]", startIdx, i),
				Body:      string(b),
				StartLine: 1,
				EndLine:   lineCount,
			})
			batch = nil
			startIdx = i + 1
		}
	}
	return chunks
}

func chunkJSONLLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	for idx, line := range lines {
		lineNum := idx + 1
		lb := len(line) + 1
		if curBytes+lb > maxBytes && len(cur) > 0 {
			chunks = append(chunks, Chunk{
				Scope:     fmt.Sprintf("records %d-%d", curStart, lineNum-1),
				Body:      strings.Join(cur, "\n"),
				StartLine: curStart,
				EndLine:   lineNum - 1,
			})
			cur = []string{line}
			curStart = lineNum
			curBytes = lb
		} else {
			if len(cur) == 0 {
				curStart = lineNum
			}
			cur = append(cur, line)
			curBytes += lb
		}
	}
	if len(cur) > 0 {
		chunks = append(chunks, Chunk{
			Scope:     fmt.Sprintf("records %d-%d", curStart, len(lines)),
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   len(lines),
		})
	}
	return chunks
}

func chunkYAMLLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	curScope := ""

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     curScope,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
	}

	for idx, line := range lines {
		lineNum := idx + 1
		if strings.HasPrefix(line, "---") && len(cur) > 0 {
			flush(lineNum - 1)
			curStart = lineNum
			curScope = ""
		} else if m := yamlTopKeyRE.FindStringSubmatch(line); len(m) >= 2 {
			if len(cur) > 0 && curBytes >= maxBytes/2 {
				flush(lineNum - 1)
				curStart = lineNum
			}
			curScope = "key: " + m[1]
		}
		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += len(line) + 1
	}
	flush(len(lines))
	return chunks
}

func chunkTOMLINILines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	curScope := ""

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     curScope,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
	}

	for idx, line := range lines {
		lineNum := idx + 1
		trimmed := strings.TrimSpace(line)
		if m := tomlSectionHeaderRE.FindStringSubmatch(trimmed); len(m) == 2 {
			if len(cur) > 0 {
				flush(lineNum - 1)
			}
			curStart = lineNum
			curScope = "[" + m[1] + "]"
		}
		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += len(line) + 1
		if trimmed == "" && curBytes >= maxBytes {
			flush(lineNum)
			curStart = lineNum + 1
		}
	}
	flush(len(lines))
	return chunks
}

func chunkHTMLXMLLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	curScope := ""

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     curScope,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
	}

	for idx, line := range lines {
		lineNum := idx + 1
		trimmed := strings.TrimSpace(line)
		if m := htmlOpenTagRE.FindStringSubmatch(trimmed); len(m) == 2 {
			if len(cur) > 0 && curBytes >= maxBytes/2 {
				flush(lineNum - 1)
				curStart = lineNum
			}
			curScope = "<" + strings.ToLower(m[1]) + ">"
		}
		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += len(line) + 1
		if htmlCloseTagRE.MatchString(trimmed) && curBytes >= maxBytes/2 {
			flush(lineNum)
			curStart = lineNum + 1
			curScope = ""
		}
	}
	flush(len(lines))
	return chunks
}

func chunkCSSLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	curScope := ""

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     curScope,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
	}

	for idx, line := range lines {
		lineNum := idx + 1
		trimmed := strings.TrimSpace(line)
		if strings.HasSuffix(trimmed, "{") && len(cur) == 0 {
			curScope = strings.TrimSpace(strings.TrimSuffix(trimmed, "{"))
		}
		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += len(line) + 1
		if trimmed == "}" && curBytes >= maxBytes/2 {
			flush(lineNum)
			curStart = lineNum + 1
			curScope = ""
		}
	}
	flush(len(lines))
	return chunks
}

func chunkLogLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	curScope := ""

	triggerScope := func(line string) string {
		s := strings.TrimSpace(line)
		if len(s) > 80 {
			s = s[:80]
		}
		return s
	}

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     curScope,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
		curScope = ""
	}

	softThreshold := maxBytes / 2
	if softThreshold < 1024 {
		softThreshold = maxBytes
	}

	for idx, line := range lines {
		lineNum := idx + 1
		lb := len(line) + 1
		isTrigger := logEntryStartRE.MatchString(line)

		// Keep multi-line stack traces attached to their trigger line; only split
		// on a new trigger line (when threshold reached) or at hard maxBytes ceiling.
		if isTrigger && len(cur) > 0 && (curBytes >= softThreshold || curBytes+lb > maxBytes) {
			flush(lineNum - 1)
			curStart = lineNum
			curScope = triggerScope(line)
		} else if len(cur) == 0 && isTrigger {
			curStart = lineNum
			curScope = triggerScope(line)
		} else if curBytes+lb > maxBytes && len(cur) > 0 {
			flush(lineNum - 1)
			curStart = lineNum
		}

		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += lb
	}
	flush(len(lines))
	return chunks
}

func chunkDiffLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	curScope := ""
	inHeader := false

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     curScope,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
	}

	for idx, line := range lines {
		lineNum := idx + 1
		if strings.HasPrefix(line, "diff --git ") {
			flush(lineNum - 1)
			curStart = lineNum
			curScope = strings.TrimSpace(line)
			inHeader = true
		} else if strings.HasPrefix(line, "--- a/") {
			if !inHeader {
				flush(lineNum - 1)
				curStart = lineNum
				curScope = strings.TrimSpace(line)
				inHeader = true
			}
		} else if strings.HasPrefix(line, "@@ ") {
			inHeader = false
			if len(cur) > 0 && curBytes >= maxBytes/2 {
				flush(lineNum - 1)
				curStart = lineNum
			}
			if curScope == "" || !strings.HasPrefix(curScope, "diff --git ") || len(cur) == 0 {
				curScope = strings.TrimSpace(line)
			}
		}
		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += len(line) + 1
	}
	flush(len(lines))
	return chunks
}

func chunkProseLines(lines []string, maxBytes int) []Chunk {
	var chunks []Chunk
	var cur []string
	curStart := 1
	curBytes := 0
	topic := ""

	flush := func(endLine int) {
		if len(cur) == 0 {
			return
		}
		chunks = append(chunks, Chunk{
			Scope:     topic,
			Body:      strings.Join(cur, "\n"),
			StartLine: curStart,
			EndLine:   endLine,
		})
		cur = nil
		curBytes = 0
		topic = ""
	}

	for idx, line := range lines {
		lineNum := idx + 1
		lb := len(line) + 1
		trimmed := strings.TrimSpace(line)
		if topic == "" && trimmed != "" && len(lines) > 1 {
			// Only set topic scope if document will be split or has multiple paragraphs
			t := trimmed
			if len(t) > 80 {
				t = t[:80]
			}
			topic = t
		}
		if curBytes+lb > maxBytes && trimmed == "" && len(cur) > 0 {
			flush(lineNum - 1)
			curStart = lineNum + 1
			continue
		}
		if curBytes+lb > maxBytes && len(cur) > 0 {
			flush(lineNum - 1)
			curStart = lineNum
		}
		if len(cur) == 0 {
			curStart = lineNum
		}
		cur = append(cur, line)
		curBytes += lb
	}
	flush(len(lines))
	if len(chunks) == 1 {
		// Single-chunk plain text doesn't need an artificial topic scope.
		chunks[0].Scope = ""
	}
	return chunks
}
