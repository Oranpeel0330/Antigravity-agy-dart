package hooks

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"unicode/utf8"

	"agy-dart/internal/clifilter"
	"agy-dart/internal/filters"
	"agy-dart/internal/ignore"
	"agy-dart/internal/lease"
	"agy-dart/internal/outline"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/security"
	"agy-dart/internal/store"
	"agy-dart/internal/textdiff"
	"agy-dart/internal/utf8cap"
)

const (
	defaultNoiseMaxBytes     = 16 * 1024
	defaultSourceMaxBytes    = 45 * 1024
	defaultPatchMaxBytes     = 128 * 1024
	defaultShellDumpMaxBytes = 16 * 1024
	defaultConfirmTTLMs      = 5 * 60 * 1000
	defaultDiffReadMaxAgeMs  = 30 * 60 * 1000
)

var daemonCmdRE = regexp.MustCompile(`(?i)\b(?:npm\s+run\s+(?:dev|start|serve)|vite|next\s+dev|webpack\s+serve|nodemon|air|uvicorn|flask\s+run|rails\s+server|cargo\s+watch)\b`)

type preToolUseHandler struct{}

func (preToolUseHandler) Gate(_ *Runtime) Step[PreToolVerdict] {
	return Continue[PreToolVerdict]()
}

func (preToolUseHandler) Fast(rt *Runtime, c Call) Step[PreToolVerdict] {
	if c.Tool == nil {
		return Done(Allow())
	}

	switch c.Tool.Name {
	case "read_file", "view_file":
		if !rt.Config.ReadHook || strings.EqualFold(rt.Config.ReadGuardMode, "no-read-hook") {
			return Done(Allow())
		}
		rawPath := firstNonEmptyStr(c.Tool.Args, "Path", "path", "file_path", "filePath", "AbsolutePath", "absolutePath")
		cleaned := cleanHookPath(rawPath)
		if cleaned == "" {
			return Done(Allow())
		}
		abs, err := pathutil.Resolve(c.CwdRaw, cleaned)
		if err != nil {
			return Done(Allow())
		}
		guard := strings.ToLower(strings.TrimSpace(rt.Config.SensitiveFileGuard))
		if guard == "warn" || guard == "deny" {
			if sens, reason := detectSensitiveResolved(string(abs)); sens {
				if guard == "deny" {
					v := Deny(fmt.Sprintf("Sensitive file guard blocked read of %s (%s).", filepath.Base(string(abs)), reason))
					if !rt.Config.StallWatchdog || !rt.DBExists() {
						return Done(v)
					}
					return Continue[PreToolVerdict]()
				}
				return Continue[PreToolVerdict]()
			}
		}
		if c.Tool.Name == "view_file" && hasPageRange(c.Tool.Args) {
			return Done(Allow())
		}
		if isBenignZeroSQLiteRead(abs) {
			return Done(Allow())
		}
		return Continue[PreToolVerdict]()

	case "run_command":
		cmd := firstNonEmptyStr(c.Tool.Args, "CommandLine", "command", "cmd")
		if cmd == "" {
			return Done(Allow())
		}
		if clifilter.IsSelfInvocation(cmd) {
			if !rt.Config.StallWatchdog || !rt.DBExists() {
				return Done(Allow())
			}
			return Continue[PreToolVerdict]()
		}
		if v, ok := maybeDaemonRewrite(rt, c.Tool.Args, cmd); ok {
			if !rt.Config.StallWatchdog || !rt.DBExists() {
				return Done(v)
			}
			return Continue[PreToolVerdict]()
		}
		if res := inspectShellDump(rt, c, cmd, nil); res.needDBForWarn {
			return Continue[PreToolVerdict]()
		} else if res.blocked {
			if !rt.Config.StallWatchdog || !rt.DBExists() {
				return Done(res.verdict)
			}
			return Continue[PreToolVerdict]()
		}
		if !rt.Config.CLIFilter && !rt.Config.StallWatchdog {
			return Done(Allow())
		}
		if rt.Config.CLIFilter && !rt.Config.StallWatchdog {
			if v, ok := maybeCLIRewrite(rt, c, cmd); ok {
				return Done(v)
			}
			return Done(Allow())
		}
		return Continue[PreToolVerdict]()

	default:
		return Done(Allow())
	}
}

func (preToolUseHandler) Slow(rt *Runtime, c Call, db *store.DB) Outcome[PreToolVerdict] {
	if c.Tool == nil {
		return Emit(Allow())
	}

	var v PreToolVerdict
	switch c.Tool.Name {
	case "read_file", "view_file":
		v = handleReadSlow(rt, c, db)
	case "run_command":
		v = handleCommandSlow(rt, c, db)
	default:
		v = Allow()
	}

	if rt.Config.StallWatchdog && c.ID.Direct != "" && c.ID.Direct != "default" {
		nowMs := rt.Now()
		_ = db.Update(rt.Ctx, func(tx *store.Tx) error {
			return store.UpdateLease(tx, c.ID.Direct, func(old lease.Lease) (lease.Lease, bool) {
				tc := lease.ClassifyToolWithBypass(c.Tool.RawName, lease.ToolArgs(c.Tool.Args), rt.Config.CLIFilterAsyncBypassMs)
				return lease.Transition(old, lease.PreToolUse{
					Allowed:    v.decision != "deny",
					ToolCallID: c.Tool.ToolUseID,
					Tool:       tc,
				}, nowMs)
			})
		})
	}

	return Emit(v)
}

func handleCommandSlow(rt *Runtime, c Call, db *store.DB) PreToolVerdict {
	cmd := firstNonEmptyStr(c.Tool.Args, "CommandLine", "command", "cmd")
	if cmd == "" || clifilter.IsSelfInvocation(cmd) {
		return Allow()
	}
	if v, ok := maybeDaemonRewrite(rt, c.Tool.Args, cmd); ok {
		return v
	}
	if res := inspectShellDump(rt, c, cmd, db); res.blocked {
		return res.verdict
	}
	if rt.Config.CLIFilter {
		if v, ok := maybeCLIRewrite(rt, c, cmd); ok {
			return v
		}
	}
	return Allow()
}

func maybeDaemonRewrite(rt *Runtime, args map[string]any, cmd string) (PreToolVerdict, bool) {
	minSec := rt.Config.DaemonAutoPromoteMinTimeoutSec
	if minSec <= 0 {
		return PreToolVerdict{}, false
	}
	waitMs, hasWait := firstIntVal(args, "WaitMsBeforeAsync", "waitMsBeforeAsync")
	if !hasWait || waitMs < minSec*1000 {
		return PreToolVerdict{}, false
	}
	if !daemonCmdRE.MatchString(cmd) {
		return PreToolVerdict{}, false
	}
	return RewriteDaemon(), true
}

func maybeCLIRewrite(rt *Runtime, c Call, cmd string) (PreToolVerdict, bool) {
	rules := filters.Builtin()
	if c.Cwd != "" {
		projRules, _ := filters.LoadProject(c.Cwd)
		if len(projRules) > 0 {
			rules = append(projRules, rules...)
		}
	}
	rule, matched := filters.Match(rules, cmd, security.ShellAuto)
	if !matched {
		return PreToolVerdict{}, false
	}
	bin := "agy-dart"
	if exe, err := os.Executable(); err == nil && exe != "" {
		bin = exe
	}
	inv := clifilter.Invocation{
		Rule:     rule.ID,
		Command:  cmd,
		Original: cmd,
		Session:  c.ID.Session,
	}
	isClaudeBash := c.Dialect == ClaudeCode && (strings.EqualFold(c.Tool.RawName, "bash") || strings.EqualFold(c.Tool.RawName, "pwsh"))
	return RewriteCommand(inv, bin, nil, isClaudeBash), true
}

var (
	stderrRedirRE           = regexp.MustCompile(`(?:^|\s)2>>?\s*(?:&\d+|"[^"]*"|'[^']*'|[^\s;|&]+)`)
	envAssignPrefixRE       = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)
	winDrivePrefixRE        = regexp.MustCompile(`^[A-Za-z]:\\`)
	psFlagLimiterRE         = regexp.MustCompile(`(?i)(?:^|\s)(?:-Head|-TotalCount|-First|-Tail|-Last)(?:\s+|:)\d+\b`)
	pipeLimiterRE           = regexp.MustCompile(`(?i)\|\s*(?:head|tail|Select-Object|select\b[^|;\r\n]*-(?:First|Last|Index)|Measure-Object|measure|Group-Object|group|more|Out-Null|Set-Content|Add-Content|Out-File)\b`)
	outerSummaryLimiterRE   = regexp.MustCompile(`(?i)\|\s*(?:Measure-Object|measure|Group-Object|group|Select-Object\s+[^|;\r\n]*-(?:First|Last|Index)|select\s+[^|;\r\n]*-(?:First|Last|Index)|Out-Null|Set-Content|Out-File)\b`)
	filteredLoopPipeRE      = regexp.MustCompile(`(?i)\|\s*(?:Select-String|sls)\b`)
	scalarOutputAfterRE     = regexp.MustCompile(`(?i)^\s*\.(?:Count|Length|Lines|LongLength)\b`)
	outerLimitedPipeAfterRE = regexp.MustCompile(`(?i)^\s*\|\s*(?:head|tail|Select-Object|select\b[^|;\r\n]*-(?:First|Last|Index)|Measure-Object|measure|Group-Object|group|more|Out-Null|Set-Content|Add-Content|Out-File)\b`)
	psBraceCaptureRE        = regexp.MustCompile(`(?i)(?:^|[;{])\s*\$[A-Za-z_][A-Za-z0-9_]*\s*=\s*(?:\[[^\]]+\])?\s*@?\s*$`)
	psParenCaptureRE        = regexp.MustCompile(`(?:^|[;{])\s*\$[A-Za-z_][A-Za-z0-9_]*\s*=\s*@?\s*$`)
	psMethodCallBeforeRE    = regexp.MustCompile(`(?:::[A-Za-z_][A-Za-z0-9_]*|\.[A-Za-z_][A-Za-z0-9_]*)\s*\([^()]*$`)
	psMethodOrOpAfterRE     = regexp.MustCompile(`(?i)^\s*(?:\.[A-Za-z_][A-Za-z0-9_]*\s*\(|\[|-(?:c|i)?(?:match|notmatch|like|notlike|eq|ne|contains|in)\b)`)
	psLoopVarTargetRE       = regexp.MustCompile(`(?i)^\$(?:env:[A-Za-z_][A-Za-z0-9_]*|_|[A-Za-z_][A-Za-z0-9_]*|\([^()]*\)|\{[^{}]+\})(?:\.[A-Za-z_][A-Za-z0-9_]*)*(?:[\\/][^\s"'` + "`" + `<>|*?]+)*$`)
	psHashEqRE              = regexp.MustCompile(`^\s*=`)
	psHashBareKeyRE         = regexp.MustCompile(`^([A-Za-z0-9_.$:-]+)\s*=`)
	psHashDumpVerbRE        = regexp.MustCompile(`(?i)^(?:cat|type|get-content|gc)$`)
	psHashValLeadRE         = regexp.MustCompile(`(?i)^(?:['"$@({[\d]|-\d|-not\b)`)
	psHashKwLeadRE          = regexp.MustCompile(`(?i)^(?:true|false|null|if|for|foreach|while|switch|try)\b`)
	psHashCmdletLeadRE      = regexp.MustCompile(`^[A-Za-z]+-[A-Za-z]+\b`)
	envTmpPathRE            = regexp.MustCompile(`(?i)^(?:\$\{(?:env:)?(?:TMPDIR|TEMP|TMP)\}|\$(?:env:)?(?:TMPDIR|TEMP|TMP)|%(?:TEMP|TMP)%)(?:[\\/](.*))?$`)
	envHomePathRE           = regexp.MustCompile(`(?i)^(?:\$\{(?:env:)?(?:HOME|USERPROFILE)\}|\$(?:env:)?(?:HOME|USERPROFILE)|%(?:HOME|USERPROFILE)%)(?:[\\/](.*))?$`)
	envLocalAppPathRE       = regexp.MustCompile(`(?i)^(?:\$\{(?:env:)?LOCALAPPDATA\}|\$(?:env:)?LOCALAPPDATA|%LOCALAPPDATA%)(?:[\\/](.*))?$`)
	stdoutRedirectRE        = regexp.MustCompile(`>\s*[^>]*`)
	psActionPrefRE          = regexp.MustCompile(`(?i)^(?:silentlycontinue|continue|stop|inquire|ignore|suspend|break|[0-6]|\$[A-Za-z_][A-Za-z0-9_]*)$`)
	cdSegmentRE             = regexp.MustCompile(`(?i)^(?:cd(?:\s+\/d)?|Set-Location|sl)\s+("[^"]+"|'[^']+'|\S+)\s*$`)
	cmdExeSlashCRE          = regexp.MustCompile(`(?i)^(?:.*[\\/])?cmd(?:\.exe)?\s+(?:\/[dDsSqQ]\s+)*\/[cC]\s+([\s\S]+)$`)
	agentPluginInstRE       = regexp.MustCompile(`(?:^|/)(?:\.gemini/config|\.agents)/plugins/[^/]+/(?:skills|rules|agents)/`)
	legacyAgentInstRE       = regexp.MustCompile(`(?:^|/)\.agent/(?:skills|rules|agents)/`)
)

