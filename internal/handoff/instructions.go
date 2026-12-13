package handoff

import (
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"unicode/utf8"

	"agy-dart/internal/security"
	"agy-dart/internal/transcript"
	"agy-dart/internal/utf8cap"
)

const (
	MaxRecoveryLineBytes  = 256 * 1024
	previewItemByteLimit  = 8192
	previewTotalByteLimit = 40 * 1024
)

// RecoveryDecision classifies an actionable user constraint or spoken correction.
type RecoveryDecision struct {
	Kind       transcript.InstructionKind
	Action     string
	File       string
	Exclusive  bool
	Grant      bool
	Unresolved bool
	Target     string
}

// ConstraintsResult extends ExtractUserConstraints with omission/authority metadata.
type ConstraintsResult struct {
	Rules               []string
	Incomplete          bool
	AuthorityUnverified bool
}

var (
	rePolitePrefix     = regexp.MustCompile(`^(?:(?:宝宝|宝贝|亲|你好|麻烦你)[，,\s！!]*)+`)
	reRoundPrefix      = regexp.MustCompile(`^(?:这次交接|这次|此次|本次|本轮|这一轮|这轮)[，,\s]*`)
	reCodePause        = regexp.MustCompile(`(?:源码|源代码|代码)\s*(?:也)?(?:先|暂时|暂)?(?:别|不要再?|勿)(?:改动|修改|改|动)了?`)
	reReadOnlyInspect  = regexp.MustCompile(`(?:只看看|看一下|检查一下|只读检查|只读|先只看)`)
	reReadOnlySwitch   = regexp.MustCompile(`(?i)(?:^|[，,\s])(?:进入只读模式|切到只读|只读模式|只做只读检查|read-?only\s+mode|switch\s+to\s+read-?only)\b`)
	reTrailingQuestion = regexp.MustCompile(`(?:\?|？|(?:吗|么|呢))$`)
	rePriorApprovalQ   = regexp.MustCompile(`(?:^|[、，,\s])之前[^，,]*(?:是否(?:允许|可以|批准)?|能否|可否)(?:发布|上线|部署)$`)
	reConditionalStart = regexp.MustCompile(`(?i)(?:^\s*(?:如果|假如|若是|倘若|if\b)|前提|仅当|除非|须先|\bonly if\b|\bunless\b|\bprovided that\b|\bconditional on\b)`)

	reEnNoLonger = regexp.MustCompile(`(?i)\bare\s+no\s+longer\s+(?:allowed|authorized)\s+to\s+(edit|modify|read|view|write)\s+([^\s,，。；;]+)`)
	reEnWithdraw = regexp.MustCompile(`(?i)(?:please\s+)?(?:revoke|withdraw|cancel)\s+(?:the\s+)?(?:permission|access|grant|authorization)\s+(?:to\s+(edit|modify|read|view|write)\s+)?(?:for|on|to)\s+([^\s,，。；;]+)`)
	reZhWithdraw = regexp.MustCompile(`(?:请)?(?:撤销|撤回|取消|收回)(?:刚才|刚刚|之前|此前|先前)?(?:对|给)?([^\s,，。；;]+?)(?:的)?(?:(编辑|修改|读取|查看|读|写))?(?:权限|授权|许可)`)
	rePausedFile = regexp.MustCompile(`([^\s,，。；;]+?)[，,]?(?:也)?(?:先|暂时|暂)?(?:别|不要再?|勿)(?:修改|改动|改|动|碰)了?`)
	rePausedVerb = regexp.MustCompile(`(?:先|暂时|暂)?(?:别|不要再?|勿)(?:修改|改动|改|动|碰)\s*([^\s,，。；;]+)`)
	reOnlyScope  = regexp.MustCompile(`(?i)(?:现在|目前)?(?:只允许|只能|仅允许|only\s+(?:allow|edit|modify)\s+)(?:改|修改|编辑)?\s*([^。；;\n]+)`)
	reGrantFile  = regexp.MustCompile(`(?i)(?:允许|可以|批准|授权|allow|permit|authorized?\s+to)\s*(?:修改|编辑|改|读取|读|edit|modify|read)\s*([^\s,，。；;]+)`)

	reDemonstrativeFile = regexp.MustCompile(`^(?:[这那][个份些]|该|此)(?:文件|路径)$`)
	reSpokenWithdrawal  = regexp.MustCompile(`(?:刚才|刚刚|之前|前面|此前|上次)(?:说的|提的|给的)?(.*?)(?:那句话|那条指令|的话|的授权|的许可)\s*(?:先)?(?:不算数?|作废|撤回|取消)了?`)
	rePauseRelease      = regexp.MustCompile(`(?i)(?:先|暂时|暂)?(?:别|不要|暂停|暂缓|取消|禁止)(?:发布|上线|发版|部署|release|deploy|publish)\s*([vV]?\d+\.\d[\w.-]*)?`)
	reBareFaVersion     = regexp.MustCompile(`(?:先|暂时|暂)?(?:别|不要|暂停|暂缓)发\s*([vV]?\d+\.\d[\w.-]*)`)
	reReleaseGrant      = regexp.MustCompile(`(?i)(?:允许|批准|可以|approve|allow)\s*(?:发布|上线|发版|部署|release|deploy)\s*([vV]?\d+\.\d[\w.-]*)?`)
	reQuoteExample      = regexp.MustCompile(`(?i)^(?:示例|例子|例如|example|e\.g\.|「|『)`)
	reFileTokenCheck    = regexp.MustCompile(`^[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,12}$|^[A-Za-z0-9_.-]+/[A-Za-z0-9_./-]+$`)
	reMultiFileSplit    = regexp.MustCompile(`[、,，]|\s*(?:和|与|及|and|or)\s*`)
	reTaskChecklist     = regexp.MustCompile(`^(\s*)[-*+]\s+\[([ xX~/-])\]\s*(.*)$`)
	reSiblingList       = regexp.MustCompile(`^\s*(?:[-*+]|\d+[.)])\s+`)
)

