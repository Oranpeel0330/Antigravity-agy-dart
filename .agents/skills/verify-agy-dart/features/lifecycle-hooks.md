# Lifecycle Hooks and CLI Filter (`agy-dart hook`, `agy-dart cli-filter`)

`agy-dart` exposes five lifecycle hooks (`session-start`, `pre-tool-use`, `post-tool-use`, `pre-invocation`, `stop`) via `agy-dart hook <event>` plus `agy-dart cli-filter` for bounded command output filtering, all failing open on hook errors, emitting 0 bytes on `stderr` for hooks, and suppressing redundant/stale post-compact anchor injections.

## Sub-features

- `hook-pre-tool-use-dump-deny`: Denies compound/nested shell dump commands (`echo hi && cat big.log`, `bash -c "cat big.log"`), braced blocks (`{ cat big.log; }`), tilde/env/var targets (`cat ~/big.log`, `cat $HOME/big.log`, `cat $f`), unresolvable comma-joined targets (`Get-Content med.txt,med2.txt`), whitespace-separated cumulative dumps (`cat med.txt med2.txt`), and unescaped backtick target names over `run_command`.
- `hook-pre-tool-use-paged-allow`: Allows bounded/paged commands (`echo hi && cat big.log | head -n 50`).
- `hook-pre-tool-use-cli-filter-rewrite`: Rewrites matched `run_command` invocations to `agy-dart cli-filter --rule <id> --b64 b:<raw-base64url>` with Windows shell-aware executable quoting (`os.Executable()` unquoted when spaceless, `& "<exe>"` for PowerShell when spaced, forward-slash quoted for Claude Bash on Windows), safe `cd`/`Set-Location` unwrapping, built-in `gradle` rule (`-i`/`-s` allowed), and strict `Built-in > Project > Global` (`~/.agy-dart/filters.json` / `AGY_DART_FILTERS_PATH`) precedence. Also enforces read-dedup, tiered read-size guard, sensitive-file guard, daemon auto-promote, and records interception/ghost telemetry (`RecordEvent`, `RecordGhostInterception`/`UpdateGhostRecall`).
- `hook-agents-md-zero-sqlite`: Allows `read_file` on `AGENTS.md` without creating a SQLite DB (`0-SQLite` fast path) when `SensitiveFileGuard` is empty/off (on Windows, optional native C frontend `native/hook-fast-win` / `agy-dart-hook.exe` handles lossless `pre-tool-use` fast paths `<= 64 KiB` and forwards everything else or when `AGY_DART_HOOK_FAST_C=0`).
- `hook-session-start-post-preinv`: Exercises `session-start` (`injectSteps`, `>24,000 B` oversized rule warnings, 6s ctx timeout), `post-tool-use` (`{}`, read invalidation, `run_checks` batch verification recording, and `ClearFailuresOnCommit` on clean mutating `git commit`, 3.5s ctx timeout), and `pre-invocation` (`{}` or single-shot Turn-0 / mid-turn `[agy-dart post-compact anchor]` with 0 `metadata`, provenance/guidance, `User instructions:` / `Redlines:`, active skills, disk-verified hot files, failing checks, open tasks / partial-task notice, optional inline rehydration, cold-start `RecoverSession` / brain-root inference, `UIAlert`, and exact `sessionId` footer — suppressed on `CompactionEpisodeStale`, `CtxResumeDeliveredAfterCompact`, pending Turn-0 `/compact`, or non-primary/subagent/keepalive turns; also clears stale `IdleWakeupGuard` `blocked_turn` state; 8s ctx timeout).
- `hook-stop-zero-sqlite`: Evaluates `stop` payloads with no existing DB and emits exact `{"decision":"allow"}` with no `reason` field, no DB created, and 0-byte `stderr`.
- `hook-fail-open`: Malformed stdin JSON to `pre-tool-use` exits `0` with `{}` and `0`-byte `stderr`.
- `cli-filter-generic`: Runs `agy-dart cli-filter --rule <rule> --b64 b:<raw-base64url>` (supporting built-in `generic`, `gradle`, `test-runner` with TAP `# SKIP`/`# TODO` preservation, and custom rules; on Windows, applies `500ms` inherited-pipe `DrainAfterExit` and emits incomplete-output warnings if grandchild processes hold pipes open) and returns bounded child output (`<= 8800` B) with child exit code preserved.

## How to get to it (user POV)

- Pipe a JSON hook payload (Antigravity `toolCall` or Claude Code `hook_event_name`/`tool_name` dialect) into `agy-dart hook <session-start|pre-tool-use|post-tool-use|pre-invocation|stop>` or invoke `agy-dart cli-filter --rule <rule> --b64 b:<raw-base64url>` with `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` set inside `TMP_DIR`.
- Run `go run .agents/skills/verify-agy-dart/scripts/drive-verify.go --evidence-dir <dir>` to run all hook and `cli-filter` cases automatically.

