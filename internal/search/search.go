package search

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"regexp/syntax"
	"runtime"
	"sort"
	"strings"
	"sync"

	"agy-dart/internal/ignore"
	"agy-dart/internal/index"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/security"
)

const maxFileBytes = 2 << 20

type Kind uint8

const (
	KindText Kind = iota
	KindRegex
	KindGlob
	KindFuzzy
	KindGit
)

func (k Kind) String() string {
	switch k {
	case KindText:
		return "text"
	case KindRegex:
		return "regex"
	case KindGlob:
		return "glob"
	case KindFuzzy:
		return "fuzzy"
	case KindGit:
		return "git"
	default:
		return "unknown"
	}
}

func ParseKind(s string) (Kind, error) {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "", "text":
		return KindText, nil
	case "regex":
		return KindRegex, nil
	case "glob":
		return KindGlob, nil
	case "fuzzy":
		return KindFuzzy, nil
	case "git":
		return KindGit, nil
	default:
		return KindText, fmt.Errorf("unknown search kind %q", s)
	}
}

type OutputMode uint8

const (
	OutputContent OutputMode = iota
	OutputFilesWithMatches
	OutputCount
)

func (o OutputMode) String() string {
	switch o {
	case OutputContent:
		return "content"
	case OutputFilesWithMatches:
		return "files_with_matches"
	case OutputCount:
		return "count"
	default:
		return "content"
	}
}

type SortBy uint8

const (
	SortPath SortBy = iota
	SortMtime
)

func (s SortBy) String() string {
	switch s {
	case SortPath:
		return "path"
	case SortMtime:
		return "mtime"
	default:
		return "path"
	}
}

type Query struct {
	Kind          Kind
	Pattern       string
	GitArgs       []string
	SubPath       string
	Glob          string
	FileType      string
	CaseSensitive bool
	Multiline     bool
	Output        OutputMode
	Sort          SortBy
	ContextLines  int
	MaxResults    int
	DenySensitive bool
}

type LineMatch struct {
	LineNumber int    `json:"lineNumber"`
	Text       string `json:"text"`
	IsMatch    bool   `json:"isMatch"`
}

type FileMatch struct {
	File  string      `json:"file"`
	Count int         `json:"count"`
	Lines []LineMatch `json:"lines,omitempty"`
}

type Result struct {
	Files        []FileMatch `json:"files"`
	TotalMatches int         `json:"totalMatches"`
	Truncated    bool        `json:"truncated"`
	Engine       string      `json:"engine"`
	GitOutput    string      `json:"gitOutput,omitempty"`
}

func clampInt(v, def, minV, maxV int) int {
	if v == 0 {
		return def
	}
	if v < minV {
		return minV
	}
	if v > maxV {
		return maxV
	}
	return v
}

func clampContext(v int) int {
	if v < 0 {
		return 0
	}
	if v > 5 {
		return 5
	}
	return v
}

func normalizeSubPath(root, sub string) string {
	if strings.TrimSpace(sub) == "" {
		return ""
	}
	abs := sub
	if !filepath.IsAbs(abs) {
		abs = filepath.Join(root, sub)
	}
	rel, err := filepath.Rel(root, abs)
	if err != nil || rel == "." || strings.HasPrefix(rel, "..") {
		return ""
	}
	return strings.TrimSuffix(filepath.ToSlash(rel), "/")
}

func matchesPathFilter(relPosix, subPrefix string, q Query) bool {
	if subPrefix != "" && relPosix != subPrefix && !strings.HasPrefix(relPosix, subPrefix+"/") {
		return false
	}
	if !ignore.MatchesFileType(relPosix, q.FileType) {
		return false
	}
	if q.Glob != "" {
		neg := strings.HasPrefix(q.Glob, "!")
		pat := strings.TrimPrefix(q.Glob, "!")
		matched := ignore.GlobMatch(pat, relPosix)
		if !matched && !strings.Contains(pat, "/") {
			matched = ignore.GlobMatch(pat, filepath.Base(relPosix))
		}
		if neg {
			if matched {
				return false
			}
		} else if !matched {
			return false
		}
	}
	return true
}

type compiledMatcher struct {
	re          *regexp.Regexp
	lineBytesFn func([]byte) bool
	mayMatchBuf func([]byte) bool
	isRegex     bool
}