const (
	maxShellDumpInspectDepth = 6
	maxLinearEnvSteps        = 512
	maxFallbackDirCandidates = 1024
	maxFallbackExistingDirs  = 16
)

type shellDumpContext struct {
	isScalarOutput         bool
	isOuterLimitedPipe     bool
	isCapturedExpr         bool
	hasOuterSummaryLimiter bool
}

type nestedShellCmd struct {
	command string
	ctx     shellDumpContext
	envDirs []string
}

type shellPrefixScan struct {
	cmdStart     int
	verbBase     string
	verbEnd      int
	splitCmds    []string
	envDirs      []string
	fallbackDirs []string
	hitCap       bool
}

type shellDumpResult struct {
	blocked       bool
	verdict       PreToolVerdict
	needDBForWarn bool
}

func inspectShellDump(rt *Runtime, c Call, cmd string, db *store.DB) shellDumpResult {
	sum := sha256.Sum256([]byte(c.CwdRaw + "\x00" + strings.TrimSpace(cmd)))
	confirmScope := pathutil.Abs("cmd-warn:" + hex.EncodeToString(sum[:]))
	return inspectShellDumpRecursive(rt, c.CwdRaw, string(c.ID.Session), confirmScope, cmd, 0, shellDumpContext{}, db)
}

func inspectShellDumpRecursive(rt *Runtime, cwdRaw, sessionID string, confirmScope pathutil.Abs, cmd string, depth int, parentCtx shellDumpContext, db *store.DB) shellDumpResult {
	if depth >= maxShellDumpInspectDepth {
		fbCwds := resolveFallbackCwds(rt, cwdRaw, cwdRaw, collectFallbackEnvChdirs(cmd))
		extraDirs, budgetExceeded := collectFallbackExistingDirs(rt, cmd, cwdRaw, cwdRaw)
		fbCwds = mergeUniqueDirs(fbCwds, extraDirs)
		return checkSensitiveFallback(rt, cwdRaw, sessionID, confirmScope, cmd, fbCwds, "nested wrapper depth limit", budgetExceeded, db)
	}
	cleanCmd := strings.TrimSpace(cmd)
	if cleanCmd == "" {
		return shellDumpResult{}
	}

	unquotedFull := stripQuotedLiterals(cleanCmd)
	hasOuterSummaryLimiter := outerSummaryLimiterRE.MatchString(unquotedFull)

	segments := splitTopLevelCommandSegments(cleanCmd)
	if len(segments) == 0 {
		return shellDumpResult{}
	}

	activeCwd := cwdRaw
	for _, seg := range segments {
		if m := cdSegmentRE.FindStringSubmatch(seg); m != nil {
			rawDir := m[1]
			if len(rawDir) >= 2 && ((rawDir[0] == '"' && rawDir[len(rawDir)-1] == '"') || (rawDir[0] == '\'' && rawDir[len(rawDir)-1] == '\'')) {
				rawDir = rawDir[1 : len(rawDir)-1]
			}
			if rawDir != "" && !strings.HasPrefix(rawDir, "-") {
				if resolved, err := pathutil.Resolve(activeCwd, rawDir); err == nil {
					activeCwd = string(resolved)
				}
			}
			continue
		}

		segCtx := parentCtx
		segCtx.hasOuterSummaryLimiter = parentCtx.hasOuterSummaryLimiter || hasOuterSummaryLimiter

		stages := splitTopLevelPipeStages(seg)
		firstStage := seg
		if len(stages) > 0 {
			firstStage = stages[0]
		}
		if res := inspectEnvSplitFallback(rt, activeCwd, sessionID, confirmScope, firstStage, db); res.blocked || res.needDBForWarn {
			return res
		}
		if res := inspectSingleShellDumpSegment(rt, activeCwd, sessionID, confirmScope, seg, segCtx, db); res.blocked || res.needDBForWarn {
			return res
		}

		for idx := 1; idx < len(stages); idx++ {
			if res := inspectEnvSplitFallback(rt, activeCwd, sessionID, confirmScope, stages[idx], db); res.blocked || res.needDBForWarn {
				return res
			}
			subPipe := strings.Join(stages[idx:], " | ")
			if res := inspectSingleShellDumpSegment(rt, activeCwd, sessionID, confirmScope, subPipe, segCtx, db); res.blocked || res.needDBForWarn {
				return res
			}
			for _, nestedItem := range extractNestedShellCommands(stages[idx]) {
				mergedCtx := shellDumpContext{
					isScalarOutput:         nestedItem.ctx.isScalarOutput || segCtx.isScalarOutput,
					isOuterLimitedPipe:     nestedItem.ctx.isOuterLimitedPipe || segCtx.isOuterLimitedPipe,
					isCapturedExpr:         nestedItem.ctx.isCapturedExpr || segCtx.isCapturedExpr,
					hasOuterSummaryLimiter: segCtx.hasOuterSummaryLimiter || nestedItem.ctx.isOuterLimitedPipe,
				}
				nestedCwd := resolveChdirSequence(rt, activeCwd, nestedItem.envDirs)
				if res := inspectShellDumpRecursive(rt, nestedCwd, sessionID, confirmScope, nestedItem.command, depth+1, mergedCtx, db); res.blocked || res.needDBForWarn {
					return res
				}
			}
		}

		for _, nestedItem := range extractNestedShellCommands(firstStage) {
			mergedCtx := shellDumpContext{
				isScalarOutput:         nestedItem.ctx.isScalarOutput || segCtx.isScalarOutput,
				isOuterLimitedPipe:     nestedItem.ctx.isOuterLimitedPipe || segCtx.isOuterLimitedPipe,
				isCapturedExpr:         nestedItem.ctx.isCapturedExpr || segCtx.isCapturedExpr,
				hasOuterSummaryLimiter: segCtx.hasOuterSummaryLimiter || nestedItem.ctx.isOuterLimitedPipe,
			}
			nestedCwd := resolveChdirSequence(rt, activeCwd, nestedItem.envDirs)
			if res := inspectShellDumpRecursive(rt, nestedCwd, sessionID, confirmScope, nestedItem.command, depth+1, mergedCtx, db); res.blocked || res.needDBForWarn {
				return res
			}
		}
	}

	return shellDumpResult{}
}

func expandShellDumpPath(rt *Runtime, raw string) string {
	p := cleanHookPath(raw)
	if p == "" {
		return ""
	}
	homeDir := func() string {
		if rt != nil && rt.Env != nil {
			if h := rt.Env.Home(); h != "" {
				return h
			}
		}
		if h, err := os.UserHomeDir(); err == nil && h != "" {
			return h
		}
		return ""
	}
	tempDir := func() string {
		if rt != nil && rt.Env != nil {
			for _, k := range []string{"TMPDIR", "TEMP", "TMP"} {
				if v, ok := rt.Env.Lookup(k); ok && v != "" {
					return v
				}
			}
		}
		return os.TempDir()
	}
	localAppDataDir := func() string {
		if rt != nil && rt.Env != nil {
			if v, ok := rt.Env.Lookup("LOCALAPPDATA"); ok && v != "" {
				return v
			}
		}
		if v := os.Getenv("LOCALAPPDATA"); v != "" {
			return v
		}
		if h := homeDir(); h != "" {
			return filepath.Join(h, "AppData", "Local")
		}
		return ""
	}
	joinExpandedTail := func(base, tail string) string {
		if base == "" {
			return p
		}
		parts := strings.FieldsFunc(tail, func(r rune) bool { return r == '/' || r == '\\' })
		if len(parts) == 0 {
			return filepath.Clean(base)
		}
		args := make([]string, 0, 1+len(parts))
		args = append(args, base)
		args = append(args, parts...)
		return filepath.Join(args...)
	}

	if p == "~" {
		if h := homeDir(); h != "" {
			return filepath.Clean(h)
		}
		return p
	}
	if strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		return joinExpandedTail(homeDir(), p[2:])
	}
	if m := envTmpPathRE.FindStringSubmatch(p); m != nil {
		return joinExpandedTail(tempDir(), m[1])
	}
	if m := envHomePathRE.FindStringSubmatch(p); m != nil {
		return joinExpandedTail(homeDir(), m[1])
	}
	if m := envLocalAppPathRE.FindStringSubmatch(p); m != nil {
		return joinExpandedTail(localAppDataDir(), m[1])
	}
	return p
}

func hexDigitVal(b byte) (byte, bool) {
	switch {
	case b >= '0' && b <= '9':
		return b - '0', true
	case b >= 'a' && b <= 'f':
		return b - 'a' + 10, true
	case b >= 'A' && b <= 'F':
		return b - 'A' + 10, true
	default:
		return 0, false
	}
}

func decodeANSICQuoted(s string, start int) (string, int, bool) {
	n := len(s)
	if start+1 >= n || s[start] != '$' || s[start+1] != '\'' {
		return "", start, false
	}
	var b strings.Builder
	i := start + 2
	for i < n {
		ch := s[i]
		if ch == '\'' {
			return b.String(), i + 1, true
		}
		if ch == '\\' && i+1 < n {
			esc := s[i+1]
			switch esc {
			case '\\', '\'', '"':
				b.WriteByte(esc)
				i += 2
			case 'a':
				b.WriteByte('\a')
				i += 2
			case 'b':
				b.WriteByte('\b')
				i += 2
			case 'e', 'E':
				b.WriteByte(0x1b)
				i += 2
			case 'f':
				b.WriteByte('\f')
				i += 2
			case 'n':
				b.WriteByte('\n')
				i += 2
			case 'r':
				b.WriteByte('\r')
				i += 2
			case 't':
				b.WriteByte('\t')
				i += 2
			case 'v':
				b.WriteByte('\v')
				i += 2
			case 'x':
				val := byte(0)
				j := i + 2
				digits := 0
				for j < n && digits < 2 {
					d, ok := hexDigitVal(s[j])
					if !ok {
						break
					}
					val = (val << 4) | d
					j++
					digits++
				}
				if digits > 0 {
					b.WriteByte(val)
					i = j
				} else {
					b.WriteByte('\\')
					b.WriteByte('x')
					i += 2
				}
			case 'u', 'U':
				maxDigits := 4
				if esc == 'U' {
					maxDigits = 8
				}
				var r rune
				j := i + 2
				digits := 0
				for j < n && digits < maxDigits {
					d, ok := hexDigitVal(s[j])
					if !ok {
						break
					}
					r = (r << 4) | rune(d)
					j++
					digits++
				}
				if digits > 0 && utf8.ValidRune(r) {
					b.WriteRune(r)
					i = j
				} else {
					b.WriteByte('\\')
					b.WriteByte(esc)
					i += 2
				}
			case 'c':
				if i+2 < n {
					b.WriteByte(s[i+2] & 0x1f)
					i += 3
				} else {
					b.WriteByte('\\')
					b.WriteByte('c')
					i += 2
				}
			default:
				if esc >= '0' && esc <= '7' {
					val := byte(esc - '0')
					j := i + 2
					digits := 1
					for j < n && digits < 3 && s[j] >= '0' && s[j] <= '7' {
						val = (val << 3) | (s[j] - '0')
						j++
						digits++
					}
					b.WriteByte(val)
					i = j
				} else {
					b.WriteByte('\\')
					b.WriteByte(esc)
					i += 2
				}
			}
			continue
		}
		b.WriteByte(ch)
		i++
	}
	return b.String(), n, true
}

func scanANSICQuotedEnd(s string, start int) int {
	_, end, ok := decodeANSICQuoted(s, start)
	if !ok {
		return start + 1
	}
	return end
}

func isShellWS(b byte) bool {
	return b == ' ' || b == '\t' || b == '\r' || b == '\n' || b == '\v' || b == '\f'
}

