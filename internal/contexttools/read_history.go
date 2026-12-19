package contexttools

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	"agy-dart/internal/handoff"
	"agy-dart/internal/identity"
	"agy-dart/internal/ignore"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/security"
	"agy-dart/internal/store"
	"agy-dart/internal/transcript"
	"agy-dart/internal/utf8cap"
)

const (
	readHistoryChunkBytes = 3200
	groupBatchIndex       = -1
)

var (
	reNativeReadHeader      = regexp.MustCompile(`^Created At: ([^\r\n]+)\r?\nCompleted At: ([^\r\n]+)\r?\n(?:Showing lines (\d+)-(\d+) of (\d+)|Partial read \(lines (\d+)-(\d+) of (\d+)\)\. Showing bytes [^\r\n]*)\r?\n\s*(\d+): `)
	reTruncatedGap          = regexp.MustCompile(`\r?\n<truncated ([1-9]\d*) bytes>\r?\n`)
	reRHDeliveryHeader      = regexp.MustCompile(`^\[Message\][ \t]+timestamp=(\S+)[ \t]+sender=([A-Za-z0-9._-]+)[ \t]+(?:priority=\S+[ \t]+)?content=([\s\S]+)$`)
	reCompactionStep        = regexp.MustCompile(`^(?:CHECKPOINT|CONTEXT_(?:COMPACTION|RESET|SUMMARY)|CONVERSATION_SUMMARY)$`)
	reRHFailedStatus        = regexp.MustCompile(`(?i)^(?:error|failed|failure|cancelled|canceled|aborted|denied|rejected|interrupted)$`)
	reRHFailedNative        = regexp.MustCompile(`(?i)^\s*(?:error(?:\s+in\b|:)|ENOENT\b|EACCES\b|permission denied\b|(?:tool|read|operation)\s+(?:was\s+)?(?:failed|cancelled|canceled|denied)\b)`)
	reRHUnconfirmedNotFound = regexp.MustCompile(`(?i)^\s*(?:no such file:|file not found:|open\s+[^:\r\n]+:\s*(?:no such file|permission denied)\b)`)
	reRHSliceSection        = regexp.MustCompile(`^## (?:Slice|Outline): ([^\r\n]+?) \(\d+ lines\)( \[encoding: (?:utf-16le|utf-16be|gb18030), read-only\])?(?:\r?\n|$)`)
	reRHSliceLineHead       = regexp.MustCompile(`^## (Slice|Outline): ([^\r\n]+?) \((\d+) lines\)( \[encoding: (?:utf-16le|utf-16be|gb18030), read-only\])?\r?$`)
	reRHErrorLineHead       = regexp.MustCompile(`^## (Slice|Outline): (.+)$`)
	reRHRangeHeader         = regexp.MustCompile(`^--- L(\d+)-L(\d+) \(of (\d+)\) ---$`)
	reRHNumberedFirst       = regexp.MustCompile(`^\s*(\d+): `)
	reRHLineRange           = regexp.MustCompile(`^(.*):\s*[Ll]?\d+(?:\s*[-,]\s*[Ll]?\d+)*\s*$`)
	reRHSliceError          = regexp.MustCompile(`(?im)^## (?:Slice|Outline): [^\n]+\r?\nERROR:`)
	reRHSliceNumbered       = regexp.MustCompile(`(?m)^--- L(\d+)-L\d+ \(of \d+\) ---\r?\n[ \t]*\d+: `)
	reRHDotSecretDir        = regexp.MustCompile(`(?i)(?:^|/)\.(?:git|gemini|ssh|gnupg|aws)(?:/|$)`)
	reRHSubagentChildID     = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)
	reRHReservedChildID     = regexp.MustCompile(`(?i)^(?:system|user|default|all|none|null|unknown|__unbound__)$`)
	reRHCatEnvelope         = regexp.MustCompile(`\n[ \t]*\[Message\][ \t]+timestamp=`)
)

type readHistoryMeta struct {
	V                   int                  `json:"v,omitempty"`
	Ws                  string               `json:"ws"`
	AmbiguousWorkspace  bool                 `json:"ambiguousWorkspace,omitempty"`
	FileIdentity        string               `json:"fileIdentity,omitempty"`
	HasUserInstructions bool                 `json:"hasUserInstructions,omitempty"`
	Logs                []readHistoryLogMeta `json:"logs"`
}

func decodeReadHistoryMeta(raw string) (readHistoryMeta, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return readHistoryMeta{}, false
	}
	var env struct {
		V  json.RawMessage `json:"v"`
		Ts int64           `json:"ts"`
	}
	if json.Unmarshal([]byte(trimmed), &env) == nil && len(env.V) > 0 && env.V[0] == '"' {
		var inner string
		if json.Unmarshal(env.V, &inner) == nil {
			var meta readHistoryMeta
			if json.Unmarshal([]byte(inner), &meta) == nil && meta.Ws != "" {
				return meta, true
			}
		}
	}
	var meta readHistoryMeta
	if json.Unmarshal([]byte(trimmed), &meta) == nil && meta.Ws != "" {
		return meta, true
	}
	return readHistoryMeta{}, false
}

func encodeReadHistoryMeta(meta readHistoryMeta, nowMs int64) (string, error) {
	inner, err := json.Marshal(meta)
	if err != nil {
		return "", err
	}
	env := struct {
		V  string `json:"v"`
		Ts int64  `json:"ts"`
	}{
		V:  string(inner),
		Ts: nowMs,
	}
	b, err := json.Marshal(env)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

type readHistoryLogMeta struct {
	Location    int        `json:"location"`
	Dev         *uint64    `json:"dev,omitempty"`
	Ino         *uint64    `json:"ino,omitempty"`
	BirthtimeMs float64    `json:"birthtimeMs,omitempty"`
	Size        int64      `json:"size"`
	MtimeMs     float64    `json:"mtimeMs"`
	Order       [][]any    `json:"order,omitempty"`
	Handles     [][]string `json:"handles,omitempty"`
	Preferred   []string   `json:"preferred,omitempty"`
	Refs        [][]any    `json:"refs"`
	Occurrences []string   `json:"occurrences,omitempty"`
}

func rhInoMatches(stored, actual uint64) bool {
	if stored == actual {
		return true
	}
	const maxSafeJSInt = uint64(1)<<53 - 1
	return actual > maxSafeJSInt && float64(stored) == float64(actual)
}

func matchesRHSnapshot(lm readHistoryLogMeta, st rhFileIdentity, hasFileIdentity bool) bool {
	if lm.Dev != nil && *lm.Dev != st.Dev {
		return false
	}
	if lm.Ino != nil && !rhInoMatches(*lm.Ino, st.Ino) {
		return false
	}
	if lm.BirthtimeMs > 0 && st.BirthtimeMs > 0 && math.Abs(st.BirthtimeMs-lm.BirthtimeMs) > 1.0 {
		return false
	}
	if hasFileIdentity && lm.Dev == nil && lm.Ino == nil {
		return false
	}
	return st.Size > lm.Size || (st.Size == lm.Size && math.Abs(st.MtimeMs-lm.MtimeMs) <= 1.0)
}

func matchesRHOpenedLog(meta readHistoryMeta, lm readHistoryLogMeta, fstat rhFileIdentity, pathStat rhFileIdentity, hasPathStat bool) bool {
	hasFileIdentity := meta.FileIdentity != ""
	if matchesRHSnapshot(lm, fstat, hasFileIdentity) {
		return true
	}
	// Legacy Windows markers recorded dev=0 from path stat while fstat reports the volume serial.
	if runtime.GOOS == "windows" && !hasFileIdentity && lm.Dev != nil && *lm.Dev == 0 && hasPathStat && pathStat.Dev == 0 {
		if lm.Ino != nil && !rhInoMatches(*lm.Ino, fstat.Ino) {
			return false
		}
		if lm.BirthtimeMs > 0 && fstat.BirthtimeMs > 0 && math.Abs(fstat.BirthtimeMs-lm.BirthtimeMs) > 1.0 {
			return false
		}
		if !(fstat.Size > lm.Size || (fstat.Size == lm.Size && math.Abs(fstat.MtimeMs-lm.MtimeMs) <= 1.0)) {
			return false
		}
		return fstat.Size == pathStat.Size && math.Abs(fstat.MtimeMs-pathStat.MtimeMs) <= 1.0
	}
	return false
}

type rhTarget struct {
	name          string
	paths         []string
	identity      []string
	relative      bool
	grouped       bool
	child         string
	call          string
	mixedEncoding bool
}

type rhReadAnchor struct {
	group string
	time  *int64
	step  *int
}

type rhReceipt struct {
	body          string
	paths         []string
	base          string
	time          *int64
	step          *int
	read          *rhReadAnchor
	name          string
	child         string
	rel           bool
	group         bool
	mixedEncoding bool
}

type rhPair struct {
	base       string
	read       *rhReadAnchor
	occurrence string
	preferred  *rhPair
	timeMs     int64
	hasTime    bool
	step       *int
	relative   bool
	ref        []any
}

type rhMirrorEntry struct {
	pair  *rhPair
	head  int
	tail  int
	gap   int
	proof string
}

type rhDeliveredItem struct {
	sourceId     string
	legacyId     string
	groupId      string
	label        string
	contentLabel string
	kind         string
	body         string
	paths        []string
	noOccurrence bool
	timeMs       int64
	step         int
	hasStep      bool
}

func rhSha256Hex(parts ...[]byte) string {
	h := sha256.New()
	for _, p := range parts {
		h.Write(p)
	}
	return hex.EncodeToString(h.Sum(nil))
}

func rhDigestJSON(v any) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	b := bytes.TrimSuffix(buf.Bytes(), []byte("\n"))
	return rhSha256Hex(b)
}

func rhSourceID(v any) string {
	return "read-history:" + rhDigestJSON(v)
}

func rhHashWorkspaceKey(cwd string, evalSymlinks bool) string {
	resolved, err := filepath.Abs(cwd)
	if err != nil {
		resolved = cwd
	}
	if evalSymlinks {
		if realP, err := filepath.EvalSymlinks(resolved); err == nil {
			resolved = realP
		}
	}
	norm := filepath.ToSlash(filepath.Clean(resolved))
	if runtime.GOOS == "windows" {
		norm = strings.ToLower(norm)
	}
	return rhSha256Hex([]byte(norm))
}

func rhRawWorkspaceKey(cwd string) string {
	return rhHashWorkspaceKey(cwd, false)
}

func rhWorkspaceKey(cwd string) string {
	return rhHashWorkspaceKey(cwd, true)
}

func rhStripDefaultAPI(name string) string {
	return strings.TrimPrefix(strings.TrimSpace(name), "default_api:")
}

func rhNormalizeCallName(call map[string]any) string {
	name := strMapStr(call, "name")
	if name == "" {
		if fn, ok := call["function"].(map[string]any); ok {
			name = strMapStr(fn, "name")
		}
	}
	return rhStripDefaultAPI(name)
}

