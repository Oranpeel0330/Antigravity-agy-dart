package lease

import (
	"reflect"
	"testing"
)

func TestLateBackgroundPostAfterStop(t *testing.T) {
	bg := ClassifyTool("run_command", ToolArgs{"CommandLine": "dev", "WaitMsBeforeAsync": 500})
	sync := ClassifyTool("run_command", ToolArgs{"CommandLine": "test", "WaitMsBeforeAsync": 10000})
	old, _ := Transition(Lease{}, PreToolUse{Allowed: true, ToolCallID: "old-bg", Tool: bg}, 1000)
	stopped, _ := Transition(old, Stop{Reason: "end_turn"}, 2000)
	for _, tc := range []struct {
		id    string
		tool  ToolClass
		phase Phase
	}{
		{"", ToolClass{}, Idle},
		{"new-sync", sync, ToolRunning},
		{"new-bg", bg, SubagentBG},
	} {
		t.Run(tc.phase.String(), func(t *testing.T) {
			l := stopped
			if tc.id != "" {
				l, _ = Transition(l, PreToolUse{Allowed: true, ToolCallID: tc.id, Tool: tc.tool}, 3000)
			}
			if l.Phase != tc.phase || l.ActiveToolCallID != tc.id {
				t.Fatalf("unexpected initial lease: %+v", l)
			}
			// A receipt can omit the original arguments, including the async flag.
			for _, tool := range []ToolClass{bg, ClassifyTool("run_command", nil)} {
				next, changed := Transition(l, PostToolUse{ToolCallID: "old-bg", Tool: tool}, 4000)
				if changed || !reflect.DeepEqual(next, l) {
					t.Fatalf("late %s callback changed %s/%q to %s/%q", tool.Kind, l.Phase, l.ActiveToolCallID, next.Phase, next.ActiveToolCallID)
				}
			}
			if tc.id != "" {
				next, changed := Transition(l, PostToolUse{ToolCallID: tc.id, Tool: tc.tool}, 5000)
				if !changed || next.LastCompletedToolTs != 5000 {
					t.Fatalf("current callback must still be accepted: %+v", next)
				}
			}
		})
	}
}
