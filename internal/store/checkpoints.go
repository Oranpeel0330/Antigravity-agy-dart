package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strings"
	"time"

	"agy-dart/internal/checkid"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/security"
	"agy-dart/internal/utf8cap"
)

const maxCheckpointFiles = 30

type ModifiedFileEntry struct {
	Path      string `json:"path"`
	Edits     int    `json:"edits"`
	LastTool  string `json:"lastTool,omitempty"`
	UpdatedAt string `json:"updatedAt"`
}

// BatchCheckItem represents a named check command inside a run_checks batch.
type BatchCheckItem struct {
	Name           string `json:"name,omitempty"`
	Command        string `json:"command"`
	Cwd            string `json:"-"`
	ExitCode       *int   `json:"exitCode,omitempty"`
	FailureExcerpt string `json:"failureExcerpt,omitempty"`
}

type UnresolvedFailure struct {
	Kind                string           `json:"kind,omitempty"`
	Name                string           `json:"name,omitempty"`
	Command             string           `json:"command"`
	CheckKey            string           `json:"checkKey,omitempty"`
	ExitCode            *int             `json:"exitCode,omitempty"`
	Summary             string           `json:"summary,omitempty"`
	FailureExcerpt      string           `json:"failureExcerpt,omitempty"`
	SourceID            string           `json:"sourceId,omitempty"`
	MissingDetails      bool             `json:"missingDetails,omitempty"`
	MissingFailureCount int              `json:"missingFailureCount,omitempty"`
	BatchTotalCount     int              `json:"batchTotalCount,omitempty"`
	BatchKeys           []string         `json:"batchKeys,omitempty"`
	BatchCommands       []BatchCheckItem `json:"batchCommands,omitempty"`
	FileScope           string           `json:"_fileScope,omitempty"`
	ScopedBatch         bool             `json:"_scopedBatch,omitempty"`
	batchIdentities     []checkid.Identity
	At                  string `json:"at,omitempty"`
}

// LegacyRestoreFn enriches a legacy unresolved failure entry from verified transcript receipts.
// For missing-detail batches, the returned identity slice supplies the proven member identities
// for in-memory deduplication and resolution without persisting private markers to SQLite.
type LegacyRestoreFn func(UnresolvedFailure) (UnresolvedFailure, []checkid.Identity)

type VerificationSlot struct {
	Command                   string              `json:"command"`
	Name                      string              `json:"name,omitempty"`
	RuleID                    string              `json:"ruleId,omitempty"`
	CheckKey                  string              `json:"checkKey,omitempty"`
	OK                        bool                `json:"ok"`
	Outcome                   string              `json:"outcome"`
	ExitCode                  *int                `json:"exitCode"`
	Summary                   string              `json:"summary,omitempty"`
	FailureExcerpt            string              `json:"failureExcerpt,omitempty"`
	SourceID                  string              `json:"sourceId,omitempty"`
	TimedOut                  bool                `json:"timedOut,omitempty"`
	MissingDetails            bool                `json:"missingDetails,omitempty"`
	BatchTotalCount           int                 `json:"batchTotalCount,omitempty"`
	BatchKeys                 []string            `json:"batchKeys,omitempty"`
	BatchCommands             []BatchCheckItem    `json:"batchCommands,omitempty"`
	UnresolvedCount           int                 `json:"unresolvedCount,omitempty"`
	UnresolvedFailures        []UnresolvedFailure `json:"unresolvedFailures,omitempty"`
	UnresolvedFailuresOmitted int                 `json:"unresolvedFailuresOmitted,omitempty"`
	PreviousFailure           *UnresolvedFailure  `json:"previousFailure,omitempty"`
	At                        string              `json:"at"`
}

type SessionCheckpoint struct {
	Worktree          string            `json:"worktree"`
	ModifiedFiles     []string          `json:"modifiedFiles"`
	ModifiedFileCount int               `json:"modifiedFileCount"`
	LastTest          *VerificationSlot `json:"lastTest"`
	LastBuild         *VerificationSlot `json:"lastBuild"`
	UpdatedAt         string            `json:"updatedAt,omitempty"`
}

type Verification struct {
	Kind                string
	Name                string
	Command             string
	RuleID              string
	CheckKey            string
	ExitCode            *int
	Passed              *bool
	Outcome             string
	TimedOut            bool
	Summary             string
	FailureExcerpt      string
	SourceID            string
	Worktree            string
	Cwd                 string
	BatchCommands       []BatchCheckItem
	PassedCommands      []BatchCheckItem
	FailedCommands      []BatchCheckItem
	BatchTotalCount     int
	MissingDetails      bool
	MissingFailureCount int
	RestoreLegacy       LegacyRestoreFn
}

type FileStat struct {
	MtimeMs  float64
	FileSize int64
}

func normCheckpointFileKey(p string) string {
	slashed := strings.ReplaceAll(p, "\\", "/")
	if runtime.GOOS == "windows" {
		return strings.ToLower(slashed)
	}
	return slashed
}

func (q Q) Checkpoint(sess identity.SessionID) (SessionCheckpoint, error) {
	return q.checkpoint(sess, true)
}

// CheckpointRaw returns the persisted checkpoint including internal _fileScope and _scopedBatch
// provenance markers for legacy-evidence recovery checks. Callers exposing checkpoints externally
// must use Checkpoint instead.
func (q Q) CheckpointRaw(sess identity.SessionID) (SessionCheckpoint, error) {
	return q.checkpoint(sess, false)
}

func (q Q) checkpoint(sess identity.SessionID, stripPrivate bool) (SessionCheckpoint, error) {
	sid := normSessionID(sess)
	var row *sql.Row
	if sid == "all" || sid == "lifetime" || sid == "app" {
		row = q.qe.QueryRow("SELECT worktree, modified_files_json, last_test_json, last_build_json, updated_at FROM session_checkpoints ORDER BY updated_ts DESC LIMIT 1")
	} else {
		row = q.qe.QueryRow("SELECT worktree, modified_files_json, last_test_json, last_build_json, updated_at FROM session_checkpoints WHERE session_id = ?", sid)
	}

	var wt, modJSON, updatedAt string
	var testJSON, buildJSON sql.NullString
	err := row.Scan(&wt, &modJSON, &testJSON, &buildJSON, &updatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return SessionCheckpoint{ModifiedFiles: []string{}}, nil
	}
	if err != nil {
		return SessionCheckpoint{}, err
	}

	var entries []ModifiedFileEntry
	_ = json.Unmarshal([]byte(modJSON), &entries)
	files := make([]string, 0, min(20, len(entries)))
	for i := len(entries) - 1; i >= 0 && len(files) < 20; i-- {
		if entries[i].Path != "" {
			files = append(files, entries[i].Path)
		}
	}

	var lastTest, lastBuild *VerificationSlot
	if testJSON.Valid && testJSON.String != "" {
		lastTest = unmarshalVerificationSlot(testJSON.String, stripPrivate)
	}
	if buildJSON.Valid && buildJSON.String != "" {
		lastBuild = unmarshalVerificationSlot(buildJSON.String, stripPrivate)
	}

	return SessionCheckpoint{
		Worktree:          wt,
		ModifiedFiles:     files,
		ModifiedFileCount: len(entries),
		LastTest:          lastTest,
		LastBuild:         lastBuild,
		UpdatedAt:         updatedAt,
	}, nil
}