func rhIsNativeReadName(name string) bool {
	return name == "read_file" || name == "view_file"
}

func rhIsFastReadName(name string) bool {
	switch name {
	case "read_slices", "mcp_agy-dart_fast_read_slices", "mcp__agy-dart_fast__read_slices":
		return true
	}
	return false
}

func strMapStr(m map[string]any, k string) string {
	if m == nil {
		return ""
	}
	s, _ := m[k].(string)
	return strings.TrimSpace(s)
}

func rhObjectArgs(v any) map[string]any {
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

func rhDecodeJSONString(raw string) (string, bool) {
	var s string
	if json.Unmarshal([]byte(raw), &s) == nil {
		return s, true
	}
	return "", false
}

type rhDeclaredTarget struct {
	name    string
	cwd     string
	paths   []string
	encoded string
}

func rhFastPath(raw string) (string, bool) {
	value := strings.TrimSpace(raw)
	if len(value) < 7 || !strings.EqualFold(value[:7], "file://") {
		return value, true
	}
	u, err := url.Parse(value)
	if err != nil || !strings.EqualFold(u.Scheme, "file") || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", false
	}
	if u.Host != "" && !(runtime.GOOS == "windows" && strings.EqualFold(u.Host, "localhost")) {
		return "", false
	}
	esc := strings.ToLower(u.EscapedPath())
	if strings.Contains(esc, "%2f") || strings.Contains(esc, "%5c") {
		return "", false
	}
	p := u.Path
	if runtime.GOOS == "windows" && len(p) >= 3 && p[0] == '/' &&
		((p[1] >= 'a' && p[1] <= 'z') || (p[1] >= 'A' && p[1] <= 'Z')) && p[2] == ':' {
		p = p[1:]
	}
	if p == "" || strings.ContainsRune(p, 0) {
		return "", false
	}
	return filepath.FromSlash(p), true
}

func rhDeclaredTargets(call map[string]any) *rhDeclaredTarget {
	name := rhNormalizeCallName(call)
	args := rhObjectArgs(call["args"])
	if args == nil {
		args = rhObjectArgs(call["arguments"])
	}
	if args == nil {
		args = rhObjectArgs(call["input"])
	}
	if args == nil {
		if fn, ok := call["function"].(map[string]any); ok {
			args = rhObjectArgs(fn["arguments"])
		}
	}
	if name == "call_mcp_tool" {
		name = rhStripDefaultAPI(firstNonEmptyRH(strMapStr(args, "ToolName"), strMapStr(args, "toolName")))
		if inner := rhObjectArgs(args["Arguments"]); inner != nil {
			args = inner
		} else if inner := rhObjectArgs(args["arguments"]); inner != nil {
			args = inner
		}
	}
	if rhIsNativeReadName(name) {
		var raw string
		for _, k := range []string{"Path", "AbsolutePath", "path", "filePath", "absolutePath", "file_path"} {
			if s, ok := args[k].(string); ok && strings.TrimSpace(s) != "" {
				raw = s
				break
			}
		}
		if raw == "" {
			return nil
		}
		var encoded string
		file := raw
		if strings.HasPrefix(raw, `"`) {
			encoded = raw
			decoded, ok := rhDecodeJSONString(raw)
			if !ok || strings.HasPrefix(decoded, `"`) {
				return nil
			}
			file = decoded
		}
		return &rhDeclaredTarget{
			name:    name,
			cwd:     strMapStr(args, "cwd"),
			paths:   []string{file},
			encoded: encoded,
		}
	}
	if !rhIsFastReadName(name) {
		return nil
	}
	var paths []string
	for _, it := range rhSliceArg(args["lineRanges"]) {
		if s, ok := it.(string); ok {
			if m := reRHLineRange.FindStringSubmatch(s); len(m) == 2 {
				paths = append(paths, strings.TrimSpace(m[1]))
			} else {
				paths = append(paths, "")
			}
		} else {
			paths = append(paths, "")
		}
	}
	for _, it := range rhSliceArg(args["outlines"]) {
		if s, ok := it.(string); ok && strings.TrimSpace(s) != "" {
			paths = append(paths, strings.TrimSpace(s))
		} else {
			paths = append(paths, "")
		}
	}
	for _, it := range rhSliceArg(args["slices"]) {
		if sm, ok := it.(map[string]any); ok {
			paths = append(paths, strMapStr(sm, "path"))
		} else {
			paths = append(paths, "")
		}
	}
	if len(paths) == 0 {
		return nil
	}
	rawCwd := strMapStr(args, "cwd")
	cwd, cwdOK := rhFastPath(rawCwd)
	if rawCwd != "" && (!cwdOK || cwd == "") {
		return nil
	}
	normPaths := make([]string, len(paths))
	for i, p := range paths {
		np, ok := rhFastPath(p)
		if !ok {
			normPaths[i] = ""
			continue
		}
		normPaths[i] = np
	}
	return &rhDeclaredTarget{
		name:  "read_slices",
		cwd:   cwd,
		paths: normPaths,
	}
}

func rhSliceArg(v any) []any {
	if v == nil {
		return nil
	}
	if arr, ok := v.([]any); ok {
		return arr
	}
	if s, ok := v.(string); ok {
		trimmed := strings.TrimSpace(s)
		if strings.HasPrefix(trimmed, "[") {
			var arr []any
			if json.Unmarshal([]byte(trimmed), &arr) == nil {
				return arr
			}
			return nil
		}
		return []any{s}
	}
	return []any{v}
}

func firstNonEmptyRH(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func rhExtractText(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case []any:
		var parts []string
		for _, item := range x {
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if t, _ := m["type"].(string); t != "text" {
				continue
			}
			if s, ok := m["text"].(string); ok {
				parts = append(parts, s)
			}
		}
		return strings.Join(parts, "\n")
	case map[string]any:
		if t, hasType := x["type"].(string); hasType && t != "text" {
			return ""
		}
		if s, ok := x["text"].(string); ok && s != "" {
			return s
		}
	}
	return ""
}

func rhCallID(call map[string]any) (string, bool) {
	for _, k := range []string{"id", "tool_call_id", "toolCallId", "call_id"} {
		if v := call[k]; v != nil {
			if s := strings.TrimSpace(fmt.Sprint(v)); s != "" && s != "<nil>" {
				return s, true
			}
		}
	}
	return "", false
}

func rhResultID(step map[string]any) (string, bool) {
	for _, k := range []string{"tool_call_id", "call_id", "toolCallId", "id"} {
		if v := step[k]; v != nil {
			if s := strings.TrimSpace(fmt.Sprint(v)); s != "" && s != "<nil>" {
				return s, true
			}
		}
	}
	return "", false
}

func rhStepIndex(step map[string]any) (int, bool) {
	for _, k := range []string{"step_index", "stepIndex", "step_idx", "stepIdx"} {
		if raw, ok := step[k]; ok && raw != nil {
			switch v := raw.(type) {
			case float64:
				return int(v), true
			case int:
				return v, true
			case json.Number:
				if n, err := v.Int64(); err == nil {
					return int(n), true
				}
			}
		}
	}
	return 0, false
}

func rhStepTimeMs(step map[string]any) (int64, bool) {
	for _, k := range []string{"created_at", "createdAt", "timestamp"} {
		if s := strMapStr(step, k); s != "" {
			if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
				return t.UnixMilli(), true
			}
			if t, err := time.Parse(time.RFC3339, s); err == nil {
				return t.UnixMilli(), true
			}
		}
	}
	return 0, false
}

func rhOwnedStep(step map[string]any, convID string) bool {
	if step == nil || transcript.IsSubagentStepMap(step) {
		return false
	}
	for _, k := range []string{"subagent", "is_subagent", "isSubagent", "isSidechain"} {
		if b, ok := step[k].(bool); ok && b {
			return false
		}
	}
	if convID != "" {
		for _, k := range []string{"conversation_id", "conversationId", "session_id", "sessionId"} {
			if s := strMapStr(step, k); s != "" && s != convID {
				return false
			}
		}
	}
	return true
}

func rhFailedStep(step map[string]any) bool {
	if step == nil {
		return false
	}
	for _, k := range []string{
		"error", "isError", "is_error", "failed", "aborted", "cancelled", "canceled",
		"is_interrupt", "isCancelled", "isCanceled", "is_cancelled", "is_canceled",
		"rejected", "denied", "interrupted",
	} {
		if b, ok := step[k].(bool); ok && b {
			return true
		}
		if k == "error" {
			if s, ok := step[k].(string); ok && strings.TrimSpace(s) != "" {
				return true
			}
			if m, ok := step[k].(map[string]any); ok && len(m) > 0 {
				return true
			}
		}
	}
	if b, ok := step["success"].(bool); ok && !b {
		return true
	}
	for _, k := range []string{"status", "stop_reason", "state", "outcome", "reason", "code"} {
		if st := strMapStr(step, k); st != "" && reRHFailedStatus.MatchString(st) {
			return true
		}
	}
	if ec, ok := step["exit_code"].(float64); ok && ec != 0 {
		return true
	}
	if ec, ok := step["exitCode"].(float64); ok && ec != 0 {
		return true
	}
	return false
}

func rhFailedDelivery(step map[string]any) bool {
	if rhFailedStep(step) {
		return true
	}
	for _, k := range []string{"result", "content", "toolResult", "tool_result", "toolResponse", "tool_response"} {
		if m, ok := step[k].(map[string]any); ok && rhFailedStep(m) {
			return true
		}
	}
	return false
}

func rhIsNativeReadReply(step map[string]any) bool {
	if strings.ToUpper(strMapStr(step, "type")) != "GENERIC" ||
		strings.ToUpper(strMapStr(step, "source")) != "MODEL" ||
		strings.ToUpper(strMapStr(step, "status")) != "DONE" {
		return false
	}
	content, ok := step["content"].(string)
	if !ok {
		return false
	}
	m := reNativeReadHeader.FindStringSubmatch(content)
	if len(m) != 10 {
		return false
	}
	startStr, endStr, totalStr := m[3], m[4], m[5]
	if startStr == "" {
		startStr, endStr, totalStr = m[6], m[7], m[8]
	}
	firstStr := m[9]
	if startStr == "" || startStr != firstStr {
		return false
	}
	start, e1 := strconv.Atoi(startStr)
	end, e2 := strconv.Atoi(endStr)
	total, e3 := strconv.Atoi(totalStr)
	return e1 == nil && e2 == nil && e3 == nil && start > 0 && start <= end && end <= total
}

func rhHasUnsafeRawPath(raw string) bool {
	if raw == "" || strings.HasPrefix(raw, "~") || strings.HasPrefix(raw, "//") || strings.HasPrefix(raw, `\\`) {
		return true
	}
	for i := 0; i < len(raw); i++ {
		if raw[i] < 0x20 {
			return true
		}
	}
	for _, seg := range strings.FieldsFunc(raw, func(r rune) bool { return r == '/' || r == '\\' }) {
		if seg == ".." {
			return true
		}
	}
	return false
}