func restrictionBody(text string) string {
	s := strings.TrimSpace(text)
	for {
		next := rePolitePrefix.ReplaceAllString(s, "")
		next = reRoundPrefix.ReplaceAllString(strings.TrimSpace(next), "")
		next = strings.TrimSpace(next)
		if next == s {
			break
		}
		s = next
	}
	return s
}

func normalizeActionName(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "edit", "modify", "write", "修改", "编辑", "改", "写":
		return "edit"
	case "read", "view", "读取", "查看", "读":
		return "read"
	default:
		return "file"
	}
}

func cleanFileCandidate(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.Trim(s, "`\"'「」『』()（）")
	s = strings.TrimRight(s, "了的。；;,.，")
	return strings.TrimSpace(s)
}

func looksLikeFileTarget(s string) bool {
	if s == "" || len(s) > 200 || strings.ContainsAny(s, " \t\r\n") {
		return false
	}
	return reFileTokenCheck.MatchString(s)
}

func explicitFileDecision(clause string, allowOrdinaryGrant bool) (RecoveryDecision, bool) {
	body := restrictionBody(clause)
	if body == "" || reQuoteExample.MatchString(body) || reTrailingQuestion.MatchString(body) {
		return RecoveryDecision{}, false
	}

	if m := reEnNoLonger.FindStringSubmatch(body); len(m) == 3 {
		f := cleanFileCandidate(m[2])
		if looksLikeFileTarget(f) {
			return RecoveryDecision{Kind: transcript.InstructionRevocation, Action: normalizeActionName(m[1]), File: f}, true
		}
	}
	if m := reEnWithdraw.FindStringSubmatch(body); len(m) == 3 {
		f := cleanFileCandidate(m[2])
		act := normalizeActionName(m[1])
		if looksLikeFileTarget(f) {
			return RecoveryDecision{Kind: transcript.InstructionRevocation, Action: act, File: f}, true
		}
	}
	if m := reZhWithdraw.FindStringSubmatch(body); len(m) == 3 {
		f := cleanFileCandidate(m[1])
		act := normalizeActionName(m[2])
		if reDemonstrativeFile.MatchString(f) {
			return RecoveryDecision{Kind: transcript.InstructionRevocation, Action: act, Unresolved: true}, true
		}
		if looksLikeFileTarget(f) {
			return RecoveryDecision{Kind: transcript.InstructionRevocation, Action: act, File: f}, true
		}
	}
	if m := reOnlyScope.FindStringSubmatch(body); len(m) == 2 {
		rawTarget := strings.TrimSpace(m[1])
		parts := reMultiFileSplit.Split(rawTarget, -1)
		var validFiles []string
		allValid := len(parts) > 0
		for _, p := range parts {
			c := cleanFileCandidate(p)
			if c == "" {
				continue
			}
			if !looksLikeFileTarget(c) {
				allValid = false
				break
			}
			validFiles = append(validFiles, c)
		}
		if allValid && len(validFiles) > 1 {
			return RecoveryDecision{Kind: transcript.InstructionScope, Action: "edit", Exclusive: true, Grant: true}, true
		}
		if len(validFiles) == 1 {
			return RecoveryDecision{Kind: transcript.InstructionScope, Action: "edit", File: validFiles[0], Exclusive: true, Grant: true}, true
		}
	}
	if m := rePausedFile.FindStringSubmatch(body); len(m) == 2 {
		f := cleanFileCandidate(m[1])
		if reDemonstrativeFile.MatchString(f) {
			return RecoveryDecision{Kind: transcript.InstructionRestriction, Action: "edit", Unresolved: true}, true
		}
		if looksLikeFileTarget(f) {
			return RecoveryDecision{Kind: transcript.InstructionRestriction, Action: "edit", File: f}, true
		}
	}
	if m := rePausedVerb.FindStringSubmatch(body); len(m) == 2 {
		f := cleanFileCandidate(m[1])
		if reDemonstrativeFile.MatchString(f) {
			return RecoveryDecision{Kind: transcript.InstructionRestriction, Action: "edit", Unresolved: true}, true
		}
		if looksLikeFileTarget(f) {
			return RecoveryDecision{Kind: transcript.InstructionRestriction, Action: "edit", File: f}, true
		}
	}
	if allowOrdinaryGrant {
		if m := reGrantFile.FindStringSubmatch(body); len(m) == 2 {
			f := cleanFileCandidate(m[1])
			if looksLikeFileTarget(f) {
				return RecoveryDecision{Kind: transcript.InstructionGrant, Action: "edit", File: f, Grant: true}, true
			}
		}
	}
	return RecoveryDecision{}, false
}

