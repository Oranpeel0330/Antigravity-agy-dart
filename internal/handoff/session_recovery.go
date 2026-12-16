package handoff

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
	"agy-dart/internal/transcript"
)

var preferredTranscriptCandidates = [][]string{
	{".system_generated", "logs", "transcript.jsonl"},
	{".system_generated", "transcript.jsonl"},
	{"transcript.jsonl"},
	{".system_generated", "logs", "transcript_full.jsonl"},
	{".system_generated", "transcript_full.jsonl"},
	{"transcript_full.jsonl"},
}

var reKeepaliveBody = regexp.MustCompile(`(?i)\[agy-dart TTL(?:保活| Keepalive)(?:\s|\])|^Keepalive ping\s*\(ignore;\s*reply with a single dot\)\.?$`)
var reBatchFailedSummary = regexp.MustCompile(`,\s*(\d+)\s+failed\b`)

// BrainDirInfo holds both the caller-supplied root and canonical real root for a conversation.
type BrainDirInfo struct {
	Root        pathutil.Abs
	RealRoot    pathutil.Abs
	ConvDir     pathutil.Abs
	RealConvDir pathutil.Abs
}

// ResolveConversationBrainDir resolves the conversation's brain directory under extraRoots
// and (optionally) default ~/.gemini/*/brain roots while guarding against symlink escapes.
func ResolveConversationBrainDir(convID identity.ConvID, extraRoots []pathutil.Abs, includeDefaultRoots bool) (BrainDirInfo, bool) {
	safeID := identity.SanitizeConvID(string(convID))
	if safeID == "" || safeID.IsDefaultOrEmpty() {
		return BrainDirInfo{}, false
	}
	if strings.EqualFold(string(safeID), "all") || strings.EqualFold(string(safeID), "app") || strings.EqualFold(string(safeID), "lifetime") {
		return BrainDirInfo{}, false
	}

	var rawRoots []string
	for _, r := range extraRoots {
		if r != "" {
			rawRoots = append(rawRoots, string(r))
		}
	}
	if includeDefaultRoots && os.Getenv("AGY_DART_TEST_DISABLE_DEFAULT_BRAIN_ROOTS") != "1" {
		if envDir := strings.TrimSpace(os.Getenv("ANTIGRAVITY_GEMINI_DIR")); envDir != "" {
			for _, sub := range []string{"antigravity", "antigravity-ide", "antigravity-cli"} {
				rawRoots = append(rawRoots, filepath.Join(envDir, sub, "brain"))
			}
		}
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			for _, sub := range []string{"antigravity", "antigravity-ide", "antigravity-cli"} {
				rawRoots = append(rawRoots, filepath.Join(home, ".gemini", sub, "brain"))
			}
		}
	}

	seen := make(map[string]bool, len(rawRoots))
	for _, raw := range rawRoots {
		rootAbs, err := pathutil.Resolve("", raw)
		if err != nil {
			continue
		}
		realRoot, err := pathutil.Real(rootAbs)
		if err != nil {
			continue
		}
		k := pathutil.Key(realRoot)
		if seen[k] {
			continue
		}
		seen[k] = true

		convCand, err := pathutil.Resolve(string(realRoot), string(safeID))
		if err != nil || !pathutil.Contains(realRoot, convCand) {
			continue
		}
		realConv, err := pathutil.Real(convCand)
		if err != nil || !pathutil.Contains(realRoot, realConv) {
			continue
		}
		st, err := os.Stat(string(realConv))
		if err != nil || !st.IsDir() {
			continue
		}
		logicalConv := pathutil.Abs(filepath.Join(string(rootAbs), string(safeID)))
		return BrainDirInfo{
			Root:        rootAbs,
			RealRoot:    realRoot,
			ConvDir:     logicalConv,
			RealConvDir: realConv,
		}, true
	}
	return BrainDirInfo{}, false
}