func rhHasSymlinkAncestor(cwd string, abs pathutil.Abs) bool {
	cur := string(abs)
	cleanCwd := filepath.Clean(cwd)
	for {
		rel, err := filepath.Rel(cleanCwd, cur)
		if err != nil || rel == "." || rel == "" {
			break
		}
		if fi, err := os.Lstat(cur); err == nil && (fi.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 || isReparsePointInfo(fi)) {
			return true
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		cur = parent
	}
	return false
}

func rhVisibleTargets(paths []string, cwd string, ig *ignore.Matcher) []string {
	if len(paths) == 0 || cwd == "" {
		return nil
	}
	logicalRoot, err := pathutil.Resolve("", cwd)
	if err != nil {
		logicalRoot = pathutil.Abs(filepath.Clean(cwd))
	}
	realRoot, err := pathutil.Real(logicalRoot)
	if err != nil {
		realRoot = logicalRoot
	}
	seen := make(map[string]bool, len(paths))
	var out []string
	for _, raw := range paths {
		tr := strings.TrimSpace(raw)
		if rhHasUnsafeRawPath(tr) {
			return nil
		}
		if sens, _ := security.DetectSensitiveFile(tr); sens {
			return nil
		}
		abs, err := pathutil.Resolve(cwd, tr)
		if err != nil {
			return nil
		}
		inLogical := pathutil.Contains(logicalRoot, abs)
		inReal := pathutil.Contains(realRoot, abs)
		if !inLogical && !inReal {
			return nil
		}
		if realP, err := pathutil.Real(abs); err == nil {
			if !pathutil.Contains(realRoot, realP) {
				return nil
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil
		} else if _, lstatErr := os.Lstat(string(abs)); lstatErr == nil {
			return nil
		}
		baseRoot := logicalRoot
		if !inLogical && inReal {
			baseRoot = realRoot
		}
		if rhHasSymlinkAncestor(string(baseRoot), abs) {
			return nil
		}
		rel, err := filepath.Rel(string(baseRoot), string(abs))
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || strings.HasPrefix(rel, "../") {
			return nil
		}
		relPosix := filepath.ToSlash(rel)
		if relPosix == "." || relPosix == "" {
			return nil
		}
		if reRHDotSecretDir.MatchString(relPosix) {
			return nil
		}
		if sens, _ := security.DetectSensitiveFile(string(abs)); sens {
			return nil
		}
		if ig != nil && ig.Ignored(relPosix, false) {
			return nil
		}
		if !seen[relPosix] {
			seen[relPosix] = true
			out = append(out, relPosix)
		}
	}
	return out
}

func rhSameCwd(cwd, candidate string) bool {
	if strings.TrimSpace(candidate) == "" {
		return true
	}
	absCand, err := pathutil.Resolve("", candidate)
	if err != nil {
		return false
	}
	absCwd, err := pathutil.Resolve("", cwd)
	if err != nil {
		return false
	}
	if pathutil.Key(absCand) == pathutil.Key(absCwd) {
		return true
	}
	realCand, e1 := pathutil.Real(absCand)
	realCwd, e2 := pathutil.Real(absCwd)
	return e1 == nil && e2 == nil && pathutil.Key(realCand) == pathutil.Key(realCwd)
}

func rhResultEnvelope(step map[string]any) map[string]any {
	for _, k := range []string{"tool_result", "toolResult", "result"} {
		if m, ok := step[k].(map[string]any); ok {
			return m
		}
	}
	return nil
}

func rhLaunchedChild(call, result map[string]any, convID string) (string, map[string]any, bool) {
	name := rhNormalizeCallName(call)
	if name != "invoke_subagent" {
		return "", nil, false
	}
	cid, hasCID := rhCallID(call)
	rid, hasRID := rhResultID(result)
	if !hasCID || !hasRID || cid != rid {
		return "", nil, false
	}
	if resToolName := strMapStr(result, "tool_name"); resToolName != "" {
		stripped := rhStripDefaultAPI(resToolName)
		if resToolName != strMapStr(call, "name") && stripped != "invoke_subagent" {
			return "", nil, false
		}
	}
	env := rhResultEnvelope(result)
	if env == nil {
		return "", nil, false
	}
	child := firstNonEmptyRH(strMapStr(env, "conversationId"), strMapStr(env, "conversation_id"))
	if child == "" || child != strings.TrimSpace(child) || !reRHSubagentChildID.MatchString(child) ||
		reRHReservedChildID.MatchString(child) || child == convID {
		return "", nil, false
	}
	if rhFailedStep(call) || rhFailedStep(result) || rhFailedStep(env) {
		return "", nil, false
	}
	if parent := firstNonEmptyRH(strMapStr(env, "parentConversationId"), strMapStr(env, "parent_conversation_id")); parent != "" && parent != convID {
		return "", nil, false
	}
	return child, env, true
}

func rhHostDelivery(step map[string]any, convID string) (child, summary string, ok bool) {
	if step == nil {
		return "", "", false
	}
	tUpper := strings.TrimPrefix(strings.ToUpper(strMapStr(step, "type")), "CORTEX_STEP_TYPE_")
	if tUpper != "SYSTEM_MESSAGE" || strings.ToUpper(strMapStr(step, "source")) != "SYSTEM" ||
		rhFailedStep(step) || !rhOwnedStep(step, convID) {
		return "", "", false
	}
	raw, isStr := step["content"].(string)
	if !isStr {
		return "", "", false
	}
	text := strings.TrimSpace(raw)
	if strings.HasPrefix(text, "The following is a <SYSTEM_MESSAGE> not actually sent by the user.") {
		nl := strings.IndexByte(text, '\n')
		if nl < 0 {
			return "", "", false
		}
		text = strings.TrimSpace(text[nl+1:])
	}
	if strings.HasPrefix(text, "<SYSTEM_MESSAGE>") {
		if !strings.HasSuffix(text, "</SYSTEM_MESSAGE>") {
			return "", "", false
		}
		text = strings.TrimSpace(text[len("<SYSTEM_MESSAGE>") : len(text)-len("</SYSTEM_MESSAGE>")])
	}
	m := reRHDeliveryHeader.FindStringSubmatch(text)
	if len(m) != 4 {
		return "", "", false
	}
	if _, err := time.Parse(time.RFC3339Nano, m[1]); err != nil {
		return "", "", false
	}
	if reRHCatEnvelope.MatchString(m[3]) {
		return "", "", false
	}
	return m[2], m[3], true
}

func rhDeliveredReport(call, result map[string]any, convID string, message map[string]any) (*rhTarget, string, bool) {
	child, env, ok := rhLaunchedChild(call, result, convID)
	if !ok {
		return nil, "", false
	}
	cid, _ := rhCallID(call)
	if message != nil {
		dChild, dSummary, dOk := rhHostDelivery(message, convID)
		if !dOk || dChild != child {
			return nil, "", false
		}
		return &rhTarget{name: "subagent report", child: child, call: cid}, dSummary, true
	}
	summary := strMapStr(env, "summary")
	if strings.TrimSpace(summary) == "" {
		return nil, "", false
	}
	shown, hasShown := result["content"]
	if !hasShown || shown == nil {
		shown, hasShown = result["text"]
	}
	tUpper := strings.TrimPrefix(strings.ToUpper(strMapStr(result, "type")), "CORTEX_STEP_TYPE_")
	if (!hasShown || shown == nil) && tUpper != "TOOL_RESULT" {
		return nil, "", false
	}
	if hasShown && shown != nil {
		if !strings.Contains(rhExtractText(shown), summary) {
			return nil, "", false
		}
	}
	return &rhTarget{name: "subagent report", child: child, call: cid}, summary, true
}

func rhVisibleCall(planner, call, result map[string]any, cwd string, ig *ignore.Matcher, convID string, message map[string]any) (*rhTarget, string) {
	if rhFailedStep(planner) || rhFailedStep(call) || rhFailedStep(result) {
		return nil, ""
	}
	if !rhSameCwd(cwd, strMapStr(planner, "cwd")) || !rhSameCwd(cwd, strMapStr(result, "cwd")) ||
		(message != nil && !rhSameCwd(cwd, strMapStr(message, "cwd"))) {
		return nil, ""
	}
	if report, summary, ok := rhDeliveredReport(call, result, convID, message); ok {
		report.relative = strMapStr(planner, "cwd") == "" && strMapStr(result, "cwd") == "" && (message == nil || strMapStr(message, "cwd") == "")
		return report, summary
	}
	if message != nil {
		return nil, ""
	}
	dt := rhDeclaredTargets(call)
	if dt == nil {
		return nil, ""
	}
	if !rhSameCwd(cwd, dt.cwd) {
		return nil, ""
	}
	paths := rhVisibleTargets(dt.paths, cwd, ig)
	if len(paths) == 0 {
		return nil, ""
	}
	var encID []string
	if dt.encoded != "" {
		if resolvedEnc, err := pathutil.Resolve(cwd, dt.encoded); err == nil {
			if rel, rErr := filepath.Rel(cwd, string(resolvedEnc)); rErr == nil {
				encID = []string{filepath.ToSlash(rel)}
			}
		}
	}
	isRel := dt.cwd == "" && strMapStr(planner, "cwd") == "" && strMapStr(result, "cwd") == ""
	if isRel {
		anyRel := false
		for _, p := range dt.paths {
			if !filepath.IsAbs(p) {
				anyRel = true
				break
			}
		}
		isRel = anyRel
	}
	return &rhTarget{
		name:     dt.name,
		paths:    paths,
		identity: encID,
		relative: isRel,
	}, ""
}

func rhGroupTarget(planner, result map[string]any, cwd string, ig *ignore.Matcher) *rhTarget {
	if !rhIsNativeReadReply(result) || rhFailedStep(planner) || rhFailedStep(result) {
		return nil
	}
	if _, hasID := rhResultID(result); hasID {
		return nil
	}
	if strMapStr(result, "file_path") != "" {
		return nil
	}
	if tn := rhStripDefaultAPI(strMapStr(result, "tool_name")); tn != "" && !rhIsNativeReadName(tn) {
		return nil
	}
	if !rhSameCwd(cwd, strMapStr(result, "cwd")) {
		return nil
	}
	calls, _ := planner["tool_calls"].([]any)
	if len(calls) < 2 {
		return nil
	}
	var allPaths []string
	anyRel := false
	for _, cRaw := range calls {
		cm, _ := cRaw.(map[string]any)
		if cm == nil {
			return nil
		}
		if !rhIsNativeReadName(rhNormalizeCallName(cm)) {
			return nil
		}
		if _, hasID := rhCallID(cm); hasID {
			return nil
		}
		t, _ := rhVisibleCall(planner, cm, map[string]any{}, cwd, ig, "", nil)
		if t == nil {
			return nil
		}
		allPaths = append(allPaths, t.paths...)
		if t.relative {
			anyRel = true
		}
	}
	return &rhTarget{
		name:     "parallel native read",
		paths:    allPaths,
		relative: anyRel,
		grouped:  true,
	}
}

func rhSplitSliceSections(text string) []string {
	var sections []string
	lines := strings.Split(text, "\n")
	var cur []string
	for _, line := range lines {
		if strings.HasPrefix(line, "## Slice: ") || strings.HasPrefix(line, "## Outline: ") {
			if len(cur) > 0 {
				sections = append(sections, strings.Join(cur, "\n"))
				cur = nil
			}
		}
		cur = append(cur, line)
	}
	if len(cur) > 0 {
		sections = append(sections, strings.Join(cur, "\n"))
	}
	return sections
}

func rhDeliveredBody(step map[string]any, target *rhTarget, cwd string, plainOnly bool) string {
	if rhFailedDelivery(step) {
		return ""
	}
	txt := firstNonEmptyRH(rhExtractText(step["content"]), rhExtractText(step["text"]))
	if txt == "" {
		if resMap, ok := step["result"].(map[string]any); ok {
			txt = rhExtractText(resMap["content"])
		}
	}
	if strings.TrimSpace(txt) == "" {
		return ""
	}
	if target != nil {
		for _, k := range []string{"file_path", "filePath", "absolutePath"} {
			if named := strMapStr(step, k); named != "" {
				absNamed, err := pathutil.Resolve(cwd, named)
				if err != nil {
					return ""
				}
				matched := false
				for _, exp := range target.paths {
					if absExp, eErr := pathutil.Resolve(cwd, exp); eErr == nil && pathutil.Key(absExp) == pathutil.Key(absNamed) {
						matched = true
						break
					}
				}
				if !matched {
					return ""
				}
			}
		}
		if target.name == "read_slices" {
			sections := rhSplitSliceSections(strings.ReplaceAll(txt, "\r\n", "\n"))
			var successful []string
			var okPaths []string
			seenPath := make(map[string]bool)
			tagged := 0
			for _, sec := range sections {
				head := reRHSliceSection.FindStringSubmatch(sec)
				if len(head) < 3 || (plainOnly && head[2] != "") {
					continue
				}
				if reRHSliceError.MatchString(sec) && !reRHSliceNumbered.MatchString(sec) {
					continue
				}
				shownAbs, err := pathutil.Resolve(cwd, head[1])
				if err != nil {
					return ""
				}
				var matchedExp string
				for _, exp := range target.paths {
					if expAbs, eErr := pathutil.Resolve(cwd, exp); eErr == nil && pathutil.Key(expAbs) == pathutil.Key(shownAbs) {
						matchedExp = exp
						break
					}
				}
				if matchedExp == "" {
					return ""
				}
				if head[2] != "" {
					tagged++
				}
				if !seenPath[matchedExp] {
					seenPath[matchedExp] = true
					okPaths = append(okPaths, matchedExp)
				}
				successful = append(successful, strings.TrimRight(sec, "\r\n\t "))
			}
			if len(successful) == 0 {
				return ""
			}
			target.mixedEncoding = tagged > 0 && tagged < len(successful)
			target.paths = okPaths
			if len(successful) != len(sections) {
				txt = strings.Join(successful, "\n\n")
			}
		} else {
			explicitSuccess, _ := step["success"].(bool)
			if reRHFailedNative.MatchString(txt) || (!explicitSuccess && reRHUnconfirmedNotFound.MatchString(txt)) {
				return ""
			}
		}
	}
	pf := security.NewPEMStreamFilter()
	cleaned := string(pf.Write([]byte(txt))) + string(pf.Flush())
	redacted, _ := security.Redact(cleaned)
	return redacted
}

type rhBatch struct {
	plannerOffset int64
	plannerLen    int
	plannerRaw    []byte
	planner       map[string]any
	calls         []map[string]any
	pending       map[int]bool
	grouped       bool
	requireID     bool
	receipts      []*rhPair
	stepsSeen     map[int]bool
}

func newRHBatch(offset int64, raw []byte, planner map[string]any) *rhBatch {
	rawCalls, _ := planner["tool_calls"].([]any)
	if len(rawCalls) == 0 {
		return nil
	}
	calls := make([]map[string]any, 0, len(rawCalls))
	allUnidentifiedNative := len(rawCalls) > 1
	pending := make(map[int]bool, len(rawCalls))
	for i, c := range rawCalls {
		cm, _ := c.(map[string]any)
		if cm == nil {
			return nil
		}
		calls = append(calls, cm)
		pending[i] = true
		if _, hasID := rhCallID(cm); hasID || !rhIsNativeReadName(rhNormalizeCallName(cm)) {
			allUnidentifiedNative = false
		}
	}
	return &rhBatch{
		plannerOffset: offset,
		plannerLen:    len(raw),
		plannerRaw:    raw,
		planner:       planner,
		calls:         calls,
		pending:       pending,
		grouped:       allUnidentifiedNative,
		stepsSeen:     make(map[int]bool),
	}
}

func rhAnonymousFastCall(step map[string]any, calls []map[string]any, cwd string) int {
	typedFast := rhIsFastReadName(rhStripDefaultAPI(strMapStr(step, "tool_name")))
	stType := strings.TrimPrefix(strings.ToUpper(strMapStr(step, "type")), "CORTEX_STEP_TYPE_")
	if !typedFast && stType != "TOOL_RESULT" {
		return -1
	}
	targets := make([]*rhDeclaredTarget, len(calls))
	for i, c := range calls {
		targets[i] = rhDeclaredTargets(c)
		if !typedFast && (targets[i] == nil || targets[i].name != "read_slices") {
			return -1
		}
	}
	var resContent any
	if resMap, ok := step["result"].(map[string]any); ok {
		resContent = resMap["content"]
	}
	text := firstNonEmptyRH(rhExtractText(step["content"]), rhExtractText(resContent), rhExtractText(step["text"]))
	if !strings.HasPrefix(text, "## ") {
		return -1
	}
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	reported := make(map[string]bool)
	for i := 0; i < len(lines); i++ {
		if i > 0 && !strings.HasPrefix(lines[i], "## Slice:") && !strings.HasPrefix(lines[i], "## Outline:") {
			continue
		}
		errorHead := reRHErrorLineHead.FindStringSubmatch(lines[i])
		errorSection := errorHead != nil && i+1 < len(lines) && strings.HasPrefix(lines[i+1], "ERROR:")
		head := errorHead
		if !errorSection {
			head = reRHSliceLineHead.FindStringSubmatch(lines[i])
		}
		if head == nil {
			return -1
		}
		shown := head[2]
		if rhHasControlOrBackslash(shown) || filepath.IsAbs(shown) || (len(shown) >= 2 && shown[1] == ':') {
			return -1
		}
		parts := strings.Split(shown, "/")
		for _, part := range parts {
			if part == "" || part == "." || part == ".." {
				return -1
			}
		}
		if !errorSection && head[1] == "Slice" {
			if i+2 >= len(lines) {
				return -1
			}
			rng := reRHRangeHeader.FindStringSubmatch(lines[i+1])
			first := reRHNumberedFirst.FindStringSubmatch(lines[i+2])
			if rng == nil || first == nil || first[1] != rng[1] || rng[3] != head[3] {
				return -1
			}
		}
		resolved, err := pathutil.Resolve(cwd, shown)
		if err != nil {
			return -1
		}
		reported[pathutil.Key(resolved)] = true
	}
	if len(reported) == 0 {
		return -1
	}
	match := -1
	for i, target := range targets {
		if target == nil || target.name != "read_slices" || len(target.paths) == 0 {
			continue
		}
		declared := make(map[string]bool, len(target.paths))
		valid := true
		for _, p := range target.paths {
			if p == "" {
				valid = false
				break
			}
			resolved, err := pathutil.Resolve(cwd, p)
			if err != nil {
				valid = false
				break
			}
			declared[pathutil.Key(resolved)] = true
		}
		if !valid {
			continue
		}
		allReported := true
		for rp := range reported {
			if !declared[rp] {
				allReported = false
				break
			}
		}
		if !allReported {
			continue
		}
		if match != -1 || len(declared) != len(reported) {
			return -1
		}
		match = i
	}
	return match
}

func rhHasControlOrBackslash(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] == '\\' {
			return true
		}
	}
	return false
}

