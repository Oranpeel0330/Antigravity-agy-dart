package hooks

import (
	"agy-dart/internal/clifilter"
	"agy-dart/internal/filters"
	"agy-dart/internal/lease"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/security"
	"agy-dart/internal/store"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
)

const (
	defaultNoiseMaxBytes               = 16 * 1024
	defaultSourceMaxBytes              = 45 * 1024
	defaultPatchMaxBytes               = 128 * 1024
	defaultShellDumpMaxBytes           = 16 * 1024
	defaultConfirmTTLMs                = 5 * 60 * 1000
	defaultDiffReadMaxAgeMs            = 30 * 60 * 1000
	defaultLongCmdAutoAsyncMinNotifSec = 180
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
			if sens, _ := detectSensitiveResolved(string(abs)); sens {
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
		if v, ok := maybeShellDumpDeny(rt, c, cmd); ok {
			if !rt.Config.StallWatchdog || !rt.DBExists() {
				return Done(v)
			}
			return Continue[PreToolVerdict]()
		}
		if v, ok := maybeRunCommandAsyncRewrite(rt, c, cmd); ok {
			if !rt.Config.StallWatchdog || !rt.DBExists() {
				return Done(v)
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
		effectiveArgs := c.Tool.Args
		if len(v.overwrite) > 0 {
			merged := make(map[string]any, len(c.Tool.Args)+len(v.overwrite))
			for k, val := range c.Tool.Args {
				merged[k] = val
			}
			for k, val := range v.overwrite {
				merged[k] = val
			}
			effectiveArgs = merged
		}
		nowMs := rt.Now()
		_ = db.Update(rt.Ctx, func(tx *store.Tx) error {
			return store.UpdateLease(tx, c.ID.Direct, func(old lease.Lease) (lease.Lease, bool) {
				tc := lease.ClassifyToolWithBypass(c.Tool.RawName, lease.ToolArgs(effectiveArgs), rt.Config.CLIFilterAsyncBypassMs)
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
	if v, ok := maybeShellDumpDeny(rt, c, cmd); ok {
		recordHookEvent(db, c, "interception", "run_command", "shell_dump_guard", "", false, int64(rt.Config.ShellDumpMaxBytes), int64(len(v.reason)))
		return v
	}
	if v, ok := maybeRunCommandAsyncRewrite(rt, c, cmd); ok {
		return v
	}
	if rt.Config.CLIFilter {
		if v, ok := maybeCLIRewrite(rt, c, cmd); ok {
			return v
		}
	}
	return Allow()
}

func hookAgentName(d Dialect) string {
	if d == ClaudeCode {
		return "claude-code"
	}
	return "antigravity"
}

func recordHookEvent(db *store.DB, c Call, kind, tool, key, filePath string, ok bool, rawBytes, retBytes int64) {
	if db == nil {
		return
	}
	_, _ = db.RecordEvent(store.Event{
		SessionID:     c.ID.Session,
		Worktree:      string(c.Cwd),
		Agent:         hookAgentName(c.Dialect),
		Kind:          kind,
		Tool:          tool,
		Key:           key,
		Path:          filePath,
		OK:            ok,
		Bytes:         int(rawBytes),
		SandboxBytes:  int(rawBytes),
		ReturnedBytes: int(retBytes),
	})
}

func hasHelpOrVersionFlag(cmd string) bool {
	for _, tok := range strings.Fields(cmd) {
		switch tok {
		case "--help", "-h", "--version", "-V", "-v":
			return true
		}
	}
	return false
}

func shouldBypassCLIFilter(rt *Runtime, args map[string]any) bool {
	if isDaemon, ok := firstBoolVal(args, "IsDaemon", "isDaemon", "run_in_background", "runInBackground"); ok && isDaemon {
		return true
	}
	bypassMs := rt.Config.CLIFilterAsyncBypassMs
	if bypassMs > 0 {
		if waitMs, hasWait := firstIntVal(args, "WaitMsBeforeAsync", "waitMsBeforeAsync"); hasWait && waitMs >= 0 && waitMs <= bypassMs {
			return true
		}
	}
	return false
}

func maybeRunCommandAsyncRewrite(rt *Runtime, c Call, cmd string) (PreToolVerdict, bool) {
	if c.Dialect != Antigravity {
		return PreToolVerdict{}, false
	}
	args := c.Tool.Args
	isDaemon, explicitDaemon := firstBoolVal(args, "IsDaemon", "isDaemon", "run_in_background", "runInBackground")
	waitMs, hasWait := firstIntVal(args, "WaitMsBeforeAsync", "waitMsBeforeAsync")
	notifSec, hasNotif := firstIntVal(args, "NotificationTimeoutSeconds", "notificationTimeoutSeconds")

	if isDaemon {
		if hasWait && waitMs > 500 {
			return RewriteDaemon(), true
		}
		return PreToolVerdict{}, false
	}

	minSec := rt.Config.DaemonAutoPromoteMinTimeoutSec
	if !explicitDaemon && minSec > 0 && hasNotif && notifSec >= minSec {
		fields := map[string]any{"IsDaemon": true}
		if hasWait && waitMs > 500 {
			fields["WaitMsBeforeAsync"] = 500
		}
		return RewriteRunCommandFields(fields), true
	}

	if !explicitDaemon && minSec > 0 && hasWait && waitMs > 500 && daemonCmdRE.MatchString(cmd) && !hasHelpOrVersionFlag(cmd) {
		return RewriteDaemon(), true
	}

	asyncBypassMs := rt.Config.CLIFilterAsyncBypassMs
	if asyncBypassMs > 0 && hasNotif && notifSec >= defaultLongCmdAutoAsyncMinNotifSec && hasWait && waitMs > asyncBypassMs {
		return RewriteRunCommandFields(map[string]any{"WaitMsBeforeAsync": asyncBypassMs}), true
	}

	return PreToolVerdict{}, false
}

func maybeCLIRewrite(rt *Runtime, c Call, cmd string) (PreToolVerdict, bool) {
	if shouldBypassCLIFilter(rt, c.Tool.Args) {
		return PreToolVerdict{}, false
	}
	rule, matched := filters.MatchWithConfig(cmd, filters.MatchOptions{
		Cwd:   string(c.Cwd),
		Env:   rt.Env,
		Shell: security.ShellAuto,
	})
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
	fileDumpVerbRE          = regexp.MustCompile(`(?i)^\s*(cat|type|Get-Content|gc)(?:\.exe)?(?:\s|$|[<>|;&"'])`)
	psFlagLimiterRE         = regexp.MustCompile(`(?i)(?:^|\s)(?:-Head|-TotalCount|-First|-Tail|-Last)(?:\s+|:)(\d+)\b`)
	pipeLimiterRE           = regexp.MustCompile(`(?i)\|\s*(head|tail|Select-Object|select\b[^|;\r\n]*-(?:First|Last|Index)|Measure-Object|measure|Group-Object|group|Out-Null|Set-Content|Add-Content|Out-File)\b`)
	outerSummaryLimiterRE   = regexp.MustCompile(`(?i)\|\s*(?:Measure-Object|measure|Group-Object|group|Select-Object\s+[^|;\r\n]*-(?:First|Last|Index)|select\s+[^|;\r\n]*-(?:First|Last|Index)|Out-Null|Set-Content|Out-File)\b`)
	filteredLoopPipeRE      = regexp.MustCompile(`(?i)\|\s*(?:Select-String|sls)\b`)
	scalarOutputAfterRE     = regexp.MustCompile(`(?i)^\s*\.(?:Count|Length|Lines|LongLength)\b`)
	outerLimitedPipeAfterRE = regexp.MustCompile(`(?i)^\s*\|\s*(?:head|tail|Select-Object|select\b[^|;\r\n]*-(?:First|Last|Index)|Measure-Object|measure|Group-Object|group|Out-Null|Set-Content|Add-Content|Out-File)\b`)
	headTailCountRE         = regexp.MustCompile(`(?i)(?:^|\s)(?:(-[qvfzr]*[nc]|--(?:lines|bytes))(?:\s*|=)?([+-]?\d+[A-Za-z]*)|(-)([+]?\d+[A-Za-z]*))\b`)
	headTailExplicitFlagRE  = regexp.MustCompile(`(?i)(?:^|\s)(?:-[qvfzr]*[nc](?:$|\s|=|\S)|--(?:lines|bytes)(?:$|\s|=)|-[+]?\d)`)
	selectCountRE           = regexp.MustCompile(`(?i)(?:^|\s)-(?:First|Last)(?:\s+|:)(\d+)\b`)
	posixEnvAssignPrefixRE  = regexp.MustCompile(`^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s"';|&<>]*)\s+)`)
	quotedDumpVerbRE        = regexp.MustCompile(`(?i)^(?:"((?:cat|type|Get-Content|gc)(?:\.exe)?)"|'((?:cat|type|Get-Content|gc)(?:\.exe)?)')(?:$|\s|[<>|;&])`)
	bareDumpVerbTokenRE     = regexp.MustCompile(`(?i)^(?:cat|type|Get-Content|gc)(?:\.exe)?$`)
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

const (
	maxShellDumpInspectDepth = 6
	maxBoundedLimiterLines   = 200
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
}

func maybeShellDumpDeny(rt *Runtime, c Call, cmd string) (PreToolVerdict, bool) {
	return inspectShellDumpRecursive(rt, c.CwdRaw, cmd, 0, shellDumpContext{})
}

func inspectShellDumpRecursive(rt *Runtime, cwdRaw, cmd string, depth int, parentCtx shellDumpContext) (PreToolVerdict, bool) {
	if depth >= maxShellDumpInspectDepth {
		return PreToolVerdict{}, false
	}
	cleanCmd := strings.TrimSpace(cmd)
	if cleanCmd == "" {
		return PreToolVerdict{}, false
	}

	unquotedFull := stripQuotedLiterals(cleanCmd)
	hasOuterSummaryLimiter := hasBoundedOuterSummaryLimiter(unquotedFull)

	segments := splitTopLevelCommandSegments(cleanCmd)
	if len(segments) == 0 {
		return PreToolVerdict{}, false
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

		pipeStages := splitTopLevelPipeStages(seg)
		for idx := range pipeStages {
			stageAndRest := strings.Join(pipeStages[idx:], " | ")
			if v, deny := inspectSingleShellDumpSegment(rt, activeCwd, stageAndRest, segCtx); deny {
				return v, true
			}
		}

		if depth+1 < maxShellDumpInspectDepth {
			for _, nestedItem := range extractNestedShellCommands(seg) {
				mergedCtx := shellDumpContext{
					isScalarOutput:         nestedItem.ctx.isScalarOutput || segCtx.isScalarOutput,
					isOuterLimitedPipe:     nestedItem.ctx.isOuterLimitedPipe || segCtx.isOuterLimitedPipe,
					isCapturedExpr:         nestedItem.ctx.isCapturedExpr || segCtx.isCapturedExpr,
					hasOuterSummaryLimiter: segCtx.hasOuterSummaryLimiter || nestedItem.ctx.isOuterLimitedPipe,
				}
				if v, deny := inspectShellDumpRecursive(rt, activeCwd, nestedItem.command, depth+1, mergedCtx); deny {
					return v, true
				}
			}
		}
	}

	return PreToolVerdict{}, false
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
		} else if v := os.Getenv("LOCALAPPDATA"); v != "" {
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

func inspectSingleShellDumpSegment(rt *Runtime, cwdRaw, seg string, parentCtx shellDumpContext) (PreToolVerdict, bool) {
	cleanCmd := strings.TrimSpace(seg)
	if cleanCmd == "" {
		return PreToolVerdict{}, false
	}

	cmdNoStderr := stderrRedirRE.ReplaceAllString(cleanCmd, " ")
	cmdNormalized := normalizeShellDumpCommandPrefix(cmdNoStderr)
	m := fileDumpVerbRE.FindStringSubmatchIndex(cmdNormalized)
	if m == nil {
		return PreToolVerdict{}, false
	}
	verb := strings.ToLower(cmdNormalized[m[2]:m[3]])
	if verb == "type" && runtime.GOOS != "windows" {
		return PreToolVerdict{}, false
	}

	verbEnd := m[3]
	if verbEnd+4 <= len(cmdNormalized) && strings.EqualFold(cmdNormalized[verbEnd:verbEnd+4], ".exe") {
		verbEnd += 4
	}
	restAfterVerb := cmdNormalized[verbEnd:]
	rawTargets := extractFileDumpTargets(restAfterVerb, verb)
	if len(rawTargets) == 0 {
		return PreToolVerdict{}, false
	}

	if strings.EqualFold(rt.Config.SensitiveFileGuard, "deny") {
		for _, rawTarget := range rawTargets {
			cleanTarget := expandShellDumpPath(rt, rawTarget)
			if cleanTarget == "" {
				continue
			}
			cands := resolveDumpTargetCandidates(cwdRaw, cleanTarget, verb)
			if strings.ContainsAny(rawTarget, "*?") {
				for _, absPat := range cands {
					if sens, reason := security.DetectSensitiveFile(string(absPat)); sens {
						return Deny(fmt.Sprintf("[agy-dart sensitive-file] Command attempts to dump sensitive file '%s' (%s), blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", rawTarget, reason)), true
					}
					if matches, gErr := filepath.Glob(string(absPat)); gErr == nil {
						for _, match := range matches {
							if sens, reason := detectSensitiveResolved(match); sens {
								return Deny(fmt.Sprintf("[agy-dart sensitive-file] Command attempts to dump sensitive file '%s' (%s), blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", rawTarget, reason)), true
							}
						}
					}
				}
				continue
			}
			for _, absPath := range cands {
				if sens, reason := detectSensitiveResolved(string(absPath)); sens {
					return Deny(fmt.Sprintf("[agy-dart sensitive-file] Command attempts to dump sensitive file '%s' (%s), blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", cleanTarget, reason)), true
				}
			}
		}
	}

	unquotedNoStderr := stripQuotedLiterals(cmdNormalized)
	hasLimiter := parentCtx.isScalarOutput ||
		parentCtx.isOuterLimitedPipe ||
		hasBoundedPSFlagLimiter(unquotedNoStderr) ||
		hasBoundedPipeLimiter(unquotedNoStderr) ||
		stdoutRedirectRE.MatchString(unquotedNoStderr)
	if hasLimiter {
		return PreToolVerdict{}, false
	}

	hasFilteredLoopPipe := filteredLoopPipeRE.MatchString(unquotedNoStderr) || parentCtx.hasOuterSummaryLimiter

	maxBytes := int64(rt.Config.ShellDumpMaxBytes)
	var cumulativeNonExemptBytes int64
	for _, rawTarget := range rawTargets {
		if strings.ContainsAny(rawTarget, "*?") {
			return Deny(fmt.Sprintf("[agy-dart protection] Wildcard file dump ('%s') risks flooding the context window. Use ctx_execute or append '| Select-Object -First 50'.", rawTarget)), true
		}
		cleanTarget := expandShellDumpPath(rt, rawTarget)
		checked := false
		var maxNonExemptSize int64
		sawNonExempt := false
		if cleanTarget != "" {
			for _, absPath := range resolveDumpTargetCandidates(cwdRaw, cleanTarget, verb) {
				info, sErr := os.Stat(string(absPath))
				if sErr != nil {
					continue
				}
				checked = true
				if isAgentInstructionFile(rawTarget, string(absPath)) {
					if realPath, rErr := filepath.EvalSymlinks(string(absPath)); rErr != nil || isAgentInstructionFile(realPath, realPath) {
						continue
					}
				}
				if !info.IsDir() {
					sawNonExempt = true
					if info.Size() > maxNonExemptSize {
						maxNonExemptSize = info.Size()
					}
				}
			}
		}
		if sawNonExempt {
			cumulativeNonExemptBytes += maxNonExemptSize
			if maxBytes > 0 && (maxNonExemptSize > maxBytes || cumulativeNonExemptBytes > maxBytes) {
				reportSize := max(maxNonExemptSize, cumulativeNonExemptBytes)
				return Deny(fmt.Sprintf("[agy-dart protection] Command attempts an un-paged dump of '%s' (%d bytes), exceeding the %d-byte shell dump limit. Use ctx_execute or append '| Select-Object -First 50' / '-Head 50'.", cleanTarget, reportSize, maxBytes)), true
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
			return Deny(fmt.Sprintf("[agy-dart protection] Command matches an un-paged file dump ('%s') that could flood the context window. Use ctx_execute or append '| Select-Object -First 50' / '| head -n 50'.", rawTarget)), true
		}
	}

	return PreToolVerdict{}, false
}

func unescapePOSIXBackslash(s string) string {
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

func resolveDumpTargetCandidates(cwdRaw, cleanTarget, verb string) []pathutil.Abs {
	var out []pathutil.Abs
	addUnique := func(candidate string) {
		if resolved, err := pathutil.Resolve(cwdRaw, candidate); err == nil {
			for _, existing := range out {
				if existing == resolved {
					return
				}
			}
			out = append(out, resolved)
		}
	}
	addUnique(cleanTarget)
	if strings.Contains(cleanTarget, `\`) {
		if runtime.GOOS != "windows" && (verb == "get-content" || verb == "gc") {
			alt := strings.ReplaceAll(cleanTarget, `\`, "/")
			for strings.Contains(alt, "//") {
				alt = strings.ReplaceAll(alt, "//", "/")
			}
			addUnique(alt)
		}
		if runtime.GOOS != "windows" || verb == "cat" {
			addUnique(unescapePOSIXBackslash(cleanTarget))
		}
	}
	return out
}

func hasClosingBacktickBeforeQuote(s string, start int) bool {
	for k := start; k < len(s); k++ {
		if s[k] == '\\' && k+1 < len(s) {
			k++
			continue
		}
		if s[k] == '`' {
			return true
		}
		if s[k] == '"' {
			return false
		}
	}
	return false
}

func scanDoubleQuotedEnd(s string, start int) int {
	i := start + 1
	inBacktick := false
	for i < len(s) {
		if inBacktick {
			if s[i] == '\\' && i+1 < len(s) {
				i += 2
				continue
			}
			if s[i] == '`' {
				inBacktick = false
			}
			i++
			continue
		}
		if s[i] == '\\' && i+1 < len(s) {
			i += 2
			continue
		}
		if s[i] == '`' && i+1 < len(s) {
			if s[i+1] == '"' || s[i+1] == '`' || s[i+1] == '$' {
				i += 2
				continue
			}
			if hasClosingBacktickBeforeQuote(s, i+1) {
				inBacktick = true
				i++
				continue
			}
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
			i++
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

func leadingShellToken(s string) (rawTok string, deobf string, rest string, ok bool) {
	if s == "" {
		return "", "", "", false
	}
	n := len(s)
	i := 0
	var quote byte
	for i < n {
		ch := s[i]
		if quote != 0 {
			if quote == '"' && ch == '\\' && i+1 < n {
				i += 2
				continue
			}
			if ch == quote {
				quote = 0
			}
			i++
			continue
		}
		if ch == '"' || ch == '\'' {
			quote = ch
			i++
			continue
		}
		if ch == '\\' && i+1 < n {
			i += 2
			continue
		}
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '<' || ch == '>' || ch == '|' || ch == ';' || ch == '&' {
			break
		}
		i++
	}
	if i == 0 || quote != 0 {
		return "", "", "", false
	}
	rawTok = s[:i]
	var b strings.Builder
	b.Grow(len(rawTok))
	for j := 0; j < len(rawTok); j++ {
		if rawTok[j] == '"' || rawTok[j] == '\'' {
			continue
		}
		if rawTok[j] == '\\' && j+1 < len(rawTok) {
			j++
			b.WriteByte(rawTok[j])
			continue
		}
		b.WriteByte(rawTok[j])
	}
	return rawTok, b.String(), s[i:], true
}

func shellTokenBase(tok string) string {
	idx := strings.LastIndexAny(tok, `/\`)
	if idx >= 0 {
		return tok[idx+1:]
	}
	return tok
}

func stripShellWrapperPrefix(s string) (string, bool) {
	_, deobf, rest, ok := leadingShellToken(s)
	if !ok {
		return s, false
	}
	base := strings.ToLower(shellTokenBase(deobf))
	after := strings.TrimLeft(rest, " \t\r\n")
	switch base {
	case "env", "env.exe":
		for after != "" {
			rawOpt, opt, optRest, ok := leadingShellToken(after)
			if !ok {
				break
			}
			if opt == "--" {
				return strings.TrimLeft(optRest, " \t\r\n"), true
			}
			if strings.HasPrefix(rawOpt, "--") {
				flagName := opt
				val := ""
				hasEq := false
				if eq := strings.IndexByte(rawOpt, '='); eq != -1 {
					flagName = rawOpt[:eq]
					val = rawOpt[eq+1:]
					hasEq = true
				}
				if flagName == "--unset" || flagName == "--chdir" {
					if hasEq {
						after = strings.TrimLeft(optRest, " \t\r\n")
						continue
					}
					next := strings.TrimLeft(optRest, " \t\r\n")
					_, _, nextRest, ok2 := leadingShellToken(next)
					if !ok2 {
						return s, false
					}
					after = strings.TrimLeft(nextRest, " \t\r\n")
					continue
				}
				if len(flagName) >= len("--s") && strings.HasPrefix("--split-string", flagName) {
					trailing := strings.TrimLeft(optRest, " \t\r\n")
					payload := val
					if !hasEq {
						rawPayload, _, payloadRest, ok2 := leadingShellToken(trailing)
						if !ok2 {
							return s, false
						}
						payload = rawPayload
						trailing = strings.TrimLeft(payloadRest, " \t\r\n")
					}
					unwrapped := unquoteShellScriptArg(payload)
					if trailing != "" {
						return unwrapped + " " + trailing, true
					}
					return unwrapped, true
				}
				after = strings.TrimLeft(optRest, " \t\r\n")
				continue
			}
			if strings.HasPrefix(rawOpt, "-") && len(rawOpt) > 1 {
				chars := rawOpt[1:]
				consumedNext := false
				for j := 0; j < len(chars); j++ {
					ch := chars[j]
					if ch == 'S' {
						trailing := strings.TrimLeft(optRest, " \t\r\n")
						payload := chars[j+1:]
						if payload == "" {
							rawPayload, _, payloadRest, ok2 := leadingShellToken(trailing)
							if !ok2 {
								return s, false
							}
							payload = rawPayload
							trailing = strings.TrimLeft(payloadRest, " \t\r\n")
						}
						unwrapped := unquoteShellScriptArg(payload)
						if trailing != "" {
							return unwrapped + " " + trailing, true
						}
						return unwrapped, true
					}
					if ch == 'u' || ch == 'C' {
						if j == len(chars)-1 {
							next := strings.TrimLeft(optRest, " \t\r\n")
							_, _, nextRest, ok2 := leadingShellToken(next)
							if !ok2 {
								return s, false
							}
							after = strings.TrimLeft(nextRest, " \t\r\n")
							consumedNext = true
						}
						break
					}
				}
				if !consumedNext {
					after = strings.TrimLeft(optRest, " \t\r\n")
				}
				continue
			}
			if posixEnvAssignPrefixRE.MatchString(after) {
				after = strings.TrimLeft(optRest, " \t\r\n")
				continue
			}
			break
		}
		if after != "" && after != s {
			return after, true
		}
	case "command":
		for after != "" {
			_, opt, optRest, ok := leadingShellToken(after)
			if !ok {
				break
			}
			if opt == "-v" || opt == "-V" {
				return s, false
			}
			if opt == "--" {
				return strings.TrimLeft(optRest, " \t\r\n"), true
			}
			if opt == "-p" {
				after = strings.TrimLeft(optRest, " \t\r\n")
				continue
			}
			break
		}
		if after != "" && after != s {
			return after, true
		}
	case "exec":
		for after != "" {
			_, opt, optRest, ok := leadingShellToken(after)
			if !ok {
				break
			}
			if opt == "--" {
				return strings.TrimLeft(optRest, " \t\r\n"), true
			}
			if opt == "-a" {
				next := strings.TrimLeft(optRest, " \t\r\n")
				_, _, nextRest, ok2 := leadingShellToken(next)
				if !ok2 {
					return s, false
				}
				after = strings.TrimLeft(nextRest, " \t\r\n")
				continue
			}
			if opt == "-c" || opt == "-l" || opt == "-cl" || opt == "-lc" {
				after = strings.TrimLeft(optRest, " \t\r\n")
				continue
			}
			break
		}
		if after != "" && after != s {
			return after, true
		}
	}
	return s, false
}

func deobfuscateLeadingDumpVerb(s string) string {
	rawTok, deobf, rest, ok := leadingShellToken(s)
	if !ok {
		return s
	}
	base := shellTokenBase(deobf)
	if base != rawTok && bareDumpVerbTokenRE.MatchString(base) {
		return base + rest
	}
	return s
}

func normalizeShellDumpCommandPrefix(cmd string) string {
	s := strings.TrimSpace(cmd)
	for iter := 0; s != "" && iter < maxShellDumpInspectDepth+2; iter++ {
		prev := s
		if s[0] == '&' && len(s) > 1 && s[1] != '&' {
			s = strings.TrimLeft(s[1:], " \t\r\n")
		}
		if loc := posixEnvAssignPrefixRE.FindStringIndex(s); loc != nil {
			s = strings.TrimLeft(s[loc[1]:], " \t\r\n")
		}
		if unwrapped, changed := stripShellWrapperPrefix(s); changed {
			s = unwrapped
			continue
		}
		if m := quotedDumpVerbRE.FindStringSubmatchIndex(s); m != nil {
			verbStart, verbEnd := m[2], m[3]
			quoteEnd := m[3] + 1
			if verbStart < 0 {
				verbStart, verbEnd = m[4], m[5]
				quoteEnd = m[5] + 1
			}
			s = s[verbStart:verbEnd] + s[quoteEnd:]
		}
		s = deobfuscateLeadingDumpVerb(s)
		if s == prev {
			break
		}
	}
	return s
}

func hasBoundedPSFlagLimiter(cmd string) bool {
	for _, m := range psFlagLimiterRE.FindAllStringSubmatch(cmd, -1) {
		if len(m) < 2 {
			continue
		}
		n, err := strconv.Atoi(m[1])
		if err == nil && n >= 0 && n <= maxBoundedLimiterLines {
			return true
		}
	}
	return false
}

func parseHeadTailCount(raw string) (int64, error) {
	if raw == "" || strings.HasPrefix(raw, "+") || strings.HasPrefix(raw, "-") {
		return 0, fmt.Errorf("unbounded head/tail count %q", raw)
	}
	digitEnd := 0
	for digitEnd < len(raw) && raw[digitEnd] >= '0' && raw[digitEnd] <= '9' {
		digitEnd++
	}
	if digitEnd == 0 {
		return 0, fmt.Errorf("invalid head/tail count %q", raw)
	}
	n, err := strconv.ParseInt(raw[:digitEnd], 10, 64)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("invalid head/tail integer %q", raw)
	}
	suffix := raw[digitEnd:]
	var mult int64 = 1
	switch suffix {
	case "", "c":
		mult = 1
	case "b":
		mult = 512
	case "kB", "KB":
		mult = 1000
	case "k", "K", "KiB":
		mult = 1024
	case "MB":
		mult = 1000 * 1000
	case "m", "M", "MiB":
		mult = 1024 * 1024
	case "GB":
		mult = 1000 * 1000 * 1000
	case "g", "G", "GiB":
		mult = 1024 * 1024 * 1024
	default:
		return 0, fmt.Errorf("unsupported head/tail suffix %q", suffix)
	}
	if mult > 1 && n > math.MaxInt64/mult {
		return 0, fmt.Errorf("head/tail count overflow %q", raw)
	}
	return n * mult, nil
}

func isBoundedHeadTailStage(stage string) bool {
	matches := headTailCountRE.FindAllStringSubmatch(stage, -1)
	if len(matches) == 0 {
		return !headTailExplicitFlagRE.MatchString(stage)
	}
	for _, m := range matches {
		flag := m[1]
		raw := m[2]
		if flag == "" {
			flag = m[3]
			raw = m[4]
		}
		total, err := parseHeadTailCount(raw)
		if err != nil || total < 0 {
			return false
		}
		limit := int64(maxBoundedLimiterLines)
		if strings.HasSuffix(strings.ToLower(flag), "c") || strings.EqualFold(flag, "--bytes") {
			limit = int64(defaultShellDumpMaxBytes)
		}
		if total > limit {
			return false
		}
	}
	return true
}

func isBoundedSelectStage(stage string) bool {
	matches := selectCountRE.FindAllStringSubmatch(stage, -1)
	if len(matches) == 0 {
		return false
	}
	for _, m := range matches {
		n, err := strconv.Atoi(m[1])
		if err != nil || n < 0 || n > maxBoundedLimiterLines {
			return false
		}
	}
	return true
}

func hasBoundedPipeLimiter(cmd string) bool {
	locs := pipeLimiterRE.FindAllStringSubmatchIndex(cmd, -1)
	for _, loc := range locs {
		if len(loc) < 4 {
			continue
		}
		stageStart := loc[2]
		stageEnd := len(cmd)
		for i := stageStart; i < len(cmd); i++ {
			if cmd[i] == '|' || cmd[i] == ';' || cmd[i] == '\r' || cmd[i] == '\n' {
				stageEnd = i
				break
			}
		}
		stage := cmd[stageStart:stageEnd]
		verbLower := strings.ToLower(cmd[loc[2]:loc[3]])
		switch {
		case verbLower == "head" || verbLower == "tail":
			if isBoundedHeadTailStage(stage) {
				return true
			}
		case verbLower == "select-object" || strings.HasPrefix(verbLower, "select"):
			if isBoundedSelectStage(stage) {
				return true
			}
		default:
			return true
		}
	}
	return false
}

func hasBoundedOuterSummaryLimiter(cmd string) bool {
	if !outerSummaryLimiterRE.MatchString(cmd) {
		return false
	}
	return hasBoundedPipeLimiter(cmd)
}

func unquoteShellScriptArg(raw string) string {
	s := strings.TrimSpace(raw)
	if len(s) < 2 {
		return s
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
			if ch == '\\' && i+1 < len(inner) && (inner[i+1] == '"' || inner[i+1] == '\\' || inner[i+1] == '$' || inner[i+1] == '`') {
				b.WriteByte(inner[i+1])
				i++
				continue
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
	pushNested := func(inner string, ctx shellDumpContext) {
		trimmed := strings.TrimSpace(inner)
		if trimmed != "" && trimmed != seg && len(trimmed) < len(seg) {
			nested = append(nested, nestedShellCmd{command: trimmed, ctx: ctx})
		}
	}

	if m := cmdExeSlashCRE.FindStringSubmatch(seg); m != nil {
		pushNested(unquoteShellScriptArg(m[1]), shellDumpContext{})
	}

	shellSeg := seg
	for iter := 0; iter < maxShellDumpInspectDepth+2; iter++ {
		trimmedSeg := strings.TrimLeft(shellSeg, " \t\r\n")
		if loc := posixEnvAssignPrefixRE.FindStringIndex(trimmedSeg); loc != nil {
			shellSeg = trimmedSeg[loc[1]:]
			continue
		}
		if next, changed := stripShellWrapperPrefix(trimmedSeg); changed && next != trimmedSeg {
			shellSeg = next
			continue
		}
		break
	}
	if m := shellLeadRE.FindStringSubmatchIndex(shellSeg); m != nil {
		shellName := strings.ToLower(shellSeg[m[2]:m[3]])
		isPs := shellName == "powershell" || shellName == "pwsh"
		psValFlags := map[string]bool{
			"-executionpolicy": true, "-ep": true, "-windowstyle": true, "-w": true,
			"-outputformat": true, "-of": true, "-inputformat": true, "-if": true,
		}
		posixValFlags := map[string]bool{
			"-o": true, "+o": true, "-O": true, "+O": true, "--rcfile": true, "--init-file": true,
		}
		pos := m[1]
		for pos < len(shellSeg) {
			for pos < len(shellSeg) && (shellSeg[pos] == ' ' || shellSeg[pos] == '\t' || shellSeg[pos] == '\r' || shellSeg[pos] == '\n') {
				pos++
			}
			if pos >= len(shellSeg) {
				break
			}
			tokStart := pos
			for pos < len(shellSeg) && shellSeg[pos] != ' ' && shellSeg[pos] != '\t' && shellSeg[pos] != '\r' && shellSeg[pos] != '\n' {
				if shellSeg[pos] == '"' {
					pos = scanDoubleQuotedEnd(shellSeg, pos)
				} else if shellSeg[pos] == '\'' {
					pos = scanSingleQuotedEnd(shellSeg, pos)
				} else {
					pos++
				}
			}
			tok := shellSeg[tokStart:pos]
			lowerTok := strings.ToLower(tok)
			if (isPs && (lowerTok == "-command" || lowerTok == "-c")) || (!isPs && isPosixShellCFlag(tok)) {
				cmdTail := strings.TrimLeft(shellSeg[pos:], " \t\r\n")
				if !isPs {
					if _, optAfter, restAfter, okAfter := leadingShellToken(cmdTail); okAfter && optAfter == "--" {
						cmdTail = strings.TrimLeft(restAfter, " \t\r\n")
					}
					if rawCmd, _, _, okCmd := leadingShellToken(cmdTail); okCmd && (strings.HasPrefix(rawCmd, "'") || strings.HasPrefix(rawCmd, "\"")) {
						cmdTail = rawCmd
					}
				}
				pushNested(unquoteShellScriptArg(cmdTail), shellDumpContext{})
				break
			}
			if (isPs && psValFlags[lowerTok]) || (!isPs && posixValFlags[tok]) {
				for pos < len(shellSeg) && (shellSeg[pos] == ' ' || shellSeg[pos] == '\t') {
					pos++
				}
				for pos < len(shellSeg) && shellSeg[pos] != ' ' && shellSeg[pos] != '\t' && shellSeg[pos] != '\r' && shellSeg[pos] != '\n' {
					if shellSeg[pos] == '"' {
						pos = scanDoubleQuotedEnd(shellSeg, pos)
					} else if shellSeg[pos] == '\'' {
						pos = scanSingleQuotedEnd(shellSeg, pos)
					} else {
						pos++
					}
				}
				continue
			}
			if !strings.HasPrefix(tok, "-") && (isPs || !strings.HasPrefix(tok, "+")) {
				break
			}
		}
	}

	n := len(seg)
	for i := 0; i < n; {
		ch := seg[i]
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
					if j+1 < innerEnd {
						j += 2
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
						isOuterLimitedPipe := outerLimitedPipeAfterRE.MatchString(afterBrace) && hasBoundedPipeLimiter(afterBrace)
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
					isOuterLimitedPipe := outerLimitedPipeAfterRE.MatchString(afterParen) && hasBoundedPipeLimiter(afterParen)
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

func isPosixShellCFlag(tok string) bool {
	return tok == "-c" || (strings.HasPrefix(tok, "-") && !strings.HasPrefix(tok, "--") && strings.ContainsRune(tok[1:], 'c'))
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
