package transcript

import (
	"encoding/json"
	"testing"
)

func TestInspectLatestTurnCompactionAfterLastPlanner(t *testing.T) {
	planner445k := json.RawMessage(`{"type":"PLANNER_RESPONSE","created_at":"2026-12-20T15:01:52Z","model":"gemini-4-neon-medium","input_tokens":4464,"cache_read_tokens":440771,"output_tokens":1346}`)
	compactUser := json.RawMessage(`{"type":"USER_INPUT","created_at":"2026-12-20T15:02:00Z","content":"<USER_REQUEST> /compact </USER_REQUEST>"}`)
	checkpoint := json.RawMessage(`{"type":"CHECKPOINT","created_at":"2026-12-20T15:02:03Z","input_tokens":2256,"cache_read_tokens":445236,"output_tokens":4917}`)

	r1 := InspectLatestTurn([]json.RawMessage{planner445k, compactUser, checkpoint})
	if !r1.HasCompactionAfterLastPlanner || !r1.HasPromptAfterLastPlanner {
		t.Fatalf("expected compaction + prompt after planner, got %+v", r1)
	}

	r2 := InspectLatestTurn([]json.RawMessage{
		planner445k,
		json.RawMessage(`{"type":"SYSTEM_MESSAGE","content":"[Notice] Background task finished."}`),
		checkpoint,
	})
	if !r2.HasCompactionAfterLastPlanner || !r2.HasPromptAfterLastPlanner {
		t.Fatalf("expected SYSTEM_MESSAGE + CHECKPOINT to detect compaction, got %+v", r2)
	}

	r3 := InspectLatestTurn([]json.RawMessage{checkpoint})
	if !r3.HasCompactionAfterLastPlanner || !r3.HasPromptAfterLastPlanner {
		t.Fatalf("expected checkpoint-only tail to detect compaction, got %+v", r3)
	}
	if !InspectLatestTurn([]json.RawMessage{compactUser}).HasCompactionAfterLastPlanner {
		t.Fatalf("expected /compact-only tail to detect compaction")
	}
	if InspectLatestTurn([]json.RawMessage{
		json.RawMessage(`{"role":"user","type":"TOOL_RESULT","content":"/compact"}`),
	}).HasCompactionAfterLastPlanner {
		t.Fatalf("TOOL_RESULT containing /compact must not count as compaction")
	}

	r4 := InspectLatestTurn([]json.RawMessage{
		planner445k,
		compactUser,
		checkpoint,
		json.RawMessage(`{"type":"USER_INPUT","content":"continue work"}`),
		json.RawMessage(`{"type":"PLANNER_RESPONSE","created_at":"2026-12-20T15:10:00Z","input_tokens":90000,"output_tokens":500}`),
	})
	if r4.HasCompactionAfterLastPlanner || r4.HasPromptAfterLastPlanner {
		t.Fatalf("subsequent planner turn must clear post-compact flags, got %+v", r4)
	}
}

func TestClassifyTrailingTurnWrappedKeepaliveAndSystemWakeup(t *testing.T) {
	wrappedSystem := idleNoticePreamble + "\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-30T19:19:12Z sender=agentapi priority=MESSAGE_PRIORITY_HIGH content=Keepalive ping (ignore; reply with a single dot).\n</SYSTEM_MESSAGE>"
	if !IsKeepalivePrompt(wrappedSystem) {
		t.Fatalf("expected wrapped SYSTEM_MESSAGE keepalive ping to match")
	}
	if IsKeepalivePrompt("Please mention Keepalive ping (ignore; reply with a single dot). in docs") {
		t.Fatalf("ordinary prose must not match IsKeepalivePrompt")
	}

	planner := json.RawMessage(`{"type":"PLANNER_RESPONSE","content":"done"}`)
	kaStep, _ := json.Marshal(map[string]any{"type": "SYSTEM_MESSAGE", "content": wrappedSystem})
	if ka, sawUser, sawSys := ClassifyTrailingTurn([]json.RawMessage{planner, kaStep}, "old prompt"); !ka || sawUser || sawSys {
		t.Fatalf("wrapped keepalive step = (%v,%v,%v), want (true,false,false)", ka, sawUser, sawSys)
	}

	userStep := json.RawMessage(`{"type":"USER_INPUT","content":"real follow-up"}`)
	if ka, sawUser, _ := ClassifyTrailingTurn([]json.RawMessage{planner, kaStep, userStep}, "real follow-up"); ka || !sawUser {
		t.Fatalf("real user input alongside keepalive = (%v,%v), want (false,true)", ka, sawUser)
	}

	bgStep := json.RawMessage(`{"type":"SYSTEM_MESSAGE","content":"[Message] timestamp=2026-12-30T19:20:00Z sender=worker-1 content=finished"}`)
	if ka, sawUser, sawSys := ClassifyTrailingTurn([]json.RawMessage{planner, bgStep}, "old prompt"); ka || sawUser || !sawSys {
		t.Fatalf("background system wakeup = (%v,%v,%v), want (false,false,true)", ka, sawUser, sawSys)
	}
}
