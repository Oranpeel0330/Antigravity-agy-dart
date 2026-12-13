package devtools

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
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
	"agy-dart/internal/security"
	"agy-dart/internal/utf8cap"
)

const (
	DefaultMaxHarnessMDBytes = 6144
	MinMaxHarnessMDBytes     = 1024
	MaxMaxHarnessMDBytes     = 32768

	maxHarnessDocReadBytes  = 512 * 1024
	maxHarnessHookReadBytes = 256 * 1024
	maxHarnessHookFiles     = 16
)

const GoldilocksCaveat = "Model-tier Goldilocks note: stripping process scaffolding typically saves 10%-55% tokens on frontier reasoning models, " +
	"whereas mid/budget models still gain accuracy from structured guardrails. Never remove security, schema, or machine-verified completion checks without evals."

var (
	harnessHardContractLineRE = regexp.MustCompile(`(?i)(?:secret|(?:api|auth|access|refresh|session|bearer|oauth|github|pat|secret)[_-]?token|\bjwt\b|\bbearer\b|password|credential|api[_-]?key|private[_-]?key|ssrf|xss|csrf|redos|injection|symlink|sandbox|read[- ]?only|destructive|rm\s+-rf|--force|--no-verify|schema|ndjson|utf-?8|maxbytes|prefix:budget|quota|4x|4×|paid|free\s*tier|license|font-family|source han sans|redact|privacy|pii|whitelist|allowlist|permissions\.deny|密钥|密码|凭据|敏感|脱敏|隐私|安全|越权|沙盒|只读|破坏性|强推|强制推送|删库|格式|字体|配额|付费|免费|截断|防回归|断言|契约|合同|红线|禁区)`)

	harnessENBoosterCapsRE   = regexp.MustCompile(`\b(?:IMPORTANT|CRITICAL|MUST|NEVER|ALWAYS|MANDATORY|STRICTLY)\b`)
	harnessENBoosterPhraseRE = regexp.MustCompile(`(?i)\b(?:be extra careful|extremely careful|under no circumstances|at all costs|you must always|pay very close attention)\b`)
	harnessZHBoosterRE       = regexp.MustCompile(`(?:格外小心|千万不要|务必注意|极其重要|最高优先级|绝对禁止|一律禁止|严禁|绝不|必须严格|务必严格)`)

	harnessRitualCheckRE          = regexp.MustCompile(`(?i)(?:\b(?:double[- ]check|re-?check|verify your work|review your work|check (?:it |everything )?again|verify everything|sanity[- ]check|self[- ]review)\b|再检查一遍|重新检查一遍|仔细核对一遍|做完(?:再|后)?(?:检查|核对|自查)|完成后(?:再|请)?(?:检查|核对)一遍|反复确认|最后再检查)`)
	harnessRitualNegationPrefixRE = regexp.MustCompile(`(?i)(?:\b(?:do\s+not|don't|never|no\s+need\s+to|skip|avoid|without|stop)\s+|(?:不要|不用|无需|不必|勿|别|免|避免|跳过)\s*)$`)
	harnessGroundedVerifierRE     = regexp.MustCompile("(?i)(?:`[^`]{2,80}`|\\b(?:npm\\s+(?:test|run)|pytest|cargo\\s+test|go\\s+test|vitest|jest|mocha|tsc|eslint|ruff|mypy|flake8|node\\s+--test|git\\s+(?:diff|status)|run_checks|apply_edits|--verify|--check|exit\\s*code|0\\s+console\\s+errors?|unit\\s+tests?|benchmark)\\b|单测|测试命令|验证命令|门禁|实跑)")

	harnessPerStepReviewerRE      = regexp.MustCompile(`(?i)(?:\b(?:review|audit|verify|check|approve)\s+every\s+(?:tool\s*call|step|action|edit|command)\b|每(?:次|个)(?:工具调用|步骤|操作|改动)[^\n]{0,12}(?:审查|评审|复核|专员|校验))`)
	harnessForcedDelegationRE     = regexp.MustCompile(`(?i)(?:\b(?:always|must|mandatory)\s+(?:delegate|hand\s*off|dispatch|route|spawn)\b[^\n]{0,40}\b(?:sub-?agent|specialist|reviewer|researcher|agent)\b|(?:每次|必须|强制|一律)(?:派发|委派|交给|调用)[^\n]{0,16}(?:子代理|子智能体|专员|审查员|subagent))`)
	harnessThresholdOrOptOutRE    = regexp.MustCompile(`(?i)(?:\b(?:optional|when\s+stuck|if\s+stuck|only\s+when|only\s+if|threshold|opt-?in|on\s+demand|repeated\s+fail|escalat|fallback)\b|仅当|仅在|可选|按需|卡壳|连败|震荡|阈值|门限|非强制|默认关闭)`)
	harnessAntiRecheckGuardRE     = regexp.MustCompile(`(?i)(?:\b(?:do\s+not\s+re-?(?:read|check|verify)|avoid\s+duplicate|skip\s+duplicate|trust\s+verified)\b|不再重复|不重复(?:查|读|复查)|勿复查|免重查)`)
	harnessHookImperativeSubRE    = regexp.MustCompile(`(?i)(?:\bcall\s+invoke_subagent\b|\bspawn\s+(?:a\s+)?(?:specialist|reviewer|sub-?agent)\b|\bmust\s+delegate\s+to\b)`)
	harnessHookRegexDeclSkipRE    = regexp.MustCompile(`^(?:export\s+)?(?:const|let|var)\s+[A-Z0-9_]+_RE\s*=`)
	harnessHookScriptExtractRE    = regexp.MustCompile(`(?i)(?:"[^"]+\.(?:mjs|js|cjs)"|'[^']+\.(?:mjs|js|cjs)'|[^\s"']+\.(?:mjs|js|cjs))`)
	harnessPluginRootPlaceholderR = regexp.MustCompile(`\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT|\$\{AGY_PLUGIN_ROOT\}`)

	harnessNumberedStepRE       = regexp.MustCompile(`(?i)^\s*(?:(?:\d{1,2})[.)]\s+|(?:step\s+\d{1,2})\b|第[一二三四五六七八九十\d]{1,2}步)`)
	harnessExplicitStepRE       = regexp.MustCompile(`(?i)^\s*(?:(?:step\s+\d{1,2})\b|第[一二三四五六七八九十\d]{1,2}步)`)
	harnessNonProceduralHeadRE  = regexp.MustCompile(`(?i)(?:\b(?:invariants?|constraints?|red\s*lines?|boundaries|checklist|guardrails?|non-?goals?)\b|不变量|硬约束|红线|禁区|清单|边界|护栏|非目标)`)
	harnessBulletItemRE         = regexp.MustCompile(`^\s*[-*•]\s+`)
	harnessArrowChainSplitRE    = regexp.MustCompile(`\s*(?:→|->)\s*`)
	harnessClauseSplitRE        = regexp.MustCompile(`[;；。!?]`)
	harnessHeadingRE            = regexp.MustCompile(`^#{1,6}\s+`)
	harnessFenceOpenRE          = regexp.MustCompile("^\\s*(`{3,}|~{3,})(.*)$")
	harnessFenceCloseRE         = regexp.MustCompile("^\\s*(`{3,}|~{3,})\\s*$")
	harnessFrontmatterCloseRE   = regexp.MustCompile(`^---\s*$`)
	harnessConditionalSplitRE   = regexp.MustCompile(`(?i)(?:\b(?:when|unless|except|if|only\s+when|otherwise|whereas|for\s+small|for\s+large)\b|仅当|仅在|否则|才|除非|小改|多文件|复杂)`)
	harnessCollapseWhitespaceRE = regexp.MustCompile(`\s+`)
	harnessMarkdownFileExtRE    = regexp.MustCompile(`(?i)\.md$`)
	harnessHookScriptExtRE      = regexp.MustCompile(`(?i)\.(?:mjs|js|cjs)$`)
)

type harnessConflictPair struct {
	id    string
	label string
	poleA *regexp.Regexp
	poleB *regexp.Regexp
}