func (q Q) RecordModifiedFile(sess identity.SessionID, filePaths []string, worktree, tool string) (SessionCheckpoint, error) {
	sid := normSessionID(sess)
	var cleaned []string
	for _, p := range filePaths {
		if t := strings.TrimSpace(p); t != "" {
			cleaned = append(cleaned, t)
		}
	}
	if len(cleaned) == 0 {
		return q.Checkpoint(sess)
	}

	now := time.Now().UnixMilli()
	nowIso := time.UnixMilli(now).UTC().Format(time.RFC3339Nano)

	var existingWt, modJSON string
	var testJSON, buildJSON sql.NullString
	err := q.qe.QueryRow(
		"SELECT worktree, modified_files_json, last_test_json, last_build_json FROM session_checkpoints WHERE session_id = ?",
		sid,
	).Scan(&existingWt, &modJSON, &testJSON, &buildJSON)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return SessionCheckpoint{}, err
	}

	var existing []ModifiedFileEntry
	if modJSON != "" {
		_ = json.Unmarshal([]byte(modJSON), &existing)
	}

	var orderedKeys []string
	byKey := make(map[string]ModifiedFileEntry)
	for _, item := range existing {
		if item.Path == "" {
			continue
		}
		k := normCheckpointFileKey(item.Path)
		if _, ok := byKey[k]; !ok {
			orderedKeys = append(orderedKeys, k)
		}
		byKey[k] = item
	}

	for _, rawPath := range cleaned {
		display := filepath.ToSlash(rawPath)
		if worktree != "" {
			if rel, relErr := filepath.Rel(worktree, rawPath); relErr == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !strings.HasPrefix(rel, "../") && !filepath.IsAbs(rel) {
				display = filepath.ToSlash(rel)
			}
		}
		k := normCheckpointFileKey(display)
		prev, existed := byKey[k]
		if existed {
			for i, ok := range orderedKeys {
				if ok == k {
					orderedKeys = append(orderedKeys[:i], orderedKeys[i+1:]...)
					break
				}
			}
		}
		lastTool := tool
		if lastTool == "" {
			lastTool = prev.LastTool
		}
		orderedKeys = append(orderedKeys, k)
		byKey[k] = ModifiedFileEntry{
			Path:      display,
			Edits:     prev.Edits + 1,
			LastTool:  lastTool,
			UpdatedAt: nowIso,
		}
	}

	if len(orderedKeys) > maxCheckpointFiles {
		orderedKeys = orderedKeys[len(orderedKeys)-maxCheckpointFiles:]
	}
	merged := make([]ModifiedFileEntry, 0, len(orderedKeys))
	for _, k := range orderedKeys {
		merged = append(merged, byKey[k])
	}
	mergedBytes, _ := json.Marshal(merged)
	effWt := worktree
	if effWt == "" {
		effWt = existingWt
	}

	if _, err := q.qe.Exec(`
		INSERT INTO session_checkpoints (session_id, worktree, modified_files_json, last_test_json, last_build_json, updated_ts, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(session_id) DO UPDATE SET
			worktree = CASE WHEN excluded.worktree != '' THEN excluded.worktree ELSE session_checkpoints.worktree END,
			modified_files_json = excluded.modified_files_json,
			updated_ts = excluded.updated_ts,
			updated_at = excluded.updated_at
	`, sid, effWt, string(mergedBytes), testJSON, buildJSON, now, nowIso); err != nil {
		return SessionCheckpoint{}, err
	}

	return q.Checkpoint(sess)
}

func (q Q) RecordVerification(sess identity.SessionID, v Verification) (SessionCheckpoint, error) {
	if v.RuleID == "run_checks" && (len(v.FailedCommands) > 0 || len(v.PassedCommands) > 0) {
		var testFails, buildFails []BatchCheckItem
		for _, fc := range v.FailedCommands {
			if classifyBatchKind("test", fc.Name, fc.Command) == "build" {
				buildFails = append(buildFails, fc)
			} else {
				testFails = append(testFails, fc)
			}
		}
		var testPasses, buildPasses []BatchCheckItem
		for _, pc := range v.PassedCommands {
			if classifyBatchKind("test", pc.Name, pc.Command) == "build" {
				buildPasses = append(buildPasses, pc)
			} else {
				testPasses = append(testPasses, pc)
			}
		}
		if len(buildFails) > 0 {
			if len(testFails) > 0 || len(testPasses) > 0 || v.MissingDetails {
				tv := v
				tv.Kind = "test"
				tv.FailedCommands = testFails
				tv.PassedCommands = testPasses
				if len(testFails) == 0 && !v.MissingDetails {
					okTrue := true
					zero := 0
					tv.Passed = &okTrue
					tv.Outcome = "pass"
					tv.ExitCode = &zero
					tv.FailureExcerpt = ""
				} else if len(testFails) > 0 {
					tv.Command = testFails[0].Command
					tv.Name = testFails[0].Name
					tv.ExitCode = testFails[0].ExitCode
					tv.FailureExcerpt = testFails[0].FailureExcerpt
				}
				if _, err := q.recordVerificationSlot(sess, tv); err != nil {
					return SessionCheckpoint{}, err
				}
			}
			bv := v
			bv.Kind = "build"
			bv.FailedCommands = buildFails
			bv.PassedCommands = buildPasses
			bv.MissingDetails = false
			bv.Command = buildFails[0].Command
			bv.Name = buildFails[0].Name
			bv.ExitCode = buildFails[0].ExitCode
			bv.FailureExcerpt = buildFails[0].FailureExcerpt
			return q.recordVerificationSlot(sess, bv)
		}
	}
	return q.recordVerificationSlot(sess, v)
}

