package filters

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
)

var (
	templateISOTSRE    = regexp.MustCompile(`\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b`)
	templateClockTSRE  = regexp.MustCompile(`\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b`)
	templateUUIDRE     = regexp.MustCompile(`(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b`)
	templateHexAddrRE  = regexp.MustCompile(`(?i)\b0x[0-9a-f]+\b`)
	templateDurationRE = regexp.MustCompile(`(?i)\b\d+(?:\.\d+)?\s*(?:ms|µs|us|ns|s)\b`)
	templateNumberRE   = regexp.MustCompile(`\b\d+(?:\.\d+)?\b`)
	templateSpacesRE   = regexp.MustCompile(`\s+`)
)

// TemplateFoldResult reports the outcome of CollapseRepetitiveLogTemplates.
type TemplateFoldResult struct {
	Folded            bool
	Text              string
	RawBytes          int
	FoldedBytes       int
	SavedBytes        int
	BlockGroupsFolded int
	LineGroupsFolded  int
	FoldedLines       int
}

func normalizeLogTemplateLine(line string, isAnchor bool) string {
	trimmed := strings.TrimSpace(line)
	if trimmed == "" {
		return ""
	}
	s := templateISOTSRE.ReplaceAllString(trimmed, "<TS>")
	s = templateClockTSRE.ReplaceAllString(s, "<TIME>")
	s = templateUUIDRE.ReplaceAllString(s, "<UUID>")
	s = templateHexAddrRE.ReplaceAllString(s, "<HEX>")
	s = templateDurationRE.ReplaceAllString(s, "<DUR>")
	if !isAnchor {
		s = templateNumberRE.ReplaceAllString(s, "<NUM>")
	}
	return templateSpacesRE.ReplaceAllString(s, " ")
}

func isRedundantPeriodicSlice(arr []string, start, length int) bool {
	half := length / 2
	for p := 1; p < length; p++ {
		matches := true
		for j := p; j < length; j++ {
			if arr[start+j] != arr[start+(j%p)] {
				matches = false
				break
			}
		}
		if !matches {
			continue
		}
		if p <= half {
			return true
		}
		if start+length < len(arr) && arr[start+length] == arr[start+(length%p)] {
			return true
		}
	}
	return false
}

