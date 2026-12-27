package sidecar

import (
	"context"
	"net/http"

	"agy-dart/internal/identity"
	"agy-dart/internal/memorybank"
	"agy-dart/internal/store"
)

// Resolve both paths again at confirmation. Client paths are preconditions,
// never filesystem inputs or a substitute for a Hook workspace binding.
func (s *Service) memoryMigration(id string) (*memorybank.Bank, *MemoryMigration) {
	cid := identity.SanitizeConvID(id)
	if cid == "" || s.deps.DB == nil {
		return nil, nil
	}
	sw, ok, err := store.GetMeta(s.deps.DB.Q, store.KeySessionWorkspace(cid))
	if err != nil || !ok || sw.Dir() == "" {
		return nil, nil
	}
	cfg := s.loadConfigSnapshot(sw.Dir())
	bank, err := memorybank.ForWorkspace(sw.Dir(), s.deps.Env.Home(), cfg.MemoryDir)
	if err != nil {
		return nil, nil
	}
	source, blocked := bank.PendingMigration()
	if source == "" {
		return nil, nil
	}
	return bank, &MemoryMigration{SessionID: string(cid), Source: source, Destination: string(bank.Root()), Blocked: blocked}
}

func (s *Service) handleMemoryMigrate(ctx context.Context, _ *http.Request, data map[string]any) (any, error) {
	if data["confirm"] != true {
		return nil, badRequest("Confirm the displayed memory migration first")
	}
	bank, plan := s.memoryMigration(strField(data, "sessionId"))
	if plan == nil || plan.Blocked || plan.Source != strField(data, "source") || plan.Destination != strField(data, "destination") {
		return nil, badRequest("Memory locations unavailable or changed. Refresh the dashboard.")
	}
	if err := bank.MigrateLegacy(ctx); err != nil {
		return nil, err
	}
	return OkResponse{OK: true}, nil
}
