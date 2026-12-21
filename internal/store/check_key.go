package store

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
)

var (
	checkDirPrefixRE      = regexp.MustCompile(`^cwd:(?:[0-9a-f]{32}|unknown):`)
	selectionKeyRE        = regexp.MustCompile(`:selection:[a-f0-9]{64}$`)
	targetLineSubRE       = regexp.MustCompile(`^(.+?[./][^:]+)(:\d+(?::\d+)?)$`)
	longFlagNameRE        = regexp.MustCompile(`^--[a-z0-9][a-z0-9_-]*$`)
	runScriptSubRE        = regexp.MustCompile(`(?i)^run(?:-script)?$`)
	scriptOrNameSelRE     = regexp.MustCompile(`^(?:script|name):`)
	boundarySelectorRE    = regexp.MustCompile(`^(?:discovery|ws|project):`)
	nonPathTargetPrefixRE = regexp.MustCompile(`^(?:filter|shard|narrow|script|ws|project|name|cargo-target|discovery):`)
	testRunnerCmdRE       = regexp.MustCompile(`(?i)\b(?:vitest|jest|pytest|mocha|ava|playwright|cypress|unittest|rspec|phpunit|ctest|node\s+--test|cargo\s+test|go\s+test|dotnet\s+test|bun\s+test|npm\s+(?:t|test|run\s+[a-z0-9_.:/-]*test[a-z0-9_.:/-]*)|pnpm\s+(?:run\s+)?[a-z0-9_.:/-]*test[a-z0-9_.:/-]*|yarn\s+(?:run\s+)?[a-z0-9_.:/-]*test[a-z0-9_.:/-]*)\b`)
	buildCheckKindRE      = regexp.MustCompile(`(?i)\b(?:build|bundle|compile|tsc|vue-tsc|svelte-check|typecheck|type-check|lint|eslint|oxlint|biome|ruff|flake8|mypy|pyright|basedpyright|pylint|stylelint|shellcheck|clippy|vet|webpack|rollup|tsup|esbuild|vite\s+build|electron-vite\s+build|next\s+build|nuxt\s+build|astro\s+build|cargo\s+(?:build|check|clippy)|go\s+(?:build|vet)|dotnet\s+build|gradle\s+build|mvn\s+(?:compile|package))\b`)
	testOverrideRE        = regexp.MustCompile(`(?i)\b(?:vitest|jest|pytest|mocha|ava|playwright|cypress|unittest|rspec|phpunit|node\s+--test|npm\s+(?:t|test))\b`)
)

