## agy-dart v2.0.0-beta.5

### 本次更新了什么

- 灵动岛开启自动跟随后，切换到另一段对话即可更新标题、状态和上下文用量，无需先发消息。手动锁定仍会保留指定对话。
- 恢复上下文时，允许修改某个文件会保留“禁止推送”等独立限制，也能识别先写文件名再说明追加范围的指令。遇到歧义会提示核对原文。
- 大日志只索引了部分内容时会明确提示，并优先保留关键错误。手动和自动刷新额度时，面板会标明旧快照的实际获取时间。
- 会话恢复和搜索会核对工作区归属，减少跨工作区混入的记录。后台任务的迟到回执也不会再覆盖新一轮工具的运行状态。
- 面板发现旧版工作区记忆时会显示新旧路径。点击“迁移记忆”后，插件复制并校验文件，保留旧目录。目标目录已有内容时会提示手动合并。

### 怎么更新

这是自愿试用版。使用下方安装命令前，请确认 [Beta.5 预发布页](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v2.0.0-beta.5) 已提供对应系统的安装包。继续使用 [v1.22.17 正式版](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17) 的用户无需操作，自动更新不会切到 Beta。

**建议先在测试项目试用。** 下载对应系统的 `agy-dart-系统-架构` 文件，用 `SHA256SUMS.txt` 核对 SHA-256。Windows 文件带 `.exe`，macOS 和 Linux 请先用 `chmod +x` 添加执行权限。在项目目录运行所下载的程序并传入 `install --project`，试用结束运行 `uninstall --project`。如果宿主优先加载全局同名插件，请核对实际加载版本。

**以下命令会全局安装，替换本机同名插件，并可能同步到已有的 GEMINI_HOME 和 T3 配置。** 请先退出使用该插件的应用，备份插件目录和 `~/.agy-dart`。安装器保留本地 `*.local.md` 规则。Beta 不自动升级，卸载后需重新安装正式版才能切回。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.5/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.0-beta.5/install.sh | sh
```

### English Summary

- The Dynamic Island follows conversation switches without requiring a new message. Pinned windows stay on the selected conversation.
- Handoffs retain independent restrictions and respect workspace boundaries. Large logs flag partial indexing, and stale quota snapshots show their original fetch time.
- The dashboard offers a verified copy of older workspace memories and keeps the originals. Background tool results no longer overwrite a newer turn.
- This preview is opt-in. Stable users stay on v1.22.17.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

Windows 版 Antigravity Desktop 2.43.1 上已实测候选版的灵动岛对话切换。自动跟随依赖宿主写入查看记录。若宿主没有提供这类记录，插件会根据用户轮次和可用的会话状态选择对话。

隔离回归覆盖连续三轮上下文压缩、跨工作区查询、日志截断、额度缓存和记忆迁移。灵动岛测试覆盖同时打开跟随与锁定窗口，以及宿主分两次写入切换记录的情况。

文件锁在无法确认持有进程已经退出时会保留。检查结果支持含冒号的任务名，安装器遇到无法安全改写的 DSH 配置会停止写入。显式设置 `memoryDir` 时，插件继续使用指定目录，跳过默认路径的迁移提示。

旧版 `compare`、`session`、`audit session` 和部分旧记忆命令会给出迁移提示并返回非零退出码。依赖 `ctx_doctor` 旧版 Node 指标的脚本需要核对字段。Windows 原生 C Hook 是可选组件，本次预编译包采用内置 Go Hook。

</details>