## Driving it with Go CLI stdio

Preconditions:

- `<TMP_DIR>/agy-dart(.exe)` is compiled from `./cmd/agy-dart` with `CGO_ENABLED=0`.
- `TMP_DIR` exists with `home/`, `fixture/AGENTS.md`, and `fixture/big.log` (>32 KB) (optionally `fixture/med.txt` + `fixture/med2.txt` if also exercising whitespace-separated cumulative multi-file dump `cat med.txt med2.txt`).
- `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` point inside `TMP_DIR`, with `ANTIGRAVITY_*`, `AGY_DART_*`, `SIDECAR_*`, and `PORT` stripped, and `SensitiveFileGuard` unset/`off`.

- **Compound, nested, braced, var, comma, and backtick shell dump deny.** Run `agy-dart hook pre-tool-use` with `run_command` `CommandLine` payloads covering `echo hi && cat big.log`, `bash -c "cat big.log"`, `{ cat big.log; }`, `cat $f`, `Get-Content med.txt,med2.txt`, and ``cat my` file.txt``. Observable result: exit code `0`, `stderr` is `0` bytes, stdout parses as JSON with `decision === "deny"`.
- **Paged allow.** Run `agy-dart hook pre-tool-use` with `run_command` `CommandLine: "echo hi && cat big.log | head -n 50"`. Observable result: exit code `0`, `stderr` is `0` bytes, stdout parses as JSON with `decision === "allow"`.
- **`AGENTS.md` 0-SQLite allow.** Run `agy-dart hook pre-tool-use` with `read_file` on `<TMP_DIR>/fixture/AGENTS.md` against a fresh `AGY_DART_DB_PATH`. Observable result: exit code `0`, `stderr` is `0` bytes, `decision === "allow"`, and `AGY_DART_DB_PATH` is not created.
- **Session-start, post-tool-use, pre-invocation, and fail-open.** Pipe valid payloads to `session-start` (`injectSteps` present), `post-tool-use` (`{}`), `pre-invocation` (`{}`), and malformed `{bad-json` to `pre-tool-use` (`{}`). Observable result: exit code `0`, `stderr` is `0` bytes.
- **Stop 0-SQLite allow.** Run `agy-dart hook stop` with `{"conversationId":"verify-stop","terminationReason":"COMPLETED"}` against a fresh `AGY_DART_DB_PATH`. Observable result: exit code `0`, `stderr` is `0` bytes, stdout equals `{"decision":"allow"}` with no `reason` property, and `AGY_DART_DB_PATH` is not created.
- **CLI filter.** Run `agy-dart cli-filter --rule generic --b64 b:<raw-base64url("echo cli-filter-verify-ok")>` (i.e. `--b64 b:ZWNobyBjbGktZmlsdGVyLXZlcmlmeS1vaw`). Observable result: exit code `0`, stdout contains `cli-filter-verify-ok`, `<= 8800` B.
- **Evidence.** Save inputs, outputs, `stderrByteLength: 0`, and `exitCode: 0` for all hook and `cli-filter` cases to `<evidence-dir>/<prefix>--lifecycle-hooks.json`.

## Gotchas

- Never omit `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, or `AGY_DART_CONFIG_PATH` (and strip `AGY_DART_FILTERS_PATH` via `AGY_DART_*`) when invoking hooks or `cli-filter` manually, or `agy-dart` may read/write `~/.agy-dart/`.
- `cli-filter --b64` only decodes URL-safe base64 (`RawURLEncoding`/`URLEncoding`) when prefixed with `b:`; unprefixed `--b64` uses standard base64 and fails with exit code `2` on `-` or `_` characters.
- `Get-Content med.txt,med2.txt` denies via the unresolvable-path fallback (`extractFileDumpTargets` does not split on commas); cumulative multi-file byte summing requires whitespace-separated paths (`cat med.txt med2.txt`).
- There is no `pre-compact` hook subcommand; compaction detection and `[agy-dart post-compact anchor]` injection live inside `agy-dart hook pre-invocation` (and in `dsh/plugin.mjs` for DSH hosts, though `dsh/recovery.mjs` is absent on pure-Go so the dynamic import fails open).
- The `AGENTS.md` `0-SQLite` fast allow only runs when `SensitiveFileGuard` is empty or `"off"`.
- `hook` subcommands intentionally silence `stderr` and fail open (`{}` or `{"decision":"allow"}`) on malformed input.