func (q Q) recordVerificationSlot(sess identity.SessionID, v Verification) (SessionCheckpoint, error) {
	sid := normSessionID(sess)
	now := time.Now().UnixMilli()
	nowIso := time.UnixMilli(now).UTC().Format(time.RFC3339Nano)
	isBuild := v.Kind == "build"
	isTimeout := v.Outcome == "timeout" || v.TimedOut

	ok := false
	if !isTimeout {
		if v.Passed != nil {
			ok = *v.Passed
		} else if v.ExitCode != nil {
			ok = *v.ExitCode == 0
		}
	}
	outcome := "fail"
	if isTimeout {
		outcome = "timeout"
	} else if ok {
		outcome = "pass"
	}

	slot := VerificationSlot{
		Command:         strings.TrimSpace(v.Command),
		Name:            redactAndTruncate(strings.TrimSpace(v.Name), 60),
		RuleID:          v.RuleID,
		CheckKey:        v.CheckKey,
		OK:              ok,
		Outcome:         outcome,
		ExitCode:        v.ExitCode,
		Summary:         utf8cap.Truncate(strings.TrimSpace(v.Summary), 220),
		SourceID:        v.SourceID,
		TimedOut:        isTimeout,
		MissingDetails:  v.MissingDetails,
		BatchTotalCount: v.BatchTotalCount,
		At:              nowIso,
	}
	kindName := "test"
	if isBuild {
		kindName = "build"
	}
	effBase := v.Cwd
	if effBase == "" {
		effBase = v.Worktree
	}
	effCwd := checkid.ResolveCommandCwd(v.Command, v.Cwd, v.Worktree)
	baseCwdKey := checkid.CheckDirectoryKey(effCwd, v.Worktree)
	newID := ExtractCheckIdentityWithCwd(kindName, slot.RuleID, v.Command, baseCwdKey)
	if slot.CheckKey == "" {
		slot.CheckKey = newID.CheckKey
	}
	slot.Command = redactAndPreviewCmd(strings.TrimSpace(v.Command), 140, slot.CheckKey)
	if outcome == "fail" && strings.TrimSpace(v.FailureExcerpt) != "" {
		slot.FailureExcerpt = redactAndTruncate(strings.TrimSpace(v.FailureExcerpt), 500)
	}

	isBatch := v.RuleID == "run_checks" || len(v.BatchCommands) > 0 || len(v.PassedCommands) > 0 || len(v.FailedCommands) > 0 || v.BatchTotalCount > 0 || v.MissingDetails
	batchIds, batchKeys, storedBatchCmds := extractBatchCheckIdentities(v.BatchCommands, false, effBase)
	if len(storedBatchCmds) > 0 {
		slot.BatchCommands = storedBatchCmds
		slot.BatchKeys = batchKeys
	}

	// Merge / prune prior unresolved failures against this check.
	var prevJSON sql.NullString
	col := "last_test_json"
	otherCol := "last_build_json"
	otherKind := "build"
	if isBuild {
		col = "last_build_json"
		otherCol = "last_test_json"
		otherKind = "test"
	}
	var otherJSON sql.NullString
	_ = q.qe.QueryRow("SELECT "+col+", "+otherCol+" FROM session_checkpoints WHERE session_id = ?", sid).Scan(&prevJSON, &otherJSON)
	extractSlotFailures := func(raw sql.NullString, fallbackKind string) (VerificationSlot, []UnresolvedFailure, bool) {
		if !raw.Valid || raw.String == "" {
			return VerificationSlot{}, nil, false
		}
		var s VerificationSlot
		if json.Unmarshal([]byte(raw.String), &s) != nil {
			return VerificationSlot{}, nil, false
		}
		var failures []UnresolvedFailure
		if len(s.UnresolvedFailures) > 0 {
			failures = append(failures, s.UnresolvedFailures...)
		} else if !s.OK && !s.TimedOut && (s.Command != "" || s.MissingDetails) {
			failures = append(failures, UnresolvedFailure{
				Kind:            fallbackKind,
				Name:            s.Name,
				Command:         s.Command,
				CheckKey:        s.CheckKey,
				ExitCode:        s.ExitCode,
				Summary:         s.Summary,
				FailureExcerpt:  s.FailureExcerpt,
				SourceID:        s.SourceID,
				MissingDetails:  s.MissingDetails,
				BatchTotalCount: s.BatchTotalCount,
				BatchKeys:       s.BatchKeys,
				BatchCommands:   s.BatchCommands,
				At:              s.At,
			})
		}
		return s, failures, true
	}
	_, existingFailures, _ := extractSlotFailures(prevJSON, kindName)
	applyRestoreLegacy := func(items []UnresolvedFailure) []UnresolvedFailure {
		if v.RestoreLegacy == nil || len(items) == 0 {
			return items
		}
		out := make([]UnresolvedFailure, len(items))
		for i, f := range items {
			if f.MissingDetails {
				restored, ids := v.RestoreLegacy(f)
				restored.batchIdentities = ids
				out[i] = restored
			} else {
				restored, _ := v.RestoreLegacy(f)
				out[i] = restored
			}
		}
		return out
	}
	existingFailures = applyRestoreLegacy(existingFailures)

	var passIds []checkid.Identity
	if !isTimeout {
		if isBatch && len(v.PassedCommands) > 0 {
			passIds, _, _ = extractBatchCheckIdentities(v.PassedCommands, true, effBase)
		} else if isBatch && ok && len(v.BatchCommands) > 0 {
			passIds, _, _ = extractBatchCheckIdentities(v.BatchCommands, true, effBase)
		} else if ok {
			passIds = extractCompoundPassIdentitiesWithRawCwd(kindName, slot.RuleID, v.Command, v.Cwd, v.Worktree)
		}
	}
	resolves := checkResolution(passIds, isBatch && ok)
	filterUnresolved := func(items []UnresolvedFailure) []UnresolvedFailure {
		var kept []UnresolvedFailure
		for _, f := range items {
			if !resolves(f) {
				kept = append(kept, f)
			}
		}
		return kept
	}

	if isTimeout {
		if len(existingFailures) > 0 {
			slot.UnresolvedFailures = existingFailures
			prevCopy := existingFailures[0]
			slot.PreviousFailure = &prevCopy
		}
	} else if outcome == "pass" {
		slot.UnresolvedFailures = filterUnresolved(existingFailures)
	} else if outcome == "fail" {
		remainingPrior := filterUnresolved(existingFailures)
		var newFailures []UnresolvedFailure
		if len(v.FailedCommands) > 0 {
			for _, fc := range v.FailedCommands {
				fCmd := strings.TrimSpace(fc.Command)
				fName := strings.TrimSpace(fc.Name)
				fKind := classifyBatchKind(kindName, fName, fCmd)
				fCwd := fc.Cwd
				if fCwd == "" {
					fCwd = effBase
				}
				fEffCwd := checkid.ResolveCommandCwd(fCmd, fCwd, v.Worktree)
				fCwdKey := checkid.CheckDirectoryKey(fEffCwd, v.Worktree)
				fID := ExtractCheckIdentityWithCwd(fKind, fName, fCmd, fCwdKey)
				var fcExit *int
				if fc.ExitCode != nil {
					exitVal := *fc.ExitCode
					fcExit = &exitVal
				} else if !isBatch && len(v.FailedCommands) == 1 {
					fcExit = slot.ExitCode
				}
				fcExcerpt := ""
				if trimmedExcerpt := strings.TrimSpace(fc.FailureExcerpt); trimmedExcerpt != "" {
					fcExcerpt = redactAndTruncate(trimmedExcerpt, 500)
				} else if !isBatch && len(v.FailedCommands) == 1 {
					fcExcerpt = slot.FailureExcerpt
				}
				ufSummary := slot.Summary
				if fcExcerpt != "" && isBatch {
					ufSummary = ""
				}
				fileScope := ""
				if len(fCmd) >= 137 {
					fileScope = checkid.CheckFileScope(fID)
				}
				itemSlot := VerificationSlot{
					Name:           redactAndTruncate(fName, 60),
					ExitCode:       fcExit,
					FailureExcerpt: fcExcerpt,
					SourceID:       slot.SourceID,
				}
				if v.RuleID != "run_checks" || !strings.ContainsAny(fCmd, "\r\n") {
					if compoundFails := extractCompoundFailUnresolved(fKind, itemSlot, fCmd, fCwd, v.Worktree, nowIso); len(compoundFails) > 1 {
						newFailures = append(newFailures, compoundFails...)
						continue
					}
				}
				newFailures = append(newFailures, UnresolvedFailure{
					Kind:           fKind,
					Name:           redactAndTruncate(fName, 60),
					Command:        redactAndPreviewCmd(fCmd, 140, fID.CheckKey),
					CheckKey:       fID.CheckKey,
					ExitCode:       fcExit,
					Summary:        ufSummary,
					FailureExcerpt: fcExcerpt,
					SourceID:       slot.SourceID,
					FileScope:      fileScope,
					At:             nowIso,
				})
			}
		}
		if v.MissingDetails {
			if len(batchKeys) == 0 && len(batchIds) > 0 {
				for _, bid := range batchIds {
					batchKeys = append(batchKeys, bid.CheckKey)
				}
			}
			missingCount := 1
			if v.MissingFailureCount > 1 {
				missingCount = v.MissingFailureCount
			}
			missingName := slot.Name
			missingCmd := slot.Command
			missingKey := slot.CheckKey
			missingExit := slot.ExitCode
			missingExcerpt := slot.FailureExcerpt
			if len(v.FailedCommands) > 0 {
				missingName = ""
				missingCmd = "run_checks"
				missingKey = ""
				missingExit = nil
				missingExcerpt = ""
			}
			var unaccounted []UnresolvedFailure
			if len(v.FailedCommands) > 0 && len(v.BatchCommands) > 0 && missingCount > 0 {
				accountedKeys := make(map[string]int)
				for _, nf := range newFailures {
					if nf.CheckKey != "" {
						accountedKeys[nf.CheckKey]++
					}
				}
				for _, pid := range passIds {
					if pid.CheckKey != "" {
						accountedKeys[pid.CheckKey]++
					}
				}
				for _, bc := range v.BatchCommands {
					bCmd := strings.TrimSpace(bc.Command)
					bName := strings.TrimSpace(bc.Name)
					bKind := classifyBatchKind(kindName, bName, bCmd)
					bCwd := bc.Cwd
					if bCwd == "" {
						bCwd = effBase
					}
					bEffCwd := checkid.ResolveCommandCwd(bCmd, bCwd, v.Worktree)
					bCwdKey := checkid.CheckDirectoryKey(bEffCwd, v.Worktree)
					bID := ExtractCheckIdentityWithCwd(bKind, bName, bCmd, bCwdKey)
					if accountedKeys[bID.CheckKey] > 0 {
						accountedKeys[bID.CheckKey]--
						continue
					}
					bFileScope := ""
					if len(bCmd) >= 137 {
						bFileScope = checkid.CheckFileScope(bID)
					}
					unaccounted = append(unaccounted, UnresolvedFailure{
						Kind:           bKind,
						Name:           redactAndTruncate(bName, 60),
						Command:        redactAndPreviewCmd(bCmd, 140, bID.CheckKey),
						CheckKey:       bID.CheckKey,
						MissingDetails: true,
						FileScope:      bFileScope,
						At:             nowIso,
					})
				}
			}
			if len(unaccounted) == missingCount {
				newFailures = append(newFailures, unaccounted...)
			} else {
				sortedBatchKeys := append([]string(nil), batchKeys...)
				sort.Strings(sortedBatchKeys)
				newFailures = append(newFailures, UnresolvedFailure{
					Kind:                kindName,
					Name:                missingName,
					Command:             missingCmd,
					CheckKey:            missingKey,
					ExitCode:            missingExit,
					Summary:             slot.Summary,
					FailureExcerpt:      missingExcerpt,
					SourceID:            slot.SourceID,
					MissingDetails:      true,
					MissingFailureCount: missingCount,
					BatchTotalCount:     v.BatchTotalCount,
					BatchKeys:           sortedBatchKeys,
					BatchCommands:       storedBatchCmds,
					ScopedBatch:         true,
					At:                  nowIso,
				})
			}
		} else if len(v.FailedCommands) == 0 {
			if compoundFails := extractCompoundFailUnresolved(kindName, slot, v.Command, v.Cwd, v.Worktree, nowIso); len(compoundFails) > 1 {
				newFailures = append(newFailures, compoundFails...)
			} else {
				fullSingleCmd := strings.TrimSpace(v.Command)
				singleFileScope := ""
				if len(fullSingleCmd) >= 137 {
					singleFileScope = checkid.CheckFileScope(newID)
				}
				newFailures = append(newFailures, UnresolvedFailure{
					Kind:           kindName,
					Name:           slot.Name,
					Command:        slot.Command,
					CheckKey:       slot.CheckKey,
					ExitCode:       slot.ExitCode,
					Summary:        slot.Summary,
					FailureExcerpt: slot.FailureExcerpt,
					SourceID:       slot.SourceID,
					FileScope:      singleFileScope,
					At:             nowIso,
				})
			}
		}
		merged := make([]UnresolvedFailure, 0, len(newFailures)+len(remainingPrior))
		seenKey := make(map[string]bool)
		dedupKeyFor := func(f UnresolvedFailure) string {
			fk := f.Kind
			if fk == "" {
				fk = kindName
			}
			cwdK := checkid.CheckDirectory(f.CheckKey)
			id := ExtractCheckIdentityWithCwd(fk, f.Name, f.Command, cwdK)
			dk := checkid.StoredFailureKey(toFailureRef(f), id)
			if dk == "" {
				dk = f.Kind + ":" + f.Command
			}
			return dk
		}
		for _, nf := range newFailures {
			dk := dedupKeyFor(nf)
			if dk != "" {
				if seenKey[dk] {
					continue
				}
				seenKey[dk] = true
			}
			merged = append(merged, nf)
		}
		for _, f := range remainingPrior {
			dk := dedupKeyFor(f)
			if dk != "" && seenKey[dk] {
				continue
			}
			if dk != "" {
				seenKey[dk] = true
			}
			merged = append(merged, f)
		}
		slot.UnresolvedFailures = merged
	}
	if len(slot.UnresolvedFailures) > 0 {
		slot.UnresolvedCount = countUnresolvedFailures(slot.UnresolvedFailures)
	}
	slotBytes, _ := json.Marshal(slot)
	slotStr := string(slotBytes)

	var testVal, buildVal sql.NullString
	if isBuild {
		buildVal = sql.NullString{String: slotStr, Valid: true}
	} else {
		testVal = sql.NullString{String: slotStr, Valid: true}
	}

	// Cross-slot clearing: if passing checks resolve open failures in the other slot, clear them too.
	if !isTimeout && len(passIds) > 0 {
		if otherSlot, otherFailures, okOther := extractSlotFailures(otherJSON, otherKind); okOther && len(otherFailures) > 0 {
			otherFailures = applyRestoreLegacy(otherFailures)
			remainingOther := filterUnresolved(otherFailures)
			if len(remainingOther) < len(otherFailures) {
				otherSlot.UnresolvedFailures = remainingOther
				otherSlot.UnresolvedCount = countUnresolvedFailures(remainingOther)
				if len(remainingOther) > 0 {
					top := remainingOther[0]
					otherSlot.Command = top.Command
					otherSlot.Name = top.Name
					otherSlot.CheckKey = top.CheckKey
					otherSlot.ExitCode = top.ExitCode
					otherSlot.FailureExcerpt = top.FailureExcerpt
					otherSlot.Summary = top.Summary
					otherSlot.SourceID = top.SourceID
					if top.At != "" {
						otherSlot.At = top.At
					}
				} else if !otherSlot.OK && !otherSlot.TimedOut {
					zero := 0
					otherSlot.OK = true
					otherSlot.Outcome = "pass"
					otherSlot.ExitCode = &zero
					otherSlot.FailureExcerpt = ""
					otherSlot.PreviousFailure = nil
					otherSlot.At = nowIso
				}
				if ob, oErr := json.Marshal(otherSlot); oErr == nil {
					if isBuild {
						testVal = sql.NullString{String: string(ob), Valid: true}
					} else {
						buildVal = sql.NullString{String: string(ob), Valid: true}
					}
				}
			}
		}
	}

	if _, err := q.qe.Exec(`
		INSERT INTO session_checkpoints (session_id, worktree, modified_files_json, last_test_json, last_build_json, updated_ts, updated_at)
		VALUES (?, ?, '[]', ?, ?, ?, ?)
		ON CONFLICT(session_id) DO UPDATE SET
			worktree = CASE WHEN excluded.worktree != '' THEN excluded.worktree ELSE session_checkpoints.worktree END,
			last_test_json = CASE WHEN excluded.last_test_json IS NOT NULL THEN excluded.last_test_json ELSE session_checkpoints.last_test_json END,
			last_build_json = CASE WHEN excluded.last_build_json IS NOT NULL THEN excluded.last_build_json ELSE session_checkpoints.last_build_json END,
			updated_ts = excluded.updated_ts,
			updated_at = excluded.updated_at
	`, sid, v.Worktree, testVal, buildVal, now, nowIso); err != nil {
		return SessionCheckpoint{}, err
	}

	return q.Checkpoint(sess)
}

