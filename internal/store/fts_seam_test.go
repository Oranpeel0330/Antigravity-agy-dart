package store

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
)

func TestWordSafeCutAndSplitWordSeamSearch(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "seam.db")
	db, err := Open(pathutil.Abs(dbPath), CreateIfMissing, ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	// Construct an oversized single line (> MaxChunkBytes) where a dense token or
	// CJK 2-char phrase crosses the chunk seam.
	densePrefix := strings.Repeat("A", MaxChunkBytes-3)
	content := densePrefix + "SEAMWORDXYZ" + strings.Repeat("B", 200)
	sess := identity.SessionID("conv-seam")
	var srcID string
	err = db.Update(context.Background(), func(tx *Tx) error {
		ref, iErr := tx.IndexContent(IndexInput{
			SessionID: sess,
			Worktree:  "/repo",
			Kind:      "execution",
			Label:     "seam-test",
			Content:   content,
		})
		srcID = ref.SourceID
		return iErr
	})
	if err != nil {
		t.Fatal(err)
	}
	res, err := db.Search(SearchQuery{
		Queries:   []string{"SEAMWORDXYZ"},
		SourceID:  srcID,
		SessionID: sess,
		Limit:     5,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Hits) == 0 {
		t.Fatalf("expected splitWordHits to find SEAMWORDXYZ across chunk seam")
	}

	// Verify CJK 2-char term split across oversized line seam is found.
	cjkPrefix := strings.Repeat("x", MaxChunkBytes-3)
	cjkContent := cjkPrefix + "安全边界" + strings.Repeat("y", 100)
	var cjkSrc string
	err = db.Update(context.Background(), func(tx *Tx) error {
		ref, iErr := tx.IndexContent(IndexInput{
			SessionID: sess,
			Worktree:  "/repo",
			Kind:      "execution",
			Label:     "cjk-seam",
			Content:   cjkContent,
		})
		cjkSrc = ref.SourceID
		return iErr
	})
	if err != nil {
		t.Fatal(err)
	}
	cjkRes, err := db.Search(SearchQuery{
		Queries:   []string{"安全"},
		SourceID:  cjkSrc,
		SessionID: sess,
		Limit:     5,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(cjkRes.Hits) == 0 {
		t.Fatalf("expected CJK seam search to find '安全'")
	}
}

func TestPruneExecutionSnapshotsCapsAtKeep(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "snap.db")
	db, err := Open(pathutil.Abs(dbPath), CreateIfMissing, ServerProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	sess := identity.SessionID("conv-snap")
	for i := 0; i < 6; i++ {
		err = db.Update(context.Background(), func(tx *Tx) error {
			_, iErr := tx.IndexContent(IndexInput{
				SessionID: sess,
				Kind:      "execution-snapshot",
				Label:     "snap",
				Content:   strings.Repeat("line\n", 10) + string(rune('a'+i)),
			})
			return iErr
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	pruned, err := db.PruneExecutionSnapshots(context.Background(), 3)
	if err != nil || pruned != 3 {
		t.Fatalf("expected 3 pruned snapshots, got pruned=%d err=%v", pruned, err)
	}
}