var harnessConflictPairs = []harnessConflictPair{
	{
		id:    "comments_policy",
		label: "code comments policy",
		poleA: regexp.MustCompile(`(?i)(?:\b(?:never|do\s+not|don't|avoid)\s+(?:add|write|leave)\s+(?:code\s+)?comments?\b|(?:不要|禁止|严禁|默认不)(?:写|添加)注释)`),
		poleB: regexp.MustCompile(`(?i)(?:\b(?:always\s+(?:add|write)|comment\s+every|detailed\s+comments?|thorough\s+docstrings?)\b|(?:详细注释|务必(?:写|添加)详细注释|每个函数都要(?:写|加)注释))`),
	},
	{
		id:    "verbosity_policy",
		label: "response verbosity policy",
		poleA: regexp.MustCompile(`(?i)(?:\b(?:ultra[- ]?concise|1[-–~]3\s+sentences?\s+only|one[- ]?line\s+only|keep\s+every\s+reply\s+under)\b|(?:一律极简|严格控制在\s*1[～~-]3\s*句|每轮只(?:写|答)一句))`),
		poleB: regexp.MustCompile(`(?i)(?:\b(?:explain\s+everything\s+in\s+(?:full\s+)?detail|exhaustive\s+explanation|as\s+detailed\s+as\s+possible)\b|(?:越详细越好|全部详尽展开|事无巨细))`),
	},
	{
		id:    "autonomy_policy",
		label: "confirmation autonomy policy",
		poleA: regexp.MustCompile(`(?i)(?:\b(?:ask\s+(?:for\s+)?(?:confirmation|permission)\s+before\s+every\s+(?:action|edit|step)|always\s+confirm\s+before\s+any\s+change)\b|(?:每(?:一步|次修改)都(?:必须|要)先询问|任何改动前都先确认))`),
		poleB: regexp.MustCompile(`(?i)(?:\b(?:never\s+ask\s+(?:for\s+)?confirmation|proceed\s+autonomously\s+without\s+asking|do\s+not\s+ask\s+the\s+user)\b|(?:不要询问直接执行|全程无需确认直接改|禁问用户直接做))`),
	},
}

type HarnessSample struct {
	Line    int    `json:"line"`
	Excerpt string `json:"excerpt"`
}

type HarnessFinding struct {
	Code           string          `json:"code"`
	Severity       string          `json:"severity"`
	Target         string          `json:"target"`
	Kind           string          `json:"kind"`
	Scope          string          `json:"scope"`
	Line           int             `json:"line"`
	Metric         string          `json:"metric"`
	Message        string          `json:"message"`
	Recommendation string          `json:"recommendation"`
	Samples        []HarnessSample `json:"samples"`
}

type HarnessFileStats struct {
	Path                      string `json:"path"`
	Kind                      string `json:"kind"`
	Scope                     string `json:"scope"`
	Tokens                    int    `json:"tokens"`
	BodyTokens                int    `json:"bodyTokens,omitempty"`
	FrontmatterTokens         int    `json:"frontmatterTokens,omitempty"`
	NonContractBoosterHits    int    `json:"nonContractBoosterHits,omitempty"`
	HardContractExcludedLines int    `json:"hardContractExcludedLines,omitempty"`
	Bytes                     int    `json:"bytes,omitempty"`
}

type HarnessConflictPole struct {
	A *HarnessSample `json:"a"`
	B *HarnessSample `json:"b"`
}

type HarnessDocMeta struct {
	Kind          string
	DisplayPath   string
	Scope         string
	HasReferences bool
}

type HarnessDocResult struct {
	Stats         HarnessFileStats
	Findings      []HarnessFinding
	ConflictPoles map[string]HarnessConflictPole
}

type HarnessHookMeta struct {
	DisplayPath string
	Scope       string
}

type HarnessHookResult struct {
	Stats    HarnessFileStats
	Findings []HarnessFinding
}

type HarnessScoreBreakdown struct {
	HighCount int `json:"highCount"`
	WarnCount int `json:"warnCount"`
	InfoCount int `json:"infoCount"`
}

type HarnessSummary struct {
	Workspace          string `json:"workspace"`
	WorkspaceOnly      bool   `json:"workspaceOnly"`
	FilesScanned       int    `json:"filesScanned"`
	RulesScanned       int    `json:"rulesScanned"`
	SkillsScanned      int    `json:"skillsScanned"`
	HooksScanned       int    `json:"hooksScanned"`
	AlwaysOnRuleTokens int    `json:"alwaysOnRuleTokens"`
	SkillBodyTokens    int    `json:"skillBodyTokens"`
	ElapsedMs          int64  `json:"elapsedMs"`
}

type HarnessAblationSuggestion struct {
	Code     string `json:"code"`
	Severity string `json:"severity"`
	Target   string `json:"target"`
	Action   string `json:"action"`
}

type HarnessAuditReport struct {
	OK                  bool                        `json:"ok"`
	Reason              string                      `json:"reason,omitempty"`
	Score               int                         `json:"score"`
	ScoreBreakdown      HarnessScoreBreakdown       `json:"scoreBreakdown"`
	Summary             HarnessSummary              `json:"summary"`
	GoldilocksNote      string                      `json:"goldilocksNote"`
	Findings            []HarnessFinding            `json:"findings"`
	AblationSuggestions []HarnessAblationSuggestion `json:"ablationSuggestions"`
	ScannedFiles        []HarnessFileStats          `json:"scannedFiles"`
}

type HarnessAuditOptions struct {
	Workspace     string
	ConfigDir     string
	WorkspaceOnly bool
	MaxBytes      int
	JSON          bool
	Env           config.Env
}

// StripFencedCodePreserveLines strips fenced code blocks while preserving 1-based line alignment.
// Per CommonMark, a backtick fence info string cannot contain backticks (so inline ```foo``` is not a fence).
func StripFencedCodePreserveLines(markdown string) []string {
	rawLines := splitLinesCRLF(markdown)
	out := make([]string, 0, len(rawLines))
	inFence := false
	var fenceChar byte
	fenceLen := 0

	for _, line := range rawLines {
		if !inFence {
			if m := harnessFenceOpenRE.FindStringSubmatch(line); m != nil {
				ch := m[1][0]
				info := m[2]
				if ch != '`' || !strings.ContainsRune(info, '`') {
					inFence = true
					fenceChar = ch
					fenceLen = len(m[1])
					out = append(out, "")
					continue
				}
			}
			out = append(out, line)
			continue
		}
		if m := harnessFenceCloseRE.FindStringSubmatch(line); m != nil {
			if m[1][0] == fenceChar && len(m[1]) >= fenceLen {
				inFence = false
				fenceChar = 0
				fenceLen = 0
				out = append(out, "")
				continue
			}
		}
		out = append(out, "")
	}
	return out
}

func splitLinesCRLF(s string) []string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	return strings.Split(s, "\n")
}

func splitHarnessFrontmatter(text string) (frontmatter string, body string, bodyStartLine int) {
	normalized := strings.TrimPrefix(text, "\uFEFF")
	if !strings.HasPrefix(normalized, "---\n") && !strings.HasPrefix(normalized, "---\r\n") {
		return "", normalized, 1
	}
	lines := splitLinesCRLF(normalized)
	for i := 1; i < len(lines); i++ {
		if harnessFrontmatterCloseRE.MatchString(lines[i]) {
			return strings.Join(lines[1:i], "\n"), strings.Join(lines[i+1:], "\n"), i + 2
		}
	}
	return "", normalized, 1
}

func redactHarnessSnippet(line string, maxBytes int) string {
	if maxBytes <= 0 {
		maxBytes = 120
	}
	flat := strings.NewReplacer("\r", " ", "\n", " ", "\t", " ").Replace(line)
	flat = strings.TrimSpace(harnessCollapseWhitespaceRE.ReplaceAllString(flat, " "))
	redacted, _ := security.Redact(flat)
	return utf8cap.Truncate(redacted, maxBytes)
}

func lastNRunesBefore(s string, byteIdx int, n int) string {
	if byteIdx <= 0 {
		return ""
	}
	if byteIdx > len(s) {
		byteIdx = len(s)
	}
	prefix := s[:byteIdx]
	count := 0
	pos := len(prefix)
	for pos > 0 && count < n {
		_, size := utf8.DecodeLastRuneInString(prefix[:pos])
		if size <= 0 {
			break
		}
		pos -= size
		count++
	}
	return prefix[pos:]
}

func formatFloatCompact2(v float64) string {
	rounded := math.Round(v*100) / 100
	return strconv.FormatFloat(rounded, 'f', -1, 64)
}

