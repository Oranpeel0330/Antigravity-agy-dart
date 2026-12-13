package devtools

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/memorybank"
	"agy-dart/internal/security"
	"agy-dart/internal/transcript"
	"agy-dart/internal/utf8cap"
)

const (
	DefaultRetroDays           = 14
	DefaultRetroRecent         = 40
	DefaultRetroMaxBudgetMs    = 2800
	maxRetroTranscriptBytes    = 2 * 1024 * 1024
	MaxRetroSummaryBytes       = 6144
	maxRetroCorrections        = 12
	maxRetroCorrectionItemByte = 140
	maxRetroHotFiles           = 8
	maxRetroRecurringErrors    = 8
	maxRetroAblationCandidates = 4
	maxRetroSkillCandidates    = 3
	retroHighContextThreshold  = 130000
)

var (
	retroPreferredSubpaths = [][]string{
		{".system_generated", "logs", "transcript.jsonl"},
		{".system_generated", "transcript.jsonl"},
		{"transcript.jsonl"},
		{".system_generated", "logs", "transcript_full.jsonl"},
		{".system_generated", "transcript_full.jsonl"},
		{"transcript_full.jsonl"},
	}

	retroSubagentMsgWrapperRE = regexp.MustCompile(`(?i)\[Message\]\s+timestamp=\S+\s+sender=[0-9a-f-]{8,}|<original_task>|<subagent_reminder>|\brunning as a subagent,\s*invoked by a caller agent\b`)
	retroHeadlessWorkerRE     = regexp.MustCompile(`(?i)\bWhen you are done,\s*call the finish tool with your result\.`)
	retroControlCommandRE     = regexp.MustCompile(`(?i)^/(?:compact|clear|reset|help|status|model|exit|quit|new|undo|redo|branch|effort|resume|stop|cancel|continue|keepalive|grill-me|plan|goal|boost|run-workflow|swarm|browser|generative_ui)(?:\s|$)`)
	retroBareSlashCmdRE       = regexp.MustCompile(`(?i)^/[a-z][a-z0-9_-]*$`)

	retroUserCorrectionRE = regexp.MustCompile(`(?i)(?:不对|错了|不要这样|别改|别动|重来|撤回|回滚|为什么又|不是让你|搞错了|停一下|换回)|\b(?:instead|don't|do\s+not|wrong|revert|rollback|undo|not\s+what\s+i|why\s+did\s+you)\b|(?:^|[.!?,;:\s])(?:please\s+)?stop(?:\s+(?:doing|editing|changing|modifying|running|that|this|now|and\b)|[!.,]|$)`)

	retroReadOnlyToolOutputRE = regexp.MustCompile(`^(?:Showing lines \d+-\d+ of \d+|## Query \d+ \[|## Outline:)`)
	retroPassingOrSourceRE    = regexp.MustCompile(`^\s*(?:\d+:\s|[✔✓]\s|ok\s+\d+\b|ℹ\s+(?:tests|suites|pass|fail\s+0|cancelled|skipped|todo|duration_ms)\b)`)
	retroSpecificErrorLineRE  = regexp.MustCompile(`(?m)(?:Encountered error in (?:tool|step) execution|Atomic edit aborted|Partial edit applied|Tool error \(|Verify \[FAIL|## \[FAIL|## \[ERROR|not ok\s+\d+|^\s*(?:FAIL|FAILED)\s+\S|ℹ\s+fail\s+[1-9]\d*\b|AssertionError|TypeError|SyntaxError|ReferenceError|RangeError|ModuleNotFoundError|ImportError|FileNotFoundError|PermissionError|RuntimeError|ValidationError|ZodError|\b(?:ENOENT|EPERM|EBUSY|EACCES)\s*:|Compilation failed|Build failed|error(?:\[E\d{4}\]|\s+(?:TS|CS)\d{4})\s*:|tool call denied|\bError:\s+\S)`)
	retroGenericExitFailRE    = regexp.MustCompile(`(?i)^Command exited with code [1-9]\d*\.?$`)
	retroReadGuardDenialRE    = regexp.MustCompile(`(?i)\[agy-dart protection\]`)
	retroPassResultRE         = regexp.MustCompile(`(?i)\b(?:PASS|passed|0 failed|exit(?:ed with)? code 0)\b`)
	retroSubagentSenderRE     = regexp.MustCompile(`(?i)\[Message\][^\n]*\bsender=`)

	retroSystemPreambleRE   = regexp.MustCompile(`(?i)The following is a <SYSTEM_MESSAGE> not actually sent by the user\.[^\n]*`)
	retroSystemBlockRE      = regexp.MustCompile(`(?is)<SYSTEM_MESSAGE>.*?</SYSTEM_MESSAGE>`)
	retroUserReqBlockRE     = regexp.MustCompile(`(?is)<USER_REQUEST>(.*?)</USER_REQUEST>`)
	retroANSIRE             = regexp.MustCompile(`\x1b\[[0-9;]*[A-Za-z]`)
	retroControlCharsRE     = regexp.MustCompile(`[\r\n\t\x00-\x1f\x7f]+`)
	retroMultiSpaceRE       = regexp.MustCompile(`\s{2,}`)
	retroUncPathRE          = regexp.MustCompile(`^[\\/]{2}`)
	retroWinExtDriveRE      = regexp.MustCompile(`^\\\\\?\\([a-zA-Z]:\\.*)$`)
	retroSnapWorkspaceRE    = regexp.MustCompile(`(?i)\[agy-dart startup snapshot\]\s*Workspace:\s*([^\r\n]+)`)
	retroCmdCwdRE           = regexp.MustCompile(`(?i)Command Working Directory:\s*([^\r\n]+)`)
	retroActiveWorkspacesRE = regexp.MustCompile(`(?i)Active Workspaces:\r?\n((?:\s*-\s+[^\r\n]+\r?\n?)+)`)
	retroListBulletRE       = regexp.MustCompile(`^\s*-\s+(.+)$`)
	retroToolPrefixRE       = regexp.MustCompile(`^(?:default_api:|mcp_[^_]+_|agy-dart_(?:fast|context)[.:/_-])`)

	retroErrPrefixRE     = regexp.MustCompile(`(?i)^Encountered error in (?:tool|step) execution:\s*`)
	retroErrWinPathRE    = regexp.MustCompile(`[A-Za-z]:\\[^\s:'"` + "`" + `<>|]+`)
	retroErrPosixPathRE  = regexp.MustCompile(`(?:^|[\s(])/(?:Users|home|tmp|var|opt|etc|mnt|private)/[^\s:'"` + "`" + `<>|]+`)
	retroErrFileURIRE    = regexp.MustCompile(`(?i)\bfile:///?[^\s)'"` + "`" + `]+`)
	retroErrLineColRE    = regexp.MustCompile(`:\d+(?::\d+)?\b`)
	retroErrParenLocRE   = regexp.MustCompile(`\(\d+,\s*\d+\)`)
	retroErrTimestampRE  = regexp.MustCompile(`\b20\d{2}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b`)
	retroErrHexRE        = regexp.MustCompile(`(?i)\b[0-9a-f]{8,}\b`)
	retroErrDurationRE   = regexp.MustCompile(`(?i)\b\d+(?:\.\d+)?\s*(?:ms|sec|s)\b`)
	retroSensitiveHTMLRE = regexp.MustCompile(`(?i)(?:^|/)\.(?:aws|ssh|kube|gnupg)(?:/|$)`)
)

var retroEditToolNames = map[string]struct{}{
	"edit_file":                  {},
	"write_file":                 {},
	"write_to_file":              {},
	"replace_file_content":       {},
	"multi_replace_file_content": {},
	"apply_edits":                {},
}

var retroBatchToolNames = map[string]struct{}{
	"batch_search": {},
	"read_slices":  {},
	"apply_edits":  {},
	"run_checks":   {},
	"ctx_execute":  {},
	"ctx_batch":    {},
}

type RetroAuditOptions struct {
	Days            int
	Recent          int
	Workspace       string
	Format          string
	JSON            bool
	HTMLPath        string
	BrainRoots      []string
	MemoryDir       string
	SafetyStatePath string
	NowMs           int64
	MaxBudgetMs     int
	Env             config.Env
}

type RetroTimeRange struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type RetroProjectArea struct {
	Area     string  `json:"area"`
	Sessions int     `json:"sessions"`
	Pct      float64 `json:"pct"`
}

type RetroModelStat struct {
	Model    string `json:"model"`
	Sessions int    `json:"sessions"`
	Turns    int    `json:"turns"`
}

type RetroOverview struct {
	WindowDays          int                `json:"windowDays"`
	RecentLimit         int                `json:"recentLimit"`
	WorkspaceFilter     *string            `json:"workspaceFilter"`
	SessionsDiscovered  int                `json:"sessionsDiscovered"`
	SessionsScanned     int                `json:"sessionsScanned"`
	SessionsMatched     int                `json:"sessionsMatched"`
	SubagentSessions    int                `json:"subagentSessions"`
	TimeRange           RetroTimeRange     `json:"timeRange"`
	ProjectAreas        []RetroProjectArea `json:"project_areas"`
	Models              []RetroModelStat   `json:"models"`
	AvgCacheHitRate     float64            `json:"avgCacheHitRate"`
	HighContextSessions int                `json:"highContextSessions"`
	HighContextPct      float64            `json:"highContextPct"`
	ElapsedMs           int64              `json:"elapsedMs"`
	BudgetTruncated     bool               `json:"budgetTruncated"`
	SummaryCapped       bool               `json:"summaryCapped"`
}

type RetroHotFile struct {
	Path       string `json:"path"`
	FailCycles int    `json:"failCycles"`
	Edits      int    `json:"edits"`
	Sessions   int    `json:"sessions"`
}

type RetroRecurringError struct {
	Signature string `json:"signature"`
	Count     int    `json:"count"`
	Sessions  int    `json:"sessions"`
}

type RetroCacheBustCause struct {
	Cause string `json:"cause"`
	Count int    `json:"count"`
}

type RetroSafetyReason struct {
	Reason string `json:"reason"`
	Count  int    `json:"count"`
}

type RetroSafetyMonitor struct {
	Available           bool                `json:"available"`
	PrecheckCalls       int                 `json:"precheckCalls,omitempty"`
	HeavyCalls          int                 `json:"heavyCalls,omitempty"`
	RateLimit429Count   int                 `json:"rateLimit429Count,omitempty"`
	FallbackEscalations int                 `json:"fallbackEscalations,omitempty"`
	TopReasons          []RetroSafetyReason `json:"topReasons,omitempty"`
}

type RetroSafetyAndCacheDrags struct {
	LowCacheHitSessions int                   `json:"lowCacheHitSessions"`
	TopCacheBustCauses  []RetroCacheBustCause `json:"topCacheBustCauses"`
	SafetyMonitor       RetroSafetyMonitor    `json:"safetyMonitor"`
}

type RetroFrictionSignals struct {
	HotFiles            []RetroHotFile           `json:"hot_files"`
	UserCorrections     []string                 `json:"user_corrections"`
	RecurringErrors     []RetroRecurringError    `json:"recurring_errors"`
	SafetyAndCacheDrags RetroSafetyAndCacheDrags `json:"safety_and_cache_drags"`
	MemoryPitfalls      []string                 `json:"memory_pitfalls"`
}

type RetroWorkingWell struct {
	Pattern  string `json:"pattern"`
	Sessions int    `json:"sessions"`
	Detail   string `json:"detail"`
}

type RetroRuleCandidateHint struct {
	Source string `json:"source"`
	Signal string `json:"signal"`
	Focus  string `json:"focus"`
}

type RetroAblationCandidate struct {
	Target string `json:"target"`
	Signal string `json:"signal"`
	Action string `json:"action"`
}

type RetroSkillCandidate struct {
	Workflow       string  `json:"workflow"`
	Sessions       int     `json:"sessions"`
	AvgTools       float64 `json:"avgTools"`
	PassedSessions int     `json:"passedSessions"`
	SampleGoal     string  `json:"sampleGoal"`
}

type RetroAuditReport struct {
	OK                 bool                     `json:"ok"`
	Reason             string                   `json:"reason,omitempty"`
	Overview           RetroOverview            `json:"overview"`
	FrictionSignals    RetroFrictionSignals     `json:"friction_signals"`
	WorkingWell        []RetroWorkingWell       `json:"working_well"`
	RuleCandidatesHint []RetroRuleCandidateHint `json:"rule_candidates_hint"`
	AblationCandidates []RetroAblationCandidate `json:"ablation_candidates"`
	SkillCandidates    []RetroSkillCandidate    `json:"skill_candidates"`
}

func roundFloat(val float64, digits int) float64 {
	if math.IsNaN(val) || math.IsInf(val, 0) {
		return 0
	}
	f := math.Pow10(digits)
	return math.Round(val*f) / f
}

func isUNCPath(p string) bool {
	return retroUncPathRE.MatchString(strings.TrimSpace(p))
}

