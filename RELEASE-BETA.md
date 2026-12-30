## agy-dart v2.0.3

### 本次更新了什么

- 灵动岛切窗与续聊即时跟随：修复在多个 Antigravity 窗口或对话之间切换时，灵动岛标题、进度与状态卡在旧对话或延迟数秒才切过来的问题；现在在任意窗口发出新提问时，灵动岛会立刻跟进当前会话。
- 自动续温与后台唤醒不再抢占焦点：自动续温（Keepalive）发出的保活请求和后台任务自动唤醒，不再被误记成你的主动发言，也不会再把后台闲置对话强行拉回灵动岛前台。
- 屏蔽侧边提问气泡干扰：自动识别并排除 Antigravity 对话附带的侧边提问（Side Question）子会话，避免没有标题的临时提问气泡顶替主对话。

### 怎么更新

升级前请先备份插件目录和 `~/.agy-dart`，再退出宿主。

**一步安装或从 Go v2.0.1 / v2.0.2 更新**　下方命令会下载当前系统对应版本、按 `SHA256SUMS.txt` 校验并替换全局插件，同时自动保留你本地的 `*.local.md` 规则（并可能同步到已有的 GEMINI_HOME 和 T3 配置）。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.3/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.3/install.sh | sh
```

**先在单个项目试用**　从 [v2.0.3 下载页](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v2.0.3) 选择适配系统和架构的文件，用 `SHA256SUMS.txt` 核对校验值（macOS 和 Linux 先执行 `chmod +x`），在项目目录运行 `install --project`。试用结束可运行 `uninstall --project`。

**从 1.x 升级或回退**　v1.14.0+ 标准安装仍可通过 1.x 面板自动经由 v1.22.18 迁移到 Go v2.0.1，也可直接运行上方命令一步升级到 v2.0.3。需要回到 1.x 时，先关闭自动安装、卸载 Go 版，再重新安装 [v1.22.17](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17)。

### English Summary

Go v2.0.3 is the latest stable release for Windows, macOS, and Linux (x64 / ARM64). Back up your plugin directory and `~/.agy-dart`, quit Antigravity, and run the one-line installer above (or download a prebuilt binary from the release page and verify `SHA256SUMS.txt`). Your local `*.local.md` rules are preserved.

- **Instant Dynamic Island follow on window & chat switches**: Genuine follow-up turns now refresh the active primary session immediately instead of waiting for background polling, keeping the island title, context gauge, and status synced to the window you are actively using.
- **Keepalives & background wakeups no longer hijack focus**: Automatic TTL keepalive pings (including wrapped system notifications) and background continuations are marked as synthetic turns and no longer overwrite the last user-turn timestamp.
- **Side-question bubble isolation**: Antigravity side-question cascades recorded in annotation metadata are excluded from active view selection and Dynamic Island focus resolution.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

- **灵动岛焦点与合成轮次隔离 (`2854eb2`)**：
  - `internal/lease/lease.go`：将租约的 `StartedTs` 与 `LastUserTurnTs` / `LastTurnSynthetic` 解耦，仅真实用户轮次刷新 `LastUserTurnTs`，并导出 `SameUserInput` 供钩子判定是否为新提问。
  - `internal/transcript/tail.go`：补齐 `<SYSTEM_MESSAGE>` 信封剥离与单遍 `ClassifyTrailingTurn`，统一识别被宿主封装的 TTL 续温消息与后台续跑轮次。
  - `internal/watchdog/monitor.go`、`internal/store/metakeys.go`、`internal/store/maintenance.go`：在自动续温 `Host.Send` 前以单事务写入短时标记 `KeyKeepaliveSentTs`（`cache:ttl_keepalive_sent_ts:<convId>`），发送失败即时清理并纳入 `PurgeAll` / `PurgeStale` 回收范围。
  - `internal/hooks/pre_invocation.go`：单事务原子消费续温标记并综合判定合成轮次（屏蔽 `/compact` 误判与压缩后锚点误触发），并在真实主会话追问时即时刷新 `KeyLastPrimaryTurn`（保留既有 `Worktree`）。
  - `internal/hostapi/summaries.go`、`internal/sidecar/island_follow.go`：从 `.pbtxt` 注解元数据提取顶层 `side_question_cascade_ids`，在视图选择与灵动岛焦点仲裁中排除侧边提问子会话。
- **验证与产物**：
  - 覆盖 6 组定向回归单测（`internal/lease`、`internal/transcript`、`internal/watchdog`、`internal/hooks`、`internal/sidecar`）；纯 Go（`CGO_ENABLED=0`）、MIT 净室实现；发布前核对 `gofmt`、`go vet`、跨平台 `go test`、`desktope2e --check-features` 以及 GitHub Actions 全 7 项任务全绿，并逐字节比对本地与 CI 生成的 6 平台二进制 `SHA256SUMS.txt`（Windows / macOS / Linux × amd64 / arm64）。

</details>