type rhCallMatch int

const (
	rhCallNotFound rhCallMatch = iota
	rhCallUnique
	rhCallAmbiguous
)

// rhUniqueCallIndex checks all original declarations in planner.tool_calls so
// consuming one call anonymously never makes a reused ID unique.
func rhUniqueCallIndex(calls []map[string]any, id string) (int, rhCallMatch) {
	found := -1
	for i, c := range calls {
		if cid, ok := rhCallID(c); ok && cid == id {
			if found >= 0 {
				return -1, rhCallAmbiguous
			}
			found = i
		}
	}
	if found < 0 {
		return -1, rhCallNotFound
	}
	return found, rhCallUnique
}

func rhMatchReply(b *rhBatch, step map[string]any, cwd string) (idx int, matched bool, clearBatch bool) {
	rid, hasID := rhResultID(step)
	// Only a unique call ID can span an intervening verified child notification.
	if b.requireID && !hasID {
		return 0, false, false
	}
	if b.grouped {
		if sIdx, ok := rhStepIndex(step); ok {
			if b.stepsSeen[sIdx] {
				return 0, false, true
			}
			b.stepsSeen[sIdx] = true
		}
		return groupBatchIndex, true, false
	}
	if hasID {
		i, state := rhUniqueCallIndex(b.calls, rid)
		switch state {
		case rhCallNotFound:
			return 0, false, true
		case rhCallAmbiguous:
			return 0, false, false
		default:
			if !b.pending[i] {
				return 0, false, false
			}
			return i, true, false
		}
	}
	if len(b.calls) > 1 {
		if i := rhAnonymousFastCall(step, b.calls, cwd); i >= 0 && b.pending[i] {
			return i, true, false
		}
		return 0, false, false
	}
	stType := strings.ToUpper(strMapStr(step, "type"))
	typed := stType == "TOOL_RESULT" || strMapStr(step, "tool_name") != "" || (rhIsNativeReadName(rhNormalizeCallName(b.calls[0])) && rhIsNativeReadReply(step))
	if _, hasCallID := rhCallID(b.calls[0]); !hasCallID && typed {
		return 0, true, false
	}
	return 0, false, true
}