func (q Q) GetOutline(p pathutil.Abs, st FileStat, version string) ([]byte, int, bool) {
	norm := normalizeTrackPath(string(p))
	if norm == "" {
		return nil, 0, false
	}
	var mtime float64
	var size int64
	var lineCount int
	var symbolsJSON string
	err := q.qe.QueryRow(
		"SELECT mtime_ms, file_size, line_count, symbols_json FROM outline_cache WHERE file_path = ?",
		norm,
	).Scan(&mtime, &size, &lineCount, &symbolsJSON)
	if err != nil {
		return nil, 0, false
	}
	if math.Abs(mtime-st.MtimeMs) > 1 || size != st.FileSize {
		return nil, 0, false
	}
	if version != "" {
		var env struct {
			Version string          `json:"version"`
			Symbols json.RawMessage `json:"symbols"`
		}
		if json.Unmarshal([]byte(symbolsJSON), &env) != nil || env.Version != version || len(env.Symbols) == 0 {
			return nil, 0, false
		}
		_, _ = q.qe.Exec("UPDATE outline_cache SET updated_ts = ? WHERE file_path = ?", time.Now().UnixMilli(), norm)
		return env.Symbols, lineCount, true
	}
	_, _ = q.qe.Exec("UPDATE outline_cache SET updated_ts = ? WHERE file_path = ?", time.Now().UnixMilli(), norm)
	return []byte(symbolsJSON), lineCount, true
}

