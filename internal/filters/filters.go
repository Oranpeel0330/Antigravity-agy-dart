package filters

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"agy-dart/internal/config"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/security"
	"agy-dart/internal/utf8cap"
)

const (
	MaxFilteredOutputBytes = 7900
	maxProjectRulesBytes   = 64 * 1024
	maxProjectRulesCount   = 20
	maxRulesCacheEntries   = 32
	maxCustomLineChars     = 4096
	maxCustomCmdChars      = 2048
)

var customRuleIDRE = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$`)

type FilterOptions struct {
	Command  string
	MaxBytes int
	SourceID string
	Notes    []string
}

type Rule struct {
	ID                 string
	RawID              string
	Custom             bool
	PreserveTailOnFail bool
	AllowShortIS       bool
	MatchPattern       *regexp.Regexp
	KeepPattern        *regexp.Regexp
	DropPattern        *regexp.Regexp
	MaxLines           int
	matchFn            func(cmd string) (matched bool, skipTarget string)
	skipFn             func(skipTarget string) bool
	filterFn           func(combined string, exitCode int, opts *FilterOptions) string
}

type Rejection struct {
	ID      string `json:"id"`
	Field   string `json:"field"`
	Reason  string `json:"reason"`
	Pattern string `json:"pattern,omitempty"`
}

type FilterFileDiagnostics struct {
	Path          string      `json:"path"`
	Exists        bool        `json:"exists"`
	Error         string      `json:"error,omitempty"`
	LoadedCount   int         `json:"loadedCount"`
	LoadedIDs     []string    `json:"loadedIds"`
	RejectedCount int         `json:"rejectedCount"`
	Rejected      []Rejection `json:"rejected"`
}

type MatchOptions struct {
	Cwd               string
	FallbackCwd       string
	Env               config.Env
	GlobalFiltersPath string
	BuiltinOnly       bool
	ExcludeGlobal     bool
	Shell             security.Shell
}

func IsSelfInvocation(cmd string) bool {
	if strings.Contains(cmd, "cli-filter.mjs") {
		return true
	}
	return selfAgyDartRE.MatchString(cmd)
}

var selfAgyDartRE = regexp.MustCompile(`(?:^|[\s"'/\\])agy-dart(?:\.exe)?["']?\s+cli-filter(?:\s|$)`)

var coreSkipFlagTokens = map[string]bool{
	"--help": true, "-h": true, "--version": true, "-V": true,
	"--watch": true, "-w": true, "--ui": true, "--interactive": true,
	"--json": true, "--short": true, "--stat": true,
	"--numstat": true, "--shortstat": true, "--name-only": true, "--name-status": true,
	"-ojson": true, "-oyaml": true,
}

func hasCoreSkipFlag(cmd string) bool {
	fields := strings.Fields(cmd)
	for i, tok := range fields {
		if coreSkipFlagTokens[tok] {
			return true
		}
		for _, prefix := range []string{"--porcelain=", "--format=", "--pretty=", "--reporter=json", "--output=json", "--output=yaml", "-o=json", "-o=yaml"} {
			if strings.HasPrefix(tok, prefix) {
				return true
			}
		}
		if tok == "--porcelain" || tok == "--format" || tok == "--pretty" {
			return true
		}
		if (tok == "--reporter" || tok == "--output" || tok == "-o") && i+1 < len(fields) {
			next := fields[i+1]
			if tok == "--reporter" && next == "json" {
				return true
			}
			if (tok == "--output" || tok == "-o") && (next == "json" || next == "yaml" || strings.HasPrefix(next, "jsonpath") || strings.HasPrefix(next, "go-template")) {
				return true
			}
		}
	}
	return false
}

func hasShortISFlag(cmd string) bool {
	for _, tok := range strings.Fields(cmd) {
		if tok == "-i" || tok == "-s" {
			return true
		}
	}
	return false
}

func Builtin() []Rule {
	return append([]Rule(nil), builtinRules...)
}

func Match(rules []Rule, cmd string, sh security.Shell) (Rule, bool) {
	trimmed := strings.TrimSpace(cmd)
	if trimmed == "" || IsSelfInvocation(trimmed) {
		return Rule{}, false
	}
	_, inner, _, ok := security.UnwrapSafeCompoundCommand(trimmed)
	if !ok || !security.ShellSafe(inner, sh) {
		return Rule{}, false
	}
	if hasCoreSkipFlag(inner) {
		return Rule{}, false
	}
	shortIS := hasShortISFlag(inner)

	for _, r := range rules {
		if r.Custom {
			if shortIS || len(inner) > maxCustomCmdChars {
				continue
			}
		}
		matched := false
		skipTarget := inner
		if r.matchFn != nil {
			matched, skipTarget = r.matchFn(inner)
		} else if r.MatchPattern != nil {
			matched = r.MatchPattern.MatchString(inner)
		}
		if !matched {
			continue
		}
		if shortIS && !r.AllowShortIS {
			return Rule{}, false
		}
		if r.skipFn != nil && r.skipFn(skipTarget) {
			return Rule{}, false
		}
		return r, true
	}
	return Rule{}, false
}

func resolveSearchDirs(cmd string, opts MatchOptions) []string {
	var home string
	if opts.Env != nil {
		home = resolveGlobalHomeDir(opts.Env)
	} else {
		home = resolveGlobalHomeDir(config.OSEnv())
	}

	baseCwd := strings.TrimSpace(opts.Cwd)
	if baseCwd == "" {
		if opts.Env != nil {
			baseCwd = strings.TrimSpace(opts.Env.Cwd())
		} else if wd, err := os.Getwd(); err == nil {
			baseCwd = wd
		}
	}

	var dirs []string
	seen := make(map[string]bool)
	addDir := func(d string) {
		d = strings.TrimSpace(d)
		if d == "" {
			return
		}
		if abs, err := filepath.Abs(d); err == nil {
			d = abs
		} else {
			d = filepath.Clean(d)
		}
		key := NormalizeFilterPathKey(d)
		if seen[key] {
			return
		}
		seen[key] = true
		dirs = append(dirs, d)
	}

	if cdDir, _, _, ok := security.UnwrapSafeCompoundCommand(strings.TrimSpace(cmd)); ok && cdDir != "" {
		expanded := pathutil.ExpandHome(cdDir, home)
		if !filepath.IsAbs(expanded) && baseCwd != "" {
			expanded = filepath.Join(baseCwd, expanded)
		}
		addDir(expanded)
	}
	addDir(baseCwd)
	if fb := strings.TrimSpace(opts.FallbackCwd); fb != "" {
		addDir(fb)
	}
	return dirs
}

// ResolveRulesForCommand returns all candidate rules in strict precedence order:
// Built-in FIRST, then project `.agy-dart/filters.json` (unwrapped `cd`/`Set-Location`
// target dir first, then caller cwd / fallback cwd), then user-global `~/.agy-dart/filters.json`
// (deduped when sharing a path with any project dir, and skipping global rules whose
// RawID is shadowed by a valid loaded project rule).
func ResolveRulesForCommand(cmd string, opts MatchOptions) []Rule {
	out := make([]Rule, 0, len(builtinRules)+8)
	out = append(out, builtinRules...)
	if opts.BuiltinOnly {
		return out
	}

	searchDirs := resolveSearchDirs(cmd, opts)
	projectIDs := make(map[string]bool)
	searchedFiles := make(map[string]bool)

	for _, dir := range searchDirs {
		absFile := filepath.Join(dir, ".agy-dart", "filters.json")
		searchedFiles[NormalizeFilterPathKey(absFile)] = true
		projRules, _, _ := loadFilterRulesCached(absFile)
		for _, r := range projRules {
			projectIDs[r.RawID] = true
			out = append(out, r)
		}
	}

	if !opts.ExcludeGlobal {
		globalPath := GlobalFilterRulesPath(opts.Env, opts.GlobalFiltersPath)
		if globalPath != "" && !searchedFiles[NormalizeFilterPathKey(globalPath)] {
			globalRules, _, _ := loadFilterRulesCached(globalPath)
			for _, r := range globalRules {
				if projectIDs[r.RawID] {
					continue
				}
				out = append(out, r)
			}
		}
	}
	return out
}

// MatchWithConfig matches cmd enforcing strict precedence: Built-in FIRST, then
// Project `.agy-dart/filters.json` (unwrapped `cd`/`Set-Location` target dir first,
// then caller cwd), then Global `~/.agy-dart/filters.json` (deduped, with valid
// project rules overriding global rules by RawID).
func MatchWithConfig(cmd string, opts MatchOptions) (Rule, bool) {
	trimmed := strings.TrimSpace(cmd)
	if trimmed == "" || IsSelfInvocation(trimmed) {
		return Rule{}, false
	}
	_, inner, _, ok := security.UnwrapSafeCompoundCommand(trimmed)
	if !ok || !security.ShellSafe(inner, opts.Shell) {
		return Rule{}, false
	}
	if hasCoreSkipFlag(inner) {
		return Rule{}, false
	}
	shortIS := hasShortISFlag(inner)

	for _, r := range builtinRules {
		matched := false
		skipTarget := inner
		if r.matchFn != nil {
			matched, skipTarget = r.matchFn(inner)
		} else if r.MatchPattern != nil {
			matched = r.MatchPattern.MatchString(inner)
		}
		if !matched {
			continue
		}
		if shortIS && !r.AllowShortIS {
			return Rule{}, false
		}
		if r.skipFn != nil && r.skipFn(skipTarget) {
			return Rule{}, false
		}
		return r, true
	}

	if opts.BuiltinOnly || shortIS || len(inner) > maxCustomCmdChars {
		return Rule{}, false
	}

	searchDirs := resolveSearchDirs(trimmed, opts)
	projectIDs := make(map[string]bool)
	searchedFiles := make(map[string]bool)

	for _, dir := range searchDirs {
		absFile := filepath.Join(dir, ".agy-dart", "filters.json")
		searchedFiles[NormalizeFilterPathKey(absFile)] = true
		projRules, _, _ := loadFilterRulesCached(absFile)
		for _, r := range projRules {
			projectIDs[r.RawID] = true
			if r.MatchPattern != nil && r.MatchPattern.MatchString(inner) {
				return r, true
			}
		}
	}

	if !opts.ExcludeGlobal {
		globalPath := GlobalFilterRulesPath(opts.Env, opts.GlobalFiltersPath)
		if globalPath != "" && !searchedFiles[NormalizeFilterPathKey(globalPath)] {
			globalRules, _, _ := loadFilterRulesCached(globalPath)
			for _, r := range globalRules {
				if projectIDs[r.RawID] {
					continue
				}
				if r.MatchPattern != nil && r.MatchPattern.MatchString(inner) {
					return r, true
				}
			}
		}
	}

	return Rule{}, false
}

// ResolveRuleByID resolves a rule by ID for execution/filtering (`cli-filter`):
// Built-in FIRST, then Project (checking `execCwd`/`cd` target + `FallbackCwd`),
// then Global (deduped, skipping valid project RawIDs), preferring rules whose
// MatchPattern matches the unwrapped command before falling back to ID-only match.
func ResolveRuleByID(ruleID, cmd string, opts MatchOptions) Rule {
	if ruleID == "" {
		return Rule{}
	}
	for _, r := range builtinRules {
		if r.ID == ruleID {
			return r
		}
	}

	innerCmd := strings.TrimSpace(cmd)
	if _, unwrappedInner, _, ok := security.UnwrapSafeCompoundCommand(innerCmd); ok && unwrappedInner != "" {
		innerCmd = unwrappedInner
	}
	canTestInner := innerCmd != "" && len(innerCmd) <= maxCustomCmdChars

	searchDirs := resolveSearchDirs(cmd, opts)
	projectIDs := make(map[string]bool)
	searchedFiles := make(map[string]bool)
	loadedByDir := make([][]Rule, 0, len(searchDirs))

	for _, dir := range searchDirs {
		absFile := filepath.Join(dir, ".agy-dart", "filters.json")
		searchedFiles[NormalizeFilterPathKey(absFile)] = true
		projRules, _, _ := loadFilterRulesCached(absFile)
		loadedByDir = append(loadedByDir, projRules)
		for _, r := range projRules {
			projectIDs[r.RawID] = true
		}
	}

	matchesID := func(r Rule) bool {
		return r.ID == ruleID || r.RawID == ruleID
	}

	if canTestInner {
		for _, projRules := range loadedByDir {
			for _, r := range projRules {
				if matchesID(r) && r.MatchPattern != nil && r.MatchPattern.MatchString(innerCmd) {
					return r
				}
			}
		}
	}
	for _, projRules := range loadedByDir {
		for _, r := range projRules {
			if matchesID(r) {
				return r
			}
		}
	}

	if !opts.ExcludeGlobal {
		globalPath := GlobalFilterRulesPath(opts.Env, opts.GlobalFiltersPath)
		if globalPath != "" && !searchedFiles[NormalizeFilterPathKey(globalPath)] {
			globalRules, _, _ := loadFilterRulesCached(globalPath)
			if canTestInner {
				for _, r := range globalRules {
					if !projectIDs[r.RawID] && matchesID(r) && r.MatchPattern != nil && r.MatchPattern.MatchString(innerCmd) {
						return r
					}
				}
			}
			for _, r := range globalRules {
				if !projectIDs[r.RawID] && matchesID(r) {
					return r
				}
			}
		}
	}

	return Rule{ID: ruleID}
}

func Apply(r Rule, out []byte, exitCode int, b utf8cap.Budget) string {
	return ApplyWithOptions(r, out, exitCode, b, FilterOptions{})
}

func ApplyWithOptions(r Rule, out []byte, exitCode int, b utf8cap.Budget, inOpts FilterOptions) string {
	maxBytes := int(b)
	if maxBytes <= 0 {
		if inOpts.MaxBytes > 0 {
			maxBytes = inOpts.MaxBytes
		} else {
			maxBytes = MaxFilteredOutputBytes
		}
	}
	rawCombined := string(out)
	rawBytes := len(rawCombined)
	cleaned := StripANSIAndProgress(rawCombined)
	cleanedBytes := len(cleaned)

	completePassing := false
	if r.ID == "build-lint" {
		completePassing = cleanedBytes <= maxBytes
	} else if r.ID == "test-runner" {
		completePassing = rawBytes <= maxBytes && !startsLikeJSON(cleaned)
	}
	if exitCode == 0 && completePassing {
		return fitBudget(cleaned, utf8cap.Budget(maxBytes))
	}

	sourceID := strings.TrimSpace(inOpts.SourceID)
	sourceHint := ""
	if sourceID != "" {
		sourceHint = fmt.Sprintf(" full output indexed as %s (query via agy-dart_context ctx_search)", sourceID)
	}

	reserveFooter := 240
	if l := 160 + len(r.ID) + len(sourceHint); l > reserveFooter {
		reserveFooter = l
	}
	jsonCrushThreshold := maxBytes - 300
	if jsonCrushThreshold < 512 {
		jsonCrushThreshold = 512
	}
	crushBudget := maxBytes - reserveFooter
	if crushBudget < 256 {
		crushBudget = 256
	}
	if crushBudget > maxBytes {
		crushBudget = maxBytes
	}

	opts := &FilterOptions{
		Command:  inOpts.Command,
		MaxBytes: crushBudget,
		SourceID: sourceID,
		Notes:    append([]string(nil), inOpts.Notes...),
	}

	filtered := ""
	crushedJSON := false
	truncated := false
	hasExplicitLineFilters := r.Custom && (r.KeepPattern != nil || r.DropPattern != nil)
	if !hasExplicitLineFilters && len(cleaned) > jsonCrushThreshold && IsJSONLike(cleaned) {
		if crushed, ok := CrushJSONWithOptions(cleaned, CrushOptions{
			MaxBytes: crushBudget,
			SourceID: sourceID,
		}); ok && crushed.Crushed {
			filtered = crushed.Text
			crushedJSON = true
			opts.Notes = append(opts.Notes, "json-crushed")
		}
	}

	if !crushedJSON {
		if r.filterFn != nil {
			filtered = r.filterFn(cleaned, exitCode, opts)
		} else if r.Custom {
			filtered = filterDeclarativeRule(r, cleaned, exitCode)
		} else {
			filtered = cleaned
		}
		if filtered == "" && cleaned != "" {
			filtered = cleaned
		}
		if len(filtered) > jsonCrushThreshold && IsJSONLike(filtered) {
			if crushed, ok := CrushJSONWithOptions(filtered, CrushOptions{
				MaxBytes: crushBudget,
				SourceID: sourceID,
			}); ok && crushed.Crushed {
				filtered = crushed.Text
				crushedJSON = true
				opts.Notes = append(opts.Notes, "json-crushed")
			}
		}
	}

	if len(opts.Notes) == 0 && !crushedJSON && filtered == cleaned && cleanedBytes <= maxBytes {
		return fitBudget(cleaned, utf8cap.Budget(maxBytes))
	}

	keepTail := exitCode != 0 && r.ID != ""
	computeBodyBudget := func() int {
		reserve := 180
		if exitCode != 0 {
			reserve = 200
		}
		reserve += len(r.ID) + len(strings.Join(opts.Notes, ", ")) + len(sourceHint)
		if reserve < reserveFooter {
			reserve = reserveFooter
		}
		avail := maxBytes - reserve
		if avail < 0 {
			return 0
		}
		return avail
	}
	bodyBudget := computeBodyBudget()

	templateFolded := false
	skipTemplateFold := r.ID == "git-diff" || r.ID == "git-status"
	if !crushedJSON && !skipTemplateFold && len(filtered) > bodyBudget && !IsJSONLike(filtered) {
		if tpl := CollapseRepetitiveLogTemplates(filtered); tpl.Folded {
			filtered = tpl.Text
			templateFolded = true
			truncated = true
			opts.Notes = append(opts.Notes, "template-folded")
			bodyBudget = computeBodyBudget()
		}
	}

	if len(filtered) > bodyBudget {
		if exitCode != 0 {
			var directives []string
			if (r.ID == "test-runner" || r.ID == "playwright") && HasTapDirective(filtered) {
				for _, line := range strings.Split(filtered, "\n") {
					if IsTapDirectiveResultLine(line) {
						directives = append(directives, line)
					}
				}
			}
			directiveText := strings.Join(directives, "\n")
			directiveBytes := len(directiveText)
			failureBudget := bodyBudget
			if len(directives) > 0 {
				filtered = StripTapDirectiveBlocks(filtered)
				tapReserve := bodyBudget - 450
				if fifth := bodyBudget / 5; fifth < tapReserve {
					tapReserve = fifth
				}
				if directiveBytes+1 < tapReserve {
					tapReserve = directiveBytes + 1
				}
				if tapReserve < 0 {
					tapReserve = 0
				}
				failureBudget = bodyBudget - tapReserve
			}
			if anchored, ok := CompactFailureWithErrorAnchors(filtered, failureBudget); ok {
				filtered = anchored
				opts.Notes = append(opts.Notes, "error-anchors")
			} else if keepTail {
				filtered = TruncateHeadTailUTF8(filtered, failureBudget, "")
			} else {
				filtered = utf8cap.Truncate(filtered, failureBudget)
			}
			if len(directives) > 0 {
				available := bodyBudget - len(filtered) - 1
				const marker = "... [TAP directives omitted] ..."
				extra := directiveText
				if directiveBytes > available {
					remaining := available - len(marker)
					var sample []string
					for _, line := range directives {
						size := len(line) + 1
						if size > remaining {
							continue
						}
						sample = append(sample, line)
						remaining -= size
					}
					if available >= len(marker) {
						sample = append(sample, marker)
						extra = strings.Join(sample, "\n")
					} else {
						extra = ""
					}
				}
				if extra != "" {
					if filtered != "" {
						filtered = filtered + "\n" + extra
					} else {
						filtered = extra
					}
				}
			}
		} else if (r.ID == "build-lint" || r.ID == "gradle") && !crushedJSON {
			filtered = fitBuildOutputEnds(filtered, bodyBudget)
		} else if !r.Custom && !crushedJSON {
			filtered = TruncateHeadTailUTF8(filtered, bodyBudget, "\n... [middle output omitted] ...\n")
		} else {
			filtered = utf8cap.Truncate(filtered, bodyBudget)
		}
		truncated = true
	}

	filteredBytes := len(filtered)
	savedBytes := rawBytes - filteredBytes
	if savedBytes < 0 {
		savedBytes = 0
	}
	wasFiltered := truncated || crushedJSON || templateFolded || savedBytes >= 256 || len(opts.Notes) > 0
	if wasFiltered {
		pct := 0
		if rawBytes > 0 {
			pct = int(math.Round(float64(savedBytes) * 100.0 / float64(rawBytes)))
		}
		metaParts := []string{
			fmt.Sprintf("rule=%s", r.ID),
			fmt.Sprintf("%dB -> %dB (-%d%%)", rawBytes, filteredBytes, pct),
		}
		metaParts = append(metaParts, opts.Notes...)
		capTag := ""
		if truncated {
			capTag = ", capped <=8.8KB"
		}
		sourceSuffix := ""
		if sourceHint != "" {
			sourceSuffix = ";" + sourceHint
		}
		footer := fmt.Sprintf("\n[agy-dart cli-filter: %s%s%s]", strings.Join(metaParts, ", "), capTag, sourceSuffix)
		preserveTail := keepTail || (!r.Custom && !crushedJSON)
		return fitBodyWithFooter(filtered, footer, utf8cap.Budget(maxBytes), preserveTail)
	}
	return fitBudget(filtered, utf8cap.Budget(maxBytes))
}

func fitBodyWithFooter(body, footer string, b utf8cap.Budget, keepTail bool) string {
	body = utf8cap.WellFormed(body)
	footer = utf8cap.WellFormed(footer)
	limit := int(b)
	if limit <= 0 {
		return ""
	}
	footerEsc := utf8cap.EscapedLen(footer)
	footerRaw := len(footer)
	if footerEsc >= limit || footerRaw >= limit {
		return fitBudget(footer, b)
	}
	if len(body)+footerRaw <= limit && utf8cap.EscapedLen(body)+footerEsc <= limit {
		return body + footer
	}

	remEsc := limit - footerEsc
	remRaw := limit - footerRaw
	target := remRaw
	if remEsc < target {
		target = remEsc
	}
	cur := body
	marker := "\n... [middle output omitted] ...\n"
	if keepTail && strings.Contains(cur, "\n... [middle output omitted] ...\n") {
		// Preserve both ends while shrinking to fit the JSON-escaped wire budget.
		marker = "\n... [middle output omitted] ...\n"
	}
	for iter := 0; iter < 6 && target > 0; iter++ {
		if keepTail {
			cur = TruncateHeadTailUTF8(body, target, marker)
		} else {
			cur = utf8cap.Truncate(body, target)
		}
		curEsc := utf8cap.EscapedLen(cur)
		if len(cur)+footerRaw <= limit && curEsc+footerEsc <= limit {
			return cur + footer
		}
		over := curEsc - remEsc
		if rawOver := len(cur) - remRaw; rawOver > over {
			over = rawOver
		}
		if over <= 0 {
			over = 16
		}
		target -= over + 16
	}
	cur = utf8cap.TruncateEscaped(body, utf8cap.Budget(remEsc))
	if len(cur) > remRaw {
		cur = utf8cap.Truncate(cur, remRaw)
	}
	return cur + footer
}

func fitBudget(s string, b utf8cap.Budget) string {
	s = utf8cap.WellFormed(s)
	if len(s) > int(b) {
		s = utf8cap.Truncate(s, int(b))
	}
	if utf8cap.EscapedLen(s) > int(b) {
		s = utf8cap.TruncateEscaped(s, b)
	}
	return s
}

type projectFiltersFile struct {
	Rules []json.RawMessage `json:"rules"`
}

type rawProjectRule struct {
	ID                 string `json:"id"`
	Match              string `json:"match"`
	Keep               string `json:"keep"`
	Drop               string `json:"drop"`
	MaxLines           *int   `json:"maxLines"`
	PreserveTailOnFail *bool  `json:"preserveTailOnFail"`
}

type rulesCacheEntry struct {
	mtimeNs  int64
	size     int64
	rules    []Rule
	rejected []Rejection
}

var (
	rulesCacheMu    sync.Mutex
	rulesCache      = make(map[string]rulesCacheEntry)
	rulesCacheOrder []string
)

// NormalizeFilterPathKey returns a normalized absolute path key (lowercased on Windows).
func NormalizeFilterPathKey(absPath string) string {
	trimmed := strings.TrimSpace(absPath)
	if trimmed == "" {
		return ""
	}
	resolved := filepath.Clean(trimmed)
	if abs, err := filepath.Abs(resolved); err == nil {
		resolved = abs
	}
	if runtime.GOOS == "windows" {
		return strings.ToLower(resolved)
	}
	return resolved
}

func resolveGlobalHomeDir(env config.Env) string {
	if env == nil {
		env = config.OSEnv()
	}
	if runtime.GOOS == "windows" {
		if v, ok := env.Lookup("USERPROFILE"); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
		if v, ok := env.Lookup("HOME"); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	} else {
		if v, ok := env.Lookup("HOME"); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
		if v, ok := env.Lookup("USERPROFILE"); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return strings.TrimSpace(env.Home())
}

// GlobalFilterRulesPath resolves the user-global filters.json path (`~/.agy-dart/filters.json`),
// honoring explicitPath or `AGY_DART_FILTERS_PATH` overrides.
func GlobalFilterRulesPath(env config.Env, explicitPath string) string {
	if env == nil {
		env = config.OSEnv()
	}
	rawCustom := strings.TrimSpace(explicitPath)
	if rawCustom == "" {
		if v, ok := env.Lookup("AGY_DART_FILTERS_PATH"); ok && strings.TrimSpace(v) != "" {
			rawCustom = strings.TrimSpace(v)
		}
	}
	home := resolveGlobalHomeDir(env)
	if rawCustom != "" {
		expanded := pathutil.ExpandHome(rawCustom, home)
		if !filepath.IsAbs(expanded) {
			if cwd := strings.TrimSpace(env.Cwd()); cwd != "" {
				expanded = filepath.Join(cwd, expanded)
			}
		}
		if abs, err := filepath.Abs(expanded); err == nil {
			return abs
		}
		return filepath.Clean(expanded)
	}
	if home == "" {
		return ""
	}
	absHome := filepath.Clean(home)
	if a, err := filepath.Abs(absHome); err == nil {
		absHome = a
	}
	return filepath.Join(absHome, ".agy-dart", "filters.json")
}

type parsedFilterFile struct {
	exists   bool
	fileErr  string
	stat     os.FileInfo
	rules    []Rule
	rejected []Rejection
}

func parseFilterFile(absPath string) parsedFilterFile {
	if strings.TrimSpace(absPath) == "" {
		return parsedFilterFile{}
	}
	st, err := os.Stat(absPath)
	if err != nil {
		if os.IsNotExist(err) {
			return parsedFilterFile{exists: false}
		}
		return parsedFilterFile{exists: false}
	}
	if !st.Mode().IsRegular() {
		return parsedFilterFile{exists: true, stat: st, fileErr: "not_a_file"}
	}
	if st.Size() <= 0 {
		return parsedFilterFile{exists: true, stat: st, fileErr: "empty_file"}
	}
	if st.Size() > maxProjectRulesBytes {
		return parsedFilterFile{exists: true, stat: st, fileErr: "file_too_large"}
	}
	data, err := os.ReadFile(absPath)
	if err != nil {
		return parsedFilterFile{exists: true, stat: st, fileErr: "read_error"}
	}
	raw := strings.TrimPrefix(string(data), "\uFEFF")
	var doc projectFiltersFile
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		return parsedFilterFile{exists: true, stat: st, fileErr: "invalid_json"}
	}
	if doc.Rules == nil {
		return parsedFilterFile{exists: true, stat: st, fileErr: "invalid_schema"}
	}
	if len(doc.Rules) > maxProjectRulesCount {
		return parsedFilterFile{exists: true, stat: st, fileErr: "too_many_rules"}
	}

	var rules []Rule
	var rejected []Rejection
	seen := make(map[string]bool)
	for idx, entryRaw := range doc.Rules {
		var item rawProjectRule
		if err := json.Unmarshal(entryRaw, &item); err != nil {
			rejected = append(rejected, Rejection{ID: fmt.Sprintf("#%d", idx), Field: "entry", Reason: "invalid_entry"})
			continue
		}
		id := strings.TrimSpace(item.ID)
		if !customRuleIDRE.MatchString(id) {
			rejected = append(rejected, Rejection{ID: fmt.Sprintf("#%d", idx), Field: "id", Reason: "invalid_id"})
			continue
		}
		if seen[id] {
			rejected = append(rejected, Rejection{ID: id, Field: "id", Reason: "duplicate_id"})
			continue
		}
		if item.Match == "" {
			rejected = append(rejected, Rejection{ID: id, Field: "match", Reason: "missing_match"})
			continue
		}
		matchRE, err := security.CompileUserRegex(item.Match, false, false)
		if err != nil {
			rejected = append(rejected, Rejection{ID: id, Field: "match", Reason: classifyRegexErr(err), Pattern: item.Match})
			continue
		}
		var keepRE *regexp.Regexp
		if item.Keep != "" {
			keepRE, err = security.CompileUserRegex(item.Keep, false, false)
			if err != nil {
				rejected = append(rejected, Rejection{ID: id, Field: "keep", Reason: classifyRegexErr(err), Pattern: item.Keep})
				continue
			}
		}
		var dropRE *regexp.Regexp
		if item.Drop != "" {
			dropRE, err = security.CompileUserRegex(item.Drop, false, false)
			if err != nil {
				rejected = append(rejected, Rejection{ID: id, Field: "drop", Reason: classifyRegexErr(err), Pattern: item.Drop})
				continue
			}
		}

		maxLines := 80
		if item.MaxLines != nil && *item.MaxLines >= 1 {
			maxLines = *item.MaxLines
			if maxLines > 500 {
				maxLines = 500
			}
		}
		preserveTail := true
		if item.PreserveTailOnFail != nil {
			preserveTail = *item.PreserveTailOnFail
		}
		seen[id] = true
		rules = append(rules, Rule{
			ID:                 "custom:" + id,
			RawID:              id,
			Custom:             true,
			PreserveTailOnFail: preserveTail,
			MatchPattern:       matchRE,
			KeepPattern:        keepRE,
			DropPattern:        dropRE,
			MaxLines:           maxLines,
		})
	}
	return parsedFilterFile{
		exists:   true,
		stat:     st,
		rules:    rules,
		rejected: rejected,
	}
}

func deleteCacheKeyLocked(key string) {
	if _, ok := rulesCache[key]; !ok {
		return
	}
	delete(rulesCache, key)
	for i, k := range rulesCacheOrder {
		if k == key {
			rulesCacheOrder = append(rulesCacheOrder[:i], rulesCacheOrder[i+1:]...)
			break
		}
	}
}

func loadFilterRulesCached(absPath string) ([]Rule, []Rejection, string) {
	if strings.TrimSpace(absPath) == "" {
		return nil, nil, ""
	}
	cacheKey := NormalizeFilterPathKey(absPath)

	st, err := os.Stat(absPath)
	if err != nil {
		rulesCacheMu.Lock()
		deleteCacheKeyLocked(cacheKey)
		rulesCacheMu.Unlock()
		return nil, nil, ""
	}
	if !st.Mode().IsRegular() {
		rulesCacheMu.Lock()
		deleteCacheKeyLocked(cacheKey)
		rulesCacheMu.Unlock()
		return nil, []Rejection{{ID: "<file>", Field: "file", Reason: "not_a_file"}}, "not_a_file"
	}
	if st.Size() <= 0 {
		rulesCacheMu.Lock()
		deleteCacheKeyLocked(cacheKey)
		rulesCacheMu.Unlock()
		return nil, []Rejection{{ID: "<file>", Field: "file", Reason: "empty_file"}}, "empty_file"
	}
	if st.Size() > maxProjectRulesBytes {
		rulesCacheMu.Lock()
		deleteCacheKeyLocked(cacheKey)
		rulesCacheMu.Unlock()
		return nil, []Rejection{{ID: "<file>", Field: "file", Reason: "file_too_large"}}, "file_too_large"
	}

	mtimeNs := st.ModTime().UnixNano()
	size := st.Size()
	rulesCacheMu.Lock()
	if ent, ok := rulesCache[cacheKey]; ok && ent.mtimeNs == mtimeNs && ent.size == size {
		rCopy := append([]Rule(nil), ent.rules...)
		rejCopy := append([]Rejection(nil), ent.rejected...)
		rulesCacheMu.Unlock()
		return rCopy, rejCopy, ""
	}
	rulesCacheMu.Unlock()

	parsed := parseFilterFile(absPath)
	if parsed.fileErr != "" {
		rulesCacheMu.Lock()
		deleteCacheKeyLocked(cacheKey)
		rulesCacheMu.Unlock()
		field := "file"
		if parsed.fileErr == "invalid_schema" || parsed.fileErr == "too_many_rules" {
			field = "rules"
		}
		return nil, []Rejection{{ID: "<file>", Field: field, Reason: parsed.fileErr}}, parsed.fileErr
	}

	rulesCacheMu.Lock()
	if _, exists := rulesCache[cacheKey]; exists {
		deleteCacheKeyLocked(cacheKey)
	}
	for len(rulesCacheOrder) >= maxRulesCacheEntries {
		oldest := rulesCacheOrder[0]
		rulesCacheOrder = rulesCacheOrder[1:]
		delete(rulesCache, oldest)
	}
	rulesCache[cacheKey] = rulesCacheEntry{
		mtimeNs:  mtimeNs,
		size:     size,
		rules:    append([]Rule(nil), parsed.rules...),
		rejected: append([]Rejection(nil), parsed.rejected...),
	}
	rulesCacheOrder = append(rulesCacheOrder, cacheKey)
	rulesCacheMu.Unlock()

	return parsed.rules, parsed.rejected, ""
}

func inspectFilterFile(absPath string) FilterFileDiagnostics {
	if strings.TrimSpace(absPath) == "" {
		return FilterFileDiagnostics{
			LoadedIDs: []string{},
			Rejected:  []Rejection{},
		}
	}
	parsed := parseFilterFile(absPath)
	ids := make([]string, len(parsed.rules))
	for i, r := range parsed.rules {
		ids[i] = r.RawID
	}
	rej := parsed.rejected
	if rej == nil {
		rej = []Rejection{}
	}
	return FilterFileDiagnostics{
		Path:          absPath,
		Exists:        parsed.exists,
		Error:         parsed.fileErr,
		LoadedCount:   len(parsed.rules),
		LoadedIDs:     ids,
		RejectedCount: len(rej),
		Rejected:      rej,
	}
}

func InspectProject(root pathutil.Abs) FilterFileDiagnostics {
	if root == "" {
		return inspectFilterFile("")
	}
	absPath := filepath.Join(string(root), ".agy-dart", "filters.json")
	return inspectFilterFile(absPath)
}

func InspectGlobal(env config.Env, explicitPath string) FilterFileDiagnostics {
	absPath := GlobalFilterRulesPath(env, explicitPath)
	return inspectFilterFile(absPath)
}

func LoadProject(root pathutil.Abs) (rules []Rule, rejected []Rejection) {
	if root == "" {
		return nil, nil
	}
	absPath := filepath.Join(string(root), ".agy-dart", "filters.json")
	rules, rejected, _ = loadFilterRulesCached(absPath)
	return rules, rejected
}

func LoadGlobal(env config.Env, explicitPath string) (rules []Rule, rejected []Rejection) {
	absPath := GlobalFilterRulesPath(env, explicitPath)
	if absPath == "" {
		return nil, nil
	}
	rules, rejected, _ = loadFilterRulesCached(absPath)
	return rules, rejected
}

func classifyRegexErr(err error) string {
	msg := err.Error()
	if strings.Contains(msg, "Unsafe regex") {
		return "unsafe_regex: " + msg
	}
	if strings.Contains(msg, "(?=") || strings.Contains(msg, "(?!") || strings.Contains(msg, "(?<=") || strings.Contains(msg, "(?<!") {
		return "unsupported syntax (lookaround): " + msg
	}
	return "invalid_regex: " + msg
}

func filterDeclarativeRule(r Rule, combined string, exitCode int) string {
	rawLines := strings.Split(combined, "\n")
	var nonEmpty []string
	for _, l := range rawLines {
		t := strings.TrimRight(l, " \t\r")
		if strings.TrimSpace(t) != "" {
			nonEmpty = append(nonEmpty, t)
		}
	}
	if len(nonEmpty) == 0 {
		return combined
	}

	testLine := func(re *regexp.Regexp, line string) bool {
		if len(line) > maxCustomLineChars {
			line = line[:maxCustomLineChars]
		}
		return re.MatchString(line)
	}

	isFail := exitCode != 0
	var survived, keepMatched, protectedErrors []string
	protectedSet := make(map[string]bool)

	for _, l := range nonEmpty {
		prot := isFail && failErrorLineRE.MatchString(l)
		keepHit := r.KeepPattern != nil && testLine(r.KeepPattern, l)
		if prot {
			survived = append(survived, l)
			protectedErrors = append(protectedErrors, l)
			protectedSet[l] = true
			if keepHit {
				keepMatched = append(keepMatched, l)
			}
			continue
		}
		if keepHit {
			survived = append(survived, l)
			keepMatched = append(keepMatched, l)
			continue
		}
		if r.DropPattern != nil && testLine(r.DropPattern, l) {
			continue
		}
		survived = append(survived, l)
	}

	var kept []string
	if r.KeepPattern != nil {
		if len(keepMatched) > 0 {
			if len(protectedErrors) > 0 {
				keepSet := make(map[string]bool, len(keepMatched))
				for _, k := range keepMatched {
					keepSet[k] = true
				}
				for _, l := range survived {
					if keepSet[l] || protectedSet[l] {
						kept = append(kept, l)
					}
				}
			} else {
				kept = keepMatched
			}
		} else if isFail {
			kept = survived
		} else {
			tailN := 20
			if r.MaxLines < tailN {
				tailN = r.MaxLines
			}
			if len(survived) > tailN {
				kept = survived[len(survived)-tailN:]
			} else {
				kept = survived
			}
		}
	} else {
		kept = survived
	}

	maxLines := r.MaxLines
	if maxLines <= 0 {
		maxLines = 80
	}
	if len(kept) > maxLines {
		if isFail && (r.PreserveTailOnFail || r.Custom || len(protectedErrors) > 0) {
			headCount := (maxLines * 35) / 100
			if headCount < 1 {
				headCount = 1
			}
			tailCount := maxLines - headCount
			if tailCount < 1 {
				tailCount = 1
			}
			headSlice := kept[:headCount]
			tailSlice := kept[len(kept)-tailCount:]
			omitted := len(kept) - len(headSlice) - len(tailSlice)
			var out []string
			out = append(out, headSlice...)
			if omitted > 0 {
				out = append(out, fmt.Sprintf("... [+%d lines omitted; tail preserved]", omitted))
			}
			out = append(out, tailSlice...)
			kept = out
		} else {
			omitted := len(kept) - maxLines
			kept = append(kept[:maxLines], fmt.Sprintf("... [+%d lines omitted]", omitted))
		}
	}
	return strings.Join(kept, "\n")
}

var (
	gitStatusRE   = regexp.MustCompile(`(?i)^git(?:\.exe)?\s+status(?:\s|$)`)
	gitDiffRE     = regexp.MustCompile(`(?i)^git(?:\.exe)?\s+diff(?:\s|$)`)
	gitLogRE      = regexp.MustCompile(`(?i)^git(?:\.exe)?\s+log(?:\s|$)`)
	testRunnerRE  = regexp.MustCompile(`(?i)^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+(?:run\s+)?test(?:\s|$)|node(?:\.exe)?\s+--test(?:\s|$)|(?:npx(?:\.cmd)?\s+)?(?:vitest|jest|mocha|ava)(?:\s|$)|pytest(?:\s|$)|python(?:3)?(?:\.exe)?\s+-m\s+(?:pytest|unittest)(?:\s|$)|go(?:\.exe)?\s+test(?:\s|$)|cargo(?:\.exe)?\s+test(?:\s|$)|dotnet(?:\.exe)?\s+test(?:\s|$))`)
	buildLintRE   = regexp.MustCompile(`(?i)^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+(?:run\s+)?(?:build|lint|typecheck|check)(?:\s|$)|(?:npx(?:\.cmd)?\s+)?(?:tsc|eslint|biome|vite\s+build|next\s+build|webpack)(?:\s|$)|ruff\s+check(?:\s|$)|mypy(?:\s|$)|flake8(?:\s|$)|cargo(?:\.exe)?\s+(?:build|check|clippy)(?:\s|$)|go(?:\.exe)?\s+(?:build|vet)(?:\s|$)|dotnet(?:\.exe)?\s+build(?:\s|$))`)
	pkgInstallRE  = regexp.MustCompile(`(?i)^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+(?:install|i|ci|add|update)(?:\s|$)|(?:pip|pip3|uv\s+pip)(?:\.exe)?\s+install(?:\s|$))`)
	dockerBuildRE = regexp.MustCompile(`(?i)^docker(?:\.exe)?\s+(?:compose\s+)?build(?:\s|$)`)
	ghCliRE       = regexp.MustCompile(`(?i)^gh(?:\.exe)?\s+(?:pr\s+(?:view|diff|checks)|run\s+view|issue\s+view)(?:\s|$)`)
	kubectlRE     = regexp.MustCompile(`(?i)^kubectl(?:\.exe)?\s+(?:logs|describe|get)(?:\s|$)`)
	terraformRE   = regexp.MustCompile(`(?i)^terraform(?:\.exe)?\s+(?:plan|apply|validate)(?:\s|$)`)
	playwrightRE  = regexp.MustCompile(`(?i)^(?:(?:npx|pnpm|yarn|bunx)(?:\.cmd|\.exe)?\s+)?playwright(?:\.cmd|\.exe)?\s+test(?:\s|$)`)

	gitLogSkipRE    = regexp.MustCompile(`(?:^|\s)(?:-p|--patch|-u|--raw|--graph|--cc)(?:\s|$)`)
	ghSkipRE        = regexp.MustCompile(`(?:^|\s)(?:--web|--jq(?:=|\s)\S+|--template(?:=|\s)\S+)(?:\s|$)`)
	kubectlSkipRE   = regexp.MustCompile(`(?:^|\s)(?:-f|--follow)(?:\s|$)`)
	terraformSkipRE = regexp.MustCompile(`(?:^|\s)-json(?:\s|$)`)
)

var builtinRules = []Rule{
	{
		ID:           "git-status",
		MatchPattern: gitStatusRE,
		filterFn:     filterGitStatus,
	},
	{
		ID:           "git-diff",
		MatchPattern: gitDiffRE,
		matchFn: func(cmd string) (bool, string) {
			if !gitDiffRE.MatchString(cmd) {
				return false, ""
			}
			for _, tok := range strings.Fields(cmd) {
				if tok == "--" {
					break
				}
				if tok == "--color-words" || strings.HasPrefix(tok, "--color-words=") {
					return false, ""
				}
			}
			return true, cmd
		},
		filterFn: func(combined string, exitCode int, opts *FilterOptions) string {
			return FilterGitDiff(combined, exitCode, opts)
		},
	},
	{
		ID:           "git-log",
		MatchPattern: gitLogRE,
		skipFn:       func(s string) bool { return gitLogSkipRE.MatchString(s) },
		filterFn:     filterGitLog,
	},
	{
		ID:                 "test-runner",
		PreserveTailOnFail: true,
		MatchPattern:       testRunnerRE,
		filterFn:           filterTestRunner,
	},
	{
		ID:                 "build-lint",
		PreserveTailOnFail: true,
		MatchPattern:       buildLintRE,
		filterFn:           filterBuildLint,
	},
	{
		ID:                 "pkg-install",
		PreserveTailOnFail: true,
		MatchPattern:       pkgInstallRE,
		filterFn:           filterPkgInstall,
	},
	{
		ID:                 "docker-build",
		PreserveTailOnFail: true,
		MatchPattern:       dockerBuildRE,
		filterFn:           filterDockerBuild,
	},
	{
		ID:                 "gh-cli",
		PreserveTailOnFail: true,
		MatchPattern:       ghCliRE,
		skipFn:             func(s string) bool { return ghSkipRE.MatchString(s) },
		filterFn:           filterGhCli,
	},
	{
		ID:                 "kubectl",
		PreserveTailOnFail: true,
		MatchPattern:       kubectlRE,
		skipFn:             func(s string) bool { return kubectlSkipRE.MatchString(s) },
		filterFn:           filterKubectl,
	},
	{
		ID:                 "terraform",
		PreserveTailOnFail: true,
		MatchPattern:       terraformRE,
		skipFn:             func(s string) bool { return terraformSkipRE.MatchString(s) },
		filterFn:           filterTerraform,
	},
	{
		ID:                 "playwright",
		PreserveTailOnFail: true,
		MatchPattern:       playwrightRE,
		filterFn:           filterPlaywright,
	},
	{
		ID:                 "gradle",
		PreserveTailOnFail: true,
		AllowShortIS:       true,
		MatchPattern:       gradleCmdRE,
		skipFn:             hasGradleSkipToken,
		filterFn:           filterGradle,
	},
}

func startsLikeJSON(s string) bool {
	trimmed := strings.TrimSpace(s)
	return strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "[")
}

func filterGitStatus(combined string, exitCode int, _ *FilterOptions) string {
	if exitCode != 0 {
		return combined
	}
	var keep []string
	for _, raw := range strings.Split(combined, "\n") {
		t := strings.TrimSpace(raw)
		if t == "" {
			continue
		}
		low := strings.ToLower(t)
		if strings.HasPrefix(low, `(use "git `) ||
			strings.HasPrefix(low, "no changes added to commit") ||
			strings.HasPrefix(low, "nothing added to commit but untracked") {
			continue
		}
		keep = append(keep, strings.TrimRight(raw, " \t\r"))
	}
	return strings.Join(keep, "\n")
}

func FilterGitDiff(combined string, exitCode int, opts *FilterOptions) string {
	if exitCode != 0 {
		return combined
	}
	cmdStr := ""
	maxBytes := MaxFilteredOutputBytes
	sourceID := ""
	if opts != nil {
		cmdStr = opts.Command
		if opts.MaxBytes > 0 {
			maxBytes = opts.MaxBytes
		}
		sourceID = opts.SourceID
	}
	hasExplicitCtx := regexp.MustCompile(`(?:^|\s)(?:-U\s*\d+|--unified(?:=\d+)?|-W|--function-context|--word-diff(?:=\S+)?)(?:\s|$)`).MatchString(cmdStr)
	isWordDiff := regexp.MustCompile(`(?:^|\s)--word-diff(?:=\S+)?(?:\s|$)`).MatchString(cmdStr)

	type diffFile struct {
		name           string
		added, removed int
	}
	type diffEntry struct {
		text string
		kind string
	}

	lines := strings.Split(strings.ReplaceAll(combined, "\r\n", "\n"), "\n")
	var files []diffFile
	var cur *diffFile
	var entries []diffEntry
	inHunk := false

	for _, line := range lines {
		if (!isWordDiff || !inHunk) && regexp.MustCompile(`(?i)^(?:warning|error|fatal):`).MatchString(line) {
			entries = append(entries, diffEntry{text: line, kind: "meta"})
			continue
		}
		if strings.HasPrefix(line, "diff --git ") {
			inHunk = false
			name := parseGitDiffPath(line)
			if name == "" {
				name = line[11:]
			}
			files = append(files, diffFile{name: name})
			cur = &files[len(files)-1]
			entries = append(entries, diffEntry{text: "=== " + name, kind: "file"})
			continue
		}
		if !inHunk && (strings.HasPrefix(line, "index ") || strings.HasPrefix(line, "--- ") || strings.HasPrefix(line, "+++ ")) {
			continue
		}
		if strings.HasPrefix(line, "@@ ") {
			inHunk = true
			entries = append(entries, diffEntry{text: line, kind: "hunk"})
			continue
		}
		if !inHunk {
			for _, p := range []string{"new file mode ", "deleted file mode ", "old mode ", "new mode ", "Binary files ", "rename from ", "rename to ", "copy from ", "copy to "} {
				if strings.HasPrefix(line, p) {
					entries = append(entries, diffEntry{text: line, kind: "meta"})
					break
				}
			}
			continue
		}
		if strings.Contains(line, "{+") || strings.Contains(line, "[-") {
			if cur != nil {
				if strings.Contains(line, "{+") {
					cur.added++
				}
				if strings.Contains(line, "[-") {
					cur.removed++
				}
			}
			entries = append(entries, diffEntry{text: line, kind: "change"})
			continue
		}
		if !isWordDiff {
			if strings.HasPrefix(line, "+") {
				if cur != nil {
					cur.added++
				}
				entries = append(entries, diffEntry{text: line, kind: "change"})
				continue
			}
			if strings.HasPrefix(line, "-") {
				if cur != nil {
					cur.removed++
				}
				entries = append(entries, diffEntry{text: line, kind: "change"})
				continue
			}
		}
		if strings.HasPrefix(line, " ") || line == "" || strings.HasPrefix(line, `\ No newline`) || isWordDiff {
			entries = append(entries, diffEntry{text: line, kind: "context"})
		}
	}

	if len(files) == 0 {
		return combined
	}

	var header []string
	header = append(header, fmt.Sprintf("Files changed: %d", len(files)))
	limit := len(files)
	if limit > 40 {
		limit = 40
	}
	for i := 0; i < limit; i++ {
		header = append(header, fmt.Sprintf("  %s (+%d / -%d)", files[i].name, files[i].added, files[i].removed))
	}
	if len(files) > 40 {
		header = append(header, fmt.Sprintf("  ... (+%d more files)", len(files)-40))
	}
	header = append(header, "")
	summaryHeader := strings.Join(header, "\n")

	hunkBudget := maxBytes - len(summaryHeader) - 180
	if hunkBudget < 800 {
		hunkBudget = 800
	}
	ctxHint := "ctx_search"
	if sourceID != "" {
		ctxHint = fmt.Sprintf(`ctx_search(sourceId:"%s")`, sourceID)
	}
	omitted := fmt.Sprintf("\n... [middle diff lines omitted; narrow with 'git diff -- <file>' or %s] ...\n", ctxHint)

	allLines := make([]string, len(entries))
	for i, e := range entries {
		allLines[i] = e.text
	}
	allText := strings.Join(allLines, "\n")
	if len(allText) <= hunkBudget {
		return summaryHeader + allText
	}
	if hasExplicitCtx {
		if opts != nil {
			opts.Notes = append(opts.Notes, "context-preserved, capped")
		}
		return summaryHeader + TruncateHeadTailUTF8(allText, hunkBudget, omitted)
	}

	keepCtx := make([]bool, len(entries))
	for i, e := range entries {
		if e.kind != "context" {
			keepCtx[i] = true
		}
		if e.kind == "change" {
			if i > 0 && entries[i-1].kind == "context" {
				keepCtx[i-1] = true
			}
			if i+1 < len(entries) && entries[i+1].kind == "context" {
				keepCtx[i+1] = true
			}
		}
	}
	var ctx1Lines []string
	dropped := 0
	for i, e := range entries {
		if keepCtx[i] {
			ctx1Lines = append(ctx1Lines, e.text)
		} else {
			dropped++
		}
	}
	ctx1Text := strings.Join(ctx1Lines, "\n")
	if len(ctx1Text) <= hunkBudget {
		if dropped > 0 && opts != nil {
			opts.Notes = append(opts.Notes, "context trimmed to 1 line")
		}
		return summaryHeader + ctx1Text
	}

	var compactLines []string
	for _, e := range entries {
		if e.kind != "context" {
			compactLines = append(compactLines, e.text)
		}
	}
	if opts != nil {
		opts.Notes = append(opts.Notes, "context compacted")
	}
	return summaryHeader + TruncateHeadTailUTF8(strings.Join(compactLines, "\n"), hunkBudget, omitted)
}

func parseGitDiffPath(line string) string {
	if len(line) <= 11 {
		return ""
	}
	rest := strings.TrimSpace(line[11:])
	if idx := strings.LastIndex(rest, " b/"); idx >= 0 {
		return strings.TrimSpace(rest[idx+3:])
	}
	if idx := strings.LastIndex(rest, ` "b/`); idx >= 0 {
		return strings.Trim(strings.TrimSpace(rest[idx+2:]), `"`)
	}
	return strings.TrimPrefix(rest, "a/")
}

var gitCommitHeaderRE = regexp.MustCompile(`(?i)^commit\s+([0-9a-f]{7,40})`)

func filterGitLog(combined string, exitCode int, opts *FilterOptions) string {
	if exitCode != 0 || len(combined) <= opts.MaxBytes {
		return combined
	}
	var commits []string
	commitIdx := -1
	var curHash, curAuthor, curDate, curMsg string
	sawHeader := false
	flush := func() {
		if curHash == "" {
			return
		}
		sha := curHash
		if len(sha) > 8 {
			sha = sha[:8]
		}
		var b strings.Builder
		b.WriteString(sha)
		if curDate != "" {
			b.WriteString(" [" + curDate + "]")
		}
		if curAuthor != "" {
			b.WriteString(" <" + curAuthor + ">")
		}
		if curMsg != "" {
			b.WriteString(" " + curMsg)
		}
		commits[commitIdx] = strings.TrimSpace(b.String())
		curHash, curAuthor, curDate, curMsg = "", "", "", ""
	}
	for _, raw := range strings.Split(combined, "\n") {
		line := strings.TrimRight(raw, " \t\r")
		if strings.TrimSpace(line) == "" {
			continue
		}
		if m := gitCommitHeaderRE.FindStringSubmatch(line); m != nil {
			sawHeader = true
			flush()
			curHash = m[1]
			commitIdx = len(commits)
			commits = append(commits, "")
			continue
		}
		if sawHeader {
			if strings.HasPrefix(line, "Author:") {
				a := strings.TrimSpace(line[7:])
				if lt := strings.IndexByte(a, '<'); lt >= 0 {
					a = strings.TrimSpace(a[:lt])
				}
				if len(a) > 24 {
					a = a[:24]
				}
				curAuthor = a
			} else if strings.HasPrefix(line, "Date:") {
				d := strings.TrimSpace(line[5:])
				if len(d) > 16 {
					d = d[:16]
				}
				curDate = d
			} else if curMsg == "" {
				m := strings.TrimSpace(line)
				if len(m) > 100 {
					m = m[:100]
				}
				curMsg = m
			}
		}
	}
	flush()
	if !sawHeader {
		return combined
	}
	return strings.Join(commits, "\n")
}

var (
	passReporterRE  = regexp.MustCompile(`^\s*(?:TAP version \d+$|# Subtest: |ok \d+(?:\s+-\s|$)|[✔✓]\s+.*\([\d.]+\s*(?:ms|s)\)\s*$|--- PASS: |PASS\s+\S+\.(?:[cm]?[jt]sx?|py)\b|test \S+ \.\.\. ok$|---$|\.\.\.$|\d+\.\.\d+$)`)
	tapTestMetaRE   = regexp.MustCompile(`^\s+(?:duration_ms:\s+[\d.]+|type:\s+['"]?(?:test|suite)['"]?)\s*$`)
	testTotalLineRE = regexp.MustCompile(`(?i)^\s*(?:[#ℹ]\s*)?(?:(?:tests?|suites?|pass|fail|cancelled|skipped|todo|duration_ms)\s+\d|(?:Tests|Test Suites|test result):|\d+ passed\b|Ran \d+ tests?\b)`)
	passNoiseRE     = regexp.MustCompile(`(?i)^\s*(?:✔|✓|ok\s+\d+|PASS\s+|test\s+\S+\s+\.\.\.\s+ok\s*$|---\s+PASS:|passed\b.*\[100%\]|\.\s*$)`)
	warnWordRE      = regexp.MustCompile(`(?i)\bwarn(?:ing)?\b`)
)

func splitAlternatingDigits(s string) []string {
	var parts []string
	i := 0
	n := len(s)
	for i < n {
		start := i
		for i < n && (s[i] < '0' || s[i] > '9') {
			i++
		}
		parts = append(parts, s[start:i])
		if i < n {
			dStart := i
			for i < n && s[i] >= '0' && s[i] <= '9' {
				i++
			}
			parts = append(parts, s[dStart:i])
		}
	}
	if len(parts)%2 == 0 {
		parts = append(parts, "")
	}
	return parts
}

func repeatedRunEnd(lines []string, start int) int {
	first := lines[start]
	end := start + 1
	if end >= len(lines) {
		return end
	}
	second := lines[end]
	if first == second {
		for end < len(lines) && lines[end] == first {
			end++
		}
		return end
	}
	left := splitAlternatingDigits(first)
	right := splitAlternatingDigits(second)
	if len(left) != len(right) {
		return end
	}
	counter := -1
	for i := range left {
		if left[i] != right[i] {
			counter = i
			break
		}
	}
	if counter < 0 || counter%2 == 0 {
		return end
	}
	initial, err := strconv.ParseInt(left[counter], 10, 64)
	if err != nil {
		return end
	}
	prefix := strings.Join(left[:counter], "")
	suffix := strings.Join(left[counter+1:], "")
	width := len(left[counter])
	for end < len(lines) {
		val := fmt.Sprintf("%0*d", width, initial+int64(end-start))
		if lines[end] != prefix+val+suffix {
			break
		}
		end++
	}
	return end
}

func truncateHeadTailUTF8Chars(text string, maxBytes, maxChars int, marker string) string {
	if text == "" || maxBytes <= 0 || maxChars <= 0 {
		return ""
	}
	if len(text) <= maxBytes && utf8.RuneCountInString(text) <= maxChars {
		return text
	}
	if marker == "" {
		marker = "\n... [middle output omitted] ...\n"
	}
	markerRunes := utf8.RuneCountInString(marker)
	availBytes := maxBytes - len(marker)
	availRunes := maxChars - markerRunes
	if availBytes < 200 || availRunes < 200 {
		return truncateRunesTail(truncateTailUTF8(text, maxBytes), maxChars)
	}
	headBytes := (availBytes * 35) / 100
	tailBytes := availBytes - headBytes
	headRunes := (availRunes * 35) / 100
	tailRunes := availRunes - headRunes
	head := strings.TrimRight(truncateRunesHead(utf8cap.Truncate(text, headBytes), headRunes), " \t\r\n")
	tail := strings.TrimLeft(truncateRunesTail(truncateTailUTF8(text, tailBytes), tailRunes), " \t\r\n")
	return head + marker + tail
}

// CompactPassingTestOutput compacts passing test output while protecting TAP
// directives (`# SKIP`/`# TODO`), warnings, test totals, and folding runs of
// >= 4 repeated non-directive lines.
func CompactPassingTestOutput(text string, maxBytes, maxChars int) string {
	if maxBytes <= 0 {
		maxBytes = MaxFilteredOutputBytes
	}
	if maxChars <= 0 {
		maxChars = maxBytes
	}
	fits := func(v string) bool {
		return utf8.RuneCountInString(v) <= maxChars && len(v) <= maxBytes
	}
	if fits(text) {
		return text
	}
	lines := nonEmptyLines(text)
	header := fmt.Sprintf("PASS (exit 0) — %d raw lines compacted:\n", len(lines))
	if !fits(header) {
		return utf8cap.Truncate(truncateRunesHead(header, maxChars), maxBytes)
	}

	var withoutReporter []string
	for _, l := range lines {
		if !(passReporterRE.MatchString(l) || tapTestMetaRE.MatchString(l)) ||
			IsTapDirectiveResultLine(l) || warnWordRE.MatchString(l) || IsFailureAnchorLine(l, false) {
			withoutReporter = append(withoutReporter, l)
		}
	}
	diagnostics := withoutReporter
	if len(diagnostics) == 0 {
		diagnostics = lines
	}
	body := strings.Join(diagnostics, "\n")
	if fits(header + body) {
		return header + body
	}

	var kept []string
	for start := 0; start < len(diagnostics); {
		end := start + 1
		if !IsTapDirectiveResultLine(diagnostics[start]) {
			end = repeatedRunEnd(diagnostics, start)
		}
		if end-start >= 4 {
			kept = append(kept, diagnostics[start], fmt.Sprintf("... [%d repeated lines omitted] ...", end-start-2), diagnostics[end-1])
		} else {
			kept = append(kept, diagnostics[start:end]...)
		}
		start = end
	}
	body = strings.Join(kept, "\n")
	if fits(header + body) {
		return header + body
	}

	var summaries, other []string
	for _, l := range kept {
		if testTotalLineRE.MatchString(l) || IsTapDirectiveResultLine(l) || warnWordRE.MatchString(l) || IsFailureAnchorLine(l, false) {
			summaries = append(summaries, l)
		} else {
			other = append(other, l)
		}
	}
	const marker = "\n... [middle output omitted] ...\n"
	availBytes := maxBytes - len(header)
	availChars := maxChars - utf8.RuneCountInString(header)
	otherText := strings.Join(other, "\n")
	sepCost := 0
	if len(other) > 0 {
		sepCost = 1
	}
	sumBytes := availBytes - len(otherText) - sepCost
	if half := availBytes / 2; half > sumBytes {
		sumBytes = half
	}
	sumChars := availChars - utf8.RuneCountInString(otherText) - sepCost
	if half := availChars / 2; half > sumChars {
		sumChars = half
	}
	summary := truncateHeadTailUTF8Chars(strings.Join(summaries, "\n"), sumBytes, sumChars, marker)
	tail := summary
	if summary != "" && len(other) > 0 {
		tail = "\n" + summary
	}
	body = truncateHeadTailUTF8Chars(otherText, availBytes-len(tail), availChars-utf8.RuneCountInString(tail), marker)
	return header + body + tail
}

func filterTestRunner(combined string, exitCode int, opts *FilterOptions) string {
	if exitCode == 0 {
		maxBytes := MaxFilteredOutputBytes
		if opts != nil && opts.MaxBytes > 0 {
			maxBytes = opts.MaxBytes
		}
		return CompactPassingTestOutput(combined, maxBytes, maxBytes)
	}

	var kept []string
	emptyRun := 0
	started := false
	for _, raw := range strings.Split(combined, "\n") {
		line := strings.TrimRight(raw, " \t\r")
		if strings.TrimSpace(line) == "" {
			if started && emptyRun == 0 {
				emptyRun = 1
				kept = append(kept, "")
			}
			continue
		}
		if passNoiseRE.MatchString(line) && !IsTapDirectiveResultLine(line) {
			continue
		}
		started = true
		emptyRun = 0
		kept = append(kept, line)
	}
	for len(kept) > 0 && kept[len(kept)-1] == "" {
		kept = kept[:len(kept)-1]
	}
	if len(kept) == 0 {
		return combined
	}
	kept[0] = strings.TrimLeft(kept[0], " \t")
	return strings.Join(kept, "\n")
}

var (
	buildMilestoneRE = regexp.MustCompile(`(?i)built in|compiled|finished|done in|succeeded|bundle|dist/`)
	diagnosticWordRE = regexp.MustCompile(`(?i)\b(?:warn(?:ing)?s?|deprecated|fallback|falling back|vulnerabilit(?:y|ies)|CrashLoopBackOff|OOMKilled|ImagePullBackOff|Unhealthy)\b`)
	buildProgressRE  = regexp.MustCompile(`(?i)^\s*(?:Compiling\s+|Downloading\s+|Updating\s+|Checking\s+|Fetching\s+|transforming\s*\(|rendering chunks|computing gzip)`)
)

func isCommandDiagnostic(line string) bool {
	return diagnosticWordRE.MatchString(line) || IsFailureAnchorLine(line, true)
}

func fitBuildOutputEnds(text string, maxBytes int) string {
	if maxBytes <= 0 || len(text) <= maxBytes {
		return text
	}
	marker := "\n... [middle build output omitted] ...\n"
	if maxBytes < 240 {
		marker = "..."
	}
	if maxBytes < len(marker)+2 {
		return utf8cap.Truncate(text, maxBytes)
	}
	avail := maxBytes - len(marker)
	head := strings.TrimRight(utf8cap.Truncate(text, avail/2), " \t\r\n")
	tail := strings.TrimLeft(truncateTailUTF8(text, avail-avail/2), " \t\r\n")
	return head + marker + tail
}

func CompactPassingBuildOutput(text string, maxBytes, maxChars int) string {
	if maxBytes <= 0 {
		maxBytes = MaxFilteredOutputBytes
	}
	if maxChars <= 0 {
		maxChars = maxBytes
	}
	if len(text) <= maxBytes && utf8.RuneCountInString(text) <= maxChars {
		return text
	}
	lines := nonEmptyLines(text)
	if len(lines) == 0 {
		return text
	}
	lastIdx := len(lines) - 1
	var highlights []string
	for i, l := range lines {
		diagHit := isCommandDiagnostic(l) || (i > 0 && isCommandDiagnostic(lines[i-1]))
		if diagHit || buildMilestoneRE.MatchString(l) || i == lastIdx {
			highlights = append(highlights, l)
		}
	}
	header := fmt.Sprintf("OK (exit 0) — %d raw lines compacted:\n", len(lines))
	joined := strings.Join(highlights, "\n")
	if len(highlights) > 1 && len(header)+len(joined) <= maxBytes && utf8.RuneCountInString(header)+utf8.RuneCountInString(joined) <= maxChars {
		return header + joined
	}
	return fitBuildOutputEndsWithChars(joined, maxBytes, maxChars)
}

func filterBuildLint(combined string, exitCode int, opts *FilterOptions) string {
	if exitCode == 0 {
		maxBytes := MaxFilteredOutputBytes
		if opts != nil && opts.MaxBytes > 0 {
			maxBytes = opts.MaxBytes
		}
		return CompactPassingBuildOutput(combined, maxBytes, maxBytes)
	}

	var kept []string
	for _, raw := range strings.Split(combined, "\n") {
		l := strings.TrimRight(raw, " \t\r")
		if strings.TrimSpace(l) == "" {
			continue
		}
		if buildProgressRE.MatchString(l) && !isCommandDiagnostic(l) {
			continue
		}
		if len(kept) > 0 && kept[len(kept)-1] == l {
			continue
		}
		kept = append(kept, l)
	}
	return strings.Join(kept, "\n")
}

func selectCommandEvidence(text string, exitCode int, maxBytes int, summaryRE *regexp.Regexp) string {
	if exitCode != 0 || len(text) <= maxBytes {
		return text
	}
	lines := nonEmptyLines(text)
	if len(lines) <= 2 {
		return text
	}
	diags := make([]bool, len(lines))
	for i, l := range lines {
		diags[i] = isCommandDiagnostic(l)
	}
	var highlights []string
	for i, l := range lines {
		essential := i == 0 || i == len(lines)-1 || diags[i] || (i > 0 && diags[i-1])
		if essential || summaryRE.MatchString(l) {
			highlights = append(highlights, l)
		}
	}
	joined := strings.Join(highlights, "\n")
	if joined == lines[0]+"\n"+lines[len(lines)-1] {
		return text
	}
	return joined
}

var (
	fundingNoiseRE = regexp.MustCompile(`(?i)^\s*\d+ packages? (?:are|is) looking for funding\s*$`)
	pkgSummaryRE   = regexp.MustCompile(`(?i)added|removed|changed|audited|up to date|done in|installed|successfully|resolved|packages`)
	dockerSummary  = regexp.MustCompile(`(?i)^#\d+\s+\[|naming to|exporting to image|FINISHED|Successfully built|Successfully tagged`)
	ghImportantRE  = regexp.MustCompile(`(?i)(?:^(?:title|state|author|labels|assignees|reviewers|projects|milestone|number|url|branch|head|base|status|conclusion|workflow|job|step|checks?):|\b(?:FAIL|FAILED|ERROR|WARN|WARNING|CANCELLED|TIMED_OUT|SKIPPED|PENDING|PASS|PASSED|SUCCESS)\b|[✓✔✘×✗])`)
	kubeProbeRE    = regexp.MustCompile(`(?i)(?:kube-probe|GET\s+\/(?:healthz|livez|readyz|metrics)\b).*\s200\b`)
	kubeSummaryRE  = regexp.MustCompile(`(?i)kube-probe|ErrImagePull|Evicted|BackOff|Pending|Terminating|Events:|Conditions:|Status:|State:|Restart Count:`)
	tfRefreshRE    = regexp.MustCompile(`(?i)^\s*\S+:\s+(?:Refreshing state|Reading\.\.\.|Read complete after|Still reading|Still creating|Still modifying|Still destroying)\b`)
	tfKeepRE       = regexp.MustCompile(`(?i)(?:^\s*#\s+\S+\s+(?:will be|must be|has changed|is tainted)|^\s*[+\-~!]\s+(?:resource|module|data)|^Plan:|^Apply complete!|^Destroy complete!|^No changes\.|^Success!|^Outputs:|^(?:│\s*)?(?:Error|Warning):|^[╷╵])`)
	pwPassLineRE   = regexp.MustCompile(`(?i)^\s*(?:✓|✔|ok\s+\d+)\s+\d+\s+\[[^\]]+\]`)
)

func filterPkgInstall(combined string, exitCode int, opts *FilterOptions) string {
	var clean []string
	for _, l := range strings.Split(combined, "\n") {
		if !fundingNoiseRE.MatchString(l) {
			clean = append(clean, l)
		}
	}
	return selectCommandEvidence(strings.Join(clean, "\n"), exitCode, opts.MaxBytes, pkgSummaryRE)
}

func filterDockerBuild(combined string, exitCode int, opts *FilterOptions) string {
	return selectCommandEvidence(combined, exitCode, opts.MaxBytes, dockerSummary)
}

func filterGhCli(combined string, exitCode int, opts *FilterOptions) string {
	if exitCode != 0 {
		return combined
	}
	if strings.HasPrefix(strings.TrimSpace(combined), "diff --git ") {
		return FilterGitDiff(combined, exitCode, opts)
	}
	return selectCommandEvidence(combined, exitCode, opts.MaxBytes, ghImportantRE)
}

func filterKubectl(combined string, exitCode int, opts *FilterOptions) string {
	if len(combined) <= opts.MaxBytes {
		return combined
	}
	lines := nonEmptyLines(combined)
	var deduped []string
	repeat := 0
	for _, l := range lines {
		if len(deduped) > 0 && deduped[len(deduped)-1] == l {
			repeat++
			continue
		}
		if repeat > 0 {
			deduped = append(deduped, fmt.Sprintf("  ... [repeated %dx]", repeat))
			repeat = 0
		}
		deduped = append(deduped, l)
	}
	if repeat > 0 {
		deduped = append(deduped, fmt.Sprintf("  ... [repeated %dx]", repeat))
	}
	if exitCode != 0 {
		return strings.Join(deduped, "\n")
	}
	var cleaned []string
	for _, l := range deduped {
		if !kubeProbeRE.MatchString(l) || isCommandDiagnostic(l) {
			cleaned = append(cleaned, l)
		}
	}
	return selectCommandEvidence(strings.Join(cleaned, "\n"), 0, opts.MaxBytes, kubeSummaryRE)
}

func filterTerraform(combined string, exitCode int, opts *FilterOptions) string {
	var kept []string
	for _, raw := range strings.Split(combined, "\n") {
		l := strings.TrimRight(raw, " \t\r")
		if !tfRefreshRE.MatchString(l) || isCommandDiagnostic(l) {
			kept = append(kept, l)
		}
	}
	return selectCommandEvidence(strings.Join(kept, "\n"), exitCode, opts.MaxBytes, tfKeepRE)
}

func filterPlaywright(combined string, exitCode int, opts *FilterOptions) string {
	var kept []string
	for _, raw := range strings.Split(combined, "\n") {
		l := strings.TrimRight(raw, " \t\r")
		if !pwPassLineRE.MatchString(l) || IsTapDirectiveResultLine(l) {
			kept = append(kept, l)
		}
	}
	collapsed := strings.TrimSpace(strings.Join(kept, "\n"))
	if collapsed == "" {
		collapsed = combined
	}
	if exitCode == 0 {
		return filterTestRunner(collapsed, 0, opts)
	}
	return collapsed
}

func nonEmptyLines(s string) []string {
	var out []string
	for _, raw := range strings.Split(s, "\n") {
		t := strings.TrimRight(raw, " \t\r")
		if strings.TrimSpace(t) != "" {
			out = append(out, t)
		}
	}
	return out
}
