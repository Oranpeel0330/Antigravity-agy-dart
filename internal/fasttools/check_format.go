package fasttools

import (
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"agy-dart/internal/filters"
	"agy-dart/internal/security"
	"agy-dart/internal/utf8cap"
)

var (
	genericFieldLineRE = regexp.MustCompile(`^([^\s:=]{1,128})\s*[:=]`)
	genericBoolFieldRE = regexp.MustCompile(`(?i)[:=]\s*(?:true|false)\b`)
	genericDiagWarnRE  = regexp.MustCompile(`(?i)\bwarn(?:ing)?\b|\bdeprecated\b|警告|错误`)
	summaryLineRE      = regexp.MustCompile(`(?i)\b(?:passed|tests?|specs?|suites?|ok|warnings?|errors?|built in|compiled|done in|finished)\b`)
	decisionLineRE     = regexp.MustCompile(`(?i)(?:allowed|approved|authorized|permitted|denied|blocked|forbidden|rollout|release|deploy|publish|gate)["']?\s*[:=]\s*["']?(?:true|false|yes|no|0|1|allow(?:ed)?|deny|denied|blocked|approved|rejected)\b|(?:禁止|不得|不允许|不要|暂停|暂缓|允许|批准)(?:上线|发布|发版|部署)|\bdo not (?:deploy|release|publish|ship)\b`)
)

func fitsToolBudget(s string, maxChars, maxBytes int) bool {
	return utf8.RuneCountInString(s) <= maxChars && utf8cap.EscapedLen(s) <= maxBytes
}

func fitToolText(text string, maxChars, maxBytes int, keepTail, inline bool) string {
	if maxChars <= 0 || maxBytes <= 0 {
		return ""
	}
	if fitsToolBudget(text, maxChars, maxBytes) {
		return text
	}
	limit := maxChars
	if maxBytes < limit {
		limit = maxBytes
	}
	marker := ""
	if !inline && limit >= 64 {
		marker = "\n... [truncated] ...\n"
	} else if limit >= 6 {
		marker = "..."
	}
	markerRunes := utf8.RuneCountInString(marker)
	markerEsc := utf8cap.EscapedLen(marker)
	if markerRunes > maxChars || markerEsc > maxBytes {
		return utf8cap.TruncateEscaped(text, utf8cap.Budget(maxBytes))
	}

	runes := []rune(text)
	lo := 0
	hi := len(runes)
	if maxAvail := maxChars - markerRunes; maxAvail < hi {
		hi = maxAvail
	}
	fitted := marker
	for lo <= hi {
		size := (lo + hi) / 2
		var cand string
		if keepTail {
			headSize := size / 2
			tailSize := size - headSize
			if headSize+tailSize >= len(runes) {
				cand = text
			} else {
				cand = string(runes[:headSize]) + marker + string(runes[len(runes)-tailSize:])
			}
		} else {
			if size >= len(runes) {
				cand = text
			} else {
				cand = string(runes[:size]) + marker
			}
		}
		if fitsToolBudget(cand, maxChars, maxBytes) {
			fitted = cand
			lo = size + 1
		} else {
			hi = size - 1
		}
	}
	return fitted
}