func (q Q) PutOutline(p pathutil.Abs, st FileStat, lineCount int, symbolsJSON []byte, maxEntries int) (bool, error) {
	norm := normalizeTrackPath(string(p))
	if norm == "" || len(symbolsJSON) == 0 || len(symbolsJSON) > MaxOutlineJSONBytes {
		return false, nil
	}
	if lineCount < 0 {
		lineCount = 0
	}
	now := time.Now().UnixMilli()
	if _, err := q.qe.Exec(`
		INSERT INTO outline_cache (file_path, mtime_ms, file_size, line_count, symbols_json, updated_ts)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(file_path) DO UPDATE SET
			mtime_ms = excluded.mtime_ms,
			file_size = excluded.file_size,
			line_count = excluded.line_count,
			symbols_json = excluded.symbols_json,
			updated_ts = excluded.updated_ts
	`, norm, st.MtimeMs, st.FileSize, lineCount, string(symbolsJSON), now); err != nil {
		return false, err
	}

	capLimit := maxEntries
	if capLimit <= 0 {
		capLimit = MaxOutlineCacheEntries
	}
	var cnt int
	if err := q.qe.QueryRow("SELECT COUNT(*) FROM outline_cache").Scan(&cnt); err == nil && cnt > capLimit {
		excess := cnt - capLimit
		if _, err := q.qe.Exec(`
			DELETE FROM outline_cache
			WHERE rowid IN (
				SELECT rowid FROM outline_cache
				ORDER BY updated_ts ASC, rowid ASC
				LIMIT ?
			)
		`, excess); err != nil {
			return false, err
		}
	}
	return true, nil
}

func (q Q) DeleteOutline(paths []pathutil.Abs) (int64, error) {
	if len(paths) == 0 {
		res, err := q.qe.Exec("DELETE FROM outline_cache")
		if err != nil {
			return 0, err
		}
		return res.RowsAffected()
	}
	var total int64
	for _, p := range paths {
		norm := normalizeTrackPath(string(p))
		if norm == "" {
			continue
		}
		res, err := q.qe.Exec("DELETE FROM outline_cache WHERE file_path = ?", norm)
		if err != nil {
			return total, err
		}
		n, _ := res.RowsAffected()
		total += n
	}
	return total, nil
}

func (q Q) GetRepoCache(workspaceDir pathutil.Abs, headSHA, kind string, maxAgeMs int64) (string, bool, error) {
	normDir := normalizeTrackPath(string(workspaceDir))
	if headSHA == "" {
		headSHA = "nogit"
	}
	if kind == "" {
		kind = "hotspots"
	}
	var payload string
	var updatedTs int64
	err := q.qe.QueryRow(
		"SELECT payload, updated_ts FROM repo_cache WHERE workspace_dir = ? AND head_sha = ? AND kind = ?",
		normDir, headSHA, kind,
	).Scan(&payload, &updatedTs)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	if maxAgeMs > 0 && time.Now().UnixMilli()-updatedTs > maxAgeMs {
		return "", false, nil
	}
	return payload, true, nil
}

func (q Q) PutRepoCache(workspaceDir pathutil.Abs, headSHA, kind, payload string) error {
	normDir := normalizeTrackPath(string(workspaceDir))
	if headSHA == "" {
		headSHA = "nogit"
	}
	if kind == "" {
		kind = "hotspots"
	}
	now := time.Now().UnixMilli()
	if _, err := q.qe.Exec(
		"DELETE FROM repo_cache WHERE workspace_dir = ? AND kind = ? AND head_sha != ?",
		normDir, kind, headSHA,
	); err != nil {
		return fmt.Errorf("store: prune repo_cache: %w", err)
	}
	_, err := q.qe.Exec(`
		INSERT INTO repo_cache (workspace_dir, head_sha, kind, payload, updated_ts)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(workspace_dir, head_sha, kind) DO UPDATE SET
			payload = excluded.payload,
			updated_ts = excluded.updated_ts
	`, normDir, headSHA, kind, payload, now)
	return err
}

// MetaWorkspaceRow holds a raw key/value pair from SQLite meta for workspace inference.
type MetaWorkspaceRow struct {
	Key   string
	Value string
}

// QueryMetaWorkspaceRows returns hook-persisted session_workspace:* and watchdog_lease:*
// meta rows scoped by sessionID ("all", "lifetime", "app", or a specific session/conversation ID).
// Strictly fail-open: returns nil on query errors.
func (q Q) QueryMetaWorkspaceRows(sessionID string) []MetaWorkspaceRow {
	if q.qe == nil {
		return nil
	}
	sid := strings.TrimSpace(sessionID)
	if sid == "" {
		sid = "default"
	}
	var (
		rows *sql.Rows
		err  error
	)
	if sid == "all" || sid == "lifetime" || sid == "app" {
		rows, err = q.qe.Query("SELECT key, value FROM meta WHERE key LIKE 'session_workspace:%' OR key LIKE 'watchdog_lease:%'")
	} else {
		rows, err = q.qe.Query("SELECT key, value FROM meta WHERE key IN (?, ?)", "session_workspace:"+sid, "watchdog_lease:"+sid)
	}
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []MetaWorkspaceRow
	for rows.Next() {
		var r MetaWorkspaceRow
		if rows.Scan(&r.Key, &r.Value) == nil {
			out = append(out, r)
		}
	}
	return out
}

// QueryWorkspaceWorktrees returns candidate worktree strings from session_checkpoints,
// sources, and events in precedence order, scoped by sessionID and optional sinceTs (ms).
func (q Q) QueryWorkspaceWorktrees(sessionID string, sinceTs *int64, limit int) []string {
	if q.qe == nil {
		return nil
	}
	if limit <= 0 {
		limit = 3
	}
	sid := strings.TrimSpace(sessionID)
	if sid == "" {
		sid = "default"
	}
	isAll := sid == "all" || sid == "lifetime"
	isApp := sid == "app" && sinceTs != nil
	var sinceNum int64
	var sinceIso string
	if isApp {
		sinceNum = *sinceTs
		sinceIso = time.UnixMilli(sinceNum).UTC().Format(time.RFC3339Nano)
	}

	type querySpec struct {
		sql  string
		args []any
	}
	var specs []querySpec
	switch {
	case isAll:
		specs = []querySpec{
			{sql: "SELECT DISTINCT worktree FROM session_checkpoints WHERE worktree != '' ORDER BY updated_ts DESC LIMIT ?", args: []any{limit}},
			{sql: "SELECT DISTINCT worktree FROM sources WHERE worktree != '' ORDER BY created_ts DESC LIMIT ?", args: []any{limit}},
			{sql: "SELECT DISTINCT worktree FROM events WHERE worktree != '' ORDER BY seq DESC LIMIT ?", args: []any{limit}},
		}
	case isApp:
		specs = []querySpec{
			{sql: "SELECT DISTINCT worktree FROM session_checkpoints WHERE worktree != '' AND updated_ts >= ? ORDER BY updated_ts DESC LIMIT ?", args: []any{sinceNum, limit}},
			{sql: "SELECT DISTINCT worktree FROM sources WHERE worktree != '' AND (created_ts >= ? OR created_at >= ?) ORDER BY created_ts DESC LIMIT ?", args: []any{sinceNum, sinceIso, limit}},
			{sql: "SELECT DISTINCT worktree FROM events WHERE worktree != '' AND created_at >= ? ORDER BY seq DESC LIMIT ?", args: []any{sinceIso, limit}},
		}
	default:
		specs = []querySpec{
			{sql: "SELECT worktree FROM session_checkpoints WHERE session_id = ? AND worktree != '' LIMIT ?", args: []any{sid, limit}},
			{sql: "SELECT DISTINCT worktree FROM sources WHERE session_id = ? AND worktree != '' ORDER BY created_ts DESC LIMIT ?", args: []any{sid, limit}},
			{sql: "SELECT DISTINCT worktree FROM events WHERE session_id = ? AND worktree != '' ORDER BY seq DESC LIMIT ?", args: []any{sid, limit}},
		}
	}

	var out []string
	for _, sp := range specs {
		rows, err := q.qe.Query(sp.sql, sp.args...)
		if err != nil {
			continue
		}
		for rows.Next() {
			var wt string
			if rows.Scan(&wt) == nil && strings.TrimSpace(wt) != "" {
				out = append(out, wt)
			}
		}
		_ = rows.Close()
	}
	return out
}