var (
	utf8DottedCapIBytes = []byte{0xc4, 0xb0}
	utf8LongSBytes      = []byte{0xc5, 0xbf}
	utf8KelvinSignBytes = []byte{0xe2, 0x84, 0xaa}
)

func isASCIIBytes(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			return false
		}
	}
	return true
}

func containsASCIIByte(s string, a, b byte) bool {
	for i := 0; i < len(s); i++ {
		if s[i] == a || s[i] == b {
			return true
		}
	}
	return false
}

func bytesContainsASCIIFold(haystack, lowerNeedle []byte) bool {
	n := len(lowerNeedle)
	if n == 0 {
		return true
	}
	if len(haystack) < n {
		return false
	}
	first := lowerNeedle[0]
	firstUpper := first
	if first >= 'a' && first <= 'z' {
		firstUpper = first - 32
	}
	limit := len(haystack) - n
	if first == firstUpper {
		for i := 0; i <= limit; {
			off := bytes.IndexByte(haystack[i:limit+1], first)
			if off < 0 {
				return false
			}
			idx := i + off
			matched := true
			for j := 1; j < n; j++ {
				c := haystack[idx+j]
				if c >= 'A' && c <= 'Z' {
					c += 32
				}
				if c != lowerNeedle[j] {
					matched = false
					break
				}
			}
			if matched {
				return true
			}
			i = idx + 1
		}
		return false
	}
	for i := 0; i <= limit; i++ {
		c := haystack[i]
		if c != first && c != firstUpper {
			continue
		}
		matched := true
		for j := 1; j < n; j++ {
			hc := haystack[i+j]
			if hc >= 'A' && hc <= 'Z' {
				hc += 32
			}
			if hc != lowerNeedle[j] {
				matched = false
				break
			}
		}
		if matched {
			return true
		}
	}
	return false
}

type literalBranch struct {
	raw        []byte
	lower      []byte
	foldCase   bool
	needLongS  bool
	needKelvin bool
}

func extractPureLiteralBranches(re *syntax.Regexp) ([]literalBranch, bool) {
	if re == nil {
		return nil, false
	}
	switch re.Op {
	case syntax.OpCapture:
		if len(re.Sub) == 1 {
			return extractPureLiteralBranches(re.Sub[0])
		}
		return nil, false
	case syntax.OpLiteral:
		lit := string(re.Rune)
		if lit == "" || strings.ContainsAny(lit, "\r\n") {
			return nil, false
		}
		fold := (re.Flags & syntax.FoldCase) != 0
		if fold && !isASCIIBytes(lit) {
			return nil, false
		}
		b := literalBranch{
			raw:      []byte(lit),
			foldCase: fold,
		}
		if fold {
			b.lower = []byte(strings.ToLower(lit))
			b.needLongS = containsASCIIByte(lit, 's', 'S')
			b.needKelvin = containsASCIIByte(lit, 'k', 'K')
		}
		return []literalBranch{b}, true
	case syntax.OpAlternate:
		if len(re.Sub) == 0 || len(re.Sub) > 16 {
			return nil, false
		}
		out := make([]literalBranch, 0, len(re.Sub))
		for _, sub := range re.Sub {
			bs, ok := extractPureLiteralBranches(sub)
			if !ok {
				return nil, false
			}
			out = append(out, bs...)
		}
		return out, len(out) > 0
	default:
		return nil, false
	}
}

func matchLiteralBranch(buf []byte, b literalBranch) bool {
	if !b.foldCase {
		return bytes.Contains(buf, b.raw)
	}
	if bytesContainsASCIIFold(buf, b.lower) {
		return true
	}
	return (b.needLongS && bytes.Contains(buf, utf8LongSBytes)) ||
		(b.needKelvin && bytes.Contains(buf, utf8KelvinSignBytes))
}