func resolveCanonicalLocal(p string) (string, error) {
	real, err := filepath.EvalSymlinks(p)
	if err != nil {
		return "", err
	}
	abs, err := filepath.Abs(real)
	if err != nil {
		return "", err
	}
	if runtime.GOOS == "windows" {
		if m := retroWinExtDriveRE.FindStringSubmatch(abs); m != nil {
			return m[1], nil
		}
	}
	return abs, nil
}

func isStrictPathInside(childPath, parentPath string) bool {
	if childPath == "" || parentPath == "" {
		return false
	}
	nc, np := childPath, parentPath
	if runtime.GOOS == "windows" {
		nc = strings.ToLower(nc)
		np = strings.ToLower(np)
	}
	rel, err := filepath.Rel(np, nc)
	if err != nil {
		return false
	}
	return rel != "" && rel != "." && rel != ".." &&
		!strings.HasPrefix(rel, ".."+string(filepath.Separator)) &&
		!strings.HasPrefix(rel, "../") &&
		!filepath.IsAbs(rel)
}

func isPathInsideOrEqual(candidatePath, rootPath string) bool {
	if candidatePath == "" || rootPath == "" {
		return false
	}
	ac, err1 := filepath.Abs(candidatePath)
	ar, err2 := filepath.Abs(rootPath)
	if err1 != nil || err2 != nil {
		return false
	}
	if runtime.GOOS == "windows" {
		ac = strings.ToLower(ac)
		ar = strings.ToLower(ar)
	}
	rel, err := filepath.Rel(ar, ac)
	if err != nil {
		return false
	}
	return rel == "" || rel == "." ||
		(rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !strings.HasPrefix(rel, "../") && !filepath.IsAbs(rel))
}

func redactAndFlatten(val string, maxBytes int) string {
	if val == "" {
		return ""
	}
	if maxBytes <= 0 {
		maxBytes = 140
	}
	redacted, _ := security.Redact(val)
	clean := retroANSIRE.ReplaceAllString(redacted, "")
	clean = retroControlCharsRE.ReplaceAllString(clean, " ")
	clean = strings.TrimSpace(retroMultiSpaceRE.ReplaceAllString(clean, " "))
	if clean == "" {
		return ""
	}
	if len(clean) <= maxBytes {
		return clean
	}
	suffix := ""
	if maxBytes >= 16 {
		suffix = "..."
	}
	capBytes := maxBytes - len(suffix)
	if capBytes < 0 {
		capBytes = 0
	}
	return strings.TrimRight(utf8cap.Truncate(clean, capBytes), " ") + suffix
}

func normalizeRetroDisplayPath(rawPath, workspaceHint string) string {
	s := strings.Trim(strings.TrimSpace(rawPath), `"'`)
	if s == "" {
		return ""
	}
	s, _ = security.Redact(s)
	if workspaceHint != "" && filepath.IsAbs(s) {
		if isPathInsideOrEqual(s, workspaceHint) {
			if rel, err := filepath.Rel(workspaceHint, s); err == nil {
				rel = filepath.ToSlash(rel)
				if rel != "" && !strings.HasPrefix(rel, "..") {
					return utf8cap.Truncate(rel, 96)
				}
			}
		}
	}
	posix := strings.TrimPrefix(filepath.ToSlash(s), "./")
	parts := strings.FieldsFunc(posix, func(r rune) bool { return r == '/' })
	if len(parts) <= 3 {
		return utf8cap.Truncate(posix, 96)
	}
	return utf8cap.Truncate(strings.Join(parts[len(parts)-3:], "/"), 96)
}

func normalizeRetroWorkspaceKey(rawPath string) string {
	trimmed := strings.Trim(strings.TrimSpace(rawPath), `"'`)
	if trimmed == "" || strings.ContainsRune(trimmed, 0) || isUNCPath(trimmed) {
		return ""
	}
	abs, err := filepath.Abs(trimmed)
	if err != nil {
		return ""
	}
	norm := strings.TrimRight(filepath.ToSlash(abs), "/")
	if runtime.GOOS == "windows" {
		return strings.ToLower(norm)
	}
	return norm
}

func shortRetroWorkspaceLabel(rawPath string) string {
	if rawPath == "" {
		return "(unknown)"
	}
	clean, _ := security.Redact(rawPath)
	clean = strings.TrimRight(filepath.ToSlash(clean), "/")
	parts := strings.FieldsFunc(clean, func(r rune) bool { return r == '/' })
	if len(parts) <= 2 {
		return utf8cap.Truncate(clean, 64)
	}
	return utf8cap.Truncate(strings.Join(parts[len(parts)-2:], "/"), 64)
}

func parseMaybeJSONMap(v any) map[string]any {
	if v == nil {
		return map[string]any{}
	}
	switch x := v.(type) {
	case map[string]any:
		return x
	case string:
		var m map[string]any
		if json.Unmarshal([]byte(x), &m) == nil && m != nil {
			return m
		}
	}
	return map[string]any{}
}

func unquoteArg(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = strings.TrimSpace(s)
	for i := 0; i < 2; i++ {
		if len(s) >= 2 && s[0] == '"' && s[len(s)-1] == '"' {
			var decoded string
			if json.Unmarshal([]byte(s), &decoded) == nil {
				s = strings.TrimSpace(decoded)
				continue
			}
			s = strings.TrimSpace(s[1 : len(s)-1])
		} else if len(s) >= 2 && s[0] == '\'' && s[len(s)-1] == '\'' {
			s = strings.TrimSpace(s[1 : len(s)-1])
		}
		break
	}
	return s
}

func extractRetroStepText(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case []any:
		var parts []string
		for _, item := range x {
			if t := extractRetroStepText(item); t != "" {
				parts = append(parts, t)
			}
		}
		return strings.Join(parts, "\n")
	case map[string]any:
		for _, key := range []string{"text", "content", "message", "output", "result"} {
			if t := extractRetroStepText(x[key]); t != "" {
				return t
			}
		}
		if items, ok := x["items"]; ok {
			return extractRetroStepText(items)
		}
	}
	return ""
}

type retroToolCall struct {
	name string
	bare string
	args map[string]any
}

func extractRetroToolCalls(step map[string]any) []retroToolCall {
	if step == nil {
		return nil
	}
	raw, ok := step["tool_calls"].([]any)
	if !ok {
		raw, _ = step["toolCalls"].([]any)
	}
	if len(raw) == 0 {
		return nil
	}
	out := make([]retroToolCall, 0, len(raw))
	for _, item := range raw {
		call, _ := item.(map[string]any)
		if call == nil {
			continue
		}
		name, _ := call["name"].(string)
		name = strings.TrimSpace(name)
		var argsVal any
		if v, exists := call["args"]; exists {
			argsVal = v
		} else if v, exists := call["arguments"]; exists {
			argsVal = v
		} else {
			argsVal = call["input"]
		}
		args := parseMaybeJSONMap(argsVal)
		if name == "" {
			if fn, ok := call["function"].(map[string]any); ok {
				if fnName, ok := fn["name"].(string); ok {
					name = strings.TrimSpace(fnName)
				}
				if v, exists := fn["arguments"]; exists {
					args = parseMaybeJSONMap(v)
				} else {
					args = parseMaybeJSONMap(fn["args"])
				}
			}
		}
		if name == "" {
			continue
		}
		if name == "call_mcp_tool" {
			innerName := unquoteArg(firstNonNil(args["ToolName"], args["toolName"], args["tool_name"]))
			if innerName != "" {
				name = innerName
				args = parseMaybeJSONMap(firstNonNil(args["Arguments"], args["arguments"]))
			}
		}
		bare := strings.ToLower(name)
		for {
			next := retroToolPrefixRE.ReplaceAllString(bare, "")
			if next == bare {
				break
			}
			bare = next
		}
		out = append(out, retroToolCall{name: name, bare: bare, args: args})
	}
	return out
}

func firstNonNil(vals ...any) any {
	for _, v := range vals {
		if v != nil {
			return v
		}
	}
	return nil
}

func extractEditedPathsFromRetroCall(tc retroToolCall) []string {
	if _, ok := retroEditToolNames[tc.bare]; !ok {
		return nil
	}
	args := tc.args
	if tc.bare == "apply_edits" {
		edits, _ := args["edits"].([]any)
		cwd := unquoteArg(args["cwd"])
		var out []string
		for _, item := range edits {
			m, _ := item.(map[string]any)
			if m == nil {
				continue
			}
			p := unquoteArg(firstNonNil(m["path"], m["Path"]))
			if p == "" {
				continue
			}
			if cwd != "" && !filepath.IsAbs(p) {
				out = append(out, filepath.Join(cwd, p))
			} else {
				out = append(out, p)
			}
		}
		return out
	}
	single := unquoteArg(firstNonNil(
		args["Path"], args["path"], args["TargetFile"], args["targetFile"], args["filePath"], args["AbsolutePath"],
	))
	if single != "" {
		return []string{single}
	}
	return nil
}

func isNonHumanSourceStep(step map[string]any) bool {
	src, ok := step["source"].(map[string]any)
	if !ok || src == nil {
		return false
	}
	if kind, ok := src["kind"].(string); ok && strings.TrimSpace(kind) != "" {
		if !strings.EqualFold(strings.TrimSpace(kind), "user") {
			return true
		}
	}
	if form, ok := src["form"].(string); ok && strings.TrimSpace(form) != "" {
		f := strings.ToLower(strings.TrimSpace(form))
		if f == "notice" || f == "relay" {
			return true
		}
	}
	return false
}

func isSubagentTranscriptStep(step map[string]any) bool {
	if step == nil {
		return false
	}
	for _, key := range []string{"subagent", "is_subagent", "isSubagent"} {
		if b, ok := step[key].(bool); ok && b {
			return true
		}
	}
	for _, key := range []string{"parent_conversation_id", "parentConversationId", "subagent_id", "subagentId"} {
		if s, ok := step[key].(string); ok && strings.TrimSpace(s) != "" {
			return true
		}
	}
	if rawType, ok := step["type"].(string); ok && strings.HasPrefix(strings.ToUpper(strings.TrimSpace(rawType)), "SUBAGENT") {
		return true
	}
	return false
}

// ExtractAuthenticUserInput strictly validates that a transcript step is genuine human USER_INPUT.
func ExtractAuthenticUserInput(step map[string]any) string {
	if step == nil || isNonHumanSourceStep(step) {
		return ""
	}
	rawType := ""
	if s, ok := step["type"].(string); ok {
		rawType = strings.ToUpper(strings.TrimSpace(s))
	}
	rawRole := ""
	if s, ok := step["role"].(string); ok {
		rawRole = strings.ToLower(strings.TrimSpace(s))
	}
	if rawRole != "" && rawRole != "user" {
		return ""
	}
	switch rawType {
	case "PLANNER_RESPONSE", "ASSISTANT", "ASSISTANT_MESSAGE", "SYSTEM_MESSAGE",
		"TOOL_RESULT", "TOOL_CALL", "GENERIC", "RUN_COMMAND", "ERROR_MESSAGE", "CHECKPOINT":
		return ""
	}
	if strings.HasPrefix(rawType, "SUBAGENT") {
		return ""
	}
	if rawType != "" && rawType != "USER_INPUT" && rawType != "USER" && rawType != "USER_MESSAGE" {
		return ""
	}
	if rawType == "" && rawRole != "user" {
		return ""
	}
	if isSubagentTranscriptStep(step) {
		return ""
	}

	rawText := extractRetroStepText(step["user_input"])
	if rawText == "" {
		rawText = extractRetroStepText(step["userInput"])
	}
	if rawText == "" {
		rawText = extractRetroStepText(step["content"])
	}
	if rawText == "" {
		rawText = extractRetroStepText(step["text"])
	}
	if strings.TrimSpace(rawText) == "" {
		return ""
	}
	if retroHeadlessWorkerRE.MatchString(rawText) ||
		transcript.IsKeepalivePrompt(rawText) ||
		retroSubagentMsgWrapperRE.MatchString(rawText) {
		return ""
	}

	withoutSystem := retroSystemPreambleRE.ReplaceAllString(rawText, " ")
	withoutSystem = retroSystemBlockRE.ReplaceAllString(withoutSystem, " ")

	unwrapped := withoutSystem
	if reqMatches := retroUserReqBlockRE.FindAllStringSubmatch(withoutSystem, -1); len(reqMatches) > 0 {
		var parts []string
		for _, m := range reqMatches {
			if len(m) > 1 {
				if t := strings.TrimSpace(m[1]); t != "" {
					parts = append(parts, t)
				}
			}
		}
		unwrapped = strings.Join(parts, "\n")
	}
	trimmed := strings.TrimSpace(unwrapped)
	if trimmed == "" {
		return ""
	}
	if retroHeadlessWorkerRE.MatchString(trimmed) ||
		transcript.IsKeepalivePrompt(trimmed) ||
		retroSubagentMsgWrapperRE.MatchString(trimmed) {
		return ""
	}
	if !strings.ContainsRune(trimmed, '\n') && (retroControlCommandRE.MatchString(trimmed) || retroBareSlashCmdRE.MatchString(trimmed)) {
		return ""
	}
	return trimmed
}

