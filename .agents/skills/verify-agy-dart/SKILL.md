---
name: verify-agy-dart
description: "Self-contained verification skill for agy-dart: drives real stdio JSON-RPC MCP servers (fast/mcp-server.mjs, context/server.js), lifecycle hooks (pre-tool-use.mjs, stop.mjs), and invariant/packaging checks (verify:pkg, brief:check, prefix:budget, cache-audit) against isolated temp directories and writes concrete evidence."
---

# Verify `agy-dart`

Use this skill to verify `agy-dart` end-to-end against real MCP servers, lifecycle hooks, and repository invariant scripts without touching live user state.

## Never

- **Never** run verification without setting `AGY_DART_DB_PATH` and `AGY_DART_CONFIG_PATH` to paths inside a fresh temporary directory. Without both overrides, `context/server.js`, `fast/mcp-server.mjs`, and `hooks/*.mjs` read and mutate `~/.agy-dart/context.db` and `~/.agy-dart/config.json`.
- **Never** mutate `~/.agy-dart/`, `~/.gemini/`, or the main repository checkout during verification.
- **Never** write evidence files inside a git-tracked directory; always pass an explicit `--evidence-dir` outside the repo (or in an untracked evidence folder).
- **Never** kill processes by image name (`node.exe`, `node`). Only terminate PIDs spawned by the current verification run.
- **Never** relax assertions or skip `stderr === 0 bytes` / `<= 8,800 B` UTF-8 wire-cap checks to make a run pass.

## Launch

`agy-dart` exposes two stdio JSON-RPC MCP servers (`fast/mcp-server.mjs` and `context/server.js`) and five short-lived lifecycle hooks (`hooks/*.mjs`). There is no persistent HTTP server required for core MCP/hook verification.

1. Create an isolated temporary directory `TMP_DIR` (for example via `os.tmpdir()`).
2. Set isolated environment variables for every child process:
   - `AGY_DART_DB_PATH=<TMP_DIR>/context.db`
   - `AGY_DART_CONFIG_PATH=<TMP_DIR>/config.json`
   - `AGY_DART_DISABLE_COMPILE_CACHE=1`
3. Write `<TMP_DIR>/config.json` with `{"dbPath":"<TMP_DIR>/context.db"}` and seed a small fixture directory `<TMP_DIR>/fixture` containing a source file and a Markdown file.
4. Spawn `node fast/mcp-server.mjs` and `node context/server.js` with `stdio: ["pipe", "pipe", "pipe"]` and newline-delimited JSON-RPC (NDJSON).
5. Readiness: send `initialize` (`protocolVersion: "2024-11-05"`), wait for the JSON-RPC `result` containing `serverInfo`, then send `notifications/initialized` and `tools/list`. Readiness is confirmed only when `tools/list` returns the expected tool names and `stderr` remains `0` bytes.
6. Teardown: close `stdin`, wait briefly for graceful exit, then `kill()` the spawned child PID if still alive.

## Doctor

Run these read-only checks whenever anything looks wrong or before driving a full run:

1. Verify Node.js `>= 22.16.0`: `node -v`.
2. Verify packaging and import-graph integrity: `npm run verify:pkg`.
3. Verify `AI_REVIEW_BRIEF.md` zero-drift guard: `npm run brief:check`.
4. Verify Turn-0 prefix budget and canonical `tools/list`: `npm run prefix:budget`.
5. Verify offline prompt-cache audit: `node scripts/cache-audit.mjs --workspace . --no-live`.
6. Over stdio JSON-RPC to `context/server.js`, call `ctx_doctor` and assert the reported `dbPath` resolves inside `TMP_DIR` (never `~/.agy-dart/context.db`).

## Drive

Follow [features/index.md](./features/index.md) for baseline preconditions, conventions, and the per-feature driving steps:

- [MCP Fast Server (`agy-dart_fast`)](./features/mcp-fast.md): `initialize`, `tools/list`, `batch_search`, `read_slices`, 0-byte `stderr`, and `<= 8,800 B` UTF-8 response line cap.
- [MCP Context Server (`agy-dart_context`)](./features/mcp-context.md): `initialize`, `tools/list`, `ctx_doctor`, `ctx_index`, `ctx_search`, 0-byte `stderr`, and `<= 8,800 B` UTF-8 response line cap.
- [Lifecycle Hooks (`hooks/*.mjs`)](./features/lifecycle-hooks.md): `pre-tool-use.mjs` and `stop.mjs` stdin/stdout JSON contracts, fail-open behavior, zero mid-turn prefix pollution, and 0-byte `stderr`.
- [Invariants and Packaging](./features/invariants-and-packaging.md): `verify:pkg`, `brief:check`, `prefix:budget`, and `cache-audit`.

## Evidence

Every verification run must produce concrete evidence in `--evidence-dir` (outside git):

- Drive real stdio JSON-RPC and hook child processes; never call internal helper functions as a substitute.
- Record both the request/input and the observed response/output, exit code, `stderrByteLength` (must be `0`), and `maxWireBytes` (must be `<= 8800` for MCP responses).
- When proving a bug fix, name files with `before-fix--<what>.json` / `after-fix--<what>.json` (or `--prefix before-fix` / `--prefix after-fix` on the helper).
- For silent-success CLI commands, record the exit code (`0`) alongside stdout/stderr.
- Confirm all evidence files remain in `--evidence-dir` after cleanup completes.

## Cleanup

1. Terminate only the child PIDs spawned during the verification run (already handled in `finally` by `drive-verify.mjs`).
2. Remove `TMP_DIR` recursively (`fs.rmSync(tmpDir, { recursive: true, force: true })`).
3. Do **not** remove `--evidence-dir` or any files inside it.

## Helpers

Run the zero-dependency ESM driver from the `agy-dart` repository root:

```powershell
node .agents/skills/verify-agy-dart/scripts/drive-verify.mjs --evidence-dir <absolute-evidence-dir>
```

Optional flags:
- `--workspace <path>`: `agy-dart` repo root to test (defaults to the repo containing the script).
- `--prefix <label>`: filename prefix for saved evidence files (default: `verify`).

The driver exits `0` only if every MCP roundtrip, hook invocation, 0-byte stderr check, `<= 8,800 B` UTF-8 wire-budget check, and DB-isolation assertion passes.
