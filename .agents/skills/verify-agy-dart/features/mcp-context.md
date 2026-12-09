# MCP Context Server (`agy-dart mcp context`)

`agy-dart mcp context` is a pure-Go stdio JSON-RPC MCP server backed by SQLite FTS5, providing `ctx_batch`, `ctx_doctor`, `ctx_execute`, `ctx_index`, `ctx_purge`, `ctx_resume`, `ctx_search`, and `ctx_stats`.

## Sub-features

- `context-handshake`: Completes MCP `initialize` + `notifications/initialized` + `tools/list` with all 8 sorted `ctx_*` tools and 0-byte `stderr`.
- `context-doctor-isolation`: Confirms via `ctx_doctor` that `dbPath` resolves inside `TMP_DIR`, proving zero leakage to `~/.agy-dart/context.db`.
- `context-index-search`: Indexes a Markdown fixture with `ctx_index` and retrieves ranked FTS5 snippets with `ctx_search`.
- `context-execute-stats-purge`: Runs `ctx_execute`, `ctx_stats`, and `ctx_purge` against the isolated DB.
- `context-wire-budget`: Enforces `len(line) <= 8800` UTF-8 bytes on every outbound JSON-RPC line.

## How to get to it (user POV)

- Spawn `agy-dart mcp context` over stdio with `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` pointing into `TMP_DIR`.
- Run `go run .agents/skills/verify-agy-dart/scripts/drive-verify.go --evidence-dir <dir>` to execute all `context` roundtrips automatically.

## Driving it with stdio JSON-RPC

Preconditions:

- `<TMP_DIR>/agy-dart(.exe)` is compiled from `./cmd/agy-dart` with `CGO_ENABLED=0`.
- `TMP_DIR` exists with `home/`, `config.json`, and `fixture/sample.md`.
- `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` are set inside `TMP_DIR`, with `ANTIGRAVITY_*`, `AGY_DART_*`, `SIDECAR_*`, and `PORT` stripped.

- **Handshake.** Send `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"verify-agy-dart","version":"1.0.0"}}}` followed by `{"jsonrpc":"2.0","method":"notifications/initialized"}` and `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`. Observable result: `id: 1` returns `result.serverInfo`; `id: 2` returns `result.tools` sorted with all 8 `ctx_*` tools; `stderr` is `0` bytes.
- **Doctor isolation.** Call `ctx_doctor` with `{"cwd":"<TMP_DIR>/fixture"}`. Observable result: `result.isError` is not `true` and `doctor.dbPath` resolves inside `TMP_DIR`.
- **Index and search.** Call `ctx_index` on `<TMP_DIR>/fixture/sample.md`, then `ctx_search` for `agyDartVerifyToken`. Observable result: `ctx_search` returns `agyDartVerifyToken` with `<= 8800` UTF-8 bytes.
- **Execute, stats, purge.** Call `ctx_execute`, `ctx_stats`, and `ctx_purge` (`scope: "session"`). Observable result: all succeed with `isError: false`, `<= 8800` UTF-8 bytes, and `0`-byte `stderr`.
- **Evidence.** Save all responses, `stderrByteLength: 0`, and `maxWireBytes <= 8800` to `<evidence-dir>/<prefix>--mcp-context.json`.

## Gotchas

- `agy-dart mcp context` speaks NDJSON (or `Content-Length` if the first message uses it); send one JSON object per `\n`-terminated line.
- Any non-zero `stderr` byte count is a regression.
- `ctx_index` with `url` enforces SSRF DNS pinning and blocks private/loopback IPs unless `allowPrivateUrls` is explicitly enabled; use local fixture files for baseline verification.
