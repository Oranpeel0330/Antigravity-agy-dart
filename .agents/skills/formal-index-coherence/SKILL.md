---
name: formal-index-coherence
description: "Load before changing or reviewing any cache, index, watcher or invalidation code behind batch_search, read_slices or apply_edits in fast/mcp-server.mjs, or any in-process mirror of the SQLite store in context/lib/store/ (FTS5, PRAGMA data_version). Model-checks the coherence design with TLA+ TLC and runs a differential check of the real server against a fresh disk scan, so a change that can serve a stale read or miss an invalidation is caught."
---

# formal-index-coherence

A cached or indexed answer from agy-dart must equal what a fresh read of the disk (or database) would give.
A stale answer is silent: the agent edits code from text that is no longer in the file.
Tests rarely reach the orderings that cause it (a write between two awaits, a late or lost watcher event, a commit from another process), so this skill checks them exhaustively in a small model and randomly against the real server.

## What is checked

| Property | Plain meaning | Harm if broken |
|---|---|---|
| `NoStaleReadAfterBarrier` | A finished query never returns a file older than what the engine could know when its sync barrier ran: every change `stat` can see, every `apply_edits` that already returned, every delivered watcher event, everything covered by an overflow. | Search hits and slices that no longer match the file. |
| `OverflowForcesRebuild` | After the watcher reports overflow or an error, the next query answers from a full rebuild, never from entries cached before it. | Lost events leave entries stale with nothing left to correct them. |
| `CrossProcessDataVersionCoherence` | A mirror read returns at least what was committed, by any process, when it checked `PRAGMA data_version`. | `ctx_search` misses rows another agy-dart process just indexed. |

Two checks, both needed:

- `spec/IndexCoherence.tla` is the design. TLC tries every order of the modelled steps inside the bounds.
- `scripts/check-coherence.mjs` is the real code. It cannot try every order, but it runs the functions users call.

## Does your change touch it

Run both checks when a diff touches any of these. Sync commit: `32e1e24` (the last commit at which this skill was confirmed to describe the code).

| Code | Model step or check |
|---|---|
| `fast/mcp-server.mjs` `runBatchSearch`, `BATCH_SEARCH_CACHE`, `computeWorktreeFingerprint`, `areTrackedFilesFresh`, `snapshotTrackedFiles`, `getSearchCacheTtlMs` | `BarrierRead` with `StatSweep`; checker |
| `fast/mcp-server.mjs` `runReadSlices` (`loadLines`), `SLICE_LINES_CACHE`, `setSliceCacheEntry`, `deleteSliceCacheKey` | `BarrierRead` with `StatSweep`; checker |
| `fast/mcp-server.mjs` `runApplyEdits`, `commitPlannedWrites`, `invalidateFileCaches` | `ApplyEditsWrite` then `ApplyEditsInvalidate`; checker |
| any new `fs.watch` use, dirty set, generation or epoch counter, persistent index in `fast/` | `WatcherDeliver`, `WatcherOverflow`, `dirty`, `gen`, `epoch`, `BarrierCommitAndServe` |
| any in-process copy of rows from `context/lib/store/` (`fts.js`, `ContextModeStore`), any use of `PRAGMA data_version` to skip a query | `MirrorCheck`, `MirrorRefreshAndServe`, `OwnCommit`, `ExternalCommit` |

`git log 32e1e24..HEAD -- fast/mcp-server.mjs context/lib/store/` lists what changed since the sync commit.

At the sync commit the watcher-fed index and the SQLite mirror do not exist yet.
For them the model is the contract the implementation has to meet; only the stat checks and `invalidateFileCaches` exist in code.
When you add them, map each new function to a model step in the table above.

## Run the checks

