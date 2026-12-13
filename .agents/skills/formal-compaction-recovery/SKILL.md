---
name: formal-compaction-recovery
description: "Load before changing or reviewing compaction detection, post-compact anchor deduplication, read-cache invalidation, rewind handling, Stop hook verdicts, or ctx_resume recovery in internal/hooks/ (pre_invocation.go, runner.go, verdict.go, pre_tool_use.go, post_tool_use.go, stop.go), internal/transcript/ (tail.go, usage.go, analyzer.go, history.go), internal/store/ (reads.go, metakeys.go, checkpoints.go, store.go), or internal/contexttools/resume_stats.go. Model-checks the compaction recovery state machine with TLA+ TLC and drives the real compiled agy-dart binary over hook and MCP recovery traces."
---

# formal-compaction-recovery

After context compaction (or an explicit `ctx_resume`), agy-dart promises two things:

1. Re-orient the model once at the cold boundary (`invocationNum == 0`) with a metadata-free `[agy-dart post-compact anchor]`, without polluting mid-turn or hot-turn prefixes.
2. Clear pre-compact `file_reads` and `file_snapshots` before the next `read_file` runs, so files evicted by compaction are never falsely blocked as "duplicate reads unchanged in context."

Concurrence, commit rollbacks, transcripts exceeding `ReadTail`'s 256 KiB window, and rewinds across compaction episodes break these promises silently. Unit tests rarely hit those orderings, so this skill checks the design exhaustively in a small TLA+ model and drives the real compiled `agy-dart` binary across deterministic edge cases and randomized traces.

## What is checked

