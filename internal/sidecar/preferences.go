package sidecar

import (
	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/store"
	"agy-dart/internal/update"
	"context"
	"math"
	"net/http"
	"strings"
	"time"
)

func settingSession(data map[string]any) (identity.SessionID, error) {
	if err := validateStringFields(data, "scope", "conversationId", "sessionId"); err != nil {
		return "", err
	}
	if strField(data, "scope") == "" && strField(data, "conversationId") == "" && strField(data, "sessionId") == "" {
		return "all", nil
	}
	scope, sess, err := resolveSessionScope(data)
	if scope == "conversation" && isReservedPurgeScopeToken(strings.ToLower(strings.TrimSpace(string(sess)))) {
		return "", badRequest("Invalid conversation for preference")
	}
	return sess, err
}

func (s *Service) changeSetting(ctx context.Context, data map[string]any, key string) (store.Preferences, error) {
	var result store.Preferences
	sess, err := settingSession(data)
	if err != nil {
		return result, err
	}
	if s.deps.DB == nil {
		return result, &apiError{status: 503, message: "Database unavailable; settings unchanged"}
	}
	cfg := s.loadConfigSnapshot("")
	err = s.deps.DB.Update(ctx, func(tx *store.Tx) error {
		p, err := tx.Preferences(sess, cfg)
		if err != nil {
			return err
		}
		switch key {
		case "cutoff":
			num, ok := data["cutoffBytes"].(float64)
			if !ok || math.Trunc(num) != num || num < 0 || num > math.MaxInt32 {
				return badRequest("cutoffBytes must be a finite non-negative integer within range")
			}
			err = tx.SavePreference(sess, key, int(num))
		case "exemptions":
			err = tx.SetExemptions(sess, p, strField(data, "action"), strField(data, "ext"))
		default:
			prev, field := p.Config.CLIFilter, "enabled"
			switch key {
			case "paused":
				prev, field = p.Paused, "paused"
			case "read_dedup":
				prev = p.Config.ReadDedup
			case "auto_update:install":
				prev = p.Config.AutoUpdateInstall
			}
			v, has, e := boolField(data, field)
			if e != nil {
				return e
			}
			if !has {
				v = !prev
			}
			if key == "auto_update:install" {
				if !has {
					return badRequest("enabled is required")
				}
				if v && (!s.autoUpdateAvailable() || !cfg.AutoUpdateCheck || cfg.SourceOf("autoUpdateInstall") >= config.SourceEnvLegacy && !cfg.AutoUpdateInstall) {
					return badRequest("Automatic installation is unavailable")
				}
			}
			err = tx.SavePreference(sess, key, v)
		}
		if err != nil {
			return err
		}
		result, err = tx.Preferences(sess, cfg)
		return err
	})
	return result, err
}

func (s *Service) handleCutoff(ctx context.Context, _ *http.Request, data map[string]any) (any, error) {
	p, err := s.changeSetting(ctx, data, "cutoff")
	return CutoffResponse{OK: err == nil, CutoffBytes: p.Config.MaxReadBytes}, err
}
func (s *Service) handleExemptions(ctx context.Context, _ *http.Request, data map[string]any) (any, error) {
	if err := validateStringFields(data, "action", "ext"); err != nil {
		return nil, err
	}
	var p store.Preferences
	var err error
	if strField(data, "action") == "" {
		sess, e := settingSession(data)
		if e != nil {
			return nil, e
		}
		var q store.Q
		if s.deps.DB != nil {
			q = s.deps.DB.Q
		}
		p, err = q.Preferences(sess, s.loadConfigSnapshot(""))
	} else {
		p, err = s.changeSetting(ctx, data, "exemptions")
	}
	return ExemptionsResponse{OK: err == nil, Exemptions: p.Custom, ActiveCategories: p.Categories}, err
}
func (s *Service) handleToggleActive(ctx context.Context, _ *http.Request, data map[string]any) (any, error) {
	p, err := s.changeSetting(ctx, data, "paused")
	return ToggleActiveResponse{OK: err == nil, Paused: p.Paused}, err
}
func (s *Service) handleCLIFilter(ctx context.Context, _ *http.Request, data map[string]any) (any, error) {
	p, err := s.changeSetting(ctx, data, "cli_filter")
	return ToggleEnabledResponse{OK: err == nil, Enabled: p.Config.CLIFilter}, err
}
func (s *Service) handleReadDedup(ctx context.Context, _ *http.Request, data map[string]any) (any, error) {
	p, err := s.changeSetting(ctx, data, "read_dedup")
	return ToggleEnabledResponse{OK: err == nil, Enabled: p.Config.ReadDedup}, err
}
func (s *Service) handleAutoUpdate(ctx context.Context, _ *http.Request, data map[string]any) (any, error) {
	if err := validateStringFields(data, "source"); err != nil {
		return nil, err
	}
	p, err := s.changeSetting(ctx, data, "auto_update:install")
	return ToggleEnabledResponse{OK: err == nil, Enabled: p.Config.AutoUpdateInstall}, err
}
func (s *Service) autoUpdateAvailable() bool {
	if s.deps.Update == nil {
		return false
	}
	v, err := update.ParseSemVer(s.deps.Update.State().CurrentVersion)
	return err == nil && len(v.Pre) == 0
}

// The beta lane never starts background installs. Re-read consent after the
// manifest request so an opt-out during a slow check still takes effect.
func (s *Service) runAutoUpdates(ctx context.Context) {
	timer := time.NewTicker(30 * time.Minute)
	defer timer.Stop()
	enabled := func() bool {
		prefs, err := s.deps.DB.Preferences("all", s.loadConfigSnapshot(""))
		return err == nil && prefs.Config.AutoUpdateInstall
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			if s.deps.Update.TryAutomatic(ctx, enabled) {
				if s.deps.OnRestart != nil {
					s.deps.OnRestart()
				}
				return
			}
		}
	}
}