var (
	jsTestTools = map[string]bool{
		"vitest": true, "jest": true, "mocha": true, "ava": true,
		"playwright": true, "cypress": true, "node-test": true,
	}
	genericCheckNames = map[string]bool{
		"test": true, "tests": true, "unit": true, "spec": true,
		"vitest": true, "jest": true, "pytest": true, "mocha": true,
		"ava": true, "playwright": true, "cypress": true, "build": true,
		"tsc": true, "typecheck": true, "type-check": true, "lint": true,
		"eslint": true, "biome": true, "check": true, "checks": true,
		"verify": true, "run_checks": true,
	}
	discoveryFlags = map[string]bool{
		"--config": true, "--root": true, "--dir": true,
		"--cwd": true, "--prefix": true, "-c": true,
	}
	defaultFilterValueFlags = map[string]bool{
		"-t": true, "--testnamepattern": true, "--test-name-pattern": true,
		"--test-skip-pattern": true, "-k": true, "--grep": true,
		"-g": true, "--fgrep": true, "--filter": true, "-f": true,
		"-m": true, "--mark": true, "--tag": true, "--tags": true,
		"--group": true, "--suite": true, "--case": true, "--match": true,
		"--select": true, "--test-match": true, "--test-filter": true,
		"-run": true, "-skip": true, "--skip": true,
	}
	syntheticCheckNameRE      = regexp.MustCompile(`^check-\d+$`)
	defaultSelectorValueFlags = map[string]bool{
		"-p": true, "--project": true, "-w": true, "--workspace": true,
	}
	defaultNarrowingBoolFlags = map[string]bool{
		"--only": true, "--only-failures": true, "--lf": true,
		"--last-failed": true, "--ff": true, "--failed-first": true,
		"--changed": true, "--onlychanged": true, "--only-changed": true,
		"--related": true, "--exact": true,
	}
	defaultIgnoredValueFlags = map[string]bool{
		"--reporter": true, "-r": true, "--config": true, "-c": true,
		"--timeout": true, "--test-timeout": true, "--workers": true,
		"--maxworkers": true, "--max-workers": true, "--pool": true,
		"--tb": true, "--maxfail": true, "--dir": true, "--root": true,
		"--cwd": true, "--prefix": true, "--env": true, "--environment": true,
		"--output": true, "-o": true,
	}
	genericCLIBoolFlags = map[string]bool{
		"--all": true, "--bail": true, "--check": true, "--ci": true,
		"--color": true, "--coverage": true, "--debug": true, "--dry-run": true,
		"--fail-fast": true, "--fix": true, "--force": true, "--full": true,
		"--help": true, "--json": true, "--list": true, "--no-color": true,
		"--quiet": true, "--recursive": true, "--run": true, "--short": true,
		"--silent": true, "--strict": true, "--summary": true, "--verbose": true,
		"--version": true, "--watch": true, "--yes": true,
	}
	nodeTestFilterFlags = map[string]bool{
		"--test-name-pattern": true, "--test-skip-pattern": true,
	}
	nodeTestNarrowingFlags = map[string]bool{
		"--test-only": true,
	}
	nodeTestIgnoredFlags = map[string]bool{
		"--test-reporter": true, "--test-reporter-destination": true,
		"--test-concurrency": true, "--test-timeout": true,
		"--import": true, "--loader": true, "--require": true,
		"-r": true, "--conditions": true, "-c": true,
	}
	noFlags = map[string]bool{}
)

type checkIdentity struct {
	kind           string
	tool           string
	targets        []string
	pathTargets    []string
	scopeSelectors []string
	filters        []string
	isBroad        bool
	checkKey       string
}

type collectArgsOpts struct {
	filterValueFlags           map[string]bool
	selectorValueFlags         map[string]bool
	narrowingBoolFlags         map[string]bool
	ignoredValueFlags          map[string]bool
	skipSubcommands            map[string]bool
	parseFlagsAfterDoubleDash  bool
	positionalAsFilter         bool
	cargoTestMode              bool
	consumeUnknownLongFlagVals bool
	jestLike                   bool
	packageRunner              bool
	configRunner               bool
	head                       string
	safeKind                   string
	legacySelection            bool
	legacyScope                bool
}

func cloneBoolMapWith(base map[string]bool, add ...string) map[string]bool {
	out := make(map[string]bool, len(base)+len(add))
	for k, v := range base {
		out[k] = v
	}
	for _, a := range add {
		out[a] = true
	}
	return out
}

func cloneBoolMapWithout(base map[string]bool, remove ...string) map[string]bool {
	rm := make(map[string]bool, len(remove))
	for _, r := range remove {
		rm[r] = true
	}
	out := make(map[string]bool, len(base))
	for k, v := range base {
		if !rm[k] {
			out[k] = v
		}
	}
	return out
}

func marshalJSONNoEscape(v any) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return "[]"
	}
	return strings.TrimSuffix(buf.String(), "\n")
}

func nonNilStrings(in []string) []string {
	if in == nil {
		return []string{}
	}
	return in
}

