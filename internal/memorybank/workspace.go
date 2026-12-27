package memorybank

import (
	"path/filepath"
	"runtime"
	"strings"

	"agy-dart/internal/pathutil"
	"agy-dart/internal/security"
)

// ForWorkspace resolves relative configuration against the project, even when
// the caller runs in a plugin directory. An explicit directory always wins.
func ForWorkspace(workspace, home, custom string, opts ...Option) (*Bank, error) {
	if !filepath.IsAbs(workspace) {
		return nil, ErrInvalidRoot
	}
	cr, err := pathutil.ConfirmRoot(workspace)
	if err != nil {
		return nil, err
	}
	ws := string(cr.Real())
	dir := strings.TrimSpace(custom)
	useDefault := dir == ""
	if useDefault {
		dir = filepath.Join(ws, ".agy-dart", "memory")
	} else {
		if dir == "~" || strings.HasPrefix(dir, "//") || strings.HasPrefix(dir, `\\`) {
			return nil, ErrInvalidRoot
		}
		dir = pathutil.ExpandHome(dir, home)
		if !filepath.IsAbs(dir) {
			dir = filepath.Join(ws, dir)
			if !pathutil.Contains(cr.Real(), pathutil.Abs(dir)) {
				return nil, ErrInvalidRoot
			}
		}
		dir = filepath.Clean(dir)
		if pathutil.Contains(pathutil.Abs(dir), pathutil.Abs(home)) || security.IsSensitivePath(dir) {
			return nil, ErrInvalidRoot
		}
	}
	b, err := New(dir, opts...)
	if err != nil {
		return nil, err
	}
	b.workspace = string(cr.Logical())
	if useDefault && filepath.IsAbs(home) {
		// v1.22 hashes the native, canonical path (lowercase on Windows).
		hashInput := ws
		if runtime.GOOS == "windows" {
			hashInput = strings.ToLower(ws)
		}
		hash := sha256Hex12(hashInput)
		slug := cleanSlug(strings.ToLower(filepath.Base(ws)), 0)
		if slug == "" {
			slug = "workspace"
		}
		b.legacyDir = filepath.Join(home, ".agy-dart", "memory", slug[:min(32, len(slug))]+"-"+hash)
	}
	return b, nil
}