// splitCorrectionClauses splits text on line breaks and sentence delimiters without regex lookbehind.
func splitCorrectionClauses(s string) []string {
	var clauses []string
	var cur strings.Builder
	flush := func() {
		t := strings.TrimSpace(cur.String())
		if t != "" {
			clauses = append(clauses, t)
		}
		cur.Reset()
	}
	for _, r := range s {
		if r == '\r' || r == '\n' {
			flush()
			continue
		}
		cur.WriteRune(r)
		switch r {
		case '。', '！', '？', '!', '?', '.', ';', '；':
			flush()
		}
	}
	flush()
	return clauses
}

func extractCorrectionSnippet(userText string) string {
	if userText == "" || !retroUserCorrectionRE.MatchString(userText) {
		return ""
	}
	hit := userText
	for _, clause := range splitCorrectionClauses(userText) {
		if retroUserCorrectionRE.MatchString(clause) {
			hit = clause
			break
		}
	}
	return redactAndFlatten(hit, maxRetroCorrectionItemByte)
}

func isRetroToolResultOrErrorStep(step map[string]any) bool {
	if step == nil {
		return false
	}
	rawType := ""
	if s, ok := step["type"].(string); ok {
		rawType = strings.ToUpper(strings.TrimSpace(s))
	}
	switch rawType {
	case "USER_INPUT", "USER", "USER_MESSAGE", "PLANNER_RESPONSE", "ASSISTANT", "SYSTEM_MESSAGE":
		return false
	}
	if role, ok := step["role"].(string); ok {
		r := strings.ToLower(strings.TrimSpace(role))
		if r == "user" || r == "assistant" {
			return false
		}
	}
	if rawType == "TOOL_RESULT" || rawType == "GENERIC" || rawType == "RUN_COMMAND" || rawType == "ERROR_MESSAGE" {
		return true
	}
	for _, k := range []string{"tool_result", "output", "error", "exitCode", "exit_code"} {
		if _, exists := step[k]; exists {
			return true
		}
	}
	return false
}

func normalizeRetroErrorSignature(rawLine string) string {
	redacted, _ := security.Redact(rawLine)
	clean := retroANSIRE.ReplaceAllString(redacted, "")
	clean = retroErrPrefixRE.ReplaceAllString(clean, "")
	clean = retroErrWinPathRE.ReplaceAllString(clean, "<PATH>")
	clean = retroErrPosixPathRE.ReplaceAllString(clean, " <PATH>")
	clean = retroErrFileURIRE.ReplaceAllString(clean, "<URI>")
	clean = retroErrLineColRE.ReplaceAllString(clean, ":<N>")
	clean = retroErrParenLocRE.ReplaceAllString(clean, "(<N>)")
	clean = retroErrTimestampRE.ReplaceAllString(clean, "<TS>")
	clean = retroErrHexRE.ReplaceAllString(clean, "<HEX>")
	clean = retroErrDurationRE.ReplaceAllString(clean, "<T>")
	clean = strings.TrimSpace(harnessCollapseWhitespaceRE.ReplaceAllString(clean, " "))
	return strings.TrimSpace(utf8cap.Truncate(clean, 120))
}

func stepExitCode(step map[string]any) (int, bool) {
	for _, k := range []string{"exitCode", "exit_code"} {
		v, ok := step[k]
		if !ok || v == nil {
			continue
		}
		switch x := v.(type) {
		case float64:
			return int(x), true
		case int:
			return x, true
		case json.Number:
			if n, err := x.Int64(); err == nil {
				return int(n), true
			}
		case string:
			if n, err := strconv.Atoi(strings.TrimSpace(x)); err == nil {
				return n, true
			}
		}
	}
	return 0, false
}

type retroStepErrorInfo struct {
	signatures        []string
	isReadGuardDenial bool
}

func extractRetroErrorInfo(step map[string]any) retroStepErrorInfo {
	if !isRetroToolResultOrErrorStep(step) {
		return retroStepErrorInfo{}
	}
	exitCode, _ := stepExitCode(step)
	var parts []string
	if s, ok := step["error"].(string); ok && strings.TrimSpace(s) != "" {
		parts = append(parts, s)
	}
	for _, k := range []string{"tool_result", "output", "content"} {
		if v, exists := step[k]; exists && v != nil {
			if t := extractRetroStepText(v); t != "" {
				parts = append(parts, t)
			}
		}
	}
	combined := strings.TrimSpace(strings.Join(parts, "\n"))
	if combined == "" && exitCode <= 0 {
		return retroStepErrorInfo{}
	}
	if exitCode <= 0 && retroReadOnlyToolOutputRE.MatchString(combined) &&
		!strings.HasPrefix(strings.ToLower(combined), "encountered error") &&
		!strings.HasPrefix(strings.ToLower(combined), "tool call denied") {
		return retroStepErrorInfo{}
	}

	isReadGuard := retroReadGuardDenialRE.MatchString(combined) && exitCode <= 0
	rawLines := splitLinesCRLF(combined)
	var lines []string
	for _, l := range rawLines {
		if t := strings.TrimSpace(l); t != "" {
			lines = append(lines, t)
		}
	}
	primarySig := ""
	genericExitSig := ""
	for _, line := range lines {
		if retroPassingOrSourceRE.MatchString(line) {
			continue
		}
		if retroGenericExitFailRE.MatchString(line) {
			if genericExitSig == "" {
				genericExitSig = normalizeRetroErrorSignature(line)
			}
			continue
		}
		if retroSpecificErrorLineRE.MatchString(line) {
			sig := normalizeRetroErrorSignature(line)
			if len(sig) >= 6 {
				primarySig = sig
				break
			}
		}
	}
	if primarySig != "" {
		return retroStepErrorInfo{signatures: []string{primarySig}, isReadGuardDenial: isReadGuard}
	}
	if genericExitSig != "" {
		return retroStepErrorInfo{signatures: []string{genericExitSig}, isReadGuardDenial: isReadGuard}
	}
	if exitCode > 0 {
		fallback := fmt.Sprintf("exit code %d", exitCode)
		for _, l := range lines {
			if len(l) >= 6 && !retroPassingOrSourceRE.MatchString(l) {
				fallback = l
				break
			}
		}
		if sig := normalizeRetroErrorSignature(fallback); sig != "" {
			return retroStepErrorInfo{signatures: []string{sig}, isReadGuardDenial: isReadGuard}
		}
	}
	return retroStepErrorInfo{}
}

type retroWorkspaceInfo struct {
	primary      string
	explicitRaw  []string
	toolCwdRaw   []string
	touchedPaths []string
}

func inferRetroSessionWorkspaces(steps []map[string]any) retroWorkspaceInfo {
	type weightedWS struct {
		raw    string
		weight int
	}
	explicitCounts := make(map[string]*weightedWS)
	toolCwdCounts := make(map[string]*weightedWS)
	var touchedPaths []string
	seenTouched := make(map[string]struct{})

	bump := func(m map[string]*weightedWS, raw string, weight int) {
		key := normalizeRetroWorkspaceKey(raw)
		if key == "" {
			return
		}
		rec := m[key]
		if rec == nil {
			abs, _ := filepath.Abs(strings.TrimSpace(raw))
			rec = &weightedWS{raw: abs}
			m[key] = rec
		}
		rec.weight += weight
	}
	addTouched := func(raw string) {
		key := normalizeRetroWorkspaceKey(raw)
		if key == "" {
			return
		}
		if _, dup := seenTouched[key]; dup {
			return
		}
		seenTouched[key] = struct{}{}
		abs, _ := filepath.Abs(strings.TrimSpace(raw))
		touchedPaths = append(touchedPaths, abs)
	}

	for _, step := range steps {
		if step == nil {
			continue
		}
		if cwd, ok := step["cwd"].(string); ok && strings.TrimSpace(cwd) != "" {
			bump(explicitCounts, cwd, 5)
		}
		if ws, ok := step["workspace"].(string); ok && strings.TrimSpace(ws) != "" {
			bump(explicitCounts, ws, 6)
		}
		if wps, ok := step["workspacePaths"].([]any); ok {
			for _, wp := range wps {
				if s, ok := wp.(string); ok && strings.TrimSpace(s) != "" {
					bump(explicitCounts, s, 6)
				}
			}
		}
		rawType := ""
		if s, ok := step["type"].(string); ok {
			rawType = strings.ToUpper(strings.TrimSpace(s))
		}
		if rawType == "SYSTEM_MESSAGE" || rawType == "USER_INPUT" {
			txt := extractRetroStepText(firstNonNil(step["content"], step["text"]))
			if m := retroSnapWorkspaceRE.FindStringSubmatch(txt); len(m) > 1 {
				bump(explicitCounts, strings.TrimSpace(m[1]), 8)
			}
			if m := retroCmdCwdRE.FindStringSubmatch(txt); len(m) > 1 {
				bump(explicitCounts, strings.TrimSpace(m[1]), 7)
			}
			if m := retroActiveWorkspacesRE.FindStringSubmatch(txt); len(m) > 1 {
				for _, l := range splitLinesCRLF(m[1]) {
					if bm := retroListBulletRE.FindStringSubmatch(l); len(bm) > 1 {
						bump(explicitCounts, strings.TrimSpace(bm[1]), 7)
					}
				}
			}
		}
		for _, tc := range extractRetroToolCalls(step) {
			cwd := unquoteArg(tc.args["cwd"])
			if cwd != "" && filepath.IsAbs(cwd) {
				bump(toolCwdCounts, cwd, 4)
				addTouched(cwd)
			}
			for _, ep := range extractEditedPathsFromRetroCall(tc) {
				if filepath.IsAbs(ep) {
					addTouched(ep)
				}
			}
			readPath := unquoteArg(firstNonNil(tc.args["Path"], tc.args["path"], tc.args["AbsolutePath"]))
			if readPath != "" && filepath.IsAbs(readPath) {
				addTouched(readPath)
			}
		}
	}

	rank := func(m map[string]*weightedWS) []string {
		type entry struct {
			key string
			val *weightedWS
		}
		arr := make([]entry, 0, len(m))
		for k, v := range m {
			arr = append(arr, entry{key: k, val: v})
		}
		sort.Slice(arr, func(i, j int) bool {
			if arr[i].val.weight != arr[j].val.weight {
				return arr[i].val.weight > arr[j].val.weight
			}
			return arr[i].key < arr[j].key
		})
		out := make([]string, len(arr))
		for i, e := range arr {
			out[i] = e.val.raw
		}
		return out
	}

	explicitRaw := rank(explicitCounts)
	toolCwdRaw := rank(toolCwdCounts)
	primary := ""
	switch {
	case len(explicitRaw) > 0:
		primary = explicitRaw[0]
	case len(toolCwdRaw) > 0:
		primary = toolCwdRaw[0]
	case len(touchedPaths) > 0:
		primary = filepath.Dir(touchedPaths[0])
	}
	return retroWorkspaceInfo{
		primary:      primary,
		explicitRaw:  explicitRaw,
		toolCwdRaw:   toolCwdRaw,
		touchedPaths: touchedPaths,
	}
}

type retroTranscriptCandidate struct {
	convID   string
	filePath string
	mtimeMs  int64
	size     int64
	root     string
}

func findSafeRetroTranscriptInConvDir(realRoot, convID string) (filePath string, mtimeMs int64, size int64, ok bool) {
	if identity.SanitizeConvID(convID) == "" {
		return "", 0, 0, false
	}
	convDir := filepath.Join(realRoot, convID)
	lst, err := os.Lstat(convDir)
	if err != nil || lst.Mode()&os.ModeSymlink != 0 || !lst.IsDir() {
		return "", 0, 0, false
	}
	realConvDir, err := resolveCanonicalLocal(convDir)
	if err != nil || isUNCPath(realConvDir) || !isStrictPathInside(realConvDir, realRoot) {
		return "", 0, 0, false
	}
	for _, segs := range retroPreferredSubpaths {
		cand := filepath.Join(append([]string{realConvDir}, segs...)...)
		clst, cErr := os.Lstat(cand)
		if cErr != nil || clst.Mode()&os.ModeSymlink != 0 || !clst.Mode().IsRegular() || clst.Size() == 0 {
			continue
		}
		realCand, rErr := resolveCanonicalLocal(cand)
		if rErr != nil || isUNCPath(realCand) || !isStrictPathInside(realCand, realConvDir) {
			continue
		}
		st, sErr := os.Stat(realCand)
		if sErr != nil || !st.Mode().IsRegular() || st.Size() == 0 {
			continue
		}
		return realCand, st.ModTime().UnixMilli(), st.Size(), true
	}
	return "", 0, 0, false
}

