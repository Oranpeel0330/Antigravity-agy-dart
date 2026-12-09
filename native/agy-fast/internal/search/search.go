package search

import (
	"bytes"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"

	"agy-dart/native/agy-fast/internal/ignore"
	"agy-dart/native/agy-fast/internal/index"
)

type Query struct {
	Type          string `json:"type"` // text | regex | glob | fuzzy
	Pattern       string `json:"pattern"`
	Path          string `json:"path,omitempty"`
	Glob          string `json:"glob,omitempty"`
	FileType      string `json:"fileType,omitempty"`
	CaseSensitive *bool  `json:"caseSensitive,omitempty"`
	ContextLines  int    `json:"contextLines,omitempty"`
	MaxResults    int    `json:"maxResults,omitempty"`
	OutputMode    string `json:"outputMode,omitempty"` // content | files_with_matches | count
	DenySensitive bool   `json:"denySensitive,omitempty"`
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
	Engine       string      `json:"engine"` // cold-parallel | index-full | index-trigram-only
}

func (q Query) isCaseSensitive() bool {
	if q.CaseSensitive == nil {
		return true
	}
	return *q.CaseSensitive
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

func compileQueryMatcher(q Query) (func(line string) bool, error) {
	cs := q.isCaseSensitive()
	if q.Type == "regex" {
		pat := q.Pattern
		if !cs {
			pat = "(?i)" + pat
		}
		re, err := regexp.Compile(pat)
		if err != nil {
			return nil, err
		}
		return re.MatchString, nil
	}
	if cs {
		needle := q.Pattern
		return func(line string) bool { return strings.Contains(line, needle) }, nil
	}
	lowNeedle := strings.ToLower(q.Pattern)
	return func(line string) bool { return strings.Contains(strings.ToLower(line), lowNeedle) }, nil
}

func matchContentLines(data []byte, q Query, matchFn func(string) bool, perFileCap int, contextLines int) ([]LineMatch, int, bool) {
	if q.Type == "text" && q.isCaseSensitive() {
		if !bytes.Contains(data, []byte(q.Pattern)) {
			return nil, 0, false
		}
	}
	content := string(data)
	rawLines := strings.Split(content, "\n")
	if len(rawLines) > 0 && rawLines[len(rawLines)-1] == "" {
		rawLines = rawLines[:len(rawLines)-1]
	}
	for i := range rawLines {
		rawLines[i] = strings.TrimSuffix(rawLines[i], "\r")
	}

	summary := q.OutputMode == "count" || q.OutputMode == "files_with_matches"
	count := 0
	truncated := false
	matchedIndices := make([]int, 0, 8)
	for i, line := range rawLines {
		if !matchFn(line) {
			continue
		}
		count++
		if q.OutputMode == "files_with_matches" {
			return nil, 1, false
		}
		if summary {
			continue
		}
		if len(matchedIndices) == perFileCap {
			truncated = true
			break
		}
		matchedIndices = append(matchedIndices, i)
	}
	if count == 0 || summary {
		return nil, count, truncated
	}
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
	return lines, len(matchedIndices), truncated
}

// RunIndexed answers a query using a built Workspace (full or trigram-only tier).
func RunIndexed(ws *index.Workspace, q Query) (Result, error) {
	ws.RecordHit()
	maxResults := clampInt(q.MaxResults, 40, 1, 200)
	contextLines := clampInt(q.ContextLines, 0, 0, 5)
	perFileCap := maxResults
	if perFileCap > 50 {
		perFileCap = 50
	}
	subPrefix := normalizeSubPath(ws.Root(), q.Path)
	engine := "index-" + string(ws.Mode())

	if q.Type == "glob" || q.Type == "fuzzy" {
		return runPathQuery(ws.FilesSnapshot(), subPrefix, q, maxResults, engine), nil
	}

	matchFn, err := compileQueryMatcher(q)
	if err != nil {
		return Result{}, err
	}

	var candFids []uint32
	if q.Type == "text" {
		if cands, ok := ws.LookupCandidates(q.Pattern, q.isCaseSensitive()); ok {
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
	// Re-sort candidates by RelPosix only when Invalidate appended files out of order.
	if len(candFids) > 1 && ws.OrderDirty() {
		sort.Slice(candFids, func(i, j int) bool {
			ai, aj := int(candFids[i]), int(candFids[j])
			if ai < 0 || ai >= len(files) || aj < 0 || aj >= len(files) {
				return ai < aj
			}
			return files[ai].RelPosix < files[aj].RelPosix
		})
	}

	summary := q.OutputMode == "count" || q.OutputMode == "files_with_matches"
	res := Result{Engine: engine}
	for _, ufid := range candFids {
		fid := int(ufid)
		if fid < 0 || fid >= len(files) {
			continue
		}
		rec := files[fid]
		if q.DenySensitive && rec.Sensitive {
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
		lines, cnt, fileTrunc := matchContentLines(data, q, matchFn, capForFile, contextLines)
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

// ColdSearch runs a zero-subprocess parallel scan across the workspace before any index is built.
func ColdSearch(root string, q Query) (Result, error) {
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return Result{}, err
	}
	maxResults := clampInt(q.MaxResults, 40, 1, 200)
	contextLines := clampInt(q.ContextLines, 0, 0, 5)
	perFileCap := maxResults
	if perFileCap > 50 {
		perFileCap = 50
	}
	subPrefix := normalizeSubPath(absRoot, q.Path)
	rels, _, err := index.WalkWorkspaceFiles(absRoot, false)
	if err != nil {
		return Result{}, err
	}

	if q.Type == "glob" || q.Type == "fuzzy" {
		recs := make([]index.FileRecord, len(rels))
		for i, rel := range rels {
			recs[i] = index.FileRecord{RelPosix: rel, Sensitive: ignore.IsSensitivePath(rel)}
		}
		return runPathQuery(recs, subPrefix, q, maxResults, "cold-parallel"), nil
	}

	matchFn, err := compileQueryMatcher(q)
	if err != nil {
		return Result{}, err
	}

	filtered := make([]string, 0, len(rels))
	for _, rel := range rels {
		if q.DenySensitive && ignore.IsSensitivePath(rel) {
			continue
		}
		if matchesPathFilter(rel, subPrefix, q) {
			filtered = append(filtered, rel)
		}
	}

	type hit struct {
		idx       int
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
				if sErr != nil || st.Size() == 0 || st.Size() > ignore.MaxFileBytes {
					continue
				}
				data, rErr := os.ReadFile(abs)
				if rErr != nil || len(data) == 0 || ignore.IsLikelyBinary(data) {
					continue
				}
				lines, cnt, fTrunc := matchContentLines(data, q, matchFn, perFileCap, contextLines)
				if cnt == 0 {
					continue
				}
				mu.Lock()
				hits = append(hits, hit{
					idx:       idx,
					fm:        FileMatch{File: rel, Count: cnt, Lines: lines},
					truncated: fTrunc,
				})
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	sort.Slice(hits, func(i, j int) bool { return hits[i].idx < hits[j].idx })

	summary := q.OutputMode == "count" || q.OutputMode == "files_with_matches"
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
			// Trim lines to remaining match budget.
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
	res := Result{Engine: engine}
	if q.Type == "glob" {
		pat := q.Pattern
		for _, rec := range files {
			if q.DenySensitive && rec.Sensitive {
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
			if len(res.Files) >= maxResults {
				res.Truncated = true
				break
			}
			res.Files = append(res.Files, FileMatch{File: rec.RelPosix, Count: 1})
		}
		res.TotalMatches = len(res.Files)
		return res
	}
	// Fuzzy subsequence scoring on basename + rel path
	type scored struct {
		rel   string
		score int
	}
	pat := strings.ToLower(q.Pattern)
	var cands []scored
	for _, rec := range files {
		if q.DenySensitive && rec.Sensitive {
			continue
		}
		if !matchesPathFilter(rec.RelPosix, subPrefix, q) {
			continue
		}
		sc := fuzzyScore(pat, strings.ToLower(rec.RelPosix))
		if sc > 0 {
			cands = append(cands, scored{rel: rec.RelPosix, score: sc})
		}
	}
	sort.Slice(cands, func(i, j int) bool {
		if cands[i].score != cands[j].score {
			return cands[i].score > cands[j].score
		}
		return cands[i].rel < cands[j].rel
	})
	if len(cands) > maxResults {
		cands = cands[:maxResults]
		res.Truncated = true
	}
	for _, c := range cands {
		res.Files = append(res.Files, FileMatch{File: c.rel, Count: c.score})
	}
	res.TotalMatches = len(res.Files)
	return res
}

func fuzzyScore(pat, s string) int {
	if pat == "" {
		return 1
	}
	if strings.Contains(s, pat) {
		return 1000 - len(s)
	}
	pi := 0
	score := 0
	prev := -2
	for si := 0; si < len(s) && pi < len(pat); si++ {
		if s[si] == pat[pi] {
			score += 10
			if si == prev+1 {
				score += 15
			}
			if si == 0 || s[si-1] == '/' || s[si-1] == '-' || s[si-1] == '_' || s[si-1] == '.' {
				score += 12
			}
			prev = si
			pi++
		}
	}
	if pi < len(pat) {
		return 0
	}
	return score
}