var reBuildBatchCmd = regexp.MustCompile(`(?i)\b(?:build|compile|tsc|typecheck|check-types|lint|eslint|oxlint|biome|ruff|flake8|mypy|clippy|vite\s+build|next\s+build|go\s+build|cargo\s+build|mvn\s+(?:compile|package))\b`)

func firstPipeStageFast(clause string) string {
	// Fast path (a3a6360): a stage without a pipe needs no quote-aware pipeline scan.
	if !strings.ContainsRune(clause, '|') {
		return strings.TrimSpace(clause)
	}
	inSingle := false
	inDouble := false
	escaped := false
	for i := 0; i < len(clause); i++ {
		ch := clause[i]
		if escaped {
			escaped = false
			continue
		}
		if ch == '\\' && !inSingle {
			if i+1 < len(clause) {
				next := clause[i+1]
				if next == '"' || next == '\'' || (!inDouble && (next == ' ' || next == '\t')) {
					escaped = true
					continue
				}
			}
			continue
		}
		if ch == '\'' && !inDouble {
			inSingle = !inSingle
			continue
		}
		if ch == '"' && !inSingle {
			inDouble = !inDouble
			continue
		}
		if !inSingle && !inDouble && ch == '|' {
			return strings.TrimSpace(clause[:i])
		}
	}
	return strings.TrimSpace(clause)
}

func tokenizeStageSimple(stage string) []string {
	var out []string
	var cur strings.Builder
	inSingle := false
	inDouble := false
	escaped := false
	flush := func() {
		if cur.Len() > 0 {
			out = append(out, cur.String())
			cur.Reset()
		}
	}
	for i := 0; i < len(stage); i++ {
		ch := stage[i]
		if escaped {
			cur.WriteByte(ch)
			escaped = false
			continue
		}
		if ch == '\\' && !inSingle {
			if i+1 < len(stage) {
				next := stage[i+1]
				if next == '"' || next == '\'' || (!inDouble && (next == ' ' || next == '\t')) {
					escaped = true
					continue
				}
			}
			cur.WriteByte(ch)
			continue
		}
		if ch == '\'' && !inDouble {
			inSingle = !inSingle
			continue
		}
		if ch == '"' && !inSingle {
			inDouble = !inDouble
			continue
		}
		if !inSingle && !inDouble && (ch == ' ' || ch == '\t') {
			flush()
			continue
		}
		cur.WriteByte(ch)
	}
	flush()
	return out
}

func stripEnvPrefixSimple(stage string) string {
	s := strings.TrimSpace(stage)
	for {
		toks := strings.Fields(s)
		if len(toks) == 0 {
			return s
		}
		first := toks[0]
		if strings.EqualFold(first, "env") {
			s = strings.TrimSpace(s[len(first):])
			continue
		}
		if eq := strings.IndexByte(first, '='); eq > 0 && isSimpleIdent(first[:eq]) {
			s = strings.TrimSpace(s[len(first):])
			continue
		}
		return s
	}
}

func isSimpleIdent(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_') {
			return false
		}
	}
	return true
}

func isSetupStageSimple(stage string) bool {
	low := strings.ToLower(strings.TrimSpace(stage))
	return strings.HasPrefix(low, "cd ") ||
		strings.HasPrefix(low, "pushd ") ||
		strings.HasPrefix(low, "popd") ||
		strings.HasPrefix(low, "set-location ") ||
		strings.HasPrefix(low, "push-location ") ||
		strings.HasPrefix(low, "pop-location") ||
		strings.HasPrefix(low, "export ") ||
		strings.HasPrefix(low, "set ") ||
		strings.HasPrefix(low, "$env:")
}

