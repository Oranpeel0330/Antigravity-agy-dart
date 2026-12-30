## agy-dart v2.0.1

### 本次更新了什么

- 多项检查一起跑时，摘要会保留长日志里相互矛盾的决定。重试通过后，恢复会话时不再显示上一次的失败。
- 多个智能体同时工作时，子任务结束后，主会话的测试失败能正常显示。两个任务使用相同编号时，一条结果只结清一次调用。
- 改进了大项目中的搜索、分段读取和长会话恢复。索引重建时按路径读取文件，避免读到别的文件。查找 C++ 方法时，优先匹配准确名称。新增 Lua、Makefile 和 Objective-C 大纲支持。
- 节省统计分开计算工具是否生效和最终净收益。即使后续读取抵消了先前节省的 Token，面板仍会记录那次有效触发。缓存数据缺失时，面板显示 `--`。
- Windows 灵动岛复制交接提示、实时简报和压缩指令时，都会向服务端标明复制用途。实时简报仍使用完整模式。

### 怎么更新

**Go v2.0.1 已转为正式版。** 已经安装 Go v2.0.1 的用户无需重装。升级前请备份插件目录和 `~/.agy-dart`。

**从 v1.22.17 升级**　标准全局安装或项目安装可在 agy-dart Context 面板点击「检查更新」→「立即更新」。跨大版本需要确认一次。面板重新启动后会自动下载、校验并安装对应系统的 Go 程序。保持面板开启，看到安装完成提示后重启 Antigravity。下载失败时仍可使用旧面板，重启面板即可重试。

**其他安装方式**　自定义目录、同步副本及没有更新按钮的旧版请手动迁移。先备份并停用原副本，按下面的方式选择全局或项目安装。兼容包 `agy-dart-2.0.1.tgz` 供旧面板使用，手动安装请选择对应系统的程序。兼容面板显示的版本号代表目标版本，迁移结果以安装完成提示为准。

**先在测试项目试用**　从 [v2.0.1 下载页](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v2.0.1) 选择与系统和处理器相符的文件，用 `SHA256SUMS.txt` 核对校验值。Windows 选择 `.exe`，macOS 和 Linux 先用 `chmod +x` 添加执行权限。在项目目录运行下载的程序，传入 `install --project`。试用结束可运行 `uninstall --project`。如果宿主优先加载全局插件，请核对实际加载的版本。

**手动全局更新**　请先退出宿主。下方命令会替换本机同名插件，可能同步到已有的 GEMINI_HOME 和 T3 配置。安装器会保留本地 `*.local.md` 规则。需要回到 1.x 时，卸载 Go 版后重新安装 [v1.22.17](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v1.22.17)。

Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.1/install.ps1 | iex
```

macOS / Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.1/install.sh | sh
```

### English Summary

Go v2.0.1 is now stable. If you already have Go v2.0.1, no reinstall is needed. Back up the plugin and `~/.agy-dart`. In a standard global or project installation of v1.22.17, check for updates and confirm the major upgrade once. Keep the dashboard open until it verifies and installs Go, then restart Antigravity. Reopen the dashboard to retry a failed download. For custom paths or secondary copies, use the manual installer. The `.tgz` is for the old dashboard.

- Mixed check summaries retain warnings and conflicting decisions. Successful retries clear stale failures, and concurrent worker results stay separate.
- Indexed reads keep the requested file during rebuilds. C++ method lookup favors exact names, and outlines now cover Lua, Makefiles and Objective-C.
- Activity counts now stay independent of net token savings. The dashboard distinguishes missing cache data from a reported zero.
- All three Windows Dynamic Island copy buttons now mark their requests as copy actions. Live Brief still requests the full brief.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

- `run_checks` 保留可回读的成功标题，在预算紧张时复用摘要逻辑补回警告和决定。交接恢复和检索共用 Unicode 字节位置换算。
- 净收益统计在同一次事件扫描中计算有效触发和净节省。增加这项统计会带来少量计算开销。
- [#55](https://github.com/zou172866/Antigravity-agy-dart/pull/55) 为三个原生复制请求设置 `forCopy: true`，实时简报保持 `mode: "full"`。
- 回归验证覆盖混合检查、会话归属、索引读取、统计和复制行为。发布前按同一提交核对 Linux、Windows、macOS、界面、灵动岛和六个平台安装包的持续集成结果。
- 安装包覆盖 Windows、macOS、Linux 的 amd64 和 arm64。下载后可按 `SHA256SUMS.txt` 校验文件。
- 原始 Go 程序和标签保持不变。旧面板使用签名更新清单校验兼容包，随后按包内固定的 SHA-256 校验 Go 程序。Windows x64 已在隔离目录验证全局与项目迁移、校验失败后重试和本地规则保留。

</details>