func extractBufPreFilter(re *syntax.Regexp) func([]byte) bool {
	if re == nil {
		return nil
	}
	switch re.Op {
	case syntax.OpCapture, syntax.OpPlus:
		if len(re.Sub) == 1 {
			return extractBufPreFilter(re.Sub[0])
		}
		return nil
	case syntax.OpRepeat:
		if re.Min >= 1 && len(re.Sub) == 1 {
			return extractBufPreFilter(re.Sub[0])
		}
		return nil
	case syntax.OpLiteral:
		lit := string(re.Rune)
		if len(lit) < 2 || strings.ContainsAny(lit, "\r\n") {
			return nil
		}
		fold := (re.Flags & syntax.FoldCase) != 0
		if fold && !isASCIIBytes(lit) {
			return nil
		}
		b := literalBranch{raw: []byte(lit), foldCase: fold}
		if fold {
			b.lower = []byte(strings.ToLower(lit))
			b.needLongS = containsASCIIByte(lit, 's', 'S')
			b.needKelvin = containsASCIIByte(lit, 'k', 'K')
		}
		return func(buf []byte) bool { return matchLiteralBranch(buf, b) }
	case syntax.OpConcat:
		var bestLit string
		var bestFold bool
		for _, sub := range re.Sub {
			for sub.Op == syntax.OpCapture && len(sub.Sub) == 1 {
				sub = sub.Sub[0]
			}
			if sub.Op != syntax.OpLiteral {
				continue
			}
			lit := string(sub.Rune)
			if len(lit) <= len(bestLit) || strings.ContainsAny(lit, "\r\n") {
				continue
			}
			fold := (sub.Flags & syntax.FoldCase) != 0
			if fold && !isASCIIBytes(lit) {
				continue
			}
			bestLit = lit
			bestFold = fold
		}
		if len(bestLit) >= 2 {
			b := literalBranch{raw: []byte(bestLit), foldCase: bestFold}
			if bestFold {
				b.lower = []byte(strings.ToLower(bestLit))
				b.needLongS = containsASCIIByte(bestLit, 's', 'S')
				b.needKelvin = containsASCIIByte(bestLit, 'k', 'K')
			}
			return func(buf []byte) bool { return matchLiteralBranch(buf, b) }
		}
		return nil
	case syntax.OpAlternate:
		if len(re.Sub) == 0 || len(re.Sub) > 16 {
			return nil
		}
		subs := make([]func([]byte) bool, 0, len(re.Sub))
		for _, sub := range re.Sub {
			fn := extractBufPreFilter(sub)
			if fn == nil {
				return nil
			}
			subs = append(subs, fn)
		}
		return func(buf []byte) bool {
			for _, fn := range subs {
				if fn(buf) {
					return true
				}
			}
			return false
		}
	default:
		return nil
	}
}

func buildRegexMatcher(re *regexp.Regexp, multiline bool) compiledMatcher {
	m := compiledMatcher{
		re:          re,
		lineBytesFn: re.Match,
		isRegex:     true,
	}
	parsed, err := syntax.Parse(re.String(), syntax.Perl)
	if err != nil {
		return m
	}
	if !multiline {
		if branches, ok := extractPureLiteralBranches(parsed); ok {
			m.lineBytesFn = func(line []byte) bool {
				for _, b := range branches {
					if !b.foldCase {
						if bytes.Contains(line, b.raw) {
							return true
						}
						continue
					}
					if bytesContainsASCIIFold(line, b.lower) {
						return true
					}
					if (b.needLongS && bytes.Contains(line, utf8LongSBytes)) ||
						(b.needKelvin && bytes.Contains(line, utf8KelvinSignBytes)) {
						return re.Match(line)
					}
				}
				return false
			}
			m.mayMatchBuf = func(buf []byte) bool {
				for _, b := range branches {
					if matchLiteralBranch(buf, b) {
						return true
					}
				}
				return false
			}
			return m
		}
	}
	m.mayMatchBuf = extractBufPreFilter(parsed)
	return m
}

