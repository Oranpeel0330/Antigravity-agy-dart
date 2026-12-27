## agy-dart v2.0.0-beta.1

### 本次更新了什么

- Go 版把插件打包成一个可执行文件。Windows、macOS、Linux 各提供 x64 和 ARM64 两种下载，预编译版无需安装 Go 或 Node.js。
- 多个工具同时修改文件时，恢复记录会保留各自的改动。只重试一项检查时，其他仍未解决的错误会继续显示。
- 压缩后可回查被折叠的指令和待办。待办更新失败时保留上一次成功的记录。
- 侧边栏清理前会确认作用范围。过滤、去重和读取限制可保存并在下一次运行时生效。

### 怎么更新

这是自愿试用版。继续使用 [v1.22.17 正式版](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17) 的用户无需操作，自动更新不会切到 Beta。

**建议先在测试项目试用。** 下载对应系统的 `agy-dart-系统-架构` 文件，用 `SHA256SUMS.txt` 核对 SHA-256。Windows 文件带 `.exe`，macOS 和 Linux 请先用 `chmod +x` 添加执行权限。在项目目录运行所下载的程序并传入 `install --project`，试用结束运行 `uninstall --project`。如果宿主优先加载全局同名插件，请核对实际加载版本。

**以下命令会全局安装，替换本机同名插件，并可能同步到已有的 GEMINI_HOME 和 T3 配置。** 请先退出使用该插件的应用，备份插件目录和 `~/.agy-dart`。安装器保留本地 `*.local.md` 规则。Beta 不自动升级，卸载后需重新安装正式版才能切回。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.1/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.1/install.sh | sh
```

### English Summary

- Opt-in Go preview for Windows, Linux and macOS on x64 and ARM64. The v1 stable channel stays on v1.22.17.
- Concurrent edits, pending failures and task updates survive recovery more reliably. Test with `install --project` first.
- Global installation replaces v1 on your machine. Back up your configuration, quit the host, and reinstall stable after uninstalling the beta to roll back.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

六个平台文件使用 `CGO_ENABLED=0` 构建。CI 覆盖三种系统的原生安装和卸载、Linux 和 macOS 竞态检测、Windows Hook、灵动岛及前端构建。ARM64 产物经过交叉编译。压缩恢复使用合成会话验证，未使用真实账号测试自然压缩。

旧版 `compare`、`session`、`audit session` 和部分旧记忆命令会给出迁移提示并返回非零退出码。依赖 `ctx_doctor` 旧版 Node 指标的脚本需要核对字段。Windows 原生 C Hook 是可选组件，本次预编译包采用内置 Go Hook。

</details>
