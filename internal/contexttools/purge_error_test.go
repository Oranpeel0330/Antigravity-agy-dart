package contexttools

import (
	"strings"
	"testing"

	"agy-dart/internal/stablejson"
	"agy-dart/internal/utf8cap"
)

func TestShedReplyPreservesIsErrorWithMaintainError(t *testing.T) {
	reply := newShedReply(stablejson.Ordered{
		{Key: "ok", Value: false},
		{Key: "purged", Value: "stale"},
		{Key: "deletedRows", Value: 0},
		{Key: "vacuumed", Value: false},
		{Key: "checkpointStatus", Value: ""},
		{Key: "maintainError", Value: "vacuum failed"},
	})
	reply.isError = true
	payload := reply.Fit(utf8cap.Budget(utf8cap.MaxWireBytes))
	if !payload.IsError {
		t.Fatalf("expected IsError=true, got false (text=%s)", payload.Text)
	}
	if !strings.Contains(payload.Text, `"ok":false`) || !strings.Contains(payload.Text, `"maintainError":"vacuum failed"`) {
		t.Fatalf("expected ok:false and maintainError preserved, got: %s", payload.Text)
	}
}