func nextShellWord(s string, pos int) (raw, unquoted string, start, end int) {
	n := len(s)
	for pos < n && isShellWS(s[pos]) {
		pos++
	}
	if pos >= n || s[pos] == ';' || s[pos] == '|' || s[pos] == '&' || s[pos] == '<' || s[pos] == '>' {
		return "", "", pos, pos
	}
	start = pos
	var b strings.Builder
	for pos < n && !isShellWS(s[pos]) && s[pos] != ';' && s[pos] != '|' && s[pos] != '&' && s[pos] != '<' && s[pos] != '>' {
		ch := s[pos]
		if ch == '$' && pos+1 < n && s[pos+1] == '\'' {
			decoded, endIdx, ok := decodeANSICQuoted(s, pos)
			if ok {
				b.WriteString(decoded)
				pos = endIdx
				continue
			}
		}
		if ch == '\'' {
			pos++
			for pos < n {
				if s[pos] == '\'' {
					if pos+1 < n && s[pos+1] == '\'' {
						b.WriteByte('\'')
						pos += 2
						continue
					}
					pos++
					break
				}
				b.WriteByte(s[pos])
				pos++
			}
			continue
		}
		if ch == '"' {
			pos++
			for pos < n && s[pos] != '"' {
				if s[pos] == '\\' && pos+1 < n {
					next := s[pos+1]
					if next == '\n' {
						pos += 2
						continue
					}
					if next == '"' || next == '\\' || next == '$' || next == '`' {
						b.WriteByte(next)
						pos += 2
						continue
					}
				}
				b.WriteByte(s[pos])
				pos++
			}
			if pos < n && s[pos] == '"' {
				pos++
			}
			continue
		}
		if ch == '\\' && pos+1 < n && (s[pos+1] == '\'' || s[pos+1] == '"' || s[pos+1] == '\\') {
			if s[pos+1] == '\\' {
				b.WriteByte('\\')
				b.WriteByte('\\')
			} else {
				b.WriteByte(s[pos+1])
			}
			pos += 2
			continue
		}
		b.WriteByte(ch)
		pos++
	}
	return s[start:pos], b.String(), start, pos
}

func unescapePOSIXBackslashes(s string) string {
	if !strings.ContainsRune(s, '\\') {
		return s
	}
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			if s[i+1] == '\n' {
				i++
				continue
			}
			b.WriteByte(s[i+1])
			i++
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func resolveChdirSequence(rt *Runtime, cwdRaw string, dirs []string) string {
	active := cwdRaw
	for _, rawDir := range dirs {
		dir := expandShellDumpPath(rt, rawDir)
		if dir == "" {
			continue
		}
		if resolved, err := pathutil.Resolve(active, dir); err == nil {
			active = string(resolved)
		}
	}
	return active
}

func collectFallbackEnvChdirs(s string) []string {
	var dirs []string
	seen := make(map[string]struct{})
	addDir := func(d string) {
		if d == "" {
			return
		}
		if _, ok := seen[d]; ok {
			return
		}
		seen[d] = struct{}{}
		dirs = append(dirs, d)
	}
	collectEnvChdirsFromText(s, addDir, true)
	return dirs
}

func collectEnvChdirsFromText(s string, addDir func(string), scanSplit bool) {
	n := len(s)
	pos := 0
	for pos < n {
		_, fUnq, fStart, fEnd := nextShellWord(s, pos)
		if fStart == fEnd {
			for fEnd < n && isShellWS(s[fEnd]) {
				fEnd++
			}
			if fEnd >= n {
				break
			}
			pos = fEnd + 1
			continue
		}
		pos = fEnd
		if strings.HasPrefix(fUnq, "--") && len(fUnq) > 2 {
			optName, optVal, hasEq := strings.Cut(fUnq[2:], "=")
			if matchGNUEnvLongOpt(optName, "chdir", "c") {
				if hasEq {
					addDir(optVal)
					continue
				}
				_, vUnq, vStart, vEnd := nextShellWord(s, pos)
				if vStart != vEnd {
					addDir(vUnq)
					pos = vEnd
				}
			} else if matchGNUEnvLongOpt(optName, "split-string", "s") {
				splitVal := optVal
				if !hasEq {
					_, vUnq, vStart, vEnd := nextShellWord(s, pos)
					if vStart != vEnd {
						splitVal = vUnq
						pos = vEnd
					}
				}
				if scanSplit && splitVal != "" {
					collectEnvChdirsFromText(decodeEnvSplitString(splitVal), addDir, false)
				}
			} else if !hasEq && matchGNUEnvLongOpt(optName, "unset", "u") {
				_, _, vStart, vEnd := nextShellWord(s, pos)
				if vStart != vEnd {
					pos = vEnd
				}
			}
			continue
		}
		if strings.HasPrefix(fUnq, "-") && !strings.HasPrefix(fUnq, "--") && len(fUnq) > 1 {
			for j := 1; j < len(fUnq); j++ {
				switch fUnq[j] {
				case 'i', '0', 'v':
					continue
				case 'C':
					if j+1 < len(fUnq) {
						addDir(fUnq[j+1:])
					} else {
						_, vUnq, vStart, vEnd := nextShellWord(s, pos)
						if vStart != vEnd {
							addDir(vUnq)
							pos = vEnd
						}
					}
				case 'S':
					var splitVal string
					if j+1 < len(fUnq) {
						splitVal = fUnq[j+1:]
					} else {
						_, vUnq, vStart, vEnd := nextShellWord(s, pos)
						if vStart != vEnd {
							splitVal = vUnq
							pos = vEnd
						}
					}
					if scanSplit && splitVal != "" {
						collectEnvChdirsFromText(decodeEnvSplitString(splitVal), addDir, false)
					}
				case 'u':
					if j+1 >= len(fUnq) {
						_, _, vStart, vEnd := nextShellWord(s, pos)
						if vStart != vEnd {
							pos = vEnd
						}
					}
				}
				break
			}
		}
	}
}

func resolveFallbackCwds(rt *Runtime, cwdRaw, effCwd string, fallbackDirs []string) []string {
	out := []string{effCwd}
	seen := map[string]struct{}{effCwd: {}}
	add := func(dir string) {
		if dir == "" {
			return
		}
		if _, ok := seen[dir]; ok {
			return
		}
		seen[dir] = struct{}{}
		out = append(out, dir)
	}
	if cwdRaw != effCwd {
		add(cwdRaw)
	}
	seqFromEff := effCwd
	seqFromOrig := cwdRaw
	for _, rawDir := range fallbackDirs {
		dir := expandShellDumpPath(rt, rawDir)
		if dir == "" {
			continue
		}
		if resolved, err := pathutil.Resolve(effCwd, dir); err == nil {
			add(string(resolved))
		}
		if cwdRaw != effCwd {
			if resolved, err := pathutil.Resolve(cwdRaw, dir); err == nil {
				add(string(resolved))
			}
		}
		if resolved, err := pathutil.Resolve(seqFromEff, dir); err == nil {
			seqFromEff = string(resolved)
			add(seqFromEff)
		}
		if cwdRaw != effCwd {
			if resolved, err := pathutil.Resolve(seqFromOrig, dir); err == nil {
				seqFromOrig = string(resolved)
				add(seqFromOrig)
			}
		}
	}
	return out
}

func matchGNUEnvLongOpt(name, full, minPrefix string) bool {
	return len(name) >= len(minPrefix) && strings.HasPrefix(full, name) && strings.HasPrefix(name, minPrefix)
}

func scanShellCommandPrefixes(s string) (shellPrefixScan, bool) {
	steps := 0
	return scanShellCommandPrefixesFrom(s, "", 0, &steps)
}

func scanShellCommandPrefixesFrom(s, initChdir string, depth int, envSteps *int) (shellPrefixScan, bool) {
	var res shellPrefixScan
	pos := 0
	for {
		_, unq, start, end := nextShellWord(s, pos)
		if start == end {
			return res, false
		}
		if envAssignPrefixRE.MatchString(unq) {
			pos = end
			continue
		}
		base := normalizeShellVerbToken(unq)
		switch base {
		case "env":
			pos = end
			lastChdir := initChdir
			initChdir = ""
			flushChdir := func() {
				if lastChdir != "" {
					res.envDirs = append(res.envDirs, lastChdir)
					lastChdir = ""
				}
			}
			handleSplit := func(splitVal string, valEnd int) (shellPrefixScan, bool) {
				decoded := decodeEnvSplitString(splitVal)
				combined := strings.TrimSpace(decoded + s[valEnd:])
				if strings.HasPrefix(strings.TrimSpace(decoded), "-") && depth < maxShellDumpInspectDepth {
					full := "env " + combined
					inner, innerHasVerb := scanShellCommandPrefixesFrom(full, lastChdir, depth+1, envSteps)
					if inner.hitCap {
						res.hitCap = true
					}
					res.envDirs = append(res.envDirs, inner.envDirs...)
					res.fallbackDirs = append(res.fallbackDirs, inner.fallbackDirs...)
					if len(inner.splitCmds) > 0 {
						res.splitCmds = append(res.splitCmds, inner.splitCmds...)
					} else if innerHasVerb && inner.cmdStart > 0 && inner.cmdStart < len(full) {
						res.splitCmds = append(res.splitCmds, strings.TrimSpace(full[inner.cmdStart:]))
					} else if combined != "" {
						res.splitCmds = append(res.splitCmds, combined)
					}
					return res, false
				}
				flushChdir()
				res.splitCmds = append(res.splitCmds, formatEnvSplitCommand(splitVal, s[valEnd:]))
				return res, false
			}
			for {
				*envSteps++
				if *envSteps > maxLinearEnvSteps {
					flushChdir()
					res.hitCap = true
					res.fallbackDirs = append(res.fallbackDirs, collectFallbackEnvChdirs(s[pos:])...)
					return res, false
				}
				_, fUnq, fStart, fEnd := nextShellWord(s, pos)
				if fStart == fEnd {
					return res, false
				}
				if fUnq == "--" || fUnq == "-" {
					pos = fEnd
					break
				}
				if envAssignPrefixRE.MatchString(fUnq) {
					pos = fEnd
					continue
				}
				if strings.HasPrefix(fUnq, "--") && len(fUnq) > 2 {
					optName, optVal, hasEq := strings.Cut(fUnq[2:], "=")
					switch {
					case !hasEq && (matchGNUEnvLongOpt(optName, "ignore-environment", "ignore-e") ||
						matchGNUEnvLongOpt(optName, "null", "n") ||
						matchGNUEnvLongOpt(optName, "debug", "deb") ||
						matchGNUEnvLongOpt(optName, "list-signal-handling", "l")):
						pos = fEnd
						continue
					case matchGNUEnvLongOpt(optName, "block-signal", "b") ||
						matchGNUEnvLongOpt(optName, "default-signal", "def") ||
						matchGNUEnvLongOpt(optName, "ignore-signal", "ignore-s"):
						pos = fEnd
						continue
					case matchGNUEnvLongOpt(optName, "unset", "u"):
						if hasEq {
							pos = fEnd
							continue
						}
						_, _, vStart, vEnd := nextShellWord(s, fEnd)
						if vStart == vEnd {
							return res, false
						}
						pos = vEnd
						continue
					case matchGNUEnvLongOpt(optName, "chdir", "c"):
						if hasEq {
							if optVal != "" {
								lastChdir = optVal
							}
							pos = fEnd
							continue
						}
						_, vUnq, vStart, vEnd := nextShellWord(s, fEnd)
						if vStart == vEnd {
							return res, false
						}
						if vUnq != "" {
							lastChdir = vUnq
						}
						pos = vEnd
						continue
					case matchGNUEnvLongOpt(optName, "split-string", "s"):
						if hasEq {
							return handleSplit(optVal, fEnd)
						}
						_, vUnq, vStart, vEnd := nextShellWord(s, fEnd)
						if vStart == vEnd {
							return res, false
						}
						return handleSplit(vUnq, vEnd)
					}
				}
				if strings.HasPrefix(fUnq, "-") && !strings.HasPrefix(fUnq, "--") && len(fUnq) > 1 {
					consumed := false
					known := true
					for j := 1; j < len(fUnq); j++ {
						switch fUnq[j] {
						case 'i', '0', 'v':
							continue
						case 'u':
							if j+1 < len(fUnq) {
								pos = fEnd
							} else {
								_, _, vStart, vEnd := nextShellWord(s, fEnd)
								if vStart == vEnd {
									return res, false
								}
								pos = vEnd
							}
							consumed = true
						case 'C':
							var dir string
							if j+1 < len(fUnq) {
								dir = fUnq[j+1:]
								pos = fEnd
							} else {
								_, vUnq, vStart, vEnd := nextShellWord(s, fEnd)
								if vStart == vEnd {
									return res, false
								}
								dir = vUnq
								pos = vEnd
							}
							if dir != "" {
								lastChdir = dir
							}
							consumed = true
						case 'S':
							var splitVal string
							var valEnd int
							if j+1 < len(fUnq) {
								splitVal = fUnq[j+1:]
								valEnd = fEnd
							} else {
								_, vUnq, vStart, vEnd := nextShellWord(s, fEnd)
								if vStart == vEnd {
									return res, false
								}
								splitVal = vUnq
								valEnd = vEnd
							}
							return handleSplit(splitVal, valEnd)
						default:
							known = false
						}
						if consumed || !known {
							break
						}
					}
					if consumed {
						continue
					}
					if known {
						pos = fEnd
						continue
					}
				}
				pos = fStart
				break
			}
			flushChdir()
			continue
		case "command":
			pos = end
			for {
				_, fUnq, fStart, fEnd := nextShellWord(s, pos)
				if fStart == fEnd {
					return res, false
				}
				if fUnq == "--" {
					pos = fEnd
					break
				}
				if fUnq == "-v" || fUnq == "-V" {
					return res, false
				}
				if fUnq == "-p" {
					pos = fEnd
					continue
				}
				pos = fStart
				break
			}
			continue
		case "exec":
			pos = end
			for {
				_, fUnq, fStart, fEnd := nextShellWord(s, pos)
				if fStart == fEnd {
					return res, false
				}
				if fUnq == "--" {
					pos = fEnd
					break
				}
				if fUnq == "-c" || fUnq == "-l" {
					pos = fEnd
					continue
				}
				if fUnq == "-a" {
					_, _, vStart, vEnd := nextShellWord(s, fEnd)
					if vStart == vEnd {
						return res, false
					}
					pos = vEnd
					continue
				}
				pos = fStart
				break
			}
			continue
		case "nohup":
			pos = end
			_, fUnq, fStart, fEnd := nextShellWord(s, pos)
			if fStart == fEnd {
				return res, false
			}
			if fUnq == "--" {
				pos = fEnd
			} else {
				pos = fStart
			}
			continue
		}
		res.cmdStart = start
		res.verbBase = base
		res.verbEnd = end
		return res, true
	}
}

func decodeEnvSplitString(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	inSingle := false
	inDouble := false
	for i := 0; i < len(s); {
		ch := s[i]
		if inSingle {
			if ch == '\\' && i+1 < len(s) && (s[i+1] == '\'' || s[i+1] == '\\') {
				b.WriteByte(ch)
				b.WriteByte(s[i+1])
				i += 2
				continue
			}
			if ch == '\'' {
				inSingle = false
			}
			b.WriteByte(ch)
			i++
			continue
		}
		if ch == '\\' && i+1 < len(s) {
			next := s[i+1]
			switch next {
			case '\\':
				b.WriteByte('\\')
				i += 2
			case '_', 't', 'n', 'r', 'v', 'f':
				b.WriteByte(' ')
				i += 2
			case 'c':
				return b.String()
			default:
				b.WriteByte('\\')
				b.WriteByte(next)
				i += 2
			}
			continue
		}
		if ch == '"' {
			inDouble = !inDouble
			b.WriteByte(ch)
			i++
			continue
		}
		if ch == '\'' && !inDouble {
			inSingle = true
			b.WriteByte(ch)
			i++
			continue
		}
		if !inDouble && isShellWS(ch) {
			b.WriteByte(' ')
			i++
			continue
		}
		b.WriteByte(ch)
		i++
	}
	return b.String()
}

func formatEnvSplitCommand(splitVal, tail string) string {
	decoded := decodeEnvSplitString(splitVal)
	trimmedVal := strings.TrimSpace(decoded)
	combined := strings.TrimSpace(decoded + tail)
	if strings.HasPrefix(trimmedVal, "-") {
		return "env " + combined
	}
	return combined
}

func decodeHexEscapes(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); {
		if s[i] == '\\' && i+3 < len(s) && s[i+1] == 'x' {
			hi, ok1 := hexDigitVal(s[i+2])
			lo, ok2 := hexDigitVal(s[i+3])
			if ok1 && ok2 {
				b.WriteByte((hi << 4) | lo)
				i += 4
				continue
			}
		}
		b.WriteByte(s[i])
		i++
	}
	return b.String()
}