func compileQueryMatcher(q Query) (compiledMatcher, error) {
	if q.Kind == KindRegex {
		re, err := security.CompileUserRegex(q.Pattern, q.CaseSensitive, q.Multiline)
		if err != nil {
			return compiledMatcher{}, fmt.Errorf("ERROR: %w", err)
		}
		return buildRegexMatcher(re, q.Multiline), nil
	}
	if q.CaseSensitive {
		needle := []byte(q.Pattern)
		fn := func(buf []byte) bool { return bytes.Contains(buf, needle) }
		return compiledMatcher{lineBytesFn: fn, mayMatchBuf: fn}, nil
	}
	lowNeedle := strings.ToLower(q.Pattern)
	if isASCIIBytes(q.Pattern) {
		lowerBytes := []byte(lowNeedle)
		needI := containsASCIIByte(lowNeedle, 'i', 'I')
		needK := containsASCIIByte(lowNeedle, 'k', 'K')
		fn := func(buf []byte) bool {
			if bytesContainsASCIIFold(buf, lowerBytes) {
				return true
			}
			if (needI && bytes.Contains(buf, utf8DottedCapIBytes)) ||
				(needK && bytes.Contains(buf, utf8KelvinSignBytes)) {
				return strings.Contains(strings.ToLower(string(buf)), lowNeedle)
			}
			return false
		}
		return compiledMatcher{lineBytesFn: fn, mayMatchBuf: fn}, nil
	}
	return compiledMatcher{
		lineBytesFn: func(line []byte) bool { return strings.Contains(strings.ToLower(string(line)), lowNeedle) },
	}, nil
}

func matchContentLines(data []byte, q Query, m compiledMatcher, perFileCap int, contextLines int) ([]LineMatch, int, bool) {
	if len(data) == 0 {
		return nil, 0, false
	}
	if m.mayMatchBuf != nil && !m.mayMatchBuf(data) {
		return nil, 0, false
	}

	summary := q.Output == OutputCount || q.Output == OutputFilesWithMatches
	if q.Multiline && m.isRegex {
		content := strings.ReplaceAll(string(data), "\r\n", "\n")
		if q.Output == OutputFilesWithMatches {
			if m.re.MatchString(content) {
				return nil, 1, false
			}
			return nil, 0, false
		}
		locs := m.re.FindAllStringIndex(content, -1)
		if len(locs) == 0 {
			return nil, 0, false
		}
		rawLines := strings.Split(content, "\n")
		if len(rawLines) > 0 && rawLines[len(rawLines)-1] == "" {
			rawLines = rawLines[:len(rawLines)-1]
		}
		count := 0
		truncated := false
		matchedIndices := make([]int, 0, 8)
		lineStart := 0
		lineIdx := 0
		seenLine := -1
		for _, loc := range locs {
			pos := loc[0]
			for lineIdx < len(rawLines) && lineStart+len(rawLines[lineIdx])+1 <= pos {
				lineStart += len(rawLines[lineIdx]) + 1
				lineIdx++
			}
			if lineIdx >= len(rawLines) {
				break
			}
			count++
			if summary {
				continue
			}
			if lineIdx != seenLine {
				if len(matchedIndices) == perFileCap {
					truncated = true
					break
				}
				matchedIndices = append(matchedIndices, lineIdx)
				seenLine = lineIdx
			}
		}
		if count == 0 || summary {
			return nil, count, truncated
		}
		return buildContextLineMatches(rawLines, matchedIndices, contextLines), len(matchedIndices), truncated
	}

	if contextLines == 0 || summary {
		count := 0
		truncated := false
		var lines []LineMatch
		if !summary {
			lines = make([]LineMatch, 0, min(perFileCap, 8))
		}
		lineNo := 0
		for pos := 0; pos < len(data); {
			lineNo++
			nl := bytes.IndexByte(data[pos:], '\n')
			var end, next int
			if nl < 0 {
				end = len(data)
				next = len(data)
			} else {
				end = pos + nl
				next = end + 1
			}
			line := data[pos:end]
			if len(line) > 0 && line[len(line)-1] == '\r' {
				line = line[:len(line)-1]
			}
			pos = next
			if !m.lineBytesFn(line) {
				continue
			}
			count++
			if q.Output == OutputFilesWithMatches {
				return nil, 1, false
			}
			if summary {
				continue
			}
			if len(lines) == perFileCap {
				truncated = true
				break
			}
			lines = append(lines, LineMatch{LineNumber: lineNo, Text: string(line), IsMatch: true})
		}
		if count == 0 || summary {
			return nil, count, truncated
		}
		return lines, len(lines), truncated
	}

	type lineSpan struct {
		start int
		end   int
	}
	spans := make([]lineSpan, 0, 64)
	matchedIndices := make([]int, 0, 8)
	truncated := false
	for pos := 0; pos < len(data); {
		nl := bytes.IndexByte(data[pos:], '\n')
		var end, next int
		if nl < 0 {
			end = len(data)
			next = len(data)
		} else {
			end = pos + nl
			next = end + 1
		}
		lineEnd := end
		if lineEnd > pos && data[lineEnd-1] == '\r' {
			lineEnd--
		}
		idx := len(spans)
		spans = append(spans, lineSpan{start: pos, end: lineEnd})
		line := data[pos:lineEnd]
		pos = next
		if truncated {
			if len(matchedIndices) > 0 && idx > matchedIndices[len(matchedIndices)-1]+contextLines {
				break
			}
			continue
		}
		if !m.lineBytesFn(line) {
			continue
		}
		if len(matchedIndices) == perFileCap {
			truncated = true
			continue
		}
		matchedIndices = append(matchedIndices, idx)
	}
	if len(matchedIndices) == 0 {
		return nil, 0, truncated
	}
	lineSet := make(map[int]LineMatch, len(matchedIndices)*(1+2*contextLines))
	for _, mIdx := range matchedIndices {
		from := mIdx - contextLines
		if from < 0 {
			from = 0
		}
		to := mIdx + contextLines
		if to >= len(spans) {
			to = len(spans) - 1
		}
		for j := from; j <= to; j++ {
			ln := j + 1
			prev, ok := lineSet[ln]
			if j == mIdx {
				sp := spans[j]
				lineSet[ln] = LineMatch{LineNumber: ln, Text: string(data[sp.start:sp.end]), IsMatch: true}
			} else if !ok || !prev.IsMatch {
				sp := spans[j]
				lineSet[ln] = LineMatch{LineNumber: ln, Text: string(data[sp.start:sp.end]), IsMatch: false}
			}
		}
	}
	lines := make([]LineMatch, 0, len(lineSet))
	for _, lm := range lineSet {
		lines = append(lines, lm)
	}
	sort.Slice(lines, func(i, j int) bool { return lines[i].LineNumber < lines[j].LineNumber })
	return lines, len(matchedIndices), truncated
}