func buildReadReceipt(planner map[string]any, callIdx int, result map[string]any, convID, wsKey, cwd string, ig *ignore.Matcher, message map[string]any, plainOnly bool) *rhReceipt {
	var target *rhTarget
	var reportSummary string
	if callIdx == groupBatchIndex {
		target = rhGroupTarget(planner, result, cwd, ig)
	} else if callIdx >= 0 {
		calls, _ := planner["tool_calls"].([]any)
		if callIdx < len(calls) {
			if cm, _ := calls[callIdx].(map[string]any); cm != nil {
				target, reportSummary = rhVisibleCall(planner, cm, result, cwd, ig, convID, message)
			}
		}
	}
	if target == nil {
		return nil
	}
	var body string
	if target.child != "" {
		pf := security.NewPEMStreamFilter()
		cleaned := string(pf.Write([]byte(reportSummary))) + string(pf.Flush())
		body, _ = security.Redact(cleaned)
		if strings.TrimSpace(body) == "" {
			return nil
		}
	} else {
		body = rhDeliveredBody(result, target, cwd, plainOnly)
		if body == "" {
			return nil
		}
	}
	anchorStep := result
	if message != nil {
		anchorStep = message
	}
	var timePtr *int64
	if t, ok := rhStepTimeMs(anchorStep); ok {
		timePtr = &t
	}
	var stepPtr *int
	if s, ok := rhStepIndex(anchorStep); ok {
		stepPtr = &s
	}

	type rhSubagentOrigin struct {
		Child string `json:"child"`
		Call  string `json:"call"`
	}
	origin := any(target.paths)
	if len(target.identity) > 0 {
		origin = target.identity
	} else if target.child != "" {
		origin = rhSubagentOrigin{Child: target.child, Call: target.call}
	}
	base := rhSourceID([]any{convID, wsKey, origin, body})

	var read *rhReadAnchor
	if target.child == "" {
		var anchor []any
		var callIDStr string
		if callIdx >= 0 {
			calls, _ := planner["tool_calls"].([]any)
			if callIdx < len(calls) {
				if cm, _ := calls[callIdx].(map[string]any); cm != nil {
					if cid, ok := rhCallID(cm); ok {
						callIDStr = cid
					}
				}
			}
		}
		if callIDStr == "" {
			if rid, ok := rhResultID(result); ok {
				callIDStr = rid
			}
		}
		switch {
		case callIDStr != "":
			anchor = []any{"call", callIDStr}
		case timePtr != nil:
			anchor = []any{"time", *timePtr}
		case stepPtr != nil:
			anchor = []any{"step", *stepPtr}
		default:
			anchor = []any{"step", nil}
		}

		group := rhDigestJSON([]any{target.name, origin, body, anchor})
		read = &rhReadAnchor{
			group: group,
			time:  timePtr,
			step:  stepPtr,
		}
	}
	return &rhReceipt{
		body:          body,
		paths:         target.paths,
		base:          base,
		time:          timePtr,
		step:          stepPtr,
		read:          read,
		name:          target.name,
		child:         target.child,
		rel:           target.relative,
		group:         target.grouped,
		mixedEncoding: target.mixedEncoding,
	}
}

func registerRHMirror(mirrors map[string]*rhMirrorEntry, location int, pair *rhPair, rec *rhReceipt, result map[string]any, isCompact bool) {
	if !pair.hasTime || (!rec.group && !rhIsNativeReadName(rec.name)) {
		return
	}
	if pair.step == nil && !rhIsNativeReadReply(result) {
		return
	}
	content, ok := result["content"].(string)
	if !ok {
		return
	}
	var ridVal any
	if rid, ok := rhResultID(result); ok {
		ridVal = rid
	}
	var stepVal any
	if pair.step != nil {
		stepVal = *pair.step
	}
	key := rhDigestJSON([]any{location / 2, pair.timeMs, stepVal, rec.name, rec.paths, ridVal})
	if isCompact {
		gapMatch := reTruncatedGap.FindStringSubmatchIndex(content)
		if pair.step == nil && gapMatch != nil {
			return
		}
		// Require either truncation gap or encoded path spelling to avoid clobbering identical mirrors.
		if gapMatch == nil && len(rec.paths) == 0 {
			return
		}
		head := content
		tail := ""
		gapBytes := 0
		if gapMatch != nil {
			head = content[:gapMatch[0]]
			tail = content[gapMatch[1]:]
			gapBytes, _ = strconv.Atoi(content[gapMatch[2]:gapMatch[3]])
		}
		if head == "" || (gapMatch != nil && tail == "") {
			return
		}
		if _, exists := mirrors[key]; exists {
			mirrors[key] = nil
			return
		}
		mirrors[key] = &rhMirrorEntry{
			pair:  pair,
			head:  len(head),
			tail:  len(tail),
			gap:   gapBytes,
			proof: rhSha256Hex([]byte(head), []byte(tail)),
		}
		return
	}

	compact := mirrors[key]
	if compact == nil {
		return
	}
	rawBytes := []byte(content)
	if len(rawBytes) != compact.head+compact.gap+compact.tail {
		return
	}
	if rhSha256Hex(rawBytes[:compact.head], rawBytes[len(rawBytes)-compact.tail:]) != compact.proof {
		return
	}
	if compact.pair.preferred != nil {
		compact.pair.preferred = nil
		mirrors[key] = nil
	} else {
		compact.pair.preferred = pair
	}
}

func reconcileRHOccurrences(files [][]*rhPair) {
	byGroup := make(map[string][][]*rhPair)
	for _, filePairs := range files {
		perFile := make(map[string][]*rhPair)
		for _, p := range filePairs {
			if p.read != nil {
				perFile[p.read.group] = append(perFile[p.read.group], p)
			}
		}
		for g, entries := range perFile {
			byGroup[g] = append(byGroup[g], entries)
		}
	}

	for key, copies := range byGroup {
		if len(copies) == 0 {
			continue
		}
		// Pick primary copy with the most entries.
		primary := copies[0]
		for _, c := range copies[1:] {
			if len(c) > len(primary) {
				primary = c
			}
		}
		if len(primary) == 1 {
			for _, c := range copies {
				for _, p := range c {
					p.occurrence = key
				}
			}
			continue
		}

		coords := make(map[string]string)
		coordDup := make(map[string]bool)
		unnumbered := make(map[string]int)
		timeSlots := make(map[int64]string)
		timeDup := make(map[int64]bool)
		primaryDated := true

		for _, p := range primary {
			var tVal, sVal any
			if p.read.time != nil {
				tVal = *p.read.time
			} else {
				primaryDated = false
			}
			if p.read.step != nil {
				sVal = *p.read.step
			}
			coord := rhDigestJSON([]any{key, tVal, sVal})
			if p.read.time == nil && p.read.step == nil {
				p.occurrence = key
			} else {
				p.occurrence = coord
			}
			if p.read.step == nil && len(p.ref) > 4 && p.ref[4] == groupBatchIndex {
				rank := unnumbered[coord]
				if rank > 0 {
					p.occurrence = rhDigestJSON([]any{coord, rank})
				}
				unnumbered[coord] = rank + 1
			}
			if unnumbered[coord] > 1 {
				coordDup[coord] = true
			} else {
				coords[coord] = p.occurrence
			}
			if p.read.time != nil {
				tv := *p.read.time
				if _, seen := timeSlots[tv]; seen {
					timeDup[tv] = true
				} else {
					timeSlots[tv] = p.occurrence
				}
			}
		}

		for _, copyEntries := range copies {
			if len(copyEntries) == len(primary) && &copyEntries[0] == &primary[0] {
				continue
			}
			// Exact sequence of step/time pairs proves repeated same-time reads.
			if len(copyEntries) == len(primary) {
				exactSeq := true
				for i, p := range copyEntries {
					pr := primary[i]
					isGrp := len(p.ref) > 4 && p.ref[4] == groupBatchIndex
					sameTime := (p.read.time == nil && pr.read.time == nil) || (p.read.time != nil && pr.read.time != nil && *p.read.time == *pr.read.time)
					sameStep := (p.read.step == nil && pr.read.step == nil) || (p.read.step != nil && pr.read.step != nil && *p.read.step == *pr.read.step)
					if (p.read.step == nil && !isGrp) || !sameTime || !sameStep {
						exactSeq = false
						break
					}
				}
				if exactSeq {
					for i, p := range copyEntries {
						p.occurrence = primary[i].occurrence
					}
					continue
				}
			}

			for _, p := range copyEntries {
				var tVal, sVal any
				if p.read.time != nil {
					tVal = *p.read.time
				}
				if p.read.step != nil {
					sVal = *p.read.step
				}
				coord := rhDigestJSON([]any{key, tVal, sVal})
				if occ, ok := coords[coord]; ok && !coordDup[coord] {
					p.occurrence = occ
					continue
				}
				if p.read.time != nil {
					if occ, ok := timeSlots[*p.read.time]; ok && !timeDup[*p.read.time] && !primaryDated {
						p.occurrence = occ
					}
				}
			}
		}
	}
}

func rhConfirmsOtherWorkspace(planner, call, result map[string]any, cwd string) bool {
	dt := rhDeclaredTargets(call)
	if dt == nil || dt.cwd == "" || !filepath.IsAbs(dt.cwd) || rhSameCwd(cwd, dt.cwd) {
		return false
	}
	if rhFailedStep(planner) || rhFailedStep(call) {
		return false
	}
	if tn := rhStripDefaultAPI(strMapStr(result, "tool_name")); tn != "" && tn != rhNormalizeCallName(call) && tn != dt.name {
		return false
	}
	t := &rhTarget{name: dt.name, paths: dt.paths}
	return rhDeliveredBody(result, t, dt.cwd, false) != ""
}

func rhStepIsCompactionBoundary(step map[string]any, tUpper string) bool {
	if reCompactionStep.MatchString(tUpper) {
		return true
	}
	if b, ok := step["compacted"].(bool); ok && b {
		return true
	}
	return false
}

type rhMeasuredTurn struct {
	offset        int64
	stepIndex     int
	hasStepIndex  bool
	timeMs        int64
	hasTime       bool
	model         string
	contextTokens int
}

func rhMeasuredTurnFromStep(step map[string]any, offset int64) *rhMeasuredTurn {
	if step == nil || rhFailedStep(step) {
		return nil
	}
	u := transcript.ExtractStepUsageMap(step)
	if u.ContextTokens <= 0 {
		return nil
	}
	stepIdx, hasIdx := transcript.ParseExplicitStepIndex(step)
	tMs, hasT := rhStepTimeMs(step)
	var msgModel string
	if msg, ok := step["message"].(map[string]any); ok {
		msgModel = strMapStr(msg, "model")
	}
	model := firstNonEmptyRH(strMapStr(step, "model"), strMapStr(step, "model_name"), msgModel)
	return &rhMeasuredTurn{
		offset:        offset,
		stepIndex:     stepIdx,
		hasStepIndex:  hasIdx,
		timeMs:        tMs,
		hasTime:       hasT,
		model:         model,
		contextTokens: u.ContextTokens,
	}
}