func splitFallbackTokens(payload string, splitAllEscapes bool) []string {
	var tokens []string
	var b strings.Builder
	flush := func() {
		if b.Len() > 0 {
			tokens = append(tokens, b.String())
			b.Reset()
		}
	}
	for i := 0; i < len(payload); {
		ch := payload[i]
		if ch == '\\' && i+1 < len(payload) {
			next := payload[i+1]
			if next == '_' || (splitAllEscapes && (next == 't' || next == 'n' || next == 'r' || next == 'v' || next == 'f' || next == 'c')) {
				flush()
				i += 2
				continue
			}
		}
		if isShellWS(ch) || ch == '\'' || ch == '"' || ch == '`' || ch == '=' || ch == ';' || ch == '|' || ch == '&' || ch == '<' || ch == '>' || ch == '(' || ch == ')' || ch == '{' || ch == '}' || ch == ',' {
			flush()
			i++
			continue
		}
		b.WriteByte(ch)
		i++
	}
	flush()
	return tokens
}

func sensitiveGuardVerdict(rt *Runtime, sessionID string, confirmScope pathutil.Abs, db *store.DB, cand, reason, trigger string) (shellDumpResult, bool) {
	guard := strings.ToLower(strings.TrimSpace(rt.Config.SensitiveFileGuard))
	if guard == "warn" {
		if db == nil {
			return shellDumpResult{needDBForWarn: true}, true
		}
		confirmKey := store.KeySensitiveReadConfirm(sessionID, confirmScope)
		if prev, ok, _ := store.GetMeta(db.Q, confirmKey); !ok || rt.Now()-prev.Ts > defaultConfirmTTLMs {
			_ = store.SetMeta(db.Q, confirmKey, store.Timed[int]{V: 1, Ts: rt.Now()})
			return shellDumpResult{
				blocked: true,
				verdict: Deny(fmt.Sprintf("[agy-dart sensitive-file] Sensitive file guard warning for '%s' (%s) via %s. Re-run the exact same command to confirm.", cand, reason, trigger)),
			}, true
		}
		return shellDumpResult{}, true
	}
	return shellDumpResult{
		blocked: true,
		verdict: Deny(fmt.Sprintf("[agy-dart sensitive-file] Command references sensitive file '%s' (%s) via %s, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", cand, reason, trigger)),
	}, true
}

func mergeUniqueDirs(base, extra []string) []string {
	if len(extra) == 0 {
		return base
	}
	seen := make(map[string]struct{}, len(base)+len(extra))
	out := make([]string, 0, len(base)+len(extra))
	for _, d := range base {
		if d == "" {
			continue
		}
		if _, ok := seen[d]; ok {
			continue
		}
		seen[d] = struct{}{}
		out = append(out, d)
	}
	for _, d := range extra {
		if d == "" {
			continue
		}
		if _, ok := seen[d]; ok {
			continue
		}
		seen[d] = struct{}{}
		out = append(out, d)
	}
	return out
}

func stripAttachedEnvChdirPrefix(tok string) (string, bool) {
	if len(tok) < 3 || tok[0] != '-' || tok[1] == '-' {
		return "", false
	}
	for i := 1; i < len(tok)-1; i++ {
		switch tok[i] {
		case 'i', '0', 'v':
			continue
		case 'C':
			return tok[i+1:], true
		default:
			return "", false
		}
	}
	return "", false
}

func extractQuotedDirSpans(payload string, add func(string)) {
	for _, q := range []byte{'\'', '"'} {
		for i := 0; i < len(payload); i++ {
			if payload[i] != q {
				continue
			}
			end := strings.IndexByte(payload[i+1:], q)
			if end < 0 {
				break
			}
			span := payload[i+1 : i+1+end]
			if len(span) > 0 && len(span) <= 512 && strings.ContainsAny(span, " \t") && !strings.ContainsAny(span, "\r\n;|&") {
				add(span)
				if runtime.GOOS != "windows" && !isWinStylePath(span) && strings.ContainsRune(span, '\\') {
					add(strings.Trim(span, "\\"))
				}
			}
			i += end
		}
	}
}

func extractFallbackCandidates(payload string, maxUnique int) ([]string, bool) {
	seen := make(map[string]struct{})
	var candidates []string
	truncated := false
	addCand := func(tok string) {
		if truncated {
			return
		}
		tok = strings.TrimSpace(tok)
		if tok == "" {
			return
		}
		if _, ok := seen[tok]; ok {
			return
		}
		if maxUnique > 0 && len(candidates) >= maxUnique {
			truncated = true
			return
		}
		seen[tok] = struct{}{}
		candidates = append(candidates, tok)
	}
	collect := func(tok string) {
		if truncated {
			return
		}
		addCand(tok)
		if strings.ContainsRune(tok, '\\') {
			addCand(unescapePOSIXBackslashes(tok))
			if runtime.GOOS != "windows" && !isWinStylePath(tok) {
				if trimmed := strings.Trim(tok, "\\"); trimmed != tok {
					addCand(trimmed)
				}
			}
		}
		if strings.Contains(tok, `\x`) {
			addCand(decodeHexEscapes(tok))
		}
		if colon := strings.LastIndexByte(tok, ':'); colon >= 0 && colon+1 < len(tok) {
			isDrive := colon == 1 && ((tok[0] >= 'a' && tok[0] <= 'z') || (tok[0] >= 'A' && tok[0] <= 'Z'))
			if !isDrive {
				tail := tok[colon+1:]
				addCand(tail)
				if strings.ContainsRune(tail, '\\') {
					addCand(unescapePOSIXBackslashes(tail))
					if runtime.GOOS != "windows" && !isWinStylePath(tail) {
						if trimmed := strings.Trim(tail, "\\"); trimmed != tail {
							addCand(trimmed)
						}
					}
				}
			}
		}
	}
	for _, tok := range splitFallbackTokens(payload, true) {
		if truncated {
			break
		}
		collect(tok)
	}
	if !truncated {
		for _, tok := range splitFallbackTokens(payload, false) {
			if truncated {
				break
			}
			collect(tok)
		}
	}
	return candidates, truncated
}

func collectFallbackExistingDirs(rt *Runtime, cmd, origCwd, activeCwd string) ([]string, bool) {
	rawCands, truncated := extractFallbackCandidates(cmd, maxFallbackDirCandidates)
	budgetExceeded := truncated
	dirCands := make([]string, 0, len(rawCands))
	seenCand := make(map[string]struct{}, len(rawCands))
	addDirCand := func(tok string) {
		tok = strings.TrimSpace(tok)
		if tok == "" {
			return
		}
		if _, ok := seenCand[tok]; ok {
			return
		}
		if len(dirCands) >= maxFallbackDirCandidates {
			budgetExceeded = true
			return
		}
		seenCand[tok] = struct{}{}
		dirCands = append(dirCands, tok)
	}
	for _, cand := range rawCands {
		if stripped, ok := stripAttachedEnvChdirPrefix(cand); ok {
			addDirCand(stripped)
			if runtime.GOOS != "windows" && !isWinStylePath(stripped) && strings.ContainsRune(stripped, '\\') {
				addDirCand(strings.Trim(stripped, "\\"))
			}
		}
		addDirCand(cand)
	}
	extractQuotedDirSpans(cmd, addDirCand)

	seenResolved := make(map[string]struct{})
	bases := make([]string, 0, 2+maxFallbackExistingDirs)
	for _, b := range []string{activeCwd, origCwd} {
		if b == "" {
			continue
		}
		if _, ok := seenResolved[b]; ok {
			continue
		}
		seenResolved[b] = struct{}{}
		bases = append(bases, b)
	}

	var dirs []string
	seenStat := make(map[string]struct{})
	addDir := func(absStr string) bool {
		if len(dirs) >= maxFallbackExistingDirs {
			return true
		}
		seenResolved[absStr] = struct{}{}
		bases = append(bases, absStr)
		dirs = append(dirs, absStr)
		return false
	}
	for _, cand := range dirCands {
		cleanTarget := expandShellDumpPath(rt, cand)
		if cleanTarget == "" {
			continue
		}
		for i := 0; i < len(bases); i++ {
			absPath, err := pathutil.Resolve(bases[i], cleanTarget)
			if err != nil {
				continue
			}
			absStr := string(absPath)
			if _, ok := seenResolved[absStr]; ok {
				continue
			}
			if _, ok := seenStat[absStr]; ok {
				continue
			}
			seenStat[absStr] = struct{}{}
			if fi, sErr := os.Stat(absStr); sErr == nil && fi.IsDir() {
				if overflow := addDir(absStr); overflow {
					return dirs, true
				}
			}
		}
	}
	return dirs, budgetExceeded
}

func checkSensitiveFallback(rt *Runtime, cwdRaw, sessionID string, confirmScope pathutil.Abs, payload string, fallbackCwds []string, trigger string, budgetExceeded bool, db *store.DB) shellDumpResult {
	guard := strings.ToLower(strings.TrimSpace(rt.Config.SensitiveFileGuard))
	if guard != "deny" && guard != "warn" {
		return shellDumpResult{}
	}
	cwds := fallbackCwds
	if len(cwds) == 0 {
		cwds = []string{cwdRaw}
	}
	candidates, _ := extractFallbackCandidates(payload, 0)

	for _, cand := range candidates {
		cleanTarget := expandShellDumpPath(rt, cand)
		if cleanTarget == "" {
			continue
		}
		for _, cwd := range cwds {
			if strings.ContainsAny(cand, "*?") {
				if absPat, err := pathutil.Resolve(cwd, cleanTarget); err == nil {
					if sens, reason := security.DetectSensitiveFile(string(absPat)); sens {
						if res, decided := sensitiveGuardVerdict(rt, sessionID, confirmScope, db, cand, reason, trigger); decided {
							return res
						}
					}
					if matches, gErr := filepath.Glob(string(absPat)); gErr == nil {
						for _, match := range matches {
							if sens, reason := detectSensitiveResolved(match); sens {
								if res, decided := sensitiveGuardVerdict(rt, sessionID, confirmScope, db, cand, reason, trigger); decided {
									return res
								}
							}
						}
					}
				}
				continue
			}
			absPath, err := pathutil.Resolve(cwd, cleanTarget)
			if err != nil {
				continue
			}
			if sens, reason := detectSensitiveResolved(string(absPath)); sens {
				if res, decided := sensitiveGuardVerdict(rt, sessionID, confirmScope, db, cand, reason, trigger); decided {
					return res
				}
			}
		}
	}
	if budgetExceeded {
		if res, decided := sensitiveGuardVerdict(rt, sessionID, confirmScope, db, "<fallback-budget-exceeded>", "wrapper and fallback directory inspection limit exceeded", trigger); decided {
			return res
		}
	}
	return shellDumpResult{}
}

