## agy-dart v2.0.0-beta.2

### 本次更新了什么

- 修复反重力桌面版打开 Dart 侧边栏时出现白屏、无法从面板启动灵动岛的问题。在右侧点「＋」→「插件」→「agy-dart Context」，再点面板上的弹窗按钮即可打开灵动岛。
- 修复反重力桌面版的用户限制在日常交接和上下文压缩后消失的问题。比如“禁止修改这个文件”和“禁止推送”现在可以通过 `ctx_resume` 找回。
- 预览省略部分限制时，可沿返回的引用用 `ctx_search` 逐页核对。涉及操作权限时，请同时核对原始要求，尤其是具体追加内容和保留首行等细节。

### 怎么更新

这是自愿试用版。继续使用 [v1.22.17 正式版](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17) 的用户无需操作，自动更新不会切到 Beta。

**建议先在测试项目试用。** 下载对应系统的 `agy-dart-系统-架构` 文件，用 `SHA256SUMS.txt` 核对 SHA-256。Windows 文件带 `.exe`，macOS 和 Linux 请先用 `chmod +x` 添加执行权限。在项目目录运行所下载的程序并传入 `install --project`，试用结束运行 `uninstall --project`。如果宿主优先加载全局同名插件，请核对实际加载版本。

**以下命令会全局安装，替换本机同名插件，并可能同步到已有的 GEMINI_HOME 和 T3 配置。** 请先退出使用该插件的应用，备份插件目录和 `~/.agy-dart`。安装器保留本地 `*.local.md` 规则。Beta 不自动升级，卸载后需重新安装正式版才能切回。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.2/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.2/install.sh | sh
```

### English Summary

- Fix a blank Dart sidebar in Antigravity Desktop and restore the button that opens the floating island.
- Restore explicit Antigravity desktop restrictions in daily handoffs and after compaction. Follow the lookup from `ctx_resume` to review additional constraints with `ctx_search`.
- This is an opt-in preview. Stable users stay on v1.22.17. Back up the global plugin and settings before switching.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

面板改用普通脚本加载，保留原有鉴权。Windows 反重力桌面版 2.43.1 实测中，面板主脚本请求从 HTTP 401 恢复为 200，侧边栏可以刷新，并能从面板打开灵动岛。

桌面版会把直接输入标记为 `USER_EXPLICIT`。本次修复只对用户输入步骤识别这一来源，继续过滤工具、子智能体和其他会话的消息。

使用包含同一修复的本机候选版，在反重力桌面版 2.43.1 的同一会话中用合成数据触发三轮自然压缩。逐轮核对了原有及新增禁令、待办、未解决的失败记录和长输出回执。限制列表只提供摘要及回查线索，不保证逐字保留每个操作细节。

CI 覆盖 Windows、Linux 和 macOS 的测试及原生安装与卸载，另检查 Linux 和 macOS 的竞态、Windows Hook、灵动岛和前端。六个目标均使用 `CGO_ENABLED=0` 打包，ARM64 产物通过交叉编译生成。

旧版 `compare`、`session`、`audit session` 和部分旧记忆命令会给出迁移提示并返回非零退出码。依赖 `ctx_doctor` 旧版 Node 指标的脚本需要核对字段。Windows 原生 C Hook 是可选组件，本次预编译包采用内置 Go Hook。

</details>