func rhLatestMeasuredBoundary(turns []*rhMeasuredTurn) *rhMeasuredTurn {
	if len(turns) < 2 {
		return nil
	}
	first := make(map[int]*rhMeasuredTurn, len(turns))
	normalized := make([]*rhMeasuredTurn, 0, len(turns))
	seen := make(map[int]int, len(turns))
	for _, turn := range turns {
		if !turn.hasStepIndex {
			normalized = append(normalized, turn)
			continue
		}
		if _, ok := first[turn.stepIndex]; !ok {
			first[turn.stepIndex] = turn
		}
		if pos, exists := seen[turn.stepIndex]; exists {
			normalized[pos] = turn
		} else {
			seen[turn.stepIndex] = len(normalized)
			normalized = append(normalized, turn)
		}
	}

	var prev *rhMeasuredTurn
	activeModel := ""
	var boundary *rhMeasuredTurn
	for _, turn := range normalized {
		if prev != nil && !(activeModel != "" && turn.model != "" && turn.model != activeModel) {
			if shrunk, _ := transcript.DetectContextShrink(prev.contextTokens, turn.contextTokens); shrunk {
				if turn.hasStepIndex {
					if f, ok := first[turn.stepIndex]; ok {
						boundary = f
					} else {
						boundary = turn
					}
				} else {
					boundary = turn
				}
			}
		}
		if turn.model != "" {
			activeModel = turn.model
		}
		prev = turn
	}
	return boundary
}

func scanTranscriptFileForRH(txPath pathutil.Abs, location int, isCompact bool, convID, wsKey, cwd string, ig *ignore.Matcher, mirrors map[string]*rhMirrorEntry, plainSlices *[]*rhPair) (readHistoryLogMeta, []*rhPair, int64, int64, int64, bool, bool) {
	f, err := os.Open(string(txPath))
	if err != nil {
		return readHistoryLogMeta{}, nil, -1, 0, 0, false, false
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		return readHistoryLogMeta{}, nil, -1, 0, 0, false, false
	}

	type rhPendingLaunch struct {
		plannerOffset int64
		plannerLen    int
		plannerRaw    []byte
		planner       map[string]any
		callIdx       int
		resultOffset  int64
		resultLen     int
		resultRaw     []byte
		result        map[string]any
	}
	pendingLaunches := make(map[string]*rhPendingLaunch)

	var pairs []*rhPair
	var turns []*rhMeasuredTurn
	var batch *rhBatch
	var boundary int64 = -1
	var boundaryTime int64
	var fileCheckpointTime int64
	ambiguousWS := false
	reader := bufio.NewReaderSize(f, 64*1024)
	var offset int64
	for {
		lineBytes, readErr := reader.ReadBytes('\n')
		lineLen := len(lineBytes)
		if lineLen > 0 {
			rawTrim := bytes.TrimRight(lineBytes, "\r\n")
			trimmed := bytes.TrimSpace(rawTrim)
			if len(trimmed) > 0 && trimmed[0] == '{' {
				var step map[string]any
				if json.Unmarshal(trimmed, &step) == nil && step != nil {
					if !rhOwnedStep(step, convID) {
						batch = nil
					} else {
						if stepCwd := strMapStr(step, "cwd"); stepCwd != "" && filepath.IsAbs(stepCwd) && !rhSameCwd(cwd, stepCwd) {
							ambiguousWS = true
						}
						tUpper := strings.TrimPrefix(strings.ToUpper(strMapStr(step, "type")), "CORTEX_STEP_TYPE_")
						switch {
						case rhStepIsCompactionBoundary(step, tUpper):
							batch = nil
							turns = turns[:0]
							boundary = offset
							if tMs, ok := rhStepTimeMs(step); ok {
								boundaryTime = tMs
								if tMs > fileCheckpointTime {
									fileCheckpointTime = tMs
								}
							}
						case tUpper == "PLANNER_RESPONSE":
							if turn := rhMeasuredTurnFromStep(step, offset); turn != nil {
								turns = append(turns, turn)
							}
							batch = newRHBatch(offset, rawTrim, step)
						case tUpper == "SYSTEM_MESSAGE":
							verified := false
							if dChild, _, dOk := rhHostDelivery(step, convID); dOk {
								if launch := pendingLaunches[dChild]; launch != nil && rhSameCwd(cwd, strMapStr(step, "cwd")) {
									verified = true
									rec := buildReadReceipt(launch.planner, launch.callIdx, launch.result, convID, wsKey, cwd, ig, step, false)
									if rec != nil {
										proof := rhSha256Hex(launch.plannerRaw, launch.resultRaw)
										msgProof := rhSha256Hex(rawTrim)
										ref := []any{
											launch.plannerOffset, launch.plannerLen,
											launch.resultOffset, launch.resultLen,
											launch.callIdx, proof,
											offset, len(rawTrim), msgProof,
										}
										var tMs int64
										var hasT bool
										if rec.time != nil {
											tMs = *rec.time
											hasT = true
										}
										pairs = append(pairs, &rhPair{
											base:     rec.base,
											read:     rec.read,
											timeMs:   tMs,
											hasTime:  hasT,
											step:     rec.step,
											relative: rec.rel,
											ref:      ref,
										})
									}
								}
							}
							if verified && batch != nil && !batch.grouped {
								batch.requireID = true
							} else {
								batch = nil
							}
						case batch != nil && (tUpper == "GENERIC" || tUpper == "TOOL_RESULT"):
							idx, matched, clear := rhMatchReply(batch, step, cwd)
							if clear {
								batch = nil
							} else if matched {
								if !ambiguousWS && idx >= 0 && idx < len(batch.calls) {
									ambiguousWS = rhConfirmsOtherWorkspace(batch.planner, batch.calls[idx], step, cwd)
								}
								proof := rhSha256Hex(batch.plannerRaw, rawTrim)
								ref := []any{batch.plannerOffset, batch.plannerLen, offset, len(rawTrim), idx, proof}
								if idx >= 0 && idx < len(batch.calls) {
									if child, _, ok := rhLaunchedChild(batch.calls[idx], step, convID); ok &&
										!rhFailedStep(batch.planner) && rhSameCwd(cwd, strMapStr(batch.planner, "cwd")) && rhSameCwd(cwd, strMapStr(step, "cwd")) {
										prev, hasPrev := pendingLaunches[child]
										if hasPrev && (prev == nil || prev.plannerOffset != batch.plannerOffset || prev.callIdx != idx) {
											pendingLaunches[child] = nil
										} else {
											pRawCopy := make([]byte, len(batch.plannerRaw))
											copy(pRawCopy, batch.plannerRaw)
											rRawCopy := make([]byte, len(rawTrim))
											copy(rRawCopy, rawTrim)
											pendingLaunches[child] = &rhPendingLaunch{
												plannerOffset: batch.plannerOffset,
												plannerLen:    batch.plannerLen,
												plannerRaw:    pRawCopy,
												planner:       batch.planner,
												callIdx:       idx,
												resultOffset:  offset,
												resultLen:     len(rawTrim),
												resultRaw:     rRawCopy,
												result:        step,
											}
										}
									}
								}
								rec := buildReadReceipt(batch.planner, idx, step, convID, wsKey, cwd, ig, nil, false)
								if rec != nil {
									var tMs int64
									var hasT bool
									if rec.time != nil {
										tMs = *rec.time
										hasT = true
									}
									pair := &rhPair{
										base:     rec.base,
										read:     rec.read,
										timeMs:   tMs,
										hasTime:  hasT,
										step:     rec.step,
										relative: rec.rel,
										ref:      ref,
									}
									registerRHMirror(mirrors, location, pair, rec, step, isCompact)
									if idx == groupBatchIndex {
										batch.receipts = append(batch.receipts, pair)
									} else {
										pairs = append(pairs, pair)
									}
									if rec.mixedEncoding && plainSlices != nil {
										if plain := buildReadReceipt(batch.planner, idx, step, convID, wsKey, cwd, ig, nil, true); plain != nil {
											oldView := &rhPair{
												base:      plain.base,
												read:      plain.read,
												preferred: pair,
												timeMs:    tMs,
												hasTime:   hasT,
												step:      rec.step,
												relative:  rec.rel,
												ref:       ref,
											}
											pairs = append(pairs, oldView)
											*plainSlices = append(*plainSlices, oldView)
										}
									}
								}
								if idx == groupBatchIndex {
									if rec == nil {
										batch = nil
									} else if len(batch.receipts) >= len(batch.calls) {
										pairs = append(pairs, batch.receipts...)
										batch = nil
									}
								} else {
									delete(batch.pending, idx)
									if len(batch.pending) == 0 {
										batch = nil
									}
								}
							}
						default:
							batch = nil
						}
					}
				}
			}
		}
		offset += int64(lineLen)
		if readErr != nil {
			if readErr == io.EOF {
				break
			}
			break
		}
	}

	if measured := rhLatestMeasuredBoundary(turns); measured != nil {
		boundary = measured.offset
		if measured.hasTime {
			boundaryTime = measured.timeMs
			if measured.timeMs > fileCheckpointTime {
				fileCheckpointTime = measured.timeMs
			}
		} else {
			boundaryTime = 0
		}
	}

	fstat, hasFstat := fstatIdentity(f)
	if !hasFstat {
		return readHistoryLogMeta{}, nil, -1, 0, 0, false, false
	}
	devCopy := fstat.Dev
	inoCopy := fstat.Ino
	logMeta := readHistoryLogMeta{
		Location:    location,
		Dev:         &devCopy,
		Ino:         &inoCopy,
		BirthtimeMs: fstat.BirthtimeMs,
		Size:        fstat.Size,
		MtimeMs:     fstat.MtimeMs,
	}
	if afterStat, okAfter := fstatIdentity(f); !okAfter || !matchesRHSnapshot(logMeta, afterStat, true) {
		return readHistoryLogMeta{}, nil, -1, 0, 0, false, false
	}
	return logMeta, pairs, boundary, boundaryTime, fileCheckpointTime, ambiguousWS, true
}

var rhTranscriptCandidates = [][]string{
	{".system_generated", "logs", "transcript.jsonl"},
	{".system_generated", "logs", "transcript_full.jsonl"},
	{".system_generated", "transcript.jsonl"},
	{".system_generated", "transcript_full.jsonl"},
	{"transcript.jsonl"},
	{"transcript_full.jsonl"},
}

func resolveTranscriptLocations(convID identity.ConvID, extraRoots []pathutil.Abs, includeDefault bool) []struct {
	path      pathutil.Abs
	location  int
	isCompact bool
} {
	dir, ok := handoff.ResolveConversationBrainDir(convID, extraRoots, includeDefault)
	if !ok {
		return nil
	}
	var out []struct {
		path      pathutil.Abs
		location  int
		isCompact bool
	}
	for idx, segs := range rhTranscriptCandidates {
		cand, err := pathutil.Resolve(string(dir.RealConvDir), filepath.Join(segs...))
		if err != nil || !pathutil.Contains(dir.RealConvDir, cand) {
			continue
		}
		realCand, err := pathutil.Real(cand)
		if err != nil || !pathutil.Contains(dir.RealConvDir, realCand) {
			continue
		}
		st, err := os.Stat(string(realCand))
		if err != nil || !st.Mode().IsRegular() || st.Size() == 0 {
			continue
		}
		isCompact := filepath.Base(string(realCand)) == "transcript.jsonl"
		out = append(out, struct {
			path      pathutil.Abs
			location  int
			isCompact bool
		}{path: realCand, location: idx, isCompact: isCompact})
	}
	return out
}