func inspectEnvSplitFallback(rt *Runtime, cwdRaw, sessionID string, confirmScope pathutil.Abs, seg string, db *store.DB) shellDumpResult {
	res, _ := scanShellCommandPrefixes(seg)
	if len(res.splitCmds) == 0 && !res.hitCap {
		return shellDumpResult{}
	}
	effCwd := resolveChdirSequence(rt, cwdRaw, res.envDirs)
	trigger := "env split-string"
	if len(res.splitCmds) == 0 {
		trigger = "env prefix limit"
	}
	fbCwds := resolveFallbackCwds(rt, cwdRaw, effCwd, res.fallbackDirs)
	budgetExceeded := false
	if res.hitCap {
		extraDirs, exceeded := collectFallbackExistingDirs(rt, seg, cwdRaw, effCwd)
		fbCwds = mergeUniqueDirs(fbCwds, extraDirs)
		budgetExceeded = exceeded
	}
	if fb := checkSensitiveFallback(rt, effCwd, sessionID, confirmScope, seg, fbCwds, trigger, budgetExceeded, db); fb.blocked || fb.needDBForWarn {
		return fb
	}
	for _, sc := range res.splitCmds {
		scCwd := effCwd
		var scFallback []string
		scHitCap := false
		if scRes, _ := scanShellCommandPrefixes(sc); len(scRes.envDirs) > 0 || len(scRes.fallbackDirs) > 0 || scRes.hitCap {
			scCwd = resolveChdirSequence(rt, effCwd, scRes.envDirs)
			scFallback = scRes.fallbackDirs
			scHitCap = scRes.hitCap
		}
		scCwds := resolveFallbackCwds(rt, effCwd, scCwd, scFallback)
		scBudgetExceeded := false
		if res.hitCap || scHitCap {
			extraDirs, exceeded := collectFallbackExistingDirs(rt, sc, effCwd, scCwd)
			scCwds = mergeUniqueDirs(scCwds, extraDirs)
			scBudgetExceeded = exceeded
		}
		if fb := checkSensitiveFallback(rt, scCwd, sessionID, confirmScope, sc, scCwds, "env split-string", scBudgetExceeded, db); fb.blocked || fb.needDBForWarn {
			return fb
		}
	}
	return shellDumpResult{}
}

func isWinStylePath(s string) bool {
	if winDrivePrefixRE.MatchString(s) || strings.HasPrefix(s, `\\`) {
		return true
	}
	if strings.HasPrefix(strings.ToLower(s), "$env:") {
		return true
	}
	return len(s) >= 3 && s[0] == '%' && strings.ContainsRune(s[1:], '%')
}

func normalizeShellVerbToken(unq string) string {
	s := unq
	if runtime.GOOS != "windows" && strings.ContainsRune(s, '\\') && !isWinStylePath(s) {
		unesc := unescapePOSIXBackslashes(s)
		base := unesc
		if idx := strings.LastIndexByte(base, '/'); idx >= 0 {
			base = base[idx+1:]
		}
		base = strings.TrimSuffix(strings.ToLower(base), ".exe")
		switch base {
		case "cat", "type", "get-content", "gc", "env", "command", "exec", "nohup", "bash", "sh", "zsh", "dash", "ksh":
			return base
		}
	}
	s = strings.ReplaceAll(s, "\\", "/")
	if idx := strings.LastIndexByte(s, '/'); idx >= 0 {
		s = s[idx+1:]
	}
	s = strings.ToLower(s)
	return strings.TrimSuffix(s, ".exe")
}

func inspectSingleShellDumpSegment(rt *Runtime, cwdRaw, sessionID string, confirmScope pathutil.Abs, seg string, parentCtx shellDumpContext, db *store.DB) shellDumpResult {
	cleanCmd := strings.TrimSpace(seg)
	if cleanCmd == "" {
		return shellDumpResult{}
	}

	cmdNoStderr := stderrRedirRE.ReplaceAllString(cleanCmd, " ")
	prefixRes, hasVerb := scanShellCommandPrefixes(cmdNoStderr)
	if prefixRes.hitCap {
		effCwd := resolveChdirSequence(rt, cwdRaw, prefixRes.envDirs)
		fbCwds := resolveFallbackCwds(rt, cwdRaw, effCwd, prefixRes.fallbackDirs)
		extraDirs, budgetExceeded := collectFallbackExistingDirs(rt, cmdNoStderr, cwdRaw, effCwd)
		fbCwds = mergeUniqueDirs(fbCwds, extraDirs)
		return checkSensitiveFallback(rt, effCwd, sessionID, confirmScope, cmdNoStderr, fbCwds, "env prefix limit", budgetExceeded, db)
	}
	if !hasVerb {
		return shellDumpResult{}
	}
	verb, verbEnd := prefixRes.verbBase, prefixRes.verbEnd
	effCwd := resolveChdirSequence(rt, cwdRaw, prefixRes.envDirs)
	switch verb {
	case "cat", "type", "get-content", "gc":
	default:
		return shellDumpResult{}
	}
	if verb == "type" && runtime.GOOS != "windows" {
		return shellDumpResult{}
	}

	restAfterVerb := cmdNoStderr[verbEnd:]
	rawTargets := extractFileDumpTargets(restAfterVerb, verb)
	if len(rawTargets) == 0 {
		return shellDumpResult{}
	}

	if strings.EqualFold(rt.Config.SensitiveFileGuard, "deny") {
		for _, rawTarget := range rawTargets {
			candidates := []string{rawTarget}
			if runtime.GOOS != "windows" && strings.ContainsRune(rawTarget, '\\') {
				if unesc := unescapePOSIXBackslashes(rawTarget); unesc != rawTarget && unesc != "" {
					candidates = append(candidates, unesc)
				}
			}
			for _, cand := range candidates {
				cleanTarget := expandShellDumpPath(rt, cand)
				if cleanTarget == "" {
					continue
				}
				if strings.ContainsAny(cand, "*?") {
					absPat, err := pathutil.Resolve(effCwd, cleanTarget)
					if err == nil {
						if sens, reason := security.DetectSensitiveFile(string(absPat)); sens {
							return shellDumpResult{blocked: true, verdict: Deny(fmt.Sprintf("[agy-dart sensitive-file] Command attempts to dump sensitive file '%s' (%s), blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", rawTarget, reason))}
						}
						if matches, gErr := filepath.Glob(string(absPat)); gErr == nil {
							for _, match := range matches {
								if sens, reason := detectSensitiveResolved(match); sens {
									return shellDumpResult{blocked: true, verdict: Deny(fmt.Sprintf("[agy-dart sensitive-file] Command attempts to dump sensitive file '%s' (%s), blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", rawTarget, reason))}
								}
							}
						}
					}
					continue
				}
				absPath, err := pathutil.Resolve(effCwd, cleanTarget)
				if err != nil {
					continue
				}
				if sens, reason := detectSensitiveResolved(string(absPath)); sens {
					return shellDumpResult{blocked: true, verdict: Deny(fmt.Sprintf("[agy-dart sensitive-file] Command attempts to dump sensitive file '%s' (%s), blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", cleanTarget, reason))}
				}
			}
		}
	}

	unquotedNoStderr := stripQuotedLiterals(cmdNoStderr)
	hasLimiter := parentCtx.isScalarOutput ||
		parentCtx.isOuterLimitedPipe ||
		psFlagLimiterRE.MatchString(unquotedNoStderr) ||
		pipeLimiterRE.MatchString(unquotedNoStderr) ||
		stdoutRedirectRE.MatchString(unquotedNoStderr)
	if hasLimiter {
		return shellDumpResult{}
	}

	hasFilteredLoopPipe := filteredLoopPipeRE.MatchString(unquotedNoStderr) || parentCtx.hasOuterSummaryLimiter

	maxBytes := int64(rt.Config.ShellDumpMaxBytes)
	var cumulativeNonExemptBytes int64
	for _, rawTarget := range rawTargets {
		if strings.ContainsAny(rawTarget, "*?") {
			return shellDumpResult{blocked: true, verdict: Deny(fmt.Sprintf("[agy-dart protection] Wildcard file dump ('%s') risks flooding the context window. Use ctx_execute or append '| Select-Object -First 50'.", rawTarget))}
		}
		cleanTarget := expandShellDumpPath(rt, rawTarget)
		checked := false
		if cleanTarget != "" {
			if absPath, err := pathutil.Resolve(effCwd, cleanTarget); err == nil {
				if info, sErr := os.Stat(string(absPath)); sErr == nil {
					checked = true
					if isAgentInstructionFile(rawTarget, string(absPath)) {
						if realPath, rErr := filepath.EvalSymlinks(string(absPath)); rErr != nil || isAgentInstructionFile(realPath, realPath) {
							continue
						}
					}
					if !info.IsDir() {
						cumulativeNonExemptBytes += info.Size()
						if maxBytes > 0 && (info.Size() > maxBytes || cumulativeNonExemptBytes > maxBytes) {
							reportSize := max(info.Size(), cumulativeNonExemptBytes)
							return shellDumpResult{blocked: true, verdict: Deny(fmt.Sprintf("[agy-dart protection] Command attempts an un-paged dump of '%s' (%d bytes), exceeding the %d-byte shell dump limit. Use ctx_execute or append '| Select-Object -First 50' / '-Head 50'.", cleanTarget, reportSize, maxBytes))}
						}
					}
				}
			}
		}
		if !checked {
			candidateVar := strings.TrimSpace(cleanTarget)
			if candidateVar == "" {
				candidateVar = strings.TrimSpace(rawTarget)
			}
			if psLoopVarTargetRE.MatchString(candidateVar) && (parentCtx.isCapturedExpr || hasFilteredLoopPipe) {
				continue
			}
			return shellDumpResult{blocked: true, verdict: Deny(fmt.Sprintf("[agy-dart protection] Command matches an un-paged file dump ('%s') that could flood the context window. Use ctx_execute or append '| Select-Object -First 50' / '| head -n 50'.", rawTarget))}
		}
	}

	return shellDumpResult{}
}

func hasClosingBacktick(s string, from, limit int) bool {
	for i := from; i < limit; i++ {
		if s[i] == '\\' && i+1 < limit {
			i++
			continue
		}
		if s[i] == '`' {
			return true
		}
	}
	return false
}

func scanDoubleQuotedEnd(s string, start int) int {
	i := start + 1
	inBT := false
	for i < len(s) {
		if s[i] == '\\' && i+1 < len(s) {
			i += 2
			continue
		}
		if s[i] == '`' {
			if inBT {
				inBT = false
				i++
				continue
			}
			if hasClosingBacktick(s, i+1, len(s)) {
				inBT = true
				i++
				continue
			}
			if i+1 < len(s) {
				i += 2
				continue
			}
		}
		if s[i] == '"' && !inBT {
			return i + 1
		}
		i++
	}
	return len(s)
}

func scanSingleQuotedEnd(s string, start int) int {
	i := start + 1
	for i < len(s) {
		if s[i] == '\'' {
			if i+1 < len(s) && s[i+1] == '\'' {
				i += 2
				continue
			}
			return i + 1
		}
		i++
	}
	return len(s)
}

func findBalancedDelimiterEnd(s string, start int, open, close byte) int {
	depth := 0
	i := start
	for i < len(s) {
		ch := s[i]
		if ch == '"' {
			i = scanDoubleQuotedEnd(s, i)
			continue
		}
		if ch == '\'' {
			i = scanSingleQuotedEnd(s, i)
			continue
		}
		if ch == '\\' && i+1 < len(s) {
			i += 2
			continue
		}
		if ch == open {
			depth++
		} else if ch == close {
			depth--
			if depth == 0 {
				return i + 1
			}
		}
		i++
	}
	return -1
}

