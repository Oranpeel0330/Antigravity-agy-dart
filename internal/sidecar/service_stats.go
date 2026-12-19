package sidecar

import (
	"context"
	"net/http"
	"os"
	"strings"

	"agy-dart/internal/buildinfo"
	"agy-dart/internal/coexist"
	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/quota"
	"agy-dart/internal/store"
)

func resolveSessionScope(data map[string]any) (scope string, sess identity.SessionID) {
	rawScope := strings.ToLower(strings.TrimSpace(strField(data, "scope")))
	convID := strField(data, "conversationId")
	sessID := strField(data, "sessionId")
	sessLower := strings.ToLower(strings.TrimSpace(sessID))
	switch rawScope {
	case "all", "lifetime":
		return "lifetime", identity.SessionID("all")
	case "app", "session":
		return "app", identity.SessionID("app")
	case "":
		if sessLower == "all" || sessLower == "lifetime" {
			return "lifetime", identity.SessionID("all")
		}
		if sessLower == "app" || sessLower == "session" {
			return "app", identity.SessionID("app")
		}
	case "conversation":
		if convID == "" {
			switch sessLower {
			case "all", "lifetime", "app", "session":
				return "conversation", identity.SessionID("default")
			}
		}
	}
	if convID != "" {
		return "conversation", identity.SessionID(convID)
	}
	if sessID != "" {
		return "conversation", identity.SessionID(sessID)
	}
	return "conversation", identity.SessionID("default")
}

func (s *Service) loadConfigSnapshot(wsDir string) config.Snapshot {
	if s.deps.Config != nil {
		if wsDir != "" {
			return s.deps.Config.CurrentForWorkspace(wsDir)
		}
		return s.deps.Config.Current()
	}
	if wsDir != "" {
		return config.LoadWithWorkspace(s.deps.Env, wsDir)
	}
	return config.Load(s.deps.Env)
}

func (s *Service) resolveToolLoading(workspaceDir string) string {
	wsDir := strings.TrimSpace(workspaceDir)
	if wsDir == "" {
		wsDir = strings.TrimSpace(s.deps.Env.Cwd())
	}
	snap := s.loadConfigSnapshot(wsDir)
	if wsDir == "" {
		if def := strings.TrimSpace(snap.DefaultCwd); def != "" {
			wsDir = def
			snap = s.loadConfigSnapshot(wsDir)
		}
	}
	if snap.SourceOf("toolLoading") != config.SourceDefault && strings.TrimSpace(snap.ToolLoading) != "" {
		return snap.ToolLoading
	}
	cfgDir := ""
	if v, ok := s.deps.Env.Lookup("ANTIGRAVITY_CONFIG_DIR"); ok && strings.TrimSpace(v) != "" {
		cfgDir = strings.TrimSpace(v)
	} else if v, ok := s.deps.Env.Lookup("GEMINI_CONFIG_DIR"); ok && strings.TrimSpace(v) != "" {
		cfgDir = strings.TrimSpace(v)
	}
	execPath, _ := os.Executable()
	pluginDirs := coexist.DiscoverPluginDirs(coexist.DiscoverOptions{
		HomeDir:      strings.TrimSpace(s.deps.Env.Home()),
		ConfigDir:    cfgDir,
		WorkspaceDir: wsDir,
		ExecPath:     execPath,
	})
	if detected, ok := coexist.DetectToolLoadingFromMCPConfigs(pluginDirs); ok {
		return detected
	}
	if strings.TrimSpace(snap.ToolLoading) != "" {
		return snap.ToolLoading
	}
	return "fast-eager"
}

func (s *Service) handleStats(ctx context.Context, _ *http.Request, data map[string]any) (any, error) {
	if err := validateStringFields(data, "scope", "conversationId", "sessionId", "cwd"); err != nil {
		return nil, err
	}
	scope, sess := resolveSessionScope(data)
	var sinceTs int64
	if scope == "app" {
		sinceTs = s.startedTs
	}
	toolLoading := s.resolveToolLoading(strField(data, "cwd"))
	var stats store.DBStats
	var roi store.ROIReport
	var netROI store.NetROIReport
	if s.deps.DB != nil {
		if st, err := s.deps.DB.Q.Stats(sess, sinceTs); err == nil {
			stats = st
		}
		if r, err := s.deps.DB.Q.FeatureROI(sess, sinceTs); err == nil {
			roi = r
		}
		if nr, err := s.deps.DB.Q.NetROIWithOptions(sess, sinceTs, store.NetROIOptions{
			CurrentToolLoading: toolLoading,
		}); err == nil {
			netROI = nr
		}
	} else {
		netROI = store.DefaultNetROIReport(sess, store.NetROIOptions{
			CurrentToolLoading: toolLoading,
		})
	}
	if roi.Features == nil {
		roi.Features = map[string]store.FeatureROIMetric{}
	}
	var qSnap quota.Snapshot
	if s.deps.Quota != nil {
		qSnap = s.deps.Quota.Snapshot(ctx)
	}
	s.mu.Lock()
	paused := s.paused
	cliFilter := s.cliFilter
	readDedup := s.readDedup
	s.mu.Unlock()
	return StatsResponse{
		OK:         true,
		Scope:      scope,
		SessionID:  string(sess),
		Version:    buildinfo.Version,
		Stats:      stats,
		FeatureROI: roi,
		NetROI:     netROI,
		Quota:      qSnap,
		Paused:     paused,
		CLIFilter:  cliFilter,
		ReadDedup:  readDedup,
	}, nil
}