// AuditMarkdownDocument audits a single Markdown prompt/rule/skill document (pure function).
func AuditMarkdownDocument(text string, meta HarnessDocMeta) HarnessDocResult {
	kind := meta.Kind
	if kind == "" {
		kind = "rule"
	}
	displayPath := meta.DisplayPath
	if displayPath == "" {
		displayPath = "AGENTS.md"
	}
	scope := meta.Scope
	if scope == "" {
		scope = "workspace"
	}

	frontmatter, body, bodyStartLine := splitHarnessFrontmatter(text)
	fullTokens := EstimateTokensText(text)
	bodyTokens := EstimateTokensText(body)
	proseLines := StripFencedCodePreserveLines(body)
	findings := make([]HarnessFinding, 0)

	nonContractBoosterHits := 0
	hardContractExcludedLines := 0
	boosterSamples := make([]HarnessSample, 0, 3)

	ritualSamples := make([]HarnessSample, 0, 3)

	var perStepHit *HarnessSample
	var forcedDelegationHit *HarnessSample
	missingAntiRecheck := false

	currentHeading := ""
	currentRunLen := 0
	currentRunStart := 0
	maxRunLen := 0
	maxRunStart := 0
	type arrowHit struct {
		line    int
		steps   int
		excerpt string
	}
	var longArrowChain *arrowHit

	conflictHits := make(map[string]*HarnessConflictPole)

	for i, line := range proseLines {
		lineNo := bodyStartLine + i
		trimmed := strings.TrimSpace(line)

		if trimmed == "" {
			nextLine := ""
			if i+1 < len(proseLines) {
				nextLine = strings.TrimSpace(proseLines[i+1])
			}
			if !harnessNumberedStepRE.MatchString(nextLine) {
				currentRunLen = 0
			}
			continue
		}

		isContract := harnessHardContractLineRE.MatchString(trimmed)

		// 1. Booster words
		lineHits := len(harnessENBoosterCapsRE.FindAllStringIndex(trimmed, -1)) +
			len(harnessENBoosterPhraseRE.FindAllStringIndex(trimmed, -1)) +
			len(harnessZHBoosterRE.FindAllStringIndex(trimmed, -1))
		if lineHits > 0 {
			if isContract {
				hardContractExcludedLines++
			} else {
				nonContractBoosterHits += lineHits
				if len(boosterSamples) < 3 {
					boosterSamples = append(boosterSamples, HarnessSample{
						Line:    lineNo,
						Excerpt: redactHarnessSnippet(trimmed, 100),
					})
				}
			}
		}

		// 2. Ungrounded verification rituals
		if loc := harnessRitualCheckRE.FindStringIndex(trimmed); loc != nil {
			prefixBefore := lastNRunesBefore(trimmed, loc[0], 28)
			if !harnessRitualNegationPrefixRE.MatchString(prefixBefore) {
				prevLine, nextLine := "", ""
				if i > 0 {
					prevLine = proseLines[i-1]
				}
				if i+1 < len(proseLines) {
					nextLine = proseLines[i+1]
				}
				neighborhood := prevLine + " " + trimmed + " " + nextLine
				if !harnessGroundedVerifierRE.MatchString(neighborhood) && len(ritualSamples) < 3 {
					ritualSamples = append(ritualSamples, HarnessSample{
						Line:    lineNo,
						Excerpt: redactHarnessSnippet(trimmed, 100),
					})
				}
			}
		}

		if harnessHeadingRE.MatchString(trimmed) {
			currentHeading = harnessHeadingRE.ReplaceAllString(trimmed, "")
			currentRunLen = 0
		}

		// 3. Forced delegation / per-step reviewer
		if perStepHit == nil {
			if loc := harnessPerStepReviewerRE.FindStringIndex(trimmed); loc != nil {
				prefixBefore := lastNRunesBefore(trimmed, loc[0], 28)
				if !harnessRitualNegationPrefixRE.MatchString(prefixBefore) {
					perStepHit = &HarnessSample{Line: lineNo, Excerpt: redactHarnessSnippet(trimmed, 100)}
				}
			}
		}
		if forcedDelegationHit == nil {
			if loc := harnessForcedDelegationRE.FindStringIndex(trimmed); loc != nil && !harnessThresholdOrOptOutRE.MatchString(trimmed) {
				prefixBefore := lastNRunesBefore(trimmed, loc[0], 28)
				prevLine, nextLine := "", ""
				if i > 0 {
					prevLine = proseLines[i-1]
				}
				if i+1 < len(proseLines) {
					nextLine = proseLines[i+1]
				}
				neighborhood := prevLine + " " + trimmed + " " + nextLine
				if !harnessRitualNegationPrefixRE.MatchString(prefixBefore) && !harnessThresholdOrOptOutRE.MatchString(neighborhood) {
					forcedDelegationHit = &HarnessSample{Line: lineNo, Excerpt: redactHarnessSnippet(trimmed, 100)}
					missingAntiRecheck = !harnessAntiRecheckGuardRE.MatchString(body)
				}
			}
		}

		// 4. Numbered micro-steps & inline arrow chains
		inNonProcedural := harnessNonProceduralHeadRE.MatchString(currentHeading)
		if harnessNumberedStepRE.MatchString(trimmed) && (!inNonProcedural || harnessExplicitStepRE.MatchString(trimmed)) {
			if currentRunLen == 0 {
				currentRunStart = lineNo
			}
			currentRunLen++
			if currentRunLen > maxRunLen {
				maxRunLen = currentRunLen
				maxRunStart = currentRunStart
			}
		} else if !harnessBulletItemRE.MatchString(line) {
			currentRunLen = 0
		}

		if longArrowChain == nil {
			for _, clause := range harnessClauseSplitRE.Split(trimmed, -1) {
				arrows := harnessArrowChainSplitRE.FindAllStringIndex(clause, -1)
				if len(arrows) >= 5 {
					longArrowChain = &arrowHit{
						line:    lineNo,
						steps:   len(arrows) + 1,
						excerpt: redactHarnessSnippet(clause, 100),
					}
					break
				}
			}
		}

		// 5. Conflicting directive poles
		if !harnessConditionalSplitRE.MatchString(trimmed) {
			for _, pair := range harnessConflictPairs {
				matchA := pair.poleA.MatchString(trimmed)
				matchB := pair.poleB.MatchString(trimmed)
				if matchA && matchB {
					continue
				}
				if matchA || matchB {
					rec := conflictHits[pair.id]
					if rec == nil {
						rec = &HarnessConflictPole{}
						conflictHits[pair.id] = rec
					}
					if matchA && rec.A == nil {
						rec.A = &HarnessSample{Line: lineNo, Excerpt: redactHarnessSnippet(trimmed, 90)}
					}
					if matchB && rec.B == nil {
						rec.B = &HarnessSample{Line: lineNo, Excerpt: redactHarnessSnippet(trimmed, 90)}
					}
				}
			}
		}
	}

	// Emit Detector 1: booster_word_density
	densityPer100Tok := 0.0
	if bodyTokens > 0 {
		densityPer100Tok = math.Round((float64(nonContractBoosterHits)/float64(bodyTokens))*10000) / 100
	}
	densityStr := formatFloatCompact2(densityPer100Tok)
	if nonContractBoosterHits >= 6 || (nonContractBoosterHits >= 4 && densityPer100Tok >= 1.8) {
		firstLine := 1
		if len(boosterSamples) > 0 {
			firstLine = boosterSamples[0].Line
		}
		findings = append(findings, HarnessFinding{
			Code:           "booster_word_density",
			Severity:       "warn",
			Target:         displayPath,
			Kind:           kind,
			Scope:          scope,
			Line:           firstLine,
			Metric:         fmt.Sprintf("%d hits (%s/100tok; %d hard-contract lines kept)", nonContractBoosterHits, densityStr, hardContractExcludedLines),
			Message:        fmt.Sprintf("High non-contract emphatic slogan density (%d hits in %d tok). Emphatic words like IMPORTANT/MUST/严禁 can inflate frontier-model token cost (~10%%) via defensive extra calls.", nonContractBoosterHits, bodyTokens),
			Recommendation: "Keep hard security/schema boundaries as concise invariants; soften or ablate generic emphatic slogans on non-critical prose.",
			Samples:        boosterSamples,
		})
	} else if nonContractBoosterHits >= 3 && densityPer100Tok >= 1.2 {
		firstLine := 1
		if len(boosterSamples) > 0 {
			firstLine = boosterSamples[0].Line
		}
		findings = append(findings, HarnessFinding{
			Code:           "booster_word_density",
			Severity:       "info",
			Target:         displayPath,
			Kind:           kind,
			Scope:          scope,
			Line:           firstLine,
			Metric:         fmt.Sprintf("%d hits (%s/100tok; %d hard-contract lines kept)", nonContractBoosterHits, densityStr, hardContractExcludedLines),
			Message:        fmt.Sprintf("Moderate emphatic slogan density (%d non-contract hits). Consider testing calmer goal-oriented wording on frontier models.", nonContractBoosterHits),
			Recommendation: "Run an A/B ablation on routine prose slogans while keeping hard security/format rules intact.",
			Samples:        boosterSamples,
		})
	}

	// Emit Detector 2: ungrounded_verification_ritual
	if len(ritualSamples) > 0 {
		sev := "info"
		if kind == "rule" {
			sev = "warn"
		}
		findings = append(findings, HarnessFinding{
			Code:           "ungrounded_verification_ritual",
			Severity:       sev,
			Target:         displayPath,
			Kind:           kind,
			Scope:          scope,
			Line:           ritualSamples[0].Line,
			Metric:         fmt.Sprintf("%d ritual phrase(s) without machine command", len(ritualSamples)),
			Message:        fmt.Sprintf(`Found %d vague verification ritual(s) ("double-check / 再检查一遍") without an adjacent executable command or deterministic check.`, len(ritualSamples)),
			Recommendation: "Replace vague re-check rituals (~+23% cost, ~0% gain on frontier models) with an explicit deterministic verifier (e.g., `npm test`, `--verify`, `run_checks`) or drop them.",
			Samples:        ritualSamples,
		})
	}

	// Emit Detector 3: forced_subagent_handoff
	if perStepHit != nil {
		findings = append(findings, HarnessFinding{
			Code:           "forced_subagent_handoff",
			Severity:       "high",
			Target:         displayPath,
			Kind:           kind,
			Scope:          scope,
			Line:           perStepHit.Line,
			Metric:         "per-step/tool-call reviewer pattern",
			Message:        fmt.Sprintf("Per-step / per-tool-call review mandate detected at L%d. Reviewing every tool call can inflate cost up to ~89%% with minimal accuracy lift on frontier models.", perStepHit.Line),
			Recommendation: "Consolidate per-step review into one deterministic end-of-task verification gate.",
			Samples:        []HarnessSample{*perStepHit},
		})
	} else if forcedDelegationHit != nil {
		metric := "mandatory specialist handoff"
		if missingAntiRecheck {
			metric = "mandatory handoff + no anti-recheck hint"
		}
		findings = append(findings, HarnessFinding{
			Code:           "forced_subagent_handoff",
			Severity:       "warn",
			Target:         displayPath,
			Kind:           kind,
			Scope:          scope,
			Line:           forcedDelegationHit.Line,
			Metric:         metric,
			Message:        fmt.Sprintf("Unconditional specialist/sub-agent hand-off detected at L%d. Mandatory delegation often adds ~55%% cost when the caller re-verifies the same work.", forcedDelegationHit.Line),
			Recommendation: "Gate delegation behind clear thresholds (e.g., stuck/parallelizable lanes) or make it optional, and instruct the caller not to redo verified read-only checks.",
			Samples:        []HarnessSample{*forcedDelegationHit},
		})
	}

	// Emit Detector 4A: over_prescriptive_micro_steps
	if maxRunLen >= 7 || longArrowChain != nil {
		lineNo := maxRunStart
		metric := fmt.Sprintf("%d consecutive numbered steps", maxRunLen)
		samples := []HarnessSample{}
		if longArrowChain != nil {
			lineNo = longArrowChain.line
			metric = fmt.Sprintf("%d-stage inline pipeline", longArrowChain.steps)
			samples = []HarnessSample{{Line: longArrowChain.line, Excerpt: longArrowChain.excerpt}}
		}
		sev := "info"
		if kind == "rule" {
			sev = "warn"
		}
		findings = append(findings, HarnessFinding{
			Code:           "over_prescriptive_micro_steps",
			Severity:       sev,
			Target:         displayPath,
			Kind:           kind,
			Scope:          scope,
			Line:           lineNo,
			Metric:         metric,
			Message:        fmt.Sprintf("Long prescriptive step chain (%s) starting at L%d. Over-specifying intermediate steps can constrain modern reasoning models.", metric, lineNo),
			Recommendation: "Reframe around 3 elements — Goal, Effort/Budget, and Deterministic Verification criteria + hard boundaries — and let the model plan intermediate steps.",
			Samples:        samples,
		})
	}

	// Emit Detector 4B: bloat_slim_candidate
	switch {
	case kind == "rule" && fullTokens > 1200:
		findings = append(findings, HarnessFinding{
			Code:           "bloat_slim_candidate",
			Severity:       "warn",
			Target:         displayPath,
			Kind:           kind,
			Scope:          scope,
			Line:           1,
			Metric:         fmt.Sprintf("~%d tok always-on rule", fullTokens),
			Message:        fmt.Sprintf("Always-on rule file is ~%d tokens (>1200 tok). Paid on every Turn-0 prefix.", fullTokens),
			Recommendation: "Run an ablation pass (move rarely needed examples/playbooks into on-demand skills or references; keep only invariants, boundaries, and verification commands).",
			Samples:        []HarnessSample{},
		})
	case kind == "rule" && fullTokens > 700:
		findings = append(findings, HarnessFinding{
			Code:           "bloat_slim_candidate",
			Severity:       "info",
			Target:         displayPath,
			Kind:           kind,
			Scope:          scope,
			Line:           1,
			Metric:         fmt.Sprintf("~%d tok always-on rule", fullTokens),
			Message:        fmt.Sprintf("Always-on rule file is ~%d tokens (>700 tok). Candidate for periodic ablation check.", fullTokens),
			Recommendation: "Audit which lines still prevent real failures on your primary model; prune stale weak-model patches.",
			Samples:        []HarnessSample{},
		})
	case kind == "skill" && bodyTokens > 2500 && !meta.HasReferences:
		findings = append(findings, HarnessFinding{
			Code:           "bloat_slim_candidate",
			Severity:       "warn",
			Target:         displayPath,
			Kind:           kind,
			Scope:          scope,
			Line:           bodyStartLine,
			Metric:         fmt.Sprintf("~%d tok monolithic SKILL.md", bodyTokens),
			Message:        fmt.Sprintf("Monolithic SKILL.md body (~%d tok) without references/ split. Candidate for Poteto-style slimming.", bodyTokens),
			Recommendation: "Split deep playbooks/templates into on-demand references/ cards and ablate redundant prose.",
			Samples:        []HarnessSample{},
		})
	case kind == "skill" && bodyTokens > 1500 && !meta.HasReferences:
		findings = append(findings, HarnessFinding{
			Code:           "bloat_slim_candidate",
			Severity:       "info",
			Target:         displayPath,
			Kind:           kind,
			Scope:          scope,
			Line:           bodyStartLine,
			Metric:         fmt.Sprintf("~%d tok SKILL.md", bodyTokens),
			Message:        fmt.Sprintf("SKILL.md body is ~%d tokens without references/ split. Consider progressive disclosure if only subsets are needed per task.", bodyTokens),
			Recommendation: "Keep core invariants & workflow trigger in SKILL.md; offload long templates to references/.",
			Samples:        []HarnessSample{},
		})
	}

	// Emit Detector 5: within-file conflicting directives (iterate in deterministic pair order)
	conflictOut := make(map[string]HarnessConflictPole, len(conflictHits))
	for _, pair := range harnessConflictPairs {
		rec := conflictHits[pair.id]
		if rec == nil {
			continue
		}
		conflictOut[pair.id] = *rec
		if rec.A != nil && rec.B != nil {
			minLine := rec.A.Line
			if rec.B.Line < minLine {
				minLine = rec.B.Line
			}
			findings = append(findings, HarnessFinding{
				Code:           "conflicting_directives_hint",
				Severity:       "warn",
				Target:         displayPath,
				Kind:           kind,
				Scope:          scope,
				Line:           minLine,
				Metric:         fmt.Sprintf("%s (L%d vs L%d)", pair.label, rec.A.Line, rec.B.Line),
				Message:        fmt.Sprintf("Potentially conflicting %s within the same file (L%d vs L%d). Contradictory rules force extra model reasoning before acting.", pair.label, rec.A.Line, rec.B.Line),
				Recommendation: "Consolidate into one clear context-matching principle or explicit conditional boundary.",
				Samples:        []HarnessSample{*rec.A, *rec.B},
			})
		}
	}

	return HarnessDocResult{
		Stats: HarnessFileStats{
			Path:                      displayPath,
			Kind:                      kind,
			Scope:                     scope,
			Tokens:                    fullTokens,
			BodyTokens:                bodyTokens,
			FrontmatterTokens:         EstimateTokensText(frontmatter),
			NonContractBoosterHits:    nonContractBoosterHits,
			HardContractExcludedLines: hardContractExcludedLines,
		},
		Findings:      findings,
		ConflictPoles: conflictOut,
	}
}

