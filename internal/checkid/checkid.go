package checkid

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strings"
)

// Identity summarizes the normalized tool/scope identity of a verification command.
type Identity struct {
	Kind             string
	Tool             string
	Subcommand       string
	Targets          []string
	PathTargets      []string
	ScopeSelectors   []string
	Filters          []string
	IsBroad          bool
	IsMissingSummary bool
	BatchKeys        []string
	CheckKey         string
}

// ExtractOptions controls how check identity extraction handles legacy formats and cwd scoping.
type ExtractOptions struct {
	MissingDetails  bool
	BatchKeys       []string
	CwdKey          string
	LegacySelection bool
	LegacyScope     bool
}

// BatchCommandRef is the minimal check command metadata needed for batch identity predicates.
type BatchCommandRef struct {
	Kind    string
	Name    string
	Command string
	CwdKey  string
}

// FailureRef is the minimal failure metadata needed for legacy evidence and resolution predicates.
type FailureRef struct {
	Kind                string
	Name                string
	Command             string
	CheckKey            string
	MissingDetails      bool
	FileScope           string
	ScopedBatch         bool
	BatchTotalCount     int
	MissingFailureCount int
	BatchKeys           []string
	BatchCommands       []BatchCommandRef
	BatchIdentities     []Identity
}

var (
	envAssignRE            = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)
	psAbortClauseRE        = regexp.MustCompile(`(?i)^if\s*\(\s*\$LASTEXITCODE\s*-ne\s*0\s*\)\s*\{\s*exit\b`)
	verifyCommandRE        = regexp.MustCompile(`(?i)^(?:\.[\\/])?(?:go|npm|pnpm|yarn|bun|npx|pytest|python3?|py|cargo|mvn|mvnw|gradle|gradlew|dotnet|jest|vitest|mocha|tsc|eslint|biome|ruff|mypy|flake8|golangci-lint|make|cmake|ctest|xcodebuild|swift|flutter|dart|playwright|phpunit|rspec|bundle|rake|mix|zig)(?:\.(?:exe|cmd|bat|ps1))?(?:\s|$)`)
	nodeTestRunnerRE       = regexp.MustCompile(`(?i)\bnode(?:\.exe)?\b[^\r\n]*(?:--test\b|\btest[s]?[\\/][^\s]+|\.(?:test|spec)\.[cm]?[jt]sx?\b|verify|check|audit|smoke)`)
	runScriptVerifyRE      = regexp.MustCompile(`(?i)\b(?:test|check|lint|typecheck|build|verify|ci|spec|fmt|vet|audit)\b`)
	buildVerifyKindRE      = regexp.MustCompile(`(?i)\b(?:build|compile|tsc|vue-tsc|svelte-check|typecheck|type-check|check-types|lint|eslint|oxlint|biome|ruff|flake8|mypy|pyright|basedpyright|pylint|stylelint|shellcheck|clippy|webpack|rollup|tsup|esbuild|vite\s+build|next\s+build|go\s+(?:build|vet)|cargo\s+(?:build|check|clippy)|dotnet\s+build|gradle\s+build|mvn\s+(?:compile|package))\b`)
	testRunnerVerifyKindRE = regexp.MustCompile(`(?i)\b(?:vitest|jest|pytest|mocha|ava|playwright|cypress|unittest|rspec|phpunit|ctest|node\s+--test|go\s+test|cargo\s+test|dotnet\s+test|bun\s+test)\b`)
	runnerPrefixRE         = regexp.MustCompile(`(?i)^(?:(?:npx(?:\.cmd)?(?:\s+(?:-y|--yes|--no-install|-p\s+\S+))*|npm(?:\.cmd)?\s+exec(?:\s+--)?|(?:pnpm|yarn|bun)(?:\.cmd)?\s+(?:exec|dlx)(?:\s+--)?|bunx(?:\.cmd)?|(?:uv|poetry|pipenv|pdm|hatch)(?:\.exe)?\s+run|(?:python3?|py)(?:\.exe)?(?:\s+-[a-zA-Z0-9]+)*\s+-m|dotnet(?:\.exe)?\s+tool\s+run)\s+)+`)
	runScriptSubRE         = regexp.MustCompile(`(?i)^run(?:-script)?$`)
	lineSubSelectorRE      = regexp.MustCompile(`^(.+?[./][^:]+)(:\d+(?::\d+)?)$`)
	longFlagNameRE         = regexp.MustCompile(`(?i)^--[a-z0-9][a-z0-9_-]*$`)
	pathSubOrSepRE         = regexp.MustCompile(`::|[|,]`)
	selectionKeyRE         = regexp.MustCompile(`:selection:[a-f0-9]{64}$`)
	lossyLegacyKeyRE       = regexp.MustCompile(`:(?:vitest|jest|pkg-[\w-]+):|[:|]filter:`)
	typedTargetPrefixRE    = regexp.MustCompile(`^(?:filter|shard|narrow|script|ws|project|name|cargo-target|discovery):`)
	scopeBoundaryPrefixRE  = regexp.MustCompile(`^(?:discovery|ws|project):`)
	scriptOrNamePrefixRE   = regexp.MustCompile(`^(?:script|name):`)
	checkDirPrefixRE       = regexp.MustCompile(`^cwd:(?:[0-9a-f]{32}|unknown):`)
	adhocProbeNameRE       = regexp.MustCompile(`(?i)(?:^|[\s_.-])(?:probe|expected[-_ ]fail(?:ure)?)(?:$|[\s_.-])|预期失败`)
	adhocValidationNameRE  = regexp.MustCompile(`(?i)^(?:validate|reject)[-_ ](?:name|arg(?:ument)?s?|input|id)$`)
	durationSuffixRE       = regexp.MustCompile(`(?i)\s+\(\d+(?:\.\d+)?\s*(?:ms|s)\)$`)
)

// ClassifyVerificationKind classifies a verification command as "build" or "test".
func ClassifyVerificationKind(cmd string) string {
	if buildVerifyKindRE.MatchString(cmd) && !testRunnerVerifyKindRE.MatchString(cmd) {
		return "build"
	}
	return "test"
}

var (
	nodeCheckTestCmdRE    = regexp.MustCompile(`(?i)\b(?:vitest|jest|pytest|mocha|ava|playwright|cypress|unittest|rspec|phpunit|ctest|node\s+--test|cargo\s+test|go\s+test|dotnet\s+test|bun\s+test|npm\s+(?:t|test|run\s+[a-z0-9_.:/-]*test[a-z0-9_.:/-]*)|pnpm\s+(?:run\s+)?[a-z0-9_.:/-]*test[a-z0-9_.:/-]*|yarn\s+(?:run\s+)?[a-z0-9_.:/-]*test[a-z0-9_.:/-]*)\b`)
	nodeCheckBuildKindRE  = regexp.MustCompile(`(?i)\b(?:build|bundle|compile|tsc|vue-tsc|svelte-check|typecheck|type-check|lint|eslint|oxlint|biome|ruff|flake8|mypy|pyright|basedpyright|pylint|stylelint|shellcheck|clippy|vet|webpack|rollup|tsup|esbuild|vite\s+build|electron-vite\s+build|next\s+build|nuxt\s+build|astro\s+build|cargo\s+(?:build|check|clippy)|go\s+(?:build|vet)|dotnet\s+build|gradle\s+build|mvn\s+(?:compile|package))\b`)
	nodeCheckTestOverride = regexp.MustCompile(`(?i)\b(?:vitest|jest|pytest|mocha|ava|playwright|cypress|unittest|rspec|phpunit|node\s+--test|npm\s+(?:t|test))\b`)
)

