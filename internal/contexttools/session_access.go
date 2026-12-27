package contexttools

import (
	"context"
	"errors"
	"path/filepath"
	"strings"

	"agy-dart/internal/identity"
	"agy-dart/internal/mcp"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
	"agy-dart/internal/workspace"
)

// target selects ordinary rows. Only owner can open a transcript, issue a
// private handle, expand the family or change a named session's read state.
type sessionRead struct {
	root      pathutil.ConfirmedRoot
	target    identity.SessionID
	owner     identity.ConvID
	confirmed bool
}

var errUnverified = errors.New("workspace unverified for this session")

func (d Deps) resolveRead(ctx context.Context, c mcp.Call, q store.Q, cwd, query, scope string, requireRoot bool) (sessionRead, error) {
	if scope == "all" {
		cr, confirmed, err := d.resolveCwd(ctx, c, cwd, requireRoot)
		sid, _ := d.resolveSession(c, cr, true, "", "")
		return sessionRead{root: cr, target: sid, confirmed: confirmed}, err
	}
	r := d.Workspace
	if r == nil {
		r = workspace.NewResolver(nil, d.env())
	}
	host, err := r.HostRoot(ctx, c.Session)
	if err != nil {
		return sessionRead{}, err
	}
	cr, confirmed := host.Root, host.Confirmed
	sid, direct := d.resolveSession(c, cr, false, query, "")
	if query != "" && identity.SanitizeConvID(query) == "" {
		return sessionRead{}, errUnverified
	}
	if direct != "" {
		sw, bound, err := store.GetMeta(q, store.KeySessionWorkspace(direct))
		if err != nil {
			return sessionRead{}, errUnverified
		}
		if bound {
			if !filepath.IsAbs(sw.Dir()) {
				return sessionRead{}, errUnverified
			}
			binding, err := pathutil.ConfirmRoot(sw.Dir())
			if err != nil || pathutil.InsideInstalledPlugin(binding.Real()) ||
				(confirmed && pathutil.Key(binding.Real()) != pathutil.Key(cr.Real())) {
				return sessionRead{}, errUnverified
			}
			// Keep the trusted alias together with its real directory, whichever
			// of the host or Hook supplied it.
			if !confirmed || pathutil.Key(cr.Logical()) == pathutil.Key(cr.Real()) {
				cr = binding
			}
			confirmed = true
		}
	}
	// A model path may narrow a request, but cannot supply a missing host root.
	if strings.TrimSpace(cwd) != "" {
		requested, _, err := d.resolveCwd(ctx, c, cwd, false)
		if err != nil {
			return sessionRead{}, err
		}
		if pathutil.Key(requested.Real()) != pathutil.Key(cr.Real()) {
			return sessionRead{}, errUnverified
		}
	}
	if !confirmed && (host.InsidePlugin || scope == "worktree" || (requireRoot && cwd == "")) {
		return sessionRead{}, errUnverified
	}
	a := sessionRead{root: cr, confirmed: confirmed, target: sid}
	if direct != "" && sid == identity.SessionID(direct) {
		if confirmed {
			a.owner = direct
		}
	} else if !isAnonymousSession(sid) {
		sw, bound, err := store.GetMeta(q, store.KeySessionWorkspace(identity.ConvID(sid)))
		// Clients without conversation metadata (DSH) may read ordinary rows
		// in the process workspace. A target binding cannot select a new root.
		if err != nil || (direct != "" && !bound) || (bound && (!filepath.IsAbs(sw.Dir()) || !rhSameCwd(string(cr.Logical()), sw.Dir()))) {
			return sessionRead{}, errUnverified
		}
	}
	return a, nil
}