func splitTopLevelCommandSegments(cmd string) []string {
	var segments []string
	start := 0
	n := len(cmd)
	for i := 0; i < n; {
		ch := cmd[i]
		if ch == '$' && i+1 < n && cmd[i+1] == '\'' {
			i = scanANSICQuotedEnd(cmd, i)
			continue
		}
		if ch == '"' {
			i = scanDoubleQuotedEnd(cmd, i)
			continue
		}
		if ch == '\'' {
			i = scanSingleQuotedEnd(cmd, i)
			continue
		}
		if ch == '\\' && i+1 < n {
			i += 2
			continue
		}
		if ch == '`' {
			end := i + 1
			for end < n && cmd[end] != '`' {
				if cmd[end] == '\\' && end+1 < n {
					end += 2
					continue
				}
				end++
			}
			if end < n {
				i = end + 1
				continue
			}
		}
		if ch == '(' {
			if closeEnd := findBalancedDelimiterEnd(cmd, i, '(', ')'); closeEnd != -1 {
				i = closeEnd
				continue
			}
			i++
			continue
		}
		if ch == '{' {
			if closeEnd := findBalancedDelimiterEnd(cmd, i, '{', '}'); closeEnd != -1 {
				i = closeEnd
				continue
			}
			i++
			continue
		}
		if ch == ';' || ch == '\n' || ch == '\r' {
			if seg := strings.TrimSpace(cmd[start:i]); seg != "" {
				segments = append(segments, seg)
			}
			if ch == '\r' && i+1 < n && cmd[i+1] == '\n' {
				i += 2
			} else {
				i++
			}
			start = i
			continue
		}
		if i+1 < n && ((ch == '&' && cmd[i+1] == '&') || (ch == '|' && cmd[i+1] == '|')) {
			if seg := strings.TrimSpace(cmd[start:i]); seg != "" {
				segments = append(segments, seg)
			}
			i += 2
			start = i
			continue
		}
		i++
	}
	if tail := strings.TrimSpace(cmd[start:]); tail != "" {
		segments = append(segments, tail)
	}
	return segments
}

func splitTopLevelPipeStages(cmd string) []string {
	var stages []string
	start := 0
	n := len(cmd)
	for i := 0; i < n; {
		ch := cmd[i]
		if ch == '$' && i+1 < n && cmd[i+1] == '\'' {
			i = scanANSICQuotedEnd(cmd, i)
			continue
		}
		if ch == '"' {
			i = scanDoubleQuotedEnd(cmd, i)
			continue
		}
		if ch == '\'' {
			i = scanSingleQuotedEnd(cmd, i)
			continue
		}
		if ch == '\\' && i+1 < n {
			i += 2
			continue
		}
		if ch == '`' {
			end := i + 1
			for end < n && cmd[end] != '`' {
				if cmd[end] == '\\' && end+1 < n {
					end += 2
					continue
				}
				end++
			}
			if end < n {
				i = end + 1
				continue
			}
		}
		if ch == '(' {
			if closeEnd := findBalancedDelimiterEnd(cmd, i, '(', ')'); closeEnd != -1 {
				i = closeEnd
				continue
			}
			i++
			continue
		}
		if ch == '{' {
			if closeEnd := findBalancedDelimiterEnd(cmd, i, '{', '}'); closeEnd != -1 {
				i = closeEnd
				continue
			}
			i++
			continue
		}
		if ch == '|' {
			if i+1 < n && cmd[i+1] == '|' {
				i += 2
				continue
			}
			if stage := strings.TrimSpace(cmd[start:i]); stage != "" {
				stages = append(stages, stage)
			}
			if i+1 < n && cmd[i+1] == '&' {
				i += 2
			} else {
				i++
			}
			start = i
			continue
		}
		i++
	}
	if tail := strings.TrimSpace(cmd[start:]); tail != "" {
		stages = append(stages, tail)
	}
	return stages
}

func unquoteShellScriptArg(raw string) string {
	s := strings.TrimSpace(raw)
	if len(s) < 2 {
		return s
	}
	if s[0] == '$' && s[1] == '\'' {
		if decoded, end, ok := decodeANSICQuoted(s, 0); ok && end == len(s) {
			return decoded
		}
	}
	if s[0] == '\'' && s[len(s)-1] == '\'' && scanSingleQuotedEnd(s, 0) == len(s) {
		return strings.ReplaceAll(s[1:len(s)-1], "''", "'")
	}
	if s[0] == '"' && s[len(s)-1] == '"' && scanDoubleQuotedEnd(s, 0) == len(s) {
		inner := s[1 : len(s)-1]
		var b strings.Builder
		b.Grow(len(inner))
		for i := 0; i < len(inner); i++ {
			ch := inner[i]
			if ch == '\\' && i+1 < len(inner) {
				next := inner[i+1]
				if next == '\n' {
					i++
					continue
				}
				if next == '"' || next == '\\' || next == '$' || next == '`' {
					b.WriteByte(next)
					i++
					continue
				}
			}
			if ch == '`' && i+1 < len(inner) && (inner[i+1] == '"' || inner[i+1] == '`' || inner[i+1] == '$') {
				b.WriteByte(inner[i+1])
				i++
				continue
			}
			if ch == '"' && i+1 < len(inner) && inner[i+1] == '"' {
				b.WriteByte('"')
				i++
				continue
			}
			b.WriteByte(ch)
		}
		return b.String()
	}
	return s
}

func classifyBraceBlockStart(cmd string, idx int) string {
	if idx < 0 || idx >= len(cmd) || cmd[idx] != '{' {
		return ""
	}
	if idx > 0 && cmd[idx-1] == '@' {
		if idx == 1 {
			return "hashtable"
		}
		prev := cmd[idx-2]
		isIdent := (prev >= 'a' && prev <= 'z') || (prev >= 'A' && prev <= 'Z') || (prev >= '0' && prev <= '9') || prev == '_'
		if !isIdent {
			return "hashtable"
		}
		return ""
	}
	if idx > 0 && cmd[idx-1] == '$' {
		return ""
	}
	if idx == 0 {
		return "scriptblock"
	}
	prev := cmd[idx-1]
	switch prev {
	case ' ', '\t', '\r', '\n', '|', ';', '&', '(', '{', '=', ',', ':', ')', '?', '%':
		return "scriptblock"
	case '.':
		if idx == 1 {
			return "scriptblock"
		}
		p2 := cmd[idx-2]
		if p2 == ' ' || p2 == '\t' || p2 == '\r' || p2 == '\n' || p2 == ';' || p2 == '|' || p2 == '&' || p2 == '(' || p2 == '{' {
			return "scriptblock"
		}
	}
	return ""
}

func parsePowerShellHashtableEntries(inner string) ([]string, bool) {
	if strings.TrimSpace(inner) == "" {
		return nil, true
	}
	rawEntries := splitTopLevelCommandSegments(inner)
	var values []string
	for _, rawEntry := range rawEntries {
		entry := strings.TrimSpace(rawEntry)
		if entry == "" || strings.HasPrefix(entry, "#") {
			continue
		}
		eqIdx := -1
		keyWasQuoted := false
		keyRaw := ""
		switch entry[0] {
		case '\'':
			endQ := scanSingleQuotedEnd(entry, 0)
			if endQ <= 1 || entry[endQ-1] != '\'' {
				return nil, false
			}
			keyWasQuoted = true
			keyRaw = entry[1 : endQ-1]
			rest := entry[endQ:]
			loc := psHashEqRE.FindStringIndex(rest)
			if loc == nil || (loc[1] < len(rest) && rest[loc[1]] == '=') {
				return nil, false
			}
			eqIdx = endQ + loc[1]
		case '"':
			endQ := scanDoubleQuotedEnd(entry, 0)
			if endQ <= 1 || entry[endQ-1] != '"' {
				return nil, false
			}
			keyWasQuoted = true
			keyRaw = entry[1 : endQ-1]
			rest := entry[endQ:]
			loc := psHashEqRE.FindStringIndex(rest)
			if loc == nil || (loc[1] < len(rest) && rest[loc[1]] == '=') {
				return nil, false
			}
			eqIdx = endQ + loc[1]
		default:
			m := psHashBareKeyRE.FindStringSubmatchIndex(entry)
			if m == nil || (m[1] < len(entry) && entry[m[1]] == '=') {
				return nil, false
			}
			keyRaw = entry[m[2]:m[3]]
			eqIdx = m[1]
		}
		rhs := strings.TrimSpace(entry[eqIdx:])
		if rhs == "" {
			return nil, false
		}
		if !keyWasQuoted &&
			psHashDumpVerbRE.MatchString(keyRaw) &&
			!psHashValLeadRE.MatchString(rhs) &&
			!psHashKwLeadRE.MatchString(rhs) &&
			!psHashCmdletLeadRE.MatchString(rhs) {
			return nil, false
		}
		values = append(values, rhs)
	}
	return values, true
}

func extractNestedShellCommands(seg string) []nestedShellCmd {
	var nested []nestedShellCmd
	pushNested := func(inner string, ctx shellDumpContext, envDirs []string) {
		trimmed := strings.TrimSpace(inner)
		if trimmed != "" && trimmed != seg {
			nested = append(nested, nestedShellCmd{command: trimmed, ctx: ctx, envDirs: envDirs})
		}
	}

	if m := cmdExeSlashCRE.FindStringSubmatch(seg); m != nil {
		pushNested(unquoteShellScriptArg(m[1]), shellDumpContext{}, nil)
	}

	leadSeg := seg
	var leadEnvDirs []string
	if res, ok := scanShellCommandPrefixes(seg); len(res.splitCmds) > 0 {
		for _, sc := range res.splitCmds {
			pushNested(sc, shellDumpContext{}, res.envDirs)
		}
	} else if ok && res.cmdStart > 0 && res.cmdStart < len(seg) {
		leadSeg = seg[res.cmdStart:]
		leadEnvDirs = res.envDirs
	}
	_, firstUnq, firstStart, firstEnd := nextShellWord(leadSeg, 0)
	shellName := ""
	if firstStart != firstEnd {
		cand := normalizeShellVerbToken(firstUnq)
		switch cand {
		case "powershell", "pwsh", "bash", "sh", "zsh", "dash", "ksh":
			shellName = cand
		}
	}
	if shellName != "" {
		isPs := shellName == "powershell" || shellName == "pwsh"
		psValFlags := map[string]bool{
			"-executionpolicy": true, "-ep": true, "-windowstyle": true, "-w": true,
			"-outputformat": true, "-of": true, "-inputformat": true, "-if": true,
		}
		readShellTok := func(p int) (string, int, int) {
			for p < len(leadSeg) && isShellWS(leadSeg[p]) {
				p++
			}
			ts := p
			for p < len(leadSeg) && !isShellWS(leadSeg[p]) {
				if leadSeg[p] == '$' && p+1 < len(leadSeg) && leadSeg[p+1] == '\'' {
					p = scanANSICQuotedEnd(leadSeg, p)
				} else if leadSeg[p] == '"' {
					p = scanDoubleQuotedEnd(leadSeg, p)
				} else if leadSeg[p] == '\'' {
					p = scanSingleQuotedEnd(leadSeg, p)
				} else if leadSeg[p] == '\\' && p+1 < len(leadSeg) {
					p += 2
				} else {
					p++
				}
			}
			return leadSeg[ts:p], ts, p
		}
		pos := firstEnd
		for pos < len(leadSeg) {
			tok, tokStart, tokEnd := readShellTok(pos)
			if tokStart == tokEnd {
				break
			}
			pos = tokEnd
			lowerTok := strings.ToLower(tok)
			if isPs {
				if lowerTok == "-command" || lowerTok == "-c" {
					pushNested(unquoteShellScriptArg(leadSeg[pos:]), shellDumpContext{}, leadEnvDirs)
					break
				}
				if psValFlags[lowerTok] {
					_, _, pos = readShellTok(pos)
					continue
				}
				if !strings.HasPrefix(tok, "-") {
					break
				}
				continue
			}
			if tok == "--" {
				break
			}
			if strings.HasPrefix(tok, "--") {
				if tok == "--rcfile" || tok == "--init-file" {
					_, _, pos = readShellTok(pos)
				}
				continue
			}
			if len(tok) > 1 && (tok[0] == '-' || tok[0] == '+') {
				sawC := false
				for j := 1; j < len(tok); j++ {
					if tok[j] == 'o' || tok[j] == 'O' {
						if j+1 == len(tok) {
							_, _, pos = readShellTok(pos)
						}
						break
					}
					if tok[0] == '-' && tok[j] == 'c' {
						sawC = true
					}
				}
				if sawC {
					if nextTok, _, nextEnd := readShellTok(pos); nextTok == "--" {
						pos = nextEnd
					}
					rest := strings.TrimSpace(leadSeg[pos:])
					script := unquoteShellScriptArg(rest)
					if len(rest) > 0 && (rest[0] == '\'' || rest[0] == '"' || (len(rest) > 1 && rest[0] == '$' && rest[1] == '\'')) {
						if _, unq, ws, we := nextShellWord(rest, 0); ws != we {
							script = unq
						}
					}
					pushNested(script, shellDumpContext{}, leadEnvDirs)
					break
				}
				continue
			}
			break
		}
	}

	n := len(seg)
	for i := 0; i < n; {
		ch := seg[i]
		if ch == '$' && i+1 < n && seg[i+1] == '\'' {
			i = scanANSICQuotedEnd(seg, i)
			continue
		}
		if ch == '\'' {
			i = scanSingleQuotedEnd(seg, i)
			continue
		}
		if ch == '"' {
			closeIdx := scanDoubleQuotedEnd(seg, i)
			innerEnd := closeIdx
			if closeIdx > i+1 && seg[closeIdx-1] == '"' {
				innerEnd = closeIdx - 1
			}
			for j := i + 1; j < innerEnd; {
				if seg[j] == '\\' && j+1 < innerEnd {
					j += 2
					continue
				}
				if seg[j] == '$' && j+1 < innerEnd && seg[j+1] == '(' {
					if closeParen := findBalancedDelimiterEnd(seg, j+1, '(', ')'); closeParen != -1 && closeParen <= innerEnd {
						pushNested(seg[j+2:closeParen-1], shellDumpContext{}, nil)
						j = closeParen
						continue
					}
				}
				if seg[j] == '`' {
					endTick := j + 1
					for endTick < innerEnd && seg[endTick] != '`' {
						if seg[endTick] == '\\' && endTick+1 < innerEnd {
							endTick += 2
							continue
						}
						endTick++
					}
					if endTick < innerEnd {
						pushNested(seg[j+1:endTick], shellDumpContext{}, nil)
						j = endTick + 1
						continue
					}
				}
				j++
			}
			i = closeIdx
			continue
		}
		if ch == '$' && i+1 < n && seg[i+1] == '(' {
			if closeParen := findBalancedDelimiterEnd(seg, i+1, '(', ')'); closeParen != -1 {
				pushNested(seg[i+2:closeParen-1], shellDumpContext{}, nil)
				i = closeParen
				continue
			}
		}
		if ch == '`' {
			endTick := i + 1
			for endTick < n && seg[endTick] != '`' {
				if seg[endTick] == '\\' && endTick+1 < n {
					endTick += 2
					continue
				}
				endTick++
			}
			if endTick < n {
				pushNested(seg[i+1:endTick], shellDumpContext{}, nil)
				i = endTick + 1
				continue
			}
		}
		if ch == '{' {
			if braceKind := classifyBraceBlockStart(seg, i); braceKind != "" {
				if closeBrace := findBalancedDelimiterEnd(seg, i, '{', '}'); closeBrace != -1 {
					inner := strings.TrimSpace(seg[i+1 : closeBrace-1])
					if inner != "" {
						beforeBrace := seg[:i]
						if braceKind == "hashtable" {
							beforeBrace = seg[:i-1]
						}
						afterBrace := seg[closeBrace:]
						isScalarOutput := scalarOutputAfterRE.MatchString(afterBrace)
						isOuterLimitedPipe := outerLimitedPipeAfterRE.MatchString(afterBrace)
						isCapturedExpr := isScalarOutput || isOuterLimitedPipe || psBraceCaptureRE.MatchString(beforeBrace)
						braceCtx := shellDumpContext{
							isScalarOutput:     isScalarOutput,
							isOuterLimitedPipe: isOuterLimitedPipe,
							isCapturedExpr:     isCapturedExpr,
						}
						if braceKind == "hashtable" {
							if values, valid := parsePowerShellHashtableEntries(inner); valid {
								for _, rhs := range values {
									pushNested(rhs, braceCtx, nil)
								}
							} else {
								pushNested(inner, braceCtx, nil)
							}
						} else {
							pushNested(inner, braceCtx, nil)
						}
					}
					i = closeBrace
					continue
				}
			}
		}
		if ch == '(' {
			if closeParen := findBalancedDelimiterEnd(seg, i, '(', ')'); closeParen != -1 {
				inner := strings.TrimSpace(seg[i+1 : closeParen-1])
				if inner != "" {
					beforeParen := seg[:i]
					afterParen := seg[closeParen:]
					isScalarOutput := scalarOutputAfterRE.MatchString(afterParen)
					isOuterLimitedPipe := outerLimitedPipeAfterRE.MatchString(afterParen)
					isCapturedExpr := isScalarOutput ||
						isOuterLimitedPipe ||
						psParenCaptureRE.MatchString(beforeParen) ||
						psMethodCallBeforeRE.MatchString(beforeParen) ||
						psMethodOrOpAfterRE.MatchString(afterParen)
					pushNested(inner, shellDumpContext{
						isScalarOutput:     isScalarOutput,
						isOuterLimitedPipe: isOuterLimitedPipe,
						isCapturedExpr:     isCapturedExpr,
					}, nil)
				}
				i = closeParen
				continue
			}
		}
		i++
	}

	return nested
}

