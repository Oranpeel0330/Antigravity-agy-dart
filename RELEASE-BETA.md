## agy-dart v2.0.0-beta.6

### 本次更新了什么

- 统一钩子、侧栏快照与缓存诊断的上下文窗口大小与水位阈值判定，并为提示词缓存引入基于实测命中与失效间隔的经验 TTL 校准，减少长窗口误报和过早续温。
- 侧栏上下文面板完整对齐旧版 v1.22.17 视觉风格：宿主模式下收紧为双行紧凑顶栏与单行胶囊导航，恢复 4px 微圆角状态标签、两行紧凑后台安检条、精简节省率卡片及马卡龙 / 樱花粉雪 / 零号机 / 糖果弹窗 / 无主之地等 8 套主题精修。
- 修正上下文水位徽章按后端状态直显（不再用固定比例推算错误阈值数字），模型标签改为按当前活跃对话精确匹配，缺失时自动隐藏。
- 修正顶栏与小窗额度进度条绘制与告警分级：恢复块级填充、缺失单窗口显示 0%（不再误画满格）、告警阈值统一为 ≤5% 告急 / ≤20% 偏低，并避免悬浮小窗重复显示顶栏额度。
- 修正折叠面板与安检卡头在糖果弹窗、无主之地主题下的裁切问题，并将防卡死卡顿进度条恢复为红色警示态。

### 怎么更新

这是自愿试用版。使用下方安装命令前，请确认 [Beta.6 预发布页](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v2.0.0-beta.6) 已提供对应系统的安装包。继续使用 [v1.22.17 正式版](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17) 的用户无需操作，自动更新不会切到 Beta。

**建议先在测试项目试用。** 下载对应系统的 `agy-dart-系统-架构` 文件，用 `SHA256SUMS.txt` 核对 SHA-256。Windows 文件带 `.exe`，macOS 和 Linux 请先用 `chmod +x` 添加执行权限。在项目目录运行所下载的程序并传入 `install --project`，试用结束运行 `uninstall --project`。如果宿主优先加载全局同名插件，请核对实际加载版本。

**以下命令会全局安装，替换本机同名插件，并可能同步到已有的 GEMINI_HOME 和 T3 配置。** 请先退出使用该插件的应用，备份插件目录和 `~/.agy-dart`。安装器保留本地 `*.local.md` 规则。Beta 不自动升级，卸载后需重新安装正式版才能切回。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.6/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.6/install.sh | sh
```

### English Summary

- Unified context window, watermark threshold, and empirical prompt-cache TTL calibration across hooks, watchdog planning, and sidecar diagnostics.
- Aligned the Go sidecar dashboard 1:1 with the v1.22.17 visual layout and all 8 palettes, including a compact two-row hosted topbar, single-line section jump capsule, two-row safety audit strip, and streamlined savings card.
- Fixed watermark badges to render backend status directly without fabricated threshold numbers, matched model badges strictly to the active conversation, and aligned quota progress bar rendering and alert thresholds (<=5% critical, <=20% warn) without duplicating topbar quota in popout mode.
- This preview is opt-in. Stable users stay on v1.22.17.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

本次覆盖 Go 侧统一上下文策略、经验 TTL 校准与前端侧栏视觉回归：
- 后端新增 `ResolveContextPolicy` 与 `EstimateCalibratedTTL` 及对应单元测试（`internal/hooks/context_policy_test.go`、`internal/sidecar/island_context_policy_test.go`、`internal/store/ttl_calibration_test.go`、`internal/transcript/ttl_calibration_test.go`、`internal/watchdog/ttl_policy_test.go`）。
- 前端 `bun run verify`（`tsc --noEmit`、架构安全/CSS 层叠审计、依赖许可审计、`vitest run` 55/55 用例、产物构建）与跨平台 CI 验证（Ubuntu / Windows / macOS Go 测试与 6 平台构建校验）覆盖全部改动；Windows 实机 `460px` 窄侧栏与 `820px` 宽屏及 Macaron / Candy / Kairos 主题已完成无裁切、无溢出与开源字体合规核验。
- 预发布包采用内置纯 Go Hook，正式版 `latest.json` 与自动更新通道保持在 `v1.22.17` 不受影响。

</details>
