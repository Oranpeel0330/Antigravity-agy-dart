# MCP Context Server (`agy-dart mcp context`)

`agy-dart mcp context` is a pure-Go stdio JSON-RPC MCP server backed by SQLite FTS5, providing `ctx_batch`, `ctx_doctor`, `ctx_execute`, `ctx_index`, `ctx_purge`, `ctx_resume`, `ctx_search`, and `ctx_stats`.

## Sub-features

- `context-handshake`: Completes MCP `initialize` + `notifications/initialized` + `tools/list` with all 8 sorted `ctx_*` tools (`ctx_batch`..`ctx_stats`) and 0-byte `stderr`.
- `context-doctor-isolation`: Confirms via `ctx_doctor` that `dbPath` resolves inside `TMP_DIR` (`EffectiveDBPath` defaults to `<HOME>/.agy-dart/context.db` when unset, so isolation must prevent leakage), applies 4-tier workspace rejection bounding (`maxDoctorBytes = 7800`), inspects `globalFilters` (`~/.agy-dart/filters.json`), `memoryBank`, `remoteNotify`, `readDedup`, `thinkingBurn`, and `safetyMonitor`, and returns cached `runtimes.tools` (`DetectRuntimes` 60s `PATH`-keyed TTL cache).
- `context-index-search`: Indexes a Markdown fixture (or directory — rejecting unsafe broad workspace roots via `isUnsafeBroadDir` — URL, or raw content, accepting explicit `sessionId`) with `ctx_index` and retrieves ranked FTS5 snippets (including `reverse`, JIT `path`, `splitWordHits`/`verifiedLineJoins`, `read-history:` occurrence-scoped search with `file://` userinfo/query/fragment/encoded-separator rejection, float64-rounded 64-bit NTFS `ino` matching, and dual-copy `transcript_full.jsonl` mirror reconciliation with workspace/ignore/sensitive re-verification, `user-instructions:*` canonical `rhWorkspaceKey`/`rhRawWorkspaceKey`/legacy workspace matching with `SetEscapeHTML(false)` SHA-256 hashing, host-identity guard with same-`convID` cache eviction on `issuedInstructionCache.Put`, and disk re-recovery whenever a transcript exists, plus lossless `byteOffset`/`nextByteOffset` `chunk_window` pagination) with `ctx_search`.
- `context-execute-batch-resume-stats-purge`: Runs `ctx_execute` (intent-scored error-preserving preview, JSON/JSONL crusher, in-flight `ExecutionSnapshot`), `ctx_batch` (failure and match-pagination notices), `ctx_resume` (clearing stale session read caches, redacting stored checkpoints including legacy `checkKey`/`batchKeys` via `store.RedactSessionCheckpoint`, using `checkid.ClassifyCheckKind` parity for `"test"`/`"build"`/`"check"` check keys, preparing `read-history:` and persisting `hasUserInstructions`, running cold-start `RecoverSession` / `ResolveConversationBrainDir` / `VerifyTranscriptAlias` with split `userInput.items` fragment merging via `joinUserInputFragments` + `transcript.MergeUserInputText`, indexing oversized `unresolvedFailures` into FTS5 via `ensureUnresolvedFailuresSourceID`, cloning and capping `unresolvedFailures` to a 5-row preview with `unresolvedFailuresOmitted` before shedding `recentEvents`/`recentSources`/`openTasks`, returning wire-budgeted `activeSkills`/`hotFiles`/`userConstraints`/`userConstraintCount`/`userConstraintsOmitted`/`userConstraintLookup` — appending `"Evidence is incomplete..."` only when `rec.UserConstraintsIncomplete` is true — `/openTasks`/`openTasksOmitted`/`brief`, or read-only `seq` fetch), `ctx_stats`, and `ctx_purge` against the isolated DB and matching workspace session.
- `context-mcp-app-resource`: Advertises `io.modelcontextprotocol/ui` (`text/html;profile=mcp-app`) in `initialize` capabilities, reads `ui://agy-dart/diagnostics.html` via `resources/list` + `resources/read`, and emits compact `uiRendered: true` + `structuredContent` payloads on `ctx_doctor`/`ctx_stats`.
- `context-wire-budget`: Enforces `len(wire) + 1 <= 8800` UTF-8 bytes (`<= 8800` B including trailing `\n`) on every `tools/call` outbound JSON-RPC line (`encodeBounded`) with valid-JSON final fallback (`{"wireTruncated":true}` / `{}`) in `shed.go`, applies bounded secret/PEM redaction (bounding `-----END ...-----` at `nextBegin`, rewinding overlapping delimiters, and covering JSON-escaped/truncated PEMs) on text and `structuredContent`, disables Go HTML escaping, and preserves raw JSON request `id`s.

