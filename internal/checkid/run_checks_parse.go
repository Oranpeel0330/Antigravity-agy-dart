package checkid

import (
	"agy-dart/internal/lazyre"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// RunCheckCommandSpec describes a requested check command in a run_checks batch.
type RunCheckCommandSpec struct {
	Name    string
	Command string
	CwdKey  string
}

// RunCheckBlock represents a single parsed check block from a run_checks receipt.
type RunCheckBlock struct {
	Kind       string // "pass", "fail", "timeout", "error", "skipped", "cancelled"
	Name       string
	Command    string
	ExitCode   *int
	Body       string
	CwdKey     string
	CwdBound   bool
	BatchIndex int
}

var (
	nonConvergingReadOnlyHeadRE = lazyre.New(`(?i)^(?:echo|printf|cat|type|head|tail|more|less|ls|dir|pwd|whoami|date|which|where|env|printenv|true|false|grep|rg|ripgrep|ag|ack|findstr|select-string|git\s+(?:status|diff|log|show|rev-parse|branch|tag|ls-files|remote|config\s+--get)|test\s+-[a-z]|wc|stat|file|du|df)(?:\s|$)`)
	compactPassLineRE           = lazyre.New(`^-\s+\[(PASS|SKIPPED|CANCELLED)[^\]]*\]\s+(.+)$`)
	compactPartsRE              = lazyre.New("^(.+?)(?:\\s+\\(`(.+?)`\\))?:(?:\\s+(.*)|$)$")
	headingBlockRE              = lazyre.New(`^##\s+\[(PASS|FAIL|TIMEOUT|ERROR|SKIPPED|CANCELLED)([^\]]*)\]\s*(.*)$`)
	headingExitRE               = lazyre.New(`(?i)\bexit\s+(\d+)\b`)
	echoCmdPrefixRE             = lazyre.New(`^\$\s+`)
)

// ParseRunCheckBlocks parses compact and full run_checks blocks, matching multiline
// echoed commands only when all lines match the requested command.
func ParseRunCheckBlocks(output string, commands []RunCheckCommandSpec) []RunCheckBlock {
	normalized := strings.ReplaceAll(strings.ReplaceAll(output, "\r\n", "\n"), "\r", "\n")
	lines := strings.Split(normalized, "\n")

	type multilineSpec struct {
		name  string
		cmd   string
		lines []string
	}
	var multiline []multilineSpec
	for i, c := range commands {
		if !strings.ContainsAny(c.Command, "\r\n") {
			continue
		}
		name := strings.TrimSpace(c.Name)
		if name == "" {
			name = fmt.Sprintf("check-%d", i+1)
		}
		cmdNorm := strings.ReplaceAll(strings.ReplaceAll(c.Command, "\r\n", "\n"), "\r", "\n")
		multiline = append(multiline, multilineSpec{
			name:  name,
			cmd:   c.Command,
			lines: strings.Split(cmdNorm, "\n"),
		})
	}
	sort.SliceStable(multiline, func(i, j int) bool {
		return len(multiline[i].lines) > len(multiline[j].lines)
	})

	type rawBlock struct {
		block     RunCheckBlock
		bodyLines []string
	}
	var blocks []*rawBlock
	var current *rawBlock

	for i := 0; i < len(lines); i++ {
		line := lines[i]
		if m := compactPassLineRE.FindStringSubmatch(line); len(m) == 3 {
			cKind := strings.ToLower(m[1])
			tail := m[2]
			matchedMulti := false
			var exitPtr *int
			if cKind == "pass" {
				zero := 0
				exitPtr = &zero
			}
			for _, spec := range multiline {
				prefix := spec.name + " (`"
				if !strings.HasPrefix(tail, prefix) || tail[len(prefix):] != spec.lines[0] {
					continue
				}
				last := len(spec.lines) - 1
				if i+last >= len(lines) {
					continue
				}
				suffix := spec.lines[last] + "`):"
				if !strings.HasPrefix(lines[i+last], suffix) {
					continue
				}
				allMatch := true
				for j := 1; j < last; j++ {
					if lines[i+j] != spec.lines[j] {
						allMatch = false
						break
					}
				}
				if !allMatch {
					continue
				}
				i += last
				body := strings.TrimSpace(lines[i][len(suffix):])
				blocks = append(blocks, &rawBlock{
					block: RunCheckBlock{
						Kind:       cKind,
						Name:       spec.name,
						Command:    spec.cmd,
						ExitCode:   exitPtr,
						Body:       body,
						BatchIndex: -1,
					},
				})
				current = nil
				matchedMulti = true
				break
			}
			if matchedMulti {
				continue
			}
			if pm := compactPartsRE.FindStringSubmatch(tail); len(pm) == 4 {
				blocks = append(blocks, &rawBlock{
					block: RunCheckBlock{
						Kind:       cKind,
						Name:       StripCheckDurationSuffix(pm[1]),
						Command:    strings.TrimSpace(pm[2]),
						ExitCode:   exitPtr,
						Body:       strings.TrimSpace(pm[3]),
						BatchIndex: -1,
					},
				})
				current = nil
				continue
			}
		}

		if hm := headingBlockRE.FindStringSubmatch(line); len(hm) == 4 {
			kind := strings.ToLower(hm[1])
			var exitPtr *int
			if em := headingExitRE.FindStringSubmatch(hm[2]); len(em) == 2 {
				if code, err := strconv.Atoi(em[1]); err == nil {
					exitPtr = &code
				}
			} else if kind == "pass" {
				zero := 0
				exitPtr = &zero
			}
			name := StripCheckDurationSuffix(hm[3])
			cmd := ""
			if i+1 < len(lines) && echoCmdPrefixRE.MatchString(strings.TrimSpace(lines[i+1])) {
				i++
				cmd = strings.TrimSpace(echoCmdPrefixRE.ReplaceAllString(strings.TrimSpace(lines[i]), ""))
				for _, spec := range multiline {
					if spec.name != name || strings.TrimSpace(spec.lines[0]) != cmd {
						continue
					}
					if i+len(spec.lines)-1 >= len(lines) {
						continue
					}
					allMatch := true
					for j := 1; j < len(spec.lines); j++ {
						if lines[i+j] != spec.lines[j] {
							allMatch = false
							break
						}
					}
					if allMatch {
						i += len(spec.lines) - 1
						cmd = spec.cmd
						break
					}
				}
			}
			current = &rawBlock{
				block: RunCheckBlock{
					Kind:       kind,
					Name:       name,
					Command:    cmd,
					ExitCode:   exitPtr,
					BatchIndex: -1,
				},
			}
			blocks = append(blocks, current)
			continue
		}

		if current != nil {
			current.bodyLines = append(current.bodyLines, line)
		}
	}

	out := make([]RunCheckBlock, len(blocks))
	for i, rb := range blocks {
		if len(rb.bodyLines) > 0 {
			rb.block.Body = strings.TrimSpace(strings.Join(rb.bodyLines, "\n"))
		}
		out[i] = rb.block
	}
	return out
}

// BindCheckResults binds parsed blocks back to requested commands and their directories.
// If a block's echoed command contradicts the named request, CwdBound is false.
func BindCheckResults(commands []RunCheckCommandSpec, blocks []RunCheckBlock, ordered bool) []RunCheckBlock {
	if len(blocks) == 0 {
		return nil
	}
	out := append([]RunCheckBlock(nil), blocks...)
	used := make([]bool, len(commands))
	for i := range out {
		b := &out[i]
		pos := b.BatchIndex
		if ordered {
			pos = i
		}
		b.BatchIndex, b.CwdBound = -1, false
		if b.Kind == "pass" && b.ExitCode != nil && *b.ExitCode != 0 {
			continue
		}
		match, ambiguous := -1, false
		for idx, c := range commands {
			if used[idx] {
				continue
			}
			name := strings.TrimSpace(c.Name)
			if name == "" {
				name = fmt.Sprintf("check-%d", idx+1)
			}
			if (b.Name != "" && name != b.Name) || (b.Command != "" && b.Command != c.Command) {
				continue
			}
			if idx == pos {
				match, ambiguous = idx, false
				break
			}
			if match == -1 {
				match = idx
			} else if commands[match].Command != c.Command || commands[match].CwdKey != c.CwdKey {
				// A name without an echo cannot select between different commands.
				ambiguous = true
			}
		}
		if match >= 0 && !ambiguous {
			used[match] = true
			b.BatchIndex, b.CwdBound = match, true
			b.CwdKey, b.Command = commands[match].CwdKey, commands[match].Command
		}
	}
	return out
}

// PassIsEvidence keeps shell success distinct from verification. Preserve
// custom checks but reject setup-only, read-only and masked outcomes.
func PassIsEvidence(cmd string) bool {
	clauses, hasOr := SplitShellClauses(cmd)
	if hasOr {
		return false
	}
	var last string
	for _, clause := range clauses {
		// A pipeline reports its final stage's status. Do not infer that
		// an earlier check succeeded from a downstream command's exit code.
		if firstPipeStage(clause) != clause {
			return false
		}
		stage := stripSubshellParens(stripEnvPrefix(clause))
		if stage != "" && !isSetupClause(stage) {
			last = stage
		}
	}
	return last != "" && !nonConvergingReadOnlyHeadRE.MatchString(last)
}
