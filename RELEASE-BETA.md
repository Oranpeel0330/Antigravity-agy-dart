## agy-dart v2.0.2

### 本次更新了什么

- 大批量报错自动按规则分组：当 TypeScript、ESLint、Ruff、Rust 或 Go 编译与检查失败并刷屏时，相同错误会自动合并计数，保留首条完整错误与代表位置，既不丢关键线索又能大幅压缩篇幅；小输出保持原样。
- 终端过滤规则节省与回查率账单：新增 `agy-dart audit cli` 命令，并在侧边栏节省账单的折叠区域按规则展示拦截节省量与显式回查率，帮你一眼看清哪些过滤规则真正省流量、哪些可能压得过重。
- 只读离线终端日志机会扫描：新增 `agy-dart audit cli --discover` 与 `--suggest-filters`，可只读扫描本机历史会话日志，找出尚未被过滤覆盖的高噪命令并给出规则草稿建议，零写盘、不改动本地数据库。
- Windows 进程与管道加固：修复 Windows PowerShell 管道收尾及进程处理问题，并补强只读审计对老版本数据库的零写入保护与面板清理后的数据刷新。

### 怎么更新

升级前请先备份插件目录和 `~/.agy-dart`，再退出宿主。

**一步安装或从 Go v2.0.1 更新**　下方命令会下载当前系统对应版本、按 `SHA256SUMS.txt` 校验并替换全局插件，同时自动保留你本地的 `*.local.md` 规则（并可能同步到已有的 GEMINI_HOME 和 T3 配置）。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.2/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.2/install.sh | sh
```

**先在单个项目试用**　从 [v2.0.2 下载页](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v2.0.2) 选择适配系统和架构的文件，用 `SHA256SUMS.txt` 核对校验值（macOS 和 Linux 先执行 `chmod +x`），在项目目录运行 `install --project`。试用结束可运行 `uninstall --project`。

**从 1.x 升级或回退**　v1.14.0+ 标准安装仍可通过 1.x 面板自动经由 v1.22.18 迁移到 Go v2.0.1，也可直接运行上方命令一步升级到 v2.0.2。需要回到 1.x 时，先关闭自动安装、卸载 Go 版，再重新安装 [v1.22.17](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17)。

### English Summary

Go v2.0.2 is the latest stable release for Windows, macOS, and Linux (x64 / ARM64). Back up your plugin directory and `~/.agy-dart`, quit Antigravity, and run the one-line installer above (or download a prebuilt binary from the release page and verify `SHA256SUMS.txt`). Your local `*.local.md` rules are preserved.

- **Structured diagnostic grouping**: Large failing outputs from TypeScript, ESLint, Ruff, Rust, and Go automatically group identical diagnostics while preserving the first full error, representative locations, and critical crash/timeout lines; small outputs stay untouched.
- **Rule-level CLI savings & recall ledger**: Run `agy-dart audit cli` or open the expandable CLI filter ledger in the dashboard to inspect per-rule token savings alongside explicit FTS5 recall rates—with zero database schema migration.
- **Read-only offline discovery**: Run `agy-dart audit cli --discover` and `--suggest-filters` to scan local session transcripts for high-noise unfiltered commands and draft filter candidates without writing to disk.
- **Reliability fixes**: Hardened Windows PowerShell process/pipe handling, enforced zero-write read-only DB opening for `audit cli`, and fixed dashboard CLI-stats refresh after cache purge.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

- **P0 + P1 (`224cba3`)**：
  - `internal/filters/diag_group.go`：公共结构化报错分组引擎，接入 `cli-filter`、`fasttools/run_checks`、`fasttools/apply_edits(verify)` 与 `check_format.go`，严格按规范化错误签名聚合（保留完整 TypeScript/Go 嵌套原因链与 Rust 多行 `= note: expected/found` 块，避免不同错误误合并），完整保留首错、代表位置、TAP 跳过/待办/`Bail out!` 指令与崩溃/超时提示并严守 `<= 8.8 KB` 预算。
  - 零数据库迁移回查归因：复用既有 `events.source_id`（`schema_version = 3`、`user_version = 156` 不变），在 `internal/contexttools/index_search.go` 仅对显式 `sourceId` 且成功命中（`found == true`）且满足写权限的回查记录事件，绝不存储搜索词或正文；`internal/store/cli_stats.go` 按唯一来源口径计算规则级回查率，并透出至 `agy-dart audit cli`、Sidecar `/api/cli-stats` 与 `SavingsBand` 按需折叠账单。
  - `store.OpenReadOnly` 确保 `agy-dart audit cli` 在空目录或旧版数据库上严格零写入；`agy-dart benchmark cli` 与 CLI 规则级统计全链路就绪；Turn-0 常驻前缀 0 增长（`withinBudget: true`, `totalTokens: 1788`）。
- **P2 (`7a260d6`)**：
  - `internal/devtools/cli_discover.go`：只读离线解析会话 JSONL（支持 `agy` 与 `claude` 轨迹、`callId` 配对与冲突去重、截断/溢出检测），输出 Top 未过滤高噪命令与候选过滤规则草稿。
- **Windows 管道加固 (`77a371b`)**：强化 Windows PowerShell 进程与管道收尾稳定性。
- **验证与产物**：
  - 纯 Go（`CGO_ENABLED=0`）、MIT 净室实现；发布前核对 `gofmt`、`go vet`、跨平台 `go test`、`web` 侧 `bun run verify`（59/59）、`desktope2e --check-features` 以及 GitHub Actions 全 7 项任务全绿，并逐字节比对本地与 CI 生成的 6 平台二进制 `SHA256SUMS.txt`（Windows / macOS / Linux × amd64 / arm64）。

</details>