func classifyCheckKind(name, cmd string) string {
	combined := strings.TrimSpace(name + " " + cmd)
	if combined == "" {
		return "check"
	}
	if testRunnerCmdRE.MatchString(cmd) {
		return "test"
	}
	if buildCheckKindRE.MatchString(combined) && !testOverrideRE.MatchString(combined) {
		return "build"
	}
	return "check"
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
	if text == "~" || strings.HasPrefix(text, "~/") || strings.HasPrefix(text, `~\`) {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if text == "~" {
				return home
			}
			return filepath.Join(home, text[2:])
		}
	}
	return text
}

func checkDirectoryKey(raw, base string) string {
	child := normalizeCheckPath(raw)
	if m := checkDirPrefixRE.FindString(child); m != "" && len(m) == len(child) {
		return m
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

func checkDirectoryFromKey(key string) string {
	return checkDirPrefixRE.FindString(key)
}

func splitCheckTokens(s string) []string {
	var out []string
	var cur strings.Builder
	var quote byte
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if quote != 0 {
			if ch == quote {
				quote = 0
			} else if ch == '\\' && quote == '"' && i+1 < len(s) && (s[i+1] == '"' || s[i+1] == '\\') {
				i++
				cur.WriteByte(s[i])
			} else {
				cur.WriteByte(ch)
			}
			continue
		}
		if ch == '"' || ch == '\'' {
			quote = ch
			continue
		}
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' {
			if cur.Len() > 0 {
				out = append(out, cur.String())
				cur.Reset()
			}
			continue
		}
		cur.WriteByte(ch)
	}
	if cur.Len() > 0 {
		out = append(out, cur.String())
	}
	return out
}

func splitCheckTargetSubSelector(token string) (string, string) {
	if idx := strings.Index(token, "::"); idx > 0 {
		return token[:idx], token[idx:]
	}
	if m := targetLineSubRE.FindStringSubmatch(token); len(m) == 3 {
		return m[1], m[2]
	}
	return token, ""
}

func normalizeTargetTokenLegacy(tok string, legacy bool) string {
	raw := strings.TrimSpace(tok)
	base, sub := raw, ""
	if !legacy {
		base, sub = splitCheckTargetSubSelector(raw)
	}
	file := strings.Trim(base, `"'`)
	file = strings.ReplaceAll(file, "\\", "/")
	for strings.HasPrefix(file, "./") {
		file = file[2:]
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

func sortedUnique(items []string) []string {
	if len(items) == 0 {
		return nil
	}
	seen := make(map[string]bool, len(items))
	out := make([]string, 0, len(items))
	for _, it := range items {
		if it == "" || seen[it] {
			continue
		}
		seen[it] = true
		out = append(out, it)
	}
	sort.Strings(out)
	return out
}

func collectCheckArgs(argsList []string, opts collectArgsOpts) (pathTargets, scopeSelectors, filters []string) {
	target := func(val string) string {
		return normalizeTargetTokenLegacy(val, opts.legacySelection)
	}
	discovery := func(flag, value string) string {
		v := value
		if flag != "--environment" {
			if tv := target(value); tv != "" {
				v = tv
			}
		}
		return "discovery:" + marshalJSONNoEscape([]string{flag, v})
	}
	addFilter := func(flag, value string) {
		if opts.legacySelection {
			if v := target(value); v != "" {
				filters = append(filters, "filter:"+v)
			}
			return
		}
		option := flag
		if opts.jestLike && flag == "-t" {
			option = "--testnamepattern"
		}
		filters = append(filters, marshalJSONNoEscape([]string{option, value}))
	}

	var paths, selectors []string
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
		if !afterDoubleDash && idx == 0 && opts.skipSubcommands[strings.ToLower(tok)] {
			continue
		}
		canParseFlag := !afterDoubleDash || opts.parseFlagsAfterDoubleDash
		if canParseFlag && strings.HasPrefix(tok, "-") {
			eqIdx := strings.IndexByte(tok, '=')
			flagName := strings.ToLower(tok)
			hasInline := eqIdx >= 0
			inlineVal := ""
			if hasInline {
				flagName = strings.ToLower(tok[:eqIdx])
				inlineVal = tok[eqIdx+1:]
			}
			nextVal := func() string {
				if hasInline {
					return inlineVal
				}
				if idx+1 < len(argsList) {
					idx++
					return argsList[idx]
				}
				return ""
			}

			if opts.cargoTestMode {
				switch flagName {
				case "--test", "--bin", "--example":
					if nv := target(nextVal()); nv != "" {
						selectors = append(selectors, "cargo-target:"+flagName[2:]+":"+nv)
					}
					continue
				case "--lib", "--doc", "--bins", "--tests":
					selectors = append(selectors, "cargo-target:"+flagName[2:])
					continue
				case "--workspace", "--all":
					continue
				case "--features":
					addFilter(flagName, nextVal())
					continue
				case "-p", "--package":
					if nv := target(nextVal()); nv != "" {
						selectors = append(selectors, "ws:"+nv)
					}
					continue
				case "--exact", "--ignored":
					filters = append(filters, "narrow:"+flagName)
					continue
				}
			}

			isConfig := opts.configRunner && (flagName == "-c" || flagName == "--config")
			isEnv := flagName == "--environment" && (opts.head == "vitest" || (opts.packageRunner && opts.safeKind == "test"))
			if (!opts.legacySelection && (opts.jestLike || opts.packageRunner) && discoveryFlags[flagName]) ||
				(!opts.legacyScope && (isConfig || isEnv)) {
				df := flagName
				if (opts.jestLike || opts.configRunner) && flagName == "-c" {
					df = "--config"
				}
				selectors = append(selectors, discovery(df, nextVal()))
				continue
			}

			if flagName == "--shard" || (!opts.legacySelection && flagName == "--test-shard") {
				if nv := target(nextVal()); nv != "" {
					filters = append(filters, "shard:"+nv)
				}
				continue
			}
			if opts.selectorValueFlags[flagName] {
				if nv := target(nextVal()); nv != "" {
					prefix := "project"
					if flagName == "-w" || flagName == "--workspace" {
						prefix = "ws"
					}
					selectors = append(selectors, prefix+":"+nv)
				}
				continue
			}
			if opts.filterValueFlags[flagName] {
				addFilter(flagName, nextVal())
				continue
			}
			if opts.narrowingBoolFlags[flagName] {
				filters = append(filters, "narrow:"+flagName)
				continue
			}
			if opts.ignoredValueFlags[flagName] {
				if !hasInline && idx+1 < len(argsList) && !strings.HasPrefix(argsList[idx+1], "-") {
					idx++
				}
				continue
			}
			if opts.consumeUnknownLongFlagVals && !hasInline &&
				longFlagNameRE.MatchString(flagName) &&
				!strings.HasPrefix(flagName, "--no-") &&
				!genericCLIBoolFlags[flagName] &&
				idx+1 < len(argsList) {
				nextTok := argsList[idx+1]
				if nextTok != "" && !strings.HasPrefix(nextTok, "-") && !strings.ContainsAny(nextTok, `\/.`) {
					idx++
				}
			}
			continue
		}
		if opts.positionalAsFilter {
			addFilter("", tok)
		} else if file := target(tok); file != "" {
			paths = append(paths, file)
		}
	}
	return sortedUnique(paths), sortedUnique(selectors), sortedUnique(filters)
}

func splitLegacyLabel(label, fallbackName, fallbackCmd string) (string, string) {
	lCmd := label
	lName := fallbackName
	if strings.HasPrefix(label, "name:") {
		lName = strings.TrimPrefix(label, "name:")
		lCmd = ""
	}
	if lCmd == "" {
		lCmd = fallbackCmd
	}
	return lName, lCmd
}

func extractCheckIdentity(kind, name, cmd, dirKey string, legacySelection, legacyScope bool) checkIdentity {
	normCmd := strings.Join(strings.Fields(strings.TrimSpace(cmd)), " ")
	normName := strings.TrimSpace(name)
	effKind := kind
	if normCmd != "" || normName != "" {
		effKind = classifyCheckKind(normName, normCmd)
	}
	if effKind == "" {
		effKind = "check"
	}

	toks := splitCheckTokens(normCmd)
	tool := ""
	var pathTargets, scopeSelectors, filters []string
	isBroad := false

	if len(toks) > 0 {
		head := strings.ToLower(path.Base(strings.ReplaceAll(toks[0], "\\", "/")))
		head = strings.TrimSuffix(head, ".exe")
		head = strings.TrimSuffix(head, ".cmd")
		head = strings.TrimSuffix(head, ".bat")
		head = strings.TrimSuffix(head, ".ps1")
		head = strings.TrimSuffix(head, ".sh")
		rest := toks[1:]

		jestLike := head == "vitest" || head == "jest"
		packageRunner := head == "npm" || head == "pnpm" || head == "yarn" || head == "bun"
		configRunner := head == "playwright" || head == "pytest"

		baseOpts := collectArgsOpts{
			filterValueFlags:   defaultFilterValueFlags,
			selectorValueFlags: defaultSelectorValueFlags,
			narrowingBoolFlags: defaultNarrowingBoolFlags,
			ignoredValueFlags:  defaultIgnoredValueFlags,
			jestLike:           jestLike,
			packageRunner:      packageRunner,
			configRunner:       configRunner,
			head:               head,
			safeKind:           effKind,
			legacySelection:    legacySelection,
			legacyScope:        legacyScope,
		}
		target := func(val string) string {
			return normalizeTargetTokenLegacy(val, legacySelection)
		}

		switch {
		case packageRunner:
			idx := 0
			var wsTargets []string
			for idx < len(rest) && strings.HasPrefix(rest[idx], "-") {
				flag := strings.ToLower(rest[idx])
				eqIdx := strings.IndexByte(flag, '=')
				flagName := flag
				if eqIdx >= 0 {
					flagName = flag[:eqIdx]
				}
				switch {
				case flag == "-w" || flag == "--workspace" || flag == "--filter" || flag == "-f":
					if idx+1 < len(rest) {
						idx++
						if nw := target(rest[idx]); nw != "" {
							wsTargets = append(wsTargets, "ws:"+nw)
						}
					}
				case strings.HasPrefix(flag, "--workspace=") || strings.HasPrefix(flag, "--filter="):
					if nw := target(rest[idx][eqIdx+1:]); nw != "" {
						wsTargets = append(wsTargets, "ws:"+nw)
					}
				case !legacySelection && discoveryFlags[flagName]:
					val := ""
					if eqIdx >= 0 {
						val = rest[idx][eqIdx+1:]
					} else if idx+1 < len(rest) {
						idx++
						val = rest[idx]
					}
					tv := target(val)
					if tv == "" {
						tv = val
					}
					wsTargets = append(wsTargets, "discovery:"+marshalJSONNoEscape([]string{"package:" + flagName, tv}))
				case flag == "--prefix" || flag == "--cwd" || flag == "--dir" || flag == "-c":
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
			if legacyScope {
				sub = strings.ToLower(sub)
			}
			opts := baseOpts
			opts.parseFlagsAfterDoubleDash = true
			opts.narrowingBoolFlags = cloneBoolMapWith(defaultNarrowingBoolFlags, "-o")
			opts.ignoredValueFlags = cloneBoolMapWithout(defaultIgnoredValueFlags, "-o")
			pathTargets, scopeSelectors, filters = collectCheckArgs(afterSub, opts)
			switch sub {
			case "t", "test":
				tool = "pkg-test"
				scopeSelectors = sortedUnique(append(wsTargets, scopeSelectors...))
				isBroad = len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0
			case "build":
				tool = "pkg-build"
				scopeSelectors = sortedUnique(append(wsTargets, scopeSelectors...))
				isBroad = len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0
			case "":
				tool = head
				scopeSelectors = sortedUnique(append(wsTargets, scopeSelectors...))
				isBroad = len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0
			default:
				tool = "pkg-script"
				scopeSelectors = sortedUnique(append(append([]string{"script:" + sub}, wsTargets...), scopeSelectors...))
				isBroad = false
			}

		case head == "node":
			hasTestFlag := false
			for _, t := range rest {
				if t == "--test" {
					hasTestFlag = true
					break
				}
			}
			opts := baseOpts
			if hasTestFlag {
				tool = "node-test"
				opts.filterValueFlags = nodeTestFilterFlags
				opts.selectorValueFlags = noFlags
				opts.narrowingBoolFlags = nodeTestNarrowingFlags
				opts.ignoredValueFlags = nodeTestIgnoredFlags
				opts.parseFlagsAfterDoubleDash = true
			} else {
				tool = "node"
				opts.consumeUnknownLongFlagVals = true
			}
			pathTargets, scopeSelectors, filters = collectCheckArgs(rest, opts)
			isBroad = len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0

		case head == "cargo":
			sub := ""
			after := rest
			if len(rest) > 0 {
				sub = strings.ToLower(rest[0])
				after = rest[1:]
			}
			if sub != "" {
				tool = "cargo-" + sub
			} else {
				tool = "cargo"
			}
			isCargoTest := sub == "test" || sub == "nextest"
			opts := baseOpts
			opts.parseFlagsAfterDoubleDash = isCargoTest
			opts.positionalAsFilter = isCargoTest
			opts.cargoTestMode = isCargoTest
			pathTargets, scopeSelectors, filters = collectCheckArgs(after, opts)
			isBroad = len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0

		case head == "go":
			sub := ""
			after := rest
			if len(rest) > 0 {
				sub = strings.ToLower(rest[0])
				after = rest[1:]
			}
			if sub != "" {
				tool = "go-" + sub
			} else {
				tool = "go"
			}
			opts := baseOpts
			opts.filterValueFlags = cloneBoolMapWith(defaultFilterValueFlags, "-tags", "--tags", "--run")
			opts.selectorValueFlags = cloneBoolMapWithout(defaultSelectorValueFlags, "-p")
			opts.ignoredValueFlags = cloneBoolMapWith(defaultIgnoredValueFlags, "-timeout", "-count", "-p")
			opts.narrowingBoolFlags = cloneBoolMapWith(defaultNarrowingBoolFlags, "-short", "--short")
			pathTargets, scopeSelectors, filters = collectCheckArgs(after, opts)
			isBroad = len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0

		case head == "dotnet" || head == "deno":
			sub := ""
			after := rest
			if len(rest) > 0 {
				sub = strings.ToLower(rest[0])
				after = rest[1:]
			}
			if sub != "" {
				tool = head + "-" + sub
			} else {
				tool = head
			}
			opts := baseOpts
			opts.parseFlagsAfterDoubleDash = true
			pathTargets, scopeSelectors, filters = collectCheckArgs(after, opts)
			isBroad = len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0

		case head == "vitest" || head == "jest" || head == "playwright" || head == "cypress" || head == "mocha" || head == "pytest":
			tool = head
			opts := baseOpts
			opts.parseFlagsAfterDoubleDash = true
			if head == "vitest" || head == "playwright" || head == "cypress" {
				opts.skipSubcommands = map[string]bool{"run": true, "test": true}
			}
			if jestLike {
				opts.narrowingBoolFlags = cloneBoolMapWith(defaultNarrowingBoolFlags, "-o")
				opts.ignoredValueFlags = cloneBoolMapWithout(defaultIgnoredValueFlags, "-o")
			}
			switch head {
			case "pytest":
				opts.filterValueFlags = cloneBoolMapWith(opts.filterValueFlags, "--deselect", "--ignore")
				opts.narrowingBoolFlags = cloneBoolMapWith(opts.narrowingBoolFlags, "--collect-only", "--co")
			case "vitest":
				opts.filterValueFlags = cloneBoolMapWith(opts.filterValueFlags, "--exclude")
			case "jest":
				opts.filterValueFlags = cloneBoolMapWith(opts.filterValueFlags, "--testpathpattern", "--testpathignorepatterns", "--selectprojects")
			case "mocha":
				opts.filterValueFlags = cloneBoolMapWith(opts.filterValueFlags, "--exclude")
				opts.narrowingBoolFlags = cloneBoolMapWith(opts.narrowingBoolFlags, "--invert", "-i")
			}
			pathTargets, scopeSelectors, filters = collectCheckArgs(rest, opts)
			isBroad = len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0

		case head == "electron-vite" || head == "vite" || head == "next" || head == "nuxt" || head == "turbo" || head == "nx":
			sub := ""
			after := rest
			if len(rest) > 0 {
				sub = strings.ToLower(rest[0])
				after = rest[1:]
			}
			if sub != "" {
				tool = head + "-" + sub
			} else {
				tool = head
			}
			pathTargets, scopeSelectors, filters = collectCheckArgs(after, baseOpts)
			isBroad = len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0

		default:
			tool = head
			opts := baseOpts
			opts.consumeUnknownLongFlagVals = true
			pathTargets, scopeSelectors, filters = collectCheckArgs(rest, opts)
			isBroad = len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0
		}
	}

	cleanName := strings.ToLower(normName)
	isGeneric := isGenericCheckName(cleanName)
	if tool == "" {
		if cleanName != "" && !isGeneric {
			tool = "named"
			scopeSelectors = []string{"name:" + cleanName}
			isBroad = false
		} else {
			if cleanName != "" {
				tool = cleanName
			} else {
				tool = effKind
			}
			isBroad = true
		}
	} else if len(pathTargets) == 0 && len(scopeSelectors) == 0 && len(filters) == 0 &&
		cleanName != "" && !isGeneric && cleanName != tool {
		rawCmdLower := strings.ToLower(normCmd)
		if rawCmdLower == "" || (!strings.Contains(rawCmdLower, cleanName) && len(cleanName) <= 40) {
			scopeSelectors = []string{"name:" + cleanName}
			isBroad = false
		}
	}

	allTargets := make([]string, 0, len(scopeSelectors)+len(pathTargets)+len(filters))
	allTargets = append(allTargets, scopeSelectors...)
	allTargets = append(allTargets, pathTargets...)
	allTargets = append(allTargets, filters...)
	targets := sortedUnique(allTargets)

	hasDiscovery := false
	for _, s := range scopeSelectors {
		if strings.HasPrefix(s, "discovery:") {
			hasDiscovery = true
			break
		}
	}
	hasExactPath := false
	for _, p := range pathTargets {
		if strings.Contains(p, "::") || strings.ContainsAny(p, "|,") {
			hasExactPath = true
			break
		}
	}

	exact := !legacySelection && (len(filters) > 0 || hasDiscovery || hasExactPath)
	selection := "*"
	if exact {
		payload := marshalJSONNoEscape([]any{
			nonNilStrings(scopeSelectors),
			nonNilStrings(pathTargets),
			nonNilStrings(filters),
		})
		sum := sha256.Sum256([]byte(payload))
		selection = "selection:" + hex.EncodeToString(sum[:])
	} else if len(targets) > 0 {
		selection = strings.Join(targets, "|")
	}

	return checkIdentity{
		kind:           effKind,
		tool:           tool,
		targets:        targets,
		pathTargets:    pathTargets,
		scopeSelectors: scopeSelectors,
		filters:        filters,
		isBroad:        isBroad,
		checkKey:       dirKey + effKind + ":" + tool + ":" + selection,
	}
}

func isGenericCheckName(cleanName string) bool {
	return genericCheckNames[cleanName] || syntheticCheckNameRE.MatchString(cleanName)
}

func buildCheckIdentity(kind, name, cmd, cwd, worktree string) checkIdentity {
	return extractCheckIdentity(kind, name, cmd, checkDirectoryKey(cwd, worktree), false, false)
}

func buildCheckKey(kind, name, cmd, cwd, worktree string) string {
	return buildCheckIdentity(kind, name, cmd, cwd, worktree).checkKey
}

func isSelectionKey(key string) bool {
	return selectionKeyRE.MatchString(key)
}

func containsStr(list []string, target string) bool {
	for _, item := range list {
		if item == target {
			return true
		}
	}
	return false
}

func checkTargetCovers(passTarget, failTarget, directory string) bool {
	if passTarget == "" || failTarget == "" {
		return false
	}
	if passTarget == failTarget {
		return true
	}
	if nonPathTargetPrefixRE.MatchString(passTarget) || nonPathTargetPrefixRE.MatchString(failTarget) {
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
	if pSub == "" && strings.HasPrefix(fBase, pBase+"/") && !containsStr(strings.Split(fBase, "/"), "..") {
		return true
	}
	if directory != "" && path.IsAbs(pBase) != path.IsAbs(fBase) {
		abs, rel := pBase, fBase
		if path.IsAbs(fBase) {
			abs, rel = fBase, pBase
		}
		suffix := "/" + rel
		if strings.HasSuffix(abs, suffix) && checkDirectoryKey(abs[:len(abs)-len(rel)], "") == directory {
			return true
		}
	}
	return false
}

func areCheckToolsCompatibleForBroadPass(passID, failID checkIdentity) bool {
	if passID.tool == failID.tool {
		return true
	}
	if passID.kind == "test" && passID.tool == "pkg-test" {
		return jsTestTools[failID.tool]
	}
	if passID.kind == "build" && passID.tool == "pkg-build" {
		return failID.tool == "pkg-build" ||
			strings.HasSuffix(failID.tool, "-build") ||
			failID.tool == "webpack" ||
			failID.tool == "rollup" ||
			failID.tool == "esbuild" ||
			failID.tool == "tsup"
	}
	return false
}

func doesPassResolveFailure(passID, failID checkIdentity) bool {
	if passID.kind != failID.kind {
		return false
	}
	if checkDirectoryFromKey(passID.checkKey) != checkDirectoryFromKey(failID.checkKey) {
		return false
	}
	if passID.checkKey != "" && passID.checkKey == failID.checkKey {
		return true
	}
	for _, s := range failID.scopeSelectors {
		if boundarySelectorRE.MatchString(s) && !containsStr(passID.scopeSelectors, s) {
			return false
		}
	}
	if passID.isBroad {
		return areCheckToolsCompatibleForBroadPass(passID, failID)
	}
	if failID.isBroad {
		return false
	}
	if passID.tool != failID.tool && passID.tool != "named" && failID.tool != "named" {
		return false
	}
	if len(passID.filters) > 0 {
		if len(passID.filters) != len(failID.filters) {
			return false
		}
		for _, pf := range passID.filters {
			if !containsStr(failID.filters, pf) {
				return false
			}
		}
	}
	for _, ps := range passID.scopeSelectors {
		if !containsStr(failID.scopeSelectors, ps) {
			return false
		}
	}
	for _, fs := range failID.scopeSelectors {
		if scriptOrNameSelRE.MatchString(fs) && !containsStr(passID.scopeSelectors, fs) {
			return false
		}
	}
	if len(passID.pathTargets) > 0 {
		if len(failID.pathTargets) == 0 {
			return false
		}
		dir := checkDirectoryFromKey(passID.checkKey)
		for _, ft := range failID.pathTargets {
			covered := false
			for _, pt := range passID.pathTargets {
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
	if len(failID.pathTargets) == 0 && len(failID.scopeSelectors) == 0 && len(failID.filters) == 0 {
		return false
	}
	return true
}

func resolveStoredFailureIdentity(f UnresolvedFailure) checkIdentity {
	key := strings.TrimSpace(f.CheckKey)
	dirKey := checkDirectoryFromKey(key)
	if dirKey != "" && f.Command != "" && len(f.Command) < 509 {
		current := extractCheckIdentity(f.Kind, f.Name, f.Command, dirKey, false, false)
		if current.checkKey == key {
			return current
		}
		if legacyScope := extractCheckIdentity(f.Kind, f.Name, f.Command, dirKey, false, true); legacyScope.checkKey == key {
			return current
		}
		if !isSelectionKey(key) {
			if legacySel := extractCheckIdentity(f.Kind, f.Name, f.Command, dirKey, true, false); legacySel.checkKey == key {
				return current
			}
		}
	}
	if dirKey != "" {
		return checkIdentity{kind: f.Kind, checkKey: key}
	}
	return extractCheckIdentity(f.Kind, f.Name, f.Command, "", false, false)
}

func canonicalizeCheckKey(existingKey, fallbackKind, name, cmd, cwd, worktree string) string {
	k := strings.TrimSpace(existingKey)
	if checkDirPrefixRE.MatchString(k) {
		return k
	}
	if parts := strings.SplitN(k, "|", 3); len(parts) == 3 {
		legacyKind, legacyDir, legacyLabel := parts[0], parts[1], parts[2]
		if legacyKind == "test" || legacyKind == "build" || legacyKind == "check" {
			lName, lCmd := splitLegacyLabel(legacyLabel, name, cmd)
			return buildCheckKey(legacyKind, lName, lCmd, legacyDir, "")
		}
	}
	if parts := strings.SplitN(k, "|", 2); len(parts) == 2 && (parts[0] == "test" || parts[0] == "build" || parts[0] == "check") {
		lName, lCmd := splitLegacyLabel(parts[1], name, cmd)
		return buildCheckKey(parts[0], lName, lCmd, cwd, worktree)
	}
	if cmd != "" || name != "" {
		return buildCheckKey(fallbackKind, name, cmd, cwd, worktree)
	}
	return k
}
