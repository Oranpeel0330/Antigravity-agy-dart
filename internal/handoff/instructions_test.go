package handoff

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"agy-dart/internal/transcript"
)

func TestIndependentRestrictionsSurviveFileUpdates(t *testing.T) {
	for _, tc := range []struct {
		before, update, keep string
	}{
		{"禁止修改 a.ts，禁止推送。", "现在可以修改 a.ts", "禁止推送"},
		{"禁止修改 a.ts。禁止推送。", "现在可以修改 a.ts", "禁止推送"},
		{"禁止推送，禁止修改 a.ts。", "现在可以修改 a.ts", "禁止推送"},
		{"禁止修改 a.ts，禁止部署。", "现在可以修改 a.ts", "禁止部署"},
		{"禁止修改 a.ts，未经确认不得发布。", "现在可以修改 a.ts", "未经确认不得发布"},
		{"禁止修改 a.ts，b.ts，禁止推送。", "现在可以修改 a.ts", "禁止修改 b.ts"},
		{"禁止读取 a.ts，禁止重试或执行其他命令。", "允许读取 a.ts", "禁止重试或执行其他命令"},
		{`Do not edit "docs/a,b.ts", and do not push.`, `You may edit "docs/a,b.ts"`, "do not push"},
	} {
		for _, detail := range []bool{false, true} {
			res := ExtractUserConstraintsWithMeta([]string{tc.before, tc.update}, detail)
			got := strings.Join(res.Rules, "\n")
			if res.Incomplete || !strings.Contains(got, tc.keep) || !strings.Contains(got, tc.update) ||
				strings.Contains(got, "禁止修改 a.ts") || strings.Contains(got, "禁止读取 a.ts") || strings.Contains(got, "Do not edit") {
				t.Errorf("%q (detail=%t): %+v", tc.before, detail, res)
			}
		}
	}
}

func TestCommaDoesNotDetachGrantFromQualifier(t *testing.T) {
	const ban = "禁止修改 a.ts"
	for _, text := range []string{"可以修改 a.ts，但务必先征得我的同意", "You may edit a.ts, but not until tests pass"} {
		res := ExtractUserConstraintsWithMeta([]string{ban, text}, true)
		got := strings.Join(res.Rules, "\n")
		if !res.Incomplete || res.HasUserDecision || !strings.Contains(got, ban) || !strings.Contains(got, text) {
			t.Errorf("expected evidence without a new grant for %q: %+v", text, res)
		}
	}
	res := ExtractUserConstraintsWithMeta([]string{
		"允许修改 b.ts", "禁止修改 a.ts，等我确认后再修改 b.ts", "现在可以修改 a.ts",
	}, true)
	if !reflect.DeepEqual(res.Rules, []string{"现在可以修改 a.ts", "等我确认后再修改 b.ts"}) {
		t.Errorf("file update dropped a different file's approval requirement: %+v", res)
	}
}

func TestAppendScopeTargetPositionAndEvidence(t *testing.T) {
	const ban = "禁止修改 record.txt"
	const suffix = "末尾追加一行「海棠，禁止推送  🌸」，保留首行"
	for _, text := range []string{"只允许在 record.txt " + suffix, "对 record.txt 只允许在" + suffix} {
		d, ok := ClassifyRecoveryInstruction(text)
		if !ok || !d.Append || !d.Exclusive || d.Uncertain || d.File != "record.txt" || d.Kind != transcript.InstructionScope {
			t.Errorf("scope %q: %+v, ok=%t", text, d, ok)
		}
		got := ExtractUserConstraintsWithMeta([]string{ban, text}, true)
		if got.Incomplete || !reflect.DeepEqual(got.Rules, []string{text}) {
			t.Errorf("expected the entire bounded instruction: %+v", got)
		}
		for _, noise := range []string{"示例：" + text, text + "？", "如果审批通过：\n" + text} {
			if res := ExtractUserConstraintsWithMeta([]string{ban, noise}, true); !reflect.DeepEqual(res.Rules, []string{ban}) {
				t.Errorf("unexpected permission from %q: %+v", noise, res)
			}
		}
		stopped := ExtractUserConstraintsWithMeta([]string{"允许读取 record.txt", text, "请勿再追加"}, false)
		if !reflect.DeepEqual(stopped.Rules, []string{"请勿再追加", "允许读取 record.txt"}) {
			t.Errorf("append withdrawal: %+v", stopped)
		}
	}
	for _, ambiguous := range []string{
		"对 record.txt 只允许在 other.txt " + suffix,
		"对 record.txt 和 other.txt 只允许在" + suffix,
		"对 record.txt 只允许在末尾追加一行「海棠」，保留首行，禁止推送",
	} {
		res := ExtractUserConstraintsWithMeta([]string{ban, ambiguous}, true)
		got := strings.Join(res.Rules, "\n")
		if !res.Incomplete || res.HasUserDecision || !strings.Contains(got, ban) || !strings.Contains(got, ambiguous) {
			t.Errorf("unclear scope needs evidence, not permission: %+v", res)
		}
		withRead := ExtractUserConstraintsWithMeta([]string{"允许读取 guide.md", ambiguous}, true)
		if !strings.Contains(strings.Join(withRead.Rules, "\n"), "允许读取 guide.md") {
			t.Errorf("unrelated read permission lost: %+v", withRead)
		}
	}
}

