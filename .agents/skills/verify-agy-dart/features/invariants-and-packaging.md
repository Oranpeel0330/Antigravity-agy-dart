# Invariants, Sidecar, and Installer

`agy-dart` enforces Go formatting, package-layer DAG, license allowlist, Turn-0 prefix budgets, prompt-cache audits, HTTP sidecar auth (SidecarApp and Standalone), and installer lifecycle in a single binary.

## Sub-features

- `inv-gofmt-vet-test`: `gofmt -l`, `CGO_ENABLED=0 go vet ./...`, and `CGO_ENABLED=0 go test -count=1 ./...` (including `internal/archtest` DAG/license/web-audit tests and `embed_test.go` bundle parity).
- `inv-audit-prefix-budget`: `agy-dart audit prefix-budget --json` verifies Turn-0 token budget and canonical MCP tool fingerprints.
- `inv-audit-cache`: `agy-dart audit cache --workspace . --no-live --json` verifies embedded bundle, `~/.agents/skills`, read-only `hostBaseline`, and offline cache audit.
- `inv-audit-harness-retro`: `agy-dart audit harness --workspace . --workspace-only --json` (`audit prompt` alias) and `agy-dart audit retro --days 14 --brain-root <TMP_DIR>/brain --format json` verify 0-LLM harness ablation and friction retrospective reports (`--help` supported on `audit`, `audit harness`, and `audit retro`; additional CLI reports: `audit quota`, `audit memory`, `benchmark cache`).
- `inv-sidecar-http`: `agy-dart sidecar` in both SidecarApp (`X-Sidecar-Token`/`?token=`, 401/200) and Standalone (`X-Agy-Dart-Token`, 403/200) modes, `Host`/`Origin`/`Referer`/`Sec-Fetch-Site` `403` guards (validating `Host`/`Origin` ports `1..65535` and rejecting `Referer` userinfo), `/ui/` prefix containment (`404` on traversal), `POST /api/maintenance` `uiAppearance` enum validation (`400`), `GET /` 200, `GET /preload.js` 200, `GET /ui/favicon.svg` `200` with `X-Agy-Dart-Instance: <standalone|hosted>/<nonce>` (`.live` runtime discovery under `~/.agy-dart/dashboards/`), `/api/island-stream` SSE (`KindStream`, Standalone only), `/api/island-state`, `/api/watchdog/action`, `/api/popout`, `/api/remote-notify`, `/api/star-prompt`, `/api/auto-update`, `/api/update`, `POST /api/quota` preflight/cache, secret redaction on `/api/resume` and `/api/handoff`, and 0-byte `stderr` (`proc.SilenceStderr()` runs before `cli.Parse` for `mcp`/`hook` roles while `cli-filter` keeps stderr).
- `inv-installer-and-cli`: `agy-dart version` matches `plugin.json` (`2.0.0-beta.1`); `AGYFST04` BIC snapshot codec (`internal/index/snapshot_v4.go`) and stale-meta pruning (`internal/store/maintenance.go`); inside fake `HOME`/`USERPROFILE`, `agy-dart install --target agy --json` (also supports `claude`/`codex`/`dsh`/`all`, `--project`, `--mcp-only`, `--purge`, opt-in `--bin-shim`, and `status`/`mode`/`tool-loading` subcommands) -> `agy-dart doctor --target agy --json` (`"ok": true`, `projectFilters`, `globalFilters`) -> `agy-dart uninstall --target agy --json`, plus `agy-dart island` (64-bit Windows Direct2D/DirectWrite Dynamic Island; exit code `2` on non-Windows), fast-tool CLI aliases (`outline`, `search`, `slice`, `edit`, `check`), `agy-dart mcp-config`, `agy-dart swarm-brief`, and optional Windows C fast-path frontend (`native/hook-fast-win` -> `agy-dart-hook.exe`).

## How to get to it (user POV)

- Run `gofmt`, `go vet`, `go test` from the `agy-dart` repo root.
- Run `go run .agents/skills/verify-agy-dart/scripts/drive-verify.go --evidence-dir <dir>` to verify `version`, `audit`, `sidecar`, and `installer` end-to-end against isolated temp directories.