From the repo root. Needs Node 22+, Java 11+, git, and `tla2tools.jar`
(TLC 2.19, TLA+ release v1.7.4 at https://github.com/tlaplus/tlaplus/releases; the first output line must read `TLC2 Version 2.19`).

```powershell
$env:TLA2TOOLS_JAR = "<path to tla2tools.jar>"
node .agents/skills/formal-index-coherence/scripts/run-tlc.mjs
node .agents/skills/formal-index-coherence/scripts/run-tlc.mjs --mutants
node .agents/skills/formal-index-coherence/scripts/check-coherence.mjs
```

| Command | Passes when | Time on the reference machine (8 cores) |
|---|---|---|
| `run-tlc.mjs` | last line is `PASS: TLC found no violation in either configuration`. `IndexCoherence.cfg`: 565,892 distinct states; `IndexCoherenceDeep.cfg`: 4,486,549. | 12 s |
| `run-tlc.mjs --mutants` | seven `CAUGHT` lines. Each sets one guard to `FALSE` and must violate the property that guards it. | 6 s |
| `check-coherence.mjs` | last line starts with `PASS:`; exit code 0. | 10 s |

The state counts change only when the spec or a `.cfg` changes; a different count with unchanged files means a different TLC version.

`check-coherence.mjs` prints its seed. Options: `--seed N` replays a run, `--steps N` (default 60 per workspace), `--rg-every 1` compares the ripgrep path on every step (about 45 s), `--server <path>` checks another copy of `mcp-server.mjs`.
It works in a temp directory and redirects the home directory there, so it never touches `~/.agy-dart/`.

## What the model says

Guards are constants in `IndexCoherence.cfg`, all `TRUE`. Each is a rule the implementation must keep.

| Guard | Rule for the code | What happens without it |
|---|---|---|
| `StatSweep` | Before serving, compare the stat signature (size, mtime in ns, inode) of every indexed path in the query's scope, not only the dirty ones. | A watcher event is still queued; the query serves the old content. |
| `SyncInvalidate` | `runApplyEdits` marks its paths dirty before it returns. | A same-length edit inside one mtime tick is invisible to `stat`; the next query serves the old content. |
| `GenGuard` | A reindex clears dirty marks only if the generation counter did not move since it read the disk. | An invalidation that arrives while a reindex is between "read" and "store" is erased. |
| `OverflowRebuild` | Overflow or watcher error sets a flag; the next barrier re-arms the watcher, then rescans everything. | Lost events are never replayed. |
| `CheckDataVersion` | Read `PRAGMA data_version` before every mirror read; refresh when it differs. | Commits from other processes are never seen. |
| `DvBeforeContent` | On refresh, record the `data_version` read before the rows, or read both in one transaction. | A commit between the two reads leaves old rows filed under the new version, stale until the next commit. |
| `OwnWriteInvalidate` | Every write through our own connection invalidates the mirror. | SQLite does not advance `data_version` for the connection that wrote; our own writes stay invisible. |

## Reading a result

Read every TLC result with `/statechart`: it turns a violation into the shortest path in plain words, and draws the state diagram when the check passes.

`run-tlc.mjs --break <Guard>` prints the full trace of one broken variant, for example `--break OverflowRebuild`.

When `run-tlc.mjs` fails after you edited the spec, decide which it is:

- Real design bug: every step of the trace is something the code, the OS or another process can really do. Describe it in code words (`ExternalWrite` = another process writes the file; `WatcherDeliver` = the `fs.watch` callback runs; `BarrierRead` and `BarrierCommitAndServe` = the two halves of the pre-query sync, with awaits between). Fix the design, not the property.
- Modelling error: a step cannot happen in the code, for example two steps the code performs with no `await` between them appear split, or the reverse. Fix the model and say why in a comment. Then run `--mutants`: all seven must still be caught.

When `check-coherence.mjs` prints `STALE OR WRONG ANSWER`, it names the step, the function, what is on disk and what was returned, and a `reproduce:` command. That is a bug in the server unless the server's output format changed; a format change shows up as exit code 2 with a parse message instead.

Never weaken a property, drop a mutant or add a wait between the write and the query to get a pass.

## When the change is deliberate

- Renamed or moved functions: update the table in "Does your change touch it".
- New mechanism (watcher, dirty set, mirror): model its steps in `IndexCoherence.tla` with the atomicity the code has (one model step = code with no `await` or other process in between), add a guard constant and a line in `GUARDS` in `run-tlc.mjs` so its removal is seen to fail.
- The persistent index only engages above some workspace size: raise `PATH_POOL` in `check-coherence.mjs` so the checked workspace crosses that size, then prove the checker still bites by running it with `--server` against a scratch copy whose staleness check is removed.
- A weaker freshness promise (for example "eventually fresh after the watcher delivers") is a product decision for the user, not an edit to this spec.
- Move the sync commit forward only after all three commands pass and you have confirmed the tables still describe the code at the new commit.

## Scope and limits

- Bounds: 2 files, at most 2 writes (4 in the deep run), 1 overflow (2 in the deep run), 2 database commits, one query and one `apply_edits` in flight. Passing covers these bounds, not every size.
- A content version stands for any change: create, edit, delete. Path-level effects (renames, directory moves, ignore files, symlinks) are not modelled.
- Assumed, not verified: the OS reports every dropped watcher event as an overflow or error that reaches the process; stat signatures are never reused for different content.
- Known gap, present at the sync commit: an external same-size write that also keeps the mtime is invisible to `stat`. The model does not promise freshness for it until its watcher event arrives, and today's code (no watcher) serves it stale until the 15 s search-cache TTL. `check-coherence.mjs --stealth` shows it; it is expected to fail and is not part of the gate.
- `check-coherence.mjs` runs steps one after another in one process on a workspace of at most 8 small files. It does not interleave a query with a write, does not exercise watcher timing, and does not touch SQLite.
- Not covered at all: `context/lib/cache-analyzer.js` incremental transcript reading (`readTranscriptStepsIncremental`), outline caches, `runChecks`.

If later changes were not rechecked, use `/maintain-formal-verification-skill` to bring this skill back in line with the code.