// FindConversationTranscripts locates primary and optional sibling transcript_full.jsonl inside dir.
func FindConversationTranscripts(dir BrainDirInfo) (primary pathutil.Abs, full pathutil.Abs) {
	if dir.RealConvDir == "" {
		return "", ""
	}
	for _, segs := range preferredTranscriptCandidates {
		cand, err := pathutil.Resolve(string(dir.RealConvDir), filepath.Join(segs...))
		if err != nil || !pathutil.Contains(dir.RealConvDir, cand) {
			continue
		}
		realCand, err := pathutil.Real(cand)
		if err != nil || !pathutil.Contains(dir.RealConvDir, realCand) {
			continue
		}
		st, err := os.Stat(string(realCand))
		if err == nil && st.Mode().IsRegular() {
			primary = realCand
			break
		}
	}
	if primary == "" {
		return "", ""
	}
	if filepath.Base(string(primary)) == "transcript.jsonl" {
		relDir, err := filepath.Rel(string(dir.RealConvDir), filepath.Dir(string(primary)))
		if err == nil && relDir != ".." && !strings.HasPrefix(relDir, "..") {
			fullCand := filepath.Join(string(dir.RealConvDir), relDir, "transcript_full.jsonl")
			if realFull, rErr := pathutil.Real(pathutil.Abs(fullCand)); rErr == nil && pathutil.Contains(dir.RealConvDir, realFull) {
				if st, sErr := os.Stat(string(realFull)); sErr == nil && st.Mode().IsRegular() {
					full = realFull
				}
			}
		}
	}
	return primary, full
}

// VerifyTranscriptAlias reports whether candidate matches primary, full, or their
// verified brain-root alias spelling (e.g. a junction or short Windows path above the conversation).
func VerifyTranscriptAlias(dir BrainDirInfo, primary, full, candidate pathutil.Abs) bool {
	if candidate == "" {
		return true
	}
	if primary == "" {
		return false
	}
	candAbs, err := pathutil.Resolve("", string(candidate))
	if err != nil {
		return false
	}
	matchesFile := func(file pathutil.Abs) bool {
		if file == "" {
			return false
		}
		if pathutil.Key(candAbs) == pathutil.Key(file) {
			return true
		}
		if dir.Root != "" && dir.RealRoot != "" {
			if rel, rErr := filepath.Rel(string(dir.RealRoot), string(file)); rErr == nil && rel != ".." && !strings.HasPrefix(rel, "..") {
				viaRoot := pathutil.Abs(filepath.Join(string(dir.Root), rel))
				if pathutil.Key(candAbs) == pathutil.Key(viaRoot) {
					return true
				}
				if runtime.GOOS == "windows" {
					// Handle 8.3 short paths on the same root when suffix matches.
					if stA, e1 := os.Stat(string(candAbs)); e1 == nil {
						if stB, e2 := os.Stat(string(viaRoot)); e2 == nil && os.SameFile(stA, stB) {
							return strings.EqualFold(filepath.ToSlash(filepath.Clean(rel)), filepath.ToSlash(filepath.Clean(rel)))
						}
					}
				}
			}
		}
		return false
	}
	return matchesFile(primary) || matchesFile(full)
}

type agedProbeProof struct {
	Name     string
	Command  string
	Launched int64
	Before   int64
}

func parseJSONStepMap(raw json.RawMessage) (map[string]any, bool) {
	var m map[string]any
	if json.Unmarshal(raw, &m) != nil || m == nil {
		return nil, false
	}
	return m, true
}

func stepBelongsToConv(m map[string]any, convID string) bool {
	if isSubagentStepMap(m) {
		return false
	}
	if convID == "" {
		return true
	}
	for _, k := range []string{"conversation_id", "conversationId", "session_id", "sessionId"} {
		if s, ok := m[k].(string); ok {
			if tr := strings.TrimSpace(s); tr != "" && tr != convID {
				return false
			}
		}
	}
	return true
}

func parseStepTimeMs(m map[string]any) (int64, bool) {
	for _, k := range []string{"created_at", "createdAt", "timestamp", "at"} {
		if s, ok := m[k].(string); ok {
			if tr := strings.TrimSpace(s); tr != "" {
				if t, err := time.Parse(time.RFC3339Nano, tr); err == nil {
					return t.UnixMilli(), true
				}
				if t, err := time.Parse(time.RFC3339, tr); err == nil {
					return t.UnixMilli(), true
				}
			}
		}
	}
	return 0, false
}