## How to get to it (user POV)

- Spawn `agy-dart mcp context` over stdio with `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` pointing into `TMP_DIR`.
- Run `go run .agents/skills/verify-agy-dart/scripts/drive-verify.go --evidence-dir <dir>` to execute all `context` roundtrips automatically.

## Driving it with stdio JSON-RPC

Preconditions:

- `<TMP_DIR>/agy-dart(.exe)` is compiled from `./cmd/agy-dart` with `CGO_ENABLED=0`.
- `TMP_DIR` exists with `home/`, `config.json`, and `fixture/sample.md`.
- `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` are set inside `TMP_DIR`, with `ANTIGRAVITY_*`, `AGY_DART_*`, `SIDECAR_*`, `CONVERSATION_ID`, and `PORT` stripped.

- **Handshake.** Send `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"verify-agy-dart","version":"1.0.0"}}}` followed by `{"jsonrpc":"2.0","method":"notifications/initialized"}` and `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`. Observable result: `id: 1` returns `result.serverInfo`; `id: 2` returns `result.tools` sorted with all 8 `ctx_*` tools; `stderr` is `0` bytes.
- **Doctor isolation.** Call `ctx_doctor` with `{"cwd":"<TMP_DIR>/fixture"}`. Observable result: `result.isError` is not `true` and `doctor.dbPath` resolves inside `TMP_DIR`.
- **Index and search.** Call `ctx_index` on `<TMP_DIR>/fixture/sample.md`, then `ctx_search` for `agyDartVerifyToken`, and follow up with chunk-window lookup (`sourceId`, `ord: 0`, `contextChunks: 1`). Observable result: `ctx_search` returns `agyDartVerifyToken` and `mode: "chunk_window"` with `<= 8800` UTF-8 bytes.
- **Execute, batch, resume, stats, purge.** Call `ctx_execute` (`{"cwd":"<TMP_DIR>/fixture","language":"shell","code":"echo ctx-execute-verify-ok"}`), `ctx_batch` (`{"cwd":"<TMP_DIR>/fixture","commands":["echo ctx-batch-verify-ok"]}`), `ctx_resume` (`{"cwd":"<TMP_DIR>/fixture"}`), `ctx_stats` (`{"cwd":"<TMP_DIR>/fixture"}`), and `ctx_purge` (`{"cwd":"<TMP_DIR>/fixture","scope":"session"}`, omitting `sessionId` or matching the same `sessionId` used by `ctx_index`/`ctx_execute`). Observable result: all succeed with `isError: false`, `<= 8800` UTF-8 bytes, and `0`-byte `stderr`.
- **MCP App diagnostics resource.** In an `initialize` session advertising `capabilities.extensions["io.modelcontextprotocol/ui"].mimeTypes = ["text/html;profile=mcp-app"]`, call `resources/list` and `resources/read` with `{"uri":"ui://agy-dart/diagnostics.html"}`. Observable result: `ui://agy-dart/diagnostics.html` is listed with MIME `text/html;profile=mcp-app` and returns embedded HTML.
- **Evidence.** Save all responses, `stderrByteLength: 0`, and `maxWireBytes <= 8800` to `<evidence-dir>/<prefix>--mcp-context.json`.

## Gotchas

- `agy-dart mcp context` detects `Content-Length` vs NDJSON per inbound message and replies in that message's framing; send one JSON object per `\n`-terminated line for NDJSON.
- `ctx_execute` and `ctx_batch` require a confirmed workspace root (`requireConfirmed = true`); always pass `"cwd": "<TMP_DIR>/fixture"` in standalone stdio runs or they fail with an unconfirmed workspace error.
- Omitting `sessionId` resolves to `workspace:<real_cwd>` only when `CONVERSATION_ID` is also unset; strip `CONVERSATION_ID` and pass matching `cwd` (or matching `sessionId`) to `ctx_purge`. `ctx_index` exposes `sessionId` in `internal/contexttools/schemas.go` (preferring MCP `_meta` over `args.sessionId` for `ctx_index`/`ctx_execute`/`ctx_batch`, and `args.sessionId` over `_meta` for `ctx_search`/`ctx_resume`/`ctx_stats`/`ctx_purge`); `ctx_batch` does not accept `sessionId`.
- `AGY_DART_MCP_APP_HTML` overrides the embedded `diagnostics.html` if it points to a regular `.html`/`.htm` file `<= 2 MiB`; unset or strip `AGY_DART_*` in isolated runs.
- Any non-zero `stderr` byte count is a regression.
- `ctx_index` with `url` enforces SSRF DNS pinning and blocks private/loopback IPs unless `allowPrivateUrls` is explicitly enabled; use local fixture files for baseline verification.