// ClassifyCheckKind matches Node v1.22.7 classifyCheckKind ("test", "build", or "check").
func ClassifyCheckKind(name, cmd string) string {
	combined := strings.TrimSpace(name + " " + cmd)
	if combined == "" {
		return "check"
	}
	if nodeCheckTestCmdRE.MatchString(cmd) {
		return "test"
	}
	if nodeCheckBuildKindRE.MatchString(combined) && !nodeCheckTestOverride.MatchString(combined) {
		return "build"
	}
	return "check"
}

// StripCheckDurationSuffix trims a trailing "(123ms)" or "(1.2s)" duration annotation.
func StripCheckDurationSuffix(s string) string {
	return strings.TrimSpace(durationSuffixRE.ReplaceAllString(strings.TrimSpace(s), ""))
}

// IsDartTool reports whether tool is dart or flutter.
func IsDartTool(tool string) bool {
	return tool == "dart" || tool == "flutter"
}

var jsTestTools = map[string]bool{
	"vitest": true, "jest": true, "mocha": true, "ava": true,
	"playwright": true, "cypress": true, "node-test": true,
}

var testSuites = map[string]bool{
	"vitest": true, "jest": true, "mocha": true, "ava": true,
	"playwright": true, "cypress": true, "node-test": true,
	"pkg-test": true, "pytest": true, "rspec": true, "phpunit": true,
	"ctest": true, "cargo-test": true, "go-test": true,
	"deno-test": true, "dotnet-test": true,
}

var genericCheckNames = map[string]bool{
	"test": true, "tests": true, "unit": true, "spec": true,
	"vitest": true, "jest": true, "pytest": true, "mocha": true,
	"ava": true, "playwright": true, "cypress": true,
	"build": true, "tsc": true, "typecheck": true, "type-check": true,
	"lint": true, "eslint": true, "biome": true,
	"check": true, "checks": true, "verify": true, "run_checks": true,
	"apply_edits_verify": true, "test-runner": true, "all": true,
}

// Paths controlling discovery are part of the suite, even without a file target.
var discoveryFlags = map[string]bool{
	"--config": true, "--root": true, "--dir": true,
	"--cwd": true, "--prefix": true, "-c": true,
}

var defaultFilterValueFlags = map[string]bool{
	"-t": true, "--testnamepattern": true, "--test-name-pattern": true,
	"--test-skip-pattern": true, "-k": true, "--grep": true, "-g": true,
	"--fgrep": true, "--filter": true, "-f": true, "-m": true, "--mark": true,
	"--tag": true, "--tags": true, "--group": true, "--suite": true,
	"--case": true, "--match": true, "--select": true, "--test-match": true,
	"--test-filter": true, "-run": true, "--run": true, "-skip": true,
	"--skip": true,
}

var defaultSelectorValueFlags = map[string]bool{
	"-p": true, "--project": true, "-w": true, "--workspace": true,
}

var defaultNarrowingBoolFlags = map[string]bool{
	"--only": true, "--only-failures": true, "--lf": true, "--last-failed": true,
	"--ff": true, "--failed-first": true, "--changed": true, "--onlychanged": true,
	"--only-changed": true, "--related": true, "--exact": true,
}

var defaultIgnoredValueFlags = map[string]bool{
	"--reporter": true, "-r": true, "--config": true, "-c": true,
	"--timeout": true, "--test-timeout": true, "--workers": true,
	"--maxworkers": true, "--max-workers": true, "--pool": true,
	"--tb": true, "--maxfail": true, "--dir": true, "--root": true,
	"--cwd": true, "--prefix": true, "--env": true, "--environment": true,
	"--output": true, "-o": true,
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

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func jsonCompactNoEscape(v any) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return ""
	}
	return strings.TrimSuffix(buf.String(), "\n")
}

func nonNilSlice(in []string) []string {
	if in == nil {
		return []string{}
	}
	return in
}