func probeStepTail(txPath pathutil.Abs, convID string) (map[string]agedProbeProof, bool) {
	f, err := os.Open(string(txPath))
	if err != nil {
		return nil, false
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		return nil, false
	}
	const tailMax = 131072
	start := int64(0)
	if st.Size() > tailMax {
		start = st.Size() - tailMax
	}
	if _, err := f.Seek(start, 0); err != nil {
		return nil, false
	}
	raw, err := os.ReadFile(string(txPath))
	if err != nil {
		return nil, false
	}
	chunk := raw
	if start > 0 {
		chunk = raw[start:]
		if nl := strings.IndexByte(string(chunk), '\n'); nl >= 0 {
			chunk = chunk[nl+1:]
		} else {
			return nil, false
		}
	}

	type pendingProbe struct {
		checkKey string
		name     string
		command  string
		launched int64
		turns    int
		lastTurn int64
		awaiting bool
		retired  bool
	}

	var probes []*pendingProbe
	byKey := make(map[string]*pendingProbe)
	lines := strings.Split(strings.ReplaceAll(string(chunk), "\r\n", "\n"), "\n")
	for _, line := range lines {
		tr := strings.TrimSpace(line)
		if tr == "" {
			continue
		}
		if tr[0] != '{' {
			return nil, false
		}
		var m map[string]any
		if json.Unmarshal([]byte(tr), &m) != nil || m == nil {
			return nil, false
		}
		if !stepBelongsToConv(m, convID) {
			continue
		}
		tUpper := strings.TrimPrefix(strings.ToUpper(strAny(m["type"])), "CORTEX_STEP_TYPE_")
		role := strings.ToLower(strAny(m["role"]))
		stepTime, hasTime := parseStepTimeMs(m)

		if tUpper == "USER_INPUT" || (tUpper == "" && role == "user") {
			txt := extractStepAnyText(m["content"])
			if txt == "" {
				txt = extractStepAnyText(m["user_input"])
			}
			if txt == "" {
				txt = extractStepAnyText(m["text"])
			}
			unwrapped := strings.TrimSpace(transcript.UnwrapUserRequestText(txt))
			if unwrapped == "" || reKeepaliveBody.MatchString(unwrapped) || transcript.IsSlashCompactText(unwrapped) || !hasTime {
				continue
			}
			for _, p := range probes {
				if p.retired {
					continue
				}
				if stepTime > p.lastTurn && stepTime > p.launched {
					p.awaiting = true
					p.lastTurn = stepTime
				}
			}
			continue
		}

		if tUpper == "PLANNER_RESPONSE" || (tUpper == "" && role == "assistant") {
			status := strings.ToUpper(strAny(m["status"]))
			// Complete pending turn counts on valid non-error planner response.
			if status == "" || (status != "ERROR" && status != "FAILED" && status != "CANCELED" && status != "CANCELLED") {
				for _, p := range probes {
					if p.awaiting && !p.retired {
						p.turns++
						p.awaiting = false
						if p.turns >= 2 {
							p.retired = true
						}
					}
				}
			}
			if calls, ok := m["tool_calls"].([]any); ok && hasTime {
				for _, c := range calls {
					cm, _ := c.(map[string]any)
					if cm == nil {
						continue
					}
					for _, item := range extractProbeCommands(cm) {
						id := store.ExtractCheckIdentity("test", item.Name, item.Command)
						if id.CheckKey == "" {
							continue
						}
						p := &pendingProbe{
							checkKey: id.CheckKey,
							name:     item.Name,
							command:  item.Command,
							launched: stepTime,
							lastTurn: stepTime,
						}
						probes = append(probes, p)
						byKey[id.CheckKey] = p
					}
				}
			}
		}
	}

	out := make(map[string]agedProbeProof)
	for k, p := range byKey {
		if p.retired && p.turns >= 2 {
			out[k] = agedProbeProof{
				Name:     p.name,
				Command:  p.command,
				Launched: p.launched,
				Before:   p.lastTurn,
			}
		}
	}
	return out, true
}