func buildContextLineMatches(rawLines []string, matchedIndices []int, contextLines int) []LineMatch {
	lineSet := make(map[int]LineMatch, len(matchedIndices)*(1+2*contextLines))
	for _, mIdx := range matchedIndices {
		from := mIdx - contextLines
		if from < 0 {
			from = 0
		}
		to := mIdx + contextLines
		if to >= len(rawLines) {
			to = len(rawLines) - 1
		}
		for j := from; j <= to; j++ {
			ln := j + 1
			prev, ok := lineSet[ln]
			if j == mIdx {
				lineSet[ln] = LineMatch{LineNumber: ln, Text: rawLines[j], IsMatch: true}
			} else if !ok || !prev.IsMatch {
				lineSet[ln] = LineMatch{LineNumber: ln, Text: rawLines[j], IsMatch: false}
			}
		}
	}
	lines := make([]LineMatch, 0, len(lineSet))
	for _, lm := range lineSet {
		lines = append(lines, lm)
	}
	sort.Slice(lines, func(i, j int) bool { return lines[i].LineNumber < lines[j].LineNumber })
	return lines
}

func Run(ctx context.Context, ws *index.Workspace, root pathutil.Abs, q Query) (Result, error) {
	if q.Kind == KindGit {
		args := q.GitArgs
		if len(args) == 0 && strings.TrimSpace(q.Pattern) != "" {
			args = strings.Fields(q.Pattern)
		}
		r := root
		if r == "" && ws != nil {
			r = ws.Root()
		}
		return RunGit(ctx, r, args, q.MaxResults)
	}
	if ws != nil {
		return RunIndexed(ws, q)
	}
	return ColdSearch(string(root), q)
}

