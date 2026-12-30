package devtools

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"

	"agy-dart/internal/config"
	"agy-dart/internal/identity"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/store"
)

type CLIAuditOptions struct {
	Days           int
	Scope          string
	SessionID      string
	JSON           bool
	NowMs          int64
	Discover       bool
	SuggestFilters bool
	Recent         int
	Workspace      string
	BrainRoots     []string
	MaxBudgetMs    int
}

func CLIAuditHelp() string {
	return `Usage: agy-dart audit cli [options]

Default mode (without --discover):
  Read-only signed net-savings ledger for cli_filter events stored in SQLite.
  Performs zero transcript scanning. Negative net savings (output inflation) are
  preserved verbatim; legacy rows missing output_bytes and incomplete captures
  (bytes > 0, sandbox_bytes = 0) are isolated.

Discover mode (--discover):
  Read-only bounded offline transcript scan that classifies shell tool calls into
  filtered, exempt, missed (paired complete output ranked by redacted command family),
  and insufficient (unpaired, ambiguous, or truncated/spilled output). Never re-runs
  commands and never modifies filters.json.

Options:
  --days <N>                   Lookback window in days (default: 14, max: 365)
  --scope <all|app|conversation>
                               Aggregation scope for ledger mode (default: all)
  --session <ID>               Conversation/session ID when --scope conversation
  --discover                   Run bounded offline transcript discovery audit
  --recent <N>                 Max recent sessions to scan in --discover mode (default: 40, max: 200)
  --workspace, -w <dir>        Filter discovered sessions by workspace path (--discover)
  --brain-root <dir>           Override transcript brain root directory (--discover, repeatable)
  --suggest-filters            Emit read-only validated filters.json draft for top missed families (requires --discover)
  --json                       Emit JSON report
  -h, --help                   Show this help`
}

func AuditCLI(_ context.Context, env config.Env, opts CLIAuditOptions) (store.CLIStatsReport, error) {
	if env == nil {
		env = config.OSEnv()
	}
	scope := strings.TrimSpace(opts.Scope)
	if scope == "" {
		scope = "all"
	}
	sess := strings.TrimSpace(opts.SessionID)
	if sess == "" && strings.EqualFold(scope, "conversation") {
		if cid, ok := env.Lookup("ANTIGRAVITY_CONVERSATION_ID"); ok {
			sess = strings.TrimSpace(cid)
		}
	}
	statsOpts := store.CLIStatsOptions{
		Scope:     scope,
		SessionID: identity.SessionID(sess),
		Days:      opts.Days,
		NowMs:     opts.NowMs,
	}

	cfg := config.Load(env)
	rawDB := strings.TrimSpace(cfg.EffectiveDBPath(env))
	if rawDB == "" {
		return store.EmptyCLIStatsReport(statsOpts), nil
	}
	dbPath, err := pathutil.Resolve(env.Cwd(), rawDB)
	if err != nil {
		return store.CLIStatsReport{}, err
	}
	db, err := store.OpenReadOnly(dbPath, store.ServerProfile)
	if err != nil {
		if errors.Is(err, store.ErrNoDB) {
			return store.EmptyCLIStatsReport(statsOpts), nil
		}
		return store.CLIStatsReport{}, err
	}
	defer func() { _ = db.Close() }()

	return db.CLIStats(statsOpts)
}

func RunCLIAudit(ctx context.Context, env config.Env, opts CLIAuditOptions) (string, error) {
	if opts.Discover {
		return RunCLIDiscover(ctx, env, opts)
	}
	rep, err := AuditCLI(ctx, env, opts)
	if err != nil {
		return "", err
	}
	if opts.JSON {
		return formatJSON(rep)
	}
	return formatCLIAuditMarkdown(rep), nil
}

