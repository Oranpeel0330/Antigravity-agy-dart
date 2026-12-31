## agy-dart v2.0.5

### 本次更新了什么

- 下线超早期历史兼容包袱：移除了仅服务于早于 v1.22.4 旧数据库的“从历史对话尾部反推补写测试失败记录”逻辑，让会话交接、检查点存储和收尾钩子更轻量、更易维护。
- Go v2 现役体验与数据安全不变：现役会话的命令校验追踪、多目录测试失败隔离、对话结束后的记忆沉淀，以及面对缺字段旧检查点记录时“宁可保留、绝不误清”的安全守则均完整保留。
- 延续 v2.0.4 全模块瘦身：在 v2.0.4 的核心剪枝基础上进一步精简 1,525 行历史兼容代码，日常安装、切换与升级路径保持完全一致。

### 怎么更新

升级前请先备份插件目录和 `~/.agy-dart`，再退出宿主。

**一步安装或从 Go v2.0.1 – v2.0.4 更新**　下方命令会下载当前系统对应版本、按 `SHA256SUMS.txt` 校验并替换全局插件，同时自动保留你本地的 `*.local.md` 规则（并可能同步到已有的 GEMINI_HOME 和 T3 配置）。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.5/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.5/install.sh | sh
```

**先在单个项目试用**　从 [v2.0.5 下载页](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v2.0.5) 选择适配系统和架构的文件，用 `SHA256SUMS.txt` 核对校验值（macOS 和 Linux 先执行 `chmod +x`），在项目目录运行 `install --project`。试用结束可运行 `uninstall --project`。

**从 1.x 升级或回退**　v1.14.0+ 标准安装仍可通过 1.x 面板自动经由 v1.22.18 迁移到 Go v2.0.1，也可直接运行上方命令一步升级到 v2.0.5。需要回到 1.x 时，先关闭自动安装、卸载 Go 版，再重新安装 [v1.22.17](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17)。

### English Summary

Go v2.0.5 is the latest stable release for Windows, macOS, and Linux (x64 / ARM64). Back up your plugin directory and `~/.agy-dart`, quit Antigravity, and run the one-line installer above (or download a prebuilt binary from the release page and verify `SHA256SUMS.txt`). Your local `*.local.md` rules are preserved.

- **Retired pre-v1.22.4 legacy recovery code**: Removed the historical transcript-tail check-evidence restoration path that only existed to bridge SQLite rows created prior to v1.22.4.
- **Unchanged v2 runtime & safety invariants**: Active Go v2 verification check tracking, multi-directory failure isolation, Stop memory distillation, and fail-safe non-clearing of incomplete legacy rows remain intact.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

- **移除 `< v1.22.4` 历史对话尾部反推兼容 (`2f0280e`，净减 1,525 行)**：
  - `internal/handoff`：删除 `session_recovery_part2.go` 与 `v1_22_parity_gaps_test.go`，移除 `LegacyCheckEvidence` 类型及 650+ 行 transcript 尾部事件解析逻辑；保留并复用 `normalizeRecoverableCheckIdentity` 供现役验证收口使用。
  - `internal/store`：移除 `checkpoints_part2.go` 中的 `RestoreLegacyCheckpoint` 及对应单测；保留 `SaveSessionCheckpoint` 对缺结构化字段旧检查点行不误清空的 fail-safe 保护。
  - `internal/hooks/stop.go`：移除 Stop 钩子中的 legacy 尾部反推调用分支，完整保留 Stop 记忆蒸馏与现役 `session_checkpoints` 读写路径。
- **验证与产物**：
  - 全仓 44 个 Go 包 `go test -count=1 ./...`、`gofmt`、`go vet`、`desktope2e --check-features`、`dsh/plugin.test.mjs`、`audit prefix-budget` / `audit cache` 与跨模型只读终审全部通过；发布前核对 GitHub Actions 全 7 项任务全绿并逐字节比对 `go1.27.1` 与 CI 产出的 6 平台 `SHA256SUMS.txt`。

</details>
