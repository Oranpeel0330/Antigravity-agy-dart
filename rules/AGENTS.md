# agy-dart routing

Follow workspace and user global rules first. Use startup snapshot; call exposed tools (pass `toolSummary`) or `call_mcp_tool`:

- `agy-dart_fast` (`cwd`, <=8.8 KB): >=2 searches (`batch_search`), edits+`verify` (`apply_edits`), short checks (`run_checks`); `run_command` for >60s/async (`WaitMsBeforeAsync <= 2000`).
- Reads: ranged native `read_file` (<=45 KiB/800 lines, `allowed_tool`, 0 review) for single/external files; `read_slices({ outlines })` to batch workspace files; delegate huge reviews.
- `agy-dart_context`: `ctx_execute` (>16 KB logs/JSON/CSV/API); `ctx_index`+`ctx_search` (long docs/URLs).
- `ctx_execute`: `{ intent?, language?, code?, file?, args?, cwd?, timeoutSec?: 1..300 }`. Intent first; <=5 lines inline, else `file` + `args` in `<Artifact Directory Path>/scratch/...` (`<appDataDir>/brain/<conversation-id>/scratch/...`) or OS temp.
- Turn budget: parallelize independent work (`agy-dart_fast` over `&&` only for in-workspace read-only searches/short checks, not external worktrees/build-test chains); skip duplicate reads/checks (except independent verify/review); fix errors first, never skip checks.

Never pause mid-task for `/compact`; post-compact, call `ctx_resume` (`sessionId` on shared hosts) only when full checkpoint/FTS5 handles are needed beyond `[agy-dart post-compact anchor]`. >150k tok: delegate images; hand off fresh window after push/PR/browser/escalation chains.
