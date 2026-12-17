package checkid

import (
	"crypto/sha256"
	"encoding/hex"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
)

// Identity summarizes the normalized tool/scope identity of a verification command.
type Identity struct {
	Kind           string
	Tool           string
	Subcommand     string
	PathTargets    []string
	ScopeSelectors []string
	Filters        []string
	IsBroad        bool
	CheckKey       string
}

var (
	gitCommitStageRE = regexp.MustCompile(
		`(?i)^git(?:\.exe)?\s+(?:(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+)|--no-pager|--git-dir(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)|--work-tree(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+))\s+)*commit(?:\s|$)`,
	)
	gitCommitNonMutatingFlagRE = regexp.MustCompile(`(?:^|\s)(?:--dry-run|--short|--porcelain|--help|-h)(?:\s|$)`)
	gitCommitNothingRE         = regexp.MustCompile(`(?i)\b(?:nothing to commit|nothing added to commit|no changes added to commit)\b`)
	nonzeroExitOutputRE        = regexp.MustCompile(`(?i)(?:Command exited with code|exit(?:ed)?(?:\s+with)?\s+code\s*:?)\s*[1-9]\d*\b`)
	envAssignRE                = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)
	psAbortClauseRE            = regexp.MustCompile(`(?i)^if\s*\(\s*\$LASTEXITCODE\s*-ne\s*0\s*\)\s*\{\s*exit\b`)
	verifyCommandRE            = regexp.MustCompile(`(?i)^(?:\.[\\/])?(?:go|npm|pnpm|yarn|bun|npx|pytest|python3?|py|cargo|mvn|mvnw|gradle|gradlew|dotnet|jest|vitest|mocha|tsc|eslint|biome|ruff|mypy|flake8|golangci-lint|make|cmake|ctest|xcodebuild|swift|flutter|dart|playwright|phpunit|rspec|bundle|rake|mix|zig)(?:\.(?:exe|cmd|bat|ps1))?(?:\s|$)`)
	nodeTestRunnerRE           = regexp.MustCompile(`(?i)\bnode(?:\.exe)?\b[^\r\n]*(?:--test\b|\btest[s]?[\\/][^\s]+|\.(?:test|spec)\.[cm]?[jt]sx?\b|verify|check|audit|smoke)`)
	runScriptVerifyRE          = regexp.MustCompile(`(?i)\b(?:test|check|lint|typecheck|build|verify|ci|spec|fmt|vet|audit)\b`)
	buildVerifyKindRE          = regexp.MustCompile(`(?i)\b(?:build|compile|tsc|vue-tsc|svelte-check|typecheck|type-check|check-types|lint|eslint|oxlint|biome|ruff|flake8|mypy|pyright|basedpyright|pylint|stylelint|shellcheck|clippy|webpack|rollup|tsup|esbuild|vite\s+build|next\s+build|go\s+(?:build|vet)|cargo\s+(?:build|check|clippy)|dotnet\s+build|gradle\s+build|mvn\s+(?:compile|package))\b`)
	testRunnerVerifyKindRE     = regexp.MustCompile(`(?i)\b(?:vitest|jest|pytest|mocha|ava|playwright|cypress|unittest|rspec|phpunit|ctest|node\s+--test|go\s+test|cargo\s+test|dotnet\s+test|bun\s+test)\b`)
)

// ClassifyVerificationKind classifies a verification command as "build" or "test".
func ClassifyVerificationKind(cmd string) string {
	if buildVerifyKindRE.MatchString(cmd) && !testRunnerVerifyKindRE.MatchString(cmd) {
		return "build"
	}
	return "test"
}

var genericCLIBoolFlags = map[string]bool{
	"--all": true, "--bail": true, "--check": true, "--ci": true,
	"--color": true, "--coverage": true, "--debug": true, "--dry-run": true,
	"--fail-fast": true, "--fix": true, "--force": true, "--full": true,
	"--help": true, "--json": true, "--list": true, "--no-color": true,
	"--quiet": true, "--recursive": true, "--run": true, "--short": true,
	"--silent": true, "--strict": true, "--summary": true, "--verbose": true,
	"--version": true, "--watch": true, "--yes": true,
}

