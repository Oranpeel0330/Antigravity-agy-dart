package handoff

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

func runGitTestCmd(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
	}
}

func TestBuildBrief_GitStoreRedactionAndCap(t *testing.T) {
	dir := t.TempDir()
	runGitTestCmd(t, dir, "init", "-b", "feat/handoff-test")
	runGitTestCmd(t, dir, "config", "user.email", "test@example.com")
	runGitTestCmd(t, dir, "config", "user.name", "Test User")

	mainFile := filepath.Join(dir, "main.go")
	if err := os.WriteFile(mainFile, []byte("package main\nfunc main() {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGitTestCmd(t, dir, "add", "main.go")
	runGitTestCmd(t, dir, "commit", "-m", "init")

	if err := os.WriteFile(mainFile, []byte("package main\nfunc main() {\n\tprintln(\"hi\")\n}\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	dbPath := pathutil.Abs(filepath.Join(dir, "context.db"))
	db, err := store.Open(dbPath, store.CreateIfMissing, store.ServerProfile)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer db.Close()

	sess := identity.SessionID("sess-w2-1")
	if _, err := db.RecordModifiedFile(sess, []string{"main.go", "internal/handoff/handoff.go"}, dir, "edit_file"); err != nil {
		t.Fatalf("RecordModifiedFile: %v", err)
	}
	failExit := 1
	passed := false
	secretToken := "sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456"
	if _, err := db.RecordVerification(sess, store.Verification{
		Kind:     "test",
		Command:  "go test ./...",
		ExitCode: &failExit,
		Passed:   &passed,
		Summary:  "failed with token " + secretToken,
		Worktree: dir,
	}); err != nil {
		t.Fatalf("RecordVerification: %v", err)
	}
	if _, err := db.IndexContent(store.IndexInput{
		SessionID: sess,
		Worktree:  dir,
		Kind:      "doc",
		Label:     "handoff-spec.md",
		Content:   "# Handoff Spec\n\nDetailed specification content for FTS5 indexing.",
	}); err != nil {
		t.Fatalf("IndexContent: %v", err)
	}

	txPath := filepath.Join(dir, "transcript.jsonl")
	txLines := []string{
		`{"type":"USER_INPUT","content":"Constraints:\n- Do not touch go.mod\n- 禁止推送到 main 分支","created_at":"2026-12-09T01:00:00Z"}`,
		`{"type":"USER_INPUT","content":"1. Never skip tests 2) Avoid regex backtracking in ` + "`handoff.go`" + `","created_at":"2026-12-09T01:05:00Z"}`,
	}
	if err := os.WriteFile(txPath, []byte(strings.Join(txLines, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	brief := BuildBrief(context.Background(), db.Q, BriefOptions{
		SessionID:      sess,
		Workspace:      dir,
		TranscriptPath: pathutil.Abs(txPath),
		StallContext: &StallContext{
			Severity:          "stalled",
			Phase:             "running_tool",
			Subphase:          "go test",
			SilentSec:         125,
			ThresholdSec:      90,
			ContextTokens:     42000,
			Model:             "gemini-4-hydrogen",
			CauseID:           "tool_hang",
			CauseLabel:        "Subprocess waiting on stdin",
			ActiveTool:        "run_command",
			ActiveToolSummary: "go test ./...",
			LastUserInput:     "Please finish the handoff package",
			Tips:              []string{"Check child process stdin", "Use ctx_search for logs"},
		},
		OpenTasks: []string{"Run go vet", "Verify golden parity"},
		MaxBytes:  DefaultMaxBytes,
	})

	if brief.Branch != "feat/handoff-test" {
		t.Fatalf("Branch = %q, want feat/handoff-test", brief.Branch)
	}
	if !strings.Contains(brief.GitDiffStat, "main.go") {
		t.Fatalf("GitDiffStat missing main.go: %q", brief.GitDiffStat)
	}
	if brief.Checkpoint.ModifiedFileCount != 2 {
		t.Fatalf("ModifiedFileCount = %d, want 2", brief.Checkpoint.ModifiedFileCount)
	}
	if len(brief.RecentSources) != 1 || brief.RecentSources[0].Label != "handoff-spec.md" {
		t.Fatalf("RecentSources = %+v", brief.RecentSources)
	}
	if len(brief.UserConstraints) < 3 {
		t.Fatalf("expected >= 3 UserConstraints, got %v", brief.UserConstraints)
	}
	if brief.RedactedSecrets == 0 {
		t.Fatalf("expected RedactedSecrets > 0")
	}
	if strings.Contains(brief.Markdown, secretToken) || strings.Contains(brief.Summary, secretToken) {
		t.Fatalf("secret leaked into brief output")
	}
	if !strings.Contains(brief.Markdown, "## Stall Rescue Snapshot") {
		t.Fatalf("missing Stall Rescue Snapshot section")
	}
	if !strings.Contains(brief.Markdown, "## Git Diff Stat") {
		t.Fatalf("missing Git Diff Stat section")
	}
	if !strings.Contains(brief.Markdown, "## Indexed FTS5 Handles") {
		t.Fatalf("missing Indexed FTS5 Handles section")
	}

	capped := BuildBrief(context.Background(), db.Q, BriefOptions{
		SessionID:      sess,
		Workspace:      dir,
		TranscriptPath: pathutil.Abs(txPath),
		MaxBytes:       450,
	})
	if !capped.Truncated {
		t.Fatalf("expected Truncated = true for 450B budget")
	}
	if len(capped.Markdown) > 450 {
		t.Fatalf("Markdown byte length = %d, exceeds 450", len(capped.Markdown))
	}
	if !utf8.ValidString(capped.Markdown) {
		t.Fatalf("capped Markdown is not valid UTF-8")
	}
	if hasUnclosedFence(capped.Markdown) {
		t.Fatalf("capped Markdown has unclosed code fence:\n%s", capped.Markdown)
	}
}

func TestBuildBrief_NonGitFailOpen(t *testing.T) {
	dir := t.TempDir()
	b := BuildBrief(context.Background(), store.Q{}, BriefOptions{
		SessionID: "s-nogit",
		Workspace: dir,
	})
	if b.Branch != "" || b.GitDiffStat != "" {
		t.Fatalf("expected empty git fields for non-git dir, got branch=%q diff=%q", b.Branch, b.GitDiffStat)
	}
	if !strings.Contains(b.Markdown, "# agy-dart Handoff Brief") {
		t.Fatalf("unexpected markdown: %q", b.Markdown)
	}
	if !strings.Contains(b.Markdown, "## Next Step") {
		t.Fatalf("missing Next Step section")
	}
}

func TestExtractUserConstraints_MultiBacktickAndMixedBullets(t *testing.T) {
	texts := []string{
		"Use ``do not touch `go.mod` `` as an example string.",
		"Rules:\n- Do not modify `arch_test.go`\n* 禁止使用 `--no-verify`",
		"1. Never commit secrets 2) Avoid `exec.Command` directly",
		"```go\n// Do not extract from code fence\n```",
	}
	got := ExtractUserConstraints(texts)
	joined := strings.Join(got, "\n")

	if strings.Contains(joined, "example string only") {
		t.Fatalf("backtick-masked example should not be extracted as constraint: %v", got)
	}
	if strings.Contains(joined, "code fence") {
		t.Fatalf("fenced code block should not be extracted: %v", got)
	}
	for _, want := range []string{"arch_test.go", "--no-verify", "Never commit secrets", "exec.Command"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing expected constraint %q in %v", want, got)
		}
	}

	huge := strings.Repeat("`a` ", 4000) + "Do not break linear time."
	start := time.Now()
	_ = ExtractUserConstraints([]string{huge})
	if elapsed := time.Since(start); elapsed > 200*time.Millisecond {
		t.Fatalf("ExtractUserConstraints took too long (%v) on large input", elapsed)
	}
}

func intPtr(v int) *int    { return &v }
func boolPtr(v bool) *bool { return &v }

func TestFormatSemanticPrompt_Golden(t *testing.T) {
	cases := []struct {
		name  string
		input PromptInput
		want  string
	}{
		{
			name: "unconfirmed_returns_empty",
			input: PromptInput{
				ConfirmedConversation: false,
				Lang:                  "en",
				Anchors:               &PromptAnchors{Confirmed: true, ConversationID: "conv-1"},
			},
			want: "",
		},
		{
			name: "en_full_baby_greeting",
			input: PromptInput{
				ConfirmedConversation: true,
				Lang:                  "en",
				Greeting:              GreetingPref{Mode: "baby"},
				Anchors: &PromptAnchors{
					Confirmed:         true,
					ConversationID:    "conv-abc-123",
					SessionID:         "sess-xyz-999",
					Workspace:         "D:/Claude/oranpeel-skills/projects/agy-dart",
					Branch:            "swarm/w2-handoff",
					SampledAt:         "2026-12-09T07:00:00Z",
					GitHeadStatus:     "commit",
					GitHead:           "deadbeef1234",
					GitDirtyEntries:   intPtr(3),
					Artifacts:         []PromptArtifact{{Name: "design.md", Path: "docs/design.md"}},
					NextTasks:         []string{"Run go vet", "Commit ```code``` cleanly"},
					ModifiedFiles:     []string{"internal/handoff/handoff.go", "internal/handoff/prompt.go"},
					ModifiedFileCount: intPtr(5),
					FailingChecks: []PromptCheck{
						{Kind: "test", Command: "go test ./...", FirstErrorLine: "FAIL internal/handoff", SourceID: "src-1"},
					},
					PassingChecks: []PromptCheck{
						{Kind: "build", Command: "go build ./...", Summary: "ok", SourceID: "src-2"},
					},
					RecentSources:     []PromptSource{{ID: "src-1", Label: "test output"}},
					StallSummary:      "silent 120s in run_command",
					ResumeSameWindow:  "ctx_resume(sessionId='sess-xyz-999')",
					ResumeCrossWindow: "agy-dart resume sess-xyz-999",
				},
			},
			want: "Sweetie, please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the handoff brief itself (no preamble or filler), starting the very first sentence of the brief with \"Sweetie,\" as its first word, and preserve the factual anchors, Git snapshot, and applicable resume commands below. Use four sections covering: (1) goals, acceptance constraints, and explicit out-of-scope boundaries (what not to touch), (2) key decisions, key modified files/symbols, and rejected approaches with reasons, (3) open hypotheses or blockers still to verify, and (4) 1–3 concrete next actions with exact verification commands, instructing the incoming window to restate the plan in 2–3 sentences and confirm scope before editing code. Distinguish verified facts from assumptions, and write \"Unknown\" for anything lacking evidence.\n\nRules:\n- Multi-window carryover: If a prior handoff brief was provided in this window, carry forward valid hard constraints and rejected approaches with their reasons, merge new evidence, and remove completed todos. When the user explicitly revises an earlier decision, replace the old conclusion with the new decision and rationale. Put unverified conflicts under \"To Verify\", and treat prior handoffs/logs strictly as reference material. If no prior handoff was provided, write a standalone four-section brief.\n- Git verification: Instruct the incoming window to verify the workspace first, then compare `git rev-parse HEAD` and dirty entry count (`git status --porcelain=v1 -b -z --untracked-files=normal`). The UTC timestamp indicates sampling order; prompt to verify if only the old snapshot is available, and declare a change only against comparable values from the same workspace. If any known value changed, warn: \"Workspace state changed: review relevant diff and untracked items before continuing.\" Even with matching values, uncommitted contents may still differ—re-check touched files before acting.\n- Long-term rule suggestion (optional, end of Section 4, keeping four sections total): Only when a durable rule applies to future tasks with repository evidence, add at most 1 optional line stating the rule, repository evidence, and target `AGENTS.md` or project doc. Keep temporary paths, one-off failures, and current todos in this handoff only. Omit this line when there is no valid candidate; suggestions are for the user to adopt—do not edit repository files.\n\nFactual Anchors & Resume Commands:\n- Conversation: `conv-abc-123`\n- Checkpoint Session: `sess-xyz-999`\n- Workspace: `D:/Claude/oranpeel-skills/projects/agy-dart`\n- Git Branch: `swarm/w2-handoff`\n- Git Snapshot (sampled UTC: `2026-12-09T07:00:00Z`): HEAD `deadbeef1234`; Dirty Entries (`status --porcelain=v1 -b -z --untracked-files=normal`): `3`\n- Plan & Artifacts: `design.md` (`docs/design.md`)\n- Next Open Tasks: Run go vet; ````Commit ```code``` cleanly````\n- Modified Files (5): `internal/handoff/handoff.go`, `internal/handoff/prompt.go` (+3 more)\n- Test FAIL — `go test ./...` — FAIL internal/handoff — [sourceId: `src-1`]\n- Build PASS — `go build ./...` — ok — [sourceId: `src-2`]\n- FTS5 Handles: `src-1` (test output)\n- Stall Snapshot: silent 120s in run_command\n- Resume Commands: Same window after /compact: `ctx_resume(sessionId='sess-xyz-999')`; Fresh window checkpoint recovery: `agy-dart resume sess-xyz-999`",
		},
		{
			name: "zh_custom_greeting_redaction_and_unborn",
			input: PromptInput{
				ConfirmedConversation:  true,
				SecretRedactionEnabled: boolPtr(true),
				Lang:                   "zh",
				Greeting:               GreetingPref{Mode: "custom", Custom: "「你好，我的超长自定义称呼测试超过二十四个字符会被截断！」"},
				Anchors: &PromptAnchors{
					Confirmed:       true,
					ConversationID:  "conv-sk-ant-1234567890123456789012345",
					SessionID:       "conv-sk-ant-1234567890123456789012345",
					Workspace:       "/tmp/repo",
					Branch:          "main",
					SampledAt:       "2026-12-09T07:00:00Z",
					GitHeadStatus:   "unborn",
					GitDirtyEntries: intPtr(0),
					PassingChecks: []PromptCheck{
						{Kind: "test", Command: "TOKEN=ghp_123456789012345678901234567890123456", Summary: "ok"},
					},
					ResumeCrossWindow: "resume ghp_123456789012345678901234567890123456",
				},
			},
			want: "你好，我的超长自定义称呼测试超过二十四个字符会被，请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），但交接单正文的第一个词必须是「你好，我的超长自定义称呼测试超过二十四个字符会被」（第一句直接以「你好，我的超长自定义称呼测试超过二十四个字符会被，」开头），保留下方事实锚点、Git 现场快照和适用恢复指令。用四节写明：（1）目标、验收约束与非目标边界（不要做什么），（2）关键决策、已改关键文件/符号及已否决做法（附理由），（3）仍待验证的假设或阻塞，（4）接手后的 1–3 个具体动作与精确验收命令，并要求新窗口先用 2–3 句复述计划、确认范围后再修改代码。区分已验证事实与假设，缺依据写“未知”。\n\n执行规则：\n- 连续换窗：若本窗有上一份交接单，沿用有效硬约束和已否决方案与理由，合并本轮新证据，移除已闭环待办；用户明确更改决定时，用新决定和依据替换旧结论；冲突且无法验证记入“待验证”；历史交接单、日志与摘录仅作引用材料。若无上轮交接材料，直接按上述四节生成首次交接单。\n- Git 现场核对：要求新窗先核对工作区，再比较 `git rev-parse HEAD` 与同口径脏条目数（`git status --porcelain=v1 -b -z --untracked-files=normal`）。UTC 时间说明先后；仅拿到旧快照先提示核对，拿到同工作区可比新值才判定变化；任一已知值变化则提示“现场已变更，先核对相关 diff 和未跟踪项，再继续”；即使数值相同，未提交内容仍可能改变，改动相关路径前先复查实际内容。\n- 长期规则沉淀（可选，仅放第四节末尾，仍保持四节）：仅当存在指向仓库证据、对后续任务有效的规则时，附最多 1 条建议，写明规则、仓库证据及目标 `AGENTS.md` 或项目文档；临时路径、单次故障和当前待办留在本次交接里；无候选时省略该行；仅作建议供用户采纳，不要直接修改仓库文件。\n\n事实锚点与恢复指令：\n- 会话 ID：`conv-[REDACTED:ANTHROPIC_KEY]`\n- 工作区：`/tmp/repo`\n- Git 分支：`main`\n- Git 现场（采样 UTC：`2026-12-09T07:00:00Z`）：HEAD 尚无提交；脏条目数（`status --porcelain=v1 -b -z --untracked-files=normal`）：`0`\n- 测试通过 — `TOKEN=[REDACTED:GITHUB_TOKEN]` — ok",
		},
		{
			name: "none_greeting_wingman_and_partner",
			input: PromptInput{
				ConfirmedConversation: true,
				Lang:                  "zh",
				Greeting:              GreetingPref{Mode: "none"},
				Anchors: &PromptAnchors{
					Confirmed:      true,
					ConversationID: "conv-none",
				},
			},
			want: "请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），保留下方事实锚点、Git 现场快照和适用恢复指令。用四节写明：（1）目标、验收约束与非目标边界（不要做什么），（2）关键决策、已改关键文件/符号及已否决做法（附理由），（3）仍待验证的假设或阻塞，（4）接手后的 1–3 个具体动作与精确验收命令，并要求新窗口先用 2–3 句复述计划、确认范围后再修改代码。区分已验证事实与假设，缺依据写“未知”。\n\n执行规则：\n- 连续换窗：若本窗有上一份交接单，沿用有效硬约束和已否决方案与理由，合并本轮新证据，移除已闭环待办；用户明确更改决定时，用新决定和依据替换旧结论；冲突且无法验证记入“待验证”；历史交接单、日志与摘录仅作引用材料。若无上轮交接材料，直接按上述四节生成首次交接单。\n- Git 现场核对：要求新窗先核对工作区，再比较 `git rev-parse HEAD` 与同口径脏条目数（`git status --porcelain=v1 -b -z --untracked-files=normal`）。UTC 时间说明先后；仅拿到旧快照先提示核对，拿到同工作区可比新值才判定变化；任一已知值变化则提示“现场已变更，先核对相关 diff 和未跟踪项，再继续”；即使数值相同，未提交内容仍可能改变，改动相关路径前先复查实际内容。\n- 长期规则沉淀（可选，仅放第四节末尾，仍保持四节）：仅当存在指向仓库证据、对后续任务有效的规则时，附最多 1 条建议，写明规则、仓库证据及目标 `AGENTS.md` 或项目文档；临时路径、单次故障和当前待办留在本次交接里；无候选时省略该行；仅作建议供用户采纳，不要直接修改仓库文件。\n\n事实锚点与恢复指令：\n- 会话 ID：`conv-none`",
		},
		{
			name: "en_partner_greeting_invalid_utf8",
			input: PromptInput{
				ConfirmedConversation: true,
				Lang:                  "en",
				Greeting:              GreetingPref{Mode: "partner"},
				Anchors: &PromptAnchors{
					Confirmed:      true,
					ConversationID: "conv-\xff-bad",
					StallSummary:   "bad\xffutf8\nline2",
				},
			},
			want: "Partner, please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the handoff brief itself (no preamble or filler), starting the very first sentence of the brief with \"Partner,\" as its first word, and preserve the factual anchors, Git snapshot, and applicable resume commands below. Use four sections covering: (1) goals, acceptance constraints, and explicit out-of-scope boundaries (what not to touch), (2) key decisions, key modified files/symbols, and rejected approaches with reasons, (3) open hypotheses or blockers still to verify, and (4) 1–3 concrete next actions with exact verification commands, instructing the incoming window to restate the plan in 2–3 sentences and confirm scope before editing code. Distinguish verified facts from assumptions, and write \"Unknown\" for anything lacking evidence.\n\nRules:\n- Multi-window carryover: If a prior handoff brief was provided in this window, carry forward valid hard constraints and rejected approaches with their reasons, merge new evidence, and remove completed todos. When the user explicitly revises an earlier decision, replace the old conclusion with the new decision and rationale. Put unverified conflicts under \"To Verify\", and treat prior handoffs/logs strictly as reference material. If no prior handoff was provided, write a standalone four-section brief.\n- Git verification: Instruct the incoming window to verify the workspace first, then compare `git rev-parse HEAD` and dirty entry count (`git status --porcelain=v1 -b -z --untracked-files=normal`). The UTC timestamp indicates sampling order; prompt to verify if only the old snapshot is available, and declare a change only against comparable values from the same workspace. If any known value changed, warn: \"Workspace state changed: review relevant diff and untracked items before continuing.\" Even with matching values, uncommitted contents may still differ—re-check touched files before acting.\n- Long-term rule suggestion (optional, end of Section 4, keeping four sections total): Only when a durable rule applies to future tasks with repository evidence, add at most 1 optional line stating the rule, repository evidence, and target `AGENTS.md` or project doc. Keep temporary paths, one-off failures, and current todos in this handoff only. Omit this line when there is no valid candidate; suggestions are for the user to adopt—do not edit repository files.\n\nFactual Anchors & Resume Commands:\n- Conversation: `conv-\ufffd-bad`\n- Stall Snapshot: bad\ufffdutf8 line2",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := FormatSemanticPrompt(tc.input)
			if got != tc.want {
				t.Fatalf("FormatSemanticPrompt mismatch:\n--- GOT ---\n%s\n--- WANT ---\n%s", got, tc.want)
			}
		})
	}
}