func normalizeDecisionKey(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range strings.ToLower(s) {
		switch r {
		case ' ', '\t', '\r', '\n', '"', '\'':
			continue
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

type decisionSpan struct {
	first int
	last  int
}

// formatGenericPassingOutput preserves short custom-check receipts verbatim,
// flags omissions when oversized, and preserves conflicting rollout/permission
// decision lines (EN & ZH) in original order within exact utf8cap.EscapedLen
// and rune budgets.
func formatGenericPassingOutput(output string, maxBytes, maxChars int) string {
	if maxBytes <= 0 || maxChars <= 0 {
		return ""
	}
	if fitsToolBudget(output, maxChars, maxBytes) {
		return output
	}
	rawLines := strings.Split(strings.ReplaceAll(output, "\r\n", "\n"), "\n")
	lines := make([]string, 0, len(rawLines))
	for _, l := range rawLines {
		t := strings.TrimSpace(l)
		if t != "" {
			lines = append(lines, t)
		}
	}
	if len(lines) == 0 {
		return ""
	}

	limit := maxChars
	if maxBytes < limit {
		limit = maxBytes
	}
	notice := "..."
	if limit >= 120 {
		notice = "[output omitted, run_checks outputMode=full if safe]\n"
	} else if limit >= 40 {
		notice = "[omitted]\n"
	}
	chars := maxChars - utf8.RuneCountInString(notice)
	bytes := maxBytes - utf8cap.EscapedLen(notice)
	if chars <= 0 || bytes <= 0 {
		return fitToolText(notice, maxChars, maxBytes, false, true)
	}

	priority := map[int]bool{len(lines) - 1: true}
	decisions := make(map[string]*decisionSpan)
	decisionRows := make(map[string]int)
	var diagnostics []int
	latest := make(map[string]int)
	var summaries []int
	var selected []string

	for i, line := range lines {
		fieldMatch := genericFieldLineRE.FindStringSubmatch(line)
		if fieldMatch != nil {
			latest[fieldMatch[1]] = i
		}
		if matches := decisionLineRE.FindAllString(line, -1); len(matches) > 0 {
			for _, m := range matches {
				key := normalizeDecisionKey(m)
				if span, ok := decisions[key]; ok {
					span.last = i
				} else {
					decisions[key] = &decisionSpan{first: i, last: i}
				}
			}
			decisionRows[line] = i
			priority[i] = true
			selected = append(selected, line)
		} else if genericDiagWarnRE.MatchString(line) || filters.IsFailureAnchorLine(line, false) || filters.HasTapDirective(line) {
			diagnostics = append(diagnostics, i)
			priority[i] = true
			selected = append(selected, line)
		} else if fieldMatch != nil && genericBoolFieldRE.MatchString(line) {
			priority[i] = true
			selected = append(selected, line)
		} else if summaryLineRE.MatchString(line) {
			summaries = append(summaries, i)
			selected = append(selected, line)
		} else if i == 0 || fieldMatch != nil || priority[i] {
			selected = append(selected, line)
		}
	}

	body := strings.Join(selected, "\n")
	if fitsToolBudget(body, chars, bytes) {
		return notice + body
	}

	// Collapse repeated progress fields before trimming diagnostics or boolean decisions.
	reduced := map[int]bool{0: true}
	for idx := range priority {
		reduced[idx] = true
	}
	if len(summaries) > 0 {
		start := len(summaries) - 2
		if start < 0 {
			start = 0
		}
		for _, idx := range summaries[start:] {
			reduced[idx] = true
		}
	}
	for _, idx := range latest {
		reduced[idx] = true
	}

	var compactLines []string
	var anchorLines []string
	for i, line := range lines {
		if reduced[i] {
			compactLines = append(compactLines, line)
		}
		if priority[i] {
			anchorLines = append(anchorLines, line)
		}
	}
	compact := strings.Join(compactLines, "\n")
	if fitsToolBudget(compact, chars, bytes) {
		return notice + compact
	}

	anchors := strings.Join(anchorLines, "\n")
	if len(decisions) > 0 && !fitsToolBudget(anchors, chars, bytes) {
		// Select whole lines newest first within exact JSON-escaped byte + rune budget,
		// then emit them in original order.
		kept := make(map[int]bool)
		remainingChars := chars
		remainingBytes := bytes
		take := func(i int) {
			if i < 0 || i >= len(lines) || kept[i] {
				return
			}
			sepChars := 0
			sepBytes := 0
			if len(kept) > 0 {
				sepChars = 1
				sepBytes = 2 // JSON-escaped "\n"
			}
			lineChars := utf8.RuneCountInString(lines[i]) + sepChars
			if lineChars > remainingChars {
				return
			}
			lineBytes := utf8cap.EscapedLen(lines[i]) + sepBytes
			if lineBytes > remainingBytes {
				return
			}
			kept[i] = true
			remainingChars -= lineChars
			remainingBytes -= lineBytes
		}

		spans := make([]decisionSpan, 0, len(decisions))
		for _, s := range decisions {
			spans = append(spans, *s)
		}
		sort.Slice(spans, func(a, b int) bool {
			if spans[a].last != spans[b].last {
				return spans[a].last > spans[b].last
			}
			return spans[a].first > spans[b].first
		})
		for _, span := range spans {
			take(span.last)
		}
		for _, span := range spans {
			take(span.first)
		}
		take(len(lines) - 1)
		take(0)
		for _, idx := range diagnostics {
			take(idx)
		}
		for i := len(lines) - 1; i >= 0; i-- {
			if decisionRows[lines[i]] == i {
				take(i)
			}
		}
		latestIdxs := make([]int, 0, len(latest))
		for _, idx := range latest {
			latestIdxs = append(latestIdxs, idx)
		}
		sort.Ints(latestIdxs)
		for _, idx := range latestIdxs {
			take(idx)
		}

		if len(kept) > 0 {
			emitted := make([]string, 0, len(kept))
			for i, line := range lines {
				if kept[i] {
					emitted = append(emitted, line)
				}
			}
			return notice + strings.Join(emitted, "\n")
		}
	}

	target := compact
	if len(priority) > 1 {
		target = anchors
	}
	return notice + fitToolText(target, chars, bytes, true, false)
}

// fitCompactFailure fits failure text within maxChars (runes) and maxBytes
// (JSON-escaped bytes), stripping TAP `# SKIP`/`# TODO` directive blocks first
// so real failures are never evicted by directive floods.
func fitCompactFailure(text string, maxChars, maxBytes int) string {
	if maxChars <= 0 || maxBytes <= 0 {
		return ""
	}
	if fitsToolBudget(text, maxChars, maxBytes) {
		return text
	}
	if filters.HasTapDirective(text) {
		var directives []string
		for _, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
			if filters.IsTapDirectiveResultLine(line) {
				directives = append(directives, line)
			}
		}
		if len(directives) > 0 {
			failures := filters.StripTapDirectiveBlocks(text)
			const marker = "\n... [TAP details omitted]"
			primary := failures
			if !fitsToolBudget(failures+marker, maxChars, maxBytes) {
				anchorBudget := maxBytes
				if maxChars < anchorBudget {
					anchorBudget = maxChars
				}
				if compacted, _ := filters.CompactFailureWithErrorAnchors(failures, anchorBudget); compacted != "" {
					primary = compacted
				}
			}
			if primary != "" {
				if !fitsToolBudget(primary+marker, maxChars, maxBytes) {
					return fitToolText(primary, maxChars, maxBytes, true, false)
				}
				result := primary + marker
				for _, line := range directives {
					if !fitsToolBudget(result+"\n"+line, maxChars, maxBytes) {
						break
					}
					result += "\n" + line
				}
				return result
			}
		}
	}
	anchorBudget := maxBytes
	if maxChars < anchorBudget {
		anchorBudget = maxChars
	}
	if compacted, _ := filters.CompactFailureWithErrorAnchors(text, anchorBudget); compacted != "" && fitsToolBudget(compacted, maxChars, maxBytes) {
		return compacted
	}
	return fitToolText(text, maxChars, maxBytes, true, false)
}

func formatPassingCheckOutput(command, redactedCombined string, exitCode, maxBytes, maxChars int) (string, bool) {
	if maxBytes <= 0 || maxChars <= 0 {
		return "", redactedCombined != ""
	}
	if rule, ok := filters.Match(filters.Builtin(), command, security.ShellAuto); ok {
		budget := maxBytes
		if maxChars < budget {
			budget = maxChars
		}
		body := filters.ApplyWithOptions(rule, []byte(redactedCombined), exitCode, utf8cap.Budget(budget), filters.FilterOptions{
			Command: command,
		})
		if !fitsToolBudget(body, maxChars, maxBytes) {
			body = fitToolText(body, maxChars, maxBytes, false, false)
		}
		truncated := len(redactedCombined) > budget && len(body) < len(redactedCombined)
		return body, truncated
	}
	body := formatGenericPassingOutput(redactedCombined, maxBytes, maxChars)
	return body, body != redactedCombined
}
