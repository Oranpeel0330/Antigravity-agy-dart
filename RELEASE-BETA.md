## agy-dart v2.0.0-beta.3

### 本次更新了什么

- 修复反重力桌面版查询会话元数据时返回 HTTP 500 的问题。面板和桌面版 SDK 都能读到会话所属的项目。
- 手动和自动保活都会重新核对会话状态。已知会话正在运行、取消中、已终止、已归档或属于子智能体时，Dart 不发送保活消息。查询临时失败且本机也无法确认主会话身份时，Dart 暂缓发送。
- 交接简报仍只展示部分限制。需要核对更多限制时，请用 `ctx_resume` 返回的引用在 `ctx_search` 逐页查看。涉及写入权限和具体操作细节时，请核对原始指令。

### 怎么更新

这是自愿试用版。继续使用 [v1.22.17 正式版](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17) 的用户无需操作，自动更新不会切到 Beta。

**建议先在测试项目试用。** 下载对应系统的 `agy-dart-系统-架构` 文件，用 `SHA256SUMS.txt` 核对 SHA-256。Windows 文件带 `.exe`，macOS 和 Linux 请先用 `chmod +x` 添加执行权限。在项目目录运行所下载的程序并传入 `install --project`，试用结束运行 `uninstall --project`。如果宿主优先加载全局同名插件，请核对实际加载版本。

**以下命令会全局安装，替换本机同名插件，并可能同步到已有的 GEMINI_HOME 和 T3 配置。** 请先退出使用该插件的应用，备份插件目录和 `~/.agy-dart`。安装器保留本地 `*.local.md` 规则。Beta 不自动升级，卸载后需重新安装正式版才能切回。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.3/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.3/install.sh | sh
```

### English Summary

- Fix HTTP 500 errors when Antigravity Desktop looks up conversation metadata. The dashboard and desktop SDK can both read the project ID.
- Recheck the conversation before manual and automatic keepalives. If the lookup fails and local records cannot confirm the primary conversation, Dart defers the message.
- This is an opt-in preview. Stable users stay on v1.22.17. Back up the global plugin and settings before switching.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

桌面服务只监听 IPv4 时，Dart 现在会在同一超时内尝试经过校验的本机回环地址。Dart 同时识别桌面服务和 Agent API 的响应格式，并为原有面板客户端保留顶层字段。

在 Windows 反重力桌面版 2.43.1 上，用包含此修复的候选版交替查询两个测试项目的会话，三次请求均从 HTTP 500 恢复到 200。SDK 返回的会话与项目对应正确，恢复记录和交接正文与升级前一致。

用已有的桌面版测试快照离线回放日常使用及三轮自然压缩后的恢复流程。`ctx_resume` 与 `ctx_search` 分别找回 10、16、17、18 条限制，逐条与 Beta.2 相同。保活测试使用模拟宿主。

旧版 `compare`、`session`、`audit session` 和部分旧记忆命令会给出迁移提示并返回非零退出码。依赖 `ctx_doctor` 旧版 Node 指标的脚本需要核对字段。Windows 原生 C Hook 是可选组件，本次预编译包采用内置 Go Hook。

</details>
