package transcript

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"agy-dart/internal/checkid"
)

// TranscriptCheckRecord represents a verification check outcome reconstructed from transcript steps.
type TranscriptCheckRecord struct {
	Kind           string
	Name           string
	Command        string
	CheckKey       string
	ExitCode       *int
	Outcome        string
	MissingDetails bool
	Seq            int
}

// CheckStatus summarizes verification check outcomes reconstructed from a transcript.
type CheckStatus struct {
	UnresolvedFailures []TranscriptCheckRecord
}

var txApplyEditsVerifyRE = regexp.MustCompile(`(?i)Verify\s+\[(PASS|FAIL|TIMEOUT)[^\]]*\]\s*[^\n]*:`)

// AnalyzeCheckStatus reconstructs unresolved verification failures from transcript steps.
func AnalyzeCheckStatus(steps []json.RawMessage, workspaceCwd string) CheckStatus {
	type pendingCall struct {
		name string
		args map[string]any
	}
	pending := make(map[string]pendingCall)
	slots := make(map[string]TranscriptCheckRecord)
	seq := 0
	missingSeq := 0

	resolveDir := func(base, sub string) string {
		cur := base
		if sub != "" {
			if filepath.IsAbs(sub) || cur == "" {
				cur = sub
			} else {
				cur = filepath.Join(cur, sub)
			}
		}
		return cur
	}

	resolvePass := func(passID checkid.Identity) {
		for k, slot := range slots {
			if slot.MissingDetails {
				continue
			}
			slotID := checkid.ExtractCheckIdentityWithCwd(slot.Kind, slot.Name, slot.Command, checkid.CheckDirectory(slot.CheckKey))
			slotID.CheckKey = slot.CheckKey
			if checkid.DoesPassResolveFailure(passID, slotID) {
				delete(slots, k)
			}
		}
	}

	for _, raw := range steps {
		var m map[string]any
		if json.Unmarshal(raw, &m) != nil || m == nil {
			continue
		}
		typeUpper := strings.ToUpper(strField(m, "type"))
		if typeUpper == "PLANNER_RESPONSE" {
			if tcs, ok := m["tool_calls"].([]any); ok {
				for _, item := range tcs {
					tc, ok := item.(map[string]any)
					if !ok {
						continue
					}
					id := firstNonEmptyStr(strField(tc, "id"), strField(tc, "tool_call_id"), strField(tc, "call_id"))
					name := strField(tc, "name")
					if name == "" {
						if fn, ok := tc["function"].(map[string]any); ok {
							name = strField(fn, "name")
						}
					}
					args, _ := tc["args"].(map[string]any)
					if args == nil {
						if s, ok := tc["arguments"].(string); ok {
							_ = json.Unmarshal([]byte(s), &args)
						}
					}
					if id != "" && name != "" {
						pending[id] = pendingCall{name: name, args: args}
					}
				}
			}
			continue
		}

		if typeUpper != "TOOL_RESULT" && typeUpper != "GENERIC" {
			continue
		}
		callID := firstNonEmptyStr(strField(m, "tool_call_id"), strField(m, "call_id"), strField(m, "toolCallId"))
		pc, ok := pending[callID]
		if !ok {
			continue
		}
		delete(pending, callID)

		output := extractStepText(m["content"])
		if output == "" {
			output = extractStepText(m["output"])
		}
		if output == "" {
			continue
		}

		bare := stripTXHostNamespace(pc.name)
		args := pc.args
		if bare == "call_mcp_tool" && args != nil {
			if tn := strField(args, "ToolName"); tn != "" {
				bare = stripTXHostNamespace(tn)
			} else if tn := strField(args, "toolName"); tn != "" {
				bare = stripTXHostNamespace(tn)
			}
			var inner map[string]any
			if rawA, ok := args["Arguments"].(string); ok {
				_ = json.Unmarshal([]byte(rawA), &inner)
			} else if rawA, ok := args["arguments"].(string); ok {
				_ = json.Unmarshal([]byte(rawA), &inner)
			}
			if inner != nil {
				args = inner
			}
		}

		callCwd := workspaceCwd
		if args != nil {
			if ac := strField(args, "cwd"); ac != "" {
				callCwd = resolveDir(workspaceCwd, ac)
			}
		}

		if bare == "apply_edits" || strings.HasSuffix(bare, "_apply_edits") {
			if args == nil {
				continue
			}
			var vCmd, vSubCwd string
			switch v := args["verify"].(type) {
			case string:
				vCmd = strings.TrimSpace(v)
			case map[string]any:
				vCmd = strings.TrimSpace(strField(v, "command"))
				vSubCwd = strings.TrimSpace(strField(v, "cwd"))
			}
			if vCmd == "" {
				continue
			}
			bm := txApplyEditsVerifyRE.FindStringSubmatch(output)
			if len(bm) != 2 {
				continue
			}
			status := strings.ToUpper(bm[1])
			vCwd := resolveDir(callCwd, vSubCwd)
			effCwd := checkid.ResolveCommandCwd(vCmd, vCwd, workspaceCwd)
			cwdKey := checkid.CheckDirectoryKey(effCwd, workspaceCwd)
			kind := checkid.ClassifyVerificationKind(vCmd)
			id := checkid.ExtractCheckIdentityWithCwd(kind, "", vCmd, cwdKey)
			seq++
			if status == "PASS" {
				resolvePass(id)
				delete(slots, id.CheckKey)
			} else {
				one := 1
				slots[id.CheckKey] = TranscriptCheckRecord{
					Kind:     kind,
					Command:  vCmd,
					CheckKey: id.CheckKey,
					ExitCode: &one,
					Outcome:  "fail",
					Seq:      seq,
				}
			}
			continue
		}

		if bare == "run_checks" || strings.HasSuffix(bare, "_run_checks") {
			if args == nil {
				continue
			}
			var rawCmds []any
			switch rc := args["commands"].(type) {
			case []any:
				rawCmds = rc
			case string:
				_ = json.Unmarshal([]byte(rc), &rawCmds)
			}
			specs := make([]checkid.RunCheckCommandSpec, 0, len(rawCmds))
			distinctDirs := make(map[string]bool)
			for idx, item := range rawCmds {
				var name, cmd, subCwd string
				switch v := item.(type) {
				case string:
					cmd = strings.TrimSpace(v)
				case map[string]any:
					name = strings.TrimSpace(strField(v, "name"))
					cmd = strings.TrimSpace(strField(v, "command"))
					subCwd = strings.TrimSpace(strField(v, "cwd"))
				}
				if name == "" && cmd == "" {
					continue
				}
				if name == "" {
					name = fmt.Sprintf("check-%d", idx+1)
				}
				cDir := resolveDir(callCwd, subCwd)
				effCwd := checkid.ResolveCommandCwd(cmd, cDir, workspaceCwd)
				ck := checkid.CheckDirectoryKey(effCwd, workspaceCwd)
				distinctDirs[ck] = true
				specs = append(specs, checkid.RunCheckCommandSpec{
					Name:    name,
					Command: cmd,
					CwdKey:  ck,
				})
			}
			blocks := checkid.ParseRunCheckBlocks(output, specs)
			ordered := len(blocks) == len(specs) && len(specs) > 0 && len(distinctDirs) > 1
			bound := checkid.BindCheckResults(specs, blocks, ordered)
			for _, b := range bound {
				seq++
				kind := checkid.ClassifyVerificationKind(b.Command)
				if b.Kind == "pass" {
					if !b.CwdBound {
						continue
					}
					id := checkid.ExtractCheckIdentityWithCwd(kind, b.Name, b.Command, b.CwdKey)
					resolvePass(id)
					delete(slots, id.CheckKey)
				} else if b.Kind == "fail" || b.Kind == "error" {
					if !b.CwdBound {
						missingSeq++
						mKey := fmt.Sprintf("missing:%d", missingSeq)
						mCheckKey := checkid.ExtractCheckIdentityWithCwd(kind, "", "run_checks", checkid.CheckDirectoryKey(workspaceCwd, "")).CheckKey
						slots[mKey] = TranscriptCheckRecord{
							Kind:           kind,
							Name:           b.Name,
							Command:        b.Command,
							CheckKey:       mCheckKey,
							ExitCode:       b.ExitCode,
							Outcome:        "fail",
							MissingDetails: true,
							Seq:            seq,
						}
						continue
					}
					id := checkid.ExtractCheckIdentityWithCwd(kind, b.Name, b.Command, b.CwdKey)
					slots[id.CheckKey] = TranscriptCheckRecord{
						Kind:     kind,
						Name:     b.Name,
						Command:  b.Command,
						CheckKey: id.CheckKey,
						ExitCode: b.ExitCode,
						Outcome:  "fail",
						Seq:      seq,
					}
				}
			}
		}
	}

	var unresolved []TranscriptCheckRecord
	for _, s := range slots {
		if s.Outcome == "fail" {
			unresolved = append(unresolved, s)
		}
	}
	sort.SliceStable(unresolved, func(i, j int) bool {
		return unresolved[i].Seq > unresolved[j].Seq
	})
	return CheckStatus{UnresolvedFailures: unresolved}
}

func stripTXHostNamespace(name string) string {
	n := strings.TrimSpace(name)
	for _, p := range []string{"default_api:", "default_api.", "mcp_agy-dart_fast_", "mcp_agy-dart_context_"} {
		n = strings.TrimPrefix(n, p)
	}
	return n
}