func detectSensitiveResolved(absPath string) (bool, string) {
	if sens, reason := security.DetectSensitiveFile(absPath); sens {
		return true, reason
	}
	if realPath, err := filepath.EvalSymlinks(absPath); err == nil && realPath != absPath {
		if sens, reason := security.DetectSensitiveFile(realPath); sens {
			return true, reason
		}
	}
	return false, ""
}

func isAgentInstructionFile(filePath, absPath string) bool {
	raw := absPath
	if raw == "" {
		raw = filePath
	}
	lower := strings.ToLower(strings.ReplaceAll(raw, "\\", "/"))
	base := strings.ToLower(filepath.Base(lower))
	switch base {
	case "skill.md", "agents.md", "gemini.md", "claude.md":
		return true
	}
	return strings.Contains(lower, "/.gemini/antigravity/builtin/") ||
		strings.Contains(lower, "/.gemini/config/skills/") ||
		strings.Contains(lower, "/.gemini/config/rules/") ||
		strings.Contains(lower, "/.gemini/config/agents/") ||
		strings.Contains(lower, "/.gemini/antigravity-cli/skills/") ||
		strings.Contains(lower, "/.gemini/skills/") ||
		strings.Contains(lower, "/.agents/skills/") ||
		strings.Contains(lower, "/.agents/rules/") ||
		strings.Contains(lower, "/.agents/agents/") ||
		agentPluginInstRE.MatchString(lower) ||
		legacyAgentInstRE.MatchString(lower)
}

func stripQuotedLiterals(cmd string) string {
	var b strings.Builder
	b.Grow(len(cmd))
	for i := 0; i < len(cmd); {
		ch := cmd[i]
		if ch == '$' && i+1 < len(cmd) && cmd[i+1] == '\'' {
			b.WriteString(`""`)
			i = scanANSICQuotedEnd(cmd, i)
			continue
		}
		if ch == '"' || ch == '\'' {
			b.WriteString(`""`)
			i++
			inBT := false
			for i < len(cmd) {
				if ch == '"' && cmd[i] == '\\' && i+1 < len(cmd) {
					i += 2
					continue
				}
				if ch == '"' && cmd[i] == '`' {
					if inBT {
						inBT = false
						i++
						continue
					}
					if hasClosingBacktick(cmd, i+1, len(cmd)) {
						inBT = true
						i++
						continue
					}
					if i+1 < len(cmd) {
						i += 2
						continue
					}
				}
				if cmd[i] == ch && !inBT {
					i++
					break
				}
				i++
			}
			continue
		}
		b.WriteByte(ch)
		i++
	}
	return b.String()
}

func extractFileDumpTargets(cmdAfterVerb, verb string) []string {
	var targets []string
	lowerVerb := strings.ToLower(verb)
	n := len(cmdAfterVerb)
	i := 0
	afterDoubleDash := false
	skipMode := ""

	isSpace := func(b byte) bool {
		return b == ' ' || b == '\t' || b == '\r' || b == '\n'
	}
	isDelim := func(b byte) bool {
		return b == ';' || b == '|' || b == '&' || b == '<' || b == '>'
	}
	skipToken := func() {
		for i < n && isSpace(cmdAfterVerb[i]) {
			i++
		}
		for i < n && !isSpace(cmdAfterVerb[i]) && !isDelim(cmdAfterVerb[i]) {
			c := cmdAfterVerb[i]
			if c == '"' || c == '\'' {
				q := c
				i++
				for i < n && cmdAfterVerb[i] != q {
					i++
				}
				if i < n && cmdAfterVerb[i] == q {
					i++
				}
			} else if c == '\\' && i+1 < n {
				i += 2
			} else {
				i++
			}
		}
	}

	psPathFlags := map[string]bool{"-path": true, "-literalpath": true, "-lp": true, "-pspath": true}
	psCommonValueFlags := map[string]bool{
		"-encoding": true, "-delimiter": true, "-readcount": true, "-filter": true,
		"-include": true, "-exclude": true, "-erroraction": true, "-warningaction": true,
		"-informationaction": true, "-progressaction": true, "-errorvariable": true,
		"-warningvariable": true, "-informationvariable": true, "-outvariable": true,
		"-outbuffer": true, "-pipelinevariable": true, "-totalcount": true,
		"-head": true, "-first": true, "-tail": true, "-last": true,
	}
	psShortValueFlags := map[string]bool{
		"-ea": true, "-wa": true, "-infa": true, "-proga": true,
		"-ev": true, "-wv": true, "-iv": true, "-ov": true, "-ob": true, "-pv": true,
	}
	psActionShortFlags := map[string]bool{"-ea": true, "-wa": true, "-infa": true, "-proga": true}

	for i < n {
		for i < n && isSpace(cmdAfterVerb[i]) {
			i++
		}
		if i >= n || cmdAfterVerb[i] == ';' || cmdAfterVerb[i] == '|' || cmdAfterVerb[i] == '&' {
			break
		}

		redirPos := i
		if (cmdAfterVerb[i] == '0' || cmdAfterVerb[i] == '1') && i+1 < n && (cmdAfterVerb[i+1] == '<' || cmdAfterVerb[i+1] == '>') {
			redirPos = i + 1
		}
		if cmdAfterVerb[redirPos] == '>' {
			i = redirPos + 1
			if i < n && cmdAfterVerb[i] == '>' {
				i++
			}
			skipToken()
			continue
		}
		if cmdAfterVerb[redirPos] == '<' {
			if redirPos+1 < n && cmdAfterVerb[redirPos+1] == '<' {
				i = redirPos + 2
				if i < n && (cmdAfterVerb[i] == '-' || cmdAfterVerb[i] == '<') {
					i++
				}
				skipToken()
				continue
			}
			i = redirPos + 1
			for i < n && isSpace(cmdAfterVerb[i]) {
				i++
			}
			if i >= n || isDelim(cmdAfterVerb[i]) {
				continue
			}
		}

		var tok strings.Builder
		wasQuoted := false
		startedWithQuote := i < n && (cmdAfterVerb[i] == '"' || cmdAfterVerb[i] == '\'')
		for i < n && !isSpace(cmdAfterVerb[i]) && !isDelim(cmdAfterVerb[i]) {
			ch := cmdAfterVerb[i]
			if ch == '"' || ch == '\'' {
				wasQuoted = true
				q := ch
				i++
				for i < n && cmdAfterVerb[i] != q {
					tok.WriteByte(cmdAfterVerb[i])
					i++
				}
				if i < n && cmdAfterVerb[i] == q {
					i++
				}
			} else {
				tok.WriteByte(ch)
				i++
			}
		}

		t := tok.String()
		if skipMode != "" {
			if skipMode == "action-only" {
				skipMode = ""
				if (t != "" || wasQuoted) && psActionPrefRE.MatchString(t) {
					continue
				}
			} else if t != "" || wasQuoted {
				skipMode = ""
				continue
			}
		}
		if t == "" {
			continue
		}
		if !afterDoubleDash && !startedWithQuote {
			if t == "--" {
				afterDoubleDash = true
				continue
			}
			if strings.HasPrefix(t, "-") {
				lowerTok := strings.ToLower(t)
				if colonIdx := strings.IndexByte(lowerTok, ':'); colonIdx > 1 {
					flagName := lowerTok[:colonIdx]
					inlineVal := t[colonIdx+1:]
					if psPathFlags[flagName] && inlineVal != "" {
						targets = append(targets, inlineVal)
					}
					continue
				}
				if psPathFlags[lowerTok] {
					continue
				}
				if psCommonValueFlags[lowerTok] {
					skipMode = "value"
					continue
				}
				if psShortValueFlags[lowerTok] {
					if lowerVerb == "cat" {
						if psActionShortFlags[lowerTok] {
							skipMode = "action-only"
						}
						continue
					}
					skipMode = "value"
					continue
				}
				continue
			}
		}
		targets = append(targets, t)
	}
	return targets
}

type readCtx struct {
	rt         *Runtime
	call       Call
	db         *store.DB
	abs        pathutil.Abs
	relPosix   string
	info       os.FileInfo
	startLine  int
	endLine    int
	hasRange   bool
	isViewFile bool
	isClaude   bool
	nowMs      int64
}

