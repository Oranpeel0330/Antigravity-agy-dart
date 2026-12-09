# MCP Fast Server (`agy-dart_fast`)

`agy-dart_fast` (`fast/mcp-server.mjs`) is a zero-dependency stdio JSON-RPC MCP server providing `batch_search`, `apply_edits`, `read_slices`, and `run_checks` with sub-8.8 KB UTF-8 responses and 0-byte `stderr`.

## Sub-features

- `fast-handshake`: Completes MCP `initialize` + `notifications/initialized` + `tools/list` with canonical tool definitions and 0-byte `stderr`.
- `fast-batch-search`: Executes concurrent `text` and `glob` queries via `batch_search` against an isolated fixture directory.
- `fast-read-slices`: Returns symbol outlines (`outlines`) and exact line ranges (`lineRanges`) via `read_slices`.
- `fast-wire-budget`: Enforces `Buffer.byteLength(line, "utf8") <= 8800` on every outbound JSON-RPC line.

## How to get to it (user POV)

- Spawn `node fast/mcp-server.mjs` over stdio with `AGY_DART_DB_PATH` and `AGY_DART_CONFIG_PATH` pointing into `TMP_DIR`.
- Run `node .agents/skills/verify-agy-dart/scripts/drive-verify.mjs --evidence-dir <dir>` to execute all `fast` roundtrips automatically.

## Driving it with stdio JSON-RPC

Preconditions:

- `TMP_DIR` exists with `config.json` and `fixture/sample.js`.
- `AGY_DART_DB_PATH`, `AGY_DART_CONFIG_PATH`, and `AGY_DART_DISABLE_COMPILE_CACHE=1` are set in the child environment.

- **Handshake.** Send `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"verify-agy-dart","version":"1.0.0"}}}` followed by `{"jsonrpc":"2.0","method":"notifications/initialized"}` and `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`. Observable result: `id: 1` returns `result.serverInfo`; `id: 2` returns `result.tools` containing `batch_search`, `apply_edits`, `read_slices`, and `run_checks`; `stderr` is `0` bytes.
- **Batch search.** Send `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"batch_search","arguments":{"cwd":"<TMP_DIR>/fixture","queries":[{"type":"text","pattern":"verifyTargetSymbol","outputMode":"content"},{"type":"glob","pattern":"*.js"}]}}}`. Observable result: `result.isError` is not `true`, `result.content[0].text` includes `## Query 1 [text]` with `verifyTargetSymbol` and `## Query 2 [glob]` with `sample.js`, and the raw JSON-RPC line is `<= 8800` UTF-8 bytes.
- **Read slices.** Send `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"read_slices","arguments":{"cwd":"<TMP_DIR>/fixture","outlines":["sample.js"],"lineRanges":["sample.js:1-5"]}}}`. Observable result: `result.isError` is not `true`, `result.content[0].text` contains the outline for `sample.js` and lines `1-5`, and the raw JSON-RPC line is `<= 8800` UTF-8 bytes.
- **Evidence.** Save the handshake, `tools/list`, `batch_search`, and `read_slices` results plus `stderrByteLength: 0` and `maxWireBytes <= 8800` to `<evidence-dir>/<prefix>--mcp-fast.json`.

## Gotchas

- `fast/mcp-server.mjs` auto-detects `Content-Length` vs NDJSON from the first inbound message; do not mix both framing modes on the same stream.
- Calling `read_slices` or `batch_search` without an explicit `cwd` falls back to `process.cwd()` or `roots/list`; always pass `cwd: "<TMP_DIR>/fixture"` so the server never scans the repo or `~/.agy-dart/`.
- `apply_edits` mutates files on disk; keep any write tests inside `<TMP_DIR>/fixture` and never target repo files.
