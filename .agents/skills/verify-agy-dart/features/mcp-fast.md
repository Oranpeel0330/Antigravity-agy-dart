# MCP Fast Server (`agy-dart mcp fast`)

`agy-dart mcp fast` is a pure-Go stdio JSON-RPC MCP server providing `apply_edits`, `batch_search`, `read_slices`, and `run_checks` with sub-8.8 KB UTF-8 responses and 0-byte `stderr`.

## Sub-features

- `fast-handshake`: Completes MCP `initialize` + `notifications/initialized` + `tools/list` with all 4 sorted canonical tool definitions under tool-allowlist `--profile full` (or filtered subset under `--profile readonly|minimal` / `--tools` / `AGY_DART_TOOLS`) and default `--schema-profile compact` (omitting `toolSummary`, `minItems`, `maxItems`, `minimum`, and `maximum` and using compact descriptions; pass `--schema-profile full` for verbose schemas), with 0-byte `stderr`.
- `fast-batch-search`: Executes concurrent `text`, `regex` (ASCII-only `coregex` SIMD guard, non-ASCII standard fallback), `glob`, `fuzzy`, `git` (rejecting `--no-exclude-standard`, stripping sensitive `git grep` lines, and redacting output when `sensitiveFileGuard: "deny"`), `symbol`, and `related` queries (plus `enclosing: true`) via `batch_search`, rejecting `../` or escaping absolute `path` values across `indexed`/`cold`/`git`, pruning `.worktrees` across all ignore profiles (`ProfileWalk`/`ProfileSnapshot`/`ProfileRipgrep`), `350ms` cold-index `WaitBrief`, Windows IOCP incremental watching, disk `index-snapshots` (`AGYFST04` BIC-compressed under `<HOME>/.agy-dart/index-snapshots`, auto-upgrading legacy `AGYFST02`/`AGYFST03`, pruned to `<=32 MiB`/file, `<=128 MiB`/16 files/7 days/orphan-root LRU), and 15s stat-validated search caching (bypassed for `git`/`fuzzy`/`related`/`sortBy: "mtime"`).
- `fast-read-slices`: Returns symbol outlines (`outlines`), skeleton views (`mode: "skeleton"`), symbol bodies (`symbols`), and exact line ranges (`lineRanges`/`slices`) via `read_slices`, bounding huge lines/ranges to head+tail slices (`defaultInlineCap/2 + 1`) and caching recent outlines/slices in L1 + `outlineDB`.
- `fast-apply-edits`: Applies deterministic hunk edits (`create`/`overwrite`, `oldText`/`old_string` and `newText`/`new_string` aliases, `dryRun`, `bestEffort`, `diff`, `verify` string or `{command, cwd, timeoutSec}` object bounded to the workspace unless `AGY_DART_ALLOW_OUTSIDE_VERIFY_CWD=1`, recording `Worktree: root.Real()`, `Cwd: verifyDir`, and `checkid.ClassifyVerificationKind`) via `apply_edits` inside the isolated fixture directory, then clears `SearchCache` (`Cache.Clear()`), invalidates the index (`Pool.Invalidate`), and drops stale outlines (`DeleteOutline`); on target miss emits whitespace diagnostics, `→ = \t` tab markers, outside-range exact-match hints, and closest-match region snippets (`<= 10` lines).
- `fast-run-checks`: Executes shell checks via `run_checks` (Windows direct `.exe`/`.com` fast-path + resident PowerShell worker pool, `failFast: true` defaulting `concurrency` from `4` to `1` and emitting `- [SKIPPED] ...` / `- [CANCELLED <ms>ms] ...`, built-in `gradle`/test-runner filters, TAP `# SKIP`/`# TODO` handling, generic decision-line preservation, secret redaction, `RestoreLegacy` recovery hook, and error hydration/archiving).
- `fast-wire-budget`: Enforces `len(wire) + 1 <= 8800` UTF-8 bytes (`<= 8800` B including trailing `\n`) on `tools/call` outbound JSON-RPC lines (`encodeBounded`) as well as `makeResultFrame`/`makeErrorFrame` (truncating reflected unknown method/tool/resource names to `128` B; `resources/read` uses `makeUncappedResultFrame`), applies secret/PEM redaction, disables Go HTML escaping (`<>&` stay unescaped), preserves raw JSON request `id`s, and queues `fast_read`/`fast_edit`/`fast_search`/`fast_check` telemetry events asynchronously via a 64-slot `evCh` buffer (drops non-blockingly when full; drained on close to `EffectiveDBPath` defaulting to `<HOME>/.agy-dart/context.db`).