func formatCLIAuditMarkdown(rep store.CLIStatsReport) string {
	var b strings.Builder
	b.WriteString("# agy-dart CLI Filter Audit\n\n")
	fmt.Fprintf(&b, "- **Scope**: `%s` (session=`%s`) | **Window**: last %d days\n", rep.Scope, rep.SessionID, rep.Days)
	fmt.Fprintf(&b, "- **Comparable Calls**: %d | **Raw -> Output**: %s -> %s\n",
		rep.Calls, formatUnsignedBytes(rep.RawBytes), formatUnsignedBytes(rep.OutputBytes))
	fmt.Fprintf(&b, "- **Net Saved**: %s (%.1f%%) | **Est. Tokens**: %+d (%s)\n",
		formatSignedBytes(rep.NetSavedBytes), rep.SavingsPercent, rep.EstTokensSaved, rep.TokenEstimate)
	if rep.LegacyCalls > 0 || rep.IncompleteCalls > 0 {
		fmt.Fprintf(&b, "- **Isolated Anomalies**: legacy (missing `output_bytes`)=%d, incomplete (`bytes>0, sandbox_bytes=0`)=%d\n",
			rep.LegacyCalls, rep.IncompleteCalls)
	}
	if rep.IndexedSources > 0 {
		fmt.Fprintf(&b, "- **Explicit Recall** (same session & worktree): %d/%d indexed sources (%.1f%%) | %d calls (%s returned)\n",
			rep.RecalledSources, rep.IndexedSources, rep.RecallRatePercent, rep.RecallCalls, formatUnsignedBytes(rep.RecallOutputBytes))
	}
	if rep.SharedDedupSources > 0 || rep.LegacyIndexedSources > 0 {
		fmt.Fprintf(&b, "- **Unattributed / Historical Indexed Sources**: shared across rules=%d, legacy/pre-tracking=%d\n",
			rep.SharedDedupSources, rep.LegacyIndexedSources)
	}
	if rep.Calls == 0 {
		b.WriteString("\nNo comparable `cli_filter` events recorded in this window.\n")
		return b.String()
	}

	if len(rep.ByRule) > 0 {
		b.WriteString("\n## By Rule\n\n")
		b.WriteString("| Rule | Calls | Raw | Output | Net Saved | Rate | Est. Tokens | Explicit Recall | Recall Cost |\n")
		b.WriteString("| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n")
		for _, r := range rep.ByRule {
			recallCell := "—"
			if r.IndexedSources > 0 {
				recallCell = fmt.Sprintf("%d/%d (%.1f%%)", r.RecalledSources, r.IndexedSources, r.RecallRatePercent)
			}
			costCell := "—"
			if r.RecallCalls > 0 {
				costCell = fmt.Sprintf("%d (%s)", r.RecallCalls, formatUnsignedBytes(r.RecallOutputBytes))
			}
			fmt.Fprintf(&b, "| `%s` | %d | %s | %s | %s | %.1f%% | %+d | %s | %s |\n",
				r.Rule, r.Calls, formatUnsignedBytes(r.RawBytes), formatUnsignedBytes(r.OutputBytes),
				formatSignedBytes(r.NetSavedBytes), r.SavingsPercent, r.EstTokensSaved, recallCell, costCell)
		}
	}

	if len(rep.ByDay) > 0 {
		b.WriteString("\n## By Day (UTC)\n\n")
		b.WriteString("| Day | Calls | Raw | Output | Net Saved | Rate | Est. Tokens |\n")
		b.WriteString("| :--- | ---: | ---: | ---: | ---: | ---: | ---: |\n")
		for _, d := range rep.ByDay {
			fmt.Fprintf(&b, "| `%s` | %d | %s | %s | %s | %.1f%% | %+d |\n",
				d.Day, d.Calls, formatUnsignedBytes(d.RawBytes), formatUnsignedBytes(d.OutputBytes),
				formatSignedBytes(d.NetSavedBytes), d.SavingsPercent, d.EstTokensSaved)
		}
	}

	return b.String()
}

func formatUnsignedBytes(n int64) string {
	if n < 0 {
		n = -n
	}
	switch {
	case n < 1024:
		return fmt.Sprintf("%d B", n)
	case n < 1024*1024:
		return fmt.Sprintf("%.1f KB", float64(n)/1024.0)
	default:
		return fmt.Sprintf("%.2f MB", float64(n)/(1024.0*1024.0))
	}
}

func formatSignedBytes(n int64) string {
	if n == 0 {
		return "0 B"
	}
	sign := "+"
	abs := n
	if n < 0 {
		sign = "-"
		if n == math.MinInt64 {
			abs = math.MaxInt64
		} else {
			abs = -n
		}
	}
	return sign + formatUnsignedBytes(abs)
}