// prepareReadHistory scans conversation transcripts and stores pointer/occurrence metadata
// (never file contents or paths) in SQLite meta `read_history:<convID>`.
func prepareReadHistory(db *store.DB, convID identity.ConvID, cwd string, extraRoots []pathutil.Abs, includeDefault bool) bool {
	preserve := false
	if db != nil && !convID.IsDefaultOrEmpty() {
		if rawOld, ok := db.Q.GetReadHistoryMeta(string(convID)); ok {
			if oldMeta, decOK := decodeReadHistoryMeta(rawOld); decOK {
				preserve = oldMeta.HasUserInstructions
			}
		}
	}
	avail, _ := indexReadHistory(db, convID, cwd, extraRoots, includeDefault, preserve)
	return avail
}

func indexReadHistory(db *store.DB, convID identity.ConvID, cwd string, extraRoots []pathutil.Abs, includeDefault, hasUserInstructions bool) (available bool, incomplete bool) {
	if db == nil || convID.IsDefaultOrEmpty() || cwd == "" {
		return false, false
	}
	locs := resolveTranscriptLocations(convID, extraRoots, includeDefault)
	if len(locs) == 0 {
		return false, false
	}
	wsKey := rhWorkspaceKey(cwd)
	ambiguousWorkspace := false
	hasOld := false
	if rawOld, ok := db.Q.GetReadHistoryMeta(string(convID)); ok {
		if oldMeta, decOK := decodeReadHistoryMeta(rawOld); decOK {
			hasOld = true
			if oldMeta.AmbiguousWorkspace || (oldMeta.Ws != "" && oldMeta.Ws != wsKey) {
				ambiguousWorkspace = true
			}
		}
	}

	ig := ignore.Load(cwd, ignore.ProfileWalk)
	mirrors := make(map[string]*rhMirrorEntry)
	var plainSlices []*rhPair

	type scannedFile struct {
		lm           readHistoryLogMeta
		pairs        []*rhPair
		boundary     int64
		boundaryTime int64
	}
	var scanned []scannedFile
	var latestCheckpointTime int64
	for _, loc := range locs {
		lm, pairs, boundary, boundaryTime, fileCpTime, fileAmb, ok := scanTranscriptFileForRH(loc.path, loc.location, loc.isCompact, string(convID), wsKey, cwd, ig, mirrors, &plainSlices)
		if !ok {
			continue
		}
		if fileAmb {
			ambiguousWorkspace = true
		}
		if fileCpTime > latestCheckpointTime {
			latestCheckpointTime = fileCpTime
		}
		scanned = append(scanned, scannedFile{
			lm:           lm,
			pairs:        pairs,
			boundary:     boundary,
			boundaryTime: boundaryTime,
		})
	}

	var fileLogs []readHistoryLogMeta
	var filePairs [][]*rhPair
	for _, sf := range scanned {
		var kept []*rhPair
		for _, p := range sf.pairs {
			var replyOffset int64 = -1
			if len(p.ref) > 6 {
				if v, ok := refInt64(p.ref[6]); ok {
					replyOffset = v
				}
			}
			if replyOffset < 0 && len(p.ref) > 2 {
				if v, ok := refInt64(p.ref[2]); ok {
					replyOffset = v
				}
			}
			historical := (sf.boundary >= 0 && replyOffset >= 0 && replyOffset < sf.boundary) ||
				(p.timeMs > 0 && p.timeMs < latestCheckpointTime &&
					(sf.boundary < 0 || (sf.boundaryTime > 0 && sf.boundaryTime < latestCheckpointTime && p.timeMs >= sf.boundaryTime)))
			if historical && ambiguousWorkspace && p.relative {
				incomplete = true
				continue
			}
			if historical {
				kept = append(kept, p)
			}
		}
		if len(kept) == 0 {
			continue
		}
		fileLogs = append(fileLogs, sf.lm)
		filePairs = append(filePairs, kept)
	}

	if len(filePairs) > 0 {
		reconcileRHOccurrences(filePairs)
		if len(filePairs) > 1 && len(plainSlices) > 0 {
			complete := make(map[string]*rhPair)
			for _, p := range plainSlices {
				if p.occurrence != "" && p.preferred != nil && p.preferred.occurrence != "" {
					complete[p.occurrence] = p.preferred
				}
			}
			for _, pairs := range filePairs {
				for _, p := range pairs {
					full := complete[p.occurrence]
					if full == nil || p.preferred != nil {
						continue
					}
					sameStep := (p.step == nil && full.step == nil) || (p.step != nil && full.step != nil && *p.step == *full.step)
					if p.hasTime == full.hasTime && p.timeMs == full.timeMs && sameStep {
						p.preferred = full
					}
				}
			}
		}
	}

	var finalLogs []readHistoryLogMeta
	for i, lm := range fileLogs {
		pairs := filePairs[i]
		hasPref := false
		for _, p := range pairs {
			var tVal, sVal any
			if p.hasTime {
				tVal = p.timeMs
			}
			if p.step != nil {
				sVal = *p.step
			}
			lm.Order = append(lm.Order, []any{tVal, sVal})
			lm.Refs = append(lm.Refs, p.ref)
			lm.Occurrences = append(lm.Occurrences, p.occurrence)
			var handles []string
			if p.base != "" {
				handles = append(handles, p.base)
				if p.occurrence != "" && p.read != nil {
					handles = append(handles, rhSourceID([]any{p.base, p.occurrence}))
					handles = append(handles, rhSourceID([]any{p.base, p.read.group}))
				}
			}
			lm.Handles = append(lm.Handles, handles)
			if p.preferred != nil && p.preferred.occurrence != "" {
				hasPref = true
			}
		}
		if hasPref {
			lm.Preferred = make([]string, len(pairs))
			for j, p := range pairs {
				if p.preferred != nil && p.preferred.occurrence != "" {
					lm.Preferred[j] = rhSourceID([]any{p.preferred.base, p.preferred.occurrence})
				}
			}
		}
		finalLogs = append(finalLogs, lm)
	}

	if len(finalLogs) > 0 || hasOld || ambiguousWorkspace || hasUserInstructions {
		meta := readHistoryMeta{
			Ws:                  wsKey,
			AmbiguousWorkspace:  ambiguousWorkspace,
			HasUserInstructions: hasUserInstructions,
			FileIdentity:        "fstat",
			Logs:                finalLogs,
		}
		if encoded, err := encodeReadHistoryMeta(meta, time.Now().UnixMilli()); err == nil {
			_ = db.Q.SetReadHistoryMeta(string(convID), encoded)
		}
	}
	return len(finalLogs) > 0, incomplete
}

func readFileSlice(f *os.File, offset int64, length int) ([]byte, bool) {
	if offset < 0 || length <= 0 || length > 512*1024 {
		return nil, false
	}
	buf := make([]byte, length)
	n, err := f.ReadAt(buf, offset)
	if err != nil && err != io.EOF {
		return nil, false
	}
	if n != length {
		return nil, false
	}
	return buf, true
}

func refInt64(v any) (int64, bool) {
	switch x := v.(type) {
	case float64:
		return int64(x), true
	case int64:
		return x, true
	case int:
		return int64(x), true
	case json.Number:
		n, err := x.Int64()
		return n, err == nil
	}
	return 0, false
}