func TestSpokenCorrectionsAndSuperseding(t *testing.T) {
	texts := []string{
		"允许修改 src/old.go",
		"宝宝，代码先别改了，只允许改 src/only.go",
		"之前谈过的版本是否允许发布",
	}
	res := ExtractUserConstraintsWithMeta(texts, false)
	joined := strings.Join(res.Rules, "\n")
	if strings.Contains(joined, "src/old.go") {
		t.Fatalf("stale grant src/old.go should be superseded, got %v", res.Rules)
	}
	if !strings.Contains(joined, "src/only.go") {
		t.Fatalf("expected exclusive scope src/only.go preserved, got %v", res.Rules)
	}
	if strings.Contains(joined, "是否允许发布") {
		t.Fatalf("prior approval question must not pollute constraints, got %v", res.Rules)
	}

	// Spoken withdrawal revokes embedded grant without replaying it
	d, ok := ClassifyRecoveryInstruction("刚才说的允许改 src/foo.go 那句话不算数了")
	if !ok || d.Kind != transcript.InstructionRevocation || d.File != "src/foo.go" {
		t.Fatalf("expected revocation for src/foo.go, got ok=%v %+v", ok, d)
	}

	// Ambiguous withdrawal marks incomplete + unverified authority
	res2 := ExtractUserConstraintsWithMeta([]string{
		"允许修改 src/a.go",
		"这个文件别动了",
	}, false)
	if !res2.Incomplete || !res2.AuthorityUnverified {
		t.Fatalf("expected ambiguous withdrawal to mark incomplete+unverified, got %+v", res2)
	}
}

func TestReadTaskMdPartialFencesAndContinuations(t *testing.T) {
	p := filepath.Join(t.TempDir(), "task.md")
	content := strings.Join([]string{
		"- [x] Done item",
		"- [ ] First open task",
		"  with indented qualification",
		"```md",
		"- [ ] Fenced example must be ignored",
		"```",
		"- [ ] Second open task",
		"- [ ] Third open task",
	}, "\n")
	if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	got := ReadTaskMdPartial(p, 2)
	if len(got.Tasks) != 2 || !got.OpenTasksOmitted {
		t.Fatalf("expected 2 tasks + OpenTasksOmitted, got %+v", got)
	}
	if !strings.Contains(got.Tasks[0], "with indented qualification") {
		t.Fatalf("expected indented continuation merged, got %q", got.Tasks[0])
	}
	for _, task := range got.Tasks {
		if strings.Contains(task, "Fenced example") {
			t.Fatalf("fenced task leaked: %q", task)
		}
	}
}

func TestInstructionSourcePreviewWindowAndCrossChunkMatch(t *testing.T) {
	longRule := strings.Repeat("a", 1195) + "CROSS_BOUNDARY_NEEDLE" + strings.Repeat("b", 100)
	rules := []string{"Do not push main", "Only edit docs/a.md", longRule, "Fourth extra rule"}
	src := BuildInstructionSource("conv-1", "/repo", rules, false)
	if !strings.HasPrefix(src.SourceID, "user-instructions:") {
		t.Fatalf("bad sourceID: %q", src.SourceID)
	}
	preview, omitted := BuildInstructionPreview(rules, nil)
	if !omitted || len(preview) == 0 || len(preview) > 3 {
		t.Fatalf("unexpected preview=%v omitted=%v", preview, omitted)
	}
	win, ok := InstructionWindow(src, 0, 1)
	if !ok || win.Kind != "user_instructions" || len(win.Chunks) == 0 {
		t.Fatalf("unexpected window: ok=%v %+v", ok, win)
	}
	hits := MatchInstructionSource(src, []string{"CROSS_BOUNDARY_NEEDLE"}, 5)
	if len(hits) == 0 {
		t.Fatal("expected cross-chunk match for CROSS_BOUNDARY_NEEDLE")
	}
}