// AuditHookScript audits a hook JS/MJS/CJS file for injected prompt anti-patterns (string/template literals only).
func AuditHookScript(source string, meta HarnessHookMeta) HarnessHookResult {
	displayPath := meta.DisplayPath
	if displayPath == "" {
		displayPath = "hooks/hook.mjs"
	}
	scope := meta.Scope
	if scope == "" {
		scope = "workspace"
	}

	findings := make([]HarnessFinding, 0)
	lines := splitLinesCRLF(source)
	var perStepFinding *HarnessFinding
	imperativeSamples := make([]HarnessSample, 0, 3)
	imperativeHitCount := 0

	for i, raw := range lines {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" || strings.HasPrefix(trimmed, "//") || strings.HasPrefix(trimmed, "*") {
			continue
		}
		if harnessHookRegexDeclSkipRE.MatchString(trimmed) {
			continue
		}
		if !strings.ContainsAny(trimmed, `"'`+"`") {
			continue
		}

		lineNo := i + 1
		if perStepFinding == nil {
			if loc := harnessPerStepReviewerRE.FindStringIndex(trimmed); loc != nil {
				prefixBefore := lastNRunesBefore(trimmed, loc[0], 28)
				if !harnessRitualNegationPrefixRE.MatchString(prefixBefore) {
					perStepFinding = &HarnessFinding{
						Code:           "forced_subagent_handoff",
						Severity:       "high",
						Target:         displayPath,
						Kind:           "hook",
						Scope:          scope,
						Line:           lineNo,
						Metric:         "hook per-step review prompt",
						Message:        fmt.Sprintf("Hook injects per-step/tool-call review instruction at L%d.", lineNo),
						Recommendation: "Move review to a single Stop/completion gate rather than every tool call.",
						Samples:        []HarnessSample{{Line: lineNo, Excerpt: redactHarnessSnippet(trimmed, 100)}},
					}
					break
				}
			}
		}

		if harnessHookImperativeSubRE.MatchString(trimmed) {
			winStart := max(0, i-3)
			winEnd := min(len(lines), i+4)
			windowText := strings.Join(lines[winStart:winEnd], " ")
			if !harnessAntiRecheckGuardRE.MatchString(windowText) {
				imperativeHitCount++
				if len(imperativeSamples) < 3 {
					imperativeSamples = append(imperativeSamples, HarnessSample{
						Line:    lineNo,
						Excerpt: redactHarnessSnippet(trimmed, 100),
					})
				}
			}
		}
	}

	if perStepFinding != nil {
		findings = append(findings, *perStepFinding)
	} else if len(imperativeSamples) > 0 {
		firstLine := imperativeSamples[0].Line
		extraLabel := ""
		if imperativeHitCount > 1 {
			extraLabel = fmt.Sprintf(" (+%d more site(s))", imperativeHitCount-1)
		}
		findings = append(findings, HarnessFinding{
			Code:           "forced_subagent_handoff",
			Severity:       "info",
			Target:         displayPath,
			Kind:           "hook",
			Scope:          scope,
			Line:           firstLine,
			Metric:         fmt.Sprintf("imperative subagent hook without anti-recheck hint (%d site(s))", imperativeHitCount),
			Message:        fmt.Sprintf("Hook imperatively instructs calling a sub-agent at L%d%s without telling the main session not to redo verified read-only checks.", firstLine, extraLabel),
			Recommendation: "Keep delegation threshold-gated and append a brief hint so the main session trusts verified file:line evidence instead of re-checking (+55% cost trap).",
			Samples:        imperativeSamples,
		})
	}

	return HarnessHookResult{
		Stats: HarnessFileStats{
			Path:   displayPath,
			Kind:   "hook",
			Scope:  scope,
			Tokens: 0,
			Bytes:  len(source),
		},
		Findings: findings,
	}
}