var valueTakingFlags = map[string]bool{
	"-c": true, "-C": true, "-p": true, "-f": true, "-m": true, "-k": true,
	"-t": true, "-o": true, "--project": true, "--config": true, "--cwd": true,
	"--reporter": true, "--run": true, "--grep": true, "--filter": true,
	"--test-name-pattern": true, "--project-dir": true, "--mode": true,
}

// SplitShellClauses splits a command line on &&, ;, and newlines outside quotes.
// Returns (clauses, hasOrChain).
func SplitShellClauses(cmd string) ([]string, bool) {
	var clauses []string
	var cur strings.Builder
	inSingle := false
	inDouble := false
	escaped := false
	hasOr := false

	flush := func() {
		s := strings.TrimSpace(cur.String())
		if s != "" {
			clauses = append(clauses, s)
		}
		cur.Reset()
	}

	for i := 0; i < len(cmd); i++ {
		ch := cmd[i]
		if escaped {
			cur.WriteByte(ch)
			escaped = false
			continue
		}
		if ch == '\\' && !inSingle {
			cur.WriteByte(ch)
			escaped = true
			continue
		}
		if ch == '\'' && !inDouble {
			inSingle = !inSingle
			cur.WriteByte(ch)
			continue
		}
		if ch == '"' && !inSingle {
			inDouble = !inDouble
			cur.WriteByte(ch)
			continue
		}
		if !inSingle && !inDouble {
			if ch == '|' && i+1 < len(cmd) && cmd[i+1] == '|' {
				hasOr = true
				flush()
				i++
				continue
			}
			if ch == '&' && i+1 < len(cmd) && cmd[i+1] == '&' {
				flush()
				i++
				continue
			}
			if ch == ';' || ch == '\n' || ch == '\r' {
				flush()
				continue
			}
		}
		cur.WriteByte(ch)
	}
	flush()
	return clauses, hasOr
}

func firstPipeStage(clause string) string {
	inSingle := false
	inDouble := false
	escaped := false
	for i := 0; i < len(clause); i++ {
		ch := clause[i]
		if escaped {
			escaped = false
			continue
		}
		if ch == '\\' && !inSingle {
			if i+1 < len(clause) {
				next := clause[i+1]
				if next == '"' || next == '\'' || (!inDouble && (next == ' ' || next == '\t')) {
					escaped = true
					continue
				}
			}
			continue
		}
		if ch == '\'' && !inDouble {
			inSingle = !inSingle
			continue
		}
		if ch == '"' && !inSingle {
			inDouble = !inDouble
			continue
		}
		if !inSingle && !inDouble && ch == '|' {
			return strings.TrimSpace(clause[:i])
		}
	}
	return strings.TrimSpace(clause)
}

func stripEnvPrefix(stage string) string {
	s := strings.TrimSpace(stage)
	for {
		toks := strings.Fields(s)
		if len(toks) == 0 {
			return s
		}
		first := toks[0]
		if strings.EqualFold(first, "env") {
			s = strings.TrimSpace(s[len(first):])
			continue
		}
		if envAssignRE.MatchString(first) {
			s = strings.TrimSpace(s[len(first):])
			continue
		}
		return s
	}
}

func isSetupClause(stage string) bool {
	low := strings.ToLower(strings.TrimSpace(stage))
	return strings.HasPrefix(low, "cd ") ||
		strings.HasPrefix(low, "pushd ") ||
		strings.HasPrefix(low, "popd") ||
		strings.HasPrefix(low, "set-location ") ||
		strings.HasPrefix(low, "push-location ") ||
		strings.HasPrefix(low, "pop-location") ||
		strings.HasPrefix(low, "export ") ||
		strings.HasPrefix(low, "set ") ||
		strings.HasPrefix(low, "$env:") ||
		psAbortClauseRE.MatchString(low)
}