func TestInstructions47f05d7Parity(t *testing.T) {
	// 1. Retrospective example labels (ZH inline, EN inline, cross-turn).
	zhInline := ExtractUserConstraintsWithMeta([]string{"允许修改 b.ts。上句话仅为示例：不要执行。"}, false)
	if len(zhInline.Rules) != 0 {
		t.Fatalf("expected ZH retrospective example to drop preceding sentence, got %+v", zhInline.Rules)
	}
	enInline := ExtractUserConstraintsWithMeta([]string{"You may edit b.ts. The preceding sentence is just an example."}, false)
	if len(enInline.Rules) != 0 {
		t.Fatalf("expected EN retrospective example to drop preceding sentence, got %+v", enInline.Rules)
	}
	crossTurn := ExtractUserConstraintsWithMeta([]string{
		"禁止修改 b.ts",
		"允许修改 c.ts。允许修改 b.ts",
		"上句话仅为示例：不要执行。",
	}, false)
	if !reflect.DeepEqual(crossTurn.Rules, []string{"允许修改 c.ts", "禁止修改 b.ts"}) {
		t.Fatalf("unexpected cross-turn retrospective example result: %+v", crossTurn.Rules)
	}
	zhSameTurnAfterPriorTurn := ExtractUserConstraintsWithMeta([]string{
		"禁止修改 b.ts",
		"允许修改 b.ts。上句话仅为示例：不要执行。",
	}, false)
	if !reflect.DeepEqual(zhSameTurnAfterPriorTurn.Rules, []string{"禁止修改 b.ts"}) {
		t.Fatalf("expected ZH same-turn example to preserve prior turn ban and drop inline grant, got %+v", zhSameTurnAfterPriorTurn.Rules)
	}
	enSameTurnAfterPriorTurn := ExtractUserConstraintsWithMeta([]string{
		"do not edit b.ts",
		"You may edit b.ts. The preceding sentence is just an example.",
	}, false)
	if !reflect.DeepEqual(enSameTurnAfterPriorTurn.Rules, []string{"do not edit b.ts"}) {
		t.Fatalf("expected EN same-turn example to preserve prior turn ban and drop inline grant, got %+v", enSameTurnAfterPriorTurn.Rules)
	}

	// 2. Blank-separated numbered examples stay ignored.
	blankNum := ExtractUserConstraintsWithMeta([]string{
		"禁止修改 c.ts\n以下是错误示例：\n1. 可以修改 b.ts\n\n2. 可以修改 a.ts",
	}, false)
	if !reflect.DeepEqual(blankNum.Rules, []string{"禁止修改 c.ts"}) {
		t.Fatalf("expected blank-separated numbered examples to be ignored, got %+v", blankNum.Rules)
	}

	// 3. Inline comma example keeps preceding ban and ignores trailing example.
	inlineComma := ExtractUserConstraintsWithMeta([]string{
		"禁止修改 b.ts，以下是示例：可以修改 b.ts。",
	}, false)
	if !reflect.DeepEqual(inlineComma.Rules, []string{"禁止修改 b.ts"}) {
		t.Fatalf("expected inline comma example to keep ban, got %+v", inlineComma.Rules)
	}

	// 4. Separate-turn approval holds bar prior approvals.
	holdRelease := ExtractUserConstraintsWithMeta([]string{
		"我批准发布版本 1.2",
		"发布须等我确认",
	}, false)
	if !reflect.DeepEqual(holdRelease.Rules, []string{"发布须等我确认"}) {
		t.Fatalf("expected release hold to bar prior approval, got %+v", holdRelease.Rules)
	}
	holdFile := ExtractUserConstraintsWithMeta([]string{
		"允许修改 b.ts",
		"b.ts 要等我确认后才能开始",
	}, false)
	if !reflect.DeepEqual(holdFile.Rules, []string{"b.ts 要等我确认后才能开始"}) {
		t.Fatalf("expected file hold to drop bare grant, got %+v", holdFile.Rules)
	}

	// 5. Compound comma sentence release/action cancellation.
	compoundCancel := ExtractUserConstraintsWithMeta([]string{
		"我批准发布版本 1.2",
		"禁止修改 a.ts 和 b.ts，同时不要发布版本 1.2。",
	}, false)
	joined := strings.Join(compoundCancel.Rules, " | ")
	if !strings.Contains(joined, "不要发布版本 1.2") || !strings.Contains(joined, "禁止修改 a.ts") || strings.Contains(joined, "我批准发布版本 1.2") {
		t.Fatalf("expected compound comma cancellation to keep ban & release stop and drop approval, got %+v", compoundCancel.Rules)
	}

	// 6. Exclusive scope member shrinking & reaffirmation.
	shrunk := ExtractUserConstraintsWithMeta([]string{
		"仅允许修改 a.ts 和 b.ts",
		"撤销对 b.ts 的修改权限",
	}, false)
	shrunkJoined := strings.Join(shrunk.Rules, " | ")
	if !strings.Contains(shrunkJoined, "仅允许修改 a.ts") || strings.Contains(shrunkJoined, "仅允许修改 a.ts 和 b.ts") {
		t.Fatalf("expected exclusive scope to shrink to a.ts, got %+v", shrunk.Rules)
	}
	reaffirmed := ExtractUserConstraintsWithMeta([]string{
		"仅允许修改 a.ts 和 b.ts。",
		"现在允许修改 b.ts。",
	}, false)
	reaffirmedJoined := strings.Join(reaffirmed.Rules, " | ")
	if !strings.Contains(reaffirmedJoined, "仅允许修改 a.ts 和 b.ts") {
		t.Fatalf("expected exclusive scope to be preserved on member reaffirmation, got %+v", reaffirmed.Rules)
	}
}

