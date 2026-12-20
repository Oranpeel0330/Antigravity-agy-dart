package hooks

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"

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
		if guard == "deny" || guard == "warn" {
			if sens, reason := detectSensitiveResolved(string(abs)); sens {
				if guard == "deny" {
					if !rt.Config.StallWatchdog || !rt.DBExists() {
						return Done(Deny(fmt.Sprintf("Sensitive file guard blocked read of %s (%s).", filepath.Base(string(abs)), reason)))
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
		if v, ok := maybeShellDumpDeny(rt, c, cmd); ok {
			if !rt.Config.StallWatchdog || !rt.DBExists() {
				return Done(v)
			}
			return Continue[PreToolVerdict]()
		}
		if hasSensitiveFallbackWarn(rt, c, cmd) {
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
	if v, ok := maybeShellDumpDeny(rt, c, cmd); ok {
		return v
	}
	if v, ok := maybeSensitiveFallbackWarn(rt, c, db, cmd); ok {
		return v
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

const (
	maxShellDumpInspectDepth = 6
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
	chdirs  []string
}

type shellWrapperMeta struct {
	usedEnvSplit bool
	hitDepthCap  bool
	chdirs       []string
}

type sensitiveFallbackHit struct {
	abs     pathutil.Abs
	label   string
	reason  string
	context string
}

func maybeShellDumpDeny(rt *Runtime, c Call, cmd string) (PreToolVerdict, bool) {
	return inspectShellDumpRecursive(rt, c.CwdRaw, cmd, 0, shellDumpContext{}, nil)
}

func hasSensitiveFallbackWarn(rt *Runtime, c Call, cmd string) bool {
	if !strings.EqualFold(strings.TrimSpace(rt.Config.SensitiveFileGuard), "warn") {
		return false
	}
	var hit sensitiveFallbackHit
	inspectShellDumpRecursive(rt, c.CwdRaw, cmd, 0, shellDumpContext{}, &hit)
	return hit.abs != ""
}

func maybeSensitiveFallbackWarn(rt *Runtime, c Call, db *store.DB, cmd string) (PreToolVerdict, bool) {
	if !strings.EqualFold(strings.TrimSpace(rt.Config.SensitiveFileGuard), "warn") {
		return PreToolVerdict{}, false
	}
	var hit sensitiveFallbackHit
	inspectShellDumpRecursive(rt, c.CwdRaw, cmd, 0, shellDumpContext{}, &hit)
	if hit.abs == "" {
		return PreToolVerdict{}, false
	}
	sum := sha256.Sum256([]byte(c.CwdRaw + "\x00" + strings.TrimSpace(cmd)))
	confirmScope := pathutil.Abs("cmd-warn:" + hex.EncodeToString(sum[:]))
	confirmKey := store.KeySensitiveReadConfirm(string(c.ID.Session), confirmScope)
	if prev, ok, _ := store.GetMeta(db.Q, confirmKey); !ok || rt.Now()-prev.Ts > defaultConfirmTTLMs {
		_ = store.SetMeta(db.Q, confirmKey, store.Timed[int]{V: 1, Ts: rt.Now()})
		msg := fmt.Sprintf("[agy-dart sensitive-file] Command %s and references sensitive file '%s' (%s). Re-run the exact same command to confirm.", hit.context, hit.label, hit.reason)
		if hit.label == "" {
			msg = fmt.Sprintf("[agy-dart sensitive-file] Command %s and %s. Re-run the exact same command to confirm.", hit.context, hit.reason)
		}
		return Deny(msg), true
	}
	return PreToolVerdict{}, false
}

func inspectShellDumpRecursive(rt *Runtime, cwdRaw, cmd string, depth int, parentCtx shellDumpContext, warnOut *sensitiveFallbackHit) (PreToolVerdict, bool) {
	if warnOut != nil && warnOut.abs != "" {
		return PreToolVerdict{}, false
	}
	if depth >= maxShellDumpInspectDepth {
		extraDirs, budgetExceeded := collectFallbackExistingDirs(rt, cmd, cwdRaw, cwdRaw)
		fbCwds := mergeUniqueDirs([]string{cwdRaw}, extraDirs)
		for _, dir := range fbCwds {
			if v, deny := checkSensitiveFallback(rt, dir, cmd, "exceeds wrapper/recursion depth limit", warnOut); deny {
				return v, true
			}
			if warnOut != nil && warnOut.abs != "" {
				return PreToolVerdict{}, false
			}
		}
		if budgetExceeded {
			if v, deny := checkSensitiveFallbackBudget(rt, "exceeds wrapper/recursion depth limit", warnOut); deny {
				return v, true
			}
		}
		return PreToolVerdict{}, false
	}
	cleanCmd := strings.TrimSpace(cmd)
	if cleanCmd == "" {
		return PreToolVerdict{}, false
	}

	unquotedFull := stripQuotedLiterals(cleanCmd)
	hasOuterSummaryLimiter := outerSummaryLimiterRE.MatchString(unquotedFull)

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

		if v, deny := inspectSingleShellDumpSegment(rt, activeCwd, seg, segCtx, warnOut); deny {
			return v, true
		}
		if warnOut != nil && warnOut.abs != "" {
			return PreToolVerdict{}, false
		}

		if depth+1 < maxShellDumpInspectDepth {
			for _, nestedItem := range extractNestedShellCommands(seg) {
				mergedCtx := shellDumpContext{
					isScalarOutput:         nestedItem.ctx.isScalarOutput || segCtx.isScalarOutput,
					isOuterLimitedPipe:     nestedItem.ctx.isOuterLimitedPipe || segCtx.isOuterLimitedPipe,
					isCapturedExpr:         nestedItem.ctx.isCapturedExpr || segCtx.isCapturedExpr,
					hasOuterSummaryLimiter: segCtx.hasOuterSummaryLimiter || nestedItem.ctx.isOuterLimitedPipe,
				}
				nestedCwd := resolveWrapperCwd(rt, activeCwd, nestedItem.chdirs)
				if v, deny := inspectShellDumpRecursive(rt, nestedCwd, nestedItem.command, depth+1, mergedCtx, warnOut); deny {
					return v, true
				}
				if warnOut != nil && warnOut.abs != "" {
					return PreToolVerdict{}, false
				}
			}
			stages := splitTopLevelPipelineStages(seg)
			for i := 1; i < len(stages); i++ {
				tailLimited := false
				if i+1 < len(stages) {
					tailPipe := "| " + strings.Join(stages[i+1:], " | ")
					tailLimited = pipeLimiterRE.MatchString(stripQuotedLiterals(tailPipe))
				}
				stageCtx := shellDumpContext{
					isScalarOutput:         segCtx.isScalarOutput,
					isOuterLimitedPipe:     segCtx.isOuterLimitedPipe || tailLimited,
					isCapturedExpr:         segCtx.isCapturedExpr,
					hasOuterSummaryLimiter: segCtx.hasOuterSummaryLimiter || tailLimited,
				}
				if v, deny := inspectShellDumpRecursive(rt, activeCwd, stages[i], depth+1, stageCtx, warnOut); deny {
					return v, true
				}
				if warnOut != nil && warnOut.abs != "" {
					return PreToolVerdict{}, false
				}
			}
		} else {
			for _, nestedItem := range extractNestedShellCommands(seg) {
				nestedCwd := resolveWrapperCwd(rt, activeCwd, nestedItem.chdirs)
				extraDirs, budgetExceeded := collectFallbackExistingDirs(rt, nestedItem.command, activeCwd, nestedCwd)
				fbCwds := mergeUniqueDirs([]string{nestedCwd}, extraDirs)
				for _, dir := range fbCwds {
					if v, deny := checkSensitiveFallback(rt, dir, nestedItem.command, "exceeds wrapper/recursion depth limit", warnOut); deny {
						return v, true
					}
					if warnOut != nil && warnOut.abs != "" {
						return PreToolVerdict{}, false
					}
				}
				if budgetExceeded {
					if v, deny := checkSensitiveFallbackBudget(rt, "exceeds wrapper/recursion depth limit", warnOut); deny {
						return v, true
					}
					if warnOut != nil && warnOut.abs != "" {
						return PreToolVerdict{}, false
					}
				}
			}
			stages := splitTopLevelPipelineStages(seg)
			for i := 1; i < len(stages); i++ {
				extraDirs, budgetExceeded := collectFallbackExistingDirs(rt, stages[i], activeCwd, activeCwd)
				fbCwds := mergeUniqueDirs([]string{activeCwd}, extraDirs)
				for _, dir := range fbCwds {
					if v, deny := checkSensitiveFallback(rt, dir, stages[i], "exceeds wrapper/recursion depth limit", warnOut); deny {
						return v, true
					}
					if warnOut != nil && warnOut.abs != "" {
						return PreToolVerdict{}, false
					}
				}
				if budgetExceeded {
					if v, deny := checkSensitiveFallbackBudget(rt, "exceeds wrapper/recursion depth limit", warnOut); deny {
						return v, true
					}
					if warnOut != nil && warnOut.abs != "" {
						return PreToolVerdict{}, false
					}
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

func resolveWrapperCwd(rt *Runtime, baseCwd string, chdirs []string) string {
	cur := baseCwd
	for _, rawDir := range chdirs {
		dir := expandShellDumpPath(rt, rawDir)
		if dir == "" {
			continue
		}
		if resolved, err := pathutil.Resolve(cur, dir); err == nil {
			cur = string(resolved)
		}
	}
	return cur
}

func stripShellCommandWrappers(cmd string) (string, shellWrapperMeta) {
	s := strings.TrimSpace(cmd)
	var meta shellWrapperMeta
	for depth := 0; depth < 8 && s != ""; depth++ {
		tok, restPos := readShellLeadToken(s)
		if tok == "" {
			return "", meta
		}
		base := shellCmdBase(tok)
		rest := strings.TrimSpace(s[restPos:])
		if isShellAssignment(tok) {
			s = rest
			continue
		}
		switch base {
		case "env":
			next, envMeta := skipEnvWrapperArgs(rest)
			meta.usedEnvSplit = meta.usedEnvSplit || envMeta.usedEnvSplit
			meta.hitDepthCap = meta.hitDepthCap || envMeta.hitDepthCap
			if len(envMeta.chdirs) > 0 {
				meta.chdirs = append(meta.chdirs, envMeta.chdirs...)
			}
			if next == "" || next == s {
				return "", meta
			}
			if envMeta.hitDepthCap {
				return next, meta
			}
			s = next
		case "command":
			next, inspectOnly := skipCommandWrapperArgs(rest)
			if inspectOnly || next == "" || next == s {
				return "", meta
			}
			s = next
		case "exec":
			next := skipExecWrapperArgs(rest)
			if next == "" || next == s {
				return "", meta
			}
			s = next
		case "nohup":
			next := skipNohupWrapperArgs(rest)
			if next == "" || next == s {
				return "", meta
			}
			s = next
		default:
			return s, meta
		}
	}
	if s != "" {
		meta.hitDepthCap = true
	}
	return s, meta
}

func decodeAnsiCQuote(s string, start int) (string, int) {
	n := len(s)
	if start+1 >= n || s[start] != '$' || s[start+1] != '\'' {
		return "", start
	}
	var b strings.Builder
	i := start + 2
	for i < n {
		ch := s[i]
		if ch == '\'' {
			return b.String(), i + 1
		}
		if ch == '\\' && i+1 < n {
			next := s[i+1]
			switch next {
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
			case '\\', '\'', '"', '?':
				b.WriteByte(next)
				i += 2
			case 'x':
				j := i + 2
				for j < n && j < i+4 && isHexDigit(s[j]) {
					j++
				}
				if j > i+2 {
					if v, err := strconv.ParseUint(s[i+2:j], 16, 8); err == nil {
						b.WriteByte(byte(v))
						i = j
						continue
					}
				}
				b.WriteByte(ch)
				b.WriteByte(next)
				i += 2
			case 'u', 'U':
				maxDigits := 4
				if next == 'U' {
					maxDigits = 8
				}
				j := i + 2
				for j < n && j < i+2+maxDigits && isHexDigit(s[j]) {
					j++
				}
				if j > i+2 {
					if v, err := strconv.ParseUint(s[i+2:j], 16, 32); err == nil {
						b.WriteRune(rune(v))
						i = j
						continue
					}
				}
				b.WriteByte(ch)
				b.WriteByte(next)
				i += 2
			case 'c':
				if i+2 < n {
					b.WriteByte(s[i+2] & 0x1f)
					i += 3
					continue
				}
				b.WriteByte(ch)
				b.WriteByte(next)
				i += 2
			case '0', '1', '2', '3', '4', '5', '6', '7':
				j := i + 1
				for j < n && j < i+4 && s[j] >= '0' && s[j] <= '7' {
					j++
				}
				if v, err := strconv.ParseUint(s[i+1:j], 8, 16); err == nil {
					b.WriteByte(byte(v))
					i = j
					continue
				}
				b.WriteByte(ch)
				b.WriteByte(next)
				i += 2
			default:
				// Bash preserves unknown ANSI-C escapes like \_ literally so env -S sees them.
				b.WriteByte(ch)
				b.WriteByte(next)
				i += 2
			}
			continue
		}
		b.WriteByte(ch)
		i++
	}
	return b.String(), n
}

func isHexDigit(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'a' && b <= 'f') || (b >= 'A' && b <= 'F')
}

func readShellRawToken(s string) string {
	n := len(s)
	i := 0
	for i < n && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n') {
		i++
	}
	start := i
	for i < n && s[i] != ' ' && s[i] != '\t' && s[i] != '\r' && s[i] != '\n' {
		if s[i] == '$' && i+1 < n && s[i+1] == '\'' {
			_, i = decodeAnsiCQuote(s, i)
			continue
		}
		if s[i] == '"' {
			i = scanDoubleQuotedEnd(s, i)
			continue
		}
		if s[i] == '\'' {
			i = scanSingleQuotedEnd(s, i)
			continue
		}
		if s[i] == '\\' && i+1 < n {
			i += 2
			continue
		}
		i++
	}
	return s[start:i]
}

func readShellLeadToken(s string) (string, int) {
	n := len(s)
	i := 0
	for i < n && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n') {
		i++
	}
	if i >= n {
		return "", i
	}
	var b strings.Builder
	var quote byte
	for i < n {
		ch := s[i]
		if quote != 0 {
			if quote == '"' {
				// POSIX double quotes only escape ", \, $, `, and line continuations.
				if ch == '\\' && i+1 < n {
					next := s[i+1]
					if next == '\n' {
						i += 2
						continue
					}
					if next == '\r' && i+2 < n && s[i+2] == '\n' {
						i += 3
						continue
					}
					if next == '"' || next == '\\' || next == '$' || next == '`' {
						b.WriteByte(next)
						i += 2
						continue
					}
					b.WriteByte(ch)
					i++
					continue
				}
				if ch == '`' && i+1 < n && (s[i+1] == '"' || s[i+1] == '`' || s[i+1] == '$') {
					b.WriteByte(s[i+1])
					i += 2
					continue
				}
			}
			if ch == quote {
				quote = 0
				i++
				continue
			}
			b.WriteByte(ch)
			i++
			continue
		}
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '<' || ch == '>' || ch == '|' || ch == ';' || ch == '&' {
			break
		}
		if ch == '$' && i+1 < n && s[i+1] == '\'' {
			decoded, nextIdx := decodeAnsiCQuote(s, i)
			b.WriteString(decoded)
			i = nextIdx
			continue
		}
		if ch == '\'' || ch == '"' {
			quote = ch
			i++
			continue
		}
		if ch == '\\' && i+1 < n {
			i++
			b.WriteByte(s[i])
			i++
			continue
		}
		b.WriteByte(ch)
		i++
	}
	return b.String(), i
}

func shellCmdBase(tok string) string {
	s := strings.ToLower(strings.TrimSpace(tok))
	if idx := strings.LastIndexAny(s, `/\`); idx >= 0 {
		s = s[idx+1:]
	}
	return strings.TrimSuffix(s, ".exe")
}

func isShellAssignment(tok string) bool {
	eq := strings.IndexByte(tok, '=')
	if eq <= 0 {
		return false
	}
	for i := 0; i < eq; i++ {
		c := tok[i]
		ok := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || (i > 0 && c >= '0' && c <= '9')
		if !ok {
			return false
		}
	}
	return true
}

func expandEnvSplitString(raw string) string {
	var b strings.Builder
	b.Grow(len(raw))
	var quote byte
	for i := 0; i < len(raw); i++ {
		ch := raw[i]
		if quote == '\'' {
			if ch == '\'' {
				quote = 0
			}
			b.WriteByte(ch)
			continue
		}
		if ch == '\\' && i+1 < len(raw) {
			next := raw[i+1]
			switch next {
			case '_':
				b.WriteByte(' ')
			case 'c':
				return b.String()
			case 't':
				b.WriteByte('\t')
			case 'n':
				b.WriteByte('\n')
			case 'r':
				b.WriteByte('\r')
			case 'f':
				b.WriteByte('\f')
			case 'v':
				b.WriteByte('\v')
			case '#':
				b.WriteByte('#')
			default:
				b.WriteByte(ch)
				b.WriteByte(next)
			}
			i++
			continue
		}
		if quote == '"' {
			if ch == '"' {
				quote = 0
			}
			b.WriteByte(ch)
			continue
		}
		if ch == '#' && (i == 0 || raw[i-1] == ' ' || raw[i-1] == '\t') {
			break
		}
		if ch == '\'' || ch == '"' {
			quote = ch
		}
		b.WriteByte(ch)
	}
	return b.String()
}

func prependEnvSplitArgs(splitRaw, afterArg string) string {
	expanded := strings.TrimSpace(expandEnvSplitString(splitRaw))
	switch {
	case expanded == "":
		return afterArg
	case afterArg == "":
		return expanded
	default:
		return expanded + " " + afterArg
	}
}

func matchGNUEnvLongOpt(name, full, minPrefix string) bool {
	return len(name) >= len(minPrefix) && strings.HasPrefix(full, name) && strings.HasPrefix(name, minPrefix)
}

const maxLinearEnvSteps = 512

func skipEnvWrapperArgs(rest string) (out string, meta shellWrapperMeta) {
	s := rest
	afterDash := false
	var lastChdir string
	defer func() {
		if lastChdir != "" {
			meta.chdirs = []string{lastChdir}
		}
	}()
	steps := 0
	for s != "" {
		steps++
		if steps > maxLinearEnvSteps {
			meta.hitDepthCap = true
			return s, meta
		}
		tok, nextPos := readShellLeadToken(s)
		if tok == "" {
			return "", meta
		}
		rem := strings.TrimSpace(s[nextPos:])
		if !afterDash {
			if tok == "--" || tok == "-" {
				afterDash = true
				s = rem
				continue
			}
			if strings.HasPrefix(tok, "--") && len(tok) > 2 {
				optName, optVal, hasEq := strings.Cut(tok[2:], "=")
				switch {
				case !hasEq && (matchGNUEnvLongOpt(optName, "ignore-environment", "ignore-e") ||
					matchGNUEnvLongOpt(optName, "null", "n") ||
					matchGNUEnvLongOpt(optName, "debug", "deb") ||
					matchGNUEnvLongOpt(optName, "list-signal-handling", "l")):
					s = rem
					continue
				case matchGNUEnvLongOpt(optName, "block-signal", "b") ||
					matchGNUEnvLongOpt(optName, "default-signal", "def") ||
					matchGNUEnvLongOpt(optName, "ignore-signal", "ignore-s"):
					s = rem
					continue
				case matchGNUEnvLongOpt(optName, "unset", "u"):
					if hasEq {
						s = rem
					} else {
						_, skipPos := readShellLeadToken(rem)
						s = strings.TrimSpace(rem[skipPos:])
					}
					continue
				case matchGNUEnvLongOpt(optName, "chdir", "c"):
					if hasEq {
						if optVal != "" {
							lastChdir = optVal
						}
						s = rem
					} else {
						dir, skipPos := readShellLeadToken(rem)
						if dir != "" {
							lastChdir = dir
						}
						s = strings.TrimSpace(rem[skipPos:])
					}
					continue
				case matchGNUEnvLongOpt(optName, "split-string", "s"):
					meta.usedEnvSplit = true
					var next string
					if hasEq {
						next = prependEnvSplitArgs(optVal, rem)
					} else {
						splitVal, skipPos := readShellLeadToken(rem)
						afterArg := strings.TrimSpace(rem[skipPos:])
						next = prependEnvSplitArgs(splitVal, afterArg)
					}
					if len(next) >= len(s) {
						meta.hitDepthCap = true
						return s, meta
					}
					s = next
					continue
				}
				return s, meta
			}
			if strings.HasPrefix(tok, "-") && len(tok) > 1 {
				consumed := false
				known := true
				for j := 1; j < len(tok); j++ {
					switch tok[j] {
					case 'i', '0', 'v':
						continue
					case 'S':
						meta.usedEnvSplit = true
						var next string
						if j+1 < len(tok) {
							next = prependEnvSplitArgs(tok[j+1:], rem)
						} else {
							splitVal, skipPos := readShellLeadToken(rem)
							afterArg := strings.TrimSpace(rem[skipPos:])
							next = prependEnvSplitArgs(splitVal, afterArg)
						}
						if len(next) >= len(s) {
							meta.hitDepthCap = true
							return s, meta
						}
						s = next
						consumed = true
					case 'u':
						if j+1 < len(tok) {
							s = rem
						} else {
							_, skipPos := readShellLeadToken(rem)
							s = strings.TrimSpace(rem[skipPos:])
						}
						consumed = true
					case 'C':
						if j+1 < len(tok) {
							if dir := tok[j+1:]; dir != "" {
								lastChdir = dir
							}
							s = rem
						} else {
							dir, skipPos := readShellLeadToken(rem)
							if dir != "" {
								lastChdir = dir
							}
							s = strings.TrimSpace(rem[skipPos:])
						}
						consumed = true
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
					s = rem
					continue
				}
				return s, meta
			}
		}
		if isShellAssignment(tok) {
			s = rem
			continue
		}
		return s, meta
	}
	return "", meta
}

func skipNohupWrapperArgs(rest string) string {
	s := rest
	for s != "" {
		tok, nextPos := readShellLeadToken(s)
		if tok == "" {
			return ""
		}
		rem := strings.TrimSpace(s[nextPos:])
		if tok == "--" {
			return rem
		}
		return s
	}
	return ""
}

func skipCommandWrapperArgs(rest string) (string, bool) {
	s := rest
	for s != "" {
		tok, nextPos := readShellLeadToken(s)
		if tok == "" {
			return "", false
		}
		rem := strings.TrimSpace(s[nextPos:])
		if tok == "--" {
			return rem, false
		}
		if strings.HasPrefix(tok, "-") && !strings.HasPrefix(tok, "--") && len(tok) > 1 {
			if strings.ContainsAny(tok[1:], "vV") {
				return "", true
			}
			s = rem
			continue
		}
		return s, false
	}
	return "", false
}

func skipExecWrapperArgs(rest string) string {
	s := rest
	for s != "" {
		tok, nextPos := readShellLeadToken(s)
		if tok == "" {
			return ""
		}
		rem := strings.TrimSpace(s[nextPos:])
		if tok == "--" {
			return rem
		}
		if tok == "-a" {
			_, skipPos := readShellLeadToken(rem)
			s = strings.TrimSpace(rem[skipPos:])
			continue
		}
		if strings.HasPrefix(tok, "-") && len(tok) > 1 {
			s = rem
			continue
		}
		return s
	}
	return ""
}

func isFallbackDelimiter(b byte) bool {
	switch b {
	case ' ', '\t', '\n', '\r', '\f', '\v', '"', '\'', '`', '=', ';', '|', '&', '<', '>', '(', ')', '{', '}', ',':
		return true
	}
	return false
}

func isWindowsDriveColon(s string, idx int) bool {
	if idx <= 0 || idx+1 >= len(s) {
		return false
	}
	drive := s[idx-1]
	isAlpha := (drive >= 'a' && drive <= 'z') || (drive >= 'A' && drive <= 'Z')
	if !isAlpha || (s[idx+1] != '\\' && s[idx+1] != '/') {
		return false
	}
	return idx == 1 || isFallbackDelimiter(s[idx-2])
}

func isEnvPrefixColon(s string, idx int) bool {
	if idx >= 4 && strings.EqualFold(s[idx-4:idx], "$env") && (idx == 4 || isFallbackDelimiter(s[idx-5])) {
		return true
	}
	return idx >= 5 && strings.EqualFold(s[idx-5:idx], "${env") && (idx == 5 || isFallbackDelimiter(s[idx-6]))
}

func splitEnvFallbackTokens(s string) []string {
	var out []string
	start := -1
	for i := 0; i < len(s); i++ {
		ch := s[i]
		sep := isFallbackDelimiter(ch) || (ch == ':' && !isWindowsDriveColon(s, i) && !isEnvPrefixColon(s, i))
		if sep {
			if start >= 0 {
				out = append(out, s[start:i])
				start = -1
			}
			continue
		}
		if start < 0 {
			start = i
		}
	}
	if start >= 0 {
		out = append(out, s[start:])
	}
	return out
}

func decodeAnsiCSpans(s string) string {
	if !strings.Contains(s, "$'") {
		return s
	}
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); {
		if s[i] == '$' && i+1 < len(s) && s[i+1] == '\'' {
			decoded, nextIdx := decodeAnsiCQuote(s, i)
			b.WriteString(decoded)
			i = nextIdx
			continue
		}
		b.WriteByte(s[i])
		i++
	}
	return b.String()
}

func peelEnvEscapeLayer(s string) string {
	cur := decodeAnsiCSpans(s)
	var b strings.Builder
	b.Grow(len(cur))
	for i := 0; i < len(cur); i++ {
		if cur[i] == '\\' && i+1 < len(cur) {
			next := cur[i+1]
			switch next {
			case '_', 't', 'n', 'r', 'f', 'v', 'c':
				b.WriteByte(' ')
				i++
				continue
			case '\\', '"', '\'':
				b.WriteByte(next)
				i++
				continue
			}
		}
		b.WriteByte(cur[i])
	}
	return b.String()
}

func posixUnescapeSimple(tok string) string {
	var b strings.Builder
	b.Grow(len(tok))
	for i := 0; i < len(tok); i++ {
		if tok[i] == '\\' && i+1 < len(tok) {
			b.WriteByte(tok[i+1])
			i++
			continue
		}
		b.WriteByte(tok[i])
	}
	return b.String()
}

func isWinStylePath(s string) bool {
	if len(s) >= 3 && ((s[0] >= 'a' && s[0] <= 'z') || (s[0] >= 'A' && s[0] <= 'Z')) && s[1] == ':' && s[2] == '\\' {
		return true
	}
	if strings.HasPrefix(s, `\\`) || strings.HasPrefix(strings.ToLower(s), "$env:") {
		return true
	}
	return len(s) >= 3 && s[0] == '%' && strings.ContainsRune(s[1:], '%')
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

func extractSensitiveFallbackCandidates(raw string) []string {
	cands, _ := extractSensitiveFallbackCandidatesBounded(raw, 0)
	return cands
}

func extractSensitiveFallbackCandidatesBounded(raw string, maxUnique int) ([]string, bool) {
	var candidates []string
	seenCand := make(map[string]bool)
	truncated := false
	full := func() bool {
		return maxUnique > 0 && len(candidates) >= maxUnique
	}
	add := func(tok string) {
		t := strings.TrimSpace(tok)
		if t == "" || seenCand[t] {
			return
		}
		if full() {
			truncated = true
			return
		}
		seenCand[t] = true
		candidates = append(candidates, t)
	}

	cur := raw
	seenView := make(map[string]bool)
	for pass := 0; pass < 32 && cur != "" && !seenView[cur] && !truncated; pass++ {
		seenView[cur] = true
		for _, tok := range splitEnvFallbackTokens(cur) {
			add(tok)
			if truncated {
				break
			}
			if strings.ContainsRune(tok, '\\') {
				add(posixUnescapeSimple(tok))
				if truncated {
					break
				}
				if runtime.GOOS != "windows" && !isWinStylePath(tok) {
					if trimmed := strings.Trim(tok, "\\"); trimmed != tok {
						add(trimmed)
						if truncated {
							break
						}
					}
				}
			}
		}
		if truncated {
			break
		}
		next := peelEnvEscapeLayer(cur)
		if next == cur || len(next) > len(raw)+64 {
			break
		}
		cur = next
	}
	return candidates, truncated
}

func collectFallbackExistingDirs(rt *Runtime, cmd, origCwd, activeCwd string) ([]string, bool) {
	rawCands, budgetExceeded := extractSensitiveFallbackCandidatesBounded(cmd, maxFallbackDirCandidates)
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
					budgetExceeded = true
					return dirs, budgetExceeded
				}
				seenResolved[absStr] = struct{}{}
				bases = append(bases, absStr)
				dirs = append(dirs, absStr)
			}
		}
	}
	return dirs, budgetExceeded
}

func checkSensitiveFallbackBudget(rt *Runtime, ctxLabel string, warnOut *sensitiveFallbackHit) (PreToolVerdict, bool) {
	guard := strings.ToLower(strings.TrimSpace(rt.Config.SensitiveFileGuard))
	if guard != "deny" && guard != "warn" {
		return PreToolVerdict{}, false
	}
	reason := "cannot fully verify fallback directories (scan budget exceeded)"
	if guard == "deny" {
		return Deny(fmt.Sprintf("[agy-dart sensitive-file] Command %s and %s, blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", ctxLabel, reason)), true
	}
	if warnOut != nil && warnOut.abs == "" {
		*warnOut = sensitiveFallbackHit{
			abs:     pathutil.Abs("fallback-budget-exceeded"),
			reason:  reason,
			context: ctxLabel,
		}
	}
	return PreToolVerdict{}, false
}

func checkSensitiveFallback(rt *Runtime, cwdRaw, raw, ctxLabel string, warnOut *sensitiveFallbackHit) (PreToolVerdict, bool) {
	guard := strings.ToLower(strings.TrimSpace(rt.Config.SensitiveFileGuard))
	if guard != "deny" && guard != "warn" {
		return PreToolVerdict{}, false
	}
	record := func(abs pathutil.Abs, label, reason string) (PreToolVerdict, bool) {
		if guard == "deny" {
			return Deny(fmt.Sprintf("[agy-dart sensitive-file] Command %s and references sensitive file '%s' (%s), blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", ctxLabel, label, reason)), true
		}
		if warnOut != nil && warnOut.abs == "" {
			*warnOut = sensitiveFallbackHit{abs: abs, label: label, reason: reason, context: ctxLabel}
		}
		return PreToolVerdict{}, false
	}
	for _, candidate := range extractSensitiveFallbackCandidates(raw) {
		cleanTarget := expandShellDumpPath(rt, candidate)
		if cleanTarget == "" {
			continue
		}
		if strings.ContainsAny(candidate, "*?") {
			absPat, err := pathutil.Resolve(cwdRaw, cleanTarget)
			if err != nil {
				continue
			}
			if sens, reason := security.DetectSensitiveFile(string(absPat)); sens {
				return record(absPat, candidate, reason)
			}
			if matches, gErr := filepath.Glob(string(absPat)); gErr == nil {
				for _, match := range matches {
					if sens, reason := detectSensitiveResolved(match); sens {
						return record(pathutil.Abs(match), candidate, reason)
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
			return record(absPath, cleanTarget, reason)
		}
	}
	return PreToolVerdict{}, false
}

func collectFallbackEnvChdirs(raw string) []string {
	var dirs []string
	s := strings.TrimSpace(raw)
	for s != "" {
		tok, nextPos := readShellLeadToken(s)
		if tok == "" || nextPos <= 0 {
			break
		}
		rem := strings.TrimSpace(s[nextPos:])
		if strings.HasPrefix(tok, "--") && len(tok) > 2 {
			optName, optVal, hasEq := strings.Cut(tok[2:], "=")
			if matchGNUEnvLongOpt(optName, "chdir", "c") {
				if hasEq {
					if optVal != "" {
						dirs = append(dirs, optVal)
					}
					s = rem
					continue
				}
				dir, skipPos := readShellLeadToken(rem)
				if dir != "" {
					dirs = append(dirs, dir)
				}
				if skipPos <= 0 {
					break
				}
				s = strings.TrimSpace(rem[skipPos:])
				continue
			}
			if (matchGNUEnvLongOpt(optName, "unset", "u") || matchGNUEnvLongOpt(optName, "split-string", "s")) && !hasEq {
				_, skipPos := readShellLeadToken(rem)
				if skipPos <= 0 {
					break
				}
				s = strings.TrimSpace(rem[skipPos:])
				continue
			}
			s = rem
			continue
		}
		if strings.HasPrefix(tok, "-") && len(tok) > 1 {
			for j := 1; j < len(tok); j++ {
				switch tok[j] {
				case 'i', '0', 'v':
					continue
				case 'C':
					if j+1 < len(tok) {
						if dir := tok[j+1:]; dir != "" {
							dirs = append(dirs, dir)
						}
					} else {
						dir, skipPos := readShellLeadToken(rem)
						if dir != "" {
							dirs = append(dirs, dir)
						}
						if skipPos <= 0 {
							return dirs
						}
						rem = strings.TrimSpace(rem[skipPos:])
					}
					j = len(tok)
				case 'u', 'S':
					if j+1 >= len(tok) {
						_, skipPos := readShellLeadToken(rem)
						if skipPos <= 0 {
							return dirs
						}
						rem = strings.TrimSpace(rem[skipPos:])
					}
					j = len(tok)
				default:
					j = len(tok)
				}
			}
			s = rem
			continue
		}
		s = rem
	}
	return dirs
}

func fallbackEnvSearchDirs(rt *Runtime, cwdRaw, activeCwd string, fallbackDirs []string) []string {
	seen := make(map[string]bool)
	var dirs []string
	add := func(d string) {
		if d == "" || seen[d] {
			return
		}
		seen[d] = true
		dirs = append(dirs, d)
	}
	add(activeCwd)
	for _, rawDir := range fallbackDirs {
		dir := expandShellDumpPath(rt, rawDir)
		if dir == "" {
			continue
		}
		if resolved, err := pathutil.Resolve(cwdRaw, dir); err == nil {
			add(string(resolved))
		}
		if activeCwd != cwdRaw {
			if resolved, err := pathutil.Resolve(activeCwd, dir); err == nil {
				add(string(resolved))
			}
		}
	}
	return dirs
}

func inspectSingleShellDumpSegment(rt *Runtime, cwdRaw, seg string, parentCtx shellDumpContext, warnOut *sensitiveFallbackHit) (PreToolVerdict, bool) {
	cleanCmd := strings.TrimSpace(seg)
	if cleanCmd == "" {
		return PreToolVerdict{}, false
	}

	cmdNoStderr := stderrRedirRE.ReplaceAllString(cleanCmd, " ")
	unwrapped, wrapMeta := stripShellCommandWrappers(cmdNoStderr)
	activeCwd := resolveWrapperCwd(rt, cwdRaw, wrapMeta.chdirs)
	fallback := func() (PreToolVerdict, bool) {
		if !wrapMeta.usedEnvSplit && !wrapMeta.hitDepthCap {
			return PreToolVerdict{}, false
		}
		ctxLabel := "uses env split-string"
		switch {
		case wrapMeta.usedEnvSplit && wrapMeta.hitDepthCap:
			ctxLabel = "uses env split-string and exceeds wrapper depth limit"
		case wrapMeta.hitDepthCap:
			ctxLabel = "exceeds wrapper depth limit"
		}
		searchDirs := []string{activeCwd}
		budgetExceeded := false
		if wrapMeta.hitDepthCap {
			fallbackDirs := collectFallbackEnvChdirs(cmdNoStderr)
			if unwrapped != "" && unwrapped != cmdNoStderr {
				fallbackDirs = append(fallbackDirs, collectFallbackEnvChdirs(unwrapped)...)
			}
			searchDirs = fallbackEnvSearchDirs(rt, cwdRaw, activeCwd, fallbackDirs)
			extraDirs, exceeded := collectFallbackExistingDirs(rt, cmdNoStderr, cwdRaw, activeCwd)
			searchDirs = mergeUniqueDirs(searchDirs, extraDirs)
			budgetExceeded = exceeded
			if unwrapped != "" && unwrapped != cmdNoStderr {
				extraUnwrapped, exceededUnwrapped := collectFallbackExistingDirs(rt, unwrapped, cwdRaw, activeCwd)
				searchDirs = mergeUniqueDirs(searchDirs, extraUnwrapped)
				budgetExceeded = budgetExceeded || exceededUnwrapped
			}
		}
		for _, dir := range searchDirs {
			if v, deny := checkSensitiveFallback(rt, dir, seg, ctxLabel, warnOut); deny {
				return v, true
			}
			if warnOut != nil && warnOut.abs != "" {
				return PreToolVerdict{}, false
			}
		}
		if unwrapped != "" && unwrapped != seg {
			for _, dir := range searchDirs {
				if v, deny := checkSensitiveFallback(rt, dir, unwrapped, ctxLabel, warnOut); deny {
					return v, true
				}
				if warnOut != nil && warnOut.abs != "" {
					return PreToolVerdict{}, false
				}
			}
		}
		if budgetExceeded {
			if v, deny := checkSensitiveFallbackBudget(rt, ctxLabel, warnOut); deny {
				return v, true
			}
		}
		return PreToolVerdict{}, false
	}
	if unwrapped == "" {
		return fallback()
	}
	verbTok, verbEnd := readShellLeadToken(unwrapped)
	verb := shellCmdBase(verbTok)
	if verb != "cat" && verb != "type" && verb != "get-content" && verb != "gc" {
		return fallback()
	}
	if verb == "type" && runtime.GOOS != "windows" {
		return fallback()
	}
	restAfterVerb := unwrapped[verbEnd:]
	rawTargets := extractFileDumpTargets(restAfterVerb, verb)
	if len(rawTargets) == 0 {
		return fallback()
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
			absPath, err := pathutil.Resolve(activeCwd, cleanTarget)
			if err != nil {
				continue
			}
			if sens, reason := detectSensitiveResolved(string(absPath)); sens {
				return Deny(fmt.Sprintf("[agy-dart sensitive-file] Command attempts to dump sensitive file '%s' (%s), blocked by AGY_DART_SENSITIVE_FILE_GUARD=deny.", cleanTarget, reason)), true
			}
		}
	}
	if v, deny := fallback(); deny || (warnOut != nil && warnOut.abs != "") {
		return v, deny
	}

	unquotedNoStderr := stripQuotedLiterals(cmdNoStderr)
	hasLimiter := parentCtx.isScalarOutput ||
		parentCtx.isOuterLimitedPipe ||
		psFlagLimiterRE.MatchString(unquotedNoStderr) ||
		pipeLimiterRE.MatchString(unquotedNoStderr) ||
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
							return Deny(fmt.Sprintf("[agy-dart protection] Command attempts an un-paged dump of '%s' (%d bytes), exceeding the %d-byte shell dump limit. Use ctx_execute or append '| Select-Object -First 50' / '-Head 50'.", cleanTarget, reportSize, maxBytes)), true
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
			return Deny(fmt.Sprintf("[agy-dart protection] Command matches an un-paged file dump ('%s') that could flood the context window. Use ctx_execute or append '| Select-Object -First 50' / '| head -n 50'.", rawTarget)), true
		}
	}

	return PreToolVerdict{}, false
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

func splitTopLevelPipelineStages(cmd string) []string {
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
	if len(s) >= 3 && s[0] == '$' && s[1] == '\'' {
		if decoded, end := decodeAnsiCQuote(s, 0); end == len(s) {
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
	pushNestedWithChdirs := func(inner string, ctx shellDumpContext, chdirs []string) {
		trimmed := strings.TrimSpace(inner)
		if trimmed != "" && trimmed != seg && len(trimmed) < len(seg) {
			nested = append(nested, nestedShellCmd{command: trimmed, ctx: ctx, chdirs: chdirs})
		}
	}
	pushNested := func(inner string, ctx shellDumpContext) {
		pushNestedWithChdirs(inner, ctx, nil)
	}

	if m := cmdExeSlashCRE.FindStringSubmatch(seg); m != nil {
		pushNested(unquoteShellScriptArg(m[1]), shellDumpContext{})
	}

	unwrappedSeg, wrapMeta := stripShellCommandWrappers(seg)
	if m := shellLeadRE.FindStringSubmatchIndex(unwrappedSeg); m != nil {
		shellName := strings.ToLower(unwrappedSeg[m[2]:m[3]])
		isPs := shellName == "powershell" || shellName == "pwsh"
		psValFlags := map[string]bool{
			"-executionpolicy": true, "-ep": true, "-windowstyle": true, "-w": true,
			"-outputformat": true, "-of": true, "-inputformat": true, "-if": true,
		}
		posixValFlags := map[string]bool{
			"-o": true, "+o": true, "--rcfile": true, "--init-file": true,
		}
		pos := m[1]
		for pos < len(unwrappedSeg) {
			for pos < len(unwrappedSeg) && (unwrappedSeg[pos] == ' ' || unwrappedSeg[pos] == '\t' || unwrappedSeg[pos] == '\r' || unwrappedSeg[pos] == '\n') {
				pos++
			}
			if pos >= len(unwrappedSeg) {
				break
			}
			tokStart := pos
			for pos < len(unwrappedSeg) && unwrappedSeg[pos] != ' ' && unwrappedSeg[pos] != '\t' && unwrappedSeg[pos] != '\r' && unwrappedSeg[pos] != '\n' {
				if unwrappedSeg[pos] == '$' && pos+1 < len(unwrappedSeg) && unwrappedSeg[pos+1] == '\'' {
					_, pos = decodeAnsiCQuote(unwrappedSeg, pos)
				} else if unwrappedSeg[pos] == '"' {
					pos = scanDoubleQuotedEnd(unwrappedSeg, pos)
				} else if unwrappedSeg[pos] == '\'' {
					pos = scanSingleQuotedEnd(unwrappedSeg, pos)
				} else {
					pos++
				}
			}
			tok := unwrappedSeg[tokStart:pos]
			lowerTok := strings.ToLower(tok)
			isPosixDashC := !isPs && strings.HasPrefix(tok, "-") && !strings.HasPrefix(tok, "--") && len(tok) >= 2 && strings.ContainsRune(tok[1:], 'c')
			if isPosixDashC {
				rest := strings.TrimSpace(unwrappedSeg[pos:])
				if strings.HasPrefix(rest, "--") && (len(rest) == 2 || rest[2] == ' ' || rest[2] == '\t' || rest[2] == '\r' || rest[2] == '\n') {
					rest = strings.TrimSpace(rest[2:])
				}
				if len(rest) > 0 && (rest[0] == '\'' || rest[0] == '"' || (len(rest) > 1 && rest[0] == '$' && rest[1] == '\'')) {
					if script, _ := readShellLeadToken(rest); script != "" {
						pushNestedWithChdirs(script, shellDumpContext{}, wrapMeta.chdirs)
					}
				} else if scriptTok := readShellRawToken(rest); scriptTok != "" {
					pushNestedWithChdirs(unquoteShellScriptArg(scriptTok), shellDumpContext{}, wrapMeta.chdirs)
				}
				break
			}
			if isPs && (lowerTok == "-command" || lowerTok == "-c") {
				pushNestedWithChdirs(unquoteShellScriptArg(unwrappedSeg[pos:]), shellDumpContext{}, wrapMeta.chdirs)
				break
			}
			if (isPs && psValFlags[lowerTok]) || (!isPs && posixValFlags[lowerTok]) {
				for pos < len(unwrappedSeg) && (unwrappedSeg[pos] == ' ' || unwrappedSeg[pos] == '\t') {
					pos++
				}
				for pos < len(unwrappedSeg) && unwrappedSeg[pos] != ' ' && unwrappedSeg[pos] != '\t' && unwrappedSeg[pos] != '\r' && unwrappedSeg[pos] != '\n' {
					if unwrappedSeg[pos] == '$' && pos+1 < len(unwrappedSeg) && unwrappedSeg[pos+1] == '\'' {
						_, pos = decodeAnsiCQuote(unwrappedSeg, pos)
					} else if unwrappedSeg[pos] == '"' {
						pos = scanDoubleQuotedEnd(unwrappedSeg, pos)
					} else if unwrappedSeg[pos] == '\'' {
						pos = scanSingleQuotedEnd(unwrappedSeg, pos)
					} else {
						pos++
					}
				}
				continue
			}
			if !strings.HasPrefix(tok, "-") && !(!isPs && strings.HasPrefix(tok, "+")) {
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
		tokStart := i
		tokSlice := cmdAfterVerb[tokStart:]
		isWinPath := lowerVerb != "cat" ||
			(len(tokSlice) >= 3 && ((tokSlice[0] >= 'A' && tokSlice[0] <= 'Z') || (tokSlice[0] >= 'a' && tokSlice[0] <= 'z')) && tokSlice[1] == ':' && tokSlice[2] == '\\') ||
			(len(tokSlice) >= 2 && tokSlice[0] == '\\' && tokSlice[1] == '\\') ||
			strings.HasPrefix(strings.ToLower(tokSlice), "$env:") ||
			strings.HasPrefix(strings.ToLower(tokSlice), "${env:") ||
			strings.HasPrefix(tokSlice, "%")
		for i < n && !isSpace(cmdAfterVerb[i]) && !isDelim(cmdAfterVerb[i]) {
			ch := cmdAfterVerb[i]
			if ch == '"' || ch == '\'' {
				wasQuoted = true
				q := ch
				i++
				for i < n && cmdAfterVerb[i] != q {
					if q == '"' && !isWinPath && cmdAfterVerb[i] == '\\' && i+1 < n &&
						(cmdAfterVerb[i+1] == '"' || cmdAfterVerb[i+1] == '\\' || cmdAfterVerb[i+1] == '$' || cmdAfterVerb[i+1] == '`') {
						tok.WriteByte(cmdAfterVerb[i+1])
						i += 2
						continue
					}
					tok.WriteByte(cmdAfterVerb[i])
					i++
				}
				if i < n && cmdAfterVerb[i] == q {
					i++
				}
			} else if !isWinPath && ch == '\\' && i+1 < n {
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
	if c.Tool.Name == "view_file" && hasPageRange(c.Tool.Args) {
		return Allow()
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
