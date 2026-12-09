# MCP Context Server (`agy-dart_context`)

`agy-dart_context` (`context/server.js`) is a zero-dependency stdio JSON-RPC MCP server backed by SQLite FTS5 (`node:sqlite`), providing `ctx_doctor`, `ctx_index`, `ctx_search`, `ctx_execute`, `ctx_batch`, `ctx_resume`, `ctx_stats`, and `ctx_purge`.

## Sub-features

- `context-handshake`: Completes MCP `initialize` + `notifications/initialized` + `tools/list` with all 8 `ctx_*` tools and 0-byte `stderr`.
- `context-doctor-isolation`: Confirms via `ctx_doctor` that `dbPath` resolves inside `TMP_DIR`, proving zero leakage to `~/.agy-dart/context.db`.
- `context-index-search`: Indexes a Markdown fixture with `ctx_index` and retrieves ranked FTS5 snippets with `ctx_search`.
- `context-wire-budget`: Enforces `Buffer.byteLength(line, "utf8") <= 8800` on every outbound JSON-RPC line.

## How to get to it (user POV)

- Spawn `node context/server.js` over stdio with `AGY_DART_DB_PATH` and `AGY_DART_CONFIG_PATH` pointing into `TMP_DIR`.
- Run `node .agents/skills/verify-agy-dart/scripts/drive-verify.mjs --evidence-dir <dir>` to execute all `context` roundtrips automatically.

## Driving it with stdio JSON-RPC

Preconditions:

- `TMP_DIR` exists with `config.json` and `fixture/sample.md`.
- `AGY_DART_DB_PATH`, `AGY_DART_CONFIG_PATH`, and `AGY_DART_DISABLE_COMPILE_CACHE=1` are set in the child environment.

- **Handshake.** Send `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"verify-agy-dart","version":"1.0.0"}}}` followed by `{"jsonrpc":"2.0","method":"notifications/initialized"}` and `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`. Observable result: `id: 1` returns `result.serverInfo`; `id: 2` returns `result.tools` containing `ctx_doctor`, `ctx_index`, and `ctx_search`; `stderr` is `0` bytes.
- **Doctor isolation.** Send `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"ctx_doctor","arguments":{"cwd":"<TMP_DIR>/fixture"}}}`. Observable result: `result.isError` is not `true` and `result.content[0].text` includes the isolated `TMP_DIR` database path.
- **Index fixture.** Send `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"ctx_index","arguments":{"cwd":"<TMP_DIR>/fixture","path":"<TMP_DIR>/fixture/sample.md","label":"verify-fixture"}}}`. Observable result: `result.isError` is not `true` and `result.content[0].text` confirms indexing succeeded.
- **Search indexed content.** Send `{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"ctx_search","arguments":{"cwd":"<TMP_DIR>/fixture","queries":["agyDartVerifyToken"],"scope":"all"}}}`. Observable result: `result.isError` is not `true`, `result.content[0].text` contains `agyDartVerifyToken`, and every raw JSON-RPC response line is `<= 8800` UTF-8 bytes.
- **Evidence.** Save all responses, `stderrByteLength: 0`, and `maxWireBytes <= 8800` to `<evidence-dir>/<prefix>--mcp-context.json`.

## Gotchas

- `context/server.js` uses `node:readline` over NDJSON; send one JSON object per `\n`-terminated line (do not use `Content-Length` headers).
- Node `>= 22` emits an `ExperimentalWarning` for `node:sqlite` unless suppressed at startup; any non-zero `stderr` byte count is a regression.
- `ctx_index` with `url` enforces SSRF DNS pinning and blocks private/loopback IPs unless `allowPrivateUrls` is explicitly enabled; use local fixture files for baseline verification.
