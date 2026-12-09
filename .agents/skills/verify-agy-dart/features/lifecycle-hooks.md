# Lifecycle Hooks (`agy-dart hook`)

`agy-dart` exposes five lifecycle hooks (`session-start`, `pre-tool-use`, `post-tool-use`, `pre-invocation`, `stop`) via `agy-dart hook <event>` that communicate over stdin/stdout JSON, fail open on errors, emit 0 bytes on `stderr`, and avoid mid-turn prompt-cache prefix pollution.

## Sub-features

- `hook-pre-tool-use-dump-deny`: Denies compound and nested shell dump commands (`echo hi && cat big.log`, `bash -c "cat big.log"`) over `run_command`.
- `hook-pre-tool-use-paged-allow`: Allows bounded/paged commands (`echo hi && cat big.log | head -n 50`).
- `hook-agents-md-zero-sqlite`: Allows `read_file` on `AGENTS.md` without creating a SQLite DB (`0-SQLite` fast path).
- `hook-stop-zero-sqlite`: Evaluates `stop` payloads with no existing DB and emits exact `{"decision":"allow"}` with no `reason` field, no DB created, and 0-byte `stderr`.

## How to get to it (user POV)

- Pipe a JSON hook payload into `agy-dart hook pre-tool-use` or `agy-dart hook stop` with `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` set inside `TMP_DIR`.
- Run `go run .agents/skills/verify-agy-dart/scripts/drive-verify.go --evidence-dir <dir>` to run all hook cases automatically.

## Driving it with Go CLI stdio

Preconditions:

- `<TMP_DIR>/agy-dart(.exe)` is compiled from `./cmd/agy-dart` with `CGO_ENABLED=0`.
- `TMP_DIR` exists with `home/`, `fixture/AGENTS.md`, and `fixture/big.log` (>32 KB).
- `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` point inside `TMP_DIR`, with `ANTIGRAVITY_*`, `AGY_DART_*`, `SIDECAR_*`, and `PORT` stripped.

- **Compound & nested shell dump deny.** Run `agy-dart hook pre-tool-use` with `run_command` `CommandLine: "echo hi && cat big.log"` and `bash -c "cat big.log"`. Observable result: exit code `0`, `stderr` is `0` bytes, stdout parses as JSON with `decision === "deny"`.
- **Paged allow.** Run `agy-dart hook pre-tool-use` with `run_command` `CommandLine: "echo hi && cat big.log | head -n 50"`. Observable result: exit code `0`, `stderr` is `0` bytes, stdout parses as JSON with `decision === "allow"`.
- **`AGENTS.md` 0-SQLite allow.** Run `agy-dart hook pre-tool-use` with `read_file` on `<TMP_DIR>/fixture/AGENTS.md` against a fresh `AGY_DART_DB_PATH`. Observable result: exit code `0`, `stderr` is `0` bytes, `decision === "allow"`, and `AGY_DART_DB_PATH` is not created.
- **Stop 0-SQLite allow.** Run `agy-dart hook stop` with `{"conversationId":"verify-stop","terminationReason":"COMPLETED"}` against a fresh `AGY_DART_DB_PATH`. Observable result: exit code `0`, `stderr` is `0` bytes, stdout equals `{"decision":"allow"}` with no `reason` property, and `AGY_DART_DB_PATH` is not created.
- **Evidence.** Save inputs, outputs, `stderrByteLength: 0`, and `exitCode: 0` for all hook cases to `<evidence-dir>/<prefix>--lifecycle-hooks.json`.

## Gotchas

- Never omit `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, or `AGY_DART_CONFIG_PATH` when invoking hooks manually, or `pre-tool-use` may read/write `~/.agy-dart/`.
- `hook` subcommands intentionally silence `stderr` and fail open (`{}` or `{"decision":"allow"}`) on malformed input.
