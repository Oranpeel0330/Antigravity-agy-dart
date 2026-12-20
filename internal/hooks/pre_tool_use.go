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
					return Done(Deny(fmt.Sprintf("Sensitive file guard blocked read of %s (%s).", filepath.Base(string(abs)), reason)))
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
	fileDumpVerbNameRE      = regexp.MustCompile(`(?i)^(cat|type|get-content|gc)(?:\.exe)?$`)
	envAssignRE             = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)
	posixShortCFlagRE       = regexp.MustCompile(`^-[A-Za-z]*c[A-Za-z]*$`)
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
	shellLeadRE             = regexp.MustCompile(`(?i)^(?:(?:"[^"]+"|'[^']+'|\S+)[\\/])?(powershell|pwsh|bash|sh|zsh|dash)(?:\.exe)?["']?\s`)
	agentPluginInstRE       = regexp.MustCompile(`(?:^|/)(?:\.gemini/config|\.agents)/plugins/[^/]+/(?:skills|rules|agents)/`)
	legacyAgentInstRE       = regexp.MustCompile(`(?:^|/)\.agent/(?:skills|rules|agents)/`)
)

const maxShellDumpInspectDepth = 6

type shellDumpContext struct {
	isScalarOutput         bool
	isOuterLimitedPipe     bool
	isCapturedExpr         bool
	hasOuterSummaryLimiter bool
}

type nestedShellCmd struct {
	command string
	ctx     shellDumpContext
	chdirs  []string
}

