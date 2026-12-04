# agy-dart tool routing

Follow workspace and user global rules first. Use startup snapshot; call exposed tools (pass `toolSummary`) or `call_mcp_tool`:

- `agy-dart_fast` (in-workspace; pass `cwd`; <=8.8 KB): batch >=2 searches (`batch_search`), edits+`verify` (`apply_edits`), short checks (`run_checks`); `run_command` for >60s/async (`WaitMsBeforeAsync <= 2000`).
- Reads: native `read_file` (ranged <=45 KiB/800 lines; `allowed_tool`, 0 cloud review) for single-file/outside-workspace reads; `read_slices({ outlines })` only to batch in-workspace files. Delegate huge reviews.
- `agy-dart_context`: filter >16 KB logs/JSON/CSV/API via `ctx_execute`; index long docs/URLs via `ctx_index` + `ctx_search`.
- `ctx_execute`: `{ intent?, language?, code?, file?, args?, cwd?, timeoutSec?: 1..300 }`. Lead with intent; inline <=5 lines (~400 chars), else `file` + `args` under `<Artifact Directory Path>/scratch/...` (`<appDataDir>/brain/<conversation-id>/scratch/...`) or OS temp outside repo.
- Turn budget: parallelize independent searches/reads/approved edits (prefer `agy-dart_fast` over `&&` shell only for in-workspace read-only searches/short checks, not external worktrees/build-test chains); don't repeat unchanged reads/searches or passing checks/diffs (except independent verify/review); fix errors before rerunning (never skip checks).

Never pause mid-task for `/compact`; after compaction call `ctx_resume` (`sessionId` on shared hosts). Above 150k tokens, delegate images. After `git push`/PR/browser chains or repeated safety escalations, hand off to a fresh window.
