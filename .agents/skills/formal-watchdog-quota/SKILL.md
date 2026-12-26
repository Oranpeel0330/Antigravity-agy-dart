---
name: formal-watchdog-quota
description: "Check watchdog tick, lease retirement, keepalive, short-cliff caching, quota flights and Windows Dynamic Island reset refreshes with bounded TLC models and isolated Go tests."
---

# Watchdog and quota

Sync commit: `ad436dc`

This is the first audited production baseline. D1, D2, D3, D4 and D6 remain open. The reference configurations express the required behavior. The production run reproduces all five deviations. Use the Go driver as the product gate. It must return failure until the product satisfies the contracts.

## Run from the module root

Use Go 1.27.1 or newer, Java 21 and TLC 2.19. Set `TLA2TOOLS_JAR` or `TLA2TOOLS`, or pass `--jar` to the TLC runner. Each command is independent.

```powershell
go run .agents/skills/formal-watchdog-quota/run-tlc.go -coverage 1
go run .agents/skills/formal-watchdog-quota/run-tlc.go --mutants
go run .agents/skills/formal-watchdog-quota/run-tlc.go --current
go run .agents/skills/formal-watchdog-quota/check-watchdog-quota.go --break-latch
go run .agents/skills/formal-watchdog-quota/check-watchdog-quota.go
```

TLC uses temporary copies. Coverage counts all successors, including revisits. Require no warnings and no zero-hit entries in the reference run. The 19 mutants must each violate the named property. The only temporal property is the exhaustion obligation. The current run switches all five deviations on and checks each separately to avoid masking. Exit 0 in this mode means the five counterexamples were found. Read traces with `/statechart`.

| Configuration | Generated | Distinct | Coverage entries | Purpose |
|---|---:|---:|---:|---|
| Quota | 18,618 | 9,919 | 17 | Direct manual and automatic calls, joins, cache and reset |
| Integration | 79 | 76 | 13 | Manual success followed by a background island reset |
| Watchdog | 2,520 | 1,585 | 17 | Tick, conflicting lease generations, alert and send |
| Cache | 191 | 82 | 6 | Synthetic blocked entry and negative cache reuse |

## Product evidence

The standalone driver runs `go test -overlay` using temporary SQLite databases, transcripts, clocks, CLI runners, host and notifier doubles. It exercises the actual packages. No live CLI, desktop notification, conversation or clipboard is needed. The intentional `--break-latch` run changes only the temporary copy of `isAutoProbeLatchedLocked`. The transient failure test must report an unwanted background call. Rerun without injection to verify that the automatic gate itself passes.

| Finding and property | Reproduction at the sync commit | Why it matters |
|---|---|---|
| D1 `NoBackgroundOriginBypassesLatch` | In `internal/islandwin/state.go`, apply a post-flight legacy CLI snapshot and call `CheckQuotaResetCrossed`. A direct poll leaves the usage count at one. Replay the Windows `refresh:true`, `reason:reset_crossed` payload through `internal/sidecar/service.go`'s `handleQuota`. The count rises to two. | A background reset performs a manual-only probe. |
| D2 `ResetBoundaryDoesNotBypassFailureBackoffRepeatedly` | In `internal/quota/quota.go`, fetch before noon, cross the reset, time out and immediately poll twice. `hasResetBoundaryCrossed` still uses the previous successful timestamp. The runner executes four times in total, where two are allowed. | Repeated polls can defeat error backoff. |
| D3 `CompletedSnapshotIsNotRefreshing` | `executeOnce` builds a snapshot before `Fetch` clears the flight. A completed fetch returns true for refreshing and immediate `Snapshot` returns false. | A completed callback can leave the row busy. |
| D4 `NoAutomaticSendOnChangedLease` | Plan a stopped idle lease with `internal/watchdog/plan.go`'s `planKeepalive`, persist a newer LLMInflight lease, then call `applyKeepalive` in `monitor.go`. One automatic send reaches the fake host. | The ping can interrupt a new turn. |
| D6 `ExhaustedEligibleSessionEventuallyAlerts` | Enable the remote event, set 150,000 tokens and two uses out of two, verify `internal/keepalive/keepalive.go` returns Exhausted, then tick three times. Zero exhaustion alerts arrive. `planKeepalive` discards non-Fire decisions. | The user misses pre-expiry advice. |

The Windows transport boundary is checked against the reset caller and payload in `internal/islandwin/host_windows.go`. The driver replays that payload after a real state transition. It does not run the native window or network loop. If that boundary changes, inspect the new mapping before interpreting D1. Three silent ticks are finite evidence. TLC checks the temporal obligation separately under fair dispatch for a stable eligible session with a healthy notifier.

## Bounds and maintenance

- `Quota.tla` models one Fetcher, at most two starts, one racing joiner and one reset. Three time buckets represent the pre-reset interval, an immediate crossed boundary and elapsed cooldowns. It projects the usable Gemini pool onto presence and fetched time. It omits exact millisecond backoff arithmetic, third-party decoding and disk failures. Reset clears memory without cancelling an executing call. Check `Fetch`, `Reset`, `requiredGapLocked`, `executeOnce` and `buildSnapshotLocked` after changes. Direct controls cover `AtMostOneQuotaFlight`, `LatchedAutoNeverExecutesUsage`, `TransientFailurePreservesLatch` and `CheckedSuccessRestoresAuto`.
- `Integration.tla` reuses quota gates and tracks origin separately from the manual flag. A periodic post-flight snapshot isolates the reset case from D3. Review `snapshot_json.go`, `ApplyQuotaJSON`, the Windows caller and the sidecar together.
- `Watchdog.tla` projects one conversation and anchor, two generations, one tick with a concurrent waiter, and one retirement retry. It abstracts timer, policy, token, sleep, pending acknowledgement and cooldown thresholds into decision classes. Snooze is checked at planning. Host suppression retains the claim, failure rolls it back and success consumes budget. Lease freshness must hold at send and at token clearing. A detected compact must skip the claim. Compare `Tick`, `applyCASLease`, `applyKeepalive`, `clearCompactedContext`, `Resolve` and `Decide` on changes.
- The cache partition checks one key over three timestamps. Only this partition seeds a full blocked entry, as in `internal/watchdog/compact_guard_test.go`. Production `evaluateShortCliffGuard` detects post-compaction. Full negatives expire across ticks, alert-only entries cannot answer full probes or erase a full block, and post-compaction persists. FIFO eviction and overlapping I/O for different keys are outside these bounds.
- After a repair, confirm the corresponding Go failure disappears and the reference mutant still fails. Update the production guard mapping and copy the new counts only after checking source and traces. Preserve the strict property if the counterexample still replays.
