package store

import (
	"slices"
	"time"

	"agy-dart/internal/checkid"
	"agy-dart/internal/identity"
)

// Only ordinary indexed material is shared. Transcripts, read_history and
// instruction handles remain bound to the original conversation.
var familyKinds = []string{"content", "text", "file", "directory", "web", "execution", "execution-snapshot", "batch", "tool_output", "checkpoint"}

// Only the Hook binding attests to membership. Leases supply links, and
// model-selected folders or old indexed rows cannot authorize those links.
func (q Q) sessionInWorktree(cid identity.ConvID, wt string) bool {
	if wt == "" || cid == "" {
		return false
	}
	sw, ok, err := GetMeta(q, KeySessionWorkspace(cid))
	return err == nil && ok && q.matchesWorktree(sw.Dir(), wt)
}

func (q Q) relatedSessions(sid, wt string) []string {
	cid := sanitizeSessionWorkspaceConvID(sid)
	if !q.sessionInWorktree(cid, wt) {
		return nil
	}
	root := q.resolveRootSessionID(cid, wt)
	if root == "" {
		return nil
	}
	var ids []string
	if root != cid && root != "" {
		ids = append(ids, string(root))
	}
	for _, child := range SessionFamilyIDs(q, root) {
		if child != cid && q.sessionInWorktree(child, wt) {
			ids = append(ids, string(child))
		}
	}
	return ids
}

// WithRootCheckpoint is an in-memory view. Never copy another session's
// checkpoint into the ledger or use its transcript as evidence for this one.
// The second result indicates a known link that could not be verified.
func (q Q) WithRootCheckpoint(cid identity.ConvID, workspace string, cp SessionCheckpoint) (SessionCheckpoint, bool) {
	wt := normalizeWorktreeForMatch(workspace)
	root := q.resolveRootSessionID(cid, wt)
	if root == cid {
		return cp, false
	}
	if root == "" {
		return cp, true
	}
	if !q.sessionInWorktree(cid, wt) || (cp.Worktree != "" && !q.matchesWorktree(cp.Worktree, wt)) {
		return cp, true
	}
	second, err := q.Checkpoint(identity.SessionID(root))
	if err != nil || (second.Worktree != "" && !q.matchesWorktree(second.Worktree, wt)) {
		return cp, true
	}
	if second.Worktree == "" {
		return cp, second.UpdatedAt != ""
	}
	if checkpointAfter(second.UpdatedAt, cp.UpdatedAt) {
		cp, second = second, cp
	}
	cp.LastTest = mergeFamilySlot(cp.LastTest, second.LastTest, "test")
	cp.LastBuild = mergeFamilySlot(cp.LastBuild, second.LastBuild, "build")
	// Merge the original bounded histories before applying the 20-file
	// presentation limit. Legacy path-only entries use the row timestamp.
	var entries []ModifiedFileEntry
	for _, row := range []SessionCheckpoint{cp, second} {
		for i := len(row.entries) - 1; i >= 0; i-- {
			e := row.entries[i]
			if e.UpdatedAt == "" {
				e.UpdatedAt = row.UpdatedAt
			}
			entries = append(entries, e)
		}
	}
	slices.SortStableFunc(entries, func(a, b ModifiedFileEntry) int {
		return checkpointTime(b.UpdatedAt).Compare(checkpointTime(a.UpdatedAt))
	})
	seen := make(map[string]bool)
	cp.ModifiedFiles = make([]string, 0, 20)
	for _, entry := range entries {
		key := normCheckpointFileKey(entry.Path)
		if key != "" && !seen[key] {
			seen[key] = true
			if len(cp.ModifiedFiles) < 20 {
				cp.ModifiedFiles = append(cp.ModifiedFiles, entry.Path)
			}
		}
	}
	cp.ModifiedFileCount = len(seen)
	return cp, false
}

func checkpointTime(s string) time.Time {
	ts, _ := time.Parse(time.RFC3339Nano, s)
	return ts
}

func checkpointAfter(a, b string) bool { return checkpointTime(a).After(checkpointTime(b)) }

func mergeFamilySlot(current, other *VerificationSlot, kind string) *VerificationSlot {
	if current == nil {
		return other
	}
	if other == nil {
		return current
	}
	if checkpointAfter(other.At, current.At) {
		current, other = other, current
	}
	latest := *current
	latest.UnresolvedFailures = nil
	latest.UnresolvedFailuresOmitted = 0
	var resolves func(UnresolvedFailure) bool
	if latest.OK && latest.Command != "" && latest.RuleID != "run_checks" && other.At != "" && checkpointAfter(latest.At, other.At) {
		cwd := checkid.CheckDirectory(latest.CheckKey)
		if latest.CheckKey != "" && ExtractCheckIdentityWithCwd(kind, latest.Name, latest.Command, cwd).CheckKey != latest.CheckKey {
			// A shortened display command must not clear other targets.
			resolves = func(f UnresolvedFailure) bool { return f.CheckKey == latest.CheckKey }
		} else {
			resolves = checkResolution(extractCompoundPassIdentitiesWithCwd(kind, latest.Name, latest.Command, cwd), false)
		}
	}
	seen := make(map[string]bool)
	for _, slot := range []*VerificationSlot{current, other} {
		failures := verificationFailures(slot, kind)
		// Missing details cannot be resolved by inference from a different row.
		latest.UnresolvedFailuresOmitted += max(0, slot.UnresolvedFailuresOmitted, slot.UnresolvedCount-countUnresolvedFailures(failures))
		for _, f := range failures {
			key := failureDedupKey(f, kind)
			if !seen[key] && !(slot == other && resolves != nil && resolves(f)) {
				latest.UnresolvedFailures = append(latest.UnresolvedFailures, f)
				seen[key] = true
			}
		}
	}
	latest.UnresolvedCount = countUnresolvedFailures(latest.UnresolvedFailures) + latest.UnresolvedFailuresOmitted
	return &latest
}
