package handoff

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/transcript"
)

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