// IsRealGitCommitCommand reports whether cmd executes a mutating `git commit`.
func IsRealGitCommitCommand(cmd string) bool {
	trimmed := strings.TrimSpace(cmd)
	if trimmed == "" {
		return false
	}
	clauses, hasOr := SplitShellClauses(trimmed)
	if hasOr {
		return false
	}
	for _, clause := range clauses {
		stage := stripEnvPrefix(firstPipeStage(clause))
		if stage == "" || isSetupClause(stage) {
			continue
		}
		if gitCommitStageRE.MatchString(stage) {
			if gitCommitNonMutatingFlagRE.MatchString(stage) {
				return false
			}
			return true
		}
	}
	return false
}

// IsSuccessfulGitCommitOutput checks command output for no-op or non-zero exit cues.
func IsSuccessfulGitCommitOutput(output string) bool {
	if gitCommitNothingRE.MatchString(output) {
		return false
	}
	if nonzeroExitOutputRE.MatchString(output) {
		return false
	}
	return true
}

// IsRealVerifyCommand reports whether cmd represents a real test/build/lint
// verification invocation rather than an ad-hoc shell probe.
func IsRealVerifyCommand(cmd string) bool {
	clauses, _ := SplitShellClauses(strings.TrimSpace(cmd))
	for _, clause := range clauses {
		stage := stripEnvPrefix(firstPipeStage(clause))
		if stage == "" || isSetupClause(stage) {
			continue
		}
		if verifyCommandRE.MatchString(stage) {
			low := strings.ToLower(stage)
			// Bare `go version` / `node -v` etc. are not verify commands.
			if strings.Contains(low, " --version") || strings.HasSuffix(low, " -v") {
				continue
			}
			if strings.HasPrefix(low, "npm ") || strings.HasPrefix(low, "pnpm ") || strings.HasPrefix(low, "yarn ") || strings.HasPrefix(low, "bun ") {
				if !runScriptVerifyRE.MatchString(low) {
					continue
				}
			}
			if strings.HasPrefix(low, "python") || strings.HasPrefix(low, "py ") {
				if !strings.Contains(low, "pytest") && !strings.Contains(low, "unittest") && !runScriptVerifyRE.MatchString(low) {
					continue
				}
			}
			return true
		}
		if nodeTestRunnerRE.MatchString(stage) {
			return true
		}
	}
	return false
}

func tokenizeArgs(stage string) []string {
	var out []string
	var cur strings.Builder
	inSingle := false
	inDouble := false
	escaped := false
	flush := func() {
		if cur.Len() > 0 {
			out = append(out, cur.String())
			cur.Reset()
		}
	}
	for i := 0; i < len(stage); i++ {
		ch := stage[i]
		if escaped {
			cur.WriteByte(ch)
			escaped = false
			continue
		}
		if ch == '\\' && !inSingle {
			if i+1 < len(stage) {
				next := stage[i+1]
				if next == '"' || next == '\'' || (!inDouble && (next == ' ' || next == '\t')) {
					escaped = true
					continue
				}
			}
			cur.WriteByte(ch)
			continue
		}
		if ch == '\'' && !inDouble {
			inSingle = !inSingle
			continue
		}
		if ch == '"' && !inSingle {
			inDouble = !inDouble
			continue
		}
		if !inSingle && !inDouble && (ch == ' ' || ch == '\t') {
			flush()
			continue
		}
		cur.WriteByte(ch)
	}
	flush()
	return out
}

func isPathLikeToken(tok string) bool {
	return strings.ContainsAny(tok, `/\.`)
}

func collectArgs(args []string, consumeUnknownLongFlagValues bool) (pathTargets, scopeSelectors, filters []string) {
	pathTargets, scopeSelectors, filters, _ = collectArgsWithPositional(args, consumeUnknownLongFlagValues, true)
	return pathTargets, scopeSelectors, filters
}