## How to get to it (user POV)

- Spawn `agy-dart mcp fast` (or `agy-dart mcp unified`, which serves both fast and context tools; standalone CLI equivalents are `agy-dart search|slice|edit|check`) over stdio with `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` pointing into `TMP_DIR`.
- Run `go run .agents/skills/verify-agy-dart/scripts/drive-verify.go --evidence-dir <dir>` to execute all `fast` roundtrips automatically.

## Driving it with stdio JSON-RPC

Preconditions:

- `<TMP_DIR>/agy-dart(.exe)` is compiled from `./cmd/agy-dart` with `CGO_ENABLED=0`.
- `TMP_DIR` exists with `home/`, `config.json`, and `fixture/sample.js`.
- `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` are set inside `TMP_DIR`, with `ANTIGRAVITY_*`, `AGY_DART_*`, `AGY_FAST_*`, `SIDECAR_*`, `CONVERSATION_ID`, `HOMEDRIVE`, `HOMEPATH`, and `PORT` stripped.

- **Handshake.** Send `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"verify-agy-dart","version":"1.0.0"}}}` followed by `{"jsonrpc":"2.0","method":"notifications/initialized"}` and `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`. Observable result: `id: 1` returns `result.serverInfo`; `id: 2` returns `result.tools` sorted as `["apply_edits","batch_search","read_slices","run_checks"]`; `stderr` is `0` bytes.
- **Batch search.** Send `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"batch_search","arguments":{"cwd":"<TMP_DIR>/fixture","queries":[{"type":"text","pattern":"verifyTargetSymbol","outputMode":"content"},{"type":"glob","pattern":"*.js"}]}}}`. Observable result: `result.isError` is not `true`, `result.content[0].text` includes `verifyTargetSymbol` and `sample.js`, and the raw JSON-RPC line is `<= 8800` UTF-8 bytes.
- **Read slices.** Send `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"read_slices","arguments":{"cwd":"<TMP_DIR>/fixture","outlines":["sample.js"],"lineRanges":["sample.js:1-5"]}}}`. Observable result: `result.isError` is not `true`, `result.content[0].text` contains the outline for `sample.js` and lines `1-5`, and the raw JSON-RPC line is `<= 8800` UTF-8 bytes.
- **Apply edits & run checks.** Send `{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"apply_edits","arguments":{"cwd":"<TMP_DIR>/fixture","edits":[{"path":"sample.js","hunks":[{"target":"return 1;","replacement":"return 2;"}]}]}}}` and `{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"run_checks","arguments":{"cwd":"<TMP_DIR>/fixture","commands":[{"name":"html-unescape","command":"echo \"a<b&c>d\""}]}}}`. Observable result: both return `isError: false`, `run_checks` stdout contains unescaped `a<b&c>d`, and each raw JSON-RPC line is `<= 8800` UTF-8 bytes.
- **Evidence.** Save the handshake, `tools/list`, and tool call results plus `stderrByteLength: 0` and `maxWireBytes <= 8800` to `<evidence-dir>/<prefix>--mcp-fast.json`.

## Gotchas

- `agy-dart mcp fast` detects `Content-Length` vs NDJSON per inbound message and replies in that message's framing; send one `\n`-terminated JSON object per line when driving NDJSON.
- `run_checks` returns `isError: false` even when a child command exits non-zero or times out (and `failFast: true` skipped/cancelled siblings also count toward `Z failed`); inspect the `Checks: X/Y passed, Z failed` summary text rather than relying solely on `isError`. Likewise, `apply_edits` with `verify` returns `isError: false` when edits commit and the `verify` command fails.
- Always pass `cwd: "<TMP_DIR>/fixture"` so the server never scans the repo or `~/.agy-dart/`.
- `apply_edits` mutates files on disk; keep any write tests inside `<TMP_DIR>/fixture` and never target repo files.
