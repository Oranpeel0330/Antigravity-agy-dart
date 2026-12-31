## agy-dart v2.0.4

### 本次更新了什么

- 核心代码大幅瘦身提纯：清理了看门狗、灵动岛客户端、索引快照、全文检索、命令过滤规则与通信帧解析中的低频冗余判断和开发期过渡兼容代码，在完整保留所有安全边界、功能行为和公开协议的前提下，让运行路径更简洁稳定。
- 敏感文件防护默认拦截更干脆：保留常见命令外壳的正常识别，对于难以静默核验的非常规嵌套或特殊编码外壳命令，在开启敏感文件防护时统一直接拦截或要求二次确认，同时常规安全命令继续保持零数据库快速放行。
- 绝对路径校验命令精准隔离：补齐对带完整安装路径的测试和构建命令的识别，多目录连续执行测试时，单个目录的失败记录不会被另一目录的通过结果误清。

### 怎么更新

升级前请先备份插件目录和 `~/.agy-dart`，再退出宿主。

**一步安装或从 Go v2.0.1 – v2.0.3 更新**　下方命令会下载当前系统对应版本、按 `SHA256SUMS.txt` 校验并替换全局插件，同时自动保留你本地的 `*.local.md` 规则（并可能同步到已有的 GEMINI_HOME 和 T3 配置）。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.4/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.4/install.sh | sh
```

**先在单个项目试用**　从 [v2.0.4 下载页](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v2.0.4) 选择适配系统和架构的文件，用 `SHA256SUMS.txt` 核对校验值（macOS 和 Linux 先执行 `chmod +x`），在项目目录运行 `install --project`。试用结束可运行 `uninstall --project`。

**从 1.x 升级或回退**　v1.14.0+ 标准安装仍可通过 1.x 面板自动经由 v1.22.18 迁移到 Go v2.0.1，也可直接运行上方命令一步升级到 v2.0.4。需要回到 1.x 时，先关闭自动安装、卸载 Go 版，再重新安装 [v1.22.17](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17)。

### English Summary

Go v2.0.4 is the latest stable release for Windows, macOS, and Linux (x64 / ARM64). Back up your plugin directory and `~/.agy-dart`, quit Antigravity, and run the one-line installer above (or download a prebuilt binary from the release page and verify `SHA256SUMS.txt`). Your local `*.local.md` rules are preserved.

- **Core codebase slimdown**: Removed dead, development-only, and speculative low-frequency branches across watchdog/keepalive, updater, Dynamic Island client, index snapshots, FTS search, filter rule resolution, and MCP framing while keeping all security guards and public contracts intact.
- **Cleaner fail-closed sensitive-file guard**: Standard shell wrappers remain transparently inspected on the zero-SQLite fast path, while exotic uninspectable wrapper constructs and deep wrapper chains fail closed under `deny`/`warn`.
- **Absolute-path verification command isolation**: Verification command detection now strips leading executable paths so multi-directory compound runs keep each directory's failure isolated.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

- **10 项低频极端边界剪枝与简化 (`29b942a`，净减 3,307 行)**：
  - `internal/keepalive`、`internal/watchdog`：移除已失活的 `shortCliffCache.blocked` / `PauseShortCliff` / `alertOnly` 双轨缓存及 CAS 递归重试，保留 `postCompact` 持久化与同 tick 缓存上限。
  - `internal/update/coordinator.go`：移除未使用的多文件解压死路径 `applyArchiveFiles` / `WithInstallDir`，统一非单文件归档返回 `ErrNonSingleBinaryRelease`。
  - `internal/islandwin`：移除老 Node 版三接口拼装回退及 `PromptStatusLegacyCompat`，保留 `/api/island-stream` 不可用时回退轮询 `/api/island-state`。
  - `internal/index`：移除开发期 `AGYFST02`/`AGYFST03` 快照编解码，仅保留正式 `AGYFST04`。
  - `internal/store`、`internal/checkid`：移除 `fts_seam.go` 的 17 次 SHA-256 跨分片拼接扫描（保留 `wordSafeCut`）；合并重复的 Dart/Flutter 检查身份解析至 `internal/checkid`，并在 `IsRealVerifyCommand` 规范化可执行文件前导路径（补充双目录绝对路径 Flutter 回归单测）。
  - `internal/filters/filters.go`：抽离 `visitCustomRuleLayers` 消除 Built-in → Project → Global 三处重复遍历。
  - `internal/hooks/pre_tool_use.go`：精简 PR #23 的 GNU `env -S` / ANSI-C `$'...'` / 512 步 / BFS 兜底解析为常规外壳剥离（16 步上限）+ 未核验外壳统一 fail-closed。
  - `internal/mcp/framing.go`：基于 64 KiB 读缓冲大于 16 KiB 头部上限的保证，移除跨块前缀拼接状态机，完整保留 16 KiB/16 MiB 上限、畸形 `Content-Length` 致命断开与超大 NDJSON 排空。
- **验证与产物**：
  - 全仓 44 个 Go 包 `go test -count=1 ./...`、`gofmt`、`go vet`、`CGO_ENABLED=0 go build`、`audit prefix-budget` / `audit cache` 与跨模型只读终审全部通过；发布前核对 GitHub Actions 全 7 项任务全绿并逐字节比对 6 平台二进制 `SHA256SUMS.txt`。

</details>
