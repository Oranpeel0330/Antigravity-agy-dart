package sidecar

import (
	"fmt"
	"strings"

	"agy-dart/internal/handoff"
	"agy-dart/internal/identity"
	"agy-dart/internal/store"
)

const compactCommandMaxRunes = 600

func buildHandoffAnchors(
	brief handoff.Brief,
	confirmedConv bool,
	responseConvID string,
	sess identity.SessionID,
	sampledAt string,
) *handoff.PromptAnchors {
	if !confirmedConv {
		return &handoff.PromptAnchors{
			Confirmed: false,
			SampledAt: sampledAt,
		}
	}

	cp := store.RedactSessionCheckpoint(brief.Checkpoint)
	a := &handoff.PromptAnchors{
		Confirmed:        true,
		ConversationID:   responseConvID,
		SessionID:        string(sess),
		Workspace:        brief.Workspace,
		Branch:           brief.Branch,
		SampledAt:        sampledAt,
		NextTasks:        brief.OpenTasks,
		ModifiedFiles:    cp.ModifiedFiles,
		ResumeSameWindow: "ctx_resume({})",
	}
	if modCount := max(cp.ModifiedFileCount, len(cp.ModifiedFiles)); modCount > 0 {
		a.ModifiedFileCount = &modCount
	}
	if sid := string(sess); sid != "" && sid != "default" {
		a.ResumeCrossWindow = fmt.Sprintf("ctx_resume({\"sessionId\":%q})", sid)
	}

	appendSlot := func(kind string, slot *store.VerificationSlot) {
		if slot == nil {
			return
		}
		if slot.OK && slot.UnresolvedCount == 0 && len(slot.UnresolvedFailures) == 0 {
			a.PassingChecks = append(a.PassingChecks, handoff.PromptCheck{
				Kind:     kind,
				Command:  slot.Command,
				Summary:  slot.Summary,
				SourceID: slot.SourceID,
			})
			return
		}
		if len(slot.UnresolvedFailures) > 0 {
			for _, f := range slot.UnresolvedFailures {
				fk := f.Kind
				if fk == "" {
					fk = kind
				}
				a.FailingChecks = append(a.FailingChecks, handoff.PromptCheck{
					Kind:           fk,
					Command:        f.Command,
					FirstErrorLine: firstNonEmptyLine(f.FailureExcerpt),
					Summary:        f.Summary,
					SourceID:       f.SourceID,
				})
			}
			return
		}
		a.FailingChecks = append(a.FailingChecks, handoff.PromptCheck{
			Kind:           kind,
			Command:        slot.Command,
			FirstErrorLine: firstNonEmptyLine(slot.FailureExcerpt),
			Summary:        slot.Summary,
			SourceID:       slot.SourceID,
		})
	}
	appendSlot("test", cp.LastTest)
	appendSlot("build", cp.LastBuild)

	if len(brief.RecentSources) > 0 {
		a.RecentSources = make([]handoff.PromptSource, 0, len(brief.RecentSources))
		for _, src := range brief.RecentSources {
			a.RecentSources = append(a.RecentSources, handoff.PromptSource{
				ID:    src.ID,
				Label: src.Label,
			})
		}
	}
	if sc := brief.StallContext; sc != nil && (sc.Severity != "" || sc.Phase != "" || sc.CauseLabel != "" || sc.CauseID != "") {
		parts := make([]string, 0, 3)
		if sc.Severity != "" {
			parts = append(parts, strings.ToUpper(sc.Severity))
		}
		if sc.Phase != "" {
			parts = append(parts, sc.Phase)
		}
		if sc.CauseLabel != "" {
			parts = append(parts, sc.CauseLabel)
		} else if sc.CauseID != "" {
			parts = append(parts, sc.CauseID)
		}
		a.StallSummary = strings.Join(parts, " · ")
	}
	return a
}

func firstNonEmptyLine(s string) string {
	for _, ln := range strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n") {
		if tr := strings.TrimSpace(ln); tr != "" {
			return tr
		}
	}
	return ""
}

func flattenCompactRunes(s string, maxRunes int) string {
	flat := strings.Join(strings.Fields(s), " ")
	if maxRunes <= 0 {
		return flat
	}
	runes := []rune(flat)
	if len(runes) <= maxRunes {
		return flat
	}
	if maxRunes == 1 {
		return "…"
	}
	return string(runes[:maxRunes-1]) + "…"
}