func discoverRetroTranscripts(brainRoots []string, windowStartMs int64, recent int, deadline time.Time, extraBuffer int) ([]retroTranscriptCandidate, int, bool) {
	var candidates []retroTranscriptCandidate
	seenConvIDs := make(map[string]struct{})
	const mtimeSlackMs = int64(120000)
	budgetHit := false

	for _, root := range brainRoots {
		if time.Now().After(deadline) {
			budgetHit = true
			break
		}
		st, err := os.Stat(root)
		if err != nil || !st.IsDir() {
			continue
		}
		realRoot, err := resolveCanonicalLocal(root)
		if err != nil || isUNCPath(realRoot) {
			continue
		}
		entries, err := os.ReadDir(realRoot)
		if err != nil {
			continue
		}
		for _, ent := range entries {
			if time.Now().After(deadline) {
				budgetHit = true
				break
			}
			name := ent.Name()
			if !ent.IsDir() || strings.HasPrefix(name, ".") {
				continue
			}
			if _, dup := seenConvIDs[name]; dup {
				continue
			}
			fp, mtimeMs, size, found := findSafeRetroTranscriptInConvDir(realRoot, name)
			if !found {
				continue
			}
			if windowStartMs > 0 && mtimeMs < windowStartMs-mtimeSlackMs {
				continue
			}
			seenConvIDs[name] = struct{}{}
			candidates = append(candidates, retroTranscriptCandidate{
				convID:   name,
				filePath: fp,
				mtimeMs:  mtimeMs,
				size:     size,
				root:     realRoot,
			})
		}
	}

	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].mtimeMs != candidates[j].mtimeMs {
			return candidates[i].mtimeMs > candidates[j].mtimeMs
		}
		return candidates[i].convID < candidates[j].convID
	})

	totalDiscovered := len(candidates)
	limit := recent + extraBuffer
	if limit < 1 {
		limit = 1
	}
	if len(candidates) > limit {
		candidates = candidates[:limit]
	}
	return candidates, totalDiscovered, budgetHit
}

func readRetroTranscriptStepsBounded(filePath string, maxBytes int64) ([]json.RawMessage, []map[string]any) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, nil
	}
	defer func() { _ = f.Close() }()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Size() == 0 {
		return nil, nil
	}
	var chunk []byte
	if st.Size() <= maxBytes {
		chunk, err = io.ReadAll(f)
		if err != nil {
			return nil, nil
		}
	} else {
		start := st.Size() - maxBytes - 1
		if _, err := f.Seek(start, io.SeekStart); err != nil {
			return nil, nil
		}
		buf := make([]byte, maxBytes+1)
		n, rErr := io.ReadFull(f, buf)
		if rErr != nil && !errors.Is(rErr, io.EOF) && !errors.Is(rErr, io.ErrUnexpectedEOF) {
			return nil, nil
		}
		chunk = buf[:n]
		if nl := bytes.IndexByte(chunk, '\n'); nl >= 0 {
			chunk = chunk[nl+1:]
		} else {
			chunk = nil
		}
	}

	var raws []json.RawMessage
	var parsed []map[string]any
	for _, line := range bytes.Split(chunk, []byte{'\n'}) {
		trimmed := bytes.TrimSpace(line)
		if len(trimmed) == 0 || trimmed[0] != '{' {
			continue
		}
		var m map[string]any
		if json.Unmarshal(trimmed, &m) != nil || m == nil {
			continue
		}
		cp := make([]byte, len(trimmed))
		copy(cp, trimmed)
		raws = append(raws, json.RawMessage(cp))
		parsed = append(parsed, m)
	}
	return raws, parsed
}

func parseRetroTimeMs(v any) (int64, bool) {
	switch x := v.(type) {
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) || x <= 0 {
			return 0, false
		}
		if x < 1e12 {
			return int64(x * 1000), true
		}
		return int64(x), true
	case int64:
		if x <= 0 {
			return 0, false
		}
		if x < 1e12 {
			return x * 1000, true
		}
		return x, true
	case string:
		s := strings.TrimSpace(x)
		if s == "" {
			return 0, false
		}
		if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
			return t.UnixMilli(), true
		}
		if t, err := time.Parse(time.RFC3339, s); err == nil {
			return t.UnixMilli(), true
		}
	}
	return 0, false
}

func readSafetyAuditStateReadOnly(safetyStatePath, homeDir string, windowStartMs int64) RetroSafetyMonitor {
	resolved := strings.TrimSpace(safetyStatePath)
	if resolved == "" && homeDir != "" {
		resolved = filepath.Join(homeDir, ".agy-dart", "safety-audit-state.json")
	}
	if resolved == "" {
		return RetroSafetyMonitor{Available: false}
	}
	abs, err := filepath.Abs(resolved)
	if err != nil {
		return RetroSafetyMonitor{Available: false}
	}
	lst, err := os.Lstat(abs)
	if err != nil || lst.Mode()&os.ModeSymlink != 0 || !lst.Mode().IsRegular() || lst.Size() == 0 || lst.Size() > 4*1024*1024 {
		return RetroSafetyMonitor{Available: false}
	}
	raw, err := os.ReadFile(abs)
	if err != nil {
		return RetroSafetyMonitor{Available: false}
	}
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	var doc struct {
		Buckets map[string]struct {
			PrecheckCalls           int            `json:"precheckCalls"`
			HeavyCalls              int            `json:"heavyCalls"`
			RateLimit429Count       int            `json:"rateLimit429Count"`
			FallbackEscalationCount int            `json:"fallbackEscalationCount"`
			Reasons                 map[string]int `json:"reasons"`
		} `json:"buckets"`
	}
	if json.Unmarshal(raw, &doc) != nil || doc.Buckets == nil {
		return RetroSafetyMonitor{Available: false}
	}

	minMinute := int64(0)
	if windowStartMs > 0 {
		minMinute = windowStartMs / 60000
	}
	res := RetroSafetyMonitor{Available: true}
	reasonsMap := make(map[string]int)
	for k, b := range doc.Buckets {
		minute, err := strconv.ParseInt(k, 10, 64)
		if err != nil || minute < minMinute {
			continue
		}
		res.PrecheckCalls += b.PrecheckCalls
		res.HeavyCalls += b.HeavyCalls
		res.RateLimit429Count += b.RateLimit429Count
		res.FallbackEscalations += b.FallbackEscalationCount
		for rk, rv := range b.Reasons {
			if rv > 0 {
				reasonsMap[rk] += rv
			}
		}
	}
	topReasons := make([]RetroSafetyReason, 0, len(reasonsMap))
	for rk, rv := range reasonsMap {
		topReasons = append(topReasons, RetroSafetyReason{
			Reason: redactAndFlatten(rk, 64),
			Count:  rv,
		})
	}
	sort.Slice(topReasons, func(i, j int) bool {
		if topReasons[i].Count != topReasons[j].Count {
			return topReasons[i].Count > topReasons[j].Count
		}
		return topReasons[i].Reason < topReasons[j].Reason
	})
	if len(topReasons) > 4 {
		topReasons = topReasons[:4]
	}
	res.TopReasons = topReasons
	return res
}

func readWorkspacePitfallAnchors(workspace, memoryDir string, snap config.Snapshot) []string {
	memRoot := strings.TrimSpace(memoryDir)
	if memRoot == "" {
		memRoot = strings.TrimSpace(snap.MemoryDir)
	}
	if memRoot == "" && workspace != "" {
		memRoot = filepath.Join(workspace, ".agy-dart", "memory")
	}
	if memRoot == "" {
		return []string{}
	}
	pitfallsPath := filepath.Join(memRoot, memorybank.TopicsDirname, "pitfalls.md")
	lst, err := os.Lstat(pitfallsPath)
	if err != nil || lst.Mode()&os.ModeSymlink != 0 || !lst.Mode().IsRegular() || lst.Size() > 512*1024 {
		return []string{}
	}
	raw, err := os.ReadFile(pitfallsPath)
	if err != nil {
		return []string{}
	}
	state := memorybank.ParseHeader(string(raw))
	if state.Body == "" {
		return []string{}
	}
	var anchors []string
	for _, line := range splitLinesCRLF(state.Body) {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "### ") {
			if clean := redactAndFlatten(strings.TrimPrefix(t, "### "), 100); clean != "" {
				anchors = append(anchors, clean)
			}
		}
	}
	if len(anchors) > 4 {
		anchors = anchors[len(anchors)-4:]
	}
	for i, j := 0, len(anchors)-1; i < j; i, j = i+1, j-1 {
		anchors[i], anchors[j] = anchors[j], anchors[i]
	}
	if anchors == nil {
		return []string{}
	}
	return anchors
}

func collectWorkspaceAblationCandidates(
	resolvedWorkspace string,
	env config.Env,
	userCorrections []string,
	hotFiles []RetroHotFile,
	windowDays int,
	sessionsMatched int,
	deadline time.Time,
) []RetroAblationCandidate {
	out := []RetroAblationCandidate{}
	if resolvedWorkspace == "" || time.Now().After(deadline) || !isDirectoryPath(resolvedWorkspace) {
		return out
	}
	harness := AuditHarness(HarnessAuditOptions{
		Workspace:     resolvedWorkspace,
		WorkspaceOnly: true,
		Env:           env,
	})
	if !harness.OK {
		return out
	}

	seenKeys := make(map[string]struct{})
	seenTargets := make(map[string]struct{})
	var blobParts []string
	blobParts = append(blobParts, userCorrections...)
	for _, hf := range hotFiles {
		blobParts = append(blobParts, hf.Path)
	}
	frictionBlob := strings.ToLower(strings.Join(blobParts, " "))

	for _, f := range harness.Findings {
		if len(out) >= maxRetroAblationCandidates {
			break
		}
		flatTarget := redactAndFlatten(f.Target, 80)
		key := flatTarget + ":" + f.Code
		if _, dup := seenKeys[key]; dup {
			continue
		}
		seenKeys[key] = struct{}{}
		seenTargets[flatTarget] = struct{}{}
		out = append(out, RetroAblationCandidate{
			Target: flatTarget,
			Signal: redactAndFlatten(fmt.Sprintf("%s (%s)", f.Code, f.Metric), 110),
			Action: redactAndFlatten(f.Recommendation, 120),
		})
	}

	// Only emit zero-correction low-friction heuristics when >= 3 sessions were observed.
	if sessionsMatched >= 3 {
		for _, sf := range harness.ScannedFiles {
			if len(out) >= maxRetroAblationCandidates {
				break
			}
			if sf.Kind != "rule" && sf.Kind != "skill" {
				continue
			}
			minTok := 500
			if sf.Kind == "skill" {
				minTok = 1000
			}
			if sf.Tokens < minTok {
				continue
			}
			flatTarget := redactAndFlatten(sf.Path, 80)
			if _, dup := seenTargets[flatTarget]; dup {
				continue
			}
			ext := filepath.Ext(sf.Path)
			stem := strings.ToLower(strings.TrimSuffix(filepath.Base(sf.Path), ext))
			parentStem := strings.ToLower(filepath.Base(filepath.Dir(sf.Path)))
			touched := (stem != "" && stem != "agents" && stem != "skill" && strings.Contains(frictionBlob, stem)) ||
				(parentStem != "" && parentStem != "rules" && parentStem != "skills" && strings.Contains(frictionBlob, parentStem))
			if !touched {
				seenTargets[flatTarget] = struct{}{}
				out = append(out, RetroAblationCandidate{
					Target: flatTarget,
					Signal: redactAndFlatten(fmt.Sprintf("~%d tok %s, 0 related corrections across %d session(s) in %dd", sf.Tokens, sf.Kind, sessionsMatched, windowDays), 110),
					Action: "Candidate for ablation slimming; test removing stale rules against evals.",
				})
			}
		}
	}
	return out
}

func marshalCompactNoEscape(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(buf.Bytes(), []byte{'\n'}), nil
}