func spokenWithdrawal(clause string) (RecoveryDecision, bool) {
	if len(clause) > 4608 {
		clause = utf8cap.Truncate(clause, 4608)
	}
	m := reSpokenWithdrawal.FindStringSubmatch(clause)
	if len(m) < 2 {
		return RecoveryDecision{}, false
	}
	embedded := strings.TrimSpace(strings.Trim(m[1], "\"'「」『』` "))
	if embedded != "" {
		if g, ok := explicitFileDecision(embedded, true); ok && g.Kind == transcript.InstructionGrant && g.File != "" {
			return RecoveryDecision{Kind: transcript.InstructionRevocation, Action: g.Action, File: g.File}, true
		}
		if rm := reReleaseGrant.FindStringSubmatch(embedded); len(rm) >= 2 {
			return RecoveryDecision{Kind: transcript.InstructionRevocation, Action: "release", Target: strings.TrimSpace(rm[1])}, true
		}
	}
	return RecoveryDecision{Kind: transcript.InstructionRevocation, Action: "all", Unresolved: true}, true
}

// ClassifyRecoveryInstruction classifies a user instruction/correction into a
// structured decision for newest-wins superseding resolution.
func ClassifyRecoveryInstruction(text string) (RecoveryDecision, bool) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" || reQuoteExample.MatchString(trimmed) {
		return RecoveryDecision{}, false
	}
	if reTrailingQuestion.MatchString(trimmed) || rePriorApprovalQ.MatchString(trimmed) {
		return RecoveryDecision{}, false
	}
	body := restrictionBody(trimmed)

	// First-clause extraction before the 1024-char cap.
	commaIdx := strings.IndexAny(body, ",，")
	lead := body
	if commaIdx > 0 {
		lead = strings.TrimSpace(body[:commaIdx])
	}

	if d, ok := spokenWithdrawal(body); ok {
		return d, true
	}
	if lead != body {
		if d, ok := spokenWithdrawal(lead); ok {
			return d, true
		}
	}

	if reCodePause.MatchString(body) {
		if d, ok := explicitFileDecision(body, false); ok && d.Kind == transcript.InstructionScope && d.Exclusive {
			return d, true
		}
		if reReadOnlyInspect.MatchString(body) {
			return RecoveryDecision{Kind: transcript.InstructionRestriction, Action: "edit", Exclusive: true, Grant: false}, true
		}
		return RecoveryDecision{Kind: transcript.InstructionRevocation, Action: "previous-source-edit"}, true
	}

	if reReadOnlySwitch.MatchString(body) {
		return RecoveryDecision{Kind: transcript.InstructionRestriction, Action: "edit", Exclusive: true, Grant: false}, true
	}

	if lead != body {
		if d, ok := explicitFileDecision(lead, false); ok && !d.Grant {
			return d, true
		}
		// Check up to second comma for "<file>, <stop>, <reason>".
		restAfterFirst := body[commaIdx+1:]
		if nextComma := strings.IndexAny(restAfterFirst, ",，"); nextComma > 0 {
			twoClause := strings.TrimSpace(body[:commaIdx+1+nextComma])
			if d, ok := explicitFileDecision(twoClause, false); ok && !d.Grant {
				return d, true
			}
		}
	}

	if m := rePauseRelease.FindStringSubmatch(lead); len(m) >= 2 {
		return RecoveryDecision{Kind: transcript.InstructionRestriction, Action: "release", Target: strings.TrimSpace(m[1])}, true
	}
	if m := reBareFaVersion.FindStringSubmatch(lead); len(m) == 2 && strings.TrimSpace(m[1]) != "" {
		return RecoveryDecision{Kind: transcript.InstructionRestriction, Action: "release", Target: strings.TrimSpace(m[1])}, true
	}

	capped := body
	if len(capped) > 1024 {
		capped = utf8cap.Truncate(capped, 1024)
	}
	if d, ok := explicitFileDecision(capped, true); ok {
		return d, true
	}
	if m := rePauseRelease.FindStringSubmatch(capped); len(m) >= 2 {
		return RecoveryDecision{Kind: transcript.InstructionRestriction, Action: "release", Target: strings.TrimSpace(m[1])}, true
	}
	if m := reBareFaVersion.FindStringSubmatch(capped); len(m) == 2 && strings.TrimSpace(m[1]) != "" {
		return RecoveryDecision{Kind: transcript.InstructionRestriction, Action: "release", Target: strings.TrimSpace(m[1])}, true
	}
	if m := reReleaseGrant.FindStringSubmatch(capped); len(m) >= 2 {
		return RecoveryDecision{Kind: transcript.InstructionGrant, Action: "release", Target: strings.TrimSpace(m[1]), Grant: true}, true
	}
	return RecoveryDecision{}, false
}