func loadDeliveredReads(db *store.DB, convID identity.ConvID, cwd, requestedSourceID string, extraRoots []pathutil.Abs, includeDefault bool) []rhDeliveredItem {
	if db == nil || convID.IsDefaultOrEmpty() || cwd == "" {
		return nil
	}
	rawMeta, ok := db.Q.GetReadHistoryMeta(string(convID))
	var meta readHistoryMeta
	metaOK := false
	if ok {
		meta, metaOK = decodeReadHistoryMeta(rawMeta)
	}
	if !metaOK || meta.Ws != rhWorkspaceKey(cwd) {
		return nil
	}

	dir, hasDir := handoff.ResolveConversationBrainDir(convID, extraRoots, includeDefault)
	if !hasDir {
		return nil
	}
	ig := ignore.Load(cwd, ignore.ProfileWalk)

	type openLog struct {
		log readHistoryLogMeta
		f   *os.File
	}
	var openLogs []*openLog
	defer func() {
		for _, ol := range openLogs {
			_ = ol.f.Close()
		}
	}()

	type workItem struct {
		log       readHistoryLogMeta
		f         *os.File
		n         int
		ref       []any
		timeMs    int64
		step      int
		hasStep   bool
		preferred string
	}
	var items []workItem

	for _, lm := range meta.Logs {
		if lm.Location < 0 || lm.Location >= len(rhTranscriptCandidates) {
			continue
		}
		segs := rhTranscriptCandidates[lm.Location]
		cand, err := pathutil.Resolve(string(dir.RealConvDir), filepath.Join(segs...))
		if err != nil || !pathutil.Contains(dir.RealConvDir, cand) {
			continue
		}
		f, err := os.Open(string(cand))
		if err != nil {
			continue
		}
		openLogs = append(openLogs, &openLog{log: lm, f: f})
		fstat, okFstat := fstatIdentity(f)
		pathStat, okPathStat := pathStatIdentity(string(cand))
		if !okFstat || !matchesRHOpenedLog(meta, lm, fstat, pathStat, okPathStat) {
			continue
		}

		for n, ref := range lm.Refs {
			if requestedSourceID != "" && requestedSourceID != "read-history:"+string(convID) && n < len(lm.Handles) && len(lm.Handles[n]) > 0 {
				found := false
				for _, h := range lm.Handles[n] {
					if h == requestedSourceID {
						found = true
						break
					}
				}
				if !found {
					continue
				}
			}
			var tMs int64
			var sVal int
			var hasStep bool
			if n < len(lm.Order) && len(lm.Order[n]) >= 2 {
				if tv, ok := refInt64(lm.Order[n][0]); ok {
					tMs = tv
				}
				if sv, ok := refInt64(lm.Order[n][1]); ok {
					sVal = int(sv)
					hasStep = true
				}
			}
			pref := ""
			if n < len(lm.Preferred) {
				pref = lm.Preferred[n]
			}
			items = append(items, workItem{
				log:       lm,
				f:         f,
				n:         n,
				ref:       ref,
				timeMs:    tMs,
				step:      sVal,
				hasStep:   hasStep,
				preferred: pref,
			})
		}
	}

	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i], items[j]
		if a.timeMs != b.timeMs {
			return a.timeMs < b.timeMs
		}
		sa, sb := int(^uint(0)>>1), int(^uint(0)>>1)
		if a.hasStep {
			sa = a.step
		}
		if b.hasStep {
			sb = b.step
		}
		if sa != sb {
			return sa < sb
		}
		pa, pb := 0, 0
		if a.preferred != "" {
			pa = 1
		}
		if b.preferred != "" {
			pb = 1
		}
		if pa != pb {
			return pa < pb
		}
		if len(a.log.Refs) != len(b.log.Refs) {
			return len(a.log.Refs) > len(b.log.Refs)
		}
		return a.n < b.n
	})

	seen := make(map[string]bool)
	checkedPaths := make(map[string]bool)
	var out []rhDeliveredItem

	for _, it := range items {
		if requestedSourceID == "" && it.preferred != "" && seen[it.preferred] {
			continue
		}
		if len(it.ref) < 6 {
			continue
		}
		startCall, ok1 := refInt64(it.ref[0])
		lenCall, ok2 := refInt64(it.ref[1])
		startReply, ok3 := refInt64(it.ref[2])
		lenReply, ok4 := refInt64(it.ref[3])
		callIdx64, ok5 := refInt64(it.ref[4])
		proof, _ := it.ref[5].(string)
		if !ok1 || !ok2 || !ok3 || !ok4 || !ok5 || proof == "" {
			continue
		}
		rawCall, ok := readFileSlice(it.f, startCall, int(lenCall))
		if !ok {
			continue
		}
		rawReply, ok := readFileSlice(it.f, startReply, int(lenReply))
		if !ok {
			continue
		}
		if rhSha256Hex(rawCall, rawReply) != proof {
			continue
		}
		var planner, result, message map[string]any
		if json.Unmarshal(rawCall, &planner) != nil || json.Unmarshal(rawReply, &result) != nil {
			continue
		}
		if rid, hasID := rhResultID(result); hasID {
			rawCalls, _ := planner["tool_calls"].([]any)
			calls := make([]map[string]any, 0, len(rawCalls))
			for _, c := range rawCalls {
				cm, _ := c.(map[string]any)
				calls = append(calls, cm)
			}
			if idx, state := rhUniqueCallIndex(calls, rid); state != rhCallUnique || idx != int(callIdx64) {
				continue
			}
		}
		if len(it.ref) >= 9 {
			startMsg, okM1 := refInt64(it.ref[6])
			lenMsg, okM2 := refInt64(it.ref[7])
			msgProof, _ := it.ref[8].(string)
			if !okM1 || !okM2 || msgProof == "" {
				continue
			}
			rawMsg, ok := readFileSlice(it.f, startMsg, int(lenMsg))
			if !ok || rhSha256Hex(rawMsg) != msgProof {
				continue
			}
			if json.Unmarshal(rawMsg, &message) != nil {
				continue
			}
		}
		rec := buildReadReceipt(planner, int(callIdx64), result, string(convID), meta.Ws, cwd, ig, message, false)
		if rec == nil {
			continue
		}
		var indexedBase string
		if it.n < len(it.log.Handles) && len(it.log.Handles[it.n]) > 0 {
			indexedBase = it.log.Handles[it.n][0]
		}
		if rec.mixedEncoding && indexedBase != rec.base {
			rec = buildReadReceipt(planner, int(callIdx64), result, string(convID), meta.Ws, cwd, ig, nil, true)
			if rec == nil || (indexedBase != "" && indexedBase != rec.base) {
				continue
			}
		}
		pathKey := strings.Join(rec.paths, "\x00")
		if len(rec.paths) > 0 && !checkedPaths[pathKey] {
			if vis := rhVisibleTargets(rec.paths, cwd, ig); len(vis) == 0 {
				continue
			}
			checkedPaths[pathKey] = true
		}

		sourceID := rec.base
		var groupSourceID string
		if rec.read != nil && it.n < len(it.log.Occurrences) {
			occ := it.log.Occurrences[it.n]
			if occ == "" {
				continue
			}
			sourceID = rhSourceID([]any{rec.base, occ})
			groupSourceID = rhSourceID([]any{rec.base, rec.read.group})
		}
		if seen[sourceID] {
			continue
		}
		seen[sourceID] = true

		srcName := strings.Join(rec.paths, ", ")
		itemKind := "read_history"
		if rec.child != "" {
			srcName = rec.child
			itemKind = "subagent_report"
		} else if rec.group {
			srcName = "file unconfirmed"
		} else {
			srcName, _ = security.Redact(srcName)
		}
		when := ""
		if rec.time != nil {
			when = time.UnixMilli(*rec.time).UTC().Format(time.RFC3339Nano)
		}
		pos := ""
		if rec.step != nil {
			pos = fmt.Sprintf("step %d", *rec.step)
		}
		var metaParts []string
		if when != "" {
			metaParts = append(metaParts, when)
		}
		if pos != "" {
			metaParts = append(metaParts, pos)
		}
		suffix := "historical content"
		if len(metaParts) > 0 {
			suffix = strings.Join(metaParts, ", ")
		}
		label := fmt.Sprintf("Pre-compaction %s · %s · %s", rec.name, srcName, suffix)
		contentLabel := fmt.Sprintf("Pre-compaction %s · %s · historical content (occurrence unspecified)", rec.name, srcName)

		out = append(out, rhDeliveredItem{
			sourceId:     sourceID,
			legacyId:     rec.base,
			groupId:      groupSourceID,
			label:        label,
			contentLabel: contentLabel,
			kind:         itemKind,
			body:         rec.body,
			paths:        rec.paths,
			noOccurrence: rec.child == "" && (it.n >= len(it.log.Occurrences) || (when == "" && pos == "")),
		})
	}
	return out
}

func rhChunkReceipt(text string) []store.Chunk {
	if strings.HasPrefix(text, "## Slice: ") || strings.HasPrefix(text, "## Outline: ") {
		secs := rhSplitSliceSections(text)
		if len(secs) >= 2 {
			allSlice := true
			for _, sec := range secs {
				if !reRHSliceSection.MatchString(sec) {
					allSlice = false
					break
				}
			}
			if allSlice {
				var out []store.Chunk
				for _, sec := range secs {
					trimmed := strings.TrimRight(sec, "\r\n")
					if trimmed == "" {
						continue
					}
					part := store.ChunkContentDetailed(trimmed, readHistoryChunkBytes, "", nil)
					for _, ch := range part {
						ch.Ord = len(out)
						out = append(out, ch)
					}
				}
				if len(out) > 0 {
					return out
				}
			}
		}
	}
	return store.ChunkContentDetailed(text, readHistoryChunkBytes, "", nil)
}

// searchReadHistory searches delivered pre-compaction read receipts using UTF-8-safe chunking
// and occurrence-scoped sourceIds, respecting offset/limit pagination and current path visibility.
func searchReadHistory(db *store.DB, convID identity.ConvID, cwd, sourceID string, queries []string, offset, limit int, existingMatches int, extraRoots []pathutil.Abs, includeDefault bool) (hits []store.Hit, totalAdded int) {
	items := loadDeliveredReads(db, convID, cwd, sourceID, extraRoots, includeDefault)
	if len(items) == 0 {
		return nil, 0
	}
	var lowTerms []string
	maxTermLen := 0
	seenTerm := make(map[string]bool)
	for _, q := range queries {
		t := strings.ToLower(strings.TrimSpace(q))
		if t == "" || seenTerm[t] {
			continue
		}
		seenTerm[t] = true
		lowTerms = append(lowTerms, t)
		if len(t) > maxTermLen {
			maxTermLen = len(t)
		}
	}
	if len(lowTerms) == 0 {
		return nil, 0
	}

	skip := offset - existingMatches
	if skip < 0 {
		skip = 0
	}
	matchesSeen := 0

	for _, item := range items {
		occAlias := sourceID != "" && item.sourceId != sourceID && (sourceID == item.legacyId || sourceID == item.groupId)
		allowPrefix := sourceID == "" || sourceID == "read-history:"+string(convID) || item.sourceId == sourceID || occAlias
		if !allowPrefix {
			continue
		}
		label := item.label
		if occAlias {
			label = item.contentLabel
		}
		text := strings.ReplaceAll(item.body, "\r\n", "\n")
		chunks := rhChunkReceipt(text)
		searchPos := 0
		for i, ch := range chunks {
			start := -1
			if searchPos <= len(text) {
				if rel := strings.Index(text[searchPos:], ch.Body); rel >= 0 {
					start = searchPos + rel
					searchPos = start + len(ch.Body)
				}
			}
			cnt, snip, matched := handoff.MatchRecoveryBody(ch.Body, text, start, lowTerms, maxTermLen)
			if !matched {
				continue
			}
			matchesSeen++
			if matchesSeen <= skip || len(hits) >= limit {
				continue
			}
			outID := item.sourceId
			if sourceID != "" && sourceID != "read-history:"+string(convID) {
				outID = sourceID
			}
			hits = append(hits, store.Hit{
				SourceID: outID,
				Ord:      i,
				Title:    label,
				RRFScore: 0,
				Matches:  cnt,
				Snippet:  snip,
			})
		}
	}
	return hits, matchesSeen
}

// expandReadHistoryWindow returns a ChunkWindowResult for a read-history:* sourceId and ord,
// enforcing current workspace/ignore/sensitive visibility on every expansion.
func expandReadHistoryWindow(db *store.DB, convID identity.ConvID, cwd, sourceID string, ord, contextChunks int, extraRoots []pathutil.Abs, includeDefault bool) (*store.ChunkWindowResult, bool) {
	items := loadDeliveredReads(db, convID, cwd, sourceID, extraRoots, includeDefault)
	for _, item := range items {
		occAlias := item.sourceId != sourceID && (sourceID == item.legacyId || sourceID == item.groupId)
		if item.sourceId != sourceID && !occAlias {
			continue
		}
		label := item.label
		if occAlias {
			label = item.contentLabel
		}
		text := strings.ReplaceAll(item.body, "\r\n", "\n")
		rawChunks := rhChunkReceipt(text)
		if ord < 0 || ord >= len(rawChunks) {
			return nil, false
		}
		if contextChunks < 0 {
			contextChunks = 0
		}
		if contextChunks > 3 {
			contextChunks = 3
		}
		startOrd := ord - contextChunks
		if startOrd < 0 {
			startOrd = 0
		}
		endOrd := ord + contextChunks
		if endOrd >= len(rawChunks) {
			endOrd = len(rawChunks) - 1
		}
		chunks := make([]store.Chunk, 0, endOrd-startOrd+1)
		for i := startOrd; i <= endOrd; i++ {
			chunks = append(chunks, store.Chunk{
				Ord:   i,
				Title: label,
				Body:  utf8cap.Truncate(rawChunks[i].Body, readHistoryChunkBytes),
			})
		}
		return &store.ChunkWindowResult{
			SourceID:   sourceID,
			Label:      label,
			Kind:       item.kind,
			ChunkCount: len(rawChunks),
			Ord:        ord,
			StartOrd:   startOrd,
			EndOrd:     endOrd,
			HasPrev:    startOrd > 0,
			HasNext:    endOrd+1 < len(rawChunks),
			Chunks:     chunks,
		}, true
	}
	return nil, false
}