func enforceRetroReportBudget(report RetroAuditReport, maxBytes int) RetroAuditReport {
	fits := func(r *RetroAuditReport) bool {
		b, err := marshalCompactNoEscape(r)
		return err == nil && len(b) <= maxBytes
	}
	if fits(&report) {
		return report
	}

	trimmed := report
	// Copy slices so we don't alias callers
	trimmed.AblationCandidates = append([]RetroAblationCandidate{}, report.AblationCandidates...)
	trimmed.SkillCandidates = append([]RetroSkillCandidate{}, report.SkillCandidates...)
	trimmed.RuleCandidatesHint = append([]RetroRuleCandidateHint{}, report.RuleCandidatesHint...)
	trimmed.FrictionSignals.UserCorrections = append([]string{}, report.FrictionSignals.UserCorrections...)
	trimmed.FrictionSignals.RecurringErrors = append([]RetroRecurringError{}, report.FrictionSignals.RecurringErrors...)
	trimmed.FrictionSignals.HotFiles = append([]RetroHotFile{}, report.FrictionSignals.HotFiles...)
	trimmed.FrictionSignals.MemoryPitfalls = append([]string{}, report.FrictionSignals.MemoryPitfalls...)
	trimmed.Overview.ProjectAreas = append([]RetroProjectArea{}, report.Overview.ProjectAreas...)
	trimmed.Overview.Models = append([]RetroModelStat{}, report.Overview.Models...)
	trimmed.WorkingWell = append([]RetroWorkingWell{}, report.WorkingWell...)

	trimOps := []func(minKeep int) bool{
		func(m int) bool {
			if len(trimmed.AblationCandidates) > m {
				trimmed.AblationCandidates = trimmed.AblationCandidates[:len(trimmed.AblationCandidates)-1]
				return true
			}
			return false
		},
		func(m int) bool {
			if len(trimmed.SkillCandidates) > m {
				trimmed.SkillCandidates = trimmed.SkillCandidates[:len(trimmed.SkillCandidates)-1]
				return true
			}
			return false
		},
		func(m int) bool {
			if len(trimmed.RuleCandidatesHint) > m {
				trimmed.RuleCandidatesHint = trimmed.RuleCandidatesHint[:len(trimmed.RuleCandidatesHint)-1]
				return true
			}
			return false
		},
		func(m int) bool {
			if len(trimmed.FrictionSignals.UserCorrections) > m {
				trimmed.FrictionSignals.UserCorrections = trimmed.FrictionSignals.UserCorrections[:len(trimmed.FrictionSignals.UserCorrections)-1]
				return true
			}
			return false
		},
		func(m int) bool {
			if len(trimmed.FrictionSignals.RecurringErrors) > m {
				trimmed.FrictionSignals.RecurringErrors = trimmed.FrictionSignals.RecurringErrors[:len(trimmed.FrictionSignals.RecurringErrors)-1]
				return true
			}
			return false
		},
		func(m int) bool {
			if len(trimmed.FrictionSignals.HotFiles) > m {
				trimmed.FrictionSignals.HotFiles = trimmed.FrictionSignals.HotFiles[:len(trimmed.FrictionSignals.HotFiles)-1]
				return true
			}
			return false
		},
		func(m int) bool {
			if len(trimmed.FrictionSignals.MemoryPitfalls) > m {
				trimmed.FrictionSignals.MemoryPitfalls = trimmed.FrictionSignals.MemoryPitfalls[:len(trimmed.FrictionSignals.MemoryPitfalls)-1]
				return true
			}
			return false
		},
		func(m int) bool {
			if len(trimmed.Overview.ProjectAreas) > m {
				trimmed.Overview.ProjectAreas = trimmed.Overview.ProjectAreas[:len(trimmed.Overview.ProjectAreas)-1]
				return true
			}
			return false
		},
		func(m int) bool {
			if len(trimmed.Overview.Models) > m {
				trimmed.Overview.Models = trimmed.Overview.Models[:len(trimmed.Overview.Models)-1]
				return true
			}
			return false
		},
		func(m int) bool {
			if len(trimmed.WorkingWell) > m {
				trimmed.WorkingWell = trimmed.WorkingWell[:len(trimmed.WorkingWell)-1]
				return true
			}
			return false
		},
	}

	for _, minRem := range []int{1, 0} {
		for round := 0; round < 32 && !fits(&trimmed); round++ {
			changed := false
			for _, op := range trimOps {
				if op(minRem) {
					changed = true
					if fits(&trimmed) {
						break
					}
				}
			}
			if !changed {
				break
			}
		}
		if fits(&trimmed) {
			break
		}
	}
	trimmed.Overview.SummaryCapped = true
	return trimmed
}

func resolveRetroBrainRoots(env config.Env, explicit []string) []string {
	if len(explicit) > 0 {
		out := make([]string, 0, len(explicit))
		for _, r := range explicit {
			if t := strings.TrimSpace(r); t != "" {
				abs, err := filepath.Abs(t)
				if err == nil {
					out = append(out, abs)
				}
			}
		}
		return out
	}
	var roots []string
	if env != nil {
		if envDir, ok := env.Lookup("ANTIGRAVITY_GEMINI_DIR"); ok && strings.TrimSpace(envDir) != "" {
			for _, sub := range []string{"antigravity", "antigravity-ide", "antigravity-cli"} {
				roots = append(roots, filepath.Join(strings.TrimSpace(envDir), sub, "brain"))
			}
		}
		if home := strings.TrimSpace(env.Home()); home != "" {
			for _, sub := range []string{"antigravity", "antigravity-ide", "antigravity-cli"} {
				roots = append(roots, filepath.Join(home, ".gemini", sub, "brain"))
			}
		}
	}
	return roots
}

