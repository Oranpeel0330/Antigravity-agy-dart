<div align="center">

[简体中文](README.zh-CN.md) · **English**

<img src="assets/logo.svg" alt="agy-dart logo" width="80" />

# agy-dart

**Google Antigravity plugin — Save tokens · Improve cache hits · Keep cache warm on demand · Catch silent background quota burn · Rescue stalled chats**

Zero extra dependencies · Works automatically in the background · Built-in right-sidebar dashboard

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Node.js 22.16+ (22.x) or 24+](https://img.shields.io/badge/Node.js-22.16%2B_(22.x)_or_24%2B-38bdf8.svg)](package.json)
[![Security Policy](https://img.shields.io/badge/Security-Policy-818cf8.svg)](SECURITY.md)
[![Glama MCP](https://glama.ai/mcp/servers/zou172866/agy-dart/badges/score.svg)](https://glama.ai/mcp/servers/zou172866/agy-dart)
[![Clones](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/zou172866/repo-traffic-archive/main/badges/Antigravity-agy-dart.json)](https://github.com/zou172866/repo-traffic-archive)

[How to Install](#how-to-install) · [Changelog](#changelog) · [Security](SECURITY.md) · [Third-Party Notices](THIRD_PARTY_NOTICES.md)

</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/architecture-light.svg" />
    <img alt="agy-dart architecture" src="assets/architecture-dark.svg" width="860" />
  </picture>
</p>

<p align="center">
  <img alt="Before vs With agy-dart comparison" src="assets/demo-comparison.svg" width="860" />
</p>

---

## What does this plugin do?

`agy-dart` is a token-saving, cache-watching, and session-rescue plugin built for **Google Antigravity** (also supports DeepSeek Harness, Claude Code, and Codex via `--target`).

Once installed, it runs quietly in the background — **no new commands to memorize, just chat and code as usual**:

### 1. Combine small steps into fewer turns
When the AI needs to search several terms, it runs them in one batch; when it edits multiple files, it edits them together and runs checks in the same step instead of resending your entire chat history turn after turn.

### 2. Block noisy output & read large files smartly
If a test run dumps 3,000 lines of logs, the plugin passes only the key failure lines to the AI (e.g., line 42 failed, the other 199 passed) and keeps the full log locally for lookup. On huge code files, it hands over a line-numbered outline first so the AI reads only the lines it needs.

### 3. Monitor cache & keep it warm on demand
The plugin keeps the controllable start of each request steady and cuts down repeated reads of unchanged files; actual cache hit rates still depend on how Antigravity builds requests and how the backend caches them (if you use a dynamic rotating proxy, pinning a single exit node is a useful controlled check). Automatic warming and expiry desktop alerts start off; once enabled, the default limit is 1 warm-up per chat until your next message, and both the count and interval can be changed in the panel.

### 4. Right-sidebar dashboard & crash/hang rescue
See at a glance how much context space is left, how many minutes until cache expiry, and how much noise has been blocked. With multiple project windows open, if a background chat runs low on context or gets stuck spinning with zero output, a desktop alert names that project and chat — click it to jump right there. If a chat stalls or hits the limit, copy a progress summary in one click and continue in a fresh chat.

### 5. Catch silent background quota burn (Safety Monitor)
Antigravity can occasionally re-review long chats in the background and quietly burn through your 5-hour quota or trigger 429 errors. The plugin watches local logs automatically (and keeps history even if a restart wipes the log): when everything is calm it stays collapsed to one quiet line; if a burn burst or quota cliff hits, the panel expands in plain language and gives you a one-click **Pack Progress & New Chat** button to stop the bleed.

### Other built-in features
1. **Keep your place after `/compact`**: Tracks modified files, latest test/build status, and saved reference IDs in the background so the AI picks right back up after compacting.
2. **Local search for long docs & web pages**: Saves multi-thousand-word docs or web pages locally by section and pulls only matching snippets by keyword.
3. **Filter huge logs & tables locally first**: On multi-MB logs, CSVs, or huge JSON dumps, the AI runs a quick local script to summarize (e.g., top 5 failing endpoints) and brings only the answer into chat; big JSON blobs automatically surface error rows.
4. **Workspace map on new chats**: Gives the AI a compact folder layout, script list, and core-file overview as soon as a new chat starts.
5. **Loop warnings**: Shows a UI-only note (never injected into model context) when the AI gets stuck in `edit → fail → revert → fail` cycles.
6. **Secret masking & sensitive-file protection**: Masks API keys and tokens in logs or web pages, blocks accidental reads of `.env` files when configured, and stops untrusted Git configs from running external commands.
7. **Keep tool replies under 8.8 KB**: Antigravity spills tool replies above ~10 KB into a temp file that costs an extra read turn; the plugin stays inside 8.8 KB and shifts leftover space from short passing checks to real error stack traces.
8. **Usage breakdown, inline diagnostic cards & one-click updates**: Inspect how much context goes to file reads, terminal output, or subagents, view 15-turn cache trends, see interactive inline cards when running `ctx_stats` / `ctx_doctor` (with one-click jump pills to open the side panel on Antigravity `v2.35.1+`), update right from the panel top bar, or replay past chats via CLI to estimate cache hits and warming cost.
9. **Plays nicely with your Skills + Skills & Quota Audits**: Your Skills handle workflows while `agy-dart` quietly guards file reads, trims logs, and watches cache underneath; run `node bin/agy-dart.mjs audit skills` to inspect Skill startup tax or `node bin/agy-dart.mjs audit quota` (with `--mark-gemini <pct>` / `--mark-claude-gpt <pct>` and `--calibrate-baseline`) to separate 1× work by model pool, thinking-token cost attribution & per-model breakdown (`modelBreakdown`), `#1890` 4× custom-agent calls, and `#1886` background reviews.

> Antigravity updates frequently — click **Star** at the top right to follow compatibility updates.

---

## How to Install

Requires **Node.js 22.16+ (22.x) or Node.js 24+**. Zero third-party packages — the installer checks that Node's built-in SQLite search engine (FTS5 with trigram) is ready.

### Option 1: One-line terminal install (no clone needed)

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v1.21.2/install.ps1 | iex
```

**macOS / Linux:**

```bash
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v1.21.2/install.sh | sh
```

### Option 2: Let Antigravity install it

Send this to Antigravity:

```text
Clone tag v1.21.2 of https://github.com/zou172866/Antigravity-agy-dart.git to a temp folder, run `node scripts/install.mjs install` (add `--install-rg` on Windows if `rg` is missing), and confirm `doctor` passes.
```

### Option 3: Clone & install with custom flags

```powershell
git clone --branch v1.21.2 --depth 1 https://github.com/zou172866/Antigravity-agy-dart.git
cd Antigravity-agy-dart

# Windows PowerShell (optional -InstallRg auto-installs ripgrep)
.\install.ps1 -InstallRg

# macOS / Linux
./install.sh
```

**Other commands:**

```bash
node scripts/install.mjs install                        # Global install (auto-syncs GEMINI_HOME & T3 ACP if present)
node scripts/install.mjs install --project /repo/path   # Single-project install
node scripts/install.mjs doctor                         # Check install health
node scripts/install.mjs uninstall                      # Uninstall
```

Restart or reload Antigravity after installing and open a new chat. Your own `rules/*.local.md` files are preserved across upgrades. If you previously installed standalone `agy-fast` or `antigravity-plugin-context-mode`, disable the old ones in your plugin list.

Saved document indexes and usage history live locally in `~/.agy-dart/context.db` and stay intact on uninstall. To clear the current chat's index before uninstalling, call `ctx_purge` (when the host omits a session ID, this clears unattributed data for the current workspace); pass `scope: "all"` to wipe all projects. Global uninstall also removes installer-tracked Gemini/T3 copies and lists any older untracked copies with a dedicated removal command instead of deleting blindly.

---

## Settings

Everyday switches live right in the **agy-dart Context** side panel:

- **Auto-Keepalive (off by default)**: Turn it on for the current chat in the panel, or click **Warm 1×** next to the countdown anytime for a single manual ping. Use **Global Warm** to set the default count and schedule (**Auto**, **Fixed 4 / 9 / 15 min**, or **Custom 1–60 min**). Turning warming off for a chat also silences its expiry and limit alerts.
  > Note: Each warm-up asks the model for a short `OK` reply and uses input tokens (or the full conversation if the cache already expired).
- **Desktop alerts (off by default)**: Cache expiry, stalled-chat alerts, and background quota burn alerts (**Burn Alert: OFF/ON**) all start off and can be toggled individually.
- **One-click & automatic updates (with multi-source / CN mirror fallback)**: Click **Check Update** / **Update Now** in the top bar anytime, toggle **Auto-Update: OFF/ON** (off by default) for silent same-major upgrades, or switch the top-bar update source (`Auto` / `Official` / `CN Mirror`) for static-manifest checks (short-cache mirrors / `jsDelivr` fallback / raw before GitHub API) and SHA-256-verified mirror downloads.
- **Other panel controls**: Pause protection, clear old local data, and adjust file-size limits directly in the panel.
- **Thinking-token burn alert (`~/.agy-dart/config.json` / `AGY_DART_*`)**: When opt-in `cacheWatchInlineAlerts` is enabled, `PreInvocation` emits a single-shot zero-prefix-pollution notice if a high-reasoning model's thinking tokens and cost share exceed thresholds (`thinkingBurnAlert`: `true` via `AGY_DART_THINKING_BURN_ALERT` / `AGY_DART_DISABLE_THINKING_BURN_ALERT`, `thinkingBurnMinTokens`: `30000` via `AGY_DART_THINKING_BURN_MIN_TOKENS`, `thinkingBurnMinCostSharePct`: `60` via `AGY_DART_THINKING_BURN_MIN_COST_SHARE_PCT`).
- **Mini companion window (`popoutBrowser`, Native WinExe Dynamic Island & browser fallback)**: In `auto` mode, Windows x64 prefers a zero-dependency native C++20 `WinExe` frameless Dynamic Island (`agy-dart-island-win-x64.exe`, statically linked `/MT` Win32 + Direct2D + DirectWrite + WinHTTP, downloaded on demand to `~/.agy-dart/bin/` with SHA-256 + Ed25519 signature verification and seamless automatic fallback to `popout-island-win.ps1` WPF), featuring a hovering pill ↔ concentric rounded card with a horizontal context thermometer gauge and 16 synced themes — 8 palettes × Light/Dark; macOS launches a native borderless `NSPanel + WKWebView` floating panel (`popout-island-mac.js`), automatically falling back to Edge / Chrome / Brave / Chromium `--app=` or **Firefox** (isolated profile at `~/.agy-dart/popout-profile/firefox`) on Linux or when an explicit browser is chosen. On Windows, it also queries `App Paths` in the registry to detect browsers installed on custom drives (D:/E:/etc.), and portable/custom executables can be configured via `"popoutBrowserPath"` in `~/.agy-dart/config.json` or `AGY_DART_POPOUT_BROWSER_PATH`. Values for `popoutBrowser` / `AGY_DART_POPOUT_BROWSER`: `auto` / `island` / `firefox` / `edge` / `chrome` / `brave` / `chromium` / `default` (or `node bin/agy-dart.mjs popout --firefox`).

Preset read limits & tool-loading modes via CLI:

```bash
node scripts/install.mjs mode host-45k              # Default: direct read up to 45 KB code / 128 KB patches, block >16 KB noisy logs
node scripts/install.mjs mode balanced-16k          # Outline first above 16 KB
node scripts/install.mjs mode fast-32k              # Raise normal file limit to 32 KB
node scripts/install.mjs mode strict-8k             # Block above 8 KB
node scripts/install.mjs mode no-read-hook          # Never block file reads, only trim noisy terminal output

node scripts/install.mjs tool-loading fast-eager    # Default: 4 fast tools eager, 8 context tools lazy
node scripts/install.mjs tool-loading lazy          # All 12 tools lazy-loaded
node scripts/install.mjs tool-loading eager         # All 12 tools eager-loaded
```

<details>
<summary>Troubleshooting: <code>ide-tools</code> duplicate <code>/required</code> schema error</summary>

If Antigravity fails during toolbox initialization with `building toolbox: tool "mcp_ide-tools_mcp_agy-dart_fast_apply_edits" advertises an invalid parameter schema ... at '/required': items at 1 and 2 are equal`, the host's `ide-tools` bridge is duplicating `toolSummary` in `/required`. Switch to lazy loading and restart Antigravity:

```bash
node ~/.gemini/config/plugins/agy-dart/scripts/install.mjs tool-loading lazy
```

(Or remove `"tools"` / `"eager": true` under `mcpServers.fast` in `~/.gemini/config/plugins/agy-dart/mcp_config.json` and restart. See [skills/agy-dart/references/error-playbook.md](skills/agy-dart/references/error-playbook.md) for diagnostics.)

</details>

---

### Background idle wake-ups

The default `idleWakeupGuard: "block"` ends a primary turn before inference when its transcript contains only the host's background-idle notice after the last response. User input, task completions, unfamiliar notifications and incomplete transcripts pass through. Choose `observe` to count matches or `off` to disable the guard. A repeat within `idleWakeupSpinCooldownSec` (default 300, range 60–1800) passes through. Set `idleWakeupDesktopNotify: true` for a local notification on a block.

Native `run_command` calls with an explicit `NotificationTimeoutSeconds` of at least `daemonAutoPromoteMinTimeoutSec` (default 1800) receive `IsDaemon: true` after command inspection. An explicit daemon choice takes precedence. Set the threshold to 0 to disable promotion.

Set these keys in `~/.agy-dart/config.json` or use `AGY_DART_IDLE_WAKEUP_GUARD`, `AGY_DART_IDLE_WAKEUP_SPIN_COOLDOWN_SEC`, `AGY_DART_IDLE_WAKEUP_DESKTOP_NOTIFY` and `AGY_DART_DAEMON_AUTO_PROMOTE_MIN_TIMEOUT_SEC`. `AGY_DART_DISABLE_IDLE_WAKEUP_GUARD=1` overrides the mode. The Sidecar, `ctx_stats` and `ctx_doctor` expose guard counts and transcript-based usage. Saved tokens and USD estimate the cost of rereading the last known context. Actual quota usage depends on the host.

## Changelog

### v1.21.2

- **Windows Quota Probe Console-Flash Fix & Eligibility Denial Classification (`sidecars/dashboard/quota-fetcher.mjs`, Fixes #17 via PR #18 by @midumedo)**:
  - **Disable `agy` Auto-Updater in Background Probes (`buildQuotaExecEnv`)**: Forwards the coordinator's `env`, strips Windows case-variants of `AGY_CLI_DISABLE_AUTO_UPDATE`, and forces `AGY_CLI_DISABLE_AUTO_UPDATE="true"` when running `agy -p "/usage" --output-format json`, preventing `agy.exe --bg-updater -> --version` from flashing an empty Windows Terminal window every 15 minutes.
  - **Untruncated Eligibility-Denial Classification (`UNAVAILABLE_QUOTA_ERROR_RE` / `isUnavailableQuotaError`)**: Matches `Eligibility check failed`, `not eligible`, `account ineligible`, `not currently available in your location`, and `no account quota` consistently across both `parseAgyUsageOutput` and `executeFetchOnce` *before* the 120-char display truncation cap, keeping ineligible accounts on the 5-minute `unavailable` backoff (clearing stale persisted cache and avoiding 60s error retry loops).
- **Turn-0 Prefix Footprint & Packaging Isolation (`rules/AGENTS.md`, `skills/agy-dart/SKILL.md`, `package.json`)**:
  - Tightened always-on `rules/AGENTS.md` and on-demand `skills/agy-dart/SKILL.md` context footprint without altering contract coverage, and switched `package.json#files` to an explicit root `.md` whitelist so dev documentation (`AGENTS.md`) never enters release `.tgz` archives.

### v1.21.1

- **Dynamic Island Single-Source Handoff Prompt Sync, Click/Tooltip Hardening & `Source Han Sans CN` Optical Alignment (WinExe + WPF + Sidecar)**:
  - **Single-Source 4-Section Handoff Prompt (`handoff-prompt.js`, `server.mjs`, `app.js`)**: Extracted the shared pure handoff prompt builder used by both the Sidecar dashboard and additive `POST /api/handoff` (`includeHandoffPrompt: true`), synchronizing the Dynamic Island **Handoff Prompt** button with the exact 4-section semantic template and saved `handoffGreeting` preferences while keeping Windows `full` live briefs and safe `/compact` fallbacks intact. Also hardened UTF-16 lone-surrogate truncation/sanitization across `handoff-prompt.js`, `settings-maintenance.js`, and `handoff.js`.
  - **Reliable Copy State Machine, Double-Click Dispatch & Complete Tooltips (`native/island-win/`, `popout-island-win.ps1`)**: Added `CopyActionController` in C++ and mirrored semantics in WPF with monotonic `opSeq` + `targetEpoch` guards (preventing cross-button out-of-order, `A → B → A`, and `A → unbound` stale overwrites), duplicate click coalescing, `12000ms` HTTP timeout + UI deadline timer, auto-collapse blocking while copying, explicit clipboard-write failure surfacing (never falling back to raw `markdown` when `handoffPrompt` is empty), semantic `WM_LBUTTONDBLCLK` handling so rapid keepalive/copy clicks are never swallowed, full bilingual tooltips on `CopyPromptBtn`, `CopyBriefBtn`, `KeepaliveMinusBtn`, `KeepalivePlusBtn`, and hover-only `Subtitle` (WinExe), plus active Win32 `TTM_POP` tooltip clearing on expand/collapse/hide/switch.
  - **Native `Source Han Sans CN` Optical Vertical Centering & Crisp Alignment (`renderer.cpp`, `unit_tests.cpp`)**: Cached `Source Han Sans CN` design metrics (`typoGap=500`) and applied `DWRITE_LINE_SPACING_METHOD_UNIFORM` (`(asc+desc)*fontSize` / `asc*fontSize`) on single-line centered DirectWrite text to eliminate `+2.5..+4.9 DIP` downward sag and 9+ bottom-clipping sites across 96/144/192 DPI; switched comic geometry text to silhouette-centered `SIL_CTR` alignment with finite non-empty bounds guards; unified Row 0 chips and Row 1 badges at `20.0 DIP` parity; and switched keepalive minus to true mathematical minus (`\u2212`).

### v1.21.0

- **Native C++20 `WinExe` Dynamic Island for Windows x64 (`agy-dart-island-win-x64.exe`, ~495 KB)**:
  - **Ultra-Low-Footprint Native Win32 + Direct2D + DirectWrite + WinHTTP Engine (`native/island-win/`)**: Built with static `/MT` CRT (zero VC++/UCRT redistributables, zero `conhost.exe`/`csc.exe` child processes, strictly 7 Windows system DLLs) and Per-Monitor V2 DPI awareness. Measured at 200% 4K DPI vs the prior PowerShell+WPF island: cold start **29 ms** visible / **26 ms** SSE (vs ~1.5–3 s), idle Working Set **15.99 MB** (vs 184.36 MB, **-91.3%**), idle Private Bytes **5.02 MB** (vs 226.24 MB, **-97.8%**), **0.000%** idle/hidden CPU, **0.104%** single-core busy halo CPU via zero-D2D local `RenderBusyHaloOnly` fast path + idle D2D/DirectWrite hibernation, **GDI 2 / USER 6** (0 leak across 200-snapshot stress), and `ImmDisableIME` / non-activating `focusSeq` Z-order raising (preventing Win11 IME/Shell DLL injection).
  - **1:1 Visual & Protocol Parity Across All 16 Themes**: Implements all 8 palettes × 2 modes (`macaron`, `sakura`, `unit00`, `kairos`, `pandora`, `echo3`, `candy`, `classic` × `light`/`mocha`), including `IDWriteTextRenderer` comic ink-outline + dual-shadow geometry (`kairos`/`pandora`/`echo3`), 8-channel damped spring morphing, real-time unbuffered WinHTTP SSE (`/api/island-stream` + `/api/island-state` + 3-step legacy fallback + async POSTs), environment-only config, shared `Local\AgyDartCompanionIsland` single-instance mutex (`exit 11`), parent PID liveness (`exit 10`), loopback-only guard (`exit 2`), and strict `'Source Han Sans CN'` font lock.
  - **Signed Standalone Release Delivery & Seamless PS1 Fallback (`island-binary.mjs`, `version-check.mjs`, `popout-window.mjs`, `server.mjs`, `install.mjs`)**: Shipped as a standalone GitHub Release asset (excluded from `.tgz`), signed under `ed25519/v1` domain `agy-dart-island-binary-v1` alongside the unchanged root manifest signature, downloaded on demand to `~/.agy-dart/bin/` (with CN mirror fallback & optional `--install-island`), and seamlessly falling back to `popout-island-win.ps1` on ARM64, missing/tampered binary, or early crash (`<5 s`) with single-session circuit breaking.

### v1.20.10

- **New 8th Palette — Candy Window (`candy` / 糖果弹窗, Light & Mocha)**:
  - **Neo-Brutalist Retro Candy Pop-Up Styling (`styles.css`, `index.html`, `i18n.js`)**: Added `data-palette="candy"` between `echo3` and `classic` (preserving original `macaron` default and all 7 existing palettes untouched), featuring subtle dot-grid canvases (`#F4F4F0` Light / `#111520` Mocha), bold ink frames with zero-blur hard offset shadows, 4 color-blocked candy window titlebars (`#98F5FF` / `#B1FF6B` / `#FF90E8` / `#D8C7FF`), white ink-bordered header pills on the acid-lime Safety Check titlebar, compact `?popout=1` alignment, WCAG AA ≥ 4.5:1 contrast across all 20 Light/Mocha pairs, and strict `'Source Han Sans CN'` open-source font lock.
  - **Full-Stack Sync (`theme-init.js`, `theme-nav.js`, `server.mjs`, `popout-window.mjs`, `popout-island-win.ps1`)**: Extended anti-FOUC `theme-color` bootstrapping, 8-palette appearance dropdown switcher, `/api/popout` allowlist validation, 16-combo Win11 DWM companion chrome colors, and Windows WPF Dynamic Island (`candy:light` / `candy:mocha` + right-click palette menu) with regression coverage.

### v1.20.9

- **Full-Spectrum Runtime, Storage & Token Footprint Optimization (Wave 1 + Wave 2)**:
  - **Windows WPF Floating Island CPU & Rendering Relief (`popout-island-win.ps1`)**: Throttled `_busyPulse`-only halo writes on `CompositionTarget.Rendering` to 15–20 Hz (ending 300 Hz full layered-window recomposition while keeping active spring animations at full rate), skipped hidden/collapsed gauge spring retargeting, paused `$uiTickTimer` while `HostHidden` with a 5 s liveness fallback, cached frozen `ComicTextVisual` `Geometry`/`Pen`/`TranslateTransform` (preserving full Borderlands `UseHeavyWeight` + `SecondaryShadowBrush` dual-shadow styling), and added raw-JSON SSE deduplication on the background reader thread.
  - **Sidecar Polling Coalescing, Incremental Transcript Analysis & SSD Churn Reduction (`server.mjs`, `cache-analyzer.js`, `watchdog.js`, `watchdog-summaries.js`, `safety-monitor-audit.js`)**: Memoized per-step classification & `describeToolCall` with bounded head/tail error scans on oversized `GENERIC` outputs plus an LRU incremental JSONL tail-append cache; added SQLite write-stamp (`PRAGMA data_version` + `total_changes()`) tick coalescing (1.5 s TTL, `force: true` on mutations); shared a single `listWatchdogLeases` snapshot per island cycle; dropped unchanged 5 s SSE force-pushes and relaxed `ISLAND_STREAM_POLL_MS` to 2.5 s; relaxed healthy `fs.watch` `annotations/` reconciliation rescan from 15 s to 180 s with 14-day `fileCache` eviction; switched `safety-audit-state.json` to lazy bucket creation, sparse zero-omitting serialization (`-93%` size, backward-compatible `?? 0` load), and 120 s / 64 KiB cursor-only write debouncing.
  - **Disk Storage, Compile-Cache Leak Fix & Hook Fast Path (`compile-cache.mjs`, `schema.js`, `settings-maintenance.js`, `post-tool-use.mjs`, `hook-bootstrap.mjs`, `popout-window.mjs`, `install.mjs`)**: Added 6 cache/network/sync disable flags to Chromium popout launches plus `pruneStalePopoutProfiles` (wired into Sidecar idle maintenance & `uninstall --purge`); stopped `compile-cache` test/temp leakage (`NODE_TEST_CONTEXT` / `os.tmpdir()` auto-skip, `runDoctor` disable flag, `keepRecent: 1`, 250-file cap); added `PRAGMA wal_autocheckpoint = 250`, safe FTS5 tombstone compaction (`optimizeFtsIndexes` with busy fail-fast), and unlocked `maybeAutoVacuum` OR-threshold (`>=8 MiB` or `>=2 MiB & >=20%`); enabled true 0-SQLite `PostToolUse` fast path on benign `read_file`/`view_file`, lazy `check-identity.js`, and pre-entry V8 compile-cache activation in `hook-bootstrap.mjs`.
  - **Resident MCP Import Split & Multi-Turn Token Trim (`regex-safety.js`, `workspace-infer.js`, `failure-anchors.js`, `pre-tool-use.mjs`, `code-outline.js`, `json-crusher.js`, `fts.js`, `tools.js`, `AGENTS.md`, `prefix-budget.mjs`)**: Extracted 3 zero-heavy-dep helper modules to keep `handoff.js`/`cache-analyzer.js`/`filter-rules.mjs` out of resident MCP cold startup; omitted redundant `--orig-b64` when unchanged; deduped large-file inline outline hints and fixed single-file truncation wording; softened post-compact `ctx_resume` directive and slimmed `recentEvents`; defaulted `json-crusher` Profiles 0–1 to compact JSON; hoisted `ctx_search` truncation hint to top-level `expandHint`; reclaimed Turn-0 gate headroom (`AGENTS.md` 359/400 tok, `fast` 3,018/3,100 B, `SERVER_INSTRUCTIONS` 24 tok) and closed `prefix-budget.mjs` UI-host (`+98 tok`) & swarm-env audit blind spots.

### v1.20.8

- **Borderlands Comic-Ink 3-Round Visual & HUD Motion Upgrade (`kairos` BL4 / `pandora` BL2 / `echo3` BL3)**:
  - **Dark-Mode Ink Readability & Cel-Shaded Controls**: Added top radial key-light (`--bl-glow`), edge vignette (`--bl-vignette`), light-mode 24 px blueprint grid (`--bl-grid` on Kairos/ECHO-3), edge-gathered Ben-Day dots, L-shaped pen-overshoot corner brackets, skewed section ink chips, sticker tags, two-step drop shadows + forward lean (`skewX(-7deg)`) on hero numerals, Bold 700 narrowed-stroke CJK button lettering for open character counters, composable button bevel shadows (`--bl-btn-inset` + `--_bl-lift`) with `:focus-visible` and `:disabled` states, and cel-shaded segmented HUD tracks & composition bars.
  - **Spotlight Hierarchy & Graduated Halftone**: Elevated `.ctx-spotlight-box` with a 5 px status accent rail, hard card shadow, pure-CSS graduated Ben-Day corner shading, and subtle periodic glint sweep while keeping `.kpi-strip` flat underneath.
  - **Game-Feel HUD Motion (Reduced-Motion Safe)**: Added a trailing damage-chip ghost bar (`#kv-ctx-bar-ghost`), springy usage fill, low-health critical pulse, one-shot guidance nudge/shake on real tone transitions, and hero value pop + single capped floating delta number (`|delta| >= 1000` within the same conversation), strictly scoped to non-popout Borderlands palettes and completely disabled/hidden under `prefers-reduced-motion: reduce`.
  - **Windows WPF Dynamic Island Sync (`popout-island-win.ps1`)**: Upgraded `AgyDartIsland.ComicTextVisual` with backwards-compatible `UseHeavyWeight` (Bold 700 button text) and `SecondaryShadowBrush` (accent second-layer drop shadow on dark Borderlands hero/pill numerals), per-palette ink strokes, subtle `-6deg` hero skew, and full reset when switching away from Borderlands themes.

### v1.20.7

- **Sidecar High-CPU Performance Fixes**:
  - **Precompiled Redaction & Index-Backed Lease Reads**: Reused precompiled global `SECRET_PATTERNS` regexes in `context/lib/security.js` (with `WeakMap` caching for caller `extraPatterns` and `options.enabled` fast path), resolved `isSecretRedactionEnabled()` once per `listWatchdogLeases` batch with empty-string short-circuiting, and switched ASCII-terminated `listMetaByPrefix` / `deleteMetaByPrefix` queries in SQLite to primary-key range scans (`key >= ? AND key < ?`), cutting 117-lease reads from ~90 ms down to ~4 ms.
  - **Bounded Safety Log Discovery (`lstatSync`)**: Reused `lstatSync` metadata inside `discoverSafetyLogSources()`, pre-capped large `cli_logs_dir` directories (> `Math.max(maxFiles * 4, 96)`) by newest `cli-YYYYMMDD_HHMMSS.log` timestamp before statting (preserving true `mtimeMs` ordering on small directories), and stopped per-directory collection at `maxFiles`, cutting 24K-log scans from 48,621 `lstatSync` (~1.2 s) down to ~102 `lstatSync` (~30 ms).
  - **Tiered Watchdog `GetConversation` Cache TTLs**: Replaced the fixed 15 s `_convApiCache` TTL with tiered caching (15 s active / `< 5 min` IDLE, 2 min for 5–60 min IDLE, 10 min for `>= 60 min` IDLE, 5 min for archived or confirmed non-Battle subagents, and 2 min negative caching for `>= 10 min` IDLE while preserving 10 s retries for recent IDLE), with immediate 15 s wakeup invalidation when a lease leaves `IDLE`, cutting steady-state `GetConversation` RPCs by ~89%.
- **Windows WPF Dynamic Island Card Height Recalibration**: Flushed pending WPF layout (`UpdateLayout()` / `ActualHeight`) before measuring `ExpandedView` during card expand, subtitle/quota changes, and comic-palette switches so bottom action buttons stay cleanly inside the clip region, and flattened multiline conversation titles into a single line.

### v1.20.6

- **Direct Check-Update Flow Simplification**: Kept the topbar **Check Update** button permanently available and always executing a live `fresh: true` check (no longer morphing into a stale version label); removed the unsolicited 600ms dashboard-open `mode: "auto"` check to eliminate 6-hour stale-cache `releaseChanged` traps; enriched backend `releaseChanged` responses with verified `latestRelease` / `alreadyCurrent` metadata so the dashboard refreshes in place for one-click confirmation; auto-rechecks when switching update source while the update banner is active.

### v1.20.5

- **Dynamic Island New-Conversation Auto-Follow, Opt-In Startup Auto-Launch & Title Display (#16)**:
  - Fixed Dynamic Island / floating companion snapping back to an older conversation after a new chat settles to `IDLE` (even without opening the Sidecar panel first): replaced busy-only sorting with `lastUserTurnTs`-based `resolveIslandAutoFollowConversation()`, filtering out subagents, CLI sessions, `stale_cleanup`/`disabled`, and synthetic keepalive/wakeup turns, plus matching legacy polling fallback in `popout-island-win.ps1`.
  - Added monotonic `last_primary_turn` tracking in `SessionStart` and `PreInvocation` for Watchdog-OFF / Turn-0 fallback before `.pbtxt` annotations flush; preserved `island_restore_state:session:app` across `SessionStart` (clearing only on full host restart); fixed `annotations` burst disambiguation when leaving an older tab.
  - Added opt-in **Auto-Open on Antigravity Startup** (`islandAutoLaunch: false` default via `~/.agy-dart/config.json`, `AGY_DART_ISLAND_AUTO_LAUNCH`, `/api/popout` `setAutoLaunch`, and the Windows Dynamic Island right-click menu) with cross-restart launch preferences and same-session manual-close dismissal guard, plus followed conversation title display (`activeConversationTitle` subtitle & hover tooltips).
- **Windows/PowerShell PreToolUse False-Positive Fixes (#15)**:
  - Added balanced `{ ... }` / PowerShell `@{ ... }` hashtable parsing in `hooks/pre-tool-use.mjs` so `[PSCustomObject]@{ ... }` and `Select-Object` calculated properties are no longer misclassified as un-paged `type` file dumps while scriptblocks and hashtable RHS expressions remain recursively inspected.
  - Recognized standard PowerShell common and paging value parameters (`-ErrorAction`/`-ea`, `-WarningAction`, `-TotalCount`, `-Head`, `-First`, `-Tail`, `-Last`, colon forms, and captured/filtered variable paths) with GNU `cat` short-flag protection.

### v1.20.4

- **Self-Update UI Recovery Hotfix**: Cleared stale cached release targets (`versionCheckState.available`) when `/api/update` returns `releaseChanged`, restoring the topbar **Check Update** button immediately and routing **Retry** (and topbar clicks after any update error) to a fresh `POST /api/version` (`fresh: true`) check instead of looping on the superseded version.

### v1.20.3

- **Stability, Concurrency, Shared Architecture & Gate Hardening Release**:
  - **Hot-Path State & SQLite Concurrency**: Verified `file_size`/`mtime_ms` on `file_snapshots.bypass_armed` size-guard bypasses and cleared stale bypasses on file invalidation; added re-entrant `SAVEPOINT` transactions (`_writeTxDepth`) and unified `_runWriteOp` / `_withWriteTx` across `meta`, `finishClaudeRead`, session workspace, and TTL keepalive writes; prevented single-turn compaction double-counting.
  - **Watchdog, KV-Cache & Sidecar Runtime**: Fixed signed sleep/NTP clock drift, ID-less tool receipt matching, and CAS contention/unlock-retry recovery; gated idle auto-`VACUUM` on active Watchdog leases and enforced deterministic shutdown order (`timers -> liveness -> watchdog -> app.close -> closeRuntimeStore`); added iframe-safe CSP on SidecarApp `/`, preserved macOS island `alwaysOnTopSupported`, surfaced dynamic `/api/stats` & vacuum failure states, fixed UI async race conditions / theme sync / update-source display, and hardened `probeSingleLoopbackBind` & companion listen/close lifecycles.
  - **Shared `check-identity.js` & Gate Coverage**: Extracted `context/lib/check-identity.js` (~2,775 duplicated lines consolidated across `cache-analyzer.js`, `store/checkpoints.js`, and `hooks/post-tool-use.mjs`), fixed OpenAI inclusive `reasoning_tokens` / `atMs` pricing / Claude Code `message.usage` / Battle Mode subagent / idle 0-`statSync` / devtools CLI edge cases, expanded `verify:pkg` reachability to 81 modules (covering `/ui/*` and native islands) with `files[]` & version checks, tightened `prefix:budget` (`metadataTokens` + `#1890` `agentCount > 0` gate), and extended `gen-review-brief.mjs` to `.css`/`.ps1`/`.sh`.

### v1.20.2

- **Security Hardening Release (Ed25519 Signed Manifests, Bounded Fetch, Windows CWD Defense & ReDoS Barrier Fix)**:
  - **Self-Updater Supply-Chain Integrity**: Added zero-dependency Ed25519 manifest signature verification (`node:crypto`) pinned in `sidecars/dashboard/version-check.mjs`. Untrusted mirror/CDN static manifests (`ghfast.top`, `gh-proxy.com`, `cdn.jsdelivr.net`) now fail closed unless cryptographically verified, while preserving fast CN mirror discovery and downloads.
  - **Bounded Manifest & API Fetch**: Replaced `redirect: "follow"` and unbounded `res.json()` on static manifests with strict HTTPS allowlist manual redirects (max 2 hops) and streaming byte caps (`64 KiB` manifest / `512 KiB` GitHub API).
  - **Windows CWD Hijack Defense**: Removed `cmd.exe` (`shell: true`) fallback in `hooks/cli-filter.mjs` on Windows (preferring direct pure-`%PATH%` `.exe` execution with absolute `%SystemRoot%` PowerShell fallback), eliminated `execSync('powershell ...')` in `sidecars/dashboard/server.mjs`, and resolved absolute `%SystemRoot%` `powershell.exe`/`cmd.exe` paths (with `cwd: os.tmpdir()` for utility spawns) across `watchdog-notify.js` and `executor.js`.
  - **ReDoS Validator Hardening**: Closed a periodic-shift `O(N^5)` disjoint-separator barrier bypass in `isSafeRegex` (`hooks/filter-rules.mjs`).

### v1.20.1

- **Post-Compact Anchor & Hygiene Hotfix**: Fixed `buildPostCompactAnchorText` to fall back to checkpoint `failureExcerpt` when `summary` is empty, synced `context/ui/diagnostics.html` version to `1.20.1`, and removed accidentally tracked historical `docs/` notes from Git while ignoring `docs/`.

### v1.20.0

- **Compact Lifecycle Upgrade (`D1`–`D5`)**: Added `extractSessionRecoveryAnchors` + `userConstraints`/`openTasks` in `ctx_resume`, one-click `/compact <focus>` command builder across Sidecar/Popout/Islands, `compactionCount` cluster deduplication, `handoff_fresh_window` & `high_reasoning_purify` advice, and one-shot `[agy-dart post-compact anchor]` `PreInvocation` injection.

### v1.19.1

- **Windows NTFS `fstatSync(fd)` Safety Monitor Fix** (`context/lib/safety-monitor-audit.js`, `tests/v1.8-safety-monitor-audit.test.mjs`):
  - Opens active Desktop `language_server.log` files before reading file size/`mtimeMs`/`ino` via `fs.fstatSync(fd)` (closing `fd` across all return paths), eliminating missed log appends and false `truncatedRestart` resets caused by stale Windows NTFS directory-entry size caching.
- **Antigravity 2.36.0 Host Path Parity (`ANTIGRAVITY_GEMINI_DIR` & `ANTIGRAVITY_EXECUTABLE_DATA_DIR`)** (`context/lib/safety-monitor-audit.js`, `hooks/post-tool-use.mjs`, `context/lib/watchdog-summaries.js`, `context/lib/cache/transcript-locator.js`):
  - Honors strict absolute non-UNC `ANTIGRAVITY_GEMINI_DIR` and `ANTIGRAVITY_EXECUTABLE_DATA_DIR` ahead of default `~/.gemini` paths when resolving brain artifacts, `conversation_summaries.db`, transcripts, and safety logs.
- **Hardened `agy` CLI Discovery for Quota Fetching** (`sidecars/dashboard/quota-fetcher.mjs`, `tests/v1.19.0-quota-display.test.mjs`):
  - Supports lowercase `env.path` and additional standard binary locations (`%LOCALAPPDATA%\Programs\agy\agy.exe`, `~/.local/bin/agy.exe`, `~/.gemini/bin/agy(.exe)`) while keeping Windows execution strictly shell-free (`agy.exe` only).

### v1.19.0

- **Windows Dynamic Island "Only Show in Antigravity" auto-hide toggle** (`sidecars/dashboard/popout-island-win.ps1`, `sidecars/dashboard/server.mjs`, `sidecars/dashboard/popout-window.mjs`, `tests/v1.19.1-island-host-only.test.mjs`):
  - **Event-driven Win32 foreground follower (default ON)**: Uses `SetWinEventHook` (`EVENT_SYSTEM_FOREGROUND`, `EVENT_SYSTEM_MINIMIZESTART`/`MINIMIZEEND`, 0% idle CPU) to automatically hide the floating island ~90ms after switching to a browser or other app (or minimizing Antigravity) and instantly restore it (`SW_SHOWNA`, zero focus stealing) when returning to any Antigravity window; stays locked open while dragging or using the right-click menu;
  - **One-click toggle & persistence**: Switch anytime between Antigravity-only auto-hide and global always-on-top via the expanded topbar window icon or checkable context-menu item, persisted in SQLite (`island_host_only`), synced over `/api/island-stream` SSE (`POST /api/popout` `setHostOnly`), and passed via env (`AGY_DART_ISLAND_HOST_ONLY`) across both Sidecar and CLI `--popout` launches.
- **Live Gemini Quota Display (5h & Weekly)** (`sidecars/dashboard/quota-fetcher.mjs`, `sidecars/dashboard/server.mjs`, `sidecars/dashboard/index.html`, `sidecars/dashboard/ui/*`, `sidecars/dashboard/popout-island-win.ps1`, `context/lib/config.js`, `tests/v1.19.0-quota-display.test.mjs`):
  - Read-only, zero-token quota coordinator backed by official `agy -p "/usage" --output-format json` (`POST /api/quota`, `quotaWatch: true` default, SQLite persistence, single-flight cooldowns, and reset-crossing auto-refresh);
  - Renders compact 5h & Weekly quota bars and reset countdowns in the Sidecar topbar, `?popout=1` companion, and Windows Dynamic Island (with toggle icon + context menu `setShowQuota` persisted and pushed over SSE).
- **New Unit-00 Palette & Decluttered Topbar** (`sidecars/dashboard/ui/styles.css`, `sidecars/dashboard/ui/theme-init.js`, `sidecars/dashboard/ui/theme-nav.js`, `sidecars/dashboard/index.html`, `sidecars/dashboard/popout-window.mjs`, `sidecars/dashboard/popout-island-win.ps1`, `tests/dashboard-theme.test.mjs`):
  - Added the 4th complete palette (**Unit-00** Light & Mocha Dark, 8 total synced themes across Sidecar, Win11 DWM chrome, and WPF Dynamic Island);
  - Streamlined the sticky Sidecar topbar by removing redundant status/refresh buttons, tightening the topbar keepalive capsule, and merging palette + Light/Dark/Auto mode into a single unified Appearance dropdown.

### v1.18.6

- Overhauled **Windows WPF Frameless Dynamic Island** responsiveness, fluidity, and backend sync (`sidecars/dashboard/popout-island-win.ps1`, `sidecars/dashboard/server.mjs`, `tests/v1.13.0-popout-companion.test.mjs`):
  - **Real-time SSE push & aggregated telemetry**: Added authenticated loopback endpoints `GET/POST /api/island-state` and `GET /api/island-stream` (`X-Agy-Dart-Token` + Host/Origin guarded, `setNoDelay(true)`, instant mutation broadcast on theme/language/pin/focus/keepalive/host-focus changes, zero idle timers when disconnected, and deadlock-free teardown on `server.close()`), collapsing 3 sequential blocking polls into a single real-time stream with graceful async fallback for older servers;
  - **Zero-layout sub-pixel vector rendering & VSync velvet spring physics**: Replaced UI-thread `Invoke-RestMethod` polling, CPU-bound `DropShadowEffect`, and per-frame layout-thrashing `Border` resizing with compiled inline C# 5.0 (`IslandNetClient`, `IslandShadowVisual`, `IslandShellVisual`, `IslandSpringEngine`, `IslandWin32`) featuring sub-pixel antialiased shell/3-layer shadow drawing, pre-measured fixed-anchor `PillView`/`ExpandedView` (eliminating horizontal 1px jitter and mid-expand gauge shifts), VSync `RenderingTime`-deduped near-critically damped springs (0% idle CPU when settled), transient morph `BitmapCache`, 0ms hover peek, active breathing halo, magnetic top-edge snap, multi-monitor work area support, and non-activating `WS_EX_NOACTIVATE` + `WS_EX_TOOLWINDOW` overlay behavior;
  - **Regression coverage**: Added automated SSE push, auth guard, clean shutdown, and live Windows PowerShell 5.1 C# 5.0 compilation + WPF `DispatcherFrame` async callback / 3-stage legacy fallback verification.

### v1.18.5

- Decluttered **Sidecar dashboard sticky topbar layout** (`sidecars/dashboard/ui/styles.css`, `tests/dashboard-theme.test.mjs`):
  - Hidden the rarely used topbar section-jump pill strip (`.section-jump-strip`) via CSS to reclaim a full sticky header row in narrow side panes without breaking hidden-tab wakeup refresh;
  - Right-aligned the wrapped control pills (`Active` + `Auto-Keepalive`) on narrow/side-pane widths so their right edge lines up cleanly with the utility toolbar below, while keeping balanced two-ends distribution on wide single-line screens and preserving the left-to-right Companion Popout Slim Mode (`?popout=1`) layout.

### v1.18.4

- Fixed **Windows WPF Frameless Dynamic Island getting stuck expanded** when `MouseLeave` is missed (`sidecars/dashboard/popout-island-win.ps1`):
  - Added DPI-aware pointer hit-testing (`Test-PointerInsideShell` via built-in `System.Windows.Forms.Cursor.Position` + WPF `PointFromScreen`) and zero-idle-cost `Schedule-CollapseIfPointerOutside` (skipped entirely while collapsed, pinned, or with context menu open; reuses the existing 1s UI ticker only while expanded and unlocked);
  - Closed all missed-collapse paths: post-`DragMove()` drag release, `Window.Deactivated`, repeated side-panel **Popout** clicks (`focusSeq` now holds expanded for 2.5s via `FocusHoldUntil` and auto-collapses if the cursor never enters), and unpinning via the lock button or double-click;
  - Also updated `Recalibrate-CardHeight` to immediately resize the visible card height when switching languages while expanded.

### v1.18.3

- Fixed **stale jsDelivr update detection & CN mirror `.tgz` download wiring** (`sidecars/dashboard/version-check.mjs`, `version-update.mjs`, `update-coordinator.mjs`, `ui/app.js`):
  - Reordered `cn` static-manifest checks so short-cache CN mirrors (`ghfast.top` → `gh-proxy.com`) run before long-cached `cdn.jsdelivr.net` (12h `s-maxage`, now marked `staleProne: true`), and manual checks no longer short-circuit on a stale `current` manifest from `jsDelivr` (continuing to downstream sources to discover newer releases while still falling back gracefully to `current` if downstream endpoints are unreachable);
  - Forwarded the active dashboard update `source` (`auto` / `official` / `cn`) and UI `lang` in `POST /api/update` (`runPluginUpdate`) and wired exception-safe `defaultSource` / persisted `ui:lang` defaults into the production updater so both manual and automatic updates truly use SHA-256-verified CN mirror fallback downloads and stay consistent when switching to **Official**.
- Clarified **memory & retro CLI invocation paths** in `skills/agy-dart/SKILL.md` and `skills/agy-dart/references/memory-consolidate-playbook.md` so users run `node "<agy-dart-dir>/bin/agy-dart.mjs" ... --workspace .` directly from the target workspace.

### v1.18.2

- Synchronized **UI language (`zh` / `en`)** seamlessly between the **agy-dart Context** side panel and the Frameless Dynamic Island companion window: opening the mini window from the panel now forwards the active panel language (`lang` in `/api/popout` and `&lang=` on macOS `framelessUrl`) with automatic fallback to the persisted SQLite panel language (`store.getUiLangInfo()`); toggling Chinese/English in the side panel live-syncs to the open Windows WPF Dynamic Island via `prefsSeq` + `/api/popout status` (with automatic height recalibration), and toggling language from the island's right-click menu persists back via `setUiLang`.

### v1.18.1

- After the idle guard blocks a wake-up, repeated Stop callbacks preserve the original cache and idle timestamps. Normal stops and cooldown passes still update the lease.

### v1.18.0

- Added **background idle wake-up protection & cost reporting** (`context/lib/idle-wakeup-guard.js`, `hooks/pre-invocation.mjs`, `hooks/pre-tool-use.mjs`): `idleWakeupGuard` (default `"block"`, configurable as `"block"` / `"observe"` / `"off"` with `idleWakeupSpinCooldownSec` and optional `idleWakeupDesktopNotify`) halts isolated host background-idle wake-ups before inference while passing through user messages, task completions, and unfamiliar notices; `PreToolUse` auto-promotes native `run_command` calls with `NotificationTimeoutSeconds >= daemonAutoPromoteMinTimeoutSec` (default `1800`) to `IsDaemon: true`; Sidecar, `ctx_stats`, and `ctx_doctor` now report guarded wake-up counts and estimated saved tokens/USD (`f58694b`).
- Fixed a Windows launch regression in `sidecars/dashboard/popout-window.mjs` where spawning the WPF Frameless Dynamic Island (`popout-island-win.ps1`) with both `detached: true` and `windowsHide: true` made libuv pass `DETACHED_PROCESS` instead of `CREATE_NO_WINDOW`, causing `powershell.exe` to exit silently with code `0` before rendering the window. Windows now spawns the native island with `detached: false` + `windowsHide: true` (zero console flash, reliable topmost WPF startup, live loopback API sync), while macOS keeps `detached: true`; added Windows/macOS regression assertions in `tests/v1.13.0-popout-companion.test.mjs`.

### v1.17.0

- Added a **Route A zero-dependency Frameless Dynamic Island** companion window eliminating the OS/browser titlebar frame: Windows launches a native WPF floating capsule (`sidecars/dashboard/popout-island-win.ps1`) that smoothly expands on hover/click into a concentric rounded card with a **horizontal glass thermometer context gauge**, live loopback API sync (CSRF token passed strictly via environment variable, never argv), 1-click keepalive/auto-follow/handoff actions, and auto-calibrated zero-clipping DPI layout; macOS launches a native borderless `NSPanel + WKWebView` panel (`sidecars/dashboard/popout-island-mac.js`); Linux and explicit browser preferences fall back seamlessly to Chromium `--app=` / Firefox with matching thermometer CSS.
- Added 3-way orthogonal dashboard & companion themes cycling **Macaron (default) → Sakura Snow (S19 zero-green pink-berry light & dark) → Classic**, orthogonal to Light/Mocha modes, with anti-FOUC initialization, `Source Han Sans CN` tabular numerals, WCAG AA >= 4.5:1 contrast, Sakura-specific hit-rate turn legend, and synchronized companion chrome/island palettes (6 combinations total).

### v1.16.1

- Switched `agy-dart_fast` `maxChars` / `maxVerifyChars` JSON Schemas to `{ type: "integer", minimum: 1 }` (removing hard `maximum` rejections before runtime soft-clamping runs), aligned `batch_search` and `run_checks` non-numeric fallbacks to `clampIntWithDefault`, and documented the `<=8800` / `<=7500` (`<=8.8 KB`) soft limits in tool descriptions, `rules/AGENTS.md`, and `skills/agy-dart/SKILL.md` (#12).
- Documented Antigravity's host-required `toolSummary` parameter for directly exposed `mcp_agy-dart_fast_*` tools (`fast-eager`) and the `tool-loading lazy` fallback across `rules/AGENTS.md`, `skills/agy-dart/SKILL.md`, and `skills/agy-dart/references/error-playbook.md` without modifying MCP `inputSchema.required` (#11).
- Updated `rules/AGENTS.md` to defer explicitly to both workspace and user global rules, narrowed `agy-dart_fast` preference over `&&`-chained shell to in-workspace read-only searches/short checks (keeping external worktrees and build/test chains on `run_command`), and added an independent verify/review exemption for re-running passing checks/diffs (#13).
- Replaced literal string matching in `scripts/targets/dsh.mjs` `ownedRange()` with a zero-dependency YAML 1.2 semantic comparison fallback so DSH host re-serialization (e.g. `args: [ '...' ]`, blank lines, block/flow/quote/key-order variants) no longer triggers false `Conflicting agy-dart DSH patch block` errors on reinstall, `doctor`, or `uninstall`, while continuing to reject semantic edits, comments, duplicate keys, tabs, anchors/tags, or malformed markers (#14).

### v1.16.0

- Added a third token-delta expiration dimension to `read_file` deduplication (`readDedupMaxDeltaTokens`, default `50000`, env `AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS`, `0` to disable), automatically expiring stale reads after 50k+ newly added context tokens across Antigravity (`PLANNER_RESPONSE`) and Claude Code (`assistant` / `message.usage`, isolating `isSidechain`), with Turn-0 backfill, compaction-boundary resets, zero extra allow-path overhead, and SQLite schema v156 auto-migration.
- Automatically pre-unlocks a single immediate re-read (`armReadBypassForPath`) when an in-place edit tool (`edit_file`, `replace_file_content`, `apply_edits`, etc.) fails due to stale target-text mismatch, eliminating wasted 2-strike denials while strictly excluding `dryRun`, cancellations, and policy/validation aborts.

### v1.15.2

- Fixed prompt-cache TTL status and expired/tight warm controls overlapping `Cache TTL` in the Mini Companion Window (`?popout=1`), adding concise companion-only labels (with full details preserved in hover tooltips) and overflow-safe Flexbox truncation.
- Kept the companion context header on a single line, hid native number-input spin buttons in Firefox/Chromium, aligned TTL status numerals to `Source Han Sans CN` tabular figures, and adjusted the default companion height (`200px`) so quick-handoff buttons stay visible without triggering a vertical scrollbar on high-DPI displays.

### v1.15.1

- Multi-project workspace snapshots compact subproject script lists around core verification commands and share unused layout budget so sibling repositories are not cut off after the first package.
- Removed the redundant unconditional `/plan` prompt from `rules/AGENTS.md` so edit-approval rules defer cleanly to workspace instructions.

### v1.15.0

- Index directories with a file glob and file-count limit. Search for two-character Chinese terms, read snippets centered on the match, and expand adjacent chunks.
- Git color-word diffs retain the original changes. Repeated code searches revalidate external edits to nested files and rerun when the scope cannot be verified.

### v1.14.1
- Short build logs retain the first warning, including a decoder fallback or a timeout printed on a progress line. Long previews keep diagnostic context, and partial captures mark the missing span.
- Batched reads and searches share their output budget. A failed check keeps its command and cause in the preview and checkpoint, even when nine other checks succeed.
- Context previews retain early and late output. Search pagination follows the hits actually sent. Handoff briefs prioritize failed checks, and bounded transcript reads keep the first complete record at the window boundary.
- On Windows, a directory’s long name and its 8.3 short name now resolve to the same location for edit protection and project memory maintenance.

### v1.14.0
- **Accurate KV-Cache hit rates on large (>2 MiB) transcripts & unreported-telemetry alignment**: Eliminates hit-rate distortion caused by tail-only sampling on transcripts over 2 MiB using a 3-tier full-session reader (same-directory compact `transcript.jsonl` ≤4 MiB with continuity anchoring and in-place tail stitching → 64 KiB UTF-8-safe streaming `readTranscriptFullLight` ≤32 MiB preserving true payload byte/token attribution → 512 KiB tail fallback), while retaining full-fidelity `checkStatus` excerpts via non-destructive tail overlay. Excludes turns with omitted cache-read telemetry (`cacheReadReported === false`) from hit-rate denominators, cost savings, and bust/waste counts—surfacing them separately across analyzer metrics, ASCII/Markdown reports, and EN/ZH dashboard tooltips/chips—and deduplicates repeated explicit `step_index` entries in place with subagent isolation and zeroed-duplicate safety.
- **Multi-source static manifest (`latest.json`) & CN mirror update fallback**: Adds static-manifest update checks (`jsDelivr` / CN mirrors / GitHub raw before GitHub API) and SHA-256-verified multi-mirror tarball download fallback, paired with a compact `Auto` / `Official` / `CN Mirror` source switcher in the dashboard top bar.
- **Non-C: Windows browser detection for the Mini Companion Window**: Automatically queries Windows Registry `App Paths` to detect Edge / Chrome / Brave / Chromium / Firefox installed on custom drives (D:/E:/etc.), and supports portable/custom executables via `popoutBrowserPath` (`~/.agy-dart/config.json`) or `AGY_DART_POPOUT_BROWSER_PATH`.

### v1.13.2
- **Configurable Handoff Prompt greeting (Issue #10)**: Added a greeting selector inside the Handoff Brief drawer—keeping `Sweetie` / `宝宝` as the default while adding neutral encouraging presets (`Partner` / `伙伴`, `Wingman` / `战友`), `None` for team-friendly sharing, and `Custom...` (up to 24 characters, sanitized and empty-safe). Both the prompt opening and generated brief's first-sentence constraint follow the selection, persisted in SQLite and synced automatically to the Mini Companion Window.
- **Firefox support for the Mini Companion Window**: Automatically falls back to Firefox when Chromium browsers aren't installed—or select it explicitly via `popoutBrowser: "firefox"`, `AGY_DART_POPOUT_BROWSER=firefox`, or `agy-dart popout --firefox`—using an isolated anti-throttling profile (`user.js` + toolbar-hiding `userChrome.css`).
- **Deep security & workspace-boundary hardening**: Hardened `apply_edits` workspace/symlink escape guards, cross-process write coordination, CAS conflict detection, non-UTF-8 protection, and safe rollback; tightened `batch_search(git)` option guards, hook bootstrap CWD/symlink safety, `cache-audit` untrusted-workspace MCP skipping, pinned ripgrep 14.1.1 SHA-256 verification, self-update archive path checks, and URL/proxy credential redaction.
- **Cache, Context, Watchdog & Memory Bank reliability**: Unified model pricing and TTL calibration, eliminated ReDoS risks, fixed Battle Mode main chats being mislabeled as subagents, enforced `ctx_resume` 8.8 KB wire budgets and sub-session recovery, pushed `sinceTs` into SQL search queries, hardened remote alert deduplication/retries, reduced idle watchdog polling to 0 `statSync`, and added safe `memory apply --dry-run` / `memory prune` path guards.

### v1.13.1
- **Mini companion window stays live while working in other apps**: Eliminates freezes when switching away from Antigravity (e.g. writing docs or browsing while the pinned mini window stays on top) by launching the popout in an isolated anti-throttling / anti-occlusion browser profile, driving live polls and TTL countdowns with a same-origin Web Worker heartbeat, removing hidden-document poll skips in popout mode, adding a 6.5s hung-fetch timeout with automatic wakeup self-healing, and flagging stale refreshes on the refresh button.
- **No more duplicate mini windows on restart**: Automatically closes stale companion windows from earlier ports, deduplicates extra windows during window placement, suppresses Chromium's crash-restore bubble on isolated profiles, and extends cold-launch pinning timeouts on Windows.

### v1.13.0
- **One-click auto-following mini companion window**: Pop out a compact always-on-top mini window (`↗ Mini Window` in the top bar or `agy-dart popout`) that automatically follows whichever Antigravity chat you switch to or message across windows—showing live context usage, prompt-cache TTL countdown, quick keepalive controls, and 1-click **Copy Handoff Prompt** / **Copy Live Brief** buttons without keeping the full sidebar open.
- **No more false `0 tok` context drops**: Filters out background `agy` CLI headless sessions and delayed subagent classifications from auto-follow, adds a transient read grace window against Windows mid-write file locks, and eliminates `0%` flashes during chat switches.
- **Memory Bank pruning, smarter log folding & harness hardening**: Added deterministic `agy-dart memory prune` with repeated-pitfall folding, improved repetitive CLI log/stack-trace folding within the 8.8 KB cap, reserved-output watermark accounting for 1M-window models, tighter DeepSeek Harness compaction cache invalidation, and event-loop latency telemetry in `/api/doctor`.

### v1.12.1
- **Near-instant panel updates when switching windows**: Removed the blocking metadata lookup on panel reload and tightened window/workspace switch detection, eliminating the typical 2–3s delay when switching chats, changing projects, or refocusing the app.
- **Faster incremental rendering & smoother multi-window switching**: Dashboard cards now update as soon as each response arrives while stale in-flight requests from the previous window are canceled immediately, backed by an upgraded LRU cache to avoid redundant re-parsing and duplicate wakeup bursts.

### v1.12.0
- **Memory Bank health audit & safe cleanup (`agy-dart memory audit`)**: Quickly spot bloated topics, dead file paths, outdated notes, and near-duplicate entries, then write cleaned-up memory back safely with locking and automatic secret redaction—at zero Turn-0 token cost.
- **Cross-session retro audit (`agy-dart audit retro`)**: Locally scans your recent sessions in seconds to surface repeatedly broken files, recurring errors, user corrections, and cache habits, with ready-to-use rule suggestions and optional offline HTML reports.

### v1.11.0
- **Cross-window Markdown Memory Bank (off by default)**: Automatically distills key decisions, bug root causes, and session progress into plain redacted Markdown on stop/handoff—searchable on demand in new windows with zero LLM calls and zero startup token overhead.
- **One-way remote Watchdog alerts (off by default)**: Push stall, safety-burn, high-context, or keepalive alerts to Webhook, Telegram, Feishu, DingTalk, Bark, or ntfy. Sends metadata only (never code or chat text) and can be configured and tested right in the Sidecar panel.
- **Preserve mid-chat rules across handoffs**: Hard constraints you mention mid-conversation are carried over verbatim into Handoff Briefs so `/compact` or fresh windows don't drop them.
- **Auto-trim medium non-code file reads (off by default)**: Optionally rewrites unbounded reads on medium docs/configs into a safe opening window in place, saving an extra block-and-retry round-trip.
- **Safety Monitor tips & search shortcut**: Added practical tips for avoiding heavy background safety reviews and a quick `contextLines` hint to save search-then-read round-trips.

### v1.10.7
- **Full `.antigravityignore` support**: Startup snapshots, hotspot scans, and batch search now all respect `.antigravityignore` so archived or ignored folders stay out of context.
- **Fixed Windows quote handling in `run_checks`**: Commands with tricky quotes or newlines launch directly instead of going through `cmd.exe`, preventing broken quoting.
- **Fewer PowerShell false blocks**: Common summary pipes (`Measure-Object`, `Group-Object`) and loop variables are no longer misflagged as unbounded log dumps.

### v1.10.6
- **Leaner default install**: Moved offline quota auditing back to `--with-devtools` to keep default installs slim while keeping all thinking-cost diagnostics and alerts intact.

### v1.10.5
- **Thinking-token cost breakdown (`agy-dart audit quota`)**: Separates thinking tokens/cost and adds a per-model average cost table so you can spot whether leaving high-reasoning modes on is draining quota.
- **High-reasoning burn reminder**: Shows a one-time UI-only heads-up when a session spends heavily on thinking tokens, without touching prompt context.

### v1.10.4
- **Fixed stuck red test banners**: Re-running checks with different runtimes or running read-only commands like `git status` no longer leaves old failures stuck in red—only real test/build failures stay flagged.
- **Side panel follows workspace switches cleanly**: Switching projects or opening a new chat now unbinds the previous session and follows the active workspace automatically.

### v1.10.3
- **Offline quota audit CLI (`agy-dart audit quota`)**: Breaks down where your quota went across Gemini and Claude/GPT pools, flags any custom-agent 4× multiplier usage, and separates background safety reviews.
- **Auto-exit when Antigravity closes**: The background Sidecar process now exits cleanly after the host closes instead of lingering in memory (waiting briefly if an update or warm-up is in flight).

### v1.10.2
- **Short-gap cache-drop guard**: Detects when the server repeatedly drops cache after very short gaps, shows a clear hint in the panel, and pauses automatic warm-ups so they don't waste tokens (manual **Warm 1×** still works).

### v1.10.1
- **Removed bundled custom agents to avoid 4× quota charges**: Removed the built-in custom subagents so newer Antigravity versions never trigger 4× custom-agent billing; use the main chat or built-in `self` / `research` instead.
- **4× custom-agent check in `cache-audit`**: Automatically scans workspace and global folders for active custom agents that could trigger 4× quota burn.

### v1.10.0
- **Snappier hooks & one-click database compaction**: Sped up hook and history lookups, and added a lossless **Compact DB** button (plus automatic idle cleanup) to reclaim SQLite space without deleting any records.
- **Smoother panel UX**: Fixed resize jank and cramped narrow toolbars, added config/env override badges on core toggles, and modularized the backend and UI code.
- **Single-project cache audits**: Added `--workspace-only` to `cache-audit` so you can inspect one project without noise from unrelated global plugins.

### v1.9.4
- **Full security & reliability hardening**: Resolved all 23 findings from a full audit—safer Codex/DSH install & uninstall, SHA-256-verified self-updates with automatic rollback, preserved tail error messages on huge logs, and much lighter idle config checks.
- **Dashboard & card fixes**: Cleared stale read cache on cancelled reads, prevented out-of-order search results from overwriting newer ones, and improved dark-mode placeholder contrast.

### v1.9.3
- **Catppuccin Mocha dark theme (thanks `@Ansg2022` in #8)**: Added a full dark theme to the Sidecar panel with system-preference sync, left-click Light/Dark toggle, right-click reset, and zero white flash on load.
- **Quick-jump topbar**: Added a sticky section jump bar at the top of the panel that wraps cleanly in narrow sidebars.

### v1.9.2
- **Safer inline diagnostic cards**: Fixed the stats card refresh button so it stays read-only and never wipes counters, and wired Safety Monitor cards to show real causes and next steps.
- **Stability fixes for huge histories & multi-file edits**: Added strict timeouts on local history lookups, preserved failure checkpoints on large multi-file edits, and cleaned up retired files during cross-host upgrades.

### v1.9.1
- **Lower startup token usage & smaller install**: Tightened built-in rules and troubleshooting docs (~36% fewer tokens when loaded on demand) and stopped copying GitHub-only README/preview images into the local plugin folder.

### v1.9.0
- **Gemini 4 cache & pricing alignment**: Updated cache hit math, 95% discount rules, and per-tier pricing for Gemini 4 so cost estimates and warm-up advice stay accurate.
- **Interactive in-chat diagnostic cards**: On newer Antigravity desktop builds, `ctx_stats` and `ctx_doctor` render a live refreshable card right in chat while sending only a tiny summary to the model, plus a one-click side-panel link.
- **Stays fast with huge chat histories**: Watchdog and the side panel now query Antigravity's local API directly so performance stays snappy across hundreds of chats, alongside smoother ranged reads and cleaner `/swarm` isolation.

### v1.8.2
- **Single-file reads now skip background cloud checks completely (+ leaner startup prompt)**: When reading a single large file, the plugin hands over a free outline and sends the AI straight to Antigravity's built-in ranged file reader (zero background cloud reviews) instead of detouring through a plugin tool; multi-file reads, searches, edits, and checks still batch together, and the built-in rules were trimmed further to save tokens on Turn 1.
- **Optional desktop alert for active quota burn & 2-step new-chat handoff**: Added an opt-in **Burn Alert: OFF/ON** toggle on the dashboard card (off by default, 15-minute cooldown) that pops up as soon as active background burn or 429 spikes start; added a plain-language quota-saver tip next to the Context bar for long chats; clicking **Pack Progress & New Chat** now copies your handoff brief automatically and shows a quick 2-step paste guide.
- **Fixed occasional missing character counts in burn stats**: Heavy background reviews that straddle two dashboard refresh ticks now keep their full character count and trigger reason instead of occasionally recording `0`.

### v1.8.1
- **Plain-language Safety Monitor card**: Rewrote the background quota-burn card into clear, everyday wording — put a **"What to do now"** box at the top, formatted waits like `14m 15s`, made trigger labels readable, and renamed actions to **Pack Progress & New Chat** and **Copy Evidence (Redacted)**.
- **Fixed narrow-sidebar layout & calmer status badges**: Fixed 3-line title wrapping, clipped badges, and repeated summary lines in narrow panels; softened past-5h bursts that have been quiet for the last 5 minutes from red to amber (`Past 5h · Calm`) and hid restart-log notes when no restart truncation happened.

### v1.8.0
- **Background quota-burn monitoring that survives restarts**: Watches local Antigravity Desktop and CLI logs automatically and saves per-minute history locally so restarting Antigravity never wipes the evidence. Stays collapsed to a single quiet line when healthy, and auto-expands with one-click new-chat handoff and redacted report copy if 429 spikes, heavy re-review bursts, or the 5-hour quota cliff appear (also available via `node bin/agy-dart.mjs audit safety`).
- **Reading files outside the workspace no longer triggers heavy re-reviews**: Large files outside your active project still get a free outline, but now route to built-in ranged reading (zero cloud checks) instead of nudging external tools that could trigger giant background reviews; handoff briefs also remind you to break review loops when starting a fresh chat.
- **Prevented crashes on affected Antigravity versions**: Turned off inline chat banners by default to avoid crashes in certain host versions, while keeping the side panel, cache countdown, hang detection, and desktop alerts fully working.
- **Fixed occasional "workspace root not found" errors on Turn 1**: The plugin now remembers your active project folder automatically and updates as you switch windows (while still refusing ambiguous multi-window calls so it never edits the wrong repo).

### v1.7.8
- **Optional silent auto-updates (off by default)**: Added an **Auto-Update: OFF/ON** toggle in the panel top bar. When enabled, startup and 6-hour checks silently install verified same-major releases in the background, waiting if a cache warm-up is in flight, stopping retries on a failed version, and showing a one-time notice after reload.

### v1.7.7
- **DeepSeek Harness support (`--target dsh`)**: Install into DeepSeek Harness alongside Antigravity, Claude Code, and Codex with automatic read guards and log trimming, plus `node bin/agy-dart.mjs dashboard` to open the live monitor in a browser — zero impact or token overhead on Antigravity.
- **Pause warming & alerts on archived chats**: Archived chats automatically stop background keepalive pings, manual warm-ups, and desktop alerts without losing state, and resume cleanly if unarchived.

### v1.7.6
- **One-click online update in the panel** (thanks to [@bestmulicc](https://github.com/bestmulicc), [#5](https://github.com/zou172866/Antigravity-agy-dart/pull/5)): The right panel now checks GitHub Releases on startup and lets you click **Check Update** / **Update Now** to upgrade in place without running terminal commands (startup checks can be turned off in config).
- **Verified downloads, automatic rollback & preserved settings**: Verifies release package integrity before unpacking, rolls back automatically if a file is locked, reloads the panel cleanly, and keeps your local `rules/*.local.md`, tool-loading mode, and synced copies intact.

### v1.7.5
- **One-click manual `Warm 1×` button in the panel**: Added a manual warm-up button right next to the cache countdown. It works even when Auto-Keepalive is off and doesn't use up your automatic warm-up limit (with double-click protection and rollback if sending fails).
- **Skip hopeless last-second warm-ups & unified countdown**: When only a few seconds are left and a warm-up ping won't arrive in time, the plugin skips it to avoid wasting tokens and falls back to a desktop alert instead. The panel, background monitor, and alerts now all share the same expiry countdown, and warming stops right away if the cache has already expired.

### v1.7.4
- **Warmer wording for "Copy Handoff Prompt"**: Updated the handoff prompt templates with a friendlier opening (`宝宝，` in Chinese / `Sweetie,` in English) and asked the AI to start its generated handoff summary the same way — still body-only, with no filler.

### v1.7.3
- **Custom Auto-Keepalive intervals**: Pick **Auto**, **Fixed 4 / 9 / 15 min**, or **Custom (1–60 min)** globally or per chat, with one-click reset back to **Global**. All existing safety guards (max count, skipping short chats, stopping after a cache miss, and skipping background subagents) stay on.
- **Fixed false warnings on timeouts and partial test runs**: Timed-out commands no longer trigger "repeated edit-fail" alerts; passing an unrelated test or a single test case won't erase an earlier full-suite failure; background test errors stay visible even after editing other files; and if a failing check log gets cut off, the panel keeps flagging it until you re-run it.
- **Cleaner handoff summaries & clearer cache-miss reasons**: Copy cleaner progress summaries before switching chats or compacting (with secrets auto-masked), and see more accurate reasons when the cache misses.

### v1.7.2
- **Lighter built-in skill docs & a Skills bloat check**: Moved sample scripts and troubleshooting notes into on-demand files so they don't eat startup context when unused; added `node bin/agy-dart.mjs audit skills` to check how much startup context each installed Skill uses and spot oversized main files.
- **Leaner output from built-in helper agents** _(later removed to avoid Antigravity `1.5.17+` #1890 4× custom-agent quota; use the default main session or built-in `self` / `research`)_: The built-in coding (`dart-coder`) and review (`dart-reviewer`) subagents stay lightweight without carrying extra external tools or global rules, and now route quick checks through output trimming instead of dumping long terminal logs into the chat.

### v1.7.1
- **Fixed the panel's "Blocked Noise" counter staying at 0**: Bytes saved by sliced file reads, batched searches, and trimmed check outputs are now counted accurately in the panel, without mixing up windows or double-counting.
- **Roll up subagent savings into the main chat**: Savings from saved long docs, batch lookups, and background subagents now roll up under the main conversation so panel totals stay accurate.
- **Fixed missed log filtering on Windows / PowerShell**: Commands using flags like `npm --prefix`, `pnpm -C`, `yarn --cwd`, or `--` separators now trim noisy output properly on Windows and PowerShell too.

### v1.7.0
- **Hand the AI a file map when blocking a full large-file read**: When the AI tries to read a huge code file all at once for the first time, the block message now includes a line-numbered list of functions and classes so it can jump straight to the lines it needs without an extra turn.
- **Unified CLI with Claude Code & Codex support**: Added `node bin/agy-dart.mjs` to install for Antigravity, Claude Code, or Codex, print file outlines, and compare token usage across chats; also shipped lightweight built-in coding/review subagents and stronger workspace & Node.js checks.

<details>
<summary>Show earlier releases (v1.1.0 – v1.6.0)</summary>

### v1.6.0
- **4 core tools preloaded directly, fixing occasional dropped multi-file edits**: Batch search, file outlines, multi-file edits, and quick checks now load directly instead of going through an extra layer that sometimes emptied multi-file edits; the other 8 large-log tools stay on-demand to save startup context.
- **Fixed Auto-Keepalive stalls & skipped all background subagents**: The background panel now restarts cleanly after plugin updates so stale processes don't interfere; subagents spawned by `/boost`, browser tasks, or workflows — plus closed chats — never send keepalive pings or crowd the top status bar.
- **Let subagents read freely & protect the plugin folder**: Background subagents can read large or repeated files without hitting red block messages, and any call missing a project path that lands inside the plugin's own install folder is blocked so the AI won't search or edit the plugin by mistake.
- **One-line install without cloning**: Added single-line PowerShell and Shell commands so you don't have to clone the repo first.
- **Other polish**: Unused output budget from short checks automatically shifts to long error traces; read-only Git queries block untrusted external commands; fixed Windows hang on exit; upgrades preserve your custom `rules/*.local.md` files; added a security policy and light/dark architecture diagrams.

### v1.5.4
- **Click alerts to jump to that chat**: Clicking a desktop popup or cross-window panel alert brings the matching project window to the front and opens that conversation; added a multi-window session switcher bar in the panel.
- **Optional cache keepalive**: Sends a ping for primary chats shortly before expiry; the panel controls the per-chat limit, and your next message resets the count.
- Moved current context usage, cache countdown, and blocked noise volume into a larger top card in the panel.

### v1.5.3
- **Project & chat titles on multi-window alerts**: Desktop popups and panel alerts show folder names (e.g., `work/agy-dart`) and short chat titles without exposing message text.
- **"Context Almost Full" desktop alert**: Pops up once near the limit and resets after `/compact`.

### v1.5.2
- Faster file reads and chat startup; added code outlines for multi-thousand-line `.html` / `.astro` and `.dart` files; fixed Windows Python / PowerShell encoding garbling and paused panel refreshes while hidden.

### v1.5.1
- Filled in untranslated strings in Chinese UI mode; tuned post-edit file-limit suggestions.

### v1.5.0
- **Read actual model cache expiry time**: Reads the active model's real cache lifetime (such as 5m or 15m) from recent usage and carries it into new chats.
- Added optional 1-minute cache-expiry desktop reminder and CLI keepalive cost simulation.

### v1.4.0
- **Hang detection & rescue summary**: Flags chats stuck spinning with zero output (ignoring long builds and laptop sleep), points to the stalled step in the panel, and prepares a one-click progress summary (modified files, last command, current step) to continue in a new chat.

### v1.3.1
- Allow immediate file re-reads right after `/compact`; skip dedup prompts on slices under 4 KB; preserve mid-log error lines in long failure outputs.

### v1.3.0
- **Tiered file-read limits**: Raised direct reads to 45 KB (800 lines) for normal code and 128 KB for `.patch` files while keeping noisy logs at 16 KB; second-try reads pass through so patch reviews and subagents don't stall.
- Added `.patch` file outlines and kept context lines when trimming `git diff`.

### v1.2.2
- **Uninterrupted long tasks**: Removed mid-task `/compact` prompts and routed >60s builds, tests, and background servers straight to Antigravity's native background runner.
- Blocked `.env` reads and fixed 42 Windows shell, isolation, and orphan-process issues.

### v1.2.1
- Automatic rollback on failed multi-file edits and 76 path/argument stability fixes.

### v1.2.0
- Unified settings in `~/.agy-dart/config.json`; added local panel request checks; **automatic structure, sample, and error extraction for huge JSON files**; added `gh`, `kubectl`, `terraform`, and `playwright` output trimming plus handoff summaries.

### v1.1.0
- **Automatic terminal output trimming**: Strips progress bars and repetitive noise from `git`, test, build, and install commands while saving full logs locally.
- Unchanged-file duplicate-read protection, edit-fail loop notes, internal-URL SSRF blocking, log secret masking, and one-click panel cleanup.

</details>

---

## Using with Other AI Tools (CLI)

`node bin/agy-dart.mjs` installs for Antigravity by default and can also target other coding tools (saving a restore record in `~/.agy-dart/` so uninstalling cleanly puts your original config back):

```bash
node bin/agy-dart.mjs install                        # Install for Antigravity (default)
node bin/agy-dart.mjs install --target dsh           # Install for DeepSeek Harness (optional --profile <name> or --mcp-only)
node bin/agy-dart.mjs install --target claude        # Install for Claude Code
node bin/agy-dart.mjs install --target codex         # Install for Codex
```

Handy CLI utilities:

```bash
node bin/agy-dart.mjs dashboard                      # Open the live dashboard standalone in a browser
node bin/agy-dart.mjs audit safety                   # Check recent background quota-burn events
node bin/agy-dart.mjs audit skills                   # Audit startup context usage of installed Skills
node bin/agy-dart.mjs outline <file>                 # Print a file's function/class map with line numbers
node bin/agy-dart.mjs session <id>                   # Inspect one chat's token bill
node bin/agy-dart.mjs compare <before> <after>       # Compare token usage across two chats
```

---

<details>
<summary><strong>Developer Local Checks (for contributors)</strong></summary>

```bash
npm test                                           # Run full test suite
npm run verify:pkg                                 # Verify installer file list
npm run prefix:budget                              # Estimate configured Antigravity startup and full-catalog token usage
npm run brief:check                                # Check that AI_REVIEW_BRIEF.md line/test counts are up to date
node scripts/cache-audit.mjs --workspace . --no-live
node bin/agy-dart.mjs audit skills --workspace .   # Check startup context usage and structure of installed Skills
npm run cache:simulate
```

After adding, removing, or editing modules or tests, keep these three places in sync so local checks stay green:
- **Installer file list** (`scripts/install.mjs`): update `RUNTIME_FILES` (installed by default) or `DEVTOOLS_FILES` (`--with-devtools`) whenever files are added or removed, or `npm run verify:pkg` will fail.
- **Test count check** (`tests/v1.2-hardening.test.mjs`): when the test count changes, update the hardcoded `computeBriefMetrics(ROOT).testCases` number to match `npm test`.
- **Review brief** (`AI_REVIEW_BRIEF.md`): after changing tracked source files or test counts, run `node scripts/gen-review-brief.mjs --write` to refresh the numbers, then verify with `npm run brief:check`.

</details>

---

## Credits & License

[MIT License](LICENSE). Incorporates and adapts MIT-licensed code from [INK-Q/agy-fast](https://github.com/INK-Q/agy-fast) and [Domush/antigravity-plugin-context-mode](https://github.com/Domush/antigravity-plugin-context-mode); full third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## Star History

<a href="https://www.star-history.com/?repos=zou172866%2FAntigravity-agy-dart&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/image?repos=zou172866/antigravity-agy-dart&type=date&theme=dark&legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/image?repos=zou172866/antigravity-agy-dart&type=date&legend=top-left" />
    <img alt="Star History Chart" src="https://api.star-history.com/image?repos=zou172866/antigravity-agy-dart&type=date&legend=top-left" />
  </picture>
</a>