func resolveChdirs(rt *Runtime, baseCwd string, chdirs []string) string {
	active := baseCwd
	for _, rawDir := range chdirs {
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
		cwds, budgetExceeded := fallbackCwds(rt, cwdRaw, cwdRaw, true, cmd)
		for _, candCwd := range cwds {
			if res := checkFailClosedSensitiveFallback(rt, candCwd, sessionID, confirmScope, "wrapper recursion depth limit", db, cmd); res.blocked || res.needDBForWarn {
				return res
			}
		}
		if budgetExceeded {
			return checkFallbackBudgetVerdict(rt, sessionID, confirmScope, "wrapper recursion depth limit", db)
		}
		return shellDumpResult{}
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

		if res := inspectSingleShellDumpSegment(rt, activeCwd, sessionID, confirmScope, seg, segCtx, db); res.blocked || res.needDBForWarn {
			return res
		}

		for _, nestedItem := range extractNestedShellCommands(seg) {
			mergedCtx := shellDumpContext{
				isScalarOutput:         nestedItem.ctx.isScalarOutput || segCtx.isScalarOutput,
				isOuterLimitedPipe:     nestedItem.ctx.isOuterLimitedPipe || segCtx.isOuterLimitedPipe,
				isCapturedExpr:         nestedItem.ctx.isCapturedExpr || segCtx.isCapturedExpr,
				hasOuterSummaryLimiter: segCtx.hasOuterSummaryLimiter || nestedItem.ctx.isOuterLimitedPipe,
			}
			nestedCwd := resolveChdirs(rt, activeCwd, nestedItem.chdirs)
			if res := inspectShellDumpRecursive(rt, nestedCwd, sessionID, confirmScope, nestedItem.command, depth+1, mergedCtx, db); res.blocked || res.needDBForWarn {
				return res
			}
		}

		for _, pipeSuffix := range splitTopLevelPipeSuffixes(seg) {
			if res := inspectSingleShellDumpSegment(rt, activeCwd, sessionID, confirmScope, pipeSuffix, segCtx, db); res.blocked || res.needDBForWarn {
				return res
			}
			for _, nestedItem := range extractLeadingShellCommands(pipeSuffix) {
				mergedCtx := shellDumpContext{
					isScalarOutput:         nestedItem.ctx.isScalarOutput || segCtx.isScalarOutput,
					isOuterLimitedPipe:     nestedItem.ctx.isOuterLimitedPipe || segCtx.isOuterLimitedPipe,
					isCapturedExpr:         nestedItem.ctx.isCapturedExpr || segCtx.isCapturedExpr,
					hasOuterSummaryLimiter: segCtx.hasOuterSummaryLimiter || nestedItem.ctx.isOuterLimitedPipe,
				}
				nestedCwd := resolveChdirs(rt, activeCwd, nestedItem.chdirs)
				if res := inspectShellDumpRecursive(rt, nestedCwd, sessionID, confirmScope, nestedItem.command, depth+1, mergedCtx, db); res.blocked || res.needDBForWarn {
					return res
				}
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

func inspectSingleShellDumpSegment(rt *Runtime, cwdRaw, sessionID string, confirmScope pathutil.Abs, seg string, parentCtx shellDumpContext, db *store.DB) shellDumpResult {
	cleanCmd := strings.TrimSpace(seg)
	if cleanCmd == "" {
		return shellDumpResult{}
	}

	cmdNoStderr := stderrRedirRE.ReplaceAllString(cleanCmd, " ")
	unwrapRes := unwrapCommandWrappers(cmdNoStderr)
	activeCwd := resolveChdirs(rt, cwdRaw, unwrapRes.chdirs)
	runFallback := func() shellDumpResult {
		if !unwrapRes.usedEnvSplit && !unwrapRes.hitLimit {
			return shellDumpResult{}
		}
		trigger := "env -S"
		if unwrapRes.hitLimit {
			trigger = "wrapper unwrap limit"
		}
		texts := make([]string, 0, 2+len(unwrapRes.splitArgs))
		texts = append(texts, cleanCmd, unwrapRes.effective)
		texts = append(texts, unwrapRes.splitArgs...)
		var dirTexts []string
		if unwrapRes.hitLimit {
			dirTexts = make([]string, 0, len(texts)+len(unwrapRes.splitArgs))
			dirTexts = append(dirTexts, texts...)
			for _, sa := range unwrapRes.splitArgs {
				if dec := decodeEnvSplitArg(sa); dec != sa {
					dirTexts = append(dirTexts, dec)
				}
			}
		}
		cwds, budgetExceeded := fallbackCwds(rt, cwdRaw, activeCwd, unwrapRes.hitLimit, dirTexts...)
		for _, candCwd := range cwds {
			if res := checkFailClosedSensitiveFallback(rt, candCwd, sessionID, confirmScope, trigger, db, texts...); res.blocked || res.needDBForWarn {
				return res
			}
		}
		if budgetExceeded {
			return checkFallbackBudgetVerdict(rt, sessionID, confirmScope, trigger, db)
		}
		return shellDumpResult{}
	}

	verb, restAfterVerb, matched := matchFileDumpVerbEffective(unwrapRes.effective)
	if !matched {
		return runFallback()
	}
	if verb == "type" && runtime.GOOS != "windows" {
		return runFallback()
	}
	rawTargets := extractFileDumpTargets(restAfterVerb, verb)
	if len(rawTargets) == 0 {
		return runFallback()
	}

	if strings.EqualFold(rt.Config.SensitiveFileGuard, "deny") {
		for _, rawTarget := range rawTargets {
			cleanTarget := expandShellDumpPath(rt, rawTarget)
			if cleanTarget == "" {
				continue
			}
			if strings.ContainsAny(rawTarget, "*?") {
				absPat, err := pathutil.Resolve(activeCwd, cleanTarget)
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
			absPath, err := pathutil.Resolve(activeCwd, cleanTarget)
			if err != nil {
				continue
			}
			if sens, reason := detectSensitiveResolved(string(absPath)); sens {
				return shellDumpResult{blocked: true, verdict: Deny(fmt.Sprintf("[agy-dart sensitive-file] Command attempts to dump sensitive file '%s' (%s), blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", cleanTarget, reason))}
			}
		}
	}
	if res := runFallback(); res.blocked || res.needDBForWarn {
		return res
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
			if absPath, err := pathutil.Resolve(activeCwd, cleanTarget); err == nil {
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

func scanDoubleQuotedEnd(s string, start int) int {
	i := start + 1
	for i < len(s) {
		if (s[i] == '\\' || s[i] == '`') && i+1 < len(s) {
			i += 2
			continue
		}
		if s[i] == '"' {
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

func scanANSICQuotedEnd(s string, start int) int {
	i := start + 2
	for i < len(s) {
		if s[i] == '\\' && i+1 < len(s) {
			i += 2
			continue
		}
		if s[i] == '\'' {
			return i + 1
		}
		i++
	}
	return len(s)
}

func isHexDigit(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'a' && b <= 'f') || (b >= 'A' && b <= 'F')
}

func hexVal(b byte) rune {
	switch {
	case b >= '0' && b <= '9':
		return rune(b - '0')
	case b >= 'a' && b <= 'f':
		return rune(b-'a') + 10
	default:
		return rune(b-'A') + 10
	}
}

func readANSICQuoted(s string, pos int) (string, int) {
	n := len(s)
	var b strings.Builder
	i := pos + 2
	for i < n && s[i] != '\'' {
		if s[i] == '\\' && i+1 < n {
			next := s[i+1]
			switch next {
			case 'n':
				b.WriteByte('\n')
				i += 2
			case 't':
				b.WriteByte('\t')
				i += 2
			case 'r':
				b.WriteByte('\r')
				i += 2
			case 'v':
				b.WriteByte('\v')
				i += 2
			case 'f':
				b.WriteByte('\f')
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
			case '\\', '\'', '"', '?':
				b.WriteByte(next)
				i += 2
			case 'x':
				j := i + 2
				var val byte
				digits := 0
				for j < n && digits < 2 && isHexDigit(s[j]) {
					val = val*16 + byte(hexVal(s[j]))
					j++
					digits++
				}
				if digits > 0 {
					b.WriteByte(val)
					i = j
				} else {
					b.WriteString(`\x`)
					i += 2
				}
			case 'u', 'U':
				maxDigits := 4
				if next == 'U' {
					maxDigits = 8
				}
				j := i + 2
				var r rune
				digits := 0
				for j < n && digits < maxDigits && isHexDigit(s[j]) {
					r = r*16 + hexVal(s[j])
					j++
					digits++
				}
				if digits > 0 {
					if utf8.ValidRune(r) {
						b.WriteRune(r)
					} else {
						b.WriteRune(utf8.RuneError)
					}
					i = j
				} else {
					b.WriteByte('\\')
					b.WriteByte(next)
					i += 2
				}
			case '0', '1', '2', '3', '4', '5', '6', '7':
				j := i + 1
				var val int
				digits := 0
				for j < n && digits < 3 && s[j] >= '0' && s[j] <= '7' {
					val = val*8 + int(s[j]-'0')
					j++
					digits++
				}
				b.WriteByte(byte(val))
				i = j
			case 'c':
				if i+2 < n {
					b.WriteByte(s[i+2] & 0x1f)
					i += 3
				} else {
					b.WriteString(`\c`)
					i += 2
				}
			default:
				b.WriteByte('\\')
				b.WriteByte(next)
				i += 2
			}
			continue
		}
		b.WriteByte(s[i])
		i++
	}
	if i < n && s[i] == '\'' {
		i++
	}
	return b.String(), i
}

func findBalancedDelimiterEnd(s string, start int, open, close byte) int {
	depth := 0
	i := start
	for i < len(s) {
		ch := s[i]
		if ch == '$' && i+1 < len(s) && s[i+1] == '\'' {
			i = scanANSICQuotedEnd(s, i)
			continue
		}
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

func splitTopLevelPipeSuffixes(seg string) []string {
	var suffixes []string
	n := len(seg)
	for i := 0; i < n; {
		ch := seg[i]
		if ch == '$' && i+1 < n && seg[i+1] == '\'' {
			i = scanANSICQuotedEnd(seg, i)
			continue
		}
		if ch == '"' {
			i = scanDoubleQuotedEnd(seg, i)
			continue
		}
		if ch == '\'' {
			i = scanSingleQuotedEnd(seg, i)
			continue
		}
		if ch == '\\' && i+1 < n {
			i += 2
			continue
		}
		if ch == '`' {
			end := i + 1
			for end < n && seg[end] != '`' {
				if seg[end] == '\\' && end+1 < n {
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
			if closeEnd := findBalancedDelimiterEnd(seg, i, '(', ')'); closeEnd != -1 {
				i = closeEnd
				continue
			}
			i++
			continue
		}
		if ch == '{' {
			if closeEnd := findBalancedDelimiterEnd(seg, i, '{', '}'); closeEnd != -1 {
				i = closeEnd
				continue
			}
			i++
			continue
		}
		if ch == '|' {
			if i+1 < n && seg[i+1] == '|' {
				i += 2
				continue
			}
			if i+1 < n && seg[i+1] == '&' {
				i += 2
			} else {
				i++
			}
			if rest := strings.TrimSpace(seg[i:]); rest != "" {
				suffixes = append(suffixes, rest)
			}
			continue
		}
		i++
	}
	return suffixes
}

func unquoteShellScriptArg(raw string) string {
	s := strings.TrimSpace(raw)
	if len(s) < 2 {
		return s
	}
	if len(s) >= 3 && s[0] == '$' && s[1] == '\'' && s[len(s)-1] == '\'' && scanANSICQuotedEnd(s, 0) == len(s) {
		decoded, _ := readANSICQuoted(s, 0)
		return decoded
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
				if inner[i+1] == '\n' {
					i++
					continue
				}
				if inner[i+1] == '"' || inner[i+1] == '\\' || inner[i+1] == '$' || inner[i+1] == '`' {
					b.WriteByte(inner[i+1])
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

func extractLeadingShellCommands(seg string) []nestedShellCmd {
	var nested []nestedShellCmd
	unwrapRes := unwrapCommandWrappers(seg)
	effective := unwrapRes.effective
	if effective == "" {
		return nil
	}
	pushNested := func(inner string, ctx shellDumpContext) {
		trimmed := strings.TrimSpace(inner)
		if trimmed != "" && trimmed != seg && len(trimmed) < len(seg) {
			nested = append(nested, nestedShellCmd{command: trimmed, ctx: ctx, chdirs: unwrapRes.chdirs})
		}
	}

	if m := cmdExeSlashCRE.FindStringSubmatch(effective); m != nil {
		pushNested(unquoteShellScriptArg(m[1]), shellDumpContext{})
	}

	if m := shellLeadRE.FindStringSubmatchIndex(effective); m != nil {
		shellName := strings.ToLower(effective[m[2]:m[3]])
		isPs := shellName == "powershell" || shellName == "pwsh"
		psValFlags := map[string]bool{
			"-executionpolicy": true, "-ep": true, "-windowstyle": true, "-w": true,
			"-outputformat": true, "-of": true, "-inputformat": true, "-if": true,
		}
		pos := m[1]
		for pos < len(effective) {
			for pos < len(effective) && (effective[pos] == ' ' || effective[pos] == '\t' || effective[pos] == '\r' || effective[pos] == '\n') {
				pos++
			}
			if pos >= len(effective) {
				break
			}
			if !isPs {
				tok, nextPos := readShellToken(effective, pos)
				if tok == "" {
					break
				}
				pos = nextPos
				if tok == "-c" || (!strings.HasPrefix(tok, "-O") && !strings.HasPrefix(tok, "-o") && posixShortCFlagRE.MatchString(tok)) {
					scriptArg, scriptEnd := readShellToken(effective, pos)
					if scriptArg == "--" {
						scriptArg, _ = readShellToken(effective, scriptEnd)
					}
					pushNested(scriptArg, shellDumpContext{})
					break
				}
				if tok == "-o" || tok == "+o" || tok == "-O" || tok == "+O" || tok == "--rcfile" || tok == "--init-file" {
					_, pos = readShellToken(effective, pos)
					continue
				}
				if !strings.HasPrefix(tok, "-") && !strings.HasPrefix(tok, "+") {
					break
				}
				continue
			}
			tokStart := pos
			for pos < len(effective) && effective[pos] != ' ' && effective[pos] != '\t' && effective[pos] != '\r' && effective[pos] != '\n' {
				if effective[pos] == '"' {
					pos = scanDoubleQuotedEnd(effective, pos)
				} else if effective[pos] == '\'' {
					pos = scanSingleQuotedEnd(effective, pos)
				} else {
					pos++
				}
			}
			tok := effective[tokStart:pos]
			lowerTok := strings.ToLower(tok)
			if lowerTok == "-command" || lowerTok == "-c" {
				pushNested(unquoteShellScriptArg(effective[pos:]), shellDumpContext{})
				break
			}
			if psValFlags[lowerTok] {
				for pos < len(effective) && (effective[pos] == ' ' || effective[pos] == '\t') {
					pos++
				}
				for pos < len(effective) && effective[pos] != ' ' && effective[pos] != '\t' && effective[pos] != '\r' && effective[pos] != '\n' {
					if effective[pos] == '"' {
						pos = scanDoubleQuotedEnd(effective, pos)
					} else if effective[pos] == '\'' {
						pos = scanSingleQuotedEnd(effective, pos)
					} else {
						pos++
					}
				}
				continue
			}
			if !strings.HasPrefix(tok, "-") {
				break
			}
		}
	}

	return nested
}

func extractNestedShellCommands(seg string) []nestedShellCmd {
	nested := extractLeadingShellCommands(seg)
	pushNested := func(inner string, ctx shellDumpContext) {
		trimmed := strings.TrimSpace(inner)
		if trimmed != "" && trimmed != seg && len(trimmed) < len(seg) {
			nested = append(nested, nestedShellCmd{command: trimmed, ctx: ctx})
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
				if (seg[j] == '\\' || seg[j] == '`') && j+1 < innerEnd {
					j += 2
					continue
				}
				if seg[j] == '$' && j+1 < innerEnd && seg[j+1] == '(' {
					if closeParen := findBalancedDelimiterEnd(seg, j+1, '(', ')'); closeParen != -1 && closeParen <= innerEnd {
						pushNested(seg[j+2:closeParen-1], shellDumpContext{})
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
						pushNested(seg[j+1:endTick], shellDumpContext{})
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
				pushNested(seg[i+2:closeParen-1], shellDumpContext{})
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
				pushNested(seg[i+1:endTick], shellDumpContext{})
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
									pushNested(rhs, braceCtx)
								}
							} else {
								pushNested(inner, braceCtx)
							}
						} else {
							pushNested(inner, braceCtx)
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
					})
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
			for i < len(cmd) {
				if ch == '"' && (cmd[i] == '`' || cmd[i] == '\\') && i+1 < len(cmd) {
					i += 2
					continue
				}
				if cmd[i] == ch {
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

const (
	maxEnvSplices            = 512
	maxLinearEnvSteps        = 512
	maxFallbackDirCandidates = 1024
	maxFallbackExistingDirs  = 16
)

func matchGNUEnvLongOpt(name, full, minPrefix string) bool {
	return len(name) >= len(minPrefix) && strings.HasPrefix(full, name) && strings.HasPrefix(name, minPrefix)
}

type unwrapResult struct {
	effective    string
	usedEnvSplit bool
	hitLimit     bool
	splitArgs    []string
	chdirs       []string
}

func readShellToken(s string, pos int) (tok string, nextPos int) {
	n := len(s)
	for pos < n && (s[pos] == ' ' || s[pos] == '\t' || s[pos] == '\r' || s[pos] == '\n') {
		pos++
	}
	var b strings.Builder
	for pos < n {
		ch := s[pos]
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '\v' || ch == '\f' || ch == '<' || ch == '>' || ch == '|' || ch == ';' || ch == '&' {
			break
		}
		if ch == '$' && pos+1 < n && s[pos+1] == '\'' {
			decoded, end := readANSICQuoted(s, pos)
			b.WriteString(decoded)
			pos = end
			continue
		}
		if ch == '\'' {
			pos++
			for pos < n && s[pos] != '\'' {
				b.WriteByte(s[pos])
				pos++
			}
			if pos < n && s[pos] == '\'' {
				pos++
			}
			continue
		}
		if ch == '"' {
			pos++
			for pos < n && s[pos] != '"' {
				if runtime.GOOS != "windows" && s[pos] == '\\' && pos+1 < n {
					if s[pos+1] == '\n' {
						pos += 2
						continue
					}
					if s[pos+1] == '"' || s[pos+1] == '\\' || s[pos+1] == '$' || s[pos+1] == '`' {
						b.WriteByte(s[pos+1])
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
		if runtime.GOOS != "windows" && ch == '\\' && pos+1 < n {
			b.WriteByte(s[pos+1])
			pos += 2
			continue
		}
		b.WriteByte(ch)
		pos++
	}
	return b.String(), pos
}

func decodeEnvSplitArg(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	inSingle := false
	inDouble := false
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if inSingle {
			if ch == '\\' && i+1 < len(s) && (s[i+1] == '\'' || s[i+1] == '\\') {
				b.WriteByte(ch)
				b.WriteByte(s[i+1])
				i++
				continue
			}
			if ch == '\'' {
				inSingle = false
			}
			b.WriteByte(ch)
			continue
		}
		if inDouble {
			if ch == '\\' && i+1 < len(s) {
				next := s[i+1]
				switch next {
				case '_', 't', 'n', 'v', 'f', 'r':
					b.WriteByte(' ')
					i++
					continue
				case 'c':
					return b.String()
				case '"', '\\', '$':
					b.WriteByte(ch)
					b.WriteByte(next)
					i++
					continue
				default:
					b.WriteByte(next)
					i++
					continue
				}
			}
			if ch == '"' {
				inDouble = false
			}
			b.WriteByte(ch)
			continue
		}
		if ch == '\'' {
			inSingle = true
			b.WriteByte(ch)
			continue
		}
		if ch == '"' {
			inDouble = true
			b.WriteByte(ch)
			continue
		}
		if ch == '\\' && i+1 < len(s) {
			next := s[i+1]
			switch next {
			case '_', 't', 'n', 'v', 'f', 'r':
				b.WriteByte(' ')
				i++
				continue
			case 'c':
				return b.String()
			case '#', '$', '"', '\'', '\\', ' ':
				b.WriteByte(ch)
				b.WriteByte(next)
				i++
				continue
			default:
				b.WriteByte(next)
				i++
				continue
			}
		}
		b.WriteByte(ch)
	}
	return b.String()
}

func unwrapCommandWrappers(cmd string) unwrapResult {
	cur := cmd
	pos := 0
	splices := 0
	linearEnvSteps := 0
	lastChdir := ""
	res := unwrapResult{}
	flushChdir := func() {
		if lastChdir != "" {
			res.chdirs = append(res.chdirs, lastChdir)
			lastChdir = ""
		}
	}
	baseName := func(raw string) string {
		s := strings.ReplaceAll(raw, "\\", "/")
		if idx := strings.LastIndexByte(s, '/'); idx >= 0 {
			s = s[idx+1:]
		}
		return strings.ToLower(s)
	}
	spliceEnvSplit := func(splitArg string, tailIdx int) bool {
		res.usedEnvSplit = true
		res.splitArgs = append(res.splitArgs, splitArg)
		if splices >= maxEnvSplices {
			res.hitLimit = true
			return false
		}
		splices++
		decoded := decodeEnvSplitArg(splitArg)
		tail := cur[tailIdx:]
		if tail != "" && tail[0] != ' ' && tail[0] != '\t' && tail[0] != '\r' && tail[0] != '\n' {
			cur = "env " + decoded + " " + tail
		} else {
			cur = "env " + decoded + tail
		}
		pos = 0
		return true
	}

	for {
		saved := pos
		tok, end := readShellToken(cur, pos)
		if tok == "" {
			return res
		}
		pos = end
		if envAssignRE.MatchString(tok) {
			continue
		}
		switch baseName(tok) {
		case "env":
			restarted := false
			for {
				if linearEnvSteps >= maxLinearEnvSteps {
					res.hitLimit = true
					flushChdir()
					return res
				}
				linearEnvSteps++
				flagSaved := pos
				flagTok, flagEnd := readShellToken(cur, pos)
				if flagTok == "" {
					flushChdir()
					return res
				}
				pos = flagEnd
				if flagTok == "--" || flagTok == "-" {
					break
				}
				if envAssignRE.MatchString(flagTok) {
					continue
				}
				if strings.HasPrefix(flagTok, "--") && len(flagTok) > 2 {
					optName, optVal, hasEq := strings.Cut(flagTok[2:], "=")
					switch {
					case !hasEq && (matchGNUEnvLongOpt(optName, "ignore-environment", "ignore-e") ||
						matchGNUEnvLongOpt(optName, "null", "n") ||
						matchGNUEnvLongOpt(optName, "debug", "deb") ||
						matchGNUEnvLongOpt(optName, "list-signal-handling", "l")):
						continue
					case matchGNUEnvLongOpt(optName, "block-signal", "b") ||
						matchGNUEnvLongOpt(optName, "default-signal", "def") ||
						matchGNUEnvLongOpt(optName, "ignore-signal", "ignore-s"):
						continue
					case matchGNUEnvLongOpt(optName, "split-string", "s"):
						var splitArg string
						tailIdx := pos
						if hasEq {
							splitArg = optVal
						} else {
							splitArg, tailIdx = readShellToken(cur, pos)
						}
						if !spliceEnvSplit(splitArg, tailIdx) {
							flushChdir()
							return res
						}
						restarted = true
						break
					case matchGNUEnvLongOpt(optName, "unset", "u"):
						if !hasEq {
							_, pos = readShellToken(cur, pos)
						}
						continue
					case matchGNUEnvLongOpt(optName, "chdir", "c"):
						dir := optVal
						if !hasEq {
							dir, pos = readShellToken(cur, pos)
						}
						if dir != "" {
							lastChdir = dir
						}
						continue
					}
					if restarted {
						break
					}
					pos = flagSaved
					break
				}
				if strings.HasPrefix(flagTok, "-") && !strings.HasPrefix(flagTok, "--") {
					known := true
					for i := 1; i < len(flagTok); i++ {
						ch := flagTok[i]
						switch ch {
						case 'i', '0', 'v':
							continue
						case 'S':
							var splitArg string
							tailIdx := pos
							if i+1 < len(flagTok) {
								splitArg = flagTok[i+1:]
							} else {
								splitArg, tailIdx = readShellToken(cur, pos)
							}
							if !spliceEnvSplit(splitArg, tailIdx) {
								flushChdir()
								return res
							}
							restarted = true
						case 'C':
							var dir string
							if i+1 < len(flagTok) {
								dir = flagTok[i+1:]
							} else {
								dir, pos = readShellToken(cur, pos)
							}
							if dir != "" {
								lastChdir = dir
							}
						case 'u':
							if i+1 == len(flagTok) {
								_, pos = readShellToken(cur, pos)
							}
						default:
							known = false
						}
						if restarted || !known || ch == 'S' || ch == 'C' || ch == 'u' {
							break
						}
					}
					if restarted {
						break
					}
					if !known {
						pos = flagSaved
						break
					}
					continue
				}
				pos = flagSaved
				break
			}
			if restarted {
				continue
			}
			flushChdir()
			continue
		case "command":
			for {
				flagSaved := pos
				flagTok, flagEnd := readShellToken(cur, pos)
				if flagTok == "" {
					return res
				}
				pos = flagEnd
				if flagTok == "--" {
					break
				}
				if flagTok == "-v" || flagTok == "-V" || (strings.HasPrefix(flagTok, "-") && !strings.HasPrefix(flagTok, "--") && strings.ContainsAny(flagTok[1:], "vV")) {
					return res
				}
				if strings.HasPrefix(flagTok, "-") {
					continue
				}
				pos = flagSaved
				break
			}
			continue
		case "exec":
			for {
				flagSaved := pos
				flagTok, flagEnd := readShellToken(cur, pos)
				if flagTok == "" {
					return res
				}
				pos = flagEnd
				if flagTok == "--" {
					break
				}
				if flagTok == "-a" {
					_, pos = readShellToken(cur, pos)
					continue
				}
				if strings.HasPrefix(flagTok, "-") {
					continue
				}
				pos = flagSaved
				break
			}
			continue
		case "nohup":
			if flagTok, flagEnd := readShellToken(cur, pos); flagTok == "--" {
				pos = flagEnd
			}
			continue
		}
		res.effective = strings.TrimLeft(cur[saved:], " \t\r\n")
		return res
	}
}

func isWinStylePath(s string) bool {
	if strings.HasPrefix(s, `\\`) {
		return true
	}
	if len(s) >= 3 && ((s[0] >= 'A' && s[0] <= 'Z') || (s[0] >= 'a' && s[0] <= 'z')) && s[1] == ':' && s[2] == '\\' {
		return true
	}
	if strings.HasPrefix(strings.ToLower(s), "$env:") {
		return true
	}
	return len(s) >= 3 && s[0] == '%' && strings.ContainsRune(s[1:], '%')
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

func extractSensitiveFallbackCandidates(texts ...string) []string {
	out, _ := extractSensitiveFallbackCandidatesBounded(0, texts...)
	return out
}

func extractSensitiveFallbackCandidatesBounded(maxUnique int, texts ...string) ([]string, bool) {
	seen := make(map[string]bool)
	var out []string
	truncated := false
	add := func(cand string) {
		if truncated {
			return
		}
		cand = strings.TrimSpace(cand)
		if cand == "" || cand == "." || cand == "/" || cand == `\` || seen[cand] {
			return
		}
		if maxUnique > 0 && len(out) >= maxUnique {
			truncated = true
			return
		}
		seen[cand] = true
		out = append(out, cand)
	}
	addWithTrim := func(tok string) {
		add(tok)
		if truncated {
			return
		}
		if runtime.GOOS != "windows" && !isWinStylePath(tok) && strings.ContainsRune(tok, '\\') {
			if trimmed := strings.Trim(tok, "\\"); trimmed != tok {
				add(trimmed)
			}
		}
	}
	splitInto := func(s string) {
		if truncated {
			return
		}
		tokens := strings.FieldsFunc(s, func(r rune) bool {
			switch r {
			case ' ', '\t', '\n', '\r', '\v', '\f',
				'\'', '"', '`',
				'(', ')', '{', '}', '[', ']',
				';', '|', '&', '<', '>', '=', ',':
				return true
			}
			return false
		})
		for _, tok := range tokens {
			addWithTrim(tok)
			if truncated {
				break
			}
		}
	}
	replaceEscSeparators := func(s string) string {
		var b strings.Builder
		b.Grow(len(s))
		for i := 0; i < len(s); i++ {
			if s[i] == '\\' && i+1 < len(s) {
				switch s[i+1] {
				case '_', 't', 'n', 'r', 'v', 'f':
					b.WriteByte(' ')
					i++
					continue
				}
			}
			b.WriteByte(s[i])
		}
		return b.String()
	}
	stripBackslashes := func(s string) string {
		var b strings.Builder
		b.Grow(len(s))
		for i := 0; i < len(s); i++ {
			if s[i] == '\\' && i+1 < len(s) {
				b.WriteByte(s[i+1])
				i++
				continue
			}
			b.WriteByte(s[i])
		}
		return b.String()
	}
	decodeANSICSpans := func(s string) string {
		var b strings.Builder
		b.Grow(len(s))
		changed := false
		for i := 0; i < len(s); {
			if s[i] == '$' && i+1 < len(s) && s[i+1] == '\'' {
				dec, end := readANSICQuoted(s, i)
				b.WriteByte(' ')
				b.WriteString(dec)
				b.WriteByte(' ')
				i = end
				changed = true
				continue
			}
			b.WriteByte(s[i])
			i++
		}
		if !changed {
			return ""
		}
		return b.String()
	}
	decodeQuotesKeepWords := func(s string) string {
		var b strings.Builder
		b.Grow(len(s))
		changed := false
		for i := 0; i < len(s); {
			if s[i] == '$' && i+1 < len(s) && s[i+1] == '\'' {
				dec, end := readANSICQuoted(s, i)
				b.WriteString(dec)
				i = end
				changed = true
				continue
			}
			if s[i] == '\'' || s[i] == '"' {
				i++
				changed = true
				continue
			}
			b.WriteByte(s[i])
			i++
		}
		if !changed {
			return ""
		}
		return b.String()
	}
	emitVariants := func(s string) {
		splitInto(s)
		if truncated {
			return
		}
		if joined := decodeQuotesKeepWords(s); joined != "" {
			splitInto(joined)
			if truncated {
				return
			}
			if stripped := stripBackslashes(joined); stripped != joined {
				splitInto(stripped)
			}
		}
	}
	unwrapShellLayer := func(s string) (string, bool) {
		var b strings.Builder
		b.Grow(len(s))
		changed := false
		pos := 0
		n := len(s)
		for pos < n {
			ch := s[pos]
			if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '\v' || ch == '\f' || ch == '<' || ch == '>' || ch == '|' || ch == ';' || ch == '&' {
				b.WriteByte(ch)
				pos++
				continue
			}
			tok, end := readShellToken(s, pos)
			if end == pos {
				b.WriteByte(ch)
				pos++
				continue
			}
			if tok != s[pos:end] {
				changed = true
			}
			b.WriteString(tok)
			pos = end
		}
		if !changed {
			return "", false
		}
		return b.String(), true
	}
	for _, raw := range texts {
		if truncated {
			break
		}
		if raw == "" {
			continue
		}
		emitVariants(raw)
		if truncated {
			break
		}
		if sep := replaceEscSeparators(raw); sep != raw {
			emitVariants(sep)
			if truncated {
				break
			}
			if stripped := stripBackslashes(sep); stripped != sep {
				emitVariants(stripped)
			}
		} else if stripped := stripBackslashes(raw); stripped != raw {
			emitVariants(stripped)
		}
		cur := raw
		for i := 0; i < 4 && !truncated; i++ {
			next, changed := unwrapShellLayer(cur)
			if !changed || next == "" {
				break
			}
			emitVariants(next)
			if truncated {
				break
			}
			if sep := replaceEscSeparators(next); sep != next {
				emitVariants(sep)
			}
			cur = next
		}
		if !truncated {
			if ansi := decodeANSICSpans(raw); ansi != "" {
				emitVariants(ansi)
				if truncated {
					break
				}
				if sep := replaceEscSeparators(ansi); sep != ansi {
					emitVariants(sep)
				}
			}
		}
	}
	return out, truncated
}

func collectFallbackExistingDirs(rt *Runtime, origCwd, activeCwd string, dirTexts ...string) ([]string, bool) {
	rawCands, budgetExceeded := extractSensitiveFallbackCandidatesBounded(maxFallbackDirCandidates, dirTexts...)
	dirCands := make([]string, 0, len(rawCands))
	seenCand := make(map[string]struct{}, len(rawCands))
	addDirCand := func(tok string) {
		if budgetExceeded && len(dirCands) >= maxFallbackDirCandidates {
			return
		}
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
	for _, text := range dirTexts {
		if text != "" {
			extractQuotedDirSpans(text, addDirCand)
		}
	}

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
	for _, cand := range dirCands {
		if budgetExceeded && len(dirs) >= maxFallbackExistingDirs {
			break
		}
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
				if len(dirs) >= maxFallbackExistingDirs {
					return dirs, true
				}
				seenResolved[absStr] = struct{}{}
				bases = append(bases, absStr)
				dirs = append(dirs, absStr)
			}
		}
	}
	return dirs, budgetExceeded
}

func checkFallbackBudgetVerdict(rt *Runtime, sessionID string, confirmScope pathutil.Abs, trigger string, db *store.DB) shellDumpResult {
	guard := strings.ToLower(strings.TrimSpace(rt.Config.SensitiveFileGuard))
	if guard != "deny" && guard != "warn" {
		return shellDumpResult{}
	}
	if guard == "warn" {
		if db == nil {
			return shellDumpResult{needDBForWarn: true}
		}
		confirmKey := store.KeySensitiveReadConfirm(sessionID, confirmScope)
		if prev, ok, _ := store.GetMeta(db.Q, confirmKey); !ok || rt.Now()-prev.Ts > defaultConfirmTTLMs {
			_ = store.SetMeta(db.Q, confirmKey, store.Timed[int]{V: 1, Ts: rt.Now()})
			return shellDumpResult{
				blocked: true,
				verdict: Deny(fmt.Sprintf("[agy-dart sensitive-file] Sensitive file guard warning: fallback directory/candidate inspection limit exceeded via %s. Re-run the exact same command to confirm.", trigger)),
			}
		}
		return shellDumpResult{}
	}
	return shellDumpResult{
		blocked: true,
		verdict: Deny(fmt.Sprintf("[agy-dart sensitive-file] Command uses %s and exceeds fallback directory/candidate inspection limit, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", trigger)),
	}
}

func sensitiveGuardVerdict(rt *Runtime, sessionID string, confirmScope pathutil.Abs, db *store.DB, cand, reason, trigger string) shellDumpResult {
	guard := strings.ToLower(strings.TrimSpace(rt.Config.SensitiveFileGuard))
	if guard == "warn" {
		if db == nil {
			return shellDumpResult{needDBForWarn: true}
		}
		confirmKey := store.KeySensitiveReadConfirm(sessionID, confirmScope)
		if prev, ok, _ := store.GetMeta(db.Q, confirmKey); !ok || rt.Now()-prev.Ts > defaultConfirmTTLMs {
			_ = store.SetMeta(db.Q, confirmKey, store.Timed[int]{V: 1, Ts: rt.Now()})
			return shellDumpResult{
				blocked: true,
				verdict: Deny(fmt.Sprintf("[agy-dart sensitive-file] Sensitive file guard warning for '%s' (%s) via %s. Re-run the exact same command to confirm.", cand, reason, trigger)),
			}
		}
		return shellDumpResult{}
	}
	return shellDumpResult{
		blocked: true,
		verdict: Deny(fmt.Sprintf("[agy-dart sensitive-file] Command uses %s referencing sensitive file '%s' (%s), blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", trigger, cand, reason)),
	}
}

func collectFallbackEnvChdirs(texts ...string) []string {
	type textItem struct {
		raw   string
		depth int
	}
	seen := make(map[string]bool)
	seenTexts := make(map[string]bool)
	var out []string
	queue := make([]textItem, 0, len(texts))
	enqueue := func(raw string, depth int) {
		if raw == "" || depth > 4 || seenTexts[raw] {
			return
		}
		seenTexts[raw] = true
		queue = append(queue, textItem{raw: raw, depth: depth})
	}
	add := func(dir string) {
		dir = strings.TrimSpace(dir)
		if dir == "" || seen[dir] {
			return
		}
		seen[dir] = true
		out = append(out, dir)
	}
	for _, raw := range texts {
		enqueue(raw, 0)
	}
	for qi := 0; qi < len(queue); qi++ {
		item := queue[qi]
		raw := item.raw
		pos := 0
		for pos < len(raw) {
			tok, end := readShellToken(raw, pos)
			if end <= pos {
				pos++
				continue
			}
			pos = end
			if tok == "" {
				continue
			}
			if strings.HasPrefix(tok, "--") && len(tok) > 2 {
				optName, optVal, hasEq := strings.Cut(tok[2:], "=")
				if matchGNUEnvLongOpt(optName, "chdir", "c") {
					dir := optVal
					if !hasEq {
						dir, pos = readShellToken(raw, pos)
					}
					add(dir)
				} else if matchGNUEnvLongOpt(optName, "split-string", "s") {
					splitArg := optVal
					if !hasEq {
						splitArg, pos = readShellToken(raw, pos)
					}
					if dec := decodeEnvSplitArg(splitArg); dec != "" {
						enqueue(dec, item.depth+1)
					}
				}
				continue
			}
			if strings.HasPrefix(tok, "-") && !strings.HasPrefix(tok, "--") && len(tok) > 1 {
				for i := 1; i < len(tok); i++ {
					ch := tok[i]
					if ch == 'i' || ch == '0' || ch == 'v' {
						continue
					}
					if ch == 'C' {
						dir := ""
						if i+1 < len(tok) {
							dir = tok[i+1:]
						} else {
							dir, pos = readShellToken(raw, pos)
						}
						add(dir)
						break
					}
					if ch == 'S' {
						splitArg := ""
						if i+1 < len(tok) {
							splitArg = tok[i+1:]
						} else {
							splitArg, pos = readShellToken(raw, pos)
						}
						if dec := decodeEnvSplitArg(splitArg); dec != "" {
							enqueue(dec, item.depth+1)
						}
						break
					}
					break
				}
			}
		}
	}
	return out
}

func fallbackCwds(rt *Runtime, cwdRaw, activeCwd string, hitLimit bool, dirTexts ...string) ([]string, bool) {
	seen := make(map[string]bool)
	var out []string
	add := func(dir string) {
		dir = strings.TrimSpace(dir)
		if dir == "" || seen[dir] {
			return
		}
		seen[dir] = true
		out = append(out, dir)
	}
	add(activeCwd)
	if !hitLimit {
		return out, false
	}
	add(cwdRaw)
	for _, rawDir := range collectFallbackEnvChdirs(dirTexts...) {
		dir := expandShellDumpPath(rt, rawDir)
		if dir == "" {
			continue
		}
		for _, base := range []string{cwdRaw, activeCwd} {
			if resolved, err := pathutil.Resolve(base, dir); err == nil {
				add(string(resolved))
			}
		}
	}
	extraDirs, budgetExceeded := collectFallbackExistingDirs(rt, cwdRaw, activeCwd, dirTexts...)
	for _, existingDir := range extraDirs {
		add(existingDir)
	}
	return out, budgetExceeded
}

func checkFailClosedSensitiveFallback(rt *Runtime, cwdRaw, sessionID string, confirmScope pathutil.Abs, trigger string, db *store.DB, texts ...string) shellDumpResult {
	guard := strings.ToLower(strings.TrimSpace(rt.Config.SensitiveFileGuard))
	if guard != "deny" && guard != "warn" {
		return shellDumpResult{}
	}
	for _, cand := range extractSensitiveFallbackCandidates(texts...) {
		cleanTarget := expandShellDumpPath(rt, cand)
		if cleanTarget == "" {
			continue
		}
		if strings.ContainsAny(cand, "*?") {
			if absPat, err := pathutil.Resolve(cwdRaw, cleanTarget); err == nil {
				if sens, reason := security.DetectSensitiveFile(string(absPat)); sens {
					return sensitiveGuardVerdict(rt, sessionID, confirmScope, db, cand, reason, trigger)
				}
				if matches, gErr := filepath.Glob(string(absPat)); gErr == nil {
					for _, match := range matches {
						if sens, reason := detectSensitiveResolved(match); sens {
							return sensitiveGuardVerdict(rt, sessionID, confirmScope, db, cand, reason, trigger)
						}
					}
				}
			}
			continue
		}
		absPath, err := pathutil.Resolve(cwdRaw, cleanTarget)
		if err != nil {
			continue
		}
		if sens, reason := detectSensitiveResolved(string(absPath)); sens {
			return sensitiveGuardVerdict(rt, sessionID, confirmScope, db, cand, reason, trigger)
		}
	}
	return shellDumpResult{}
}

func matchFileDumpVerbEffective(effective string) (verb, rest string, ok bool) {
	if effective == "" {
		return "", "", false
	}
	tok, end := readShellToken(effective, 0)
	if tok == "" {
		return "", "", false
	}
	base := strings.ReplaceAll(tok, "\\", "/")
	if idx := strings.LastIndexByte(base, '/'); idx >= 0 {
		base = base[idx+1:]
	}
	if m := fileDumpVerbNameRE.FindStringSubmatch(strings.ToLower(base)); m != nil {
		return strings.ToLower(m[1]), effective[end:], true
	}
	return "", "", false
}

func isWindowsOrPSEnvPrefix(cur string) bool {
	low := strings.ToLower(cur)
	if strings.HasPrefix(low, "$env:") || strings.HasPrefix(low, "%") {
		return true
	}
	return len(cur) >= 2 &&
		((cur[0] >= 'A' && cur[0] <= 'Z') || (cur[0] >= 'a' && cur[0] <= 'z')) &&
		cur[1] == ':' &&
		(len(cur) == 2 || cur[2] == '\\')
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
			} else if runtime.GOOS != "windows" && ch == '\\' && i+1 < n && !isWindowsOrPSEnvPrefix(tok.String()) {
				tok.WriteByte(cmdAfterVerb[i+1])
				i += 2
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