func handleReadSlow(rt *Runtime, c Call, db *store.DB) PreToolVerdict {
	rawPath := firstNonEmptyStr(c.Tool.Args, "Path", "path", "file_path", "filePath", "AbsolutePath", "absolutePath")
	cleaned := cleanHookPath(rawPath)
	if cleaned == "" {
		return Allow()
	}
	abs, err := pathutil.Resolve(c.CwdRaw, cleaned)
	if err != nil {
		return Allow()
	}

	relPosix := filepath.ToSlash(string(abs))
	if c.Cwd != "" {
		if rel, err := filepath.Rel(string(c.Cwd), string(abs)); err == nil && !strings.HasPrefix(rel, "..") {
			relPosix = filepath.ToSlash(rel)
		}
	}

	guard := strings.ToLower(strings.TrimSpace(rt.Config.SensitiveFileGuard))
	if guard == "warn" || guard == "deny" {
		if sens, reason := detectSensitiveResolved(string(abs)); sens {
			if guard == "deny" {
				return Deny(fmt.Sprintf("Sensitive file guard blocked read of %s (%s).", filepath.Base(string(abs)), reason))
			}
			confirmKey := store.KeySensitiveReadConfirm(string(c.ID.Session), abs)
			if prev, ok, _ := store.GetMeta(db.Q, confirmKey); !ok || rt.Now()-prev.Ts > defaultConfirmTTLMs {
				_ = store.SetMeta(db.Q, confirmKey, store.Timed[int]{V: 1, Ts: rt.Now()})
				return Deny(fmt.Sprintf("Sensitive file guard warning for %s (%s). Re-run the exact same read to confirm.", filepath.Base(string(abs)), reason))
			}
		}
	}

	info, err := os.Stat(string(abs))
	if err != nil || info.IsDir() {
		return Allow()
	}
	if isBenignZeroSQLiteRead(abs) {
		return Allow()
	}

	startLine, hasStart := firstIntVal(c.Tool.Args, "StartLine", "startLine")
	endLine, hasEnd := firstIntVal(c.Tool.Args, "EndLine", "endLine")
	if startLine < 1 {
		startLine = 1
	}
	if !hasEnd || endLine <= 0 {
		endLine = -1
	}

	rc := readCtx{
		rt:         rt,
		call:       c,
		db:         db,
		abs:        abs,
		relPosix:   relPosix,
		info:       info,
		startLine:  startLine,
		endLine:    endLine,
		hasRange:   hasStart || hasEnd,
		isViewFile: c.Tool.Name == "view_file",
		isClaude:   c.Dialect == ClaudeCode,
		nowMs:      rt.Now(),
	}

	checks := []func(readCtx) (PreToolVerdict, bool){
		checkReadDedup,
		checkDiffRead,
		checkReadSizeGuard,
	}
	for _, fn := range checks {
		if v, stop := fn(rc); stop {
			return v
		}
	}

	recordAllowedRead(rc)
	return Allow()
}

func checkReadDedup(rc readCtx) (PreToolVerdict, bool) {
	if !rc.rt.Config.ReadDedup {
		return PreToolVerdict{}, false
	}
	if rc.rt.Config.ReadDedupMinBytes > 0 && rc.info.Size() < int64(rc.rt.Config.ReadDedupMinBytes) {
		return PreToolVerdict{}, false
	}
	rk := store.ReadKey{
		SessionID: rc.call.ID.Session,
		FilePath:  rc.abs,
		StartLine: rc.startLine,
		EndLine:   rc.endLine,
		MtimeMs:   float64(rc.info.ModTime().UnixMilli()),
		FileSize:  rc.info.Size(),
	}
	win := store.DedupWindow{
		MaxAgeMs:   defaultDiffReadMaxAgeMs,
		MaxStepGap: rc.rt.Config.ReadDedupMaxSteps,
		MaxTurnGap: int64(rc.rt.Config.ReadDedupMaxTurns),
	}
	if rc.call.Turn.HasStepIdx {
		s := rc.call.Turn.StepIdx
		win.CurrentStepIdx = &s
	}
	hit, err := rc.db.FindDuplicateRead(rk, win)
	if err != nil || hit == nil {
		return PreToolVerdict{}, false
	}
	if hit.BypassArmed {
		return PreToolVerdict{}, false
	}
	_ = rc.db.ArmReadBypass(rk)
	return Deny(fmt.Sprintf("Duplicate read blocked for %s (lines %d..%d unchanged in context). Re-run the exact same read to bypass.", rc.relPosix, rc.startLine, rc.endLine)), true
}

func checkDiffRead(rc readCtx) (PreToolVerdict, bool) {
	if !rc.rt.Config.DiffRead {
		return PreToolVerdict{}, false
	}
	rk := store.ReadKey{
		SessionID: rc.call.ID.Session,
		FilePath:  rc.abs,
		StartLine: rc.startLine,
		EndLine:   rc.endLine,
	}
	maxAge := int64(rc.rt.Config.DiffReadMaxAgeMs)
	if maxAge <= 0 {
		maxAge = defaultDiffReadMaxAgeMs
	}
	snap, err := rc.db.GetSnapshot(rk, maxAge)
	if err != nil || snap == nil {
		return PreToolVerdict{}, false
	}
	if snap.MtimeMs == float64(rc.info.ModTime().UnixMilli()) && snap.FileSize == rc.info.Size() {
		return PreToolVerdict{}, false
	}
	data, err := os.ReadFile(string(rc.abs))
	if err != nil {
		return PreToolVerdict{}, false
	}
	curr := string(data)
	sum := sha256.Sum256(data)
	currSHA := hex.EncodeToString(sum[:])
	if currSHA == snap.SHA256 {
		return PreToolVerdict{}, false
	}
	diff := textdiff.Unified(snap.Content, curr, 1, 3)
	if diff == "" {
		return PreToolVerdict{}, false
	}
	maxBytes := rc.rt.Config.MaxReadBytes
	if maxBytes <= 0 {
		maxBytes = defaultSourceMaxBytes
	}
	if len(diff) >= maxBytes || len(diff) >= len(curr) {
		return PreToolVerdict{}, false
	}
	_, _ = rc.db.PutSnapshot(store.FileSnapshot{
		SessionID: rc.call.ID.Session,
		FilePath:  rc.abs,
		StartLine: rc.startLine,
		EndLine:   rc.endLine,
		SHA256:    currSHA,
		MtimeMs:   float64(rc.info.ModTime().UnixMilli()),
		FileSize:  rc.info.Size(),
		RawBytes:  len(data),
		Content:   curr,
		UpdatedTs: rc.nowMs,
	})
	return Deny(fmt.Sprintf("File %s changed since last read (compact unified diff):\n%s", rc.relPosix, diff)), true
}

func checkReadSizeGuard(rc readCtx) (PreToolVerdict, bool) {
	if isExemptRead(rc.rt.Config.ExemptPaths, rc.rt.Config.ExemptExtensions, rc.relPosix) {
		return PreToolVerdict{}, false
	}
	if rc.hasRange && rc.endLine > 0 {
		return PreToolVerdict{}, false
	}

	limit := readTierLimit(rc)
	if rc.info.Size() <= int64(limit) {
		return PreToolVerdict{}, false
	}

	data, err := os.ReadFile(string(rc.abs))
	if err != nil {
		return PreToolVerdict{}, false
	}
	lines := strings.Split(string(data), "\n")
	lineCount := len(lines)

	if rc.rt.Config.ReadGuardHeadOverwrite {
		headEnd := estimateHeadEndLine(lines, limit)
		return RewriteReadRange(1, headEnd, rc.isViewFile, rc.isClaude), true
	}

	outlineBudget := rc.rt.Config.InlineOutlineMaxBytes
	if outlineBudget <= 0 {
		outlineBudget = 2048
	}
	syms := outline.Symbols(rc.relPosix, data, 2)
	rendered := outline.Render(rc.relPosix, lineCount, syms, utf8cap.Budget(outlineBudget))
	headEnd := estimateHeadEndLine(lines, limit)

	msg := fmt.Sprintf(
		"Read size guard: %s is %d bytes (%d lines), exceeding %d byte tier limit. Read a bounded range (e.g. StartLine=1, EndLine=%d) or use read_slices.\n%s",
		rc.relPosix, rc.info.Size(), lineCount, limit, headEnd, rendered,
	)
	return Deny(msg), true
}

func readTierLimit(rc readCtx) int {
	ext := strings.ToLower(filepath.Ext(string(rc.abs)))
	base := strings.ToLower(filepath.Base(string(rc.abs)))

	if ext == ".patch" || ext == ".diff" {
		if rc.rt.Config.ReviewMaxReadBytes > 0 {
			return rc.rt.Config.ReviewMaxReadBytes
		}
		return defaultPatchMaxBytes
	}
	if ext == ".log" || ext == ".lock" || base == "package-lock.json" || base == "pnpm-lock.yaml" || base == "yarn.lock" {
		if rc.rt.Config.NoiseMaxReadBytes > 0 {
			return rc.rt.Config.NoiseMaxReadBytes
		}
		return defaultNoiseMaxBytes
	}
	if strings.Contains(strings.ToLower(rc.relPosix), "terminal") || strings.HasSuffix(base, ".out") {
		if rc.rt.Config.ShellDumpMaxBytes > 0 {
			return rc.rt.Config.ShellDumpMaxBytes
		}
		return defaultShellDumpMaxBytes
	}
	if rc.rt.Config.MaxReadBytes > 0 {
		return rc.rt.Config.MaxReadBytes
	}
	return defaultSourceMaxBytes
}

func estimateHeadEndLine(lines []string, byteBudget int) int {
	total := 0
	for i, l := range lines {
		total += len(l) + 1
		if total > byteBudget {
			if i == 0 {
				return 1
			}
			return i
		}
	}
	if len(lines) == 0 {
		return 1
	}
	return len(lines)
}

func isExemptRead(exemptPaths, exemptExts []string, relPosix string) bool {
	ext := strings.ToLower(filepath.Ext(relPosix))
	for _, e := range exemptExts {
		ne := strings.ToLower(strings.TrimSpace(e))
		if ne != "" && !strings.HasPrefix(ne, ".") {
			ne = "." + ne
		}
		if ext != "" && ext == ne {
			return true
		}
	}
	for _, pat := range exemptPaths {
		if ignore.GlobMatch(pat, relPosix) {
			return true
		}
	}
	return false
}

func recordAllowedRead(rc readCtx) {
	mtimeMs := float64(rc.info.ModTime().UnixMilli())
	if rc.isClaude && rc.call.Tool.ToolUseID != "" {
		var endPtr *int
		if rc.endLine > 0 {
			v := rc.endLine
			endPtr = &v
		}
		_ = store.StageClaudeRead(rc.db.Q, rc.call.ID.Session, rc.call.Tool.ToolUseID, store.PendingRead{
			Ts:         rc.nowMs,
			TrackDedup: rc.rt.Config.ReadDedup,
			Offset:     rc.startLine,
			Read: store.PendingRange{
				SessionID: string(rc.call.ID.Session),
				FilePath:  string(rc.abs),
				StartLine: rc.startLine,
				EndLine:   endPtr,
				MtimeMs:   mtimeMs,
				FileSize:  rc.info.Size(),
				ByteEst:   rc.info.Size(),
			},
		})
		return
	}

	if rc.rt.Config.ReadDedup {
		_ = rc.db.RecordRead(store.FileRead{
			SessionID: rc.call.ID.Session,
			FilePath:  string(rc.abs),
			StartLine: rc.startLine,
			EndLine:   rc.endLine,
			MtimeMs:   mtimeMs,
			FileSize:  rc.info.Size(),
			ByteEst:   rc.info.Size(),
			ReadTs:    rc.nowMs,
		})
	}
	if rc.rt.Config.DiffRead && rc.info.Size() <= 512*1024 {
		if data, err := os.ReadFile(string(rc.abs)); err == nil {
			sum := sha256.Sum256(data)
			_, _ = rc.db.PutSnapshot(store.FileSnapshot{
				SessionID: rc.call.ID.Session,
				FilePath:  rc.abs,
				StartLine: rc.startLine,
				EndLine:   rc.endLine,
				SHA256:    hex.EncodeToString(sum[:]),
				MtimeMs:   mtimeMs,
				FileSize:  rc.info.Size(),
				RawBytes:  len(data),
				Content:   string(data),
				UpdatedTs: rc.nowMs,
			})
		}
	}
}

func hasPageRange(args map[string]any) bool {
	for _, k := range []string{"StartPage", "EndPage", "startPage", "endPage"} {
		if v, ok := args[k]; ok && v != nil && fmt.Sprint(v) != "" {
			return true
		}
	}
	return false
}

func isBenignZeroSQLiteRead(abs pathutil.Abs) bool {
	p := string(abs)
	base := strings.ToLower(filepath.Base(p))
	if base == "skill.md" || base == "agents.md" {
		return true
	}
	slash := strings.ToLower(filepath.ToSlash(p))
	if strings.Contains(slash, "/.agents/skills/") || strings.Contains(slash, "/attachments/") {
		return true
	}
	f, err := os.Open(p)
	if err != nil {
		return true
	}
	defer func() { _ = f.Close() }()
	var head [512]byte
	n, _ := f.Read(head[:])
	return n > 0 && ignore.LikelyBinary(head[:n])
}