// CollapseRepetitiveLogTemplates mirrors upstream collapseRepetitiveLogTemplates:
//  1. Multi-line block self-repeat folding (2..10 lines, occurrences >= 3).
//  2. Non-contiguous single-line template clustering (occurrences >= 4).
//  3. Protects unique failure anchors, test totals, and TAP directives.
//  4. Anti-bloat guard: applies only when UTF-8 bytes strictly decrease and
//     either saves >= 128 B or folds >= 3 redundant items.
func CollapseRepetitiveLogTemplates(text string) TemplateFoldResult {
	const (
		safeMinBlock      = 2
		safeMaxBlock      = 10
		safeMinBlockCount = 3
		safeMinLineCount  = 4
		safeMinSavedBytes = 128
		safeMinFolded     = 3
	)
	if text == "" {
		return TemplateFoldResult{}
	}
	normalized := text
	if strings.ContainsRune(normalized, '\r') {
		normalized = strings.ReplaceAll(normalized, "\r\n", "\n")
		normalized = strings.ReplaceAll(normalized, "\r", "\n")
	}
	rawBytes := len(normalized)
	empty := TemplateFoldResult{
		Folded:      false,
		Text:        text,
		RawBytes:    rawBytes,
		FoldedBytes: rawBytes,
	}
	rawLines := strings.Split(normalized, "\n")
	n := len(rawLines)
	minLines := safeMinLineCount
	if prod := safeMinBlock * safeMinBlockCount; prod < minLines {
		minLines = prod
	}
	if n < minLines {
		return empty
	}

	isAnchor := make([]bool, n)
	isTotal := make([]bool, n)
	normLines := make([]string, n)
	lineFreq := make(map[string]int, n/2+1)

	for i, raw := range rawLines {
		total := testTotalLineRE.MatchString(raw) || IsTapDirectiveResultLine(raw)
		anchor := !total && IsFailureAnchorLine(raw, true)
		isTotal[i] = total
		isAnchor[i] = anchor
		norm := normalizeLogTemplateLine(raw, anchor)
		normLines[i] = norm
		if norm != "" && !total {
			lineFreq[norm]++
		}
	}

	// Pass 1: Multi-line block self-repeat folding (longest non-periodic 2..10 line blocks first)
	blockAction := make([]uint8, n) // 0=normal, 1=kept first block, 2=suppressed repeat
	blockMarkerAfter := make(map[int]string)
	blockGroupsFolded := 0
	blockSuppressedOccurrences := 0
	blockSuppressedLines := 0

	type blockBucket struct {
		starts  []int
		lastEnd int
	}

	for L := safeMaxBlock; L >= safeMinBlock; L-- {
		buckets := make(map[string]*blockBucket)
		for i := 0; i <= n-L; i++ {
			if blockAction[i] != 0 {
				continue
			}
			headNorm := normLines[i]
			if headNorm == "" || lineFreq[headNorm] < safeMinBlockCount {
				continue
			}
			if normLines[i+L-1] == "" {
				continue
			}
			valid := true
			nonEmptyCount := 0
			for j := 0; j < L; j++ {
				idx := i + j
				if blockAction[idx] != 0 || isTotal[idx] {
					valid = false
					break
				}
				if normLines[idx] != "" {
					nonEmptyCount++
				}
			}
			if !valid || nonEmptyCount < 2 {
				continue
			}
			if isRedundantPeriodicSlice(normLines, i, L) {
				continue
			}

			sig := strings.Join(normLines[i:i+L], "\n")
			b := buckets[sig]
			if b == nil {
				buckets[sig] = &blockBucket{starts: []int{i}, lastEnd: i + L}
			} else if i >= b.lastEnd {
				b.starts = append(b.starts, i)
				b.lastEnd = i + L
			}
		}

		var winners [][]int
		for _, b := range buckets {
			if len(b.starts) >= safeMinBlockCount {
				winners = append(winners, b.starts)
			}
		}
		if len(winners) == 0 {
			continue
		}
		sort.Slice(winners, func(a, b int) bool {
			if len(winners[a]) != len(winners[b]) {
				return len(winners[a]) > len(winners[b])
			}
			return winners[a][0] < winners[b][0]
		})

		for _, starts := range winners {
			var validStarts []int
			for _, s := range starts {
				free := true
				for j := 0; j < L; j++ {
					if blockAction[s+j] != 0 {
						free = false
						break
					}
				}
				if free {
					validStarts = append(validStarts, s)
				}
			}
			if len(validStarts) < safeMinBlockCount {
				continue
			}

			firstStart := validStarts[0]
			lastStart := validStarts[len(validStarts)-1]
			for j := 0; j < L; j++ {
				blockAction[firstStart+j] = 1
			}
			for k := 1; k < len(validStarts); k++ {
				st := validStarts[k]
				for j := 0; j < L; j++ {
					blockAction[st+j] = 2
				}
			}

			lastDiffHint := ""
			for j := 0; j < L; j++ {
				aLine := rawLines[firstStart+j]
				bLine := rawLines[lastStart+j]
				if aLine != bLine {
					cleanDiff := templateSpacesRE.ReplaceAllString(strings.TrimSpace(bLine), " ")
					runes := []rune(cleanDiff)
					if len(runes) > 110 {
						lastDiffHint = string(runes[:107]) + "..."
					} else {
						lastDiffHint = cleanDiff
					}
					break
				}
			}
			marker := fmt.Sprintf("... [similar block repeated ×%d total]", len(validStarts))
			if lastDiffHint != "" {
				marker = fmt.Sprintf("... [similar block repeated ×%d total; last: %s]", len(validStarts), lastDiffHint)
			}
			blockMarkerAfter[firstStart+L-1] = marker
			blockGroupsFolded++
			blockSuppressedOccurrences += len(validStarts) - 1
			blockSuppressedLines += (len(validStarts) - 1) * L
		}
	}

	type stageItem struct {
		raw      string
		norm     string
		isTotal  bool
		isAnchor bool
		locked   bool
	}
	stage1 := make([]stageItem, 0, n)
	prevSuppressed := false
	for i := 0; i < n; i++ {
		act := blockAction[i]
		if act == 2 {
			prevSuppressed = true
			continue
		}
		if prevSuppressed && strings.TrimSpace(rawLines[i]) == "" {
			prevSuppressed = false
			continue
		}
		prevSuppressed = false
		stage1 = append(stage1, stageItem{
			raw:      rawLines[i],
			norm:     normLines[i],
			isTotal:  isTotal[i],
			isAnchor: isAnchor[i],
			locked:   act == 1,
		})
		if marker, ok := blockMarkerAfter[i]; ok {
			stage1 = append(stage1, stageItem{
				raw:    marker,
				locked: true,
			})
		}
	}

	// Pass 2: Non-contiguous single-line template clustering (occurrences >= safeMinLineCount)
	tplBuckets := make(map[string][]int)
	var tplOrder []string
	for i, item := range stage1 {
		if item.locked || item.isTotal || item.norm == "" {
			continue
		}
		if _, exists := tplBuckets[item.norm]; !exists {
			tplOrder = append(tplOrder, item.norm)
		}
		tplBuckets[item.norm] = append(tplBuckets[item.norm], i)
	}

	suppressIdx := make([]bool, len(stage1))
	insertAfter := make(map[int][]string)
	insertBefore := make(map[int][]string)
	lineGroupsFolded := 0
	singleLinesSuppressed := 0

	for _, key := range tplOrder {
		idxs := tplBuckets[key]
		if len(idxs) < safeMinLineCount {
			continue
		}
		firstIdx := idxs[0]
		lastIdx := idxs[len(idxs)-1]
		keepLast := stage1[lastIdx].raw != stage1[firstIdx].raw
		keptCount := 1
		if keepLast {
			keptCount = 2
		}
		foldedInGroup := len(idxs) - keptCount
		if foldedInGroup <= 0 {
			continue
		}

		for k := 1; k < len(idxs); k++ {
			idx := idxs[k]
			if keepLast && idx == lastIdx {
				continue
			}
			suppressIdx[idx] = true
		}
		marker := fmt.Sprintf("... [×%d similar lines folded]", foldedInGroup)
		if keepLast {
			insertBefore[lastIdx] = append(insertBefore[lastIdx], marker)
		} else {
			insertAfter[firstIdx] = append(insertAfter[firstIdx], marker)
		}
		lineGroupsFolded++
		singleLinesSuppressed += foldedInGroup
	}

	totalFoldedItems := blockSuppressedOccurrences + singleLinesSuppressed
	totalFoldedLines := blockSuppressedLines + singleLinesSuppressed
	if totalFoldedItems == 0 {
		return empty
	}

	outLines := make([]string, 0, len(stage1))
	for i, item := range stage1 {
		if suppressIdx[i] {
			continue
		}
		if pre := insertBefore[i]; len(pre) > 0 {
			outLines = append(outLines, pre...)
		}
		outLines = append(outLines, item.raw)
		if post := insertAfter[i]; len(post) > 0 {
			outLines = append(outLines, post...)
		}
	}

	candidate := strings.Join(outLines, "\n")
	foldedBytes := len(candidate)
	savedBytes := rawBytes - foldedBytes
	if !(foldedBytes < rawBytes && (savedBytes >= safeMinSavedBytes || totalFoldedItems >= safeMinFolded)) {
		return empty
	}

	return TemplateFoldResult{
		Folded:            true,
		Text:              candidate,
		RawBytes:          rawBytes,
		FoldedBytes:       foldedBytes,
		SavedBytes:        savedBytes,
		BlockGroupsFolded: blockGroupsFolded,
		LineGroupsFolded:  lineGroupsFolded,
		FoldedLines:       totalFoldedLines,
	}
}
