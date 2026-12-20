package handoff

import (
	"strings"

	"agy-dart/internal/transcript"
)

func splitNonEmptyTrimmedLines(s string) []string {
	norm := strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\r", "\n")
	raw := strings.Split(norm, "\n")
	out := make([]string, 0, len(raw))
	for _, line := range raw {
		if t := strings.TrimSpace(line); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func mergeFileKey(raw string) string {
	s := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	if s == "" {
		return ""
	}
	cleaned := cleanSlashPathPreservingPrefix(s)
	for strings.HasPrefix(cleaned, "./") {
		cleaned = strings.TrimPrefix(cleaned, "./")
	}
	return strings.ToLower(cleaned)
}

func decisionFiles(d RecoveryDecision) []string {
	seen := make(map[string]bool)
	var out []string
	add := func(raw string) {
		fk := mergeFileKey(raw)
		if fk == "" || seen[fk] {
			return
		}
		seen[fk] = true
		out = append(out, fk)
	}
	add(d.File)
	for _, f := range d.Files {
		add(f)
	}
	for _, t := range d.Targets {
		add(t.File)
	}
	if d.Scope != nil {
		for _, m := range d.Scope.Members {
			add(m.File)
		}
	}
	return out
}

type mergeTopRestrictions struct {
	allBlocked       bool
	blockedActions   map[string]bool
	banAllEdit       bool
	exclusiveEdit    bool
	prevSrcRevoked   bool
	unresolvedAppend bool
	releaseAll       bool
	releaseTargets   map[string]bool
	fileActions      map[string]map[string]bool
}

func collectTopRestrictions(topText string) mergeTopRestrictions {
	r := mergeTopRestrictions{
		blockedActions: make(map[string]bool),
		releaseTargets: make(map[string]bool),
		fileActions:    make(map[string]map[string]bool),
	}
	msg := parseInstructions(topText)
	for _, rule := range msg.rules {
		if !rule.hasDecision {
			continue
		}
		d := rule.decision
		if d.Unresolved {
			if d.Action == "all" {
				r.allBlocked = true
			} else if d.Action != "" {
				r.blockedActions[d.Action] = true
			}
			continue
		}
		switch d.Action {
		case "previous-source-edit":
			r.prevSrcRevoked = true
		case "append":
			r.unresolvedAppend = true
		case "release":
			if d.Kind == transcript.InstructionRevocation || d.Hold {
				if d.Target == "" {
					r.releaseAll = true
				} else {
					r.releaseTargets[d.Target] = true
				}
				if d.ReleaseType != "" {
					r.releaseTargets[d.ReleaseType] = true
				}
			}
		case "edit", "read", "file":
			if d.Action == "edit" && d.Exclusive {
				if !d.Grant && len(decisionFiles(d)) == 0 {
					r.banAllEdit = true
				} else if d.Grant {
					r.exclusiveEdit = true
				}
			}
			if d.Kind == transcript.InstructionRestriction || d.Kind == transcript.InstructionRevocation || d.Hold {
				for _, fk := range decisionFiles(d) {
					acts := r.fileActions[fk]
					if acts == nil {
						acts = make(map[string]bool)
						r.fileActions[fk] = acts
					}
					acts[d.Action] = true
				}
			}
		}
	}
	return r
}

func (r mergeTopRestrictions) conflictsWith(d RecoveryDecision) bool {
	if !d.Grant && d.Kind != transcript.InstructionGrant && d.Kind != transcript.InstructionScope {
		return false
	}
	if r.allBlocked || r.blockedActions[d.Action] {
		return true
	}
	if d.Action == "release" {
		return r.releaseAll || r.releaseTargets[d.Target] || (d.ReleaseType != "" && r.releaseTargets[d.ReleaseType])
	}
	if d.Action != "edit" && d.Action != "read" && d.Action != "file" {
		return false
	}
	if r.blockedActions["file"] && (d.Action == "edit" || d.Action == "read") {
		return true
	}
	if d.Append && r.unresolvedAppend {
		return true
	}
	if d.Action == "edit" && (r.banAllEdit || r.exclusiveEdit) {
		return true
	}
	files := decisionFiles(d)
	if d.Action == "edit" && r.prevSrcRevoked {
		if len(files) == 0 {
			return true
		}
		for _, fk := range files {
			if !reDocPath.MatchString(fk) {
				return true
			}
		}
	}
	for _, fk := range files {
		acts := r.fileActions[fk]
		if acts == nil {
			continue
		}
		if acts[d.Action] || acts["file"] || (d.Action == "file" && (acts["edit"] || acts["read"])) {
			return true
		}
	}
	return false
}

func clauseConflictsWithTop(clause string, restrictions mergeTopRestrictions) bool {
	d, ok := ClassifyRecoveryInstruction(clause)
	if !ok {
		return false
	}
	return restrictions.conflictsWith(d)
}

func splitLineIntoMergeClauses(line string) []string {
	trimmed := strings.TrimSpace(line)
	if trimmed == "" {
		return nil
	}
	q := maskQuotedSpansForLine(trimmed)
	var out []string
	for _, sub := range splitInlineMixedBullets(q.masked) {
		subClean, _ := stripBulletPrefix(sub)
		for _, sent := range splitMaskedLineSentencesWithMeta(subClean) {
			for _, span := range decisionClauses(sent.text, q) {
				text := strings.TrimSpace(q.toOriginalText(span))
				if text != "" {
					out = append(out, text)
				}
			}
		}
	}
	if len(out) == 0 {
		return []string{trimmed}
	}
	return out
}

func clauseHeader(cl string) string {
	header := strings.TrimSpace(cl)
	if hb, ok := stripBulletPrefix(header); ok && hb != "" {
		header = hb
	}
	header = strings.TrimSpace(strings.TrimLeft(header, "#"))
	if strings.HasPrefix(header, "**") && strings.HasSuffix(header, "**") && len(header) >= 4 {
		header = strings.TrimSpace(header[2 : len(header)-2])
	}
	return header
}

func scanTopStructure(topRawLines []string) (seenActive, seenReportHeaders map[string]bool, openFence *fenceState, openReport *reportState, openReportStart int) {
	seenActive = make(map[string]bool, len(topRawLines))
	seenReportHeaders = make(map[string]bool)
	openReportStart = -1
	for idx, rawLine := range topRawLines {
		nextFence, isBoundary := stepFenceState(openFence, rawLine)
		if isBoundary {
			openFence = nextFence
			if openReport != nil && openFence == nil {
				openReport.heading = false
			}
			continue
		}
		if openFence != nil {
			continue
		}
		trimmed := strings.TrimSpace(rawLine)
		if trimmed == "" {
			if openReport != nil {
				openReport.blank = true
			}
			continue
		}
		_, isBullet := stripBulletPrefix(trimmed)
		indent := len(rawLine) - len(strings.TrimLeft(rawLine, " \t"))
		if openReport != nil {
			sibling := isBullet && openReport.hasListInd && indent >= openReport.listIndent
			if !openReport.blank || openReport.heading || sibling || indent > openReport.indent {
				if isBullet && !openReport.hasListInd {
					openReport.hasListInd = true
					openReport.listIndent = indent
				}
				openReport.blank = false
				openReport.heading = false
				continue
			}
			openReport = nil
			openReportStart = -1
		}
		seenActive[trimmed] = true
		q := maskQuotedSpansForLine(trimmed)
		for _, cl := range splitLineIntoMergeClauses(trimmed) {
			header := clauseHeader(cl)
			if isReportedStatementHeader(header) {
				seenReportHeaders[trimmed] = true
				intro := reReportedProse.FindStringIndex(q.masked)
				bodyAfter := ""
				if intro != nil {
					bodyAfter = strings.TrimLeft(q.masked[intro[1]:], " \t")
				}
				_, bodyHasBullet := stripBulletPrefix(bodyAfter)
				openReport = &reportState{
					indent:     indent,
					heading:    strings.HasSuffix(header, ":") || strings.HasSuffix(header, "："),
					blank:      false,
					hasListInd: bodyHasBullet,
					listIndent: indent,
				}
				openReportStart = idx
				break
			}
		}
	}
	return seenActive, seenReportHeaders, openFence, openReport, openReportStart
}

func lineExampleScope(trimmed string) string {
	q := maskQuotedSpansForLine(trimmed)
	for _, sub := range splitInlineMixedBullets(q.masked) {
		subClean, _ := stripBulletPrefix(sub)
		for _, sent := range splitMaskedLineSentencesWithMeta(subClean) {
			if sent.question {
				continue
			}
			header := clauseHeader(strings.TrimSpace(q.toTriggerText(sent.text)))
			if scope := exampleScope(header); scope != "" {
				return scope
			}
		}
	}
	return ""
}

func mergeUserInputText(topText, itemsText string) string {
	topLines := splitNonEmptyTrimmedLines(topText)
	itemLines := splitNonEmptyTrimmedLines(itemsText)
	if len(topLines) == 0 {
		return itemsText
	}
	if len(itemLines) == 0 {
		return topText
	}
	normTop := strings.ReplaceAll(strings.ReplaceAll(topText, "\r\n", "\n"), "\r", "\n")
	normItems := strings.ReplaceAll(strings.ReplaceAll(itemsText, "\r\n", "\n"), "\r", "\n")
	if strings.TrimSpace(normTop) == strings.TrimSpace(normItems) {
		return topText
	}
	topRawLines := strings.Split(normTop, "\n")
	itemRawLines := strings.Split(normItems, "\n")
	if len(topRawLines) == len(itemRawLines) {
		same := true
		for i := range topRawLines {
			if strings.TrimSpace(topRawLines[i]) != strings.TrimSpace(itemRawLines[i]) {
				same = false
				break
			}
		}
		if same {
			return topText
		}
	}

	restrictions := collectTopRestrictions(topText)
	seenTop, seenTopHeaders, topFence, topReport, topReportStart := scanTopStructure(topRawLines)

	firstTopIdx := -1
	{
		var scanFence *fenceState
		var scanReport *reportState
		for idx, rawLine := range itemRawLines {
			nextFence, isBoundary := stepFenceState(scanFence, rawLine)
			trimmed := strings.TrimSpace(rawLine)
			if isBoundary {
				scanFence = nextFence
				if scanReport != nil && scanFence == nil {
					scanReport.heading = false
				}
				continue
			}
			if scanFence != nil {
				continue
			}
			if trimmed == "" {
				if scanReport != nil {
					scanReport.blank = true
				}
				continue
			}
			_, isBullet := stripBulletPrefix(trimmed)
			indent := len(rawLine) - len(strings.TrimLeft(rawLine, " \t"))
			if scanReport != nil {
				sibling := isBullet && scanReport.hasListInd && indent >= scanReport.listIndent
				if !scanReport.blank || scanReport.heading || sibling || indent > scanReport.indent {
					if isBullet && !scanReport.hasListInd {
						scanReport.hasListInd = true
						scanReport.listIndent = indent
					}
					scanReport.blank = false
					scanReport.heading = false
					continue
				}
				scanReport = nil
			}
			if seenTop[trimmed] || seenTopHeaders[trimmed] {
				firstTopIdx = idx
				break
			}
			qScan := maskQuotedSpansForLine(trimmed)
			for _, cl := range splitLineIntoMergeClauses(trimmed) {
				header := clauseHeader(cl)
				if isReportedStatementHeader(header) {
					intro := reReportedProse.FindStringIndex(qScan.masked)
					bodyAfter := ""
					if intro != nil {
						bodyAfter = strings.TrimLeft(qScan.masked[intro[1]:], " \t")
					}
					_, bodyHasBullet := stripBulletPrefix(bodyAfter)
					scanReport = &reportState{
						indent:     indent,
						heading:    strings.HasSuffix(header, ":") || strings.HasSuffix(header, "："),
						blank:      false,
						hasListInd: bodyHasBullet,
						listIndent: indent,
					}
					break
				}
			}
		}
	}

	var preGrants []string
	var extraClauses []string
	seenExtra := make(map[string]bool, len(itemLines))
	var fence *fenceState
	var report *reportState
	reportSuppressed := false
	reportBlankPending := false
	lastPlaced := ""

	for lineIdx, rawLine := range itemRawLines {
		nextFence, isBoundary := stepFenceState(fence, rawLine)
		trimmed := strings.TrimSpace(rawLine)
		if isBoundary {
			fence = nextFence
			if report != nil && fence == nil {
				report.heading = false
			}
			if trimmed != "" && !reportSuppressed {
				extraClauses = append(extraClauses, trimmed)
				lastPlaced = "extra"
			}
			continue
		}
		if fence != nil {
			if trimmed != "" && !reportSuppressed {
				extraClauses = append(extraClauses, trimmed)
				lastPlaced = "extra"
			}
			continue
		}
		if trimmed == "" {
			if report != nil {
				report.blank = true
				if !reportSuppressed {
					reportBlankPending = true
				}
			}
			continue
		}

		_, isBullet := stripBulletPrefix(trimmed)
		indent := len(rawLine) - len(strings.TrimLeft(rawLine, " \t"))
		if report != nil {
			sibling := isBullet && report.hasListInd && indent >= report.listIndent
			if !report.blank || report.heading || sibling || indent > report.indent {
				if isBullet && !report.hasListInd {
					report.hasListInd = true
					report.listIndent = indent
				}
				report.blank = false
				report.heading = false
				reportBlankPending = false
				if !reportSuppressed {
					extraClauses = append(extraClauses, trimmed)
					lastPlaced = "extra"
				}
				continue
			}
			if reportBlankPending {
				extraClauses = append(extraClauses, "")
				reportBlankPending = false
			}
			report = nil
			reportSuppressed = false
		}

		q := maskQuotedSpansForLine(trimmed)
		clauses := splitLineIntoMergeClauses(trimmed)
		startsReport := false
		var newReport *reportState
		for _, cl := range clauses {
			header := clauseHeader(cl)
			if isReportedStatementHeader(header) {
				intro := reReportedProse.FindStringIndex(q.masked)
				bodyAfter := ""
				if intro != nil {
					bodyAfter = strings.TrimLeft(q.masked[intro[1]:], " \t")
				}
				_, bodyHasBullet := stripBulletPrefix(bodyAfter)
				newReport = &reportState{
					indent:     indent,
					heading:    strings.HasSuffix(header, ":") || strings.HasSuffix(header, "："),
					blank:      false,
					hasListInd: bodyHasBullet,
					listIndent: indent,
				}
				startsReport = true
				break
			}
		}

		if seenTop[trimmed] || seenTopHeaders[trimmed] || seenExtra[trimmed] {
			if startsReport {
				report = newReport
				reportSuppressed = true
			}
			lastPlaced = "skipped"
			continue
		}
		seenExtra[trimmed] = true

		if startsReport {
			report = newReport
			reportSuppressed = false
		}

		if scope := lineExampleScope(trimmed); scope != "" {
			if scope == "block" {
				if len(extraClauses) > 0 {
					preGrants = append(preGrants, extraClauses...)
					extraClauses = nil
				}
				preGrants = append(preGrants, trimmed)
				lastPlaced = "pre"
			} else if lastPlaced == "extra" {
				extraClauses = append(extraClauses, trimmed)
				lastPlaced = "extra"
			} else {
				preGrants = append(preGrants, trimmed)
				lastPlaced = "pre"
			}
			continue
		}

		lineMsg := parseInstructions(trimmed)
		hasConflict := false
		for _, rule := range lineMsg.rules {
			if rule.hasDecision && restrictions.conflictsWith(rule.decision) {
				hasConflict = true
				break
			}
		}

		if !hasConflict {
			if firstTopIdx >= 0 && lineIdx < firstTopIdx && !startsReport {
				preGrants = append(preGrants, trimmed)
				lastPlaced = "pre"
			} else {
				extraClauses = append(extraClauses, trimmed)
				lastPlaced = "extra"
			}
			continue
		}
		if len(clauses) == 1 {
			preGrants = append(preGrants, trimmed)
			lastPlaced = "pre"
			continue
		}
		reportedInLine := false
		lastPlaced = ""
		for _, cl := range clauses {
			if isReportedStatementHeader(clauseHeader(cl)) {
				reportedInLine = true
			}
			if seenTop[cl] || seenExtra[cl] {
				continue
			}
			seenExtra[cl] = true
			if !reportedInLine && clauseConflictsWithTop(cl, restrictions) {
				preGrants = append(preGrants, cl)
				lastPlaced = "pre"
			} else {
				extraClauses = append(extraClauses, cl)
				lastPlaced = "extra"
			}
		}
	}

	if len(preGrants) == 0 && len(extraClauses) == 0 {
		return topText
	}
	if len(extraClauses) == 0 {
		merged := make([]string, 0, len(preGrants)+len(topRawLines))
		merged = append(merged, preGrants...)
		merged = append(merged, topRawLines...)
		return strings.Join(merged, "\n")
	}

	spliceBeforeReport := false
	if topFence == nil && topReport != nil && topReportStart >= 0 {
		_, firstIsBullet := stripBulletPrefix(strings.TrimSpace(extraClauses[0]))
		if topReport.heading || (topReport.hasListInd && firstIsBullet) {
			spliceBeforeReport = true
		}
	}
	if spliceBeforeReport {
		merged := make([]string, 0, len(preGrants)+len(topRawLines)+len(extraClauses))
		merged = append(merged, preGrants...)
		merged = append(merged, topRawLines[:topReportStart]...)
		merged = append(merged, extraClauses...)
		merged = append(merged, topRawLines[topReportStart:]...)
		return strings.Join(merged, "\n")
	}

	merged := make([]string, 0, len(preGrants)+len(topRawLines)+len(extraClauses)+2)
	merged = append(merged, preGrants...)
	merged = append(merged, topRawLines...)
	if topFence != nil {
		merged = append(merged, strings.Repeat(string(topFence.ch), topFence.len))
		if topReport != nil {
			topReport.heading = false
			topReport.blank = false
		}
	}
	if topReport != nil && !topReport.blank {
		merged = append(merged, "")
	}
	merged = append(merged, extraClauses...)
	return strings.Join(merged, "\n")
}
