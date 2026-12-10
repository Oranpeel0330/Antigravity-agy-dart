package fasttools

import (
	"context"
	"fmt"
	"strings"

	"agy-dart/internal/filters"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/sandbox"
	"agy-dart/internal/security"
	"agy-dart/internal/store"
	"agy-dart/internal/utf8cap"
)

func combineCheckFullOutput(o sandbox.Output) string {
	outFull := strings.TrimRight(strings.ReplaceAll(o.Stdout, "\r\n", "\n"), "\n")
	if o.StdoutTail != "" {
		tail := strings.TrimRight(strings.ReplaceAll(o.StdoutTail, "\r\n", "\n"), "\n")
		outFull = outFull + "\n... [middle omitted] ...\n" + tail
	}
	errFull := strings.TrimRight(strings.ReplaceAll(o.Stderr, "\r\n", "\n"), "\n")
	if o.StderrTail != "" {
		tail := strings.TrimRight(strings.ReplaceAll(o.StderrTail, "\r\n", "\n"), "\n")
		errFull = errFull + "\n... [middle omitted] ...\n" + tail
	}
	if outFull == "" {
		return errFull
	}
	if errFull == "" {
		return outFull
	}
	return outFull + "\n" + errFull
}

const overflowArchiveReserve = 96

func archiveOverflowToStore(
	ctx context.Context,
	d Deps,
	root pathutil.ConfirmedRoot,
	sessID identity.SessionID,
	label string,
	rawContent string,
) (footer string, ok bool) {
	if d.Store == nil || strings.TrimSpace(rawContent) == "" {
		return "", false
	}
	db, err := d.Store()
	if err != nil || db == nil {
		return "", false
	}
	cleaned := filters.StripANSIAndProgress(rawContent)
	if strings.TrimSpace(cleaned) == "" {
		return "", false
	}
	redacted, _ := security.Redact(cleaned)
	if strings.TrimSpace(redacted) == "" {
		return "", false
	}

	var ref store.SourceRef
	err = db.Update(ctx, func(tx *store.Tx) error {
		var idxErr error
		ref, idxErr = tx.IndexContent(store.IndexInput{
			SessionID: sessID,
			Worktree:  string(root.Real()),
			Kind:      "tool_output",
			Label:     label,
			Content:   redacted,
			Dedup:     true,
		})
		return idxErr
	})
	if err != nil || ref.SourceID == "" {
		return "", false
	}
	return fmt.Sprintf("\n... [full output archived: ctx_search(sourceId: %q)]", ref.SourceID), true
}

func appendArchiveFooterWithinBudget(text, footer string, limit int) string {
	if footer == "" {
		return text
	}
	if limit <= 0 {
		return text + footer
	}
	footerCost := utf8cap.EscapedLen(footer)
	if footerCost >= limit {
		return utf8cap.TruncateEscaped(text, utf8cap.Budget(limit))
	}
	allowedBody := limit - footerCost
	if utf8cap.EscapedLen(text) > allowedBody {
		text = utf8cap.TruncateEscaped(text, utf8cap.Budget(allowedBody))
	}
	return text + footer
}