type harnessArtifact struct {
	kind          string
	scope         string
	filePath      string
	displayPath   string
	skillName     string
	hasReferences bool
	pluginName    string
}

func isRegularFilePath(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.Mode().IsRegular()
}

func isDirectoryPath(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.IsDir()
}

func isPathInsideDirReal(candidatePath, rootDir string) bool {
	if candidatePath == "" || rootDir == "" {
		return false
	}
	realCand, err := filepath.EvalSymlinks(candidatePath)
	if err != nil {
		return false
	}
	realRoot, err := filepath.EvalSymlinks(rootDir)
	if err != nil {
		return false
	}
	realCand, _ = filepath.Abs(realCand)
	realRoot, _ = filepath.Abs(realRoot)
	nc, nr := realCand, realRoot
	if runtime.GOOS == "windows" {
		nc = strings.ToLower(nc)
		nr = strings.ToLower(nr)
	}
	rel, err := filepath.Rel(nr, nc)
	if err != nil {
		return false
	}
	if rel == "." || rel == "" {
		return true
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !strings.HasPrefix(rel, "../") && !filepath.IsAbs(rel)
}

func harnessDisplayPath(absPath, workspaceDir, configDir, homeDir string) string {
	normAbs, _ := filepath.Abs(absPath)
	if workspaceDir != "" {
		normWs, _ := filepath.Abs(workspaceDir)
		if rel, err := filepath.Rel(normWs, normAbs); err == nil && rel != "" && rel != "." && rel != ".." &&
			!strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel) {
			return filepath.ToSlash(rel)
		}
	}
	if configDir != "" {
		normCfg, _ := filepath.Abs(configDir)
		if rel, err := filepath.Rel(normCfg, normAbs); err == nil && rel != "" && rel != "." && rel != ".." &&
			!strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel) {
			return "~/.gemini/config/" + filepath.ToSlash(rel)
		}
	}
	if homeDir != "" {
		normHome, _ := filepath.Abs(homeDir)
		if rel, err := filepath.Rel(normHome, normAbs); err == nil && rel != "" && rel != "." && rel != ".." &&
			!strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel) {
			return "~/" + filepath.ToSlash(rel)
		}
	}
	return filepath.ToSlash(normAbs)
}

func safeReadHarnessText(filePath string, maxBytes int64) (string, bool) {
	st, err := os.Stat(filePath)
	if err != nil || !st.Mode().IsRegular() || st.Size() > maxBytes {
		return "", false
	}
	buf, err := os.ReadFile(filePath)
	if err != nil {
		return "", false
	}
	probe := buf
	if len(probe) > 4096 {
		probe = probe[:4096]
	}
	if bytes.IndexByte(probe, 0) >= 0 {
		return "", false
	}
	return string(buf), true
}

func safeReadHarnessJSON(filePath string) map[string]any {
	raw, err := os.ReadFile(filePath)
	if err != nil {
		return nil
	}
	cleaned := bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	var m map[string]any
	if json.Unmarshal(cleaned, &m) != nil {
		return nil
	}
	return m
}

