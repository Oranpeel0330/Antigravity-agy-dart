## agy-dart v2.0.0-beta.7

### 本次更新了什么

- 优化 Windows 上访问本机宿主对话元数据接口时的回环拨号：连接 `localhost` 时优先使用已校验的 IPv4 回环地址，并让域名解析与全部回环重试共享同一总超时，减少冷连先撞 IPv6 拒连的情况（延续修复 #53）。
- 修复侧栏报错详情卡片把内部去重键直接展示成检查名的问题，改为展示人类可读的检查名称，悬停可查看脱敏后的命令预览。
- 修复多语句复合检查命令（如带前置临时目录清理的验证脚本）在顶部提示栏误把前置清理语句当成检查名的问题，自动提取唯一真实检查命令并保持后台任务去重稳定。
- 修复窄侧栏下报错详情卡片右上角关闭按钮掉到退出码下方以及长检查名撑破布局的问题，改为单行省略并固定关闭按钮在右上角。

### 怎么更新

这是自愿试用版。使用下方安装命令前，请确认 [Beta.7 预发布页](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v2.0.0-beta.7) 已提供对应系统的安装包。继续使用 [v1.22.17 正式版](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17) 的用户无需操作，自动更新不会切到 Beta。

**建议先在测试项目试用。** 下载对应系统的 `agy-dart-系统-架构` 文件，用 `SHA256SUMS.txt` 核对 SHA-256。Windows 文件带 `.exe`，macOS 和 Linux 请先用 `chmod +x` 添加执行权限。在项目目录运行所下载的程序并传入 `install --project`，试用结束运行 `uninstall --project`。如果宿主优先加载全局同名插件，请核对实际加载版本。

**以下命令会全局安装，替换本机同名插件，并可能同步到已有的 GEMINI_HOME 和 T3 配置。** 请先退出使用该插件的应用，备份插件目录和 `~/.agy-dart`。安装器保留本地 `*.local.md` 规则。Beta 不自动升级，卸载后需重新安装正式版才能切回。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.7/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.7/install.sh | sh
```

### English Summary

- Hardened localhost loopback dialing for desktop conversation metadata: prefer validated IPv4 loopback before IPv6 on `localhost` and enforce one shared dial timeout across DNS resolution and fallback attempts (follow-up to #53).
- Fixed the sidecar error viewer leaking internal deduplication keys as the check title and fixed multi-clause check commands displaying setup/cleanup prefixes instead of the actual verification clause.
- Pinned the error-viewer close button to the top-right on narrow sidebars with clean single-line ellipsis for long check names and file paths.
- This preview is opt-in. Stable users stay on v1.22.17.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

本次覆盖 Go 回环拨号加固、多子句检查展示名提取与前端窄栏错误卡片修复：
- `internal/hostapi/connect.go`：在 `newLoopbackHTTPClient` 的 `DialContext` 入口显式建立 `context.WithTimeout(ctx, timeout)`（修正 `net/http.Transport.getConn` 使用 `context.WithoutCancel(ctx)` 剥离原 deadline 的行为），新增 `orderLoopbackIPs` 按 `ip.IP.String()` 去重并仅对 `localhost` 将已校验的 IPv4 回环排在 IPv6 之前；补充 `TestOrderLoopbackIPs`、`TestLocalhostMetadataIPv6Listener` 与 `TestLoopbackDialContextCanceledNotNonLoopback`。
- `internal/checkid/checkid.go`、`internal/transcript/check_evidence.go`、`internal/transcript/check_status.go`：新增 `SelectDisplayCommand`（先分句再折叠空白，仅在无 `||`、唯一命中真实检查子句且括号平衡时缩短），并在 `settleBgCheck` 中将展示名与 `CheckKey` 身份计算彻底解耦。
- `web/src/dashboard/guidance.ts`、`web/src/dashboard/components/KvCacheBand.tsx`、`web/src/dashboard/styles/components.css`：移除 `inspectedError.checkKey` 渲染、跳过 `run_checks` 自动占位名 `check-N`、拆分独立 `.kv-error-header` 与 `display: block` 单行省略样式并重新构建嵌入产物。
- `internal/hooks/b4_hardening_test.go`：为 `env -S` 测试用例补齐 `filepath.ToSlash`，消除 Windows 临时目录含 `\t` 时的测试误报。
- 验证：`gofmt`、`web/` `bun run verify`（57/57 用例 + archtest）、`CGO_ENABLED=0 go vet ./...`、`CGO_ENABLED=0 go test -count=1 ./...`（38/38 包全绿）、隔离环境离线审计（`prefix-budget`/`cache`/`harness`）与 `460px` 窄侧栏真实浏览器截图验证全部通过；正式版 `latest.json` 保持在 `v1.22.17` 不受影响。

</details>