func extractProbeCommands(cm map[string]any) []store.BatchCheckItem {
	name := strAny(cm["name"])
	if fn, ok := cm["function"].(map[string]any); ok && name == "" {
		name = strAny(fn["name"])
	}
	name = strings.TrimPrefix(name, "default_api:")
	args := mapAny(cm["args"])
	if args == nil {
		args = mapAny(cm["arguments"])
	}
	if args == nil {
		args = mapAny(cm["input"])
	}
	if name == "call_mcp_tool" {
		if inner := mapAny(args["Arguments"]); inner != nil {
			name = strAny(args["ToolName"])
			args = inner
		}
	}
	if name == "run_checks" || strings.HasSuffix(name, "_run_checks") {
		var arr []any
		switch v := args["commands"].(type) {
		case []any:
			arr = v
		case string:
			_ = json.Unmarshal([]byte(v), &arr)
		}
		var items []store.BatchCheckItem
		for _, it := range arr {
			im, _ := it.(map[string]any)
			if im == nil {
				continue
			}
			cn := strAny(im["name"])
			cc := strAny(im["command"])
			if cn != "" || cc != "" {
				items = append(items, store.BatchCheckItem{Name: cn, Command: cc})
			}
		}
		return items
	}
	if name == "run_command" || name == "bash" || name == "shell" {
		for _, k := range []string{"CommandLine", "commandLine", "command", "cmd"} {
			if cmd := strAny(args[k]); cmd != "" {
				return []store.BatchCheckItem{{Name: name, Command: cmd}}
			}
		}
	}
	return nil
}

func strAny(v any) string {
	s, _ := v.(string)
	return strings.TrimSpace(s)
}

func mapAny(v any) map[string]any {
	switch x := v.(type) {
	case map[string]any:
		return x
	case string:
		var m map[string]any
		if json.Unmarshal([]byte(x), &m) == nil {
			return m
		}
	}
	return nil
}

// VisibleCheckpoint filters aged ad-hoc probes from cp.LastTest in memory when all
// confirmed transcript copies agree on the exact probe launch and two subsequent human turns.
// It never mutates persisted SQLite records.
func VisibleCheckpoint(q store.Q, convID identity.ConvID, cp store.SessionCheckpoint, checkpointSessionID string, files []pathutil.Abs) store.SessionCheckpoint {
	slot := cp.LastTest
	if slot == nil || len(slot.UnresolvedFailures) == 0 {
		return cp
	}
	hasProbe := false
	for _, f := range slot.UnresolvedFailures {
		if store.IsAdhocProbe(f, false) {
			hasProbe = true
			break
		}
	}
	if !hasProbe || slot.TimedOut || slot.MissingDetails || slot.PreviousFailure != nil ||
		(slot.UnresolvedCount > 0 && slot.UnresolvedCount > len(slot.UnresolvedFailures)) ||
		checkpointSessionID != string(convID) {
		return cp
	}
	if q != (store.Q{}) {
		if root := store.ResolveRootSessionID(q, convID); root != "" && root != convID {
			return cp
		}
	}
	if len(files) == 0 {
		return cp
	}

	var evidence []map[string]agedProbeProof
	for _, f := range files {
		if f == "" {
			continue
		}
		ev, ok := probeStepTail(f, string(convID))
		if !ok || len(ev) == 0 {
			return cp
		}
		evidence = append(evidence, ev)
	}
	if len(evidence) == 0 {
		return cp
	}

	var remaining []store.UnresolvedFailure
	for _, f := range slot.UnresolvedFailures {
		if !store.IsAdhocProbe(f, false) {
			remaining = append(remaining, f)
			continue
		}
		atTime, err := time.Parse(time.RFC3339Nano, f.At)
		if err != nil {
			atTime, err = time.Parse(time.RFC3339, f.At)
		}
		if err != nil {
			remaining = append(remaining, f)
			continue
		}
		atMs := atTime.UnixMilli()
		first, ok := evidence[0][f.CheckKey]
		if !ok || first.Name != f.Name || first.Command != f.Command || !(first.Launched <= atMs && atMs < first.Before) {
			remaining = append(remaining, f)
			continue
		}
		agreed := true
		for _, ev := range evidence[1:] {
			proof, exists := ev[f.CheckKey]
			if !exists || proof.Name != first.Name || proof.Command != first.Command ||
				proof.Launched != first.Launched || proof.Before != first.Before {
				agreed = false
				break
			}
		}
		if !agreed {
			remaining = append(remaining, f)
		}
	}

	if len(remaining) == len(slot.UnresolvedFailures) {
		return cp
	}

	cpCopy := cp
	slotCopy := *slot
	if !slot.OK {
		anySameAt := false
		for _, r := range remaining {
			if r.At == slot.At {
				anySameAt = true
				break
			}
		}
		if !anySameAt {
			wantCount := 1
			if m := reBatchFailedSummary.FindStringSubmatch(slot.Summary); len(m) == 2 {
				if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
					wantCount = n
				}
			}
			sameAt := 0
			for _, f := range slot.UnresolvedFailures {
				if f.At == slot.At {
					sameAt++
				}
			}
			if sameAt < wantCount {
				return cp
			}
			if len(remaining) == 0 {
				cpCopy.LastTest = nil
				return cpCopy
			}
			firstRem := remaining[0]
			slotCopy = store.VerificationSlot{
				Command:  firstRem.Command,
				Name:     firstRem.Name,
				CheckKey: firstRem.CheckKey,
				OK:       false,
				Outcome:  "fail",
				ExitCode: firstRem.ExitCode,
				At:       firstRem.At,
			}
		}
	}
	slotCopy.UnresolvedFailures = remaining
	slotCopy.UnresolvedCount = len(remaining)
	cpCopy.LastTest = &slotCopy
	return cpCopy
}

