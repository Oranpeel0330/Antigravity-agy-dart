# Lifecycle Hooks (`hooks/*.mjs`)

`agy-dart` ships five lifecycle hooks (`session-start.mjs`, `pre-tool-use.mjs`, `post-tool-use.mjs`, `pre-invocation.mjs`, `stop.mjs`) that communicate with the host via stdin/stdout JSON, fail open on errors, emit 0 bytes on `stderr`, and avoid mid-turn prompt-cache prefix pollution.

## Sub-features

- `hook-pre-tool-use`: Evaluates `PreToolUse` payloads (such as `read_file`) on stdin and emits `{"decision":"allow"}` (or bounded read-guard response) with 0-byte `stderr`.
- `hook-stop`: Evaluates `Stop` payloads on stdin and emits exact `{"decision":"allow"}` with no `reason` field and 0-byte `stderr`.
- `hook-fail-open`: Exits `0` with `{"decision":"allow"}` even when `AGY_DART_DB_PATH` does not yet exist (`0-SQLite` fast path).

## How to get to it (user POV)

- Pipe a JSON hook payload into `node hooks/pre-tool-use.mjs` or `node hooks/stop.mjs` with `AGY_DART_DB_PATH` and `AGY_DART_CONFIG_PATH` set inside `TMP_DIR`.
- Run `node .agents/skills/verify-agy-dart/scripts/drive-verify.mjs --evidence-dir <dir>` to run both hook invocations automatically.

## Driving it with Node.js stdio

Preconditions:

- `TMP_DIR` exists with `config.json` and `fixture/sample.js`.
- `AGY_DART_DB_PATH`, `AGY_DART_CONFIG_PATH`, and `AGY_DART_DISABLE_COMPILE_CACHE=1` are set in the child environment.

- **PreToolUse (`read_file`).** Run `node hooks/pre-tool-use.mjs` with stdin `{"toolCall":{"name":"read_file","args":{"Path":"<TMP_DIR>/fixture/sample.js","StartLine":1,"EndLine":10}},"conversationId":"verify-conv-1"}`. Observable result: exit code `0`, `stderr` is `0` bytes, stdout parses as JSON with `decision === "allow"`.
- **Stop.** Run `node hooks/stop.mjs` with stdin `{"conversationId":"verify-conv-1","terminationReason":"COMPLETED"}`. Observable result: exit code `0`, `stderr` is `0` bytes, stdout trimmed equals `{"decision":"allow"}` with no `reason` property.
- **Evidence.** Save stdin, stdout, `stderrByteLength: 0`, and `exitCode: 0` for both hooks to `<evidence-dir>/<prefix>--lifecycle-hooks.json`.

## Gotchas

- `hooks/stop.mjs` intentionally does not create a brand-new SQLite DB if `AGY_DART_DB_PATH` does not exist yet; run `PreToolUse` or `ctx_doctor` first if testing lease transitions, or run `stop.mjs` standalone to verify the `0-SQLite` fast path.
- Never omit `AGY_DART_DB_PATH` when invoking hooks manually, or `hooks/pre-tool-use.mjs` will write `file_reads` / `watchdog_lease` rows to `~/.agy-dart/context.db`.