// AuditRetro runs the Stage A read-only cross-session friction & bidirectional retro audit.
func AuditRetro(opts RetroAuditOptions) RetroAuditReport {
	start := time.Now()
	env := opts.Env
	if env == nil {
		env = config.OSEnv()
	}
	snap := config.Load(env)

	safeDays := opts.Days
	if safeDays < 1 {
		safeDays = DefaultRetroDays
	} else if safeDays > 365 {
		safeDays = 365
	}
	safeRecent := opts.Recent
	if safeRecent < 1 {
		safeRecent = DefaultRetroRecent
	} else if safeRecent > 200 {
		safeRecent = 200
	}
	safeBudgetMs := opts.MaxBudgetMs
	if safeBudgetMs < 100 {
		safeBudgetMs = DefaultRetroMaxBudgetMs
	} else if safeBudgetMs > 10000 {
		safeBudgetMs = 10000
	}
	deadline := start.Add(time.Duration(safeBudgetMs) * time.Millisecond)

	nowMs := opts.NowMs
	if nowMs <= 0 {
		nowMs = time.Now().UnixMilli()
	}
	nowTime := time.UnixMilli(nowMs).UTC()
	windowStartMs := nowMs - int64(safeDays)*86400000

	resolvedWorkspace := ""
	if ws := strings.TrimSpace(opts.Workspace); ws != "" {
		if abs, err := filepath.Abs(ws); err == nil {
			resolvedWorkspace = abs
		}
	}
	workspaceFilterKey := ""
	if resolvedWorkspace != "" {
		workspaceFilterKey = normalizeRetroWorkspaceKey(resolvedWorkspace)
	}

	roots := resolveRetroBrainRoots(env, opts.BrainRoots)
	extraBuf := 0
	if workspaceFilterKey != "" {
		extraBuf = safeRecent
	}
	candidates, totalDiscovered, budgetHit := discoverRetroTranscripts(roots, windowStartMs, safeRecent, deadline, extraBuf)

	projectAreaCounts := make(map[string]int)
	modelStats := make(map[string]*RetroModelStat)
	type hotFileAcc struct {
		path       string
		edits      int
		failCycles int
		sessions   map[string]struct{}
	}
	hotFileMap := make(map[string]*hotFileAcc)
	type errAcc struct {
		signature string
		count     int
		sessions  map[string]struct{}
	}
	errorMap := make(map[string]*errAcc)
	bustTotals := make(map[string]int)
	userCorrections := []string{}
	seenCorrectionKeys := make(map[string]struct{})
	type workflowAcc struct {
		workflow       string
		sessions       int
		totalTools     int
		passedSessions int
		sampleGoal     string
	}
	cleanWorkflowMap := make(map[string]*workflowAcc)

	sessionsScanned := 0
	sessionsMatched := 0
	subagentSessions := 0
	hitRateSum := 0.0
	hitRateSessions := 0
	highContextSessions := 0
	lowCacheHitSessions := 0
	highCacheHitSessions := 0
	highCacheHitSum := 0.0
	cleanConvergeSessions := 0
	batchToolSessions := 0
	totalBatchToolCalls := 0
	var earliestMs, latestMs int64
	budgetTruncated := budgetHit

	for _, cand := range candidates {
		if sessionsMatched >= safeRecent {
			break
		}
		if time.Now().After(deadline) {
			budgetTruncated = true
			break
		}

		rawSteps, steps := readRetroTranscriptStepsBounded(cand.filePath, maxRetroTranscriptBytes)
		if len(steps) == 0 {
			continue
		}
		sessionsScanned++

		wsInfo := inferRetroSessionWorkspaces(steps)
		areaLabel := shortRetroWorkspaceLabel(wsInfo.primary)
		projectAreaCounts[areaLabel]++

		if workspaceFilterKey != "" {
			matchesWs := false
			for _, p := range wsInfo.explicitRaw {
				if isPathInsideOrEqual(p, resolvedWorkspace) {
					matchesWs = true
					break
				}
			}
			if !matchesWs {
				for _, p := range wsInfo.toolCwdRaw {
					if isPathInsideOrEqual(p, resolvedWorkspace) {
						matchesWs = true
						break
					}
				}
			}
			if !matchesWs {
				for _, p := range wsInfo.touchedPaths {
					if isPathInsideOrEqual(p, resolvedWorkspace) {
						matchesWs = true
						break
					}
				}
			}
			if !matchesWs {
				continue
			}
		}

		sessionsMatched++

		hasHumanUserInput := false
		hasSubagentSender := false
		sessionBatchCalls := 0
		sessionFailedChecks := 0
		sessionCorrectionCount := 0
		sessionToolCalls := 0
		sessionSawPass := false
		sessionFirstGoal := ""
		var sessionToolChain []string
		seenSessionTools := make(map[string]struct{})
		recentEditedInSession := make(map[string]struct{})
		sessionFileEdits := make(map[string]int)
		sessionFileFails := make(map[string]int)

		workspaceHint := resolvedWorkspace
		if workspaceHint == "" {
			workspaceHint = wsInfo.primary
		}

		for _, step := range steps {
			if step == nil {
				continue
			}
			ts, ok := parseRetroTimeMs(firstNonNil(step["created_at"], step["timestamp"], step["ts"]))
			if !ok {
				ts = cand.mtimeMs
			}
			if ts > 0 {
				if earliestMs == 0 || ts < earliestMs {
					earliestMs = ts
				}
				if latestMs == 0 || ts > latestMs {
					latestMs = ts
				}
			}

			rawType := ""
			if s, ok := step["type"].(string); ok {
				rawType = strings.ToUpper(strings.TrimSpace(s))
			}
			if rawType == "SYSTEM_MESSAGE" {
				stxt := extractRetroStepText(firstNonNil(step["content"], step["text"]))
				if retroSubagentSenderRE.MatchString(stxt) {
					hasSubagentSender = true
				}
			}

			// 1. Authentic USER_INPUT only -> correction extraction
			if userText := ExtractAuthenticUserInput(step); userText != "" {
				hasHumanUserInput = true
				if sessionFirstGoal == "" {
					goalCand := redactAndFlatten(userText, 80)
					if goalCand != "" && !retroBareSlashCmdRE.MatchString(goalCand) && !retroControlCommandRE.MatchString(goalCand) {
						sessionFirstGoal = goalCand
					}
				}
				if snippet := extractCorrectionSnippet(userText); snippet != "" {
					sessionCorrectionCount++
					if len(userCorrections) < maxRetroCorrections {
						dedupKey := strings.ToLower(snippet)
						if _, dup := seenCorrectionKeys[dedupKey]; !dup {
							seenCorrectionKeys[dedupKey] = struct{}{}
							userCorrections = append(userCorrections, snippet)
						}
					}
				}
			}

			// 2. Tool calls -> edit tracking + batch tool usage
			for _, tc := range extractRetroToolCalls(step) {
				sessionToolCalls++
				if tc.bare != "" && len(sessionToolChain) < 6 {
					if _, seen := seenSessionTools[tc.bare]; !seen {
						seenSessionTools[tc.bare] = struct{}{}
						sessionToolChain = append(sessionToolChain, tc.bare)
					}
				}
				if _, isBatch := retroBatchToolNames[tc.bare]; isBatch {
					sessionBatchCalls++
				}
				for _, rawPath := range extractEditedPathsFromRetroCall(tc) {
					norm := normalizeRetroDisplayPath(rawPath, workspaceHint)
					if norm == "" {
						continue
					}
					sessionFileEdits[norm]++
					recentEditedInSession[norm] = struct{}{}
				}
			}

			// 3. Tool results / check failures
			errInfo := extractRetroErrorInfo(step)
			if len(errInfo.signatures) > 0 {
				for _, sig := range errInfo.signatures {
					rec := errorMap[sig]
					if rec == nil {
						rec = &errAcc{signature: sig, sessions: make(map[string]struct{})}
						errorMap[sig] = rec
					}
					rec.count++
					rec.sessions[cand.convID] = struct{}{}
				}
				if !errInfo.isReadGuardDenial {
					sessionFailedChecks++
					for f := range recentEditedInSession {
						sessionFileFails[f]++
					}
				}
			} else if isRetroToolResultOrErrorStep(step) {
				resText := extractRetroStepText(firstNonNil(step["tool_result"], step["output"], step["content"]))
				if retroPassResultRE.MatchString(resText) {
					clear(recentEditedInSession)
					sessionSawPass = true
				}
			}
		}

		if !hasHumanUserInput && hasSubagentSender {
			subagentSessions++
		}

		diag := transcript.AnalyzeSteps(rawSteps, transcript.AnalyzeOptions{Now: nowTime})
		modelName := redactAndFlatten(diag.CurrentModel, 48)
		if modelName == "" {
			modelName = "unknown"
		}
		mStat := modelStats[modelName]
		if mStat == nil {
			mStat = &RetroModelStat{Model: modelName}
			modelStats[modelName] = mStat
		}
		mStat.Sessions++
		mStat.Turns += diag.TurnsWithUsage

		if diag.CacheableTurns >= 1 {
			hitRateSum += diag.WeightedHitRate
			hitRateSessions++
			if diag.CacheableTurns >= 2 && diag.WeightedHitRate < 0.5 {
				lowCacheHitSessions++
			}
			if diag.CacheableTurns >= 2 && diag.WeightedHitRate >= 0.85 {
				highCacheHitSessions++
				highCacheHitSum += diag.WeightedHitRate
			}
		}
		if diag.PeakContextTokens > retroHighContextThreshold {
			highContextSessions++
		}

		if diag.CompactionCount > 0 {
			bustTotals["compaction"] += diag.CompactionCount
		}
		if diag.CacheBusts > diag.CompactionCount {
			bustTotals["prefix_bust"] += diag.CacheBusts - diag.CompactionCount
		}

		for _, oscLabel := range diag.LoopWatch.OscillatingFiles {
			norm := normalizeRetroDisplayPath(oscLabel, workspaceHint)
			if norm == "" {
				continue
			}
			if _, ok := sessionFileFails[norm]; !ok {
				sessionFileFails[norm] = 1
			}
			if _, ok := sessionFileEdits[norm]; !ok {
				sessionFileEdits[norm] = 2
			}
		}

		for norm, fails := range sessionFileFails {
			edits := sessionFileEdits[norm]
			if edits == 0 {
				edits = 1
			}
			rec := hotFileMap[norm]
			if rec == nil {
				rec = &hotFileAcc{path: norm, sessions: make(map[string]struct{})}
				hotFileMap[norm] = rec
			}
			rec.edits += edits
			rec.failCycles += fails
			rec.sessions[cand.convID] = struct{}{}
		}

		if diag.TurnsWithUsage >= 2 && diag.LoopWatch.EditFailOscillations == 0 && sessionFailedChecks == 0 {
			cleanConvergeSessions++
		}

		if hasHumanUserInput &&
			sessionCorrectionCount == 0 &&
			sessionFailedChecks == 0 &&
			diag.LoopWatch.EditFailOscillations == 0 &&
			sessionToolCalls >= 3 &&
			len(sessionToolChain) >= 2 {
			wfSig := strings.Join(sessionToolChain, " -> ")
			wfRec := cleanWorkflowMap[wfSig]
			if wfRec == nil {
				wfRec = &workflowAcc{workflow: wfSig}
				cleanWorkflowMap[wfSig] = wfRec
			}
			wfRec.sessions++
			wfRec.totalTools += sessionToolCalls
			if sessionSawPass {
				wfRec.passedSessions++
			}
			if wfRec.sampleGoal == "" && sessionFirstGoal != "" {
				wfRec.sampleGoal = sessionFirstGoal
			}
		}

		if sessionBatchCalls >= 2 {
			batchToolSessions++
			totalBatchToolCalls += sessionBatchCalls
		}
	}

	// Build sorted slices
	hotFiles := make([]RetroHotFile, 0, len(hotFileMap))
	for _, r := range hotFileMap {
		hotFiles = append(hotFiles, RetroHotFile{
			Path:       r.path,
			FailCycles: r.failCycles,
			Edits:      r.edits,
			Sessions:   len(r.sessions),
		})
	}
	sort.Slice(hotFiles, func(i, j int) bool {
		if hotFiles[i].FailCycles != hotFiles[j].FailCycles {
			return hotFiles[i].FailCycles > hotFiles[j].FailCycles
		}
		if hotFiles[i].Sessions != hotFiles[j].Sessions {
			return hotFiles[i].Sessions > hotFiles[j].Sessions
		}
		if hotFiles[i].Edits != hotFiles[j].Edits {
			return hotFiles[i].Edits > hotFiles[j].Edits
		}
		return hotFiles[i].Path < hotFiles[j].Path
	})
	if len(hotFiles) > maxRetroHotFiles {
		hotFiles = hotFiles[:maxRetroHotFiles]
	}

	recurringErrors := make([]RetroRecurringError, 0, len(errorMap))
	for _, r := range errorMap {
		recurringErrors = append(recurringErrors, RetroRecurringError{
			Signature: r.signature,
			Count:     r.count,
			Sessions:  len(r.sessions),
		})
	}
	sort.Slice(recurringErrors, func(i, j int) bool {
		if recurringErrors[i].Count != recurringErrors[j].Count {
			return recurringErrors[i].Count > recurringErrors[j].Count
		}
		if recurringErrors[i].Sessions != recurringErrors[j].Sessions {
			return recurringErrors[i].Sessions > recurringErrors[j].Sessions
		}
		return recurringErrors[i].Signature < recurringErrors[j].Signature
	})
	if len(recurringErrors) > maxRetroRecurringErrors {
		recurringErrors = recurringErrors[:maxRetroRecurringErrors]
	}

	topBustCauses := make([]RetroCacheBustCause, 0, len(bustTotals))
	for cause, cnt := range bustTotals {
		topBustCauses = append(topBustCauses, RetroCacheBustCause{Cause: cause, Count: cnt})
	}
	sort.Slice(topBustCauses, func(i, j int) bool {
		if topBustCauses[i].Count != topBustCauses[j].Count {
			return topBustCauses[i].Count > topBustCauses[j].Count
		}
		return topBustCauses[i].Cause < topBustCauses[j].Cause
	})
	if len(topBustCauses) > 5 {
		topBustCauses = topBustCauses[:5]
	}

	safetyMonitor := readSafetyAuditStateReadOnly(opts.SafetyStatePath, env.Home(), windowStartMs)
	memoryPitfalls := readWorkspacePitfallAnchors(resolvedWorkspace, opts.MemoryDir, snap)

	projectAreas := make([]RetroProjectArea, 0, len(projectAreaCounts))
	for area, cnt := range projectAreaCounts {
		pct := 0.0
		if sessionsScanned > 0 {
			pct = roundFloat((float64(cnt)/float64(sessionsScanned))*100, 1)
		}
		projectAreas = append(projectAreas, RetroProjectArea{Area: area, Sessions: cnt, Pct: pct})
	}
	sort.Slice(projectAreas, func(i, j int) bool {
		if projectAreas[i].Sessions != projectAreas[j].Sessions {
			return projectAreas[i].Sessions > projectAreas[j].Sessions
		}
		return projectAreas[i].Area < projectAreas[j].Area
	})
	if len(projectAreas) > 6 {
		projectAreas = projectAreas[:6]
	}

	models := make([]RetroModelStat, 0, len(modelStats))
	for _, m := range modelStats {
		models = append(models, *m)
	}
	sort.Slice(models, func(i, j int) bool {
		if models[i].Sessions != models[j].Sessions {
			return models[i].Sessions > models[j].Sessions
		}
		if models[i].Turns != models[j].Turns {
			return models[i].Turns > models[j].Turns
		}
		return models[i].Model < models[j].Model
	})
	if len(models) > 6 {
		models = models[:6]
	}

	workingWell := []RetroWorkingWell{}
	if highCacheHitSessions > 0 {
		workingWell = append(workingWell, RetroWorkingWell{
			Pattern:  "high_kv_cache_efficiency",
			Sessions: highCacheHitSessions,
			Detail:   fmt.Sprintf("%d/%d session(s) sustained >=85%% KV-cache hit rate (avg %s%%).", highCacheHitSessions, sessionsMatched, strconv.FormatFloat(roundFloat((highCacheHitSum/float64(highCacheHitSessions))*100, 1), 'f', -1, 64)),
		})
	}
	if batchToolSessions > 0 {
		workingWell = append(workingWell, RetroWorkingWell{
			Pattern:  "batched_tool_execution",
			Sessions: batchToolSessions,
			Detail:   fmt.Sprintf("%d/%d session(s) leveraged batch tools (%d calls) to cut round-trips.", batchToolSessions, sessionsMatched, totalBatchToolCalls),
		})
	}
	if cleanConvergeSessions > 0 {
		workingWell = append(workingWell, RetroWorkingWell{
			Pattern:  "low_retry_convergence",
			Sessions: cleanConvergeSessions,
			Detail:   fmt.Sprintf("%d/%d session(s) converged with zero edit-fail oscillations.", cleanConvergeSessions, sessionsMatched),
		})
	}
	if len(workingWell) > 3 {
		workingWell = workingWell[:3]
	}

	ruleHints := []RetroRuleCandidateHint{}
	for i := 0; i < len(hotFiles) && i < 2; i++ {
		hf := hotFiles[i]
		ruleHints = append(ruleHints, RetroRuleCandidateHint{
			Source: "hot_file",
			Signal: fmt.Sprintf("%s (%d fail cycles across %d session(s))", hf.Path, hf.FailCycles, hf.Sessions),
			Focus:  fmt.Sprintf("Document invariants & required verification before editing %s.", hf.Path),
		})
	}
	for i := 0; i < len(userCorrections) && i < 2; i++ {
		ruleHints = append(ruleHints, RetroRuleCandidateHint{
			Source: "user_correction",
			Signal: userCorrections[i],
			Focus:  "Encode explicit preference/guardrail in AGENTS.md to prevent repeated user interruption.",
		})
	}
	for i := 0; i < len(recurringErrors) && i < 2; i++ {
		re := recurringErrors[i]
		ruleHints = append(ruleHints, RetroRuleCandidateHint{
			Source: "recurring_error",
			Signal: fmt.Sprintf("%s (x%d)", re.Signature, re.Count),
			Focus:  "Add pre-check or troubleshooting anchor for this recurring failure signature.",
		})
	}
	if len(ruleHints) > 6 {
		ruleHints = ruleHints[:6]
	}

	wfList := make([]*workflowAcc, 0, len(cleanWorkflowMap))
	for _, w := range cleanWorkflowMap {
		wfList = append(wfList, w)
	}
	sort.Slice(wfList, func(i, j int) bool {
		if wfList[i].sessions != wfList[j].sessions {
			return wfList[i].sessions > wfList[j].sessions
		}
		if wfList[i].passedSessions != wfList[j].passedSessions {
			return wfList[i].passedSessions > wfList[j].passedSessions
		}
		if wfList[i].totalTools != wfList[j].totalTools {
			return wfList[i].totalTools > wfList[j].totalTools
		}
		return wfList[i].workflow < wfList[j].workflow
	})
	if len(wfList) > maxRetroSkillCandidates {
		wfList = wfList[:maxRetroSkillCandidates]
	}
	skillCandidates := make([]RetroSkillCandidate, 0, len(wfList))
	for _, w := range wfList {
		denom := w.sessions
		if denom < 1 {
			denom = 1
		}
		skillCandidates = append(skillCandidates, RetroSkillCandidate{
			Workflow:       redactAndFlatten(w.workflow, 96),
			Sessions:       w.sessions,
			AvgTools:       roundFloat(float64(w.totalTools)/float64(denom), 1),
			PassedSessions: w.passedSessions,
			SampleGoal:     redactAndFlatten(w.sampleGoal, 80),
		})
	}

	ablationCandidates := collectWorkspaceAblationCandidates(
		resolvedWorkspace,
		env,
		userCorrections,
		hotFiles,
		safeDays,
		sessionsMatched,
		deadline,
	)

	avgCacheHitRate := 0.0
	if hitRateSessions > 0 {
		avgCacheHitRate = roundFloat(hitRateSum/float64(hitRateSessions), 4)
	}
	highContextPct := 0.0
	if sessionsMatched > 0 {
		highContextPct = roundFloat((float64(highContextSessions)/float64(sessionsMatched))*100, 1)
	}

	fromDate := time.UnixMilli(windowStartMs).UTC().Format("2006-01-02")
	if earliestMs > 0 {
		fromDate = time.UnixMilli(earliestMs).UTC().Format("2006-01-02")
	}
	toDate := time.UnixMilli(nowMs).UTC().Format("2006-01-02")
	if latestMs > 0 {
		toDate = time.UnixMilli(latestMs).UTC().Format("2006-01-02")
	}

	var wsFilterPtr *string
	if resolvedWorkspace != "" {
		lbl := shortRetroWorkspaceLabel(resolvedWorkspace)
		wsFilterPtr = &lbl
	}

	rawReport := RetroAuditReport{
		OK: true,
		Overview: RetroOverview{
			WindowDays:          safeDays,
			RecentLimit:         safeRecent,
			WorkspaceFilter:     wsFilterPtr,
			SessionsDiscovered:  totalDiscovered,
			SessionsScanned:     sessionsScanned,
			SessionsMatched:     sessionsMatched,
			SubagentSessions:    subagentSessions,
			TimeRange:           RetroTimeRange{From: fromDate, To: toDate},
			ProjectAreas:        projectAreas,
			Models:              models,
			AvgCacheHitRate:     avgCacheHitRate,
			HighContextSessions: highContextSessions,
			HighContextPct:      highContextPct,
			ElapsedMs:           time.Since(start).Milliseconds(),
			BudgetTruncated:     budgetTruncated,
			SummaryCapped:       false,
		},
		FrictionSignals: RetroFrictionSignals{
			HotFiles:        hotFiles,
			UserCorrections: userCorrections,
			RecurringErrors: recurringErrors,
			SafetyAndCacheDrags: RetroSafetyAndCacheDrags{
				LowCacheHitSessions: lowCacheHitSessions,
				TopCacheBustCauses:  topBustCauses,
				SafetyMonitor:       safetyMonitor,
			},
			MemoryPitfalls: memoryPitfalls,
		},
		WorkingWell:        workingWell,
		RuleCandidatesHint: ruleHints,
		AblationCandidates: ablationCandidates,
		SkillCandidates:    skillCandidates,
	}

	return enforceRetroReportBudget(rawReport, MaxRetroSummaryBytes)
}