func collectArgsWithPositional(args []string, consumeUnknownLongFlagValues, sortAll bool) (pathTargets, scopeSelectors, filters, positional []string) {
	for i := 0; i < len(args); i++ {
		tok := args[i]
		if tok == "--" {
			continue
		}
		if strings.HasPrefix(tok, "-") {
			if eq := strings.IndexByte(tok, '='); eq > 0 {
				flagName := tok[:eq]
				val := tok[eq+1:]
				if flagName == "--run" || flagName == "-run" || flagName == "--grep" || flagName == "--filter" || flagName == "--test-name-pattern" || flagName == "-k" {
					if val != "" {
						filters = append(filters, val)
					}
				} else if flagName == "--shard" || flagName == "--test-shard" {
					if tr := strings.TrimSpace(val); tr != "" {
						filters = append(filters, "shard:"+tr)
					}
				}
				continue
			}
			if tok == "--run" || tok == "-run" || tok == "--grep" || tok == "--filter" || tok == "--test-name-pattern" || tok == "-k" {
				if i+1 < len(args) {
					filters = append(filters, args[i+1])
					i++
				}
				continue
			}
			if tok == "--shard" || tok == "--test-shard" {
				if i+1 < len(args) {
					if tr := strings.TrimSpace(args[i+1]); tr != "" {
						filters = append(filters, "shard:"+tr)
					}
					i++
				}
				continue
			}
			if valueTakingFlags[tok] {
				if i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") {
					i++
				}
				continue
			}
			if consumeUnknownLongFlagValues &&
				strings.HasPrefix(tok, "--") &&
				!strings.HasPrefix(tok, "--no-") &&
				!genericCLIBoolFlags[tok] &&
				i+1 < len(args) {
				nextTok := args[i+1]
				if nextTok != "" && !strings.HasPrefix(nextTok, "-") && !isPathLikeToken(nextTok) {
					i++
				}
			}
			continue
		}
		norm := strings.TrimSpace(tok)
		if norm == "" {
			continue
		}
		if norm == "./..." || norm == "." || norm == "..." {
			continue
		}
		if isPathLikeToken(norm) {
			norm = strings.ReplaceAll(norm, "\\", "/")
			norm = strings.TrimPrefix(norm, "./")
			norm = strings.TrimRight(norm, "/")
			if norm != "" {
				pathTargets = append(pathTargets, norm)
				positional = append(positional, norm)
			}
		} else {
			filters = append(filters, norm)
			positional = append(positional, norm)
		}
	}
	if sortAll {
		sort.Strings(pathTargets)
		sort.Strings(scopeSelectors)
		sort.Strings(filters)
	}
	return pathTargets, scopeSelectors, filters, positional
}