func normalizeExeHead(raw string) string {
	h := strings.ToLower(strings.TrimSpace(raw))
	if idx := strings.LastIndexAny(h, `/\`); idx >= 0 {
		h = h[idx+1:]
	}
	for _, ext := range []string{".exe", ".cmd", ".bat", ".ps1"} {
		h = strings.TrimSuffix(h, ext)
	}
	return h
}

func isDartTool(tool string) bool {
	return checkid.IsDartTool(tool)
}

func countUnresolvedFailures(items []UnresolvedFailure) int {
	total := 0
	for _, f := range items {
		if f.MissingDetails && f.MissingFailureCount > 1 {
			total += f.MissingFailureCount
		} else {
			total++
		}
	}
	return total
}

func toFailureRef(f UnresolvedFailure) checkid.FailureRef {
	cmds := make([]checkid.BatchCommandRef, 0, len(f.BatchCommands))
	for _, bc := range f.BatchCommands {
		cmds = append(cmds, checkid.BatchCommandRef{
			Kind:    classifyBatchKind(f.Kind, bc.Name, bc.Command),
			Name:    bc.Name,
			Command: bc.Command,
			CwdKey:  checkid.CheckDirectoryKey(bc.Cwd, ""),
		})
	}
	return checkid.FailureRef{
		Kind:                f.Kind,
		Name:                f.Name,
		Command:             f.Command,
		CheckKey:            f.CheckKey,
		MissingDetails:      f.MissingDetails,
		FileScope:           f.FileScope,
		ScopedBatch:         f.ScopedBatch,
		BatchTotalCount:     f.BatchTotalCount,
		MissingFailureCount: f.MissingFailureCount,
		BatchKeys:           f.BatchKeys,
		BatchCommands:       cmds,
		BatchIdentities:     f.batchIdentities,
	}
}

// HasLegacyChecks reports whether any unresolved failure in cp requires historical transcript evidence.
func HasLegacyChecks(cp SessionCheckpoint, forRetry bool) bool {
	var refs []checkid.FailureRef
	for _, slot := range []*VerificationSlot{cp.LastTest, cp.LastBuild} {
		if slot == nil {
			continue
		}
		for _, f := range slot.UnresolvedFailures {
			refs = append(refs, toFailureRef(f))
		}
	}
	return checkid.HasLegacyChecks(refs, forRetry)
}

func unmarshalVerificationSlot(raw string, stripPrivate bool) *VerificationSlot {
	var slot VerificationSlot
	if json.Unmarshal([]byte(raw), &slot) != nil {
		var obj map[string]json.RawMessage
		if json.Unmarshal([]byte(raw), &obj) != nil || obj == nil {
			return nil
		}
		if ufRaw, ok := obj["unresolvedFailures"]; ok {
			trimmed := strings.TrimSpace(string(ufRaw))
			if !strings.HasPrefix(trimmed, "[") {
				delete(obj, "unresolvedFailures")
			}
		}
		cleaned, err := json.Marshal(obj)
		if err != nil || json.Unmarshal(cleaned, &slot) != nil {
			return nil
		}
	}
	if len(slot.UnresolvedFailures) > 0 {
		filtered := slot.UnresolvedFailures[:0]
		for _, uf := range slot.UnresolvedFailures {
			if uf.Command == "" && uf.Name == "" && uf.CheckKey == "" && !uf.MissingDetails {
				continue
			}
			if stripPrivate {
				uf.FileScope = ""
				uf.ScopedBatch = false
			}
			filtered = append(filtered, uf)
		}
		slot.UnresolvedFailures = filtered
		if len(filtered) > 0 {
			slot.UnresolvedCount = countUnresolvedFailures(filtered)
		}
	}
	if stripPrivate && slot.PreviousFailure != nil {
		slot.PreviousFailure.FileScope = ""
		slot.PreviousFailure.ScopedBatch = false
	}
	return &slot
}

func classifyBatchKind(fallback, name, cmd string) string {
	combined := name + " " + cmd
	if reBuildBatchCmd.MatchString(combined) {
		return "build"
	}
	if fallback != "" {
		return fallback
	}
	return "test"
}

// ExtractCheckIdentity extracts a normalized check identity including Dart/Flutter suite
// targets and the no-pipe fast path before delegating other tools to checkid.
func ExtractCheckIdentity(kind, name, cmd string) checkid.Identity {
	if kind == "" {
		kind = "test"
	}
	if name != "" {
		name, _ = security.Redact(name)
	}
	if cmd != "" {
		cmd, _ = security.Redact(cmd)
	}
	trimmed := strings.TrimSpace(cmd)
	clauses, _ := checkid.SplitShellClauses(trimmed)
	var chosen string
	for _, c := range clauses {
		stage := stripEnvPrefixSimple(firstPipeStageFast(c))
		if stage == "" || isSetupStageSimple(stage) {
			continue
		}
		chosen = stage
	}
	if chosen == "" {
		chosen = strings.TrimSpace(name)
	}
	toks := tokenizeStageSimple(chosen)
	if len(toks) > 0 {
		head := normalizeExeHead(toks[0])
		rest := toks[1:]
		if isDartTool(head) && slices.Contains(rest, "test") {
			id := checkid.Identity{
				Kind:       kind,
				Tool:       head,
				Subcommand: "test",
			}
			hasFlagOrPipe := false
			for _, arg := range rest {
				if strings.HasPrefix(arg, "-") || strings.ContainsRune(arg, '|') {
					hasFlagOrPipe = true
					break
				}
			}
			if len(rest) > 0 && rest[0] == "test" && !hasFlagOrPipe {
				if len(rest) == 1 {
					id.PathTargets = []string{"test"}
				} else {
					seen := make(map[string]bool)
					for _, p := range rest[1:] {
						np := strings.ReplaceAll(p, "\\", "/")
						np = strings.TrimPrefix(np, "./")
						np = strings.TrimRight(np, "/")
						if np != "" && !seen[np] {
							seen[np] = true
							id.PathTargets = append(id.PathTargets, np)
						}
					}
					sort.Strings(id.PathTargets)
				}
			} else {
				rawRest, _ := json.Marshal(rest)
				sum := sha256.Sum256(rawRest)
				id.Filters = []string{"filter:selection-" + hex.EncodeToString(sum[:])[:24]}
			}
			targets := append([]string(nil), id.PathTargets...)
			targets = append(targets, id.Filters...)
			sort.Strings(targets)
			targetStr := "*"
			if len(targets) > 0 {
				targetStr = strings.Join(targets, "|")
			}
			id.IsBroad = len(id.PathTargets) == 0 && len(id.ScopeSelectors) == 0 && len(id.Filters) == 0
			id.CheckKey = fmt.Sprintf("%s:%s:suite:%s", kind, id.Tool, targetStr)
			return id
		}
	}
	return checkid.ExtractCheckIdentity(kind, name, cmd)
}

// ExtractCheckIdentityWithCwd extracts a normalized check identity scoped by cwdKey.
func ExtractCheckIdentityWithCwd(kind, name, cmd, cwdKey string) checkid.Identity {
	id := ExtractCheckIdentity(kind, name, cmd)
	if cwdKey != "" && id.CheckKey != "" && checkid.CheckDirectory(id.CheckKey) == "" {
		id.CheckKey = cwdKey + id.CheckKey
	}
	return id
}

func isRealVerifyStageOrCommand(cmd string) bool {
	if checkid.IsRealVerifyCommand(cmd) {
		return true
	}
	clauses, _ := checkid.SplitShellClauses(strings.TrimSpace(cmd))
	for _, c := range clauses {
		stage := stripEnvPrefixSimple(firstPipeStageFast(c))
		toks := tokenizeStageSimple(stage)
		if len(toks) > 0 {
			head := normalizeExeHead(toks[0])
			if isDartTool(head) && slices.Contains(toks[1:], "test") {
				return true
			}
		}
	}
	return false
}

func extractCompoundPassIdentities(kind, name, cmd string) []checkid.Identity {
	trimmed := strings.TrimSpace(cmd)
	if trimmed == "" {
		if name == "" {
			return nil
		}
		return []checkid.Identity{ExtractCheckIdentity(kind, name, "")}
	}
	clauses, hasOr := checkid.SplitShellClauses(trimmed)
	if hasOr || len(clauses) <= 1 {
		id := ExtractCheckIdentity(kind, name, trimmed)
		if hasOr && !isRealVerifyStageOrCommand(firstPipeStageFast(clauses[len(clauses)-1])) {
			return nil
		}
		return []checkid.Identity{id}
	}
	var out []checkid.Identity
	seen := make(map[string]bool)
	for _, c := range clauses {
		stage := stripEnvPrefixSimple(firstPipeStageFast(c))
		if stage == "" || isSetupStageSimple(stage) {
			continue
		}
		if !isRealVerifyStageOrCommand(stage) {
			continue
		}
		id := ExtractCheckIdentity(kind, name, stage)
		if id.CheckKey != "" && !seen[id.CheckKey] {
			seen[id.CheckKey] = true
			out = append(out, id)
		}
	}
	if len(out) == 0 {
		return []checkid.Identity{ExtractCheckIdentity(kind, name, trimmed)}
	}
	return out
}

func extractCompoundPassIdentitiesWithCwd(kind, name, cmd, cwdKey string) []checkid.Identity {
	ids := extractCompoundPassIdentities(kind, name, cmd)
	if cwdKey == "" {
		return ids
	}
	for i := range ids {
		if ids[i].CheckKey != "" && checkid.CheckDirectory(ids[i].CheckKey) == "" {
			ids[i].CheckKey = cwdKey + ids[i].CheckKey
		}
	}
	return ids
}

func extractCompoundFailUnresolved(kind string, slot VerificationSlot, cmd, cwd, baseWorktree, nowIso string) []UnresolvedFailure {
	trimmed := strings.TrimSpace(cmd)
	clauses, hasOr := checkid.SplitShellClauses(trimmed)
	if hasOr || len(clauses) <= 1 {
		return nil
	}
	var out []UnresolvedFailure
	seen := make(map[string]bool)
	for _, item := range checkid.ResolveClauseCwds(trimmed, cwd, baseWorktree) {
		stage := item.Stage
		if stage == "" || isSetupStageSimple(stage) || !isRealVerifyStageOrCommand(stage) {
			continue
		}
		fKind := classifyBatchKind(kind, "", stage)
		cwdKey := checkid.CheckDirectoryKey(item.Cwd, baseWorktree)
		id := ExtractCheckIdentityWithCwd(fKind, "", stage, cwdKey)
		if id.CheckKey == "" || seen[id.CheckKey] {
			continue
		}
		seen[id.CheckKey] = true
		fileScope := ""
		if len(stage) >= 137 {
			fileScope = checkid.CheckFileScope(id)
		}
		out = append(out, UnresolvedFailure{
			Kind:           fKind,
			Command:        redactAndPreviewCmd(stage, 140, id.CheckKey),
			CheckKey:       id.CheckKey,
			ExitCode:       slot.ExitCode,
			FailureExcerpt: slot.FailureExcerpt,
			SourceID:       slot.SourceID,
			FileScope:      fileScope,
			At:             nowIso,
		})
	}
	return out
}

func extractCompoundPassIdentitiesWithRawCwd(kind, name, cmd, cwd, baseWorktree string) []checkid.Identity {
	trimmed := strings.TrimSpace(cmd)
	clauses, hasOr := checkid.SplitShellClauses(trimmed)
	if hasOr || len(clauses) <= 1 {
		effDir := checkid.ResolveCommandCwd(trimmed, cwd, baseWorktree)
		cwdKey := checkid.CheckDirectoryKey(effDir, baseWorktree)
		return extractCompoundPassIdentitiesWithCwd(kind, name, cmd, cwdKey)
	}
	var out []checkid.Identity
	seen := make(map[string]bool)
	for _, item := range checkid.ResolveClauseCwds(trimmed, cwd, baseWorktree) {
		stage := item.Stage
		if stage == "" || isSetupStageSimple(stage) || !isRealVerifyStageOrCommand(stage) {
			continue
		}
		cwdKey := checkid.CheckDirectoryKey(item.Cwd, baseWorktree)
		id := ExtractCheckIdentityWithCwd(kind, "", stage, cwdKey)
		if id.CheckKey != "" && !seen[id.CheckKey] {
			seen[id.CheckKey] = true
			out = append(out, id)
		}
	}
	if len(out) == 0 {
		effDir := checkid.ResolveCommandCwd(trimmed, cwd, baseWorktree)
		cwdKey := checkid.CheckDirectoryKey(effDir, baseWorktree)
		return extractCompoundPassIdentitiesWithCwd(kind, name, trimmed, cwdKey)
	}
	return out
}

func extractBatchCheckIdentities(commands []BatchCheckItem, passing bool, baseWorktree string) (identities []checkid.Identity, batchKeys []string, stored []BatchCheckItem) {
	seenKey := make(map[string]bool)
	for _, item := range commands {
		name := strings.TrimSpace(item.Name)
		cmd := strings.TrimSpace(item.Command)
		if name == "" && cmd == "" {
			continue
		}
		kind := classifyBatchKind("test", name, cmd)
		if passing {
			for _, id := range extractCompoundPassIdentitiesWithRawCwd(kind, name, cmd, item.Cwd, baseWorktree) {
				if !seenKey[id.CheckKey] {
					seenKey[id.CheckKey] = true
					identities = append(identities, id)
					batchKeys = append(batchKeys, id.CheckKey)
				}
			}
			continue
		}
		effDir := checkid.ResolveCommandCwd(cmd, item.Cwd, baseWorktree)
		cwdKey := checkid.CheckDirectoryKey(effDir, baseWorktree)
		id := ExtractCheckIdentityWithCwd(kind, name, cmd, cwdKey)
		if seenKey[id.CheckKey] {
			continue
		}
		seenKey[id.CheckKey] = true
		identities = append(identities, id)
		batchKeys = append(batchKeys, id.CheckKey)
		if len(stored) < 12 {
			stored = append(stored, BatchCheckItem{
				Name:    redactAndTruncate(name, 60),
				Command: redactAndPreviewCmd(cmd, 120, id.CheckKey),
			})
		}
	}
	return identities, batchKeys, stored
}

// IsAdhocProbe reports whether failure is a non-verification ad-hoc probe rather than a real check suite.
func IsAdhocProbe(failure UnresolvedFailure, afterSuite bool) bool {
	return checkid.IsAdhocProbe(failure.Kind, failure.Name, failure.Command, failure.MissingDetails, afterSuite)
}

func checkResolution(passes []checkid.Identity, batch bool) func(UnresolvedFailure) bool {
	fn := checkid.CheckResolution(passes, batch)
	return func(failure UnresolvedFailure) bool {
		ref := toFailureRef(failure)
		if failure.MissingDetails && len(failure.BatchKeys) == 0 && len(failure.BatchCommands) == 0 && failure.BatchTotalCount == 0 && failure.CheckKey != "" {
			// Individual unaccounted check from a partial run_checks receipt resolves by its own key.
			ref.MissingDetails = false
		}
		return fn(ref)
	}
}

// GetReadHistoryMeta reads the persisted read_history:<convID> metadata index from SQLite meta.
func (q Q) GetReadHistoryMeta(convID string) (string, bool) {
	if q.qe == nil || strings.TrimSpace(convID) == "" {
		return "", false
	}
	var val string
	err := q.qe.QueryRow("SELECT value FROM meta WHERE key = ?", "read_history:"+strings.TrimSpace(convID)).Scan(&val)
	if err != nil || strings.TrimSpace(val) == "" {
		return "", false
	}
	return val, true
}

// SetReadHistoryMeta persists the read_history:<convID> metadata index (pointers/hashes only, never content).
func (q Q) SetReadHistoryMeta(convID, val string) error {
	if q.qe == nil || strings.TrimSpace(convID) == "" {
		return nil
	}
	_, err := q.qe.Exec(`
		INSERT INTO meta(key, value) VALUES (?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value
	`, "read_history:"+strings.TrimSpace(convID), val)
	return err
}

func redactAndTruncate(s string, maxBytes int) string {
	if s == "" || maxBytes <= 0 {
		return ""
	}
	redacted, _ := security.Redact(s)
	return utf8cap.Truncate(redacted, maxBytes)
}

func redactAndPreviewCmd(cmd string, budget int, checkKey string) string {
	if cmd == "" || budget <= 0 {
		return ""
	}
	redacted, _ := security.Redact(cmd)
	return utf8cap.CheckCommandPreview(redacted, budget, checkKey)
}

func redactBatchItems(items []BatchCheckItem) []BatchCheckItem {
	if len(items) == 0 {
		return items
	}
	out := make([]BatchCheckItem, len(items))
	for i, it := range items {
		cp := it
		if cp.Name != "" {
			cp.Name, _ = security.Redact(cp.Name)
		}
		if cp.Command != "" {
			cp.Command, _ = security.Redact(cp.Command)
		}
		if cp.FailureExcerpt != "" {
			cp.FailureExcerpt, _ = security.Redact(cp.FailureExcerpt)
		}
		out[i] = cp
	}
	return out
}

func redactStringSlice(items []string) []string {
	if len(items) == 0 {
		return items
	}
	out := make([]string, len(items))
	for i, s := range items {
		if s != "" {
			out[i], _ = security.Redact(s)
		}
	}
	return out
}

func redactUnresolvedFailure(f UnresolvedFailure) UnresolvedFailure {
	cp := f
	if cp.Name != "" {
		cp.Name, _ = security.Redact(cp.Name)
	}
	if cp.Command != "" {
		cp.Command, _ = security.Redact(cp.Command)
	}
	if cp.CheckKey != "" {
		cp.CheckKey, _ = security.Redact(cp.CheckKey)
	}
	if cp.Summary != "" {
		cp.Summary, _ = security.Redact(cp.Summary)
	}
	if cp.FailureExcerpt != "" {
		cp.FailureExcerpt, _ = security.Redact(cp.FailureExcerpt)
	}
	if len(cp.BatchKeys) > 0 {
		cp.BatchKeys = redactStringSlice(cp.BatchKeys)
	}
	if len(cp.BatchCommands) > 0 {
		cp.BatchCommands = redactBatchItems(cp.BatchCommands)
	}
	return cp
}

func redactVerificationSlot(slot *VerificationSlot) *VerificationSlot {
	if slot == nil {
		return nil
	}
	cp := *slot
	if cp.Command != "" {
		cp.Command, _ = security.Redact(cp.Command)
	}
	if cp.Name != "" {
		cp.Name, _ = security.Redact(cp.Name)
	}
	if cp.CheckKey != "" {
		cp.CheckKey, _ = security.Redact(cp.CheckKey)
	}
	if cp.Summary != "" {
		cp.Summary, _ = security.Redact(cp.Summary)
	}
	if cp.FailureExcerpt != "" {
		cp.FailureExcerpt, _ = security.Redact(cp.FailureExcerpt)
	}
	if len(cp.BatchKeys) > 0 {
		cp.BatchKeys = redactStringSlice(cp.BatchKeys)
	}
	if len(cp.BatchCommands) > 0 {
		cp.BatchCommands = redactBatchItems(cp.BatchCommands)
	}
	if len(cp.UnresolvedFailures) > 0 {
		redacted := make([]UnresolvedFailure, len(cp.UnresolvedFailures))
		for i, uf := range cp.UnresolvedFailures {
			redacted[i] = redactUnresolvedFailure(uf)
		}
		cp.UnresolvedFailures = redacted
	}
	if cp.PreviousFailure != nil {
		pf := redactUnresolvedFailure(*cp.PreviousFailure)
		cp.PreviousFailure = &pf
	}
	return &cp
}

// RedactSessionCheckpoint returns a copy of cp with secrets redacted across all
// user-facing verification command, name, summary, and excerpt fields.
func RedactSessionCheckpoint(cp SessionCheckpoint) SessionCheckpoint {
	out := cp
	out.LastTest = redactVerificationSlot(cp.LastTest)
	out.LastBuild = redactVerificationSlot(cp.LastBuild)
	return out
}