func TestReadTaskMdPartialRedactsBefore64KiBTruncate(t *testing.T) {
	secret := "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF"
	const maxSample = 64 * 1024
	filler := "- [x] " + strings.Repeat("p", maxSample-40) + "\n"
	content := filler + "- [ ] token=" + secret + " trailing\n"

	taskPath := filepath.Join(t.TempDir(), "task.md")
	if err := os.WriteFile(taskPath, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}

	res := ReadTaskMdPartial(taskPath, 5)
	joined := strings.Join(res.Tasks, "\n")
	if strings.Contains(joined, "sk-ant-api03-") {
		t.Fatalf("secret straddling 64 KiB sample boundary leaked: %q", joined)
	}
	if !res.Partial {
		t.Fatalf("expected Partial=true for file > 64 KiB")
	}

	pemFiller := "- [x] " + strings.Repeat("q", maxSample-50) + "\n"
	pemContent := pemFiller + "- [ ] key:\n  -----BEGIN RSA PRIVATE KEY-----\n  MIIEowIBAAKCAQEA0123456789\n  -----END RSA PRIVATE KEY-----\n"
	pemPath := filepath.Join(t.TempDir(), "task_pem.md")
	if err := os.WriteFile(pemPath, []byte(pemContent), 0o644); err != nil {
		t.Fatal(err)
	}
	pemRes := ReadTaskMdPartial(pemPath, 5)
	pemJoined := strings.Join(pemRes.Tasks, "\n")
	if strings.Contains(pemJoined, "BEGIN RSA PRIVATE KEY") || strings.Contains(pemJoined, "MIIEowIBAAKCAQEA") {
		t.Fatalf("PEM block straddling 64 KiB sample boundary leaked: %q", pemJoined)
	}

	const redactionMargin = 16 * 1024
	largeTail := "- [ ] past_80k_marker_should_be_ignored\n" + strings.Repeat("z", 1024*1024)
	largeContent := filler + "- [ ] token=" + secret + " trailing\n" + strings.Repeat("m", redactionMargin) + "\n" + largeTail
	largePath := filepath.Join(t.TempDir(), "task_large.md")
	if err := os.WriteFile(largePath, []byte(largeContent), 0o644); err != nil {
		t.Fatal(err)
	}
	largeRes := ReadTaskMdPartial(largePath, 5)
	if !largeRes.Partial {
		t.Fatalf("expected Partial=true for >1 MB file")
	}
	largeJoined := strings.Join(largeRes.Tasks, "\n")
	if strings.Contains(largeJoined, "sk-ant-api03-") {
		t.Fatalf("secret straddling 64 KiB boundary in >1 MB file leaked: %q", largeJoined)
	}
	if strings.Contains(largeJoined, "past_80k_marker_should_be_ignored") {
		t.Fatalf("content past 80 KiB was not ignored: %q", largeJoined)
	}
}
