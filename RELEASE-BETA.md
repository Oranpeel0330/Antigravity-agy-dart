## agy-dart v2.0.6

### 本次更新了什么

- **同时开多个对话时更省内存。** 同一套配置下的对话可以共用一个本机后台进程。每个对话仍使用自己的工作目录、工具设置和搜索记录。
- **安装和重启更稳。** 重新安装会保留已选的统一工具入口。切换启动方式时，安装器会识别原有的受管配置。后台无法正常响应停止请求时，不会凭旧进程号强行关闭程序。
- **使用代理时可以检查更新。** 支持公用更新地址的 Fake-IP 解析和系统代理环境变量。下载中途跳转时会按新地址重新选择代理或直连，网页抓取和通知的网络限制保持不变。
- **手动检查更新有结果提示。** 版本检查返回已是最新版时，面板会显示可关闭的提示。后台自动检查时保持安静。

### 怎么更新

先备份插件目录和 `~/.agy-dart`，退出宿主，再运行下方对应系统的命令。安装器会校验下载文件、更新全局插件并保留 `*.local.md` 规则，也可能同步已有的 GEMINI_HOME 和 T3 配置。完成后重启宿主。

**Windows PowerShell**

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.6/install.ps1 | iex
```

**macOS / Linux**

```sh
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v2.0.6/install.sh | sh
```

**只在一个项目试用**　从 [v2.0.6 下载页](https://github.com/zou172866/Antigravity-agy-dart/releases/tag/v2.0.6) 选择对应系统和架构的文件，用 `SHA256SUMS.txt` 核对校验值。macOS 和 Linux 先执行 `chmod +x`。在项目目录用下载的程序运行 `install --project`，试用结束后可运行 `uninstall --project`。

**已有安装**　请运行上面的一键安装命令或新版程序的 `install` 命令，让安装器一并部署轻量启动器。默认保留 fast 和 context 两个工具入口。Antigravity 用户可用 `install --mcp-topology unified` 合并入口，用 `install --mcp-topology split` 切回。1.x 的迁移通道保持不变。

### English Summary

- Conversations with the same configuration can share a local MCP daemon while keeping separate workspaces, tool settings and activity records.
- The installer deploys a lightweight launcher from a single download and preserves the selected MCP layout on reinstall.
- Update downloads respect proxy settings across redirects. Manual checks show a dismissible message when the installed version is current.

<details>
<summary>技术细节与验证 / Technical Details & Verification</summary>

- [#57](https://github.com/zou172866/Antigravity-agy-dart/pull/57) 支持共享后台、热重载和异常退出后重新连接。发布包内含同平台的启动器，安装时写入插件目录。
- [#58](https://github.com/zou172866/Antigravity-agy-dart/pull/58) 将 Fake-IP 兼容限制在经过地址校验的更新请求，支持 `HTTPS_PROXY` 和 `NO_PROXY`。
- [#59](https://github.com/zou172866/Antigravity-agy-dart/pull/59) 区分手动检查与静默检查，覆盖提示显示及关闭。
- 发布验证覆盖独立会话、并发启动、后台重载、安装回滚、模拟代理跳转、面板交互及安装卸载。支持 Windows、macOS、Linux 的 x64 和 ARM64。

</details>