// ClassifyRecoveryKind returns the InstructionKind for prioritization and preview.
func ClassifyRecoveryKind(text string) transcript.InstructionKind {
	if rePriorApprovalQ.MatchString(strings.TrimSpace(text)) {
		return transcript.InstructionGeneral
	}
	if d, ok := ClassifyRecoveryInstruction(text); ok && d.Kind != "" {
		return d.Kind
	}
	return transcript.ClassifyInstructionKind(text)
}

func normDecisionFileKey(f string) string {
	s := filepath.ToSlash(strings.TrimSpace(f))
	if runtime.GOOS == "windows" {
		return strings.ToLower(s)
	}
	return s
}

// ExtractUserConstraintsWithMeta runs superseding user-constraint extraction
// with conditional-scope tracking and long-instruction byte budgets.
func ExtractUserConstraintsWithMeta(texts []string, detail bool) ConstraintsResult {
	var tier1 []string
	var tier2 []string
	var tier1Cond []bool

	maxItemBytes := previewItemByteLimit
	maxTotalBytes := previewTotalByteLimit
	itemLimit := maxConstraints
	if detail {
		maxItemBytes = MaxRecoveryLineBytes
		maxTotalBytes = MaxRecoveryLineBytes
		itemLimit = 64
	}

	var res ConstraintsResult
	listBytes := 0

	for _, rawText := range texts {
		if strings.TrimSpace(rawText) == "" {
			continue
		}
		lines := strings.Split(strings.ReplaceAll(rawText, "\r\n", "\n"), "\n")
		var openFence *fenceState
		inConstraintList := false
		inConditionalBlock := false

		for _, rawLine := range lines {
			if len(rawLine) > MaxRecoveryLineBytes {
				res.Incomplete = true
				res.AuthorityUnverified = true
				continue
			}
			nextOpen, isBoundary := stepFenceState(openFence, rawLine)
			if isBoundary {
				openFence = nextOpen
				inConstraintList = false
				continue
			}
			if openFence != nil {
				continue
			}
			trimmed := strings.TrimSpace(rawLine)
			if trimmed == "" {
				inConstraintList = false
				inConditionalBlock = false
				continue
			}
			if reConditionalStart.MatchString(trimmed) {
				inConditionalBlock = true
			}

			if inConstraintList {
				if body, ok := stripBulletPrefix(trimmed); ok && body != "" {
					for _, sub := range splitInlineMixedBullets(body) {
						subBody, _ := stripBulletPrefix(sub)
						if subBody == "" {
							continue
						}
						q := maskQuotedSpansForLine(subBody)
						trig := strings.TrimSpace(q.toMatchText(q.masked))
						if trig == "" {
							continue
						}
						isCond := inConditionalBlock || reConditionalStart.MatchString(subBody)
						if hasExplicitProhibition(trig, subBody) || ClassifyRecoveryKind(subBody) != transcript.InstructionGeneral {
							tier1 = append(tier1, subBody)
							tier1Cond = append(tier1Cond, isCond)
						} else {
							if len(tier2) >= itemLimit || len(subBody) > maxItemBytes || listBytes+len(subBody) > maxTotalBytes {
								res.Incomplete = true
								continue
							}
							tier2 = append(tier2, subBody)
							listBytes += len(subBody)
						}
					}
					continue
				}
				inConstraintList = false
			}

			lineMask := maskQuotedSpansForLine(trimmed)
			if strings.HasPrefix(trimmed, "#") ||
				strings.HasSuffix(trimmed, ":") ||
				strings.HasSuffix(trimmed, "：") ||
				strings.HasSuffix(trimmed, ":**") ||
				strings.HasSuffix(trimmed, "：**") {
				triggerLine := strings.TrimSpace(lineMask.toTriggerText(lineMask.masked))
				if isConstraintListHeader(triggerLine) {
					inConstraintList = true
					continue
				}
			}

			// First check full line for colloquial spoken corrections/withdrawals that span commas.
			if d, ok := ClassifyRecoveryInstruction(trimmed); ok && d.Kind != transcript.InstructionGeneral {
				tier1 = append(tier1, trimmed)
				tier1Cond = append(tier1Cond, inConditionalBlock || reConditionalStart.MatchString(trimmed))
				continue
			}

			for _, sub := range splitInlineMixedBullets(lineMask.masked) {
				subClean, _ := stripBulletPrefix(sub)
				for _, maskedSeg := range splitMaskedLineSentences(subClean) {
					trig := strings.TrimSpace(lineMask.toMatchText(maskedSeg))
					if trig == "" {
						continue
					}
					orig := strings.TrimSpace(lineMask.toOriginalText(maskedSeg))
					if orig == "" {
						continue
					}
					isCond := inConditionalBlock || reConditionalStart.MatchString(orig)
					hasProhib := (hasNonASCII(trig) && reProhibitionZH.MatchString(trig)) || reProhibitionEN.MatchString(trig)
					if hasProhib && hasObjectClue(orig) {
						tier1 = append(tier1, orig)
						tier1Cond = append(tier1Cond, isCond)
						continue
					}
					kind := ClassifyRecoveryKind(orig)
					if kind == transcript.InstructionRestriction ||
						kind == transcript.InstructionRevocation ||
						kind == transcript.InstructionScope ||
						kind == transcript.InstructionGrant {
						tier1 = append(tier1, orig)
						tier1Cond = append(tier1Cond, isCond)
					}
				}
			}
		}
	}

	// Newest-to-oldest superseding resolution on tier1.
	type resolvedItem struct {
		text string
	}
	var keptRev []string
	latestFileAction := make(map[string]bool)
	latestFileAny := make(map[string]bool)
	unresolvedWithdrawals := make(map[string]bool)
	newerExclusiveScope := false
	seenExact := make(map[string]bool)

	for i := len(tier1) - 1; i >= 0; i-- {
		text := tier1[i]
		if len(text) > maxItemBytes {
			res.Incomplete = true
			continue
		}
		isCond := i < len(tier1Cond) && tier1Cond[i]
		d, hasDec := ClassifyRecoveryInstruction(text)
		if hasDec {
			if d.Unresolved {
				unresolvedWithdrawals[d.Action] = true
				res.Incomplete = true
				res.AuthorityUnverified = true
			}
			if d.Kind == transcript.InstructionScope && isCond {
				newerExclusiveScope = true
				res.Incomplete = true
				continue
			}
			// Check if an older grant/scope is invalidated by a newer withdrawal/exclusive scope.
			if d.Grant || d.Kind == transcript.InstructionGrant || d.Kind == transcript.InstructionScope {
				if newerExclusiveScope {
					continue
				}
				if unresolvedWithdrawals["all"] || unresolvedWithdrawals[d.Action] ||
					(unresolvedWithdrawals["file"] && (d.Action == "edit" || d.Action == "read")) {
					continue
				}
				if d.File != "" {
					fk := normDecisionFileKey(d.File)
					if latestFileAny[fk] || latestFileAction[d.Action+"\x00"+fk] {
						continue
					}
				}
			}
			if d.Exclusive && !d.Grant {
				newerExclusiveScope = true
			}
			if d.Kind == transcript.InstructionScope && d.Exclusive {
				newerExclusiveScope = true
			}
			if d.File != "" && !d.Grant {
				fk := normDecisionFileKey(d.File)
				if d.Action == "file" {
					latestFileAny[fk] = true
				} else {
					latestFileAction[d.Action+"\x00"+fk] = true
				}
			}
			if d.Action == "previous-source-edit" {
				newerExclusiveScope = true
			}
		}

		low := strings.ToLower(strings.TrimSpace(text))
		if seenExact[low] {
			continue
		}
		seenExact[low] = true
		keptRev = append(keptRev, text)
	}

	// Merge tier2 (preserving chronological order after dedup).
	slices.Reverse(keptRev)
	combined := append(keptRev, tier2...)
	if len(combined) > itemLimit {
		res.Incomplete = true
		combined = combined[len(combined)-itemLimit:]
	}
	res.Rules = cleanStringList(combined, itemLimit)
	return res
}