func uniqueSorted(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	seen := make(map[string]bool, len(in))
	out := make([]string, 0, len(in))
	for _, s := range in {
		if s != "" && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	sort.Strings(out)
	return out
}

func cloneMapWithout(base map[string]bool, omit string) map[string]bool {
	out := make(map[string]bool, len(base))
	for k, v := range base {
		if k != omit {
			out[k] = v
		}
	}
	return out
}

func cloneMapWith(base map[string]bool, add string) map[string]bool {
	out := make(map[string]bool, len(base)+1)
	for k, v := range base {
		out[k] = v
	}
	out[add] = true
	return out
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
	if !strings.ContainsRune(clause, '|') {
		return strings.TrimSpace(clause)
	}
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

func stripRunnerPrefix(stage string) string {
	return strings.TrimSpace(runnerPrefixRE.ReplaceAllString(strings.TrimSpace(stage), ""))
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

func splitCheckTargetSubSelector(token string) (base, sub string) {
	if idx := strings.Index(token, "::"); idx > 0 {
		return token[:idx], token[idx:]
	}
	if m := lineSubSelectorRE.FindStringSubmatch(token); len(m) == 3 {
		return m[1], m[2]
	}
	return token, ""
}

func normalizeCheckTargetToken(raw string, legacy bool) string {
	token := strings.TrimSpace(raw)
	base := token
	sub := ""
	if !legacy {
		base, sub = splitCheckTargetSubSelector(token)
	}
	file := strings.Trim(base, `"'`)
	file = strings.ReplaceAll(file, "\\", "/")
	for strings.HasPrefix(file, "./") {
		file = strings.TrimPrefix(file, "./")
	}
	file = strings.TrimRight(file, "/")
	if file == "" || file == "." || file == "..." || file == "*" || file == "**" {
		return ""
	}
	if legacy || runtime.GOOS == "windows" {
		file = strings.ToLower(file)
	}
	return file + sub
}

type collectArgsConfig struct {
	filterValueFlags             map[string]bool
	selectorValueFlags           map[string]bool
	narrowingBoolFlags           map[string]bool
	ignoredValueFlags            map[string]bool
	skipSubcommands              map[string]bool
	parseFlagsAfterDoubleDash    bool
	positionalAsFilter           bool
	cargoTestMode                bool
	consumeUnknownLongFlagValues bool
	sortAll                      bool
	head                         string
	safeKind                     string
	jestLike                     bool
	packageRunner                bool
	configRunner                 bool
	legacySelection              bool
	legacyScope                  bool
}

func formatDiscovery(flag, value string, legacySelection bool) string {
	val := value
	if flag != "--environment" {
		if norm := normalizeCheckTargetToken(value, legacySelection); norm != "" {
			val = norm
		}
	}
	return "discovery:" + jsonCompactNoEscape([]string{flag, val})
}

func collectArgsV2(argsList []string, cfg collectArgsConfig) (paths, selectors, filters, positional []string) {
	filterVal := func(flag, value string) {
		if cfg.legacySelection {
			if v := normalizeCheckTargetToken(value, true); v != "" {
				filters = append(filters, "filter:"+v)
			}
			return
		}
		option := flag
		if cfg.jestLike && flag == "-t" {
			option = "--testnamepattern"
		}
		filters = append(filters, jsonCompactNoEscape([]string{option, value}))
	}

	afterDoubleDash := false
	for idx := 0; idx < len(argsList); idx++ {
		tok := argsList[idx]
		if tok == "" {
			continue
		}
		if !afterDoubleDash && tok == "--" {
			afterDoubleDash = true
			continue
		}
		if !afterDoubleDash && idx == 0 && cfg.skipSubcommands[strings.ToLower(tok)] {
			continue
		}
		canParseFlag := !afterDoubleDash || cfg.parseFlagsAfterDoubleDash
		if canParseFlag && strings.HasPrefix(tok, "-") {
			eqIdx := strings.IndexByte(tok, '=')
			flagName := strings.ToLower(tok)
			hasInline := false
			inlineVal := ""
			if eqIdx >= 0 {
				flagName = strings.ToLower(tok[:eqIdx])
				inlineVal = tok[eqIdx+1:]
				hasInline = true
			}
			takeVal := func() string {
				if hasInline {
					return inlineVal
				}
				if idx+1 < len(argsList) {
					idx++
					return argsList[idx]
				}
				return ""
			}
			if cfg.cargoTestMode {
				if flagName == "--test" || flagName == "--bin" || flagName == "--example" {
					if normVal := normalizeCheckTargetToken(takeVal(), cfg.legacySelection); normVal != "" {
						selectors = append(selectors, "cargo-target:"+flagName[2:]+":"+normVal)
					}
					continue
				}
				if flagName == "--lib" || flagName == "--doc" || flagName == "--bins" || flagName == "--tests" {
					selectors = append(selectors, "cargo-target:"+flagName[2:])
					continue
				}
				if flagName == "-p" || flagName == "--package" {
					if normVal := normalizeCheckTargetToken(takeVal(), cfg.legacySelection); normVal != "" {
						selectors = append(selectors, "ws:"+normVal)
					}
					continue
				}
				if flagName == "--exact" || flagName == "--ignored" {
					filters = append(filters, "narrow:"+flagName)
					continue
				}
			}
			isConfig := cfg.configRunner && (flagName == "-c" || flagName == "--config")
			isEnv := flagName == "--environment" && (cfg.head == "vitest" || (cfg.packageRunner && cfg.safeKind == "test"))
			if (!cfg.legacySelection && (cfg.jestLike || cfg.packageRunner) && discoveryFlags[flagName]) ||
				(!cfg.legacyScope && (isConfig || isEnv)) {
				val := takeVal()
				opt := flagName
				if (cfg.jestLike || cfg.configRunner) && flagName == "-c" {
					opt = "--config"
				}
				selectors = append(selectors, formatDiscovery(opt, val, cfg.legacySelection))
				continue
			}
			if flagName == "--shard" || (!cfg.legacySelection && flagName == "--test-shard") {
				if normVal := normalizeCheckTargetToken(takeVal(), cfg.legacySelection); normVal != "" {
					filters = append(filters, "shard:"+normVal)
				}
				continue
			}
			if cfg.selectorValueFlags[flagName] {
				if normVal := normalizeCheckTargetToken(takeVal(), cfg.legacySelection); normVal != "" {
					prefix := "project"
					if flagName == "-w" || flagName == "--workspace" {
						prefix = "ws"
					}
					selectors = append(selectors, prefix+":"+normVal)
				}
				continue
			}
			if cfg.filterValueFlags[flagName] {
				filterVal(flagName, takeVal())
				continue
			}
			if cfg.narrowingBoolFlags[flagName] {
				filters = append(filters, "narrow:"+flagName)
				continue
			}
			if cfg.ignoredValueFlags[flagName] {
				if !hasInline && idx+1 < len(argsList) && !strings.HasPrefix(argsList[idx+1], "-") {
					idx++
				}
				continue
			}
			if cfg.consumeUnknownLongFlagValues &&
				!hasInline &&
				longFlagNameRE.MatchString(flagName) &&
				!strings.HasPrefix(flagName, "--no-") &&
				!genericCLIBoolFlags[flagName] &&
				idx+1 < len(argsList) {
				nextTok := argsList[idx+1]
				if nextTok != "" && !strings.HasPrefix(nextTok, "-") && !isPathLikeToken(nextTok) {
					idx++
				}
			}
			continue
		}
		if cfg.positionalAsFilter {
			filterVal("", tok)
			positional = append(positional, tok)
		} else if file := normalizeCheckTargetToken(tok, cfg.legacySelection); file != "" {
			paths = append(paths, file)
			positional = append(positional, file)
		}
	}
	if cfg.sortAll {
		paths = uniqueSorted(paths)
		selectors = uniqueSorted(selectors)
		filters = uniqueSorted(filters)
	}
	return paths, selectors, filters, positional
}

// ExtractCheckIdentity extracts a normalized check identity for verification convergence.
func ExtractCheckIdentity(kind, name, cmd string) Identity {
	return ExtractCheckIdentityWithOptions(kind, name, cmd, ExtractOptions{})
}

// ExtractCheckIdentityWithCwd extracts a normalized check identity scoped by cwdKey or raw cwd path.
func ExtractCheckIdentityWithCwd(kind, name, cmd, cwdOrKey string) Identity {
	trimmed := strings.TrimSpace(cwdOrKey)
	if trimmed == "" {
		return ExtractCheckIdentityWithOptions(kind, name, cmd, ExtractOptions{})
	}
	cwdKey := ""
	if checkDirPrefixRE.MatchString(trimmed) && len(trimmed) == len(checkDirPrefixRE.FindString(trimmed)) {
		cwdKey = trimmed
	} else {
		eff := ResolveCommandCwd(cmd, trimmed, "")
		cwdKey = CheckDirectoryKey(eff, "")
	}
	return ExtractCheckIdentityWithOptions(kind, name, cmd, ExtractOptions{CwdKey: cwdKey})
}

// ExtractCheckIdentityWithOptions extracts a normalized check identity using exact v1.22.7 rules
// (or legacyCompatibility modes when authenticating pre-upgrade stored check keys).
func ExtractCheckIdentityWithOptions(kind, name, cmd string, opts ExtractOptions) Identity {
	safeKind := strings.TrimSpace(kind)
	if safeKind == "" {
		safeKind = ClassifyVerificationKind(name + " " + cmd)
	}
	if opts.MissingDetails {
		cleanBatchKeys := uniqueSorted(opts.BatchKeys)
		key := "run_checks:missing"
		if len(cleanBatchKeys) > 0 {
			key = "run_checks:missing:" + strings.Join(cleanBatchKeys, ",")
		}
		return Identity{
			Kind:             safeKind,
			Tool:             "run_checks",
			Targets:          []string{},
			PathTargets:      []string{},
			ScopeSelectors:   []string{},
			Filters:          []string{},
			IsBroad:          false,
			IsMissingSummary: true,
			BatchKeys:        cleanBatchKeys,
			CheckKey:         key,
		}
	}

	clauses, _ := SplitShellClauses(strings.TrimSpace(cmd))
	chosenIdx := selectCheckClauseIndex(clauses)
	chosen := ""
	if chosenIdx >= 0 {
		chosen = stripRunnerPrefix(stripSubshellParens(stripEnvPrefix(firstPipeStage(clauses[chosenIdx]))))
	}
	if chosen == "" {
		chosen = strings.TrimSpace(name)
	}

	id := Identity{Kind: safeKind}
	preserveTargetOrder := false
	var orderedPositional []string

	toks := tokenizeArgs(chosen)
	if len(toks) > 0 {
		headRaw := strings.ReplaceAll(toks[0], "\\", "/")
		if idx := strings.LastIndexByte(headRaw, '/'); idx >= 0 {
			headRaw = headRaw[idx+1:]
		}
		head := strings.ToLower(headRaw)
		for _, ext := range []string{".exe", ".cmd", ".bat", ".ps1", ".sh"} {
			head = strings.TrimSuffix(head, ext)
		}
		rest := toks[1:]
		jestLike := head == "vitest" || head == "jest"
		packageRunner := head == "npm" || head == "pnpm" || head == "yarn" || head == "bun"
		configRunner := head == "playwright" || head == "pytest"

		baseCfg := collectArgsConfig{
			filterValueFlags:   defaultFilterValueFlags,
			selectorValueFlags: defaultSelectorValueFlags,
			narrowingBoolFlags: defaultNarrowingBoolFlags,
			ignoredValueFlags:  defaultIgnoredValueFlags,
			sortAll:            true,
			head:               head,
			safeKind:           safeKind,
			jestLike:           jestLike,
			packageRunner:      packageRunner,
			configRunner:       configRunner,
			legacySelection:    opts.LegacySelection,
			legacyScope:        opts.LegacyScope,
		}

		switch {
		case packageRunner:
			idx := 0
			var wsTargets []string
			for idx < len(rest) && strings.HasPrefix(rest[idx], "-") {
				rawTok := rest[idx]
				flag := strings.ToLower(rawTok)
				eqIdx := strings.IndexByte(flag, '=')
				flagName := flag
				if eqIdx >= 0 {
					flagName = flag[:eqIdx]
				}
				if flag == "-w" || flag == "--workspace" || flag == "--filter" || flag == "-f" {
					if idx+1 < len(rest) {
						idx++
						if normWs := normalizeCheckTargetToken(rest[idx], opts.LegacySelection); normWs != "" {
							wsTargets = append(wsTargets, "ws:"+normWs)
						}
					}
				} else if eqIdx >= 0 && (flagName == "--workspace" || flagName == "--filter") {
					if normWs := normalizeCheckTargetToken(rawTok[eqIdx+1:], opts.LegacySelection); normWs != "" {
						wsTargets = append(wsTargets, "ws:"+normWs)
					}
				} else if !opts.LegacySelection && discoveryFlags[flagName] {
					val := ""
					if eqIdx >= 0 {
						val = rawTok[eqIdx+1:]
					} else if idx+1 < len(rest) {
						idx++
						val = rest[idx]
					}
					wsTargets = append(wsTargets, formatDiscovery("package:"+flagName, val, opts.LegacySelection))
				} else if flag == "--prefix" || flag == "--cwd" || flag == "--dir" || flag == "-c" {
					if idx+1 < len(rest) {
						idx++
					}
				}
				idx++
			}
			sub := ""
			var afterSub []string
			if idx < len(rest) {
				sub = rest[idx]
				afterSub = rest[idx+1:]
			}
			if runScriptSubRE.MatchString(sub) {
				if len(afterSub) > 0 {
					sub = afterSub[0]
					afterSub = afterSub[1:]
				} else {
					sub = ""
				}
			}
			if opts.LegacyScope {
				sub = strings.ToLower(sub)
			}
			cfg := baseCfg
			cfg.parseFlagsAfterDoubleDash = true
			cfg.narrowingBoolFlags = cloneMapWith(defaultNarrowingBoolFlags, "-o")
			cfg.ignoredValueFlags = cloneMapWithout(defaultIgnoredValueFlags, "-o")
			paths, selectors, filters, _ := collectArgsV2(afterSub, cfg)
			id.Subcommand = sub
			id.PathTargets = paths
			id.Filters = filters
			switch {
			case sub == "t" || sub == "test":
				id.Tool = "pkg-test"
				id.ScopeSelectors = uniqueSorted(append(wsTargets, selectors...))
			case sub == "build":
				id.Tool = "pkg-build"
				id.ScopeSelectors = uniqueSorted(append(wsTargets, selectors...))
			case sub != "":
				id.Tool = "pkg-script"
				allSel := append([]string{"script:" + sub}, wsTargets...)
				allSel = append(allSel, selectors...)
				id.ScopeSelectors = uniqueSorted(allSel)
			default:
				id.Tool = head
				id.ScopeSelectors = uniqueSorted(append(wsTargets, selectors...))
			}

		case head == "node":
			hasTestFlag := slices.Contains(rest, "--test")
			if hasTestFlag {
				id.Tool = "node-test"
				id.Subcommand = "test"
				cfg := baseCfg
				cfg.filterValueFlags = map[string]bool{
					"--test-name-pattern": true,
					"--test-skip-pattern": true,
				}
				cfg.selectorValueFlags = map[string]bool{}
				cfg.narrowingBoolFlags = map[string]bool{"--test-only": true}
				cfg.ignoredValueFlags = map[string]bool{
					"--test-reporter":             true,
					"--test-reporter-destination": true,
					"--test-concurrency":          true,
					"--test-timeout":              true,
					"--import":                    true,
					"--loader":                    true,
					"--require":                   true,
					"-r":                          true,
					"--conditions":                true,
					"-c":                          true,
				}
				cfg.parseFlagsAfterDoubleDash = true
				id.PathTargets, id.ScopeSelectors, id.Filters, _ = collectArgsV2(rest, cfg)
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
				cfg := baseCfg
				cfg.consumeUnknownLongFlagValues = true
				cfg.sortAll = false
				id.PathTargets, id.ScopeSelectors, id.Filters, orderedPositional = collectArgsV2(remaining, cfg)
				if len(evalTargets) > 0 {
					id.Filters = append(id.Filters, evalTargets...)
					orderedPositional = append(orderedPositional, evalTargets...)
				}
			}

		case IsDartTool(head) && slices.Contains(rest, "test"):
			id.Tool = head
			id.Subcommand = "test"
			hasFlagOrPipe := false
			for _, arg := range rest {
				if strings.HasPrefix(arg, "-") || strings.ContainsRune(arg, '|') {
					hasFlagOrPipe = true
					break
				}
			}
			if len(rest) > 0 && rest[0] == "test" && !hasFlagOrPipe {
				if len(rest) == 1 {
					id.PathTargets = []string{"test"}
				} else {
					var clean []string
					for _, p := range rest[1:] {
						np := strings.TrimRight(strings.TrimPrefix(strings.ReplaceAll(p, "\\", "/"), "./"), "/")
						if np != "" {
							clean = append(clean, np)
						}
					}
					id.PathTargets = uniqueSorted(clean)
				}
			} else {
				id.Filters = []string{"filter:selection-" + sha256Hex(jsonCompactNoEscape(nonNilSlice(rest)))[:24]}
			}

		case head == "cargo":
			sub := ""
			subRest := rest
			if len(rest) > 0 {
				sub = strings.ToLower(rest[0])
				subRest = rest[1:]
			}
			id.Subcommand = sub
			if sub != "" {
				id.Tool = "cargo-" + sub
			} else {
				id.Tool = "cargo"
			}
			isCargoTest := sub == "test" || sub == "nextest"
			cfg := baseCfg
			cfg.parseFlagsAfterDoubleDash = isCargoTest
			cfg.positionalAsFilter = isCargoTest
			cfg.cargoTestMode = isCargoTest
			id.PathTargets, id.ScopeSelectors, id.Filters, _ = collectArgsV2(subRest, cfg)

		case head == "go":
			sub := ""
			subRest := rest
			if len(rest) > 0 {
				sub = strings.ToLower(rest[0])
				subRest = rest[1:]
			}
			id.Subcommand = sub
			if sub != "" {
				id.Tool = "go-" + sub
			} else {
				id.Tool = "go"
			}
			cfg := baseCfg
			cfg.narrowingBoolFlags = cloneMapWith(defaultNarrowingBoolFlags, "-short")
			if sub == "run" {
				preserveTargetOrder = true
				cfg.sortAll = false
				id.PathTargets, id.ScopeSelectors, id.Filters, orderedPositional = collectArgsV2(subRest, cfg)
			} else {
				id.PathTargets, id.ScopeSelectors, id.Filters, _ = collectArgsV2(subRest, cfg)
			}

		case head == "dotnet" || head == "deno":
			sub := ""
			subRest := rest
			if len(rest) > 0 {
				sub = strings.ToLower(rest[0])
				subRest = rest[1:]
			}
			id.Subcommand = sub
			if sub != "" {
				id.Tool = head + "-" + sub
			} else {
				id.Tool = head
			}
			cfg := baseCfg
			cfg.parseFlagsAfterDoubleDash = true
			if head == "deno" && sub == "run" {
				preserveTargetOrder = true
				cfg.sortAll = false
				id.PathTargets, id.ScopeSelectors, id.Filters, orderedPositional = collectArgsV2(subRest, cfg)
			} else {
				id.PathTargets, id.ScopeSelectors, id.Filters, _ = collectArgsV2(subRest, cfg)
			}

		case head == "vitest" || head == "jest" || head == "playwright" || head == "cypress" || head == "mocha" || head == "pytest":
			id.Tool = head
			cfg := baseCfg
			cfg.parseFlagsAfterDoubleDash = true
			if head == "vitest" || head == "playwright" || head == "cypress" {
				cfg.skipSubcommands = map[string]bool{"run": true, "test": true}
			}
			if jestLike {
				cfg.narrowingBoolFlags = cloneMapWith(defaultNarrowingBoolFlags, "-o")
				cfg.ignoredValueFlags = cloneMapWithout(defaultIgnoredValueFlags, "-o")
			}
			id.PathTargets, id.ScopeSelectors, id.Filters, _ = collectArgsV2(rest, cfg)

		case head == "electron-vite" || head == "vite" || head == "next" || head == "nuxt" || head == "turbo" || head == "nx":
			sub := ""
			subRest := rest
			if len(rest) > 0 {
				sub = strings.ToLower(rest[0])
				subRest = rest[1:]
			}
			id.Subcommand = sub
			if sub != "" {
				id.Tool = head + "-" + sub
			} else {
				id.Tool = head
			}
			id.PathTargets, id.ScopeSelectors, id.Filters, _ = collectArgsV2(subRest, baseCfg)

		case head == "python" || head == "python3" || head == "py" || head == "tsx" || head == "ts-node" || head == "ruby" || head == "perl" || head == "bash" || head == "sh" || head == "pwsh" || head == "powershell":
			id.Tool = head
			preserveTargetOrder = true
			cfg := baseCfg
			cfg.consumeUnknownLongFlagValues = true
			cfg.sortAll = false
			id.PathTargets, id.ScopeSelectors, id.Filters, orderedPositional = collectArgsV2(rest, cfg)

		default:
			id.Tool = head
			cfg := baseCfg
			cfg.consumeUnknownLongFlagValues = true
			id.PathTargets, id.ScopeSelectors, id.Filters, _ = collectArgsV2(rest, cfg)
		}
	}

	cleanName := strings.ToLower(StripCheckDurationSuffix(name))
	if id.Tool == "" {
		if cleanName != "" && !genericCheckNames[cleanName] {
			id.Tool = "named"
			id.ScopeSelectors = []string{"name:" + cleanName}
			id.IsBroad = false
		} else {
			if cleanName != "" {
				id.Tool = cleanName
			} else {
				id.Tool = safeKind
			}
			id.IsBroad = true
		}
	} else if len(id.PathTargets) == 0 && len(id.ScopeSelectors) == 0 && len(id.Filters) == 0 &&
		cleanName != "" && !genericCheckNames[cleanName] && cleanName != id.Tool {
		rawCmdLower := strings.ToLower(strings.TrimSpace(cmd))
		if rawCmdLower == "" || (!strings.Contains(rawCmdLower, cleanName) && len(cleanName) <= 40) {
			id.ScopeSelectors = []string{"name:" + cleanName}
		}
	}

	id.IsBroad = len(id.PathTargets) == 0 && len(id.ScopeSelectors) == 0 && len(id.Filters) == 0
	if id.Tool == "pkg-script" {
		id.IsBroad = false
	}

	var targets []string
	if preserveTargetOrder {
		seen := make(map[string]bool)
		scopeSorted := uniqueSorted(id.ScopeSelectors)
		for _, item := range scopeSorted {
			if item != "" && !seen[item] {
				seen[item] = true
				targets = append(targets, item)
			}
		}
		for _, item := range orderedPositional {
			if item != "" && !seen[item] {
				seen[item] = true
				targets = append(targets, item)
			}
		}
		for _, item := range id.Filters {
			if item != "" && !seen[item] {
				seen[item] = true
				targets = append(targets, item)
			}
		}
	} else {
		all := make([]string, 0, len(id.ScopeSelectors)+len(id.PathTargets)+len(id.Filters))
		all = append(all, id.ScopeSelectors...)
		all = append(all, id.PathTargets...)
		all = append(all, id.Filters...)
		targets = uniqueSorted(all)
	}
	id.Targets = targets

	scope := ""
	if IsDartTool(id.Tool) {
		scope = "suite:"
	}
	hasDiscovery := false
	for _, s := range id.ScopeSelectors {
		if strings.HasPrefix(s, "discovery:") {
			hasDiscovery = true
			break
		}
	}
	hasPathSubOrSep := false
	for _, p := range id.PathTargets {
		if pathSubOrSepRE.MatchString(p) {
			hasPathSubOrSep = true
			break
		}
	}
	exact := !opts.LegacySelection && scope == "" && (len(id.Filters) > 0 || hasDiscovery || hasPathSubOrSep)
	var selection string
	if exact {
		payload := [][]string{
			nonNilSlice(id.ScopeSelectors),
			nonNilSlice(id.PathTargets),
			nonNilSlice(id.Filters),
		}
		selection = "selection:" + sha256Hex(jsonCompactNoEscape(payload))
	} else if len(targets) > 0 {
		selection = scope + strings.Join(targets, "|")
	} else {
		selection = scope + "*"
	}
	id.CheckKey = opts.CwdKey + safeKind + ":" + id.Tool + ":" + selection
	return id
}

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

func hasNoDotDot(p string) bool {
	return !slices.Contains(strings.Split(p, "/"), "..")
}

func checkTargetCovers(passTarget, failTarget, directory string) bool {
	if passTarget == "" || failTarget == "" {
		return false
	}
	if passTarget == failTarget {
		return true
	}
	if typedTargetPrefixRE.MatchString(passTarget) || typedTargetPrefixRE.MatchString(failTarget) {
		return false
	}
	pBase, pSub := splitCheckTargetSubSelector(passTarget)
	fBase, fSub := splitCheckTargetSubSelector(failTarget)
	if pSub != "" {
		if fSub == "" {
			return false
		}
		if pSub != fSub && !strings.HasPrefix(fSub, pSub+"::") {
			return false
		}
	}
	if pBase == fBase {
		return true
	}
	if pSub == "" && strings.HasPrefix(fBase, pBase+"/") && hasNoDotDot(fBase) {
		return true
	}
	if directory != "" {
		pNative := filepath.FromSlash(pBase)
		fNative := filepath.FromSlash(fBase)
		pAbs := filepath.IsAbs(pNative)
		fAbs := filepath.IsAbs(fNative)
		if pAbs != fAbs {
			absNorm := strings.ReplaceAll(pBase, "\\", "/")
			relNorm := strings.ReplaceAll(fBase, "\\", "/")
			if fAbs {
				absNorm, relNorm = relNorm, absNorm
			}
			if strings.HasSuffix(absNorm, "/"+relNorm) {
				basePart := absNorm[:len(absNorm)-len(relNorm)]
				if CheckDirectoryKey(basePart, "") == directory {
					return true
				}
			}
		}
	}
	return false
}

func isOrderSensitiveRunner(tool string) bool {
	switch tool {
	case "node", "go-run", "deno-run", "python", "python3", "py", "tsx", "ts-node", "ruby", "perl", "bash", "sh", "pwsh", "powershell":
		return true
	}
	return false
}

func areCheckToolsCompatibleForBroadPass(pass, fail Identity) bool {
	if pass.Tool == fail.Tool {
		return true
	}
	if pass.Kind == "test" && pass.Tool == "pkg-test" {
		return jsTestTools[fail.Tool]
	}
	if pass.Kind == "build" && pass.Tool == "pkg-build" {
		return fail.Tool == "pkg-build" ||
			strings.HasSuffix(fail.Tool, "-build") ||
			fail.Tool == "webpack" ||
			fail.Tool == "rollup" ||
			fail.Tool == "esbuild" ||
			fail.Tool == "tsup"
	}
	return false
}

// DoesPassResolveFailure reports whether a passing check identity resolves a prior failing identity.
func DoesPassResolveFailure(pass, fail Identity) bool {
	if fail.IsMissingSummary {
		return false
	}
	if pass.Kind != "" && fail.Kind != "" && pass.Kind != fail.Kind {
		return false
	}
	dir := CheckDirectory(pass.CheckKey)
	if dir != CheckDirectory(fail.CheckKey) {
		return false
	}
	if pass.CheckKey != "" && pass.CheckKey == fail.CheckKey {
		return true
	}
	if IsDartTool(fail.Tool) {
		if pass.Tool != fail.Tool || len(fail.PathTargets) == 0 {
			return false
		}
		for _, file := range fail.PathTargets {
			covered := false
			for _, p := range pass.PathTargets {
				if p != "" && (p == file || strings.HasPrefix(file, p+"/")) {
					covered = true
					break
				}
			}
			if !covered {
				return false
			}
		}
		return true
	}
	for _, s := range fail.ScopeSelectors {
		if scopeBoundaryPrefixRE.MatchString(s) && !slices.Contains(pass.ScopeSelectors, s) {
			return false
		}
	}
	if pass.IsBroad {
		return areCheckToolsCompatibleForBroadPass(pass, fail)
	}
	if fail.IsBroad {
		return false
	}
	if pass.Tool != fail.Tool && pass.Tool != "named" && fail.Tool != "named" {
		return false
	}
	if pass.Tool == fail.Tool && isOrderSensitiveRunner(pass.Tool) &&
		pass.Subcommand != "" && fail.Subcommand != "" && pass.Subcommand != fail.Subcommand {
		return false
	}
	if len(pass.Filters) > 0 {
		if len(pass.Filters) != len(fail.Filters) {
			return false
		}
		for _, pf := range pass.Filters {
			if !slices.Contains(fail.Filters, pf) {
				return false
			}
		}
	}
	for _, ps := range pass.ScopeSelectors {
		if !slices.Contains(fail.ScopeSelectors, ps) {
			return false
		}
	}
	for _, fs := range fail.ScopeSelectors {
		if scriptOrNamePrefixRE.MatchString(fs) && !slices.Contains(pass.ScopeSelectors, fs) {
			return false
		}
	}
	if len(pass.PathTargets) > 0 {
		if len(fail.PathTargets) == 0 {
			return false
		}
		for _, ft := range fail.PathTargets {
			covered := false
			for _, pt := range pass.PathTargets {
				if checkTargetCovers(pt, ft, dir) {
					covered = true
					break
				}
			}
			if !covered {
				return false
			}
		}
	}
	if len(fail.PathTargets) == 0 && len(fail.ScopeSelectors) == 0 && len(fail.Filters) == 0 {
		return false
	}
	return true
}

// IsSelectionKey reports whether key uses the exact SHA-256 selection:<64hex> format.
func IsSelectionKey(key string) bool {
	return selectionKeyRE.MatchString(key)
}

// LossyLegacyKey reports whether key comes from a pre-v1.22.6 format that may have lost selectors or config flags.
func LossyLegacyKey(key string) bool {
	return !IsSelectionKey(key) && lossyLegacyKeyRE.MatchString(key)
}

// CheckFileScope computes an opaque file-scope proof independent of filter patterns or truncated displays.
func CheckFileScope(id Identity) string {
	if len(id.PathTargets) == 0 {
		return ""
	}
	payload := []any{
		id.Kind,
		id.Tool,
		CheckDirectory(id.CheckKey),
		nonNilSlice(id.ScopeSelectors),
		nonNilSlice(id.PathTargets),
	}
	return sha256Hex(jsonCompactNoEscape(payload))
}

// NeedsSingleEvidence reports whether a single stored failure requires full-command transcript recovery.
func NeedsSingleEvidence(f FailureRef) bool {
	if f.CheckKey == "" || f.MissingDetails || f.FileScope != "" || !LossyLegacyKey(f.CheckKey) {
		return false
	}
	size := len(f.Command)
	return size >= 509 && size <= 512 && !strings.Contains(f.Command, "…"+sha256Hex(f.CheckKey)[:8]+"…")
}

// LegacyIdentity re-keys a complete command only when it reproduces the known stored legacy key.
func LegacyIdentity(key, kind, name, command string, limit int) (Identity, bool) {
	if command == "" || len(command) >= limit-3 {
		return Identity{}, false
	}
	safeKind := strings.TrimSpace(kind)
	if safeKind == "" {
		safeKind = ClassifyVerificationKind(name + " " + command)
	}
	cwdKey := CheckDirectory(key)
	current := ExtractCheckIdentityWithOptions(safeKind, name, command, ExtractOptions{CwdKey: cwdKey})
	isOldDart := IsDartTool(current.Tool) && !strings.Contains(key, ":suite:") &&
		strings.HasPrefix(key, cwdKey+safeKind+":"+current.Tool+":")
	if isOldDart || current.CheckKey == key {
		return current, true
	}
	legacyScope := ExtractCheckIdentityWithOptions(safeKind, name, command, ExtractOptions{CwdKey: cwdKey, LegacyScope: true})
	if legacyScope.CheckKey == key {
		return current, true
	}
	if !IsSelectionKey(key) {
		legacySel := ExtractCheckIdentityWithOptions(safeKind, name, command, ExtractOptions{CwdKey: cwdKey, LegacySelection: true, LegacyScope: true})
		if legacySel.CheckKey == key {
			return current, true
		}
	}
	return Identity{}, false
}

// LegacyBatchSignature builds the canonical deduplication key for a missing-details batch.
func LegacyBatchSignature(batchKeys []string, batchCommands []BatchCommandRef, batchTotalCount, missingFailureCount int) string {
	cmds := make([][]string, 0, len(batchCommands))
	for _, c := range batchCommands {
		cmds = append(cmds, []string{c.Name, strings.TrimSpace(c.Command)})
	}
	payload := []any{
		nonNilSlice(batchKeys),
		cmds,
		batchTotalCount,
		missingFailureCount,
	}
	return jsonCompactNoEscape(payload)
}

func legacyBatchMembers(key string, commands []BatchCommandRef) []Identity {
	var out []Identity
	for _, c := range commands {
		if id, ok := LegacyIdentity(key, c.Kind, c.Name, c.Command, 120); ok {
			out = append(out, id)
		}
	}
	return out
}

// NeedsDirectoryEvidence reports whether two directories in a v1.22.6 batch shared a key suffix
// such that one preview cannot disambiguate which directory owned the scoped command.
func NeedsDirectoryEvidence(batchKeys []string, batchCommands []BatchCommandRef) bool {
	if len(batchKeys) < 2 || len(batchCommands) == 0 {
		return false
	}
	suffixes := make([]string, len(batchKeys))
	counts := make(map[string]int, len(batchKeys))
	for i, k := range batchKeys {
		suf := k[len(CheckDirectory(k)):]
		suffixes[i] = suf
		counts[suf]++
	}
	repeated := make(map[string]bool)
	for suf, n := range counts {
		if n > 1 {
			repeated[suf] = true
		}
	}
	if len(repeated) == 0 {
		return false
	}
	type unmatchedEntry struct {
		prior   string
		clipped bool
	}
	var unmatched []unmatchedEntry
	for _, c := range batchCommands {
		if c.Command == "" {
			continue
		}
		kind := c.Kind
		if kind == "" {
			kind = ClassifyVerificationKind(c.Name + " " + c.Command)
		}
		key := ExtractCheckIdentity(kind, c.Name, c.Command).CheckKey
		matched := false
		for i, suf := range suffixes {
			if suf == key {
				suffixes = append(suffixes[:i], suffixes[i+1:]...)
				matched = true
				break
			}
		}
		if !matched {
			prior := ExtractCheckIdentityWithOptions(kind, c.Name, c.Command, ExtractOptions{LegacyScope: true}).CheckKey
			if prior != key {
				unmatched = append(unmatched, unmatchedEntry{
					prior:   prior,
					clipped: len(c.Command) >= 117,
				})
			}
		}
	}
	for _, key := range suffixes {
		if !repeated[key] {
			continue
		}
		for _, u := range unmatched {
			if (u.clipped && strings.HasPrefix(key, u.prior)) || (!u.clipped && key == u.prior) {
				return true
			}
		}
	}
	return false
}

// NeedsBatchEvidence reports whether a missing-details batch requires transcript receipt recovery.
func NeedsBatchEvidence(batchKeys []string, batchCommands []BatchCommandRef, scopedBatch bool) bool {
	if NeedsDirectoryEvidence(batchKeys, batchCommands) {
		return true
	}
	if scopedBatch || len(batchKeys) == 0 || len(batchCommands) == 0 {
		return false
	}
	hasLong := false
	for _, c := range batchCommands {
		if len(c.Command) >= 117 {
			hasLong = true
			break
		}
	}
	if !hasLong {
		return false
	}
	for _, key := range batchKeys {
		if LossyLegacyKey(key) && !strings.Contains(key, ":suite:") {
			anyMatch := false
			for _, c := range batchCommands {
				if _, ok := LegacyIdentity(key, c.Kind, c.Name, c.Command, 120); ok {
					anyMatch = true
					break
				}
			}
			if !anyMatch {
				return true
			}
		}
	}
	return false
}

// HasLegacyChecks reports whether any failure entry requires historical transcript evidence.
func HasLegacyChecks(failures []FailureRef, forRetry bool) bool {
	for _, item := range failures {
		if item.MissingDetails {
			if forRetry && NeedsBatchEvidence(item.BatchKeys, item.BatchCommands, item.ScopedBatch) {
				return true
			}
		} else if NeedsSingleEvidence(item) {
			return true
		}
	}
	return false
}

// StoredFailureKey computes the deduplication key for a stored failure entry,
// re-authenticating complete batch members even when ScopedBatch is true.
func StoredFailureKey(f FailureRef, id Identity) string {
	key := f.CheckKey
	if NeedsSingleEvidence(f) {
		return jsonCompactNoEscape([]string{key, f.Command})
	}
	if f.MissingDetails {
		if len(f.BatchKeys) == 0 {
			return key
		}
		if len(f.BatchIdentities) == 0 && NeedsBatchEvidence(f.BatchKeys, f.BatchCommands, f.ScopedBatch) {
			return LegacyBatchSignature(f.BatchKeys, f.BatchCommands, f.BatchTotalCount, f.MissingFailureCount)
		}
		var batchKeys []string
		if len(f.BatchIdentities) > 0 {
			batchKeys = make([]string, 0, len(f.BatchIdentities))
			for _, bid := range f.BatchIdentities {
				batchKeys = append(batchKeys, bid.CheckKey)
			}
		} else {
			batchKeys = make([]string, 0, len(f.BatchKeys))
			for _, k := range f.BatchKeys {
				matches := legacyBatchMembers(k, f.BatchCommands)
				if len(matches) == 1 {
					batchKeys = append(batchKeys, matches[0].CheckKey)
				} else {
					batchKeys = append(batchKeys, k)
				}
			}
		}
		return ExtractCheckIdentityWithOptions(f.Kind, "", "", ExtractOptions{
			MissingDetails: true,
			BatchKeys:      batchKeys,
		}).CheckKey
	}
	if key == "" || (id.CheckKey != "" && key == id.CheckKey) {
		return key
	}
	if leg, ok := LegacyIdentity(key, f.Kind, f.Name, f.Command, 512); ok {
		return leg.CheckKey
	}
	return key
}

// ExtractBatchCheckIdentities extracts normalized identities and sorted batch keys for commands.
func ExtractBatchCheckIdentities(commands []BatchCommandRef, opts ExtractOptions) ([]Identity, []string) {
	seen := make(map[string]bool)
	var ids []Identity
	var keys []string
	for _, c := range commands {
		name := StripCheckDurationSuffix(c.Name)
		cmd := strings.TrimSpace(c.Command)
		if name == "" && cmd == "" {
			continue
		}
		kind := c.Kind
		if kind == "" {
			kind = ClassifyVerificationKind(name + " " + cmd)
		}
		itemOpts := opts
		if c.CwdKey != "" {
			itemOpts.CwdKey = c.CwdKey
		}
		id := ExtractCheckIdentityWithOptions(kind, name, cmd, itemOpts)
		if id.CheckKey != "" && !seen[id.CheckKey] {
			seen[id.CheckKey] = true
			ids = append(ids, id)
			keys = append(keys, id.CheckKey)
		}
	}
	sort.Strings(keys)
	return ids, keys
}

// CoversIdentity reports whether any passing identity in passes covers storedKey or id.
func CoversIdentity(passes []Identity, storedKey string, id Identity) bool {
	if storedKey != "" && id.CheckKey != storedKey {
		for _, p := range passes {
			if p.CheckKey == storedKey {
				return true
			}
		}
		return false
	}
	for _, p := range passes {
		if DoesPassResolveFailure(p, id) {
			return true
		}
	}
	return false
}

// DoesBatchPassResolveMissingFailure reports whether passBatchIds covers every member of a missing-details batch.
func DoesBatchPassResolveMissingFailure(passBatchIds []Identity, f FailureRef) bool {
	if len(passBatchIds) == 0 {
		return false
	}
	if len(f.BatchIdentities) == 0 && NeedsBatchEvidence(f.BatchKeys, f.BatchCommands, f.ScopedBatch) {
		return false
	}
	var ids []Identity
	if len(f.BatchIdentities) > 0 {
		ids = f.BatchIdentities
	} else {
		ids, _ = ExtractBatchCheckIdentities(f.BatchCommands, ExtractOptions{})
	}
	byKey := make(map[string]Identity, len(ids))
	for _, id := range ids {
		byKey[id.CheckKey] = id
	}
	var keys []string
	if len(f.BatchIdentities) > 0 || len(f.BatchKeys) == 0 {
		for k := range byKey {
			keys = append(keys, k)
		}
		sort.Strings(keys)
	} else {
		keys = f.BatchKeys
	}
	if len(keys) == 0 || len(keys) < f.BatchTotalCount {
		return false
	}
	for _, key := range keys {
		dir := CheckDirectory(key)
		id, hasID := byKey[key]
		if !hasID && dir != "" {
			if display, ok := byKey[key[len(dir):]]; ok {
				display.CheckKey = key
				id = display
				hasID = true
			}
		}
		if hasID || len(f.BatchIdentities) > 0 {
			if !CoversIdentity(passBatchIds, key, id) {
				return false
			}
			continue
		}
		prior := legacyBatchMembers(key, f.BatchCommands)
		if len(prior) > 0 {
			if len(prior) != 1 || !CoversIdentity(passBatchIds, "", prior[0]) {
				return false
			}
			continue
		}
		if !CoversIdentity(passBatchIds, key, Identity{}) {
			return false
		}
	}
	return true
}

// IsAdhocProbe reports whether a failure represents an explicit ad-hoc probe rather than a real check suite.
func IsAdhocProbe(kind, name, command string, missingDetails, afterSuite bool) bool {
	if name == "" || command == "" || name == command || missingDetails || kind == "build" || len(command) >= 140 {
		return false
	}
	explicit := adhocProbeNameRE.MatchString(name)
	validation := afterSuite && adhocValidationNameRE.MatchString(name)
	return (explicit || validation) && !IsRealVerifyCommand(command)
}

// CheckResolution returns a predicate indicating whether passes resolve a given failure.
func CheckResolution(passes []Identity, batch bool) func(FailureRef) bool {
	var suites []Identity
	for _, p := range passes {
		if (p.Kind == "" || p.Kind == "test") && p.IsBroad && testSuites[p.Tool] {
			suites = append(suites, p)
		}
	}
	var fileScopes map[string]bool
	return func(f FailureRef) bool {
		if f.MissingDetails {
			return batch && DoesBatchPassResolveMissingFailure(passes, f)
		}
		if f.FileScope != "" {
			if fileScopes == nil {
				fileScopes = make(map[string]bool)
				for _, p := range passes {
					if len(p.Filters) == 0 {
						if fs := CheckFileScope(p); fs != "" {
							fileScopes[fs] = true
						}
					}
				}
			}
			if fileScopes[f.FileScope] {
				return true
			}
		}
		cwdKey := CheckDirectory(f.CheckKey)
		for _, s := range suites {
			if CheckDirectory(s.CheckKey) == cwdKey && IsAdhocProbe(f.Kind, f.Name, f.Command, f.MissingDetails, true) {
				return true
			}
		}
		kind := f.Kind
		if kind == "" {
			kind = "test"
		}
		id := ExtractCheckIdentityWithOptions(kind, f.Name, f.Command, ExtractOptions{CwdKey: cwdKey})
		return CoversIdentity(passes, StoredFailureKey(f, id), id)
	}
}