func listHarnessMarkdownsInDir(dirPath string, maxFiles int) []string {
	if !isDirectoryPath(dirPath) {
		return nil
	}
	entries, err := os.ReadDir(dirPath)
	if err != nil {
		return nil
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	out := make([]string, 0)
	for _, ent := range entries {
		if len(out) >= maxFiles {
			break
		}
		if !ent.IsDir() && harnessMarkdownFileExtRE.MatchString(ent.Name()) {
			full := filepath.Join(dirPath, ent.Name())
			if isRegularFilePath(full) {
				out = append(out, full)
			}
		}
	}
	return out
}

type harnessDiscoveredSkill struct {
	skillName     string
	filePath      string
	hasReferences bool
}

func listHarnessSkillMarkdowns(skillsRoot string, maxSkills int) []harnessDiscoveredSkill {
	if !isDirectoryPath(skillsRoot) {
		return nil
	}
	entries, err := os.ReadDir(skillsRoot)
	if err != nil {
		return nil
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	out := make([]harnessDiscoveredSkill, 0)
	for _, ent := range entries {
		if len(out) >= maxSkills {
			break
		}
		name := ent.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		skillDir := filepath.Join(skillsRoot, name)
		if !isDirectoryPath(skillDir) {
			continue
		}
		for _, cand := range []string{"SKILL.md", "skill.md"} {
			full := filepath.Join(skillDir, cand)
			if isRegularFilePath(full) {
				hasRefs := isDirectoryPath(filepath.Join(skillDir, "references")) || isDirectoryPath(filepath.Join(skillDir, "examples"))
				out = append(out, harnessDiscoveredSkill{
					skillName:     name,
					filePath:      full,
					hasReferences: hasRefs,
				})
				break
			}
		}
	}
	return out
}

func extractHookScriptsFromHooksJSON(hooksJSONPath, baseDir string) []string {
	data := safeReadHarnessJSON(hooksJSONPath)
	if data == nil {
		return nil
	}
	var scripts []string
	seen := make(map[string]struct{})

	var visit func(node any)
	visit = func(node any) {
		switch v := node.(type) {
		case []any:
			for _, item := range v {
				visit(item)
			}
		case map[string]any:
			if cmdStr, ok := v["command"].(string); ok {
				cmd := harnessPluginRootPlaceholderR.ReplaceAllStringFunc(cmdStr, func(string) string { return baseDir })
				for _, raw := range harnessHookScriptExtractRE.FindAllString(cmd, -1) {
					cleaned := strings.Trim(raw, `"'`)
					resolved := cleaned
					if !filepath.IsAbs(cleaned) {
						resolved = filepath.Join(baseDir, cleaned)
					}
					resolved, _ = filepath.Abs(resolved)
					if isRegularFilePath(resolved) && isPathInsideDirReal(resolved, baseDir) {
						key := canonicalPathKey(resolved)
						if _, dup := seen[key]; !dup {
							seen[key] = struct{}{}
							scripts = append(scripts, resolved)
						}
					}
				}
			}
			keys := make([]string, 0, len(v))
			for k := range v {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				visit(v[k])
			}
		}
	}
	visit(data)
	return scripts
}

type harnessActivePlugin struct {
	name string
	root string
}

func discoverHarnessActivePlugins(configDir string) []harnessActivePlugin {
	pluginsDir := filepath.Join(configDir, "plugins")
	if !isDirectoryPath(pluginsDir) {
		return nil
	}
	cfg := safeReadHarnessJSON(filepath.Join(configDir, "config.json"))
	disabledSet := make(map[string]struct{})
	if cfg != nil {
		if arr, ok := cfg["disabledPlugins"].([]any); ok {
			for _, x := range arr {
				if s, ok := x.(string); ok {
					disabledSet[strings.ToLower(strings.TrimSpace(s))] = struct{}{}
				}
			}
		}
	}
	entries, err := os.ReadDir(pluginsDir)
	if err != nil {
		return nil
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	var plugins []harnessActivePlugin
	for _, ent := range entries {
		name := ent.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		root := filepath.Join(pluginsDir, name)
		if !isDirectoryPath(root) {
			continue
		}
		if _, dis := disabledSet[strings.ToLower(name)]; dis {
			continue
		}
		if isRegularFilePath(filepath.Join(root, "plugin.json")) ||
			isDirectoryPath(filepath.Join(root, "rules")) ||
			isDirectoryPath(filepath.Join(root, "skills")) {
			plugins = append(plugins, harnessActivePlugin{name: name, root: root})
		}
	}
	return plugins
}

func discoverHarnessArtifacts(workspaceDir, configDir, homeDir string, workspaceOnly bool) []harnessArtifact {
	var artifacts []harnessArtifact
	seen := make(map[string]struct{})
	hookCount := 0

	addArtifact := func(a harnessArtifact, rootGuard string) {
		if !isRegularFilePath(a.filePath) {
			return
		}
		if rootGuard != "" && !isPathInsideDirReal(a.filePath, rootGuard) {
			return
		}
		key := canonicalPathKey(a.filePath)
		if _, dup := seen[key]; dup {
			return
		}
		seen[key] = struct{}{}
		abs, _ := filepath.Abs(a.filePath)
		a.filePath = abs
		a.displayPath = harnessDisplayPath(abs, workspaceDir, configDir, homeDir)
		artifacts = append(artifacts, a)
		if a.kind == "hook" {
			hookCount++
		}
	}

	// 1. Workspace rules, skills, hooks
	if workspaceDir != "" && isDirectoryPath(workspaceDir) {
		for _, rel := range []string{"AGENTS.md", "CLAUDE.md", "GEMINI.md", ".cursorrules", filepath.Join(".gemini", "GEMINI.md")} {
			addArtifact(harnessArtifact{kind: "rule", scope: "workspace", filePath: filepath.Join(workspaceDir, rel)}, workspaceDir)
		}
		for _, rDir := range []string{filepath.Join(workspaceDir, ".gemini", "rules"), filepath.Join(workspaceDir, ".agents", "rules")} {
			for _, f := range listHarnessMarkdownsInDir(rDir, 20) {
				addArtifact(harnessArtifact{kind: "rule", scope: "workspace", filePath: f}, workspaceDir)
			}
		}
		if isRegularFilePath(filepath.Join(workspaceDir, "plugin.json")) {
			for _, f := range listHarnessMarkdownsInDir(filepath.Join(workspaceDir, "rules"), 20) {
				addArtifact(harnessArtifact{kind: "rule", scope: "workspace", filePath: f}, workspaceDir)
			}
		}

		for _, skillsRoot := range []string{
			filepath.Join(workspaceDir, ".agents", "skills"),
			filepath.Join(workspaceDir, ".gemini", "skills"),
			filepath.Join(workspaceDir, ".agent", "skills"),
			filepath.Join(workspaceDir, "skills"),
		} {
			for _, s := range listHarnessSkillMarkdowns(skillsRoot, 40) {
				addArtifact(harnessArtifact{
					kind:          "skill",
					scope:         "workspace",
					filePath:      s.filePath,
					skillName:     s.skillName,
					hasReferences: s.hasReferences,
				}, workspaceDir)
			}
		}

		wsHooksJSON := filepath.Join(workspaceDir, "hooks.json")
		if isRegularFilePath(wsHooksJSON) {
			for _, sp := range extractHookScriptsFromHooksJSON(wsHooksJSON, workspaceDir) {
				if hookCount >= maxHarnessHookFiles {
					break
				}
				addArtifact(harnessArtifact{kind: "hook", scope: "workspace", filePath: sp}, workspaceDir)
			}
			hooksDir := filepath.Join(workspaceDir, "hooks")
			for _, candDir := range []string{hooksDir, filepath.Join(hooksDir, "lib")} {
				if !isDirectoryPath(candDir) {
					continue
				}
				entries, err := os.ReadDir(candDir)
				if err != nil {
					continue
				}
				sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
				for _, ent := range entries {
					if hookCount >= maxHarnessHookFiles {
						break
					}
					if !ent.IsDir() && harnessHookScriptExtRE.MatchString(ent.Name()) {
						addArtifact(harnessArtifact{kind: "hook", scope: "workspace", filePath: filepath.Join(candDir, ent.Name())}, workspaceDir)
					}
				}
			}
		}
	}

	// 2. Global config & installed plugins (skipped in workspaceOnly mode)
	if !workspaceOnly && configDir != "" && isDirectoryPath(configDir) {
		for _, rel := range []string{"GEMINI.md", "AGENTS.md", "CLAUDE.md"} {
			addArtifact(harnessArtifact{kind: "rule", scope: "global", filePath: filepath.Join(configDir, rel)}, "")
		}
		for _, f := range listHarnessMarkdownsInDir(filepath.Join(configDir, "rules"), 20) {
			addArtifact(harnessArtifact{kind: "rule", scope: "global", filePath: f}, "")
		}
		for _, s := range listHarnessSkillMarkdowns(filepath.Join(configDir, "skills"), 40) {
			addArtifact(harnessArtifact{
				kind:          "skill",
				scope:         "global",
				filePath:      s.filePath,
				skillName:     s.skillName,
				hasReferences: s.hasReferences,
			}, "")
		}

		if parentHome := resolveHomeRootFromConfigDir(configDir); parentHome != "" {
			for _, s := range listHarnessSkillMarkdowns(filepath.Join(parentHome, ".agents", "skills"), 40) {
				addArtifact(harnessArtifact{
					kind:          "skill",
					scope:         "global",
					filePath:      s.filePath,
					skillName:     s.skillName,
					hasReferences: s.hasReferences,
				}, "")
			}
		} else if homeDir != "" {
			stdCfg, _ := filepath.Abs(filepath.Join(homeDir, ".gemini", "config"))
			absCfg, _ := filepath.Abs(configDir)
			same := absCfg == stdCfg
			if runtime.GOOS == "windows" {
				same = strings.EqualFold(absCfg, stdCfg)
			}
			if same {
				for _, s := range listHarnessSkillMarkdowns(filepath.Join(homeDir, ".agents", "skills"), 40) {
					addArtifact(harnessArtifact{
						kind:          "skill",
						scope:         "global",
						filePath:      s.filePath,
						skillName:     s.skillName,
						hasReferences: s.hasReferences,
					}, "")
				}
			}
		}

		for _, plugin := range discoverHarnessActivePlugins(configDir) {
			for _, f := range listHarnessMarkdownsInDir(filepath.Join(plugin.root, "rules"), 20) {
				addArtifact(harnessArtifact{kind: "rule", scope: "plugin", filePath: f, pluginName: plugin.name}, "")
			}
			for _, s := range listHarnessSkillMarkdowns(filepath.Join(plugin.root, "skills"), 40) {
				addArtifact(harnessArtifact{
					kind:          "skill",
					scope:         "plugin",
					filePath:      s.filePath,
					skillName:     s.skillName,
					hasReferences: s.hasReferences,
					pluginName:    plugin.name,
				}, "")
			}
			pHooks := filepath.Join(plugin.root, "hooks.json")
			if isRegularFilePath(pHooks) {
				for _, sp := range extractHookScriptsFromHooksJSON(pHooks, plugin.root) {
					if hookCount >= maxHarnessHookFiles {
						break
					}
					addArtifact(harnessArtifact{kind: "hook", scope: "plugin", filePath: sp, pluginName: plugin.name}, "")
				}
				pHooksLib := filepath.Join(plugin.root, "hooks", "lib")
				if isDirectoryPath(pHooksLib) {
					if entries, err := os.ReadDir(pHooksLib); err == nil {
						sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
						for _, ent := range entries {
							if hookCount >= maxHarnessHookFiles {
								break
							}
							if !ent.IsDir() && harnessHookScriptExtRE.MatchString(ent.Name()) {
								addArtifact(harnessArtifact{kind: "hook", scope: "plugin", filePath: filepath.Join(pHooksLib, ent.Name()), pluginName: plugin.name}, "")
							}
						}
					}
				}
			}
		}
	}

	return artifacts
}

func severityRank(sev string) int {
	switch sev {
	case "high":
		return 3
	case "warn":
		return 2
	case "info":
		return 1
	default:
		return 0
	}
}

func computeHarnessScore(findings []HarnessFinding) (int, HarnessScoreBreakdown) {
	var sb HarnessScoreBreakdown
	penalty := 0
	for _, f := range findings {
		switch f.Severity {
		case "high":
			sb.HighCount++
			penalty += 18
		case "warn":
			sb.WarnCount++
			penalty += 9
		default:
			sb.InfoCount++
			penalty += 3
		}
	}
	score := 100 - penalty
	if score < 0 {
		score = 0
	}
	return score, sb
}

func sortHarnessFindings(findings []HarnessFinding) []HarnessFinding {
	out := append([]HarnessFinding(nil), findings...)
	sort.Slice(out, func(i, j int) bool {
		ri, rj := severityRank(out[i].Severity), severityRank(out[j].Severity)
		if ri != rj {
			return ri > rj
		}
		if out[i].Code != out[j].Code {
			return out[i].Code < out[j].Code
		}
		if out[i].Target != out[j].Target {
			return out[i].Target < out[j].Target
		}
		return out[i].Line < out[j].Line
	})
	return out
}

// AuditHarness runs the read-only 0-LLM Prompt & Harness Ablation Audit.
func AuditHarness(opts HarnessAuditOptions) HarnessAuditReport {
	start := time.Now()
	env := opts.Env
	if env == nil {
		env = config.OSEnv()
	}

	homeDir := strings.TrimSpace(env.Home())
	ws := strings.TrimSpace(opts.Workspace)
	if ws == "" {
		ws = strings.TrimSpace(env.Cwd())
	}
	if ws != "" {
		if abs, err := filepath.Abs(ws); err == nil {
			ws = abs
		}
	}

	cfgDir := strings.TrimSpace(opts.ConfigDir)
	if cfgDir == "" && homeDir != "" {
		cfgDir = filepath.Join(homeDir, ".gemini", "config")
	}
	if cfgDir != "" {
		if abs, err := filepath.Abs(cfgDir); err == nil {
			cfgDir = abs
		}
	}

	artifacts := discoverHarnessArtifacts(ws, cfgDir, homeDir, opts.WorkspaceOnly)

	scannedFiles := make([]HarnessFileStats, 0, len(artifacts))
	findings := make([]HarnessFinding, 0)

	type crossPoleHit struct {
		target  string
		line    int
		excerpt string
	}
	type crossPoleRec struct {
		pair harnessConflictPair
		a    *crossPoleHit
		b    *crossPoleHit
	}
	crossRulePoles := make(map[string]*crossPoleRec)

	alwaysOnRuleTokens := 0
	skillBodyTokens := 0
	rulesScanned := 0
	skillsScanned := 0
	hooksScanned := 0

	for _, art := range artifacts {
		if art.kind == "hook" {
			src, ok := safeReadHarnessText(art.filePath, maxHarnessHookReadBytes)
			if !ok {
				continue
			}
			hooksScanned++
			res := AuditHookScript(src, HarnessHookMeta{DisplayPath: art.displayPath, Scope: art.scope})
			scannedFiles = append(scannedFiles, res.Stats)
			findings = append(findings, res.Findings...)
			continue
		}

		txt, ok := safeReadHarnessText(art.filePath, maxHarnessDocReadBytes)
		if !ok {
			continue
		}
		res := AuditMarkdownDocument(txt, HarnessDocMeta{
			Kind:          art.kind,
			DisplayPath:   art.displayPath,
			Scope:         art.scope,
			HasReferences: art.hasReferences,
		})
		scannedFiles = append(scannedFiles, res.Stats)
		findings = append(findings, res.Findings...)

		if art.kind == "rule" {
			rulesScanned++
			alwaysOnRuleTokens += res.Stats.Tokens
			for _, pair := range harnessConflictPairs {
				hit, ok := res.ConflictPoles[pair.id]
				if !ok {
					continue
				}
				rec := crossRulePoles[pair.id]
				if rec == nil {
					rec = &crossPoleRec{pair: pair}
					crossRulePoles[pair.id] = rec
				}
				if hit.A != nil && rec.a == nil {
					rec.a = &crossPoleHit{target: art.displayPath, line: hit.A.Line, excerpt: hit.A.Excerpt}
				}
				if hit.B != nil && rec.b == nil {
					rec.b = &crossPoleHit{target: art.displayPath, line: hit.B.Line, excerpt: hit.B.Excerpt}
				}
			}
		} else if art.kind == "skill" {
			skillsScanned++
			skillBodyTokens += res.Stats.BodyTokens
		}
	}

	// Cross-file Turn-0 rule conflict check (skip pairs already reported within the same file)
	for _, pair := range harnessConflictPairs {
		rec := crossRulePoles[pair.id]
		if rec != nil && rec.a != nil && rec.b != nil && rec.a.target != rec.b.target {
			findings = append(findings, HarnessFinding{
				Code:           "conflicting_directives_hint",
				Severity:       "warn",
				Target:         fmt.Sprintf("%s <-> %s", rec.a.target, rec.b.target),
				Kind:           "rule",
				Scope:          "cross-rule",
				Line:           rec.a.line,
				Metric:         "cross-file " + rec.pair.label,
				Message:        fmt.Sprintf("Opposing %s across always-on rules: %s:L%d vs %s:L%d.", rec.pair.label, rec.a.target, rec.a.line, rec.b.target, rec.b.line),
				Recommendation: "Resolve precedence explicitly or replace both with one context-matching rule.",
				Samples: []HarnessSample{
					{Line: rec.a.line, Excerpt: fmt.Sprintf("%s: %s", rec.a.target, rec.a.excerpt)},
					{Line: rec.b.line, Excerpt: fmt.Sprintf("%s: %s", rec.b.target, rec.b.excerpt)},
				},
			})
		}
	}

	sortedFindings := sortHarnessFindings(findings)
	score, sb := computeHarnessScore(sortedFindings)

	ablationSuggestions := make([]HarnessAblationSuggestion, 0, 5)
	seenCodes := make(map[string]struct{})
	for _, f := range sortedFindings {
		if len(ablationSuggestions) >= 5 {
			break
		}
		key := f.Code + ":" + f.Target
		if _, dup := seenCodes[key]; dup {
			continue
		}
		seenCodes[key] = struct{}{}
		ablationSuggestions = append(ablationSuggestions, HarnessAblationSuggestion{
			Code:     f.Code,
			Severity: f.Severity,
			Target:   f.Target,
			Action:   f.Recommendation,
		})
	}

	sort.Slice(scannedFiles, func(i, j int) bool {
		return scannedFiles[i].Path < scannedFiles[j].Path
	})

	wsLabel := filepath.Base(ws)
	if wsLabel == "" || wsLabel == "." || wsLabel == string(filepath.Separator) {
		wsLabel = ws
	}

	return HarnessAuditReport{
		OK:             true,
		Score:          score,
		ScoreBreakdown: sb,
		Summary: HarnessSummary{
			Workspace:          wsLabel,
			WorkspaceOnly:      opts.WorkspaceOnly,
			FilesScanned:       len(scannedFiles),
			RulesScanned:       rulesScanned,
			SkillsScanned:      skillsScanned,
			HooksScanned:       hooksScanned,
			AlwaysOnRuleTokens: alwaysOnRuleTokens,
			SkillBodyTokens:    skillBodyTokens,
			ElapsedMs:          time.Since(start).Milliseconds(),
		},
		GoldilocksNote:      GoldilocksCaveat,
		Findings:            sortedFindings,
		AblationSuggestions: ablationSuggestions,
		ScannedFiles:        scannedFiles,
	}
}

// FormatHarnessAuditMarkdown renders a compact Markdown report obeying the UTF-8 maxBytes budget.
func FormatHarnessAuditMarkdown(report HarnessAuditReport, maxBytes int) string {
	if !report.OK {
		reason := report.Reason
		if reason == "" {
			reason = "unknown_error"
		}
		return "Harness audit failed: " + reason
	}
	safeCap := DefaultMaxHarnessMDBytes
	if maxBytes > 0 {
		safeCap = maxBytes
		if safeCap < MinMaxHarnessMDBytes {
			safeCap = MinMaxHarnessMDBytes
		}
		if safeCap > MaxMaxHarnessMDBytes {
			safeCap = MaxMaxHarnessMDBytes
		}
	}

	s := report.Summary
	sb := report.ScoreBreakdown
	scopeSuffix := " (workspace + global)"
	if s.WorkspaceOnly {
		scopeSuffix = " (workspace-only)"
	}

	headerLines := []string{
		fmt.Sprintf("# agy-dart Harness & Prompt Ablation Audit (Score: %d/100)", report.Score),
		"",
		fmt.Sprintf("- **Scope**: `%s`%s | **Scanned**: %d rule(s), %d skill(s), %d hook(s)", s.Workspace, scopeSuffix, s.RulesScanned, s.SkillsScanned, s.HooksScanned),
		fmt.Sprintf("- **Estimated Tokens**: ~%d tok always-on rules | ~%d tok on-demand skill bodies | **Elapsed**: %dms", s.AlwaysOnRuleTokens, s.SkillBodyTokens, s.ElapsedMs),
		fmt.Sprintf("- **Findings**: %d high · %d warn · %d info", sb.HighCount, sb.WarnCount, sb.InfoCount),
	}

	footerLines := []string{
		"",
		fmt.Sprintf("> **Goldilocks Caveat**: %s", report.GoldilocksNote),
	}

	bodyLines := []string{"", "## Findings"}
	if len(report.Findings) == 0 {
		bodyLines = append(bodyLines, "- Clean: no outdated weak-model scaffolding anti-patterns detected.")
	} else {
		for _, f := range report.Findings {
			sev := strings.ToUpper(f.Severity)
			if sev == "" {
				sev = "INFO"
			}
			bodyLines = append(bodyLines, fmt.Sprintf("- **[%s] `%s`** (`%s:L%d` · %s): %s", sev, f.Code, f.Target, f.Line, f.Metric, f.Message))
			bodyLines = append(bodyLines, fmt.Sprintf("  - *Action*: %s", f.Recommendation))
			limit := len(f.Samples)
			if limit > 2 {
				limit = 2
			}
			for _, sm := range f.Samples[:limit] {
				bodyLines = append(bodyLines, fmt.Sprintf("  - *L%d*: `%s`", sm.Line, sm.Excerpt))
			}
		}
	}

	if len(report.AblationSuggestions) > 0 {
		bodyLines = append(bodyLines, "", "## Top Ablation Checklist (Test With Evals Before Deleting)")
		for _, item := range report.AblationSuggestions {
			bodyLines = append(bodyLines, fmt.Sprintf("- `%s` (`%s`): %s", item.Target, item.Code, item.Action))
		}
	}

	head := strings.Join(headerLines, "\n")
	tail := strings.Join(footerLines, "\n")
	full := head + "\n" + strings.Join(bodyLines, "\n") + "\n" + tail
	if len(full) <= safeCap {
		return full
	}

	const trimNote = "\n- ...(trimmed to budget; rerun with --json for full list)"
	fixedBytes := len(head) + len(tail) + len(trimNote) + 2
	budgetForBody := safeCap - fixedBytes
	if budgetForBody < 64 {
		budgetForBody = 64
	}
	var kept []string
	used := 0
	for _, line := range bodyLines {
		piece := "\n" + line
		if used+len(piece) > budgetForBody {
			break
		}
		kept = append(kept, line)
		used += len(piece)
	}
	var combined string
	if len(kept) > 0 {
		combined = head + "\n" + strings.Join(kept, "\n") + trimNote + "\n" + tail
	} else {
		combined = head + trimNote + "\n" + tail
	}
	if len(combined) <= safeCap {
		return combined
	}
	return utf8cap.Truncate(combined, safeCap)
}

// RunHarnessAudit executes AuditHarness and returns JSON or UTF-8 capped Markdown.
func RunHarnessAudit(_ context.Context, env config.Env, opts HarnessAuditOptions) (string, error) {
	if opts.Env == nil {
		opts.Env = env
	}
	rep := AuditHarness(opts)
	if opts.JSON {
		return formatJSON(rep)
	}
	return FormatHarnessAuditMarkdown(rep, opts.MaxBytes), nil
}

// HarnessAuditHelp returns CLI usage text for `agy-dart audit harness`.
func HarnessAuditHelp() string {
	return fmt.Sprintf(`Usage: agy-dart audit harness [options]   (alias: audit prompt)

Read-only 0-LLM static audit for outdated weak-model scaffolding in rules, skills, and hooks.

Options:
  --workspace <dir>         Workspace directory to scan (default: cwd)
  --config-dir <dir>        Global config dir (default: ~/.gemini/config)
  --workspace-only          Scan only workspace files (skip global config & installed plugins)
  --max-bytes <N>           UTF-8 byte cap for Markdown report (default: %d)
  --json                    Output machine-readable JSON report
  -h, --help                Show this help`, DefaultMaxHarnessMDBytes)
}