func buildCompactCommandLocalized(brief handoff.Brief, confirmedConv bool) *LocalizedTextDTO {
	return &LocalizedTextDTO{
		Zh: buildCompactCommand(brief, confirmedConv, "zh"),
		En: buildCompactCommand(brief, confirmedConv, "en"),
	}
}

func buildCompactCommand(brief handoff.Brief, confirmedConv bool, lang string) string {
	isEn := strings.EqualFold(strings.TrimSpace(lang), "en")
	tail := "丢弃中间翻文件与旧试错日志；压缩后调用 ctx_resume({}) 继续当前任务。"
	generic := "/compact 保留当前任务目标、用户红线约束、已修改文件与未通过测试；" + tail
	sep, itemSep, prefix := "；", "；", "/compact 保留："
	if isEn {
		tail = "Drop exploratory reads and stale logs; call ctx_resume({}) after compacting and continue."
		generic = "/compact Preserve current task goal, user constraints, modified files, and failing checks; " + tail
		sep, itemSep, prefix = "; ", " | ", "/compact Preserve: "
	}
	if !confirmedConv {
		return flattenCompactRunes(generic, compactCommandMaxRunes)
	}
	suffix := sep + tail
	bodyBudget := compactCommandMaxRunes - len([]rune(prefix)) - len([]rune(suffix))
	if bodyBudget < 24 {
		return flattenCompactRunes(generic, compactCommandMaxRunes)
	}

	cp := store.RedactSessionCheckpoint(brief.Checkpoint)
	var segments []string
	if len(cp.ModifiedFiles) > 0 {
		limit := min(6, len(cp.ModifiedFiles))
		shown := make([]string, 0, limit)
		for _, f := range cp.ModifiedFiles[:limit] {
			if clean := flattenCompactRunes(f, 64); clean != "" {
				shown = append(shown, clean)
			}
		}
		if len(shown) > 0 {
			total := max(cp.ModifiedFileCount, len(cp.ModifiedFiles))
			extra := ""
			if total > len(shown) {
				extra = fmt.Sprintf(" (+%d more)", total-len(shown))
			}
			label := "已改文件："
			if isEn {
				label = "Modified: "
			}
			segments = append(segments, label+strings.Join(shown, ", ")+extra)
		}
	}

	var failing []string
	collectFail := func(kind string, slot *store.VerificationSlot) {
		if slot == nil || (slot.OK && slot.UnresolvedCount == 0 && len(slot.UnresolvedFailures) == 0) {
			return
		}
		cmd := flattenCompactRunes(slot.Command, 48)
		if cmd == "" {
			cmd = kind
		}
		errLine := flattenCompactRunes(firstNonEmptyLine(slot.FailureExcerpt), 72)
		if errLine == "" {
			errLine = flattenCompactRunes(slot.Summary, 72)
		}
		if errLine != "" {
			failing = append(failing, cmd+": "+errLine)
		} else {
			failing = append(failing, cmd)
		}
	}
	collectFail("test", cp.LastTest)
	collectFail("build", cp.LastBuild)
	if len(failing) > 0 {
		label := "未通过检查："
		if isEn {
			label = "Failing: "
		}
		segments = append(segments, label+strings.Join(failing, itemSep))
	}

	if len(brief.OpenTasks) > 0 {
		limit := min(3, len(brief.OpenTasks))
		tasks := make([]string, 0, limit)
		for _, task := range brief.OpenTasks[:limit] {
			if clean := flattenCompactRunes(task, 72); clean != "" {
				tasks = append(tasks, clean)
			}
		}
		if len(tasks) > 0 {
			label := "当前待办："
			if isEn {
				label = "Next: "
			}
			segments = append(segments, label+strings.Join(tasks, itemSep))
		}
	}

	if len(segments) == 0 {
		return flattenCompactRunes(generic, compactCommandMaxRunes)
	}

	var kept []string
	used := 0
	sepLen := len([]rune(sep))
	for _, seg := range segments {
		joinCost := 0
		if len(kept) > 0 {
			joinCost = sepLen
		}
		rem := bodyBudget - used - joinCost
		if rem <= 0 {
			break
		}
		segLen := len([]rune(seg))
		if segLen <= rem {
			kept = append(kept, seg)
			used += joinCost + segLen
		} else if rem >= 18 {
			if clipped := flattenCompactRunes(seg, rem); clipped != "" {
				kept = append(kept, clipped)
			}
			break
		}
	}
	if len(kept) == 0 {
		return flattenCompactRunes(generic, compactCommandMaxRunes)
	}
	return flattenCompactRunes(prefix+strings.Join(kept, sep)+suffix, compactCommandMaxRunes)
}