// ExtractNativePlan reads txPath for the newest update_steps tool call owned by convID.
func ExtractNativePlan(txPath pathutil.Abs, convID string) (tasks []string, partial bool, found bool) {
	if txPath == "" {
		return nil, false, false
	}
	raw, err := os.ReadFile(string(txPath))
	if err != nil {
		return nil, false, false
	}
	lines := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n")
	// Walk from newest to oldest so the latest plan snapshot wins.
	for i := len(lines) - 1; i >= 0; i-- {
		tr := strings.TrimSpace(lines[i])
		if tr == "" {
			continue
		}
		var m map[string]any
		if json.Unmarshal([]byte(tr), &m) != nil || m == nil {
			return nil, true, true
		}
		if !stepBelongsToConv(m, convID) {
			continue
		}
		tUpper := strings.TrimPrefix(strings.ToUpper(strAny(m["type"])), "CORTEX_STEP_TYPE_")
		src := strings.ToUpper(strAny(m["source"]))
		if tUpper != "PLANNER_RESPONSE" || (src != "" && src != "MODEL") {
			continue
		}
		calls, ok := m["tool_calls"].([]any)
		if !ok {
			continue
		}
		for cIdx := len(calls) - 1; cIdx >= 0; cIdx-- {
			cm, _ := calls[cIdx].(map[string]any)
			if cm == nil {
				continue
			}
			cName := strings.TrimPrefix(strAny(cm["name"]), "default_api:")
			if cName != "update_steps" {
				continue
			}
			status := strings.ToUpper(strAny(m["status"]))
			if (status != "" && status != "DONE") || cm["error"] != nil {
				return nil, true, true
			}
			args := mapAny(cm["args"])
			if args == nil {
				args = mapAny(cm["arguments"])
			}
			if args == nil {
				return nil, true, true
			}
			var stepsArr []any
			switch sv := args["steps"].(type) {
			case []any:
				stepsArr = sv
			case string:
				if len(sv) > MaxRecoveryLineBytes || json.Unmarshal([]byte(sv), &stepsArr) != nil {
					return nil, true, true
				}
			default:
				return nil, true, true
			}
			const maxOpenTasks = 5
			var openTasks []string
			isPartial := false
			for _, rowRaw := range stepsArr {
				rm, _ := rowRaw.(map[string]any)
				if rm == nil {
					isPartial = true
					continue
				}
				st := strAny(rm["status"])
				if st == "done" || st == "completed" {
					continue
				}
				title := InstructionLine(strAny(rm["title"]), 140)
				if (st != "pending" && st != "in_progress") || title == "" {
					isPartial = true
					continue
				}
				marker := " "
				if st == "in_progress" {
					marker = "/"
				}
				if len(openTasks) < maxOpenTasks {
					openTasks = append(openTasks, "["+marker+"] "+title)
				} else {
					isPartial = true
				}
			}
			return openTasks, isPartial, true
		}
	}
	return nil, false, false
}

// RecoverSessionOptions configures cold-path session recovery across PostCompact and ctx_resume.
type RecoverSessionOptions struct {
	ConvID              identity.ConvID
	Store               store.Q
	Checkpoint          store.SessionCheckpoint
	CheckpointSessionID string
	TranscriptPath      pathutil.Abs
	BrainRoots          []pathutil.Abs
	IncludeDefaultRoots bool
	ConstraintDetail    bool
}