// FormatRetroMarkdown renders the Stage A retro audit report as Markdown strictly <= 6144 UTF-8 bytes.
func FormatRetroMarkdown(report RetroAuditReport) string {
	if !report.OK {
		reason := report.Reason
		if reason == "" {
			reason = "unknown_error"
		}
		return "Retro audit failed: " + reason
	}
	ov := report.Overview
	fr := report.FrictionSignals
	hitPct := strconv.FormatFloat(roundFloat(ov.AvgCacheHitRate*100, 1), 'f', -1, 64) + "%"

	promptSkeleton := strings.Join([]string{
		"## Stage B Synthesis Prompt (Paste into Main Session)",
		"",
		"Based ONLY on the hard facts above, produce a concise 4-section retrospective:",
		"1. **What's Working** — highlight proven habits to keep.",
		"2. **Friction Analysis** — diagnose root causes behind hot files, corrections, and recurring errors.",
		"3. **Rule Diff (`AGENTS.md` / `/learn`)** — <=5 rules to ADD for repeated friction + stale/over-scaffolded rules to PRUNE via ablation.",
		"4. **Skill Distillation & Quick Wins** — turn proven zero-correction workflows into concise Skills + 2-3 immediate config tweaks.",
	}, "\n")

	headerLines := []string{
		fmt.Sprintf("# agy-dart Cross-Session Retro Audit (%s .. %s)", ov.TimeRange.From, ov.TimeRange.To),
		"",
		fmt.Sprintf("- **Sessions**: %d matched (%d scanned, %d subagent) | **Window**: %dd", ov.SessionsMatched, ov.SessionsScanned, ov.SubagentSessions, ov.WindowDays),
		fmt.Sprintf("- **Cache Hit Avg**: %s | **High Context (>130k)**: %d (%s%%) | **Elapsed**: %dms", hitPct, ov.HighContextSessions, strconv.FormatFloat(ov.HighContextPct, 'f', -1, 64), ov.ElapsedMs),
	}
	if ov.WorkspaceFilter != nil && *ov.WorkspaceFilter != "" {
		headerLines = append(headerLines, fmt.Sprintf("- **Workspace Filter**: `%s`", *ov.WorkspaceFilter))
	}
	if len(ov.ProjectAreas) > 0 {
		parts := make([]string, len(ov.ProjectAreas))
		for i, p := range ov.ProjectAreas {
			parts[i] = fmt.Sprintf("%s (%d, %s%%)", p.Area, p.Sessions, strconv.FormatFloat(p.Pct, 'f', -1, 64))
		}
		headerLines = append(headerLines, "- **Project Areas**: "+strings.Join(parts, "; "))
	}
	if len(ov.Models) > 0 {
		parts := make([]string, len(ov.Models))
		for i, m := range ov.Models {
			parts[i] = fmt.Sprintf("%s (%ds/%dt)", m.Model, m.Sessions, m.Turns)
		}
		headerLines = append(headerLines, "- **Models**: "+strings.Join(parts, "; "))
	}

	var bodyLines []string
	bodyLines = append(bodyLines, "", "## Working Well")
	if len(report.WorkingWell) == 0 {
		bodyLines = append(bodyLines, "- No benchmark efficiency patterns observed yet.")
	} else {
		for _, w := range report.WorkingWell {
			bodyLines = append(bodyLines, fmt.Sprintf("- **%s**: %s", w.Pattern, w.Detail))
		}
	}

	bodyLines = append(bodyLines, "", "## Friction Signals")
	if len(fr.HotFiles) > 0 {
		bodyLines = append(bodyLines, "### Hot Files (Edit -> Fail Churn)")
		for _, f := range fr.HotFiles {
			bodyLines = append(bodyLines, fmt.Sprintf("- `%s` — %d fail cycle(s), %d edit(s), %d session(s)", f.Path, f.FailCycles, f.Edits, f.Sessions))
		}
	}
	if len(fr.UserCorrections) > 0 {
		bodyLines = append(bodyLines, "### User Corrections (USER_INPUT Only)")
		for _, c := range fr.UserCorrections {
			bodyLines = append(bodyLines, "- "+c)
		}
	}
	if len(fr.RecurringErrors) > 0 {
		bodyLines = append(bodyLines, "### Recurring Errors")
		for _, e := range fr.RecurringErrors {
			bodyLines = append(bodyLines, fmt.Sprintf("- `%s` — x%d (%d session(s))", e.Signature, e.Count, e.Sessions))
		}
	}

	drags := fr.SafetyAndCacheDrags
	bustNote := "none"
	if len(drags.TopCacheBustCauses) > 0 {
		parts := make([]string, len(drags.TopCacheBustCauses))
		for i, b := range drags.TopCacheBustCauses {
			parts[i] = fmt.Sprintf("%s=%d", b.Cause, b.Count)
		}
		bustNote = strings.Join(parts, ", ")
	}
	safetyNote := "state unavailable"
	if drags.SafetyMonitor.Available {
		safetyNote = fmt.Sprintf("prechecks=%d, heavy=%d, 429=%d", drags.SafetyMonitor.PrecheckCalls, drags.SafetyMonitor.HeavyCalls, drags.SafetyMonitor.RateLimit429Count)
	}
	bodyLines = append(bodyLines,
		"### Cache & Safety Drags",
		fmt.Sprintf("- Low cache hit (<50%%): %d session(s) | Bust causes: %s", drags.LowCacheHitSessions, bustNote),
		"- Safety Monitor: "+safetyNote,
	)
	if len(fr.MemoryPitfalls) > 0 {
		bodyLines = append(bodyLines, "### Memory Pitfall Anchors")
		for _, p := range fr.MemoryPitfalls {
			bodyLines = append(bodyLines, "- "+p)
		}
	}

	if len(report.RuleCandidatesHint) > 0 {
		bodyLines = append(bodyLines, "", "## Rule Candidate Seeds")
		for _, r := range report.RuleCandidatesHint {
			bodyLines = append(bodyLines, fmt.Sprintf("- [%s] %s -> %s", r.Source, r.Signal, r.Focus))
		}
	}
	if len(report.AblationCandidates) > 0 {
		bodyLines = append(bodyLines, "", "## Ablation Candidates (Prune Stale / Over-Scaffolded Rules)")
		for _, a := range report.AblationCandidates {
			bodyLines = append(bodyLines, fmt.Sprintf("- `%s` — %s -> %s", a.Target, a.Signal, a.Action))
		}
	}
	if len(report.SkillCandidates) > 0 {
		bodyLines = append(bodyLines, "", "## Proven Workflows (Skill Distillation Candidates)")
		for _, sk := range report.SkillCandidates {
			goalNote := ""
			if sk.SampleGoal != "" {
				goalNote = fmt.Sprintf(` | sample: "%s"`, sk.SampleGoal)
			}
			bodyLines = append(bodyLines, fmt.Sprintf("- `%s` (%d clean session(s), avg %s tools%s)", sk.Workflow, sk.Sessions, strconv.FormatFloat(sk.AvgTools, 'f', -1, 64), goalNote))
		}
	}

	fixedTail := "\n\n" + promptSkeleton
	headText := strings.Join(headerLines, "\n")
	fullBody := "\n" + strings.Join(bodyLines, "\n")
	fullCombined := headText + fullBody + fixedTail
	if len(fullCombined) <= MaxRetroSummaryBytes {
		return fullCombined
	}

	const trimNote = "\n- ...(trimmed)"
	fixedBytes := len(headText) + len(fixedTail)
	budgetForBody := MaxRetroSummaryBytes - fixedBytes - len(trimNote)
	var kept []string
	usedBytes := 0
	for _, line := range bodyLines {
		piece := "\n" + line
		if usedBytes+len(piece) > budgetForBody {
			break
		}
		kept = append(kept, line)
		usedBytes += len(piece)
	}
	trimmedBody := trimNote
	if len(kept) > 0 {
		trimmedBody = "\n" + strings.Join(kept, "\n") + trimNote
	}
	combined := headText + trimmedBody + fixedTail
	if len(combined) <= MaxRetroSummaryBytes {
		return combined
	}
	return utf8cap.Truncate(combined, MaxRetroSummaryBytes)
}