## Driving it with Go CLI

Preconditions:

- Current working directory is the `agy-dart` repository root (or target worktree).
- Go toolchain is available in `PATH` with `CGO_ENABLED=0`.
- `HOME`, `USERPROFILE`, `AGY_DART_DB_PATH`, and `AGY_DART_CONFIG_PATH` are isolated inside `TMP_DIR`.

- **Static & unit invariants.** Run `gofmt -l .agents/skills cmd internal embed.go embed_test.go`, `CGO_ENABLED=0 go vet ./...`, and `CGO_ENABLED=0 go test -count=1 ./...`. Observable result: `gofmt -l` prints nothing; `go vet` and `go test` exit `0`.
- **Audit CLI.** Run `agy-dart audit prefix-budget --json`, `agy-dart audit cache --workspace <repo> --no-live --json`, `agy-dart audit harness --workspace <repo> --workspace-only --json`, and `agy-dart audit retro --days 14 --brain-root <TMP_DIR>/brain --format json`. Observable result: all exit `0` and emit valid JSON reports.
- **Sidecar HTTP modes.** Start `agy-dart sidecar` in SidecarApp mode (all four required env vars: `ANTIGRAVITY_LS_ADDRESS=127.0.0.1:19999`, `ANTIGRAVITY_CSRF_TOKEN=verify-csrf`, `ANTIGRAVITY_SIDECAR_WEB_PORT=0`, `ANTIGRAVITY_SIDECAR_UI_TOKEN=...`, plus `AGY_DART_DISABLE_POPOUT_SPAWN=1`, `AGY_DART_DISABLE_LIVENESS_GUARD=1`) and Standalone mode (`PORT=0`, `AGY_DART_DISABLE_LIVENESS_GUARD=1`, `AGY_DART_DISABLE_POPOUT_SPAWN=1`). Observable result: `GET /` returns `200`, unauthenticated `POST /api/stats` returns `401` (SidecarApp) or `403` (Standalone), bad `Host`/`Origin` returns `403`, authenticated `POST /api/stats` returns `200`, and `stderr` is `0` bytes.
- **Installer lifecycle & CLI helpers.** Run `install --target agy --json`, `doctor --target agy --json` (assert JSON `"ok": true`; `doctor --json` exits `0` even when `"ok": false`), and `uninstall --target agy --json` inside fake `HOME`, plus `agy-dart mcp-config --host generic --profile readonly --schema-compat minimal` and `agy-dart swarm-brief`. Observable result: all exit `0` without touching the real user `~/.gemini/` or `~/.agy-dart/` directories.
- **Evidence.** Save outputs to `<evidence-dir>/<prefix>--sidecar.json` and `<evidence-dir>/<prefix>--cli-audit-installer.json`.

## Gotchas

- `SidecarApp` mode only activates when all four `ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN`, `ANTIGRAVITY_SIDECAR_WEB_PORT`, and `ANTIGRAVITY_SIDECAR_UI_TOKEN` variables are non-empty and `SIDECAR_FORCE_HTTP != "1"`; omitting any of the four silently falls back to Standalone mode.
- `AGY_DART_DASHBOARD_PORT` in `--popout` mode (`agy-dart popout` alias) only prevents ephemeral `:0` binding; the port number comes from `PORT` or `ANTIGRAVITY_SIDECAR_WEB_PORT` (default `8765`). `agy-dart dashboard` is an alias for `agy-dart sidecar`.
- Running `agy-dart audit cache` with `--no-live` disables live transcript scanning and `--safety-audit`, but still scans `<configDir>/skills`, `~/.agents/skills`, and host built-in skill baselines (`hostBaseline`) unless `HOME`/`--config-dir` is isolated inside `TMP_DIR` or `--workspace-only` is passed.
- Always set `AGY_DART_DISABLE_LIVENESS_GUARD=1` and `AGY_DART_DISABLE_POPOUT_SPAWN=1` when driving `agy-dart sidecar` in headless verification (popout suppression applies to both Standalone and SidecarApp modes).