// RecoverSessionResult holds recovered user decisions, open tasks, and filtered checkpoint view.
type RecoverSessionResult struct {
	UserConstraints        []string
	FullUserConstraints    []string
	UserConstraintsOmitted bool
	HasUserDecision        bool
	OpenTasks              []string
	OpenTasksOmitted       bool
	Checkpoint             store.SessionCheckpoint
	AuthorityUnverified    bool
}

// RecoverSession performs cold-path session recovery for a confirmed conversation.
func RecoverSession(opts RecoverSessionOptions) RecoverSessionResult {
	res := RecoverSessionResult{Checkpoint: opts.Checkpoint}
	safeID := identity.SanitizeConvID(string(opts.ConvID))
	if safeID == "" || safeID.IsDefaultOrEmpty() ||
		strings.EqualFold(string(safeID), "all") ||
		strings.EqualFold(string(safeID), "app") ||
		strings.EqualFold(string(safeID), "lifetime") {
		return res
	}

	dir, hasDir := ResolveConversationBrainDir(safeID, opts.BrainRoots, opts.IncludeDefaultRoots)
	var primary, full pathutil.Abs
	var verifiedFiles []pathutil.Abs
	if hasDir {
		primary, full = FindConversationTranscripts(dir)
		if VerifyTranscriptAlias(dir, primary, full, opts.TranscriptPath) {
			if primary != "" {
				verifiedFiles = append(verifiedFiles, primary)
			}
			if full != "" {
				verifiedFiles = append(verifiedFiles, full)
			}
		}
	}

	var txForInstructions []pathutil.Abs
	if len(verifiedFiles) > 0 {
		// Read older full copy first, then active primary so newest turns win.
		if full != "" {
			txForInstructions = append(txForInstructions, full)
		}
		if primary != "" {
			txForInstructions = append(txForInstructions, primary)
		}
	} else if opts.TranscriptPath != "" {
		txForInstructions = append(txForInstructions, opts.TranscriptPath)
	}

	var texts []string
	incompleteFromTranscript := false
	for _, tx := range txForInstructions {
		if rec, err := transcript.RecoverUserInstructions(tx); err == nil {
			if rec.Incomplete {
				incompleteFromTranscript = true
			}
			for _, ins := range rec.Instructions {
				texts = append(texts, ins.Text)
			}
		}
	}

	cRes := ExtractUserConstraintsWithMeta(texts, opts.ConstraintDetail)
	if !opts.ConstraintDetail {
		cFull := ExtractUserConstraintsWithMeta(texts, true)
		res.FullUserConstraints = cFull.Rules
	} else {
		res.FullUserConstraints = cRes.Rules
	}
	preview, previewOmitted := BuildInstructionPreview(cRes.Rules, nil)
	if len(cRes.Rules) > 0 {
		if len(preview) > 0 {
			res.UserConstraints = preview
		} else {
			res.UserConstraints = cRes.Rules
		}
	}
	res.UserConstraintsOmitted = cRes.Incomplete || previewOmitted || len(res.FullUserConstraints) > len(res.UserConstraints)
	res.HasUserDecision = cRes.HasUserDecision
	res.AuthorityUnverified = cRes.AuthorityUnverified
	_ = incompleteFromTranscript

	if hasDir {
		taskFile := filepath.Join(string(dir.RealConvDir), "task.md")
		if _, err := os.Stat(taskFile); err == nil {
			tm := ReadTaskMdPartial(taskFile, 5)
			res.OpenTasks = tm.Tasks
			res.OpenTasksOmitted = tm.OpenTasksOmitted
		} else {
			var planFiles []pathutil.Abs
			if primary != "" {
				planFiles = append(planFiles, primary)
			}
			if full != "" {
				planFiles = append(planFiles, full)
			}
			for _, pf := range planFiles {
				if tasks, partial, found := ExtractNativePlan(pf, string(safeID)); found {
					res.OpenTasks = tasks
					res.OpenTasksOmitted = partial
					break
				}
			}
		}
	} else if opts.TranscriptPath != "" {
		if tasks, partial, found := ExtractNativePlan(opts.TranscriptPath, string(safeID)); found {
			res.OpenTasks = tasks
			res.OpenTasksOmitted = partial
		}
	}

	if len(verifiedFiles) > 0 {
		res.Checkpoint = VisibleCheckpoint(opts.Store, safeID, opts.Checkpoint, opts.CheckpointSessionID, verifiedFiles)
	}
	return res
}
