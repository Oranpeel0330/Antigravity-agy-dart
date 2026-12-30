package fasttools

import (
	"context"

	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/sandbox"
	"agy-dart/internal/utf8cap"
)

var (
	PrepareCheckOutputForTest              = prepareCheckOutput
	ArchiveOverflowToStoreWithModeForTest  = archiveOverflowToStoreWithMode
	AppendArchiveFooterWithinBudgetForTest = appendArchiveFooterWithinBudget
)

const OverflowArchiveReserveForTest = overflowArchiveReserve

func FitPartialVerifyResponseForTest(
	ctx context.Context,
	d Deps,
	root pathutil.ConfirmedRoot,
	sessID identity.SessionID,
	receiptText string,
	out sandbox.Output,
	bodyText string,
	budget utf8cap.Budget,
) string {
	_, archiveCombined, partial, _ := prepareCheckOutput(out, "")
	vo := &applyEditsVerifyOutput{
		section:        bodyText,
		fullArchive:    archiveCombined,
		rawCombined:    archiveCombined,
		truncated:      partial,
		partialArchive: partial,
	}
	return fitApplyEditsResponse(ctx, d, root, sessID, []string{receiptText, bodyText}, vo, nil, budget, true)
}
