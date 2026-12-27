package installer

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"agy-dart/internal/config"
	"agy-dart/internal/pathutil"
)

type destination struct {
	Layout
	Target
}

// Scope is the global Antigravity install plus the same explicit profile
// locations as v1. A directory discovered by diagnostics alone is not owned.
func destinations(env config.Env, l Layout, targets []Target, o Options) (out []destination, skipped []string) {
	for _, t := range targets {
		out = append(out, destination{l, t})
		if t.Name() != TargetAgy || o.Project != "" || o.NoSyncHosts {
			continue
		}
		if env == nil {
			env = config.OSEnv()
		}
		seen := map[string]bool{normFileKey(l.PluginRoot): true}
		add := func(root string) {
			p := pathutil.Abs(filepath.Clean(root))
			key := normFileKey(p)
			if seen[key] {
				return
			}
			seen[key] = true
			if !filepath.IsAbs(root) || filepath.VolumeName(root) != "" && strings.HasPrefix(root, `\\`) || guardNoSymlinkChain(root) != nil {
				skipped = append(skipped, root)
				return
			}
			s := l
			s.PluginRoot = p
			s.PluginBin = pathutil.Abs(filepath.Join(root, "bin", binaryFileName()))
			if !canSyncHost(l, s) {
				skipped = append(skipped, root)
				return
			}
			out = append(out, destination{s, t})
		}
		isDir := func(path string) bool { st, e := os.Lstat(path); return e == nil && st.IsDir() }
		if h, _ := env.Lookup("GEMINI_HOME"); h != "" && filepath.IsAbs(h) && isDir(h) {
			cfg := filepath.Join(h, ".gemini", "config")
			if direct := filepath.Join(h, "config"); isDir(direct) && !isDir(cfg) {
				cfg = direct
			}
			add(filepath.Join(cfg, "plugins", "agy-dart"))
		}
		t3 := filepath.Join(string(l.Home), ".t3", "userdata", "providers", "antigravity")
		if guardNoSymlinkChain(t3) != nil {
			continue
		}
		profiles, _ := os.ReadDir(t3)
		for _, d := range profiles {
			if !d.IsDir() || strings.HasPrefix(d.Name(), ".") {
				continue
			}
			profile := filepath.Join(t3, d.Name())
			dir := filepath.Join(profile, "plugins")
			if !isDir(dir) || isDir(filepath.Join(profile, ".gemini")) {
				dir = filepath.Join(profile, ".gemini", "config", "plugins")
			}
			add(filepath.Join(dir, "agy-dart"))
		}
	}
	return out, skipped
}

func canSyncHost(primary, secondary Layout) bool {
	root := string(secondary.PluginRoot)
	items, err := os.ReadDir(root)
	if errors.Is(err, os.ErrNotExist) || err == nil && len(items) == 0 {
		return true
	}
	if err != nil {
		return false
	}
	raw, err := readFileSafe(pathutil.Abs(filepath.Join(root, "plugin.json")))
	if err == nil {
		var m struct{ Name string }
		if json.Unmarshal(raw, &m) != nil || m.Name != "agy-dart" {
			return false
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return false
	}
	if j, err := LoadJournal(journalPathFor(secondary, TargetAgy)); err == nil && j.Files[normFileKey(secondary.PluginBin)].Path != "" {
		return true
	}
	// V1 marks synchronized copies explicitly. Never trust this marker as
	// authority for deletion of arbitrary files listed by an older installer.
	marker, err := readFileSafe(pathutil.Abs(filepath.Join(root, ".agy-dart-sync.json")))
	var owner struct {
		Primary, Target string
		Files           []string
	}
	return err == nil && json.Unmarshal(marker, &owner) == nil && owner.Files != nil &&
		normFileKey(pathutil.Abs(owner.Primary)) == normFileKey(primary.PluginRoot) &&
		normFileKey(pathutil.Abs(owner.Target)) == normFileKey(secondary.PluginRoot)
}
