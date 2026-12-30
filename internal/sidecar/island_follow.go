package sidecar

import (
	"path/filepath"
	"strings"
	"sync"

	"agy-dart/internal/config"
	"agy-dart/internal/hostapi"
	"agy-dart/internal/identity"
	"agy-dart/internal/lease"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
	"agy-dart/internal/watchdog"
)

// Shared by snapshot and stream clients. A pinned client's target is never a
// focus event, even while the desktop is switching conversations behind it.
type islandFollow struct {
	mu       sync.Mutex
	dir      pathutil.Abs
	views    *hostapi.BurstTracker
	previous identity.ConvID
	viewMs   int64
	anchorMs int64
}

func islandAnnotationsDir(deps ServiceDeps) pathutil.Abs {
	env := deps.Env
	raw, _ := env.Lookup("AGY_DART_ANNOTATIONS_DIR")
	if strings.TrimSpace(raw) == "" {
		if db, _ := env.Lookup("AGY_DART_SUMMARY_DB_PATH"); strings.TrimSpace(db) != "" {
			raw = filepath.Join(filepath.Dir(strings.TrimSpace(db)), "annotations")
		} else {
			// Isolated stores must not follow conversations from the user's profile.
			defaultDB := (config.Snapshot{}).EffectiveDBPath(env)
			if defaultDB == "" || pathutil.Key(pathutil.Abs(deps.DB.DBPath())) != pathutil.Key(pathutil.Abs(defaultDB)) {
				return ""
			}
			root, _ := env.Lookup("ANTIGRAVITY_GEMINI_DIR")
			if strings.TrimSpace(root) == "" {
				root = filepath.Join(env.Home(), ".gemini")
			}
			raw = filepath.Join(strings.TrimSpace(root), "antigravity", "annotations")
		}
	}
	raw = strings.TrimSpace(raw)
	if !filepath.IsAbs(raw) || strings.HasPrefix(filepath.ToSlash(raw), "//") {
		return ""
	}
	return pathutil.Abs(filepath.Clean(raw))
}

// A worker can be known to the session-start hook before the next Watchdog tick.
func (s *Service) islandPrimary(id identity.ConvID, byID map[identity.ConvID]watchdog.SessionStatus) (lease.Lease, bool) {
	if isReservedIslandConvID(string(id)) || !isSafeConvIDValue(string(id)) || byID[id].IsSubagent {
		return lease.Lease{}, false
	}
	var l lease.Lease
	if db := s.deps.DB; db != nil {
		l, _, _ = store.GetMeta(db.Q, store.KeyWatchdogLease(id))
		if l.IsSubagent {
			return lease.Lease{}, false
		}
		if sw, ok, _ := store.GetMeta(db.Q, store.KeySessionWorkspace(id)); ok && sw.IsSubagent {
			return lease.Lease{}, false
		}
	}
	if s.deps.Host != nil {
		sum, _ := s.deps.Host.Summary(id)
		if sum.IsSubagent || sum.Archived || sum.Killed {
			return lease.Lease{}, false
		}
	}
	return l, true
}

// Session updates include tool progress and keepalives. Only a view change or
// a more recent user turn can take focus away from the viewed conversation.
func (s *Service) followedIslandConversation(sessions []watchdog.SessionStatus, byID map[identity.ConvID]watchdog.SessionStatus) string {
	f := &s.follow
	f.mu.Lock()
	defer f.mu.Unlock()
	view, _ := f.views.ActiveView(f.dir, f.previous, func(id identity.ConvID) bool {
		_, ok := s.islandPrimary(id, byID)
		return ok
	})
	best, ts := view.ConvID, view.ViewMs
	// As in the desktop client, tolerate up to 500 ms of skew against an
	// already observed turn. Never grant this grace to a rejected old view.
	if ts > 0 && ts >= f.anchorMs-500 && (ts > f.viewMs || best == f.previous) {
		ts = max(ts, f.anchorMs)
	}
	db := s.deps.DB
	if db != nil {
		if pt, ok, _ := store.GetMeta(db.Q, store.KeyLastPrimaryTurn()); ok && pt.UpdatedTs > ts {
			ptID := identity.ConvID(pt.ConversationID)
			if !f.views.IsSideQuestion(ptID) {
				if _, primary := s.islandPrimary(ptID, byID); primary {
					best, ts = ptID, pt.UpdatedTs
				}
			}
		}
	}

	var idle, busy identity.ConvID
	for _, st := range sessions { // sorted by descending lease update time
		if best != "" && st.UpdatedTs <= ts {
			break
		}
		if st.IsSubagent || st.Subphase == "stale_cleanup" || st.Subphase == "disabled" || f.views.IsSideQuestion(st.ConversationID) {
			continue
		}
		l, primary := s.islandPrimary(st.ConversationID, byID)
		if !primary {
			continue
		}
		if l.LastUserTurnTs > ts {
			best, ts = st.ConversationID, l.LastUserTurnTs
		} else if !l.LastTurnSynthetic && st.Phase != lease.Idle && busy == "" {
			busy = st.ConversationID
		} else if idle == "" {
			idle = st.ConversationID
		}
	}
	if best == "" {
		best = busy
	}
	if best == "" {
		best = idle
	}
	f.previous, f.viewMs, f.anchorMs = best, view.ViewMs, ts
	return string(best)
}
