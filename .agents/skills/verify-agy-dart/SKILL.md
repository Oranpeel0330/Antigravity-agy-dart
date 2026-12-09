---
name: verify-agy-dart
description: "Self-contained pure-Go verification skill for agy-dart: compiles ./cmd/agy-dart in an isolated temp directory and drives real stdio JSON-RPC MCP servers (agy-dart mcp fast, agy-dart mcp context), lifecycle hooks (agy-dart hook pre-tool-use, agy-dart hook stop), sidecar HTTP (SidecarApp and Standalone), audit/installer commands, and invariant checks with strict HOME/USERPROFILE/DB/config isolation."
---

# Verify `agy-dart`

Use this skill to verify `agy-dart` end-to-end against real compiled `agy-dart` MCP servers, lifecycle hooks, sidecar HTTP modes, and CLI audit/installer commands without touching live user state.

## Never

- **Never** run verification without simultaneously isolating `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` inside a fresh temporary directory (and stripping inherited `ANTIGRAVITY_*`, `AGY_DART_*`, `SIDECAR_*`, and `PORT`). Without full isolation, `agy-dart` reads and mutates `~/.agy-dart/` (including cache and `context.db`), `~/.agy-dart/config.json`, or `~/.gemini/`.
- **Never** mutate `~/.agy-dart/` (including cache), `~/.gemini/`, or the main repository checkout during verification.
- **Never** write evidence files inside a git-tracked directory; always pass an explicit `--evidence-dir` outside the repo (or in an untracked evidence folder).
- **Never** kill processes by image name (`agy-dart.exe`, `agy-dart`). Only terminate PIDs spawned by the current verification run.
- **Never** relax assertions or skip `stderr === 0 bytes` / `<= 8,800 B` UTF-8 wire-cap checks to make a run pass.

## Launch

`agy-dart` compiles to a single `CGO_ENABLED=0` Go binary (`./cmd/agy-dart`) exposing stdio JSON-RPC MCP servers (`agy-dart mcp fast`, `agy-dart mcp context`), lifecycle hooks (`agy-dart hook <event>`), HTTP sidecar (`agy-dart sidecar`), and CLI audit/installer subcommands.

1. Create an isolated temporary directory `TMP_DIR` (for example via `os.MkdirTemp("", "agy-verify-*")`).
2. Build the binary into `TMP_DIR`: `CGO_ENABLED=0 go build -ldflags="-s -w" -o <TMP_DIR>/agy-dart(.exe) ./cmd/agy-dart`.
3. Set isolated environment variables for every child process (after stripping `ANTIGRAVITY_*`, `AGY_DART_*`, `SIDECAR_*`, `PORT`):
   - `HOME=<TMP_DIR>/home`
   - `USERPROFILE=<TMP_DIR>/home`
   - `AGY_DART_DB_PATH=<TMP_DIR>/context.db`
   - `AGY_DART_CONFIG_PATH=<TMP_DIR>/config.json`
4. Write `<TMP_DIR>/config.json` with `{"dbPath":"<TMP_DIR>/context.db"}` and seed `<TMP_DIR>/fixture/` containing `sample.js` and `sample.md`.
5. Spawn `<TMP_DIR>/agy-dart mcp fast` and `<TMP_DIR>/agy-dart mcp context` over stdio NDJSON.
6. Readiness: send `initialize` (`protocolVersion: "2024-11-05"`), wait for the JSON-RPC `result` containing `serverInfo`, then send `notifications/initialized` and `tools/list`. Readiness is confirmed only when `tools/list` returns the sorted expected tool names and `stderr` remains `0` bytes.
7. Teardown: close `stdin`, wait briefly for graceful exit, then kill only the spawned child PID if still alive.

## Doctor

Run these read-only checks whenever anything looks wrong or before driving a full run:

1. Verify Go toolchain: `go version`.
2. Verify architecture and license invariants: `CGO_ENABLED=0 go test -count=1 ./internal/archtest/...`.
3. Verify `go vet` and full test suite: `CGO_ENABLED=0 go vet ./...` and `CGO_ENABLED=0 go test -count=1 ./...`.
4. With isolated `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH`:
   - `agy-dart version` (exit 0, 0 B stderr).
   - `agy-dart audit prefix-budget --json`.
   - `agy-dart audit cache --workspace . --no-live --json`.
   - Over stdio JSON-RPC to `agy-dart mcp context`, call `ctx_doctor` and assert `dbPath` resolves inside `TMP_DIR` (never `~/.agy-dart/context.db`).

## Drive

Follow [features/index.md](./features/index.md) for baseline preconditions, conventions, and the per-feature driving steps:

- [MCP Fast Server (`agy-dart mcp fast`)](./features/mcp-fast.md): `initialize`, `tools/list` (4 sorted tools), `batch_search`, `read_slices`, `apply_edits`, `run_checks`, 0-byte `stderr`, and `<= 8,800 B` UTF-8 response line cap.
- [MCP Context Server (`agy-dart mcp context`)](./features/mcp-context.md): `initialize`, `tools/list` (8 sorted tools), `ctx_doctor`, `ctx_index`, `ctx_search`, `ctx_execute`, `ctx_stats`, `ctx_purge`, 0-byte `stderr`, and `<= 8,800 B` UTF-8 response line cap.
- [Lifecycle Hooks (`agy-dart hook`)](./features/lifecycle-hooks.md): `pre-tool-use` and `stop` stdin/stdout JSON contracts, compound/nested shell dump deny, paged allow, `AGENTS.md` 0-SQLite allow, fail-open behavior, and 0-byte `stderr`.
- [Invariants, Sidecar, and Installer](./features/invariants-and-packaging.md): `gofmt`, `go vet`, `go test`, `audit prefix-budget`, `audit cache`, `sidecar` (SidecarApp and Standalone), and fake-HOME `install`/`doctor`/`uninstall`.

## Evidence

Every verification run must produce concrete evidence in `--evidence-dir` (outside git):

- Drive real compiled `agy-dart` stdio JSON-RPC, hook, sidecar HTTP, and CLI child processes; never call internal helper functions as a substitute.
- Record both the request/input and the observed response/output, exit code, `stderrByteLength` (must be `0`), and `maxWireBytes` (must be `<= 8800` for MCP responses).
- When proving a bug fix, name files with `before-fix--<what>.json` / `after-fix--<what>.json` (or `--prefix before-fix` / `--prefix after-fix` on the helper).
- Confirm all evidence files remain in `--evidence-dir` after cleanup completes.

## Cleanup

1. Terminate only the child PIDs spawned during the verification run (handled by `drive-verify.go`).
2. Remove `TMP_DIR` recursively (`os.RemoveAll(tmpDir)`).
3. Do **not** remove `--evidence-dir` or any files inside it.

## Helpers

Run the zero-dependency Go stdlib driver from the `agy-dart` repository root:

```powershell
go run .agents/skills/verify-agy-dart/scripts/drive-verify.go --evidence-dir <absolute-evidence-dir>
```

Optional flags:
- `--workspace <path>`: `agy-dart` repo root to test (defaults to the current working directory).
- `--prefix <label>`: filename prefix for saved evidence files (default: `verify`).

The driver exits `0` only if `version`, every MCP roundtrip, hook invocation, sidecar HTTP check, audit/installer lifecycle, 0-byte stderr check, `<= 8,800 B` UTF-8 wire-budget check, and HOME/DB-isolation assertion passes.