// RenderRetroHTML renders a zero-external-URL single-file offline HTML retrospective report card.
// Strictly complies with font policy: `'Source Han Sans CN', sans-serif` only.
func RenderRetroHTML(report RetroAuditReport) string {
	ov := report.Overview
	fr := report.FrictionSignals
	drags := fr.SafetyAndCacheDrags
	sm := drags.SafetyMonitor
	hitPct := strconv.FormatFloat(roundFloat(ov.AvgCacheHitRate*100, 1), 'f', -1, 64) + "%"

	esc := html.EscapeString

	var workHTML strings.Builder
	if len(report.WorkingWell) == 0 {
		workHTML.WriteString(`<p class="muted">暂无显著标杆会话样本。</p>`)
	} else {
		workHTML.WriteString("<ul>")
		for _, w := range report.WorkingWell {
			fmt.Fprintf(&workHTML, "<li><strong>%s</strong>：%s</li>", esc(w.Pattern), esc(w.Detail))
		}
		workHTML.WriteString("</ul>")
	}

	var hotHTML strings.Builder
	if len(fr.HotFiles) == 0 {
		hotHTML.WriteString(`<p class="muted">未检测到跨会话重复编辑失败热点。</p>`)
	} else {
		hotHTML.WriteString(`<table><thead><tr><th>文件路径</th><th>失败轮次</th><th>编辑次数</th><th>涉及会话</th></tr></thead><tbody>`)
		for _, f := range fr.HotFiles {
			fmt.Fprintf(&hotHTML, "<tr><td><code>%s</code></td><td>%d</td><td>%d</td><td>%d</td></tr>", esc(f.Path), f.FailCycles, f.Edits, f.Sessions)
		}
		hotHTML.WriteString(`</tbody></table>`)
	}

	var corrHTML strings.Builder
	if len(fr.UserCorrections) == 0 {
		corrHTML.WriteString(`<p class="muted">窗口内未检测到显著纠偏/打断短句。</p>`)
	} else {
		corrHTML.WriteString("<ul>")
		for _, c := range fr.UserCorrections {
			fmt.Fprintf(&corrHTML, "<li>%s</li>", esc(c))
		}
		corrHTML.WriteString("</ul>")
	}

	var errHTML strings.Builder
	if len(fr.RecurringErrors) == 0 {
		errHTML.WriteString(`<p class="muted">未检测到重复失败签名。</p>`)
	} else {
		errHTML.WriteString("<ul>")
		for _, e := range fr.RecurringErrors {
			fmt.Fprintf(&errHTML, "<li><code>%s</code> — %d 次（%d 会话）</li>", esc(e.Signature), e.Count, e.Sessions)
		}
		errHTML.WriteString("</ul>")
	}

	safetySummary := "本机未检测到 safety-audit-state.json"
	if sm.Available {
		safetySummary = fmt.Sprintf("预检 %d 次 · 重审 %d 次 · 429 %d 次", sm.PrecheckCalls, sm.HeavyCalls, sm.RateLimit429Count)
	}

	var ruleHTML strings.Builder
	if len(report.RuleCandidatesHint) == 0 {
		ruleHTML.WriteString(`<p class="muted">暂无自动提取的规则补丁种子。</p>`)
	} else {
		ruleHTML.WriteString("<ul>")
		for _, r := range report.RuleCandidatesHint {
			fmt.Fprintf(&ruleHTML, "<li><code>%s</code> %s → %s</li>", esc(r.Source), esc(r.Signal), esc(r.Focus))
		}
		ruleHTML.WriteString("</ul>")
	}

	var ablHTML strings.Builder
	if len(report.AblationCandidates) == 0 {
		ablHTML.WriteString(`<p class="muted">暂未检测到需消融精简的工作区规则或技能。</p>`)
	} else {
		ablHTML.WriteString("<ul>")
		for _, a := range report.AblationCandidates {
			fmt.Fprintf(&ablHTML, "<li><code>%s</code> — %s → %s</li>", esc(a.Target), esc(a.Signal), esc(a.Action))
		}
		ablHTML.WriteString("</ul>")
	}

	var skillHTML strings.Builder
	if len(report.SkillCandidates) == 0 {
		skillHTML.WriteString(`<p class="muted">窗口内暂无满足多步零纠偏条件的成功轨迹。</p>`)
	} else {
		skillHTML.WriteString("<ul>")
		for _, sk := range report.SkillCandidates {
			goalSuffix := ""
			if sk.SampleGoal != "" {
				goalSuffix = " · " + esc(sk.SampleGoal)
			}
			fmt.Fprintf(&skillHTML, "<li><code>%s</code>（%d 场，均 %s 次工具）%s</li>",
				esc(sk.Workflow), sk.Sessions, strconv.FormatFloat(sk.AvgTools, 'f', -1, 64), goalSuffix)
		}
		skillHTML.WriteString("</ul>")
	}

	fromStr := ov.TimeRange.From
	if fromStr == "" {
		fromStr = "-"
	}
	toStr := ov.TimeRange.To
	if toStr == "" {
		toStr = "-"
	}

	return fmt.Sprintf(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">
<title>agy-dart 跨会话复盘报告 (%s .. %s)</title>
<style>
  :root {
    --bg: #0f172a;
    --card: #1e293b;
    --border: #334155;
    --text: #f1f5f9;
    --muted: #94a3b8;
    --accent: #38bdf8;
    --ok: #34d399;
    --warn: #fbbf24;
    --bad: #f87171;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px;
    background: var(--bg);
    color: var(--text);
    font-family: 'Source Han Sans CN', sans-serif;
    font-variant-numeric: lining-nums tabular-nums;
    font-synthesis-weight: none;
    line-height: 1.55;
  }
  .wrap { max-width: 960px; margin: 0 auto; }
  h1 { margin: 0 0 6px; font-size: 22px; font-weight: 700; }
  h2 { margin: 0 0 10px; font-size: 16px; font-weight: 700; color: var(--accent); }
  .sub { color: var(--muted); font-size: 13px; margin-bottom: 18px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 18px; }
  .kpi { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 14px; }
  .kpi-label { font-size: 12px; color: var(--muted); }
  .kpi-val { font-size: 22px; font-weight: 700; margin-top: 4px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin-bottom: 14px; }
  table { width: 100%%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-weight: 500; }
  ul { margin: 0; padding-left: 18px; font-size: 13px; }
  li { margin-bottom: 6px; }
  code { background: #0b1220; padding: 2px 6px; border-radius: 4px; font-family: 'Source Han Sans CN', sans-serif; font-size: 12px; }
  .muted { color: var(--muted); font-size: 13px; margin: 0; }
  .ok { color: var(--ok); }
  .warn { color: var(--warn); }
  .bad { color: var(--bad); }
</style>
</head>
<body>
<div class="wrap">
  <h1>agy-dart 跨会话摩擦复盘报告</h1>
  <div class="sub">区间：%s ~ %s · 近 %d 天 · 本地只读零外链生成</div>

  <div class="grid">
    <div class="kpi"><div class="kpi-label">匹配会话 / 已扫描</div><div class="kpi-val">%d / %d</div></div>
    <div class="kpi"><div class="kpi-label">平均缓存命中率</div><div class="kpi-val ok">%s</div></div>
    <div class="kpi"><div class="kpi-label">高上下文 (&gt;130k)</div><div class="kpi-val warn">%d (%s%%)</div></div>
    <div class="kpi"><div class="kpi-label">低命中会话 (&lt;50%%)</div><div class="kpi-val bad">%d</div></div>
  </div>

  <div class="card">
    <h2>1. 标杆高效模式 (Working Well)</h2>
    %s
  </div>

  <div class="card">
    <h2>2. 热点震荡文件 (Hot Files)</h2>
    %s
  </div>

  <div class="card">
    <h2>3. 用户纠偏信号 (仅 USER_INPUT 脱敏短句)</h2>
    %s
  </div>

  <div class="card">
    <h2>4. 高频报错签名与缓存/安检拖累</h2>
    %s
    <p class="muted" style="margin-top:10px;">Safety Monitor：%s</p>
  </div>

  <div class="card">
    <h2>5. 规则补丁候选种子 (AGENTS.md / /learn)</h2>
    %s
  </div>

  <div class="card">
    <h2>6. 可消融精简候选与可沉淀 Skill 轨迹</h2>
    %s
    <h3 style="margin:12px 0 6px;font-size:14px;color:var(--muted);">零纠偏成功轨迹（可反推精简 Skill）</h3>
    %s
  </div>
</div>
</body>
</html>
`,
		esc(ov.TimeRange.From), esc(ov.TimeRange.To),
		esc(fromStr), esc(toStr), ov.WindowDays,
		ov.SessionsMatched, ov.SessionsScanned,
		esc(hitPct),
		ov.HighContextSessions, strconv.FormatFloat(ov.HighContextPct, 'f', -1, 64),
		drags.LowCacheHitSessions,
		workHTML.String(),
		hotHTML.String(),
		corrHTML.String(),
		errHTML.String(), esc(safetySummary),
		ruleHTML.String(),
		ablHTML.String(),
		skillHTML.String(),
	)
}

func isSensitiveHTMLTarget(p string) bool {
	if p == "" {
		return false
	}
	if ok, _ := security.DetectSensitiveFile(p); ok {
		return true
	}
	return retroSensitiveHTMLRE.MatchString(filepath.ToSlash(p))
}

func collectSystemAncestorKeys(homeDir string) map[string]struct{} {
	keys := make(map[string]struct{})
	addAncestors := func(p string) {
		if p == "" {
			return
		}
		cur, err := filepath.Abs(p)
		if err != nil {
			return
		}
		for i := 0; i < 32 && cur != ""; i++ {
			k := cur
			if runtime.GOOS == "windows" {
				k = strings.ToLower(k)
			}
			keys[k] = struct{}{}
			next := filepath.Dir(cur)
			if next == "" || next == cur {
				break
			}
			cur = next
		}
	}
	addAncestors(os.TempDir())
	addAncestors(homeDir)
	return keys
}

type SafeHTMLOutputPath struct {
	AbsTarget       string
	CanonicalTarget string
	ParentDir       string
}

// ResolveSafeHTMLOutputPath validates and canonicalizes an HTML output path, refusing UNC, sensitive, and symlink paths.
func ResolveSafeHTMLOutputPath(rawHTMLPath string, homeDir string) (SafeHTMLOutputPath, error) {
	trimmed := strings.TrimSpace(rawHTMLPath)
	if trimmed == "" {
		return SafeHTMLOutputPath{}, errors.New("HTML output path must be a non-empty string")
	}
	if strings.ContainsRune(trimmed, 0) {
		return SafeHTMLOutputPath{}, errors.New("refusing HTML output path containing NUL byte")
	}
	if isUNCPath(trimmed) {
		return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report to UNC path: %s", trimmed)
	}
	absTarget, err := filepath.Abs(trimmed)
	if err != nil {
		return SafeHTMLOutputPath{}, err
	}
	if isUNCPath(absTarget) {
		return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report to UNC path: %s", absTarget)
	}
	if isSensitiveHTMLTarget(absTarget) {
		return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report to sensitive path: %s", absTarget)
	}
	if lst, lErr := os.Lstat(absTarget); lErr == nil {
		if lst.Mode()&os.ModeSymlink != 0 || !lst.Mode().IsRegular() {
			return SafeHTMLOutputPath{}, fmt.Errorf("refusing to overwrite symlink or non-regular file: %s", absTarget)
		}
	} else if !errors.Is(lErr, os.ErrNotExist) {
		return SafeHTMLOutputPath{}, lErr
	}

	systemAncestors := collectSystemAncestorKeys(homeDir)
	parentDir := filepath.Dir(absTarget)
	var missingTail []string
	cur := parentDir
	existingAncestor := ""
	for depth := 0; depth < 64; depth++ {
		lst, lErr := os.Lstat(cur)
		if lErr == nil {
			curKey := cur
			if runtime.GOOS == "windows" {
				curKey = strings.ToLower(curKey)
			}
			if lst.Mode()&os.ModeSymlink != 0 {
				if _, ok := systemAncestors[curKey]; !ok {
					return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report through symlinked parent directory: %s", cur)
				}
			}
			st := lst
			if lst.Mode()&os.ModeSymlink != 0 {
				var sErr error
				st, sErr = os.Stat(cur)
				if sErr != nil {
					return SafeHTMLOutputPath{}, sErr
				}
			}
			if !st.IsDir() {
				return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report: parent path is not a directory: %s", cur)
			}
			existingAncestor = cur
			break
		}
		if !errors.Is(lErr, os.ErrNotExist) {
			return SafeHTMLOutputPath{}, lErr
		}
		next := filepath.Dir(cur)
		if next == "" || next == cur {
			return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report: no existing parent directory for %s", absTarget)
		}
		missingTail = append([]string{filepath.Base(cur)}, missingTail...)
		cur = next
	}
	if existingAncestor == "" {
		return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report: parent directory resolution exceeded depth limit for %s", absTarget)
	}

	walk := existingAncestor
	for depth := 0; depth < 64; depth++ {
		walkKey := walk
		if runtime.GOOS == "windows" {
			walkKey = strings.ToLower(walkKey)
		}
		if _, ok := systemAncestors[walkKey]; !ok {
			if lst, lErr := os.Lstat(walk); lErr == nil && lst.Mode()&os.ModeSymlink != 0 {
				return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report through symlinked parent directory: %s", walk)
			}
		}
		next := filepath.Dir(walk)
		if next == "" || next == walk {
			break
		}
		walk = next
	}

	realAncestor, err := resolveCanonicalLocal(existingAncestor)
	if err != nil {
		return SafeHTMLOutputPath{}, err
	}
	if isUNCPath(realAncestor) {
		return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report to UNC realpath: %s", realAncestor)
	}
	canonicalParent := realAncestor
	if len(missingTail) > 0 {
		canonicalParent = filepath.Join(append([]string{realAncestor}, missingTail...)...)
	}
	canonicalTarget := filepath.Join(canonicalParent, filepath.Base(absTarget))
	if isUNCPath(canonicalTarget) {
		return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report to UNC realpath: %s", canonicalTarget)
	}
	if isSensitiveHTMLTarget(canonicalTarget) {
		return SafeHTMLOutputPath{}, fmt.Errorf("refusing to write HTML report to sensitive canonical path: %s", canonicalTarget)
	}
	return SafeHTMLOutputPath{
		AbsTarget:       absTarget,
		CanonicalTarget: canonicalTarget,
		ParentDir:       canonicalParent,
	}, nil
}

func writeSafeRetroHTML(rawHTMLPath, homeDir string, report RetroAuditReport) error {
	safeHTML, err := ResolveSafeHTMLOutputPath(rawHTMLPath, homeDir)
	if err != nil {
		return err
	}
	content := RenderRetroHTML(report)
	if err := os.MkdirAll(safeHTML.ParentDir, 0o755); err != nil {
		return err
	}
	finalRealParent, err := resolveCanonicalLocal(safeHTML.ParentDir)
	if err != nil {
		return err
	}
	norm := func(p string) string {
		if runtime.GOOS == "windows" {
			return strings.ToLower(p)
		}
		return p
	}
	if isUNCPath(finalRealParent) || norm(finalRealParent) != norm(safeHTML.ParentDir) {
		return fmt.Errorf("refusing to write HTML report: parent directory changed to symlink/unexpected realpath: %s", finalRealParent)
	}
	finalTarget := filepath.Join(finalRealParent, filepath.Base(safeHTML.CanonicalTarget))
	if isSensitiveHTMLTarget(finalTarget) {
		return fmt.Errorf("refusing to write HTML report to sensitive path: %s", finalTarget)
	}
	if lst, lErr := os.Lstat(finalTarget); lErr == nil {
		if lst.Mode()&os.ModeSymlink != 0 || !lst.Mode().IsRegular() {
			return fmt.Errorf("refusing to overwrite symlink or non-regular file: %s", finalTarget)
		}
	} else if !errors.Is(lErr, os.ErrNotExist) {
		return lErr
	}
	return os.WriteFile(finalTarget, []byte(content), 0o644)
}

// RunRetroAudit runs AuditRetro, optionally writes the offline HTML report, and formats JSON or Markdown.
func RunRetroAudit(_ context.Context, env config.Env, opts RetroAuditOptions) (string, error) {
	if opts.Env == nil {
		opts.Env = env
	}
	if opts.Env == nil {
		opts.Env = config.OSEnv()
	}

	asJSON := opts.JSON || strings.EqualFold(strings.TrimSpace(opts.Format), "json")
	rep := AuditRetro(opts)

	if strings.TrimSpace(opts.HTMLPath) != "" {
		if err := writeSafeRetroHTML(opts.HTMLPath, opts.Env.Home(), rep); err != nil {
			return "", err
		}
	}

	if asJSON {
		pretty, err := formatJSON(rep)
		if err != nil {
			return "", err
		}
		if len(pretty) <= MaxRetroSummaryBytes {
			return pretty, nil
		}
		compact, err := marshalCompactNoEscape(rep)
		if err != nil {
			return "", err
		}
		return string(compact) + "\n", nil
	}

	md := FormatRetroMarkdown(rep)
	if strings.TrimSpace(opts.HTMLPath) != "" {
		note := fmt.Sprintf("\n\nOffline HTML report written to: %s", opts.HTMLPath)
		if utf8.ValidString(md + note) {
			md += note
		}
	}
	return md, nil
}

// RetroAuditHelp returns CLI usage text for `agy-dart audit retro`.
func RetroAuditHelp() string {
	return `Usage: agy-dart audit retro [options]

Options:
  --days <N>            Lookback window in days (default: 14)
  --recent <N>          Max recent sessions to aggregate (default: 40)
  --workspace, -w <dir> Filter sessions by workspace & read topics/pitfalls.md
  --format <md|json>    Output format (default: md)
  --json                Shorthand for --format json
  --html <path>         Write single-file offline HTML report card
  --brain-root <dir>    Override brain root directory (repeatable, for testing)
  --memory-dir <dir>    Override memory bank directory
  --safety-state <path> Override safety-audit-state.json path
  -h, --help            Show this help`
}
