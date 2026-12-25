<div align="center">

[简体中文](README.zh-CN.md) · **English**

<img src="assets/logo.svg" alt="agy-dart logo" width="80" />

# agy-dart

**Zero-dependency context, prompt-cache, and session-rescue harness for AI coding agents**

Built for **Google Antigravity**, **OpenAI Codex** (`GTP-dart`), **Claude Code**, and **DeepSeek Harness**

[![GitHub Stars](https://img.shields.io/github/stars/zou172866/Antigravity-agy-dart?style=flat&color=f59e0b)](https://github.com/zou172866/Antigravity-agy-dart/stargazers)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Node.js 22.16+ (22.x) or 24+](https://img.shields.io/badge/Node.js-22.16%2B_(22.x)_or_24%2B-38bdf8.svg)](package.json)
[![Tests: 1,242 passing](https://img.shields.io/badge/Tests-1%2C242_passing-10b981.svg)](AI_REVIEW_BRIEF.md)
[![Glama MCP](https://glama.ai/mcp/servers/zou172866/Antigravity-agy-dart/badges/score.svg)](https://glama.ai/mcp/servers/zou172866/Antigravity-agy-dart)
[![Clones](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/zou172866/repo-traffic-archive/main/badges/Antigravity-agy-dart.json)](https://github.com/zou172866/repo-traffic-archive)
[![Security Policy](https://img.shields.io/badge/Security-Policy-818cf8.svg)](SECURITY.md)

[Quick Start](#quick-start) · [Supported Agents](#supported-agents) · [MCP Tools](#mcp-tools--permissions) · [Settings](#settings) · [Changelog](CHANGELOG.md) · [Pair with agy-cmd](https://github.com/zou172866/Antigravity-agy-cmd) · [Security](SECURITY.md)

</div>

---

## Supported Agents

| Coding Agent | Integration Mode | What You Get |
| :--- | :--- | :--- |
| **Google Antigravity** | Native plugin (default) | 5 lifecycle hooks, 12 MCP tools, live Aux Pane dashboard, native Dynamic Island (Windows C++20 / macOS AppKit), silent quota-burn monitor, idle wake-up guard, and Ed25519 self-updater |
| **OpenAI Codex** | Standalone native plugin [**`GTP-dart v0.1.0`**](gtp-dart/README.md) · or `--target codex` | Verified on **Codex CLI `0.177.1`**: local SQLite FTS5 log/doc indexing, thread-scoped `/compact` checkpoints, crash recovery snapshots, and an optional read-only Windows Dynamic Island & sidebar reading `CODEX_HOME/sessions` |
| **Claude Code** | CLI target (`--target claude`) | Zero-dependency `fast` + `context` MCP servers with automatic uninstall restore records |
| **DeepSeek Harness (`dsh`)** | Native runtime (`--target dsh`) | Isolated `~/.agy-dart/dsh-runtime`, per-session index isolation, and post-compaction user-correction recovery |

---

## Quick Start

Requires **Node.js 22.16+ (22.x) or Node.js 24+** (uses Node's built-in SQLite FTS5 trigram engine; zero third-party npm packages).

### Google Antigravity (one-line install)

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v1.22.15/install.ps1 | iex
```

**macOS / Linux:**

```bash
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v1.22.15/install.sh | sh
```

### OpenAI Codex (`GTP-dart` standalone plugin)

Download the verified standalone package [**`GTP-dart-0.1.0-classic-island.zip`**](https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/main/gtp-dart/GTP-dart-0.1.0-classic-island.zip) ([SHA-256](gtp-dart/GTP-dart-0.1.0-classic-island.zip.sha256)), extract it (keeping `.agents`), and run:

```bash
npm run install:codex
```

See [**`gtp-dart/README.md`**](gtp-dart/README.md) for Codex `/hooks` setup, MCP tool boundaries, local verification (`npm run verify:codex`), and the optional Windows Dynamic Island (`Start-Island.cmd`).

### Claude Code / DeepSeek Harness / Codex via Unified CLI

```bash
git clone --branch v1.22.15 --depth 1 https://github.com/zou172866/Antigravity-agy-dart.git
cd Antigravity-agy-dart

node bin/agy-dart.mjs install --target codex     # OpenAI Codex
node bin/agy-dart.mjs install --target claude    # Claude Code
node bin/agy-dart.mjs install --target dsh       # DeepSeek Harness (--profile <name> or --mcp-only)
```

<details>
<summary><strong>More install options (let Antigravity install it, single-project install, doctor, uninstall & post-install tips)</strong></summary>

**Let Antigravity install it:**

```text
Clone tag v1.22.15 of https://github.com/zou172866/Antigravity-agy-dart.git to a temp folder, run `node scripts/install.mjs install` (add `--install-rg` on Windows if `rg` is missing), and confirm `doctor` passes.
```

**Clone & install with custom flags:**

```bash
node scripts/install.mjs install                        # Global install (auto-syncs GEMINI_HOME & T3 ACP if present)
node scripts/install.mjs install --project /repo/path   # Single-project install
node scripts/install.mjs doctor                         # Check install health and live Sidecar status
node scripts/install.mjs uninstall                      # Uninstall (preserves ~/.agy-dart/context.db)
```

- Restart or reload Antigravity after installing and open a new chat. Custom `rules/*.local.md` files are preserved across upgrades. Disable any standalone `agy-fast` or `antigravity-plugin-context-mode` to avoid duplicate tools and rules.
- **If the dashboard is hidden** in Antigravity 2.40+, open the right Aux Pane and select **agy-dart Context** (or open `sidecar://agy-dart/dashboard/`). Set `"islandAutoLaunch": true` in `~/.agy-dart/config.json` to auto-launch the floating island.
- **Checking results after compaction**: A Git commit leaves prior failures open. In `ctx_resume`, inspect `unresolvedFailures` even if a later test passed, and rerun failures in the same working directory with the original command from the tool receipt.
- Local indexes and usage history live in `~/.agy-dart/context.db`. Call `ctx_purge` (or `ctx_purge` with `scope: "all"`) to clear saved indexes before uninstalling.

</details>

---

## Verified Engineering Guarantees

All constraints below are enforced continuously by the repository test suite and CI audit scripts ([`AI_REVIEW_BRIEF.md`](AI_REVIEW_BRIEF.md)):

| Guarantee | Measured / Enforced Value | Verification |
| :--- | :--- | :--- |
| **Runtime dependencies** | `0` third-party npm packages (pure Node.js ESM + `node:sqlite` FTS5) | `npm run verify:pkg` |
| **MCP inline response cap** | `<= 8.8 KB` UTF-8 safe (prevents ~10 KB temp-file spill & extra read turns) | `tests/v1.2-property-fuzz.test.mjs` |
| **Turn-0 prefix stability** | `<= 4,000` tokens budget, canonical sorted `tools/list` SHA-256, zero mid-turn hook prefix pollution | `npm run prefix:budget` · `scripts/cache-audit.mjs` |
| **JSON-RPC stdio hygiene** | Exact `0` bytes on `stderr` across both MCP servers and all 5 lifecycle hooks | `tests/v1.2-hardening.test.mjs` |
| **Native Windows Dynamic Island** | `~29 ms` cold start, `~5 MB` RAM (zero-dep C++20 `WinExe`, SHA-256 + Ed25519 verified) | `native/island-win/` · auto-updates atomically |
| **Automated regression coverage** | `1,242` test cases across `155` suites (`v1.22.15`) | `npm test` · `npm run brief:check` |
| **Security boundaries** | SSRF hop-by-hop DNS pinning, static ReDoS filter rejection, shell metacharacter guard, Sidecar CSRF/origin checks, secret redaction | [`SECURITY.md`](SECURITY.md) |

<p align="center">
  <img alt="Before vs With agy-dart comparison" src="assets/demo-comparison.svg" width="860" />
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/architecture-light.svg" />
    <img alt="agy-dart architecture" src="assets/architecture-dark.svg" width="860" />
  </picture>
</p>

---

## What It Solves

Once installed, `agy-dart` runs quietly in the background — **no new commands to memorize**:

1. **Batch small steps into fewer turns**: Combines parallel searches (`batch_search`), multi-file edits + checks (`apply_edits`), and multi-range reads (`read_slices`) so long chat histories are not resent turn after turn.
2. **Trim noisy logs & outline huge files**: Keeps only key failure lines from multi-thousand-line test or build logs in context while indexing the full output locally in SQLite FTS5; hands the agent a line-numbered outline first on large source files.
3. **Preserve KV cache & keep warm on demand**: Keeps the controllable request prefix stable, suppresses unchanged duplicate reads, tracks 15-turn cache trends, and offers opt-in **Auto-Keepalive** or one-click **Warm 1×** pings.
4. **Live dashboard, Native Dynamic Island & stall rescue**: Displays live context fill, cache countdown, blocked noise, and cross-window alerts in the Aux Pane or floating Dynamic Island (**16 synced themes** across **8 palettes**), with one-click progress handoff when a session stalls or nears its limit.
5. **Stop silent quota burn & idle wake-ups**: Monitors local logs for background re-reviews that silently drain 5-hour quota, flags excessive thinking-token burn, and blocks empty host idle wake-up notifications before inference (passing through real user messages and finished tasks).
6. **Survive repeated `/compact` cycles**: Tracks modified files, unresolved test failures, saved reference IDs, per-file read/edit grants (including revocations), and user corrections so agents resume cleanly without losing late-turn constraints.

---

## MCP Tools & Permissions

Default `fast-eager` mode loads the 4 high-frequency `agy-dart_fast` tools upfront and lazy-loads the 8 `agy-dart_context` tools on demand:

| Server | Tool | Purpose |
| :--- | :--- | :--- |
| **`agy-dart_fast`** | `batch_search` | Run multiple ripgrep/text searches in one bounded response |
| **`agy-dart_fast`** | `apply_edits` | Apply multi-file search/replace edits atomically with optional verification command |
| **`agy-dart_fast`** | `read_slices` | Read bounded line ranges or line-numbered code outlines without dumping whole files |
| **`agy-dart_fast`** | `run_checks` | Run short local checks/tests with smart noise trimming and error preservation |
| **`agy-dart_context`** | `ctx_execute` | Run short sandboxed local scripts to summarize huge logs, JSON, or CSVs before returning to chat |
| **`agy-dart_context`** | `ctx_index` / `ctx_search` | Index long docs, logs, or URLs (with SSRF DNS pinning & secret redaction) into SQLite FTS5 and retrieve matching snippets |
| **`agy-dart_context`** | `ctx_batch` | Combine multiple local index/search/stats lookups into one call |
| **`agy-dart_context`** | `ctx_resume` | Restore post-compaction checkpoints, modified files, unresolved failures, and user constraints |
| **`agy-dart_context`** | `ctx_stats` / `ctx_doctor` / `ctx_purge` | Inspect token/cache breakdown, diagnose install health, or purge local session indexes |

---

## How to Update

No need to uninstall — updates preserve `~/.agy-dart/config.json`, `~/.agy-dart/context.db`, custom `rules/*.local.md`, and your tool-loading mode:

- **One-click in-panel update (Recommended)**: Open **agy-dart Context** → **Check Update** → **Update Now** (supports Auto / Official / CN Mirror, optional silent same-major Auto-Update, Ed25519 manifest + SHA-256 archive verification, and automatic rollback; the Windows Native Dynamic Island also self-updates atomically).
- **Terminal upgrade**: Re-run the one-line installer from [Quick Start](#quick-start), or for `git clone` installs run `git pull && node scripts/install.mjs install`.

---

## Settings

Everyday switches live in the **agy-dart Context** side panel:

- **Auto-Keepalive (off by default)**: Toggle per chat or click **Warm 1×**; configure global count and interval (**Auto**, **Fixed 4 / 9 / 15 min**, or **Custom 1–60 min**).
- **Desktop alerts (off by default)**: Individually toggle cache expiry, stalled-chat, background quota burn (**Burn Alert**), and idle wake-up notifications.
- **Native Dynamic Island & 16 synced themes**: Open **Appearance** to switch Light / Dark / System mode and **8 palettes** (**16 synced themes** total, persisted across restarts and updates), launch the native Windows `WinExe` or macOS Dynamic Island (mini-browser fallback on Linux), and toggle **Antigravity-only** visibility.
- **Background idle wake-up guard (on by default)** & **Thinking-token burn alert**: Block empty host idle turns before inference and optionally flag runaway reasoning-token spend.

Preset read limits, tool-loading modes, and CLI audits:

```bash
# File-read presets
node scripts/install.mjs mode host-45k              # Default: 45 KB code / 128 KB patches, block >16 KB noisy logs
node scripts/install.mjs mode balanced-16k          # Outline first above 16 KB
node scripts/install.mjs mode strict-8k             # Block above 8 KB
node scripts/install.mjs mode no-read-hook          # Never block file reads, only trim noisy terminal output

# MCP tool-loading modes
node scripts/install.mjs tool-loading fast-eager    # Default: 4 fast eager, 8 context lazy
node scripts/install.mjs tool-loading lazy          # All 12 tools lazy-loaded
node scripts/install.mjs tool-loading eager         # All 12 tools eager-loaded

# Diagnostics & audits
node bin/agy-dart.mjs dashboard                     # Open live dashboard standalone in browser
node bin/agy-dart.mjs audit safety                  # Inspect recent background quota-burn events
node bin/agy-dart.mjs audit skills                  # Audit startup token tax of installed Skills
node bin/agy-dart.mjs audit quota                   # Attribute 1x pool usage, thinking tokens & background reviews
node bin/agy-dart.mjs audit harness --workspace .   # Static audit for outdated prompt/hook scaffolding
node bin/agy-dart.mjs compare <before> <after>      # Compare token usage across two sessions
```

<details>
<summary><strong>Advanced config keys, environment variables & troubleshooting</strong></summary>

- **Background idle wake-ups** (`~/.agy-dart/config.json` / `AGY_DART_*`):
  - `idleWakeupGuard` (`AGY_DART_IDLE_WAKEUP_GUARD`): `"block"` (default) / `"observe"` / `"off"` (`AGY_DART_DISABLE_IDLE_WAKEUP_GUARD=1` disables).
  - `idleWakeupSpinCooldownSec` (`AGY_DART_IDLE_WAKEUP_SPIN_COOLDOWN_SEC`): default `300` s (`60–1800`).
  - `idleWakeupDesktopNotify` (`AGY_DART_IDLE_WAKEUP_DESKTOP_NOTIFY`): default `false`.
  - `daemonAutoPromoteMinTimeoutSec` (`AGY_DART_DAEMON_AUTO_PROMOTE_MIN_TIMEOUT_SEC`): default `1800` s (`0` disables).
- **Thinking-token burn alert** (requires opt-in `cacheWatchInlineAlerts`): `thinkingBurnAlert` (`true`), `thinkingBurnMinTokens` (`30000`), `thinkingBurnMinCostSharePct` (`60`).
- **Popout & Dynamic Island**: `popoutBrowser` (`auto` / `island` / `firefox` / `edge` / `chrome` / `brave` / `chromium` / `default`) and `popoutBrowserPath`.
- **DSH upgrades**: DeepSeek Harness uses `~/.agy-dart/dsh-runtime`. Upgrade profiles individually with `node bin/agy-dart.mjs install --target dsh --profile desktop` (keep `--mcp-only` to skip native hooks).
- **Troubleshooting `ide-tools` duplicate `/required` schema error**: Switch to lazy loading and restart Antigravity:
  ```bash
  node ~/.gemini/config/plugins/agy-dart/scripts/install.mjs tool-loading lazy
  ```
  See [skills/agy-dart/references/error-playbook.md](skills/agy-dart/references/error-playbook.md) for full diagnostics.

</details>

<details>
<summary><strong>Developer local checks (for contributors)</strong></summary>

```bash
npm test                                           # Run full 1,242-test suite
npm run verify:pkg                                 # Verify installer import graph & file list
npm run prefix:budget                              # Verify Turn-0 startup token budget
npm run brief:check                                # Verify AI_REVIEW_BRIEF.md metrics match source
node scripts/cache-audit.mjs --workspace . --no-live
npm run cache:simulate
```

After adding or editing tracked modules or tests, keep `scripts/install.mjs` (`RUNTIME_FILES` / `DEVTOOLS_FILES`), `tests/v1.2-hardening.test.mjs` (`computeBriefMetrics(ROOT).testCases`), and `AI_REVIEW_BRIEF.md` (`node scripts/gen-review-brief.mjs --write`) in sync.

</details>

---

## Latest Release (`v1.22.15`)

- **Concurrency, guard, keepalive & quota hardening**: Eliminates cross-window memory lock TOCTOU races on Windows short paths and symlinks, scopes PowerShell pipeline limiters per stage with fail-closed env-var expansion ([#47](https://github.com/zou172866/Antigravity-agy-dart/issues/47)), closes remaining post-compaction keepalive cache staleness and alert-overwrite gaps ([#48](https://github.com/zou172866/Antigravity-agy-dart/pull/48)), preserves the manual-only quota latch across transient refresh timeouts ([#43](https://github.com/zou172866/Antigravity-agy-dart/issues/43)), and aligns Gemini 4 / Helium bracketed model recognition across profiles, quota audit, and usage normalization ([#49](https://github.com/zou172866/Antigravity-agy-dart/issues/49)).
- **CI modernization**: Upgrades GitHub Actions workflows to Node 24 native `@v7` and removes wall-clock / random-port test flakiness.

Full release history (`v1.1.0` – `v1.22.15`): [**`CHANGELOG.md`**](CHANGELOG.md) · [**GitHub Releases**](https://github.com/zou172866/Antigravity-agy-dart/releases)

---

## Companion Plugin: Pair with `agy-cmd`

While `agy-dart` protects your **token budget, KV cache, and session state**, its zero-dependency companion plugin [**`agy-cmd`**](https://github.com/zou172866/Antigravity-agy-cmd) adds **scope-aware multi-agent routing, Stop-hook auto-retry on failing tests, deterministic Anti-Shortcut integrity guards, and hard Plan Mode approval checks**.

---

## Community, Credits & License

- **Issues & Pull Requests**: Open a [GitHub Issue](https://github.com/zou172866/Antigravity-agy-dart/issues) for bugs, compatibility reports, or benchmarks. Chinese community groups and sponsorship options are listed in [`README.zh-CN.md`](README.zh-CN.md#社群交流与定制合作).
- **License & Credits**: [MIT License](LICENSE). Incorporates and adapts MIT-licensed code from [INK-Q/agy-fast](https://github.com/INK-Q/agy-fast) and [Domush/antigravity-plugin-context-mode](https://github.com/Domush/antigravity-plugin-context-mode); full attributions and design references are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Star History

<a href="https://www.star-history.com/?repos=zou172866%2FAntigravity-agy-dart&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/image?repos=zou172866/antigravity-agy-dart&type=date&theme=dark&legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/image?repos=zou172866/antigravity-agy-dart&type=date&legend=top-left" />
    <img alt="Star History Chart" src="https://api.star-history.com/image?repos=zou172866/antigravity-agy-dart&type=date&legend=top-left" />
  </picture>
</a>