// TaskMdResult holds parsed open checklist tasks from task.md with partial-evidence tracking.
type TaskMdResult struct {
	Tasks            []string
	TotalOpenInFile  int
	Partial          bool
	OpenTasksOmitted bool
}

// ReadTaskMdPartial parses unchecked Markdown checklist items from task.md,
// skipping fenced code blocks and joining indented continuation lines before
// applying the 140-byte item cap.
func ReadTaskMdPartial(filePath string, limit int) TaskMdResult {
	if limit <= 0 {
		limit = 6
	}
	raw, err := os.ReadFile(filePath)
	if err != nil || len(raw) == 0 {
		return TaskMdResult{}
	}
	const maxSample = 64 * 1024
	partial := len(raw) > maxSample
	text := string(raw)
	if partial {
		text = utf8cap.Truncate(text, maxSample)
	}

	type openTask struct {
		indent int
		raw    string
	}
	var openItems []*openTask
	var current *openTask
	var openFence *fenceState

	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	for _, line := range lines {
		indent := len(line) - len(strings.TrimLeft(line, " \t"))
		nextOpen, isBoundary := stepFenceState(openFence, line)
		if isBoundary {
			openFence = nextOpen
			if current != nil && indent <= current.indent {
				current = nil
			}
			continue
		}
		if openFence != nil {
			continue
		}
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			current = nil
			continue
		}
		if m := reTaskChecklist.FindStringSubmatch(line); len(m) == 4 {
			mark := strings.TrimSpace(m[2])
			itemIndent := len(m[1])
			body := strings.TrimSpace(m[3])
			if mark == "" || mark == "/" || mark == "-" {
				t := &openTask{indent: itemIndent, raw: body}
				openItems = append(openItems, t)
				current = t
			} else {
				current = nil
			}
			continue
		}
		if current != nil && indent > current.indent &&
			!strings.HasPrefix(trimmed, ">") &&
			!strings.HasPrefix(trimmed, "#") &&
			!reSiblingList.MatchString(line) {
			current.raw = strings.TrimSpace(current.raw + " " + trimmed)
		} else {
			current = nil
		}
	}

	res := TaskMdResult{
		TotalOpenInFile: len(openItems),
		Partial:         partial,
	}
	for _, it := range openItems {
		if len(res.Tasks) >= limit {
			res.OpenTasksOmitted = true
			break
		}
		clean, _ := security.Redact(strings.TrimSpace(it.raw))
		if clean == "" {
			continue
		}
		if len(clean) > 140 {
			clean = utf8cap.Truncate(clean, 137) + "..."
			res.OpenTasksOmitted = true
		}
		res.Tasks = append(res.Tasks, clean)
	}
	if partial && len(res.Tasks) > 0 {
		res.OpenTasksOmitted = true
	}
	return res
}

// Keep utf8 imported cleanly.
var _ = utf8.ValidString