func RunIndexed(ws *index.Workspace, q Query) (Result, error) {
	ws.RecordHit()
	maxResults := clampInt(q.MaxResults, 40, 1, 200)
	contextLines := clampContext(q.ContextLines)
	perFileCap := maxResults
	if perFileCap > 50 {
		perFileCap = 50
	}
	subPrefix := normalizeSubPath(string(ws.Root()), q.SubPath)
	engine := "index-" + string(ws.Mode())

	if q.Kind == KindGlob || q.Kind == KindFuzzy {
		return runPathQuery(ws.FilesSnapshot(), subPrefix, q, maxResults, engine), nil
	}

	matcher, err := compileQueryMatcher(q)
	if err != nil {
		return Result{}, err
	}

	var candFids []uint32
	if q.Kind == KindText {
		if cands, ok := ws.LookupCandidates(q.Pattern, q.CaseSensitive); ok {
			candFids = cands
		}
	} else if matcher.re != nil {
		if cands, ok := lookupRegexCandidates(ws, matcher.re.String()); ok {
			candFids = cands
		}
	}
	files := ws.FilesSnapshot()
	if candFids == nil {
		candFids = make([]uint32, len(files))
		for i := range files {
			candFids[i] = uint32(i)
		}
	}
	if len(candFids) > 1 && (ws.OrderDirty() || q.Sort == SortMtime) {
		sort.Slice(candFids, func(i, j int) bool {
			ai, aj := int(candFids[i]), int(candFids[j])
			if ai < 0 || ai >= len(files) || aj < 0 || aj >= len(files) {
				return ai < aj
			}
			if q.Sort == SortMtime && files[ai].ModTime != files[aj].ModTime {
				return files[ai].ModTime > files[aj].ModTime
			}
			return files[ai].RelPosix < files[aj].RelPosix
		})
	}

	summary := q.Output == OutputCount || q.Output == OutputFilesWithMatches
	res := Result{Engine: engine}
	for _, ufid := range candFids {
		fid := int(ufid)
		if fid < 0 || fid >= len(files) {
			continue
		}
		rec := files[fid]
		if q.DenySensitive && (rec.Sensitive || security.IsSensitivePath(rec.RelPosix)) {
			continue
		}
		if !matchesPathFilter(rec.RelPosix, subPrefix, q) {
			continue
		}
		_, data, ok := ws.ReadFreshContent(fid)
		if !ok {
			continue
		}
		budget := maxResults - res.TotalMatches
		if !summary && budget <= 0 {
			res.Truncated = true
			break
		}
		capForFile := perFileCap
		if !summary && budget < capForFile {
			capForFile = budget
		}
		lines, cnt, fileTrunc := matchContentLines(data, q, matcher, capForFile, contextLines)
		if cnt == 0 {
			continue
		}
		if summary {
			if len(res.Files) >= maxResults {
				res.Truncated = true
				break
			}
			res.Files = append(res.Files, FileMatch{File: rec.RelPosix, Count: cnt})
			continue
		}
		if fileTrunc {
			res.Truncated = true
		}
		res.Files = append(res.Files, FileMatch{File: rec.RelPosix, Count: cnt, Lines: lines})
		res.TotalMatches += cnt
		if res.TotalMatches >= maxResults {
			res.Truncated = true
			break
		}
	}
	return res, nil
}