| Property | Plain meaning | Harm if broken |
|---|---|---|
| `NoMidTurnAnchorPollution` | A post-compact anchor is only emitted at the cold Turn-0 boundary (`invocationNum == 0`), never on a mid-turn invocation (`invocationNum > 0`). | Injecting a system message mid-turn busts the hot KV-cache prefix and increases token cost. |
| `NoHotTurnAnchorInjection` | Appending normal hot turns (even past `ReadTail`'s 256 KiB sliding window) never causes an already-anchored compaction episode to emit another anchor. | Every hot turn after 256 KiB re-injects the anchor and invalidates KV-cache. |
| `NoStaleEpisodeReplay` | Rewinding to an earlier compaction episode (or a lagging process arriving after a newer compaction) never re-injects an anchor for an older episode. | Stale pre-rewind constraints are re-injected and overwrite the latest dedup key. |
| `SingleShotAnchorPerEpisode` | Each logical compaction episode emits at most one anchor across concurrent `PreInvocation` calls and commit failures. | Duplicate `[agy-dart post-compact anchor]` steps clutter context and bust KV-cache. |
| `NoStaleReadDedupAfterCompact` | Once `PreInvocation` completes for a compaction episode (including >256 KiB transcripts and guard-only configs with `ReadDedup` enabled), pre-compact `file_reads` never cause a post-compact `read_file` to be denied as a duplicate. | The agent cannot re-read files it genuinely lost during compaction until it retries to trip bypass. |
| `NoPostCompactReadWipe` | A lagging `PreInvocation` from the same compaction episode never clears fresh post-compact `file_reads` recorded after recovery already completed. | Read-deduplication protection is silently lost for freshly read post-compact files. |
| `NoStaleReadDedupAfterResume` | After MCP `ctx_resume({})` returns, pre-resume `file_reads` never falsely block the next `read_file` (even without a `PostToolUse` hook). | Agents in MCP-only hosts or subagent sessions get falsely denied when re-reading files after `ctx_resume`. |

Additional wire-level invariants verified by `scripts/check-compaction.go` against the real binary:

- `hook pre-invocation`, `hook pre-tool-use`, `hook post-tool-use`, `hook stop`, and `mcp context` always exit 0 with **0 bytes on stderr**.
- `Anchor` steps carry model-facing `systemMessage` with **no `metadata` key**; `UIAlert` steps carry empty `systemMessage: ""` with `metadata.user_markdown`.
- `hook stop` strictly emits `{"decision":"allow"}` with no `reason` or `injectSteps`.
- `ctx_resume` responses stay within the **`<= 8800 B` MCP wire cap** and are idempotent across repeated calls.

Two checks, both needed:

- `spec/CompactionRecovery.tla` is the design model. TLC explores every interleaving inside the bounds.
- `scripts/check-compaction.go` builds and drives the real `agy-dart` binary (`hook pre-invocation`, `hook pre-tool-use`, `hook post-tool-use`, `hook stop`, and `mcp context` `ctx_resume`) in an isolated temp sandbox.

## Does your change touch it

Run both checks when a diff touches any of these. Sync commit: `a5323ea`

Only advance the sync commit after confirming `spec/CompactionRecovery.tla` and `scripts/check-compaction.go` still faithfully describe the new commit's code.

| Code | Model step or check |
|---|---|
| `internal/hooks/pre_invocation.go` (`isGuardOnlyConfig`, `Gate`, `Fast`, `Slow`, `buildAnchorForSession`, `isTurn0`, `KeyCompactInvalidated`, `KeyCompactAnchorInjected`, `ClearSessionReads`, `Sealed`, `Anchor`, `UIAlert`, `NoOp`) | `PreInvStart`, `PreInvDelayedInvalidate`, `PreInvSealAndEmit`; `Turn0Gate`, `SealedAnchorDedup`, `InvalidateOnCompact`, `GateRespectsReadDedup`, `AtomicInvalidateAndMark`, `StableEpisodeKey`, `MonotonicEpisodeHistory`; checker |
| `internal/hooks/runner.go` (`runHandler`, `UpdateOnce`, `emitOnce`), `internal/store/store.go` (`runImmediateOnce`, `COMMIT`/`ROLLBACK`) | `PreInvSealAndEmit`, `PreInvEmitThenCommitFails`; `CommitBeforeEmit`; checker |
| `internal/hooks/verdict.go` (`PreInvocationVerdict.render`, `Anchor`, `UIAlert`, `StopVerdict.render`), `internal/hooks/stop.go` | Wire checks in `check-compaction.go` (`stop-hook-wire-invariant`, `uialert-vs-anchor-separation`, 0-metadata anchor) |
| `internal/transcript/tail.go` (`ReadTail` 256 KiB window), `internal/transcript/usage.go` (`ExtractCompactionSignal`, `buildCompactionSignal`, `detectExplicitCompactionStep`), `internal/transcript/analyzer.go`, `internal/transcript/history.go` (`RecoverUserInstructions`) | `GrowPastTailWindow`, `HotTurnTailShift`, `ObservedEp`, `ComputedKey`; `TailSeekGuard`, `StableEpisodeKey`; checker (`large-transcript-tail-seek`, `rewind-same-step-invalidation`) |
| `internal/store/reads.go` (`ClearSessionReads`, `InvalidateReads`, `RecordRead`, `FindDuplicateRead`), `internal/store/metakeys.go` (`KeyCompactInvalidated`, `KeyCompactAnchorInjected`), `internal/store/checkpoints.go` | `PreToolRead`, `CtxResume`, `readCacheEp`, `invMeta`, `anchorMeta`; checker |
| `internal/hooks/pre_tool_use.go` (`checkReadDedup`, `recordAllowedRead`), `internal/hooks/post_tool_use.go` (`extractInvalidationTargets` for `ctx_resume`) | `PreToolRead`; checker (`cold-boundary-single-shot`, `rewind-same-step-invalidation`, `randomized-lifecycle-trace`) |
| `internal/contexttools/resume_stats.go` (`callResume`), `internal/contexttools/shed.go` | `CtxResume`; `ResumeClearsSessionReads`; checker (`ctx-resume-cache-invalidation-and-wirecap`, `randomized-lifecycle-trace`) |

## Run the checks

From the repo root. Needs Go 1.22+, Java 11+, and `tla2tools.jar`
(TLC 2.19, TLA+ release v1.7.4 at https://github.com/tlaplus/tlaplus/releases; the first output line must read `TLC2 Version 2.19`). `run-tlc.go` checks `--jar`, then `TLA2TOOLS_JAR`, then `TLA2TOOLS`.

```powershell
$env:TLA2TOOLS_JAR = "<path to tla2tools.jar>"
go run .agents/skills/formal-compaction-recovery/scripts/run-tlc.go
go run .agents/skills/formal-compaction-recovery/scripts/run-tlc.go --mutants
go run .agents/skills/formal-compaction-recovery/scripts/run-tlc.go --current
go run .agents/skills/formal-compaction-recovery/scripts/check-compaction.go
```

| Command | Passes when | Time on the reference machine (8 cores) |
|---|---|---|
| `run-tlc.go` | last line is `PASS: TLC found no violation in any configuration`. `CompactionRecovery.cfg`: 1,170 distinct states (6,722 generated, depth 14); `CompactionRecoveryDeep.cfg`: 10,265 distinct states (61,773 generated, depth 19). | 2 s |
| `run-tlc.go --mutants` | ten `CAUGHT` lines. Each sets one guard to `FALSE` and must violate the exact property that guards it. | 9 s |
| `run-tlc.go --current` | runs `CompactionRecoveryCurrent.cfg` (the faithful `a5323ea` baseline). Fails on `a5323ea` until the unfixed defects below are repaired; once repaired, update `CompactionRecoveryCurrent.cfg` and advance the sync commit. | 1 s |
| `check-compaction.go` | last line starts with `PASS:` and exit code 0 (10/10 checks). On unfixed `a5323ea`, 5/10 pass and 5/10 fail on the documented pre-existing defects below. | 4 s |

The TLC state counts change only when `CompactionRecovery.tla` or a `.cfg` changes; a different count with unchanged files means a different TLC version.

`check-compaction.go` prints its PRNG seed. Options: `--seed N` replays the randomized lifecycle trace, `--steps N` sets the randomized step count (default 24), `--bin <path>` uses a prebuilt `agy-dart` binary instead of compiling `./cmd/agy-dart`, `--workspace <repo>` sets the repo root, `--keep` preserves the temp sandbox.
It redirects `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` into a temp directory and strips inherited `ANTIGRAVITY_*`, `AGY_DART_*`, and `SIDECAR_*` environment variables, so it never touches `~/.agy-dart/` or `~/.gemini/`.

## What the model says

Guards are constants in `CompactionRecovery.cfg`, all `TRUE` in the target design. Each is a rule the implementation must keep.

| Guard | Rule for the code | What happens without it | Status at `a5323ea` |
|---|---|---|---|
| `Turn0Gate` | Inject `Anchor` only when `invocationNum == 0` (cold boundary). | Mid-turn invocations inject an anchor and bust the hot KV-cache prefix. | Enforced (`pre_invocation.go:181-182`) |
| `SealedAnchorDedup` | Check and set `KeyCompactAnchorInjected` atomically inside `BEGIN IMMEDIATE` (`UpdateOnce` + `Sealed`). | Concurrent Turn-0 `PreInvocation` processes both emit an anchor for the same episode. | Enforced (`pre_invocation.go:188-197`) |
| `CommitBeforeEmit` | Commit `KeyCompactAnchorInjected` before writing the `Anchor` JSON to stdout. | If `COMMIT` fails after `emitOnce`, SQLite rolls back the mark while stdout already delivered the anchor; the next Turn-0 call emits a second anchor. | **Missing** (`runner.go:198` emits before `store.go:152` `COMMIT`) |
| `InvalidateOnCompact` | Clear session `file_reads` and `file_snapshots` when a new compaction episode is detected. | Post-compact `read_file` hits stale pre-compact `file_reads` and is falsely denied as a duplicate. | Enforced (`pre_invocation.go:177`) |
| `GateRespectsReadDedup` | `PreInvocation.Gate` must not short-circuit when `ReadDedup` is enabled, even if anchor injection and watchdog flags are off. | Guard-only configs skip `ClearSessionReads` on compaction, causing false duplicate-read blocks. | **Missing** (`pre_invocation.go:26-41`) |
| `AtomicInvalidateAndMark` | Check `KeyCompactInvalidated`, run `ClearSessionReads`, and write `KeyCompactInvalidated` in one `BEGIN IMMEDIATE` transaction (handling errors). | A lagging concurrent `PreInvocation` wipes fresh post-compact `file_reads` recorded after recovery; or a failed `ClearSessionReads` followed by `SetMeta` permanently strands stale reads. | **Missing** (`pre_invocation.go:175-179`) |
| `TailSeekGuard` | `transcript.ReadTail` must seek to the tail offset (`start`) before reading when file size exceeds `maxBytes` (256 KiB). | `io.ReadFull` reads bytes `[0..256 KiB]` (the head) instead of the tail, missing every compaction appended past 256 KiB. | **Missing** (`transcript/tail.go:147`) |
| `StableEpisodeKey` | `episodeKey` must not depend on the sliding-window slice index `idx` when a transcript step lacks an explicit `step_index`. | Once `ReadTail` slides past 256 KiB, each hot turn shifts `idx`, mutating `episodeKey` and re-injecting anchors on hot turns. | **Missing** (`pre_invocation.go:174`, `usage.go:437`) |
| `MonotonicEpisodeHistory` | Deduplication must remember seen episodes (and reject older episodes after a newer one is anchored) rather than comparing a single overwritten scalar string. | Rewinding `ep2 -> ep1` re-injects `ep1`; or a lagging `ep1` hook overwrites scalar `KeyCompactAnchorInjected` backward from `ep2` to `ep1`, triggering a duplicate `ep2` anchor. | **Missing** (`pre_invocation.go:175,189`) |
| `ResumeClearsSessionReads` | `ctx_resume` (`callResume`) must call `tx.ClearSessionReads(...)`, not `tx.InvalidateReads(sid, nil)`. | `InvalidateReads` with `nil` paths is a no-op; `read_file` after MCP `ctx_resume` is falsely denied as a duplicate whenever `PostToolUse` does not clear the same session. | **Missing** (`resume_stats.go:61,63`) |

## Pre-existing findings at sync commit `a5323ea`

Do **not** weaken invariants or alter `CompactionRecovery.cfg` to hide these. They are confirmed defects in `a5323ea`:

1. **`ReadTail` reads file head past 256 KiB** (`internal/transcript/tail.go:144-157`): `io.ReadFull(f, buf)` runs without `f.Seek(start, io.SeekStart)`, so any compaction past 256 KiB is invisible to `PreInvocation`. Reproduced by `check-compaction.go` (`large-transcript-tail-seek`).
2. **`ctx_resume` read invalidation is a no-op** (`internal/contexttools/resume_stats.go:60-66` + `internal/store/reads.go:372-390`): `tx.InvalidateReads(sessionID, nil)` loops over zero paths and clears nothing. Reproduced by `check-compaction.go` (`ctx-resume-cache-invalidation-and-wirecap`) and `run-tlc.go --current`.
3. **Scalar `KeyCompactAnchorInjected` replays older episodes on rewind and out-of-order completion** (`internal/hooks/pre_invocation.go:175,189`). Reproduced by `check-compaction.go` (`rewind-no-stale-replay`) and `run-tlc.go --break MonotonicEpisodeHistory`.
4. **Rewind same-step collision + `nil` `ReadStep`** (`internal/transcript/usage.go:441` ignores `metadata.createdAt`; `internal/hooks/pre_tool_use.go:1514-1523` omits `ReadStep`/`ReadTurnSeq`/`ReadContextTokens`, leaving `FindDuplicateRead`'s rollback guard unreachable for Antigravity reads). Reproduced by `check-compaction.go` (`rewind-same-step-invalidation`).
5. **`Gate` short-circuits `ClearSessionReads` in guard-only configs with `ReadDedup=true`** (`internal/hooks/pre_invocation.go:26-41`). Reproduced by `check-compaction.go` (`guard-only-config-clears-reads`).
6. **Non-atomic `ClearSessionReads` + `KeyCompactInvalidated`** (`internal/hooks/pre_invocation.go:175-179`) and **emit-before-`COMMIT`** (`internal/hooks/runner.go:194-199`). Demonstrated by `run-tlc.go --break AtomicInvalidateAndMark` and `--break CommitBeforeEmit`.

## Reading a result

Read every TLC result with `/statechart`: it turns a violation into the shortest path in plain words, and draws the state diagram when the check passes.

`run-tlc.go --break <Guard>` prints the full counterexample trace of one broken variant, for example `--break AtomicInvalidateAndMark` or `--break MonotonicEpisodeHistory`.

When `run-tlc.go` fails after you edited the spec, decide which it is:

- Real design bug: every step in the trace is something the hooks, SQLite, or transcript writer can really do. Describe it in code words (`PreInvStart` / `PreInvDelayedInvalidate` = `pre_invocation.go:175-179`; `PreInvSealAndEmit` / `PreInvEmitThenCommitFails` = `runner.go:194-199` + `store.go:147-156`; `PreToolRead` = `pre_tool_use.go:1292-1325`; `CtxResume` = `resume_stats.go:60-66`). Fix the design, not the property.
- Modelling error: a step cannot happen in the code (for example, two steps performed inside a single `BEGIN IMMEDIATE` transaction appear split, or vice versa). Fix the model, state why in a comment, and re-run `--mutants`: all ten guards must still print `CAUGHT`.

When `check-compaction.go` prints `FAIL`, it names the scenario and violated invariant (with `--seed N` to replay the randomized trace). Exit code 1 means a real invariant violation in the compiled binary; exit code 2 means a build, setup, or JSON format error.

Never weaken a property, drop a mutant, or add sleeps to get a pass.

## When the change is deliberate

- Renamed or moved functions: update the table in "Does your change touch it".
- Fixing one of the `a5323ea` defects: flip the corresponding guard from `FALSE` to `TRUE` in `spec/CompactionRecoveryCurrent.cfg`, verify both `run-tlc.go --current` and `check-compaction.go` improve, and advance the sync commit once the model matches the new commit.
- Adding a new compaction signal, meta key, or hook phase: model its steps in `spec/CompactionRecovery.tla` with the exact atomicity of the code (one step = code with no yield or cross-process window in between), add a guard constant to all `.cfg` files and `guards`/`guardOrder` in `scripts/run-tlc.go`, and verify `--mutants` catches it.
- Weakening a guarantee (for example, allowing duplicate anchors after rewind) is a product decision for the user, not an edit to this spec.

## Scope and limits

- TLC bounds: 2 concurrent `PreInvocation` processes (`Procs = {p1, p2}`), at most 2 compactions (3 in `CompactionRecoveryDeep.cfg`), 1 rewind (2 in deep), and 1 hot-turn tail shift (2 in deep). Passing covers these bounds, not unbounded histories or process counts.
- Abstracted, not modeled in TLC: `buildAnchorForSession` byte-truncation (`defaultAnchorMaxBytes`), `security.Redact`, `RecoverUserInstructions` regex classification, `IdleWakeupGuard` cooldowns, `/compact` slash-vs-checkpoint two-step double-injection (`usage.go:511-529`), and cross-workspace collisions when `convID == "default"` (`c.ID.Direct == ""`).
- Assumed, not verified: SQLite `BEGIN IMMEDIATE` enforces mutual exclusion across OS processes on the host filesystem, and the OS delivers stdout writes intact once emitted.
- `check-compaction.go` runs deterministic edge checks plus a single-process seeded randomized trace (default 24 steps) and a 6-worker concurrent `PreInvocation` race. It does not inject `SQLITE_BUSY` or force `COMMIT` failure after stdout write (those failure modes are covered exhaustively by TLC via `AtomicInvalidateAndMark` and `CommitBeforeEmit`).
- Not covered at all: `fasttools` / workspace index / `SearchCache` coherence (covered by `formal-index-coherence`), sidecar stall watchdog lease transitions, `ctx_execute` / `ctx_search` FTS5 indexing, and memory bank auto-distill content.

If later changes were not rechecked, use `/maintain-formal-verification-skill` to bring this skill back in line with the code.
