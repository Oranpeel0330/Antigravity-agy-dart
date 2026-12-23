<div align="center">

**English** · [简体中文](#简体中文)

# GTP-dart — Standalone Plugin for OpenAI Codex

**Zero-dependency local log indexing, thread-scoped `/compact` checkpoints, and read-only session telemetry for OpenAI Codex**

[![Codex CLI 0.177.1 Verified](https://img.shields.io/badge/Codex_CLI-0.177.1_verified-10b981.svg)](#local-verification)
[![Node.js 22.16+ / 24+](https://img.shields.io/badge/Node.js-22.16%2B_(22.x)_or_24%2B-38bdf8.svg)](#quick-start)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0_npm_packages-6366f1.svg)](#architecture--security-boundaries)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](../LICENSE)

**[Download GTP-dart 0.1.0 with Classic Windows Island (ZIP, ~81 KiB)](https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/main/gtp-dart/GTP-dart-0.1.0-classic-island.zip)** · [SHA-256](GTP-dart-0.1.0-classic-island.zip.sha256) · [Base Package (ZIP)](GTP-dart-0.1.0.zip)

</div>

---

## Why GTP-dart for Codex?

Long Codex sessions degrade when multi-thousand-line test failures flood the context window or when repeated `/compact` runs drop prior constraints and unresolved errors. **GTP-dart** (`gtp-dart@gtp-dart-local`) is a self-contained, zero-dependency Codex plugin that runs locally via Node.js built-in SQLite FTS5 (`node:sqlite`) — no external npm packages, no shared runtime required, and no cloud uploads.

- **Bounded local log & doc archive**: Captures up to `32 MiB` of test/command output locally (with automatic secret redaction and crash-recovery snapshots), returning concise failure summaries and capping MCP responses at `16 KiB` so raw noise stays out of Codex context.
- **Thread-scoped `/compact` checkpoints**: Stores project checkpoints tied to Codex thread metadata (`CODEX_THREAD_ID`) with explicit cross-session handoff via `ctx_resume`, plus an opt-in `SessionStart` compaction reminder hook reviewed through Codex `/hooks`.
- **Optional read-only Windows Dynamic Island & right sidebar**: Parses local `CODEX_HOME/sessions` records locally without injecting code into Codex or ChatGPT Desktop — showing context fill, single-turn & cumulative prompt-cache hit rates, 5-hour/weekly quota windows, status borders, and one-click factual handoff briefs / `/compact` prompts.

> Looking for the full Google Antigravity plugin? See the [main `agy-dart` README](../README.md). GTP-dart installs independently with its own MCP server (`gtp_dart`) and data directory (`~/.gtp-dart/`).

---

## Quick Start

Requires **Node.js 22.16+ (22.x) or 24+** and a Codex CLI supporting `codex plugin` (verified on Windows, Node `24.22.2`, **Codex CLI `0.177.1`**).

1. Confirm prerequisites: `node -v` and `codex plugin --help`.
2. Download [**`GTP-dart-0.1.0-classic-island.zip`**](https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/main/gtp-dart/GTP-dart-0.1.0-classic-island.zip) (verify its [SHA-256](#sha-256) below) and extract it to a permanent folder, preserving the hidden `.agents` directory.
3. Open a terminal inside the extracted **GTP-dart** folder (containing `package.json` and `plugins/`) and install:

   ```sh
   npm run install:codex
   ```

4. Start a new local Codex chat and ask GTP-dart to list archived sources or save a checkpoint. For optional post-compaction reminders, review and trust the hook in Codex Settings → Hooks or `/hooks`.

Keep the extracted folder in place as the local marketplace source. To uninstall, run `npm run uninstall:codex` in the same folder (local archives and checkpoints in `~/.gtp-dart/` are preserved).

---

## MCP Tools (`gtp_dart`)

| Tool | Purpose |
| :--- | :--- |
| `ctx_list` | Inspect bound project path, file-access grant status, and recent local archives |
| `ctx_index` | Index a project UTF-8 doc or log file (up to 4 MiB) into SQLite FTS5 trigram and return a summary |
| `ctx_search` | Literal / FTS5 search returning source IDs, line numbers, and redacted excerpts |
| `ctx_read` | Paginated line-range reader for archived outputs and long lines |
| `ctx_checkpoint` | Save a structured project progress note scoped to the active Codex thread |
| `ctx_resume` | Restore the current thread's latest checkpoint (or pass an explicit ID for cross-chat handoff) |
| `read_slices` | Read up to 12 bounded line slices (max 200 lines each) directly without indexing |

## Architecture & Security Boundaries

- **No arbitrary command execution over MCP**: Log capture (`gtp-dart run -- <program> <args...>`) lives strictly in the explicit local CLI; the MCP stdio server (`server/discover` + `initialize`) exposes no shell execution entrypoint.
- **Explicit per-project file opt-in**: Only `ctx_index` and `read_slices` read project files, and only after you explicitly opt in per repository via `node plugins/gtp-dart/cli.mjs link` (revoke anytime with `unlink`). Rejects absolute paths, path traversal, symlinks, common credential files, and binaries.
- **SHA-256 verified local install**: `npm run install:codex` records an install manifest (`gtp-dart-0.1.0.sha256.json`) and rolls back in reverse order on failure.

## Optional Windows Dynamic Island & Status Border

On Windows 10/11 (with built-in Windows PowerShell 5.1, .NET Framework 4.8, and Node.js 22.16+/24+), double-click **`Start-Island.cmd`** or run `npm run island` in the extracted folder, keep the terminal open, and switch back to Codex or ChatGPT Desktop.

- **Read-only local telemetry**: Tails recent `CODEX_HOME/sessions` records locally while running; never uploads conversation data, injects code, or triggers model requests.
- **Multi-window session pinning**: Follows the most recently active local Codex session by default, or lets you pin a specific session per window (by project folder + last 6 session ID chars).
- **Controls**: Hover to expand (pin to stay open), switch 8 palettes × Light/Dark, toggle click-through status borders (blue = running, orange = awaiting approval, green = done, red = error, purple = stopped), and copy factual handoff briefs (up to 5,800 UTF-8 bytes) or `/compact` prompts on demand.
- Upgrading from the base `0.1.0` ZIP: extract the classic-island ZIP into a separate directory, close the previous island, and launch the new one (no need to re-register the plugin).

## Local Verification

The extracted archive includes the full source, test suite (9 test files), and end-to-end Codex CLI audits:

```powershell
npm test                  # Unit & integration tests (store, FTS5, checkpoints, island sessions & handoff)
npm run check             # Static package & manifest integrity checks
npm run verify:codex      # Installs into an isolated temp CODEX_HOME, verifies real Codex plugin/MCP/skill/hook discovery, then cleans up
node qa/island-audit.mjs  # Dual-session simulated Codex CLI audit for telemetry, checkpoints, and copy actions
```

---

## 简体中文

**[下载 GTP-dart 0.1.0 经典灵动岛版（ZIP，约 81 KiB）](https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/main/gtp-dart/GTP-dart-0.1.0-classic-island.zip)** · [SHA-256](GTP-dart-0.1.0-classic-island.zip.sha256)

在本地 Codex 中查看测试失败摘要、按关键词和行号回查日志、分线程保存任务进度。安装包包含源码、测试和 MIT 许可证，无需克隆整个仓库。

**使用 Antigravity 的用户**可继续按 [agy-dart 原安装说明](../README.zh-CN.md#怎么安装) 操作。GTP-dart 独立安装，使用 `gtp_dart` 服务和 `~/.gtp-dart/` 数据目录。原有的 `agy-dart --target codex` 安装方式仍保留，使用这个独立包无需先运行它。

### Windows 灵动岛与状态边框

解压 **`GTP-dart-0.1.0-classic-island.zip`**，双击 `GTP-dart\Start-Island.cmd` 或在解压后的 GTP-dart 目录运行 `npm run island`。保持启动终端打开，切回 Codex 或 ChatGPT 桌面窗口。需要 Windows 10/11、Windows PowerShell 5.1、.NET Framework 4.8 和下方列出的 Node.js 版本。

**已经装过 GTP-dart 0.1.0？** 保留原安装目录，把新版解压到另一个目录，退出旧灵动岛后启动新版即可。插件核心不变，无需重新注册插件。之前的 [基础包](GTP-dart-0.1.0.zip) 和 [校验文件](GTP-dart-0.1.0.zip.sha256) 仍可下载。

- 悬停展开，移开收起。点图钉保持展开，可切换八套配色和明暗模式，或关闭状态边框。点右上角 × 退出。
- 默认跟随本机最近活动的 Codex 主会话。多窗口时，根据项目名和会话 ID 末六位选择并固定各自的会话。
- 胶囊显示上下文估算与本轮耗时。展开后可查看上次输入缓存命中率，以及本地记录提供的有效剩余额度。耗时不代表缓存 TTL。

灵动岛仅在手动启动后只读解析本地 Codex 会话记录，不上传对话内容。普通 ChatGPT 聊天没有对应的 Codex 监控数据，窗口中仍可能显示最近的 Codex 会话。

### 安装 Codex 插件

需要 Node.js 22.16+（22.x）或 24+，以及支持 `codex plugin` 的 Codex CLI。可先运行 `node -v` 和 `codex plugin --help` 检查。

1. 下载上方经典灵动岛版 ZIP 并解压到长期保留的目录，保留隐藏目录 `.agents`。
2. 在解压出的 **GTP-dart** 文件夹中打开终端。确认其中有 `package.json` 和 `plugins`，然后运行以下命令。

   ```sh
   npm run install:codex
   ```

3. 在 Codex 新开本地对话，试试「用 GTP-dart 查看当前项目的归档列表」。需要压缩后提醒时，在 Codex 的 Hooks 设置或 `/hooks` 中审核对应钩子。

安装命令会注册一个本地 Codex 插件市场。请保留解压目录。要卸载，在同一目录执行 `npm run uninstall:codex`。本地日志和检查点会保留。文件读取授权和使用示例见压缩包内的 README。

---

## SHA-256

```text
2c0b35f018dac2042e51c12a761454cbc19a6033487574f0c7e38427986c044f  GTP-dart-0.1.0-classic-island.zip
```