func ColdSearch(root string, q Query) (Result, error) {
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return Result{}, err
	}
	maxResults := clampInt(q.MaxResults, 40, 1, 200)
	contextLines := clampContext(q.ContextLines)
	perFileCap := maxResults
	if perFileCap > 50 {
		perFileCap = 50
	}
	subPrefix := normalizeSubPath(absRoot, q.SubPath)
	rels, _, err := index.WalkWorkspaceFiles(pathutil.Abs(absRoot), false)
	if err != nil {
		return Result{}, err
	}

	if q.Kind == KindGlob || q.Kind == KindFuzzy {
		recs := make([]index.FileRecord, len(rels))
		for i, rel := range rels {
			var mtime int64
			if q.Sort == SortMtime {
				if st, sErr := os.Stat(filepath.Join(absRoot, filepath.FromSlash(rel))); sErr == nil {
					mtime = st.ModTime().UnixNano()
				}
			}
			recs[i] = index.FileRecord{
				RelPosix:  rel,
				ModTime:   mtime,
				Sensitive: security.IsSensitivePath(rel),
			}
		}
		return runPathQuery(recs, subPrefix, q, maxResults, "cold-parallel"), nil
	}

	matcher, err := compileQueryMatcher(q)
	if err != nil {
		return Result{}, err
	}

	filtered := make([]string, 0, len(rels))
	for _, rel := range rels {
		if q.DenySensitive && security.IsSensitivePath(rel) {
			continue
		}
		if matchesPathFilter(rel, subPrefix, q) {
			filtered = append(filtered, rel)
		}
	}

	type hit struct {
		idx       int
		mtime     int64
		fm        FileMatch
		truncated bool
	}
	workers := runtime.NumCPU()
	if workers > 8 {
		workers = 8
	}
	if workers < 1 {
		workers = 1
	}
	jobs := make(chan int, len(filtered))
	for i := range filtered {
		jobs <- i
	}
	close(jobs)

	var mu sync.Mutex
	var hits []hit
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				rel := filtered[idx]
				abs := filepath.Join(absRoot, filepath.FromSlash(rel))
				st, sErr := os.Stat(abs)
				if sErr != nil || st.Size() == 0 || st.Size() > maxFileBytes {
					continue
				}
				data, rErr := os.ReadFile(abs)
				if rErr != nil || len(data) == 0 || ignore.LikelyBinary(data) {
					continue
				}
				lines, cnt, fTrunc := matchContentLines(data, q, matcher, perFileCap, contextLines)
				if cnt == 0 {
					continue
				}
				mu.Lock()
				hits = append(hits, hit{
					idx:       idx,
					mtime:     st.ModTime().UnixNano(),
					fm:        FileMatch{File: rel, Count: cnt, Lines: lines},
					truncated: fTrunc,
				})
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	sort.Slice(hits, func(i, j int) bool {
		if q.Sort == SortMtime && hits[i].mtime != hits[j].mtime {
			return hits[i].mtime > hits[j].mtime
		}
		return hits[i].idx < hits[j].idx
	})

	summary := q.Output == OutputCount || q.Output == OutputFilesWithMatches
	res := Result{Engine: "cold-parallel"}
	for _, h := range hits {
		if summary {
			if len(res.Files) >= maxResults {
				res.Truncated = true
				break
			}
			res.Files = append(res.Files, FileMatch{File: h.fm.File, Count: h.fm.Count})
			continue
		}
		if res.TotalMatches >= maxResults {
			res.Truncated = true
			break
		}
		remain := maxResults - res.TotalMatches
		fm := h.fm
		if fm.Count > remain {
			trimmed := make([]LineMatch, 0, len(fm.Lines))
			kept := 0
			for _, l := range fm.Lines {
				if l.IsMatch {
					if kept >= remain {
						res.Truncated = true
						continue
					}
					kept++
				}
				trimmed = append(trimmed, l)
			}
			fm.Lines = trimmed
			fm.Count = kept
		}
		if h.truncated {
			res.Truncated = true
		}
		res.Files = append(res.Files, fm)
		res.TotalMatches += fm.Count
	}
	return res, nil
}

func runPathQuery(files []index.FileRecord, subPrefix string, q Query, maxResults int, engine string) Result {
	if q.Kind == KindFuzzy {
		return rankFuzzyRecords(files, subPrefix, q, maxResults, engine)
	}
	res := Result{Engine: engine}
	pat := q.Pattern
	var matches []index.FileRecord
	for _, rec := range files {
		if rec.Size < 0 {
			continue
		}
		if q.DenySensitive && (rec.Sensitive || security.IsSensitivePath(rec.RelPosix)) {
			continue
		}
		if !matchesPathFilter(rec.RelPosix, subPrefix, q) {
			continue
		}
		matched := ignore.GlobMatch(pat, rec.RelPosix)
		if !matched && !strings.Contains(pat, "/") {
			matched = ignore.GlobMatch(pat, filepath.Base(rec.RelPosix))
		}
		if !matched {
			continue
		}
		matches = append(matches, rec)
	}
	if q.Sort == SortMtime {
		sort.Slice(matches, func(i, j int) bool {
			if matches[i].ModTime != matches[j].ModTime {
				return matches[i].ModTime > matches[j].ModTime
			}
			return matches[i].RelPosix < matches[j].RelPosix
		})
	}
	for _, rec := range matches {
		if len(res.Files) >= maxResults {
			res.Truncated = true
			break
		}
		res.Files = append(res.Files, FileMatch{File: rec.RelPosix, Count: 1})
	}
	res.TotalMatches = len(res.Files)
	return res
}