// ExtractCheckIdentity extracts a normalized check identity for verification convergence.
func ExtractCheckIdentity(kind, name, cmd string) Identity {
	id := Identity{Kind: kind}
	clauses, _ := SplitShellClauses(strings.TrimSpace(cmd))
	chosenIdx := selectCheckClauseIndex(clauses)
	chosen := ""
	if chosenIdx >= 0 {
		chosen = stripSubshellParens(stripEnvPrefix(firstPipeStage(clauses[chosenIdx])))
	}
	if chosen == "" {
		chosen = strings.TrimSpace(name)
	}
	toks := tokenizeArgs(chosen)
	if len(toks) == 0 {
		id.CheckKey = kind + ":" + strings.ToLower(strings.TrimSpace(name))
		return id
	}
	head := strings.ToLower(toks[0])
	head = strings.TrimSuffix(strings.TrimSuffix(strings.TrimSuffix(head, ".exe"), ".cmd"), ".bat")
	if idx := strings.LastIndexAny(head, `/\`); idx >= 0 {
		head = head[idx+1:]
	}
	rest := toks[1:]

	preserveTargetOrder := false
	var orderedPositional []string
	switch head {
	case "go":
		sub := ""
		if len(rest) > 0 {
			sub = strings.ToLower(rest[0])
			rest = rest[1:]
		}
		if sub != "" {
			id.Tool = "go-" + sub
			id.Subcommand = sub
		} else {
			id.Tool = "go"
		}
		if sub == "run" {
			preserveTargetOrder = true
			id.PathTargets, id.ScopeSelectors, id.Filters, orderedPositional = collectArgsWithPositional(rest, false, false)
		} else {
			id.PathTargets, id.ScopeSelectors, id.Filters = collectArgs(rest, false)
		}
	case "npm", "pnpm", "yarn", "bun":
		sub := ""
		if len(rest) > 0 && (rest[0] == "run" || rest[0] == "run-script") && len(rest) > 1 {
			sub = strings.ToLower(rest[1])
			rest = rest[2:]
		} else if len(rest) > 0 {
			sub = strings.ToLower(rest[0])
			rest = rest[1:]
		}
		if isPathLikeToken(sub) {
			sub = strings.TrimPrefix(strings.ReplaceAll(sub, "\\", "/"), "./")
		}
		id.Subcommand = sub
		id.PathTargets, id.ScopeSelectors, id.Filters = collectArgs(rest, false)
		switch {
		case sub == "t" || sub == "test":
			id.Tool = "pkg-test"
		case sub == "build":
			id.Tool = "pkg-build"
		case sub != "":
			id.Tool = "pkg-script"
			id.ScopeSelectors = append(id.ScopeSelectors, "script:"+sub)
		default:
			id.Tool = head
		}
	case "node":
		hasTestFlag := false
		for _, r := range rest {
			if r == "--test" {
				hasTestFlag = true
				break
			}
		}
		if hasTestFlag {
			id.Tool = "node-test"
			id.Subcommand = "test"
			id.PathTargets, id.ScopeSelectors, id.Filters = collectArgs(rest, false)
		} else {
			id.Tool = "node"
			preserveTargetOrder = true
			remaining, evalTargets := splitNodeEvalArgs(rest)
			if len(remaining) > 0 && !strings.HasPrefix(remaining[0], "-") {
				sub := remaining[0]
				if isPathLikeToken(sub) {
					sub = strings.ReplaceAll(sub, "\\", "/")
				}
				id.Subcommand = sub
			}
			id.PathTargets, id.ScopeSelectors, id.Filters, orderedPositional = collectArgsWithPositional(remaining, true, false)
			if len(evalTargets) > 0 {
				id.Filters = append(id.Filters, evalTargets...)
				orderedPositional = append(orderedPositional, evalTargets...)
			}
		}
	case "cargo", "dotnet", "deno":
		sub := ""
		if len(rest) > 0 {
			sub = strings.ToLower(rest[0])
			rest = rest[1:]
		}
		if sub != "" {
			id.Tool = head + "-" + sub
			id.Subcommand = sub
		} else {
			id.Tool = head
		}
		if head == "deno" && sub == "run" {
			preserveTargetOrder = true
			id.PathTargets, id.ScopeSelectors, id.Filters, orderedPositional = collectArgsWithPositional(rest, false, false)
		} else {
			id.PathTargets, id.ScopeSelectors, id.Filters = collectArgs(rest, false)
		}
	case "pytest", "gradle", "gradlew", "mvn", "mvnw":
		id.Tool = head
		id.PathTargets, id.ScopeSelectors, id.Filters = collectArgs(rest, false)
	case "python", "python3", "py", "tsx", "ts-node", "ruby", "perl", "bash", "sh", "pwsh", "powershell":
		id.Tool = head
		preserveTargetOrder = true
		id.PathTargets, id.ScopeSelectors, id.Filters, orderedPositional = collectArgsWithPositional(rest, true, false)
	default:
		id.Tool = head
		id.PathTargets, id.ScopeSelectors, id.Filters = collectArgs(rest, true)
	}

	id.IsBroad = len(id.PathTargets) == 0 && len(id.ScopeSelectors) == 0 && len(id.Filters) == 0
	targetSet := make(map[string]bool, len(id.ScopeSelectors)+len(id.PathTargets)+len(id.Filters))
	var targets []string
	if preserveTargetOrder {
		var scopeSorted []string
		for _, item := range id.ScopeSelectors {
			if item != "" && !targetSet[item] {
				targetSet[item] = true
				scopeSorted = append(scopeSorted, item)
			}
		}
		sort.Strings(scopeSorted)
		targets = append(targets, scopeSorted...)
		for _, item := range orderedPositional {
			if item != "" && !targetSet[item] {
				targetSet[item] = true
				targets = append(targets, item)
			}
		}
		for _, item := range id.Filters {
			if item != "" && !targetSet[item] {
				targetSet[item] = true
				targets = append(targets, item)
			}
		}
	} else {
		for _, list := range [][]string{id.ScopeSelectors, id.PathTargets, id.Filters} {
			for _, item := range list {
				if item != "" && !targetSet[item] {
					targetSet[item] = true
					targets = append(targets, item)
				}
			}
		}
		sort.Strings(targets)
	}
	targetStr := "*"
	if len(targets) > 0 {
		targetStr = strings.Join(targets, "|")
	}
	id.CheckKey = id.Kind + ":" + id.Tool + ":" + targetStr
	return id
}

var checkDirPrefixRE = regexp.MustCompile(`^cwd:(?:[0-9a-f]{32}|unknown):`)

// CheckDirectory extracts the normalized directory digest prefix (e.g. "cwd:<32hex>:")
// from a checkKey, or returns "" if the checkKey is unscoped.
func CheckDirectory(checkKey string) string {
	return checkDirPrefixRE.FindString(checkKey)
}

func normalizeCheckPath(raw string) string {
	text := strings.TrimSpace(raw)
	if len(text) >= 7 && strings.EqualFold(text[:7], "file://") {
		if u, err := url.Parse(text); err == nil && u.Path != "" {
			p := u.Path
			if runtime.GOOS == "windows" && len(p) >= 3 && p[0] == '/' && p[2] == ':' {
				p = p[1:]
			}
			text = filepath.FromSlash(p)
		}
	}
	if strings.HasPrefix(text, "~/") || strings.HasPrefix(text, `~\`) || text == "~" {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if text == "~" {
				return home
			}
			return filepath.Join(home, text[2:])
		}
	}
	return text
}

// CheckDirectoryKey normalizes raw (optionally relative to base) into a privacy-preserving
// "cwd:<32hex>:" prefix so identical commands in different directories never collide.
func CheckDirectoryKey(raw, base string) string {
	child := normalizeCheckPath(raw)
	if checkDirPrefixRE.MatchString(child) && len(child) == len(checkDirPrefixRE.FindString(child)) {
		return child
	}
	baseTrim := normalizeCheckPath(base)
	if child == "" && baseTrim == "" {
		return ""
	}
	var dir string
	switch {
	case child == "":
		dir = filepath.Clean(baseTrim)
	case filepath.IsAbs(child):
		dir = filepath.Clean(child)
	case baseTrim != "":
		dir = filepath.Clean(filepath.Join(baseTrim, child))
	default:
		dir = filepath.Clean(child)
	}
	volRootLen := len(filepath.VolumeName(dir)) + 1
	if len(dir) > volRootLen {
		dir = strings.TrimRight(dir, `/\`)
	}
	if runtime.GOOS == "windows" {
		dir = strings.ToLower(dir)
	}
	if dir == "." || dir == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(dir))
	return "cwd:" + hex.EncodeToString(sum[:])[:32] + ":"
}

// ExtractCdTarget extracts the target directory from a leading cd/pushd/Set-Location clause.
func ExtractCdTarget(stage string) (string, bool) {
	toks := tokenizeArgs(strings.TrimSpace(stage))
	if len(toks) < 2 {
		return "", false
	}
	head := strings.ToLower(toks[0])
	switch head {
	case "cd", "chdir", "pushd":
		for _, tok := range toks[1:] {
			low := strings.ToLower(tok)
			if low == "/d" || low == "-p" || low == "-l" || low == "--" {
				continue
			}
			if strings.HasPrefix(tok, "-") && len(tok) > 1 {
				continue
			}
			if tok == "~" || tok == "-" {
				return "", false
			}
			return tok, true
		}
	case "set-location", "push-location", "sl":
		for i := 1; i < len(toks); i++ {
			low := strings.ToLower(toks[i])
			if low == "-path" || low == "-literalpath" {
				continue
			}
			if strings.HasPrefix(toks[i], "-") {
				continue
			}
			if toks[i] == "~" || toks[i] == "-" {
				return "", false
			}
			return toks[i], true
		}
	}
	return "", false
}

func countOuterParens(clause string) (openCount, closeCount int) {
	s := strings.TrimSpace(clause)
	for strings.HasPrefix(s, "(") {
		openCount++
		s = strings.TrimSpace(s[1:])
	}
	for strings.HasSuffix(s, ")") {
		closeCount++
		s = strings.TrimSpace(s[:len(s)-1])
	}
	return openCount, closeCount
}

func stripSubshellParens(stage string) string {
	s := strings.TrimSpace(stage)
	for strings.HasPrefix(s, "(") {
		s = strings.TrimSpace(s[1:])
	}
	for strings.HasSuffix(s, ")") {
		s = strings.TrimSpace(s[:len(s)-1])
	}
	return s
}

func selectCheckClauseIndex(clauses []string) int {
	chosenIdx := -1
	for i, c := range clauses {
		stage := stripSubshellParens(stripEnvPrefix(firstPipeStage(c)))
		if stage == "" || isSetupClause(stage) {
			continue
		}
		chosenIdx = i
	}
	return chosenIdx
}

// ClauseWithCwd pairs a shell clause with its normalized stage and the effective
// working directory in which that clause executes.
type ClauseWithCwd struct {
	Clause string
	Stage  string
	Cwd    string
}

func splitNodeEvalArgs(args []string) (remaining, evalTargets []string) {
	for i := 0; i < len(args); i++ {
		tok := args[i]
		if tok == "--" {
			remaining = append(remaining, args[i:]...)
			break
		}
		if tok == "-e" || tok == "-p" || tok == "--eval" || tok == "--print" {
			if i+1 < len(args) {
				if val := strings.TrimSpace(args[i+1]); val != "" {
					evalTargets = append(evalTargets, val)
				}
				i++
			}
			continue
		}
		if eq := strings.IndexByte(tok, '='); eq > 0 {
			flagName := tok[:eq]
			if flagName == "-e" || flagName == "-p" || flagName == "--eval" || flagName == "--print" {
				if val := strings.TrimSpace(tok[eq+1:]); val != "" {
					evalTargets = append(evalTargets, val)
				}
				continue
			}
		}
		remaining = append(remaining, tok)
	}
	return remaining, evalTargets
}

// ResolveClauseCwds walks chained shell clauses (&&, ;, subshell (...)) tracking
// cd, cd -, pushd/popd, Set-Location, and Push-Location/Pop-Location, returning each
// clause with its normalized stage and effective working directory.
func ResolveClauseCwds(cmd, cwd, base string) []ClauseWithCwd {
	resolved, _ := resolveClauseCwds(cmd, cwd, base)
	return resolved
}

func resolveClauseCwds(cmd, cwd, base string) ([]ClauseWithCwd, string) {
	eff := strings.TrimSpace(cwd)
	baseTrim := strings.TrimSpace(base)
	switch {
	case eff == "":
		eff = baseTrim
	case !filepath.IsAbs(eff) && baseTrim != "":
		eff = filepath.Join(baseTrim, eff)
	}
	prevEff := eff
	var dirStack []string
	type subshellState struct {
		eff      string
		prevEff  string
		stackLen int
	}
	var subshells []subshellState

	clauses, _ := SplitShellClauses(strings.TrimSpace(cmd))
	out := make([]ClauseWithCwd, 0, len(clauses))
	for _, c := range clauses {
		openParens, closeParens := countOuterParens(c)
		for p := 0; p < openParens; p++ {
			subshells = append(subshells, subshellState{
				eff:      eff,
				prevEff:  prevEff,
				stackLen: len(dirStack),
			})
		}
		stage := stripSubshellParens(stripEnvPrefix(firstPipeStage(c)))
		out = append(out, ClauseWithCwd{
			Clause: c,
			Stage:  stage,
			Cwd:    eff,
		})
		if stage != "" {
			toks := tokenizeArgs(stage)
			if len(toks) > 0 {
				head := strings.ToLower(toks[0])
				switch {
				case head == "popd" || head == "pop-location":
					if len(dirStack) > 0 {
						prevEff = eff
						eff = dirStack[len(dirStack)-1]
						dirStack = dirStack[:len(dirStack)-1]
					}
				case (head == "cd" || head == "chdir" || head == "set-location" || head == "sl") && len(toks) >= 2 && toks[1] == "-":
					if prevEff != "" {
						eff, prevEff = prevEff, eff
					}
				default:
					if dir, ok := ExtractCdTarget(stage); ok {
						if head == "pushd" || head == "push-location" {
							dirStack = append(dirStack, eff)
						}
						prevEff = eff
						dir = normalizeCheckPath(dir)
						dir = strings.ReplaceAll(dir, "\\", string(filepath.Separator))
						if filepath.IsAbs(dir) {
							eff = filepath.Clean(dir)
						} else if eff != "" {
							eff = filepath.Clean(filepath.Join(eff, dir))
						} else {
							eff = filepath.Clean(dir)
						}
					}
				}
			}
		}
		for p := 0; p < closeParens && len(subshells) > 0; p++ {
			st := subshells[len(subshells)-1]
			subshells = subshells[:len(subshells)-1]
			eff = st.eff
			prevEff = st.prevEff
			if st.stackLen <= len(dirStack) {
				dirStack = dirStack[:st.stackLen]
			}
		}
	}
	return out, eff
}

// ResolveCommandCwd resolves cd/pushd/popd/Set-Location/Push-Location/Pop-Location
// transitions across chained clauses up to the selected check command, relative to cwd/base.
func ResolveCommandCwd(cmd, cwd, base string) string {
	resolved, finalEff := resolveClauseCwds(cmd, cwd, base)
	chosenIdx := -1
	for i, item := range resolved {
		if item.Stage == "" || isSetupClause(item.Stage) {
			continue
		}
		chosenIdx = i
	}
	if chosenIdx >= 0 && chosenIdx < len(resolved) {
		return resolved[chosenIdx].Cwd
	}
	return finalEff
}

// ExtractCheckIdentityWithCwd extracts a normalized check identity scoped by cwdKey or raw cwd path.
func ExtractCheckIdentityWithCwd(kind, name, cmd, cwdOrKey string) Identity {
	id := ExtractCheckIdentity(kind, name, cmd)
	if id.CheckKey == "" || CheckDirectory(id.CheckKey) != "" {
		return id
	}
	cwdKey := ""
	trimmed := strings.TrimSpace(cwdOrKey)
	if checkDirPrefixRE.MatchString(trimmed) && len(trimmed) == len(checkDirPrefixRE.FindString(trimmed)) {
		cwdKey = trimmed
	} else {
		eff := ResolveCommandCwd(cmd, trimmed, "")
		cwdKey = CheckDirectoryKey(eff, "")
	}
	if cwdKey != "" {
		id.CheckKey = cwdKey + id.CheckKey
	}
	return id
}

// DoesPassResolveFailure reports whether a passing check identity resolves a prior failing identity.
func DoesPassResolveFailure(pass, fail Identity) bool {
	if pass.Kind != "" && fail.Kind != "" && pass.Kind != fail.Kind {
		return false
	}
	if CheckDirectory(pass.CheckKey) != CheckDirectory(fail.CheckKey) {
		return false
	}
	if pass.CheckKey != "" && pass.CheckKey == fail.CheckKey {
		return true
	}
	if pass.IsBroad && (pass.Tool == "" || fail.Tool == "" || pass.Tool == fail.Tool) {
		return true
	}
	return false
}