func lookupRegexCandidates(ws *index.Workspace, reStr string) ([]uint32, bool) {
	parsed, err := syntax.Parse(reStr, syntax.Perl)
	if err != nil {
		return nil, false
	}
	return evalRegexCandidates(ws, parsed)
}

func evalRegexCandidates(ws *index.Workspace, re *syntax.Regexp) ([]uint32, bool) {
	if re == nil {
		return nil, false
	}
	switch re.Op {
	case syntax.OpNoMatch:
		return []uint32{}, true
	case syntax.OpLiteral:
		lit := string(re.Rune)
		caseSensitive := (re.Flags & syntax.FoldCase) == 0
		if !strings.ContainsAny(lit, "\r\n") {
			return ws.LookupCandidates(lit, caseSensitive)
		}
		var acc []uint32
		hasConstraint := false
		for _, seg := range strings.FieldsFunc(lit, func(r rune) bool { return r == '\r' || r == '\n' }) {
			cands, ok := ws.LookupCandidates(seg, caseSensitive)
			if !ok {
				continue
			}
			if !hasConstraint {
				acc = cands
				hasConstraint = true
			} else {
				acc = intersectSortedU32(acc, cands)
			}
			if len(acc) == 0 {
				return []uint32{}, true
			}
		}
		return acc, hasConstraint
	case syntax.OpCapture, syntax.OpPlus:
		if len(re.Sub) == 1 {
			return evalRegexCandidates(ws, re.Sub[0])
		}
		return nil, false
	case syntax.OpRepeat:
		if re.Min >= 1 && len(re.Sub) == 1 {
			return evalRegexCandidates(ws, re.Sub[0])
		}
		return nil, false
	case syntax.OpConcat:
		var acc []uint32
		hasConstraint := false
		for _, sub := range re.Sub {
			cands, ok := evalRegexCandidates(ws, sub)
			if !ok {
				continue
			}
			if !hasConstraint {
				acc = cands
				hasConstraint = true
			} else {
				acc = intersectSortedU32(acc, cands)
			}
			if len(acc) == 0 {
				return []uint32{}, true
			}
		}
		return acc, hasConstraint
	case syntax.OpAlternate:
		if len(re.Sub) == 0 {
			return nil, false
		}
		var acc []uint32
		for i, sub := range re.Sub {
			cands, ok := evalRegexCandidates(ws, sub)
			if !ok {
				return nil, false
			}
			if i == 0 {
				acc = cands
			} else {
				acc = unionSortedU32(acc, cands)
			}
		}
		return acc, true
	default:
		return nil, false
	}
}

func intersectSortedU32(a, b []uint32) []uint32 {
	if len(a) == 0 || len(b) == 0 {
		return []uint32{}
	}
	if len(b) < len(a) {
		a, b = b, a
	}
	out := make([]uint32, 0, len(a))
	if len(b) >= len(a)*4 {
		j := 0
		nb := len(b)
		for _, target := range a {
			if j >= nb {
				break
			}
			if b[j] < target {
				step := 1
				for j+step < nb && b[j+step] < target {
					j += step
					step <<= 1
				}
				hi := j + step
				if hi >= nb {
					hi = nb - 1
				}
				lo := j + 1
				for lo < hi {
					mid := lo + (hi-lo)>>1
					if b[mid] < target {
						lo = mid + 1
					} else {
						hi = mid
					}
				}
				j = lo
			}
			if j < nb && b[j] == target {
				out = append(out, target)
				j++
			}
		}
		return out
	}
	i, j := 0, 0
	for i < len(a) && j < len(b) {
		if a[i] == b[j] {
			out = append(out, a[i])
			i++
			j++
		} else if a[i] < b[j] {
			i++
		} else {
			j++
		}
	}
	return out
}

func unionSortedU32(a, b []uint32) []uint32 {
	out := make([]uint32, 0, len(a)+len(b))
	i, j := 0, 0
	for i < len(a) && j < len(b) {
		if a[i] == b[j] {
			out = append(out, a[i])
			i++
			j++
		} else if a[i] < b[j] {
			out = append(out, a[i])
			i++
		} else {
			out = append(out, b[j])
			j++
		}
	}
	out = append(out, a[i:]...)
	out = append(out, b[j:]...)
	return out
}
