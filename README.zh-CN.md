<div align="center">

**简体中文** · [English](README.md)

<img src="assets/logo.svg" alt="agy-dart logo" width="80" />

# agy-dart

**Google Antigravity 插件 — 省 token · 优化缓存命中 · 按需保缓存 · 盯紧后台偷烧 · 抢救崩掉的会话**

零额外依赖 · 装好自动在后台工作 · 自带右侧面板

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Node.js 22.16+ (22.x) 或 24+](https://img.shields.io/badge/Node.js-22.16%2B_(22.x)_or_24%2B-38bdf8.svg)](package.json)
[![Security Policy](https://img.shields.io/badge/Security-Policy-818cf8.svg)](SECURITY.md)
[![Glama MCP](https://glama.ai/mcp/servers/zou172866/agy-dart/badges/score.svg)](https://glama.ai/mcp/servers/zou172866/agy-dart)
[![Clones](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/zou172866/repo-traffic-archive/main/badges/Antigravity-agy-dart.json)](https://github.com/zou172866/repo-traffic-archive)

[怎么安装](#怎么安装) · [更新日志](#更新日志) · [安全说明](SECURITY.md) · [开源致谢](THIRD_PARTY_NOTICES.md)

</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.zh-CN.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/architecture-light.zh-CN.svg" />
    <img alt="agy-dart 架构示意图" src="assets/architecture-dark.zh-CN.svg" width="860" />
  </picture>
</p>

<p align="center">
  <img alt="开启 agy-dart 前后对比" src="assets/demo-comparison.zh-CN.svg" width="860" />
</p>

---

## 这个插件能帮你干什么？

`agy-dart` 是专为 **Google Antigravity** 打造的省额度、保缓存与会话护航插件（也支持通过 `--target` 装到 DeepSeek Harness、Claude Code 和 Codex）。

装好后在后台自动生效，**不用背新命令，平时照常打字聊天就行**：

### 1. 合并零碎操作，少跑冤枉轮次
AI 要搜好几个关键词时一次同时搜完，要改多个文件时一次改完并顺手跑测试，不用把整段聊天记录反复发好几轮。

### 2. 挡住刷屏废话，大文件先看目录
跑一次测试吐出 3000 行日志，插件只挑关键报错给 AI（比如第 42 行失败，其余 199 个通过），完整原文存本地随时可查。遇到几千行的大代码文件，先免费递上带行号的目录，AI 只挑要改的那几十行去读。

### 3. 看清缓存状态，按需自动续温
插件会尽量保持每次请求的开头内容稳定，并减少短时间内反复重读没改过的文件；不过实际缓存命中率仍会受 Antigravity 本身和云端服务影响（如果你用了动态换节点的代理，命中率飘忽时可以先固定单一节点对比排查）。自动续温和缓存快到期时的桌面提醒默认关闭；打开后每段对话默认最多自动续 1 次，发新消息重新计数，次数和间隔都可在面板里调。

### 4. 右侧监控面板与崩溃/卡死抢救
右侧面板一眼看清：上下文还剩多少、缓存还剩几分钟过期、一共挡掉了多少废话。多开项目窗口时，哪个后台窗口快满或一直转圈不出字，右下角弹窗直接标明项目名和对话标题，点一下就能切过去；万一对话真卡死或快爆上限，点一下面板把当前进度打包，贴到新对话就能接着干。

### 5. 揪出后台“偷烧额度”（安全审查监测）
Antigravity 偶尔会在后台反复重审长对话，悄悄把 5 小时额度烧干甚至触发 429 报错。插件会自动盯着本地运行日志（重启软件也不丢账本）：平时没事就安静收成一行不打扰；一旦发现后台正在反复重审或接近额度红线，面板会自动展开用大白话告诉你现在怎么做，点一下「整理进度，换新对话」就能及时换窗止损。

### 其他贴心小功能
1. **压缩对话（`/compact`）后不断片**：后台自动记着改过哪些文件、最近测试过没过、存了哪些资料，压缩完 AI 直接接着往下做。
2. **长文档与网页存本地按需搜**：几万字的开发文档或网页按章节存进本机，用到哪段按关键词搜哪段，不硬塞进对话。
3. **大日志和大表格先在本地筛完再汇报**：几十 MB 的日志、CSV 或几万行 JSON，AI 先在本地受限脚本执行器（以当前系统用户身份运行，采用环境变量白名单并过滤凭据、封顶输出）跑几行脚本做统计（比如筛出报错最多的 5 个接口），只把结论带回对话；大 JSON 还会自动挑出报错的异常条。
4. **新对话自动附带项目目录**：刚开对话时自动给 AI 一份精简目录、常用脚本和核心文件清单，不用每次从头摸黑找文件。
5. **死循环及时喊停**：AI 连续出现「改代码 → 报错 → 改回去 → 又报错」或原地打转时，在界面弹一条只给你看的提示（不占模型上下文）。
6. **密钥打码与敏感文件防护**：日志和网页里的 API Key、口令自动打码；可挡住 AI 误读 `.env` 等敏感文件，并防止陌生仓库的 Git 配置偷偷执行外部命令。
7. **把单次返回压在 8.8 KB 内**：Antigravity 单次工具返回超过约 10 KB 会转存临时文件、害 AI 多跑一轮去读；插件把返回稳在 8.8 KB 内，还会把简短命令省下的字数匀给真正报错的长堆栈。
8. **面板看账本、聊天内联卡片与一键更新**：右侧面板可看上下文都花在读文件、终端还是子助手上，查看最近 15 轮缓存命中走势，调 `ctx_stats` / `ctx_doctor` 还能直接在聊天里看交互式诊断卡片（Antigravity `v2.35.1+` 支持一键点进右侧面板）；顶栏支持一键检查/自动更新，命令行还能拿历史记录测算缓存和续温成本。
9. **和各类 Skill 放心叠加，还能做体检与扣额归因**：你装的各类 Skill 照常管流程，插件在底层负责防盲读、压日志和保缓存，互不打架；跑 `node bin/agy-dart.mjs audit skills` 查各 Skill 开场占用，或跑 `node bin/agy-dart.mjs audit quota`（配合 `--mark-gemini` / `--mark-claude-gpt` 与 `--calibrate-baseline`）按模型池拆清 1× 正常消耗、思考 Token 成本归因与按模型均价拆解（`modelBreakdown`）、`#1890` 自定义 Agent 4× 越界与 `#1886` 后台安全审查。

> Antigravity 官方更新很勤，点一下右上角 **Star** 方便随时跟进兼容更新。

---

## 怎么安装

需要先安装 **Node.js 22.16+（22.x）或 24+**。插件零第三方依赖，安装时会自动检查 Node.js 内置的本地搜索数据库（SQLite FTS5 / trigram）是否可用。

### 方法一：终端一行命令直装（免手动克隆）

**Windows（PowerShell）：**

```powershell
irm https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v1.21.2/install.ps1 | iex
```

**macOS / Linux：**

```bash
curl -fsSL https://raw.githubusercontent.com/zou172866/Antigravity-agy-dart/v1.21.2/install.sh | sh
```

### 方法二：直接发给 Antigravity 帮你装

复制下面这句发给 Antigravity 就行：

```text
请将 https://github.com/zou172866/Antigravity-agy-dart.git 的 v1.21.2 标签克隆到临时目录，运行其中的 scripts/install.mjs install 完成全局安装并跑 doctor 自检（Windows 如未安装 rg 请同时传 --install-rg）。
```

### 方法三：克隆仓库自定义安装

```powershell
git clone --branch v1.21.2 --depth 1 https://github.com/zou172866/Antigravity-agy-dart.git
cd Antigravity-agy-dart

# Windows PowerShell（加 -InstallRg 可顺手自动安装快速搜索工具 rg）
.\install.ps1 -InstallRg

# macOS / Linux
./install.sh
```

**常用管理命令：**

```bash
node scripts/install.mjs install                     # 全局安装（本机有 GEMINI_HOME 或 T3 ACP 目录会自动同步）
node scripts/install.mjs install --project /项目路径  # 只装到单个项目
node scripts/install.mjs doctor                      # 检查安装状态
node scripts/install.mjs uninstall                   # 卸载
```

装完重启或刷新一下 Antigravity 窗口，新开对话即生效。升级重装会自动保留你自建的 `rules/*.local.md`；以前单独装过旧版 `agy-fast` 或 `antigravity-plugin-context-mode` 的话，去插件列表把旧的关掉即可。

本机存下来的文档索引和用量记录保存在 `~/.agy-dart/context.db`，卸载插件时不会误删。想清掉当前对话的索引，卸载前让 AI 跑一次 `ctx_purge`（软件没传会话 ID 时会清理当前项目的未归属记录）；想把所有项目的记录一并清干净，带上 `scope: "all"` 即可。全局卸载也会清理安装器记录过的 Gemini / T3 同步副本；遇到早年手动装过、无法确认归属的旧副本时，会列出路径和单独清理命令，不会乱删。

---

## 设置调节

日常开关全在右侧 **agy-dart Context** 面板里点一下就行：

- **自动续温（默认关闭）**：需要时给当前对话打开「自动续温」，也可以随时点倒计时旁的 **「续温 1×」** 手动续一次；想统一设默认次数和间隔，点「全局续温」（支持 **动态估算**、**固定 4 / 9 / 15 分钟** 或 **自定义 1–60 分钟**）。关掉当前窗口的自动续温后，快过期和次数用完都不会再弹窗。
  > 说明：每次续温都会让模型回一个 `OK` 并消耗一点输入额度；如果缓存其实已经过期，会重新处理一遍整段历史。
- **桌面弹窗提醒（默认关闭）**：缓存临期、任务卡死、后台偷烧额度（**偷烧弹窗提醒**）的桌面弹窗全默认关闭，按需在面板里单独打开。
- **一键更新 / 自动更新（支持国内镜像与多源回退）**：顶栏可直接点「检查更新 / 立即更新」原地升级，或点「自动 / 官方直连 / 国内镜像」切换更新源（优先走短缓存国内镜像 / `jsDelivr` 兜底静态清单 `latest.json` 与 SHA-256 校验镜像下载，失败自动回退官方直连）；旁边的 **「自动更新：关/开」** 默认关闭，打开后同大版本新发布会在后台静默升级。
- **其他开关**：暂停保护、清理旧记录、调整文件读取大小上限，都可以在面板里直接改。
- **高推理思考烧额提醒（`~/.agy-dart/config.json` / `AGY_DART_*`）**：开启可选内联横幅 `cacheWatchInlineAlerts` 后，当高推理模型的思考 Token 与成本占比双达标时，`PreInvocation` 会单次触发零前缀污染提示（`thinkingBurnAlert` 默认 `true`，环境变量 `AGY_DART_THINKING_BURN_ALERT` / `AGY_DART_DISABLE_THINKING_BURN_ALERT`；`thinkingBurnMinTokens` 默认 `30000`，`AGY_DART_THINKING_BURN_MIN_TOKENS`；`thinkingBurnMinCostSharePct` 默认 `60`，`AGY_DART_THINKING_BURN_MIN_COST_SHARE_PCT`）。
- **悬浮小窗形态与浏览器兜底（原生 C++20 `WinExe` 灵动岛 / WPF 与浏览器兜底）**：`auto` 模式下 Windows x64 优先拉起**零依赖原生 C++20 `WinExe` 无边框灵动岛**（`agy-dart-island-win-x64.exe`，`/MT` 静态编译 Win32 + Direct2D + DirectWrite + WinHTTP，首次按需下载至 `~/.agy-dart/bin/` 并通过 SHA-256 与 Ed25519 双重验签；若 ARM64、无网或启动异常则自动无缝回退至 `popout-island-win.ps1` WPF 灵动岛），平时收起成极简胶囊、悬停或点击平滑展开同心圆角卡片，内置横向玻璃温度计进度条与 16 套同步配色：8 套色板 × 浅色/深色；macOS 默认拉起系统原生 `NSPanel + WKWebView` 无框悬浮窗（`popout-island-mac.js`）；Linux、原生启动失败或手动指定浏览器时自动无缝回退至 Edge / Chrome / Brave / Chromium `--app=` 或 **Firefox**（独立配置档 `~/.agy-dart/popout-profile/firefox`）。Windows 同时支持注册表 `App Paths` 识别非 C 盘浏览器及 `popoutBrowserPath` 自定义路径；`popoutBrowser` / `AGY_DART_POPOUT_BROWSER` 可选值：`auto` / `island` / `firefox` / `edge` / `chrome` / `brave` / `chromium` / `default`（命令行支持 `node bin/agy-dart.mjs popout --firefox`）。

也可以用命令切拦截档位和工具加载方式：

```bash
node scripts/install.mjs mode host-45k              # 默认：普通代码 45 KB、补丁 128 KB 内直读，大日志超 16 KB 拦截
node scripts/install.mjs mode balanced-16k          # 超过 16 KB 先看目录挑重点读
node scripts/install.mjs mode fast-32k              # 普通文件放宽到 32 KB
node scripts/install.mjs mode strict-8k             # 超过 8 KB 拦截
node scripts/install.mjs mode no-read-hook          # 读文件不拦，只拦终端刷屏大日志

node scripts/install.mjs tool-loading fast-eager    # 默认：4 个高频 fast 工具预载，8 个 context 工具按需加载
node scripts/install.mjs tool-loading lazy          # 12 个工具全部按需加载
node scripts/install.mjs tool-loading eager         # 12 个工具全部预载
```

<details>
<summary>遇到 <code>ide-tools</code> 报 <code>/required</code> 重复参数错误怎么办？</summary>

如果部分 Antigravity 版本初始化工具箱时报错 `building toolbox: tool "mcp_ide-tools_mcp_agy-dart_fast_apply_edits" advertises an invalid parameter schema ... at '/required': items at 1 and 2 are equal`，这是宿主桥接层重复追加了必填字段导致的。把工具加载改成按需加载并重启 Antigravity 即可解决：

```bash
node ~/.gemini/config/plugins/agy-dart/scripts/install.mjs tool-loading lazy
```

更多排错方法见 [skills/agy-dart/references/error-playbook.md](skills/agy-dart/references/error-playbook.md)。

</details>

---

### 后台空闲唤醒

默认 `idleWakeupGuard: "block"` 会在主会话推理前检查轨迹。上次模型响应之后只有宿主后台空闲通知时才拦截。用户输入、任务完工、未知通知和未写完整的轨迹均放行。设为 `observe` 可只统计，设为 `off` 可关闭。冷却期内重复命中会放行，`idleWakeupSpinCooldownSec` 默认 300 秒，范围 60–1800 秒。`idleWakeupDesktopNotify: true` 开启拦截后的本地提醒。

原生 `run_command` 显式提供的 `NotificationTimeoutSeconds` 达到 `daemonAutoPromoteMinTimeoutSec`（默认 1800 秒）时，命令通过检查后会补上 `IsDaemon: true`。已有的显式设置优先，阈值设为 0 可关闭自动升级。

可在 `~/.agy-dart/config.json` 中设置上述键，也可使用 `AGY_DART_IDLE_WAKEUP_GUARD`、`AGY_DART_IDLE_WAKEUP_SPIN_COOLDOWN_SEC`、`AGY_DART_IDLE_WAKEUP_DESKTOP_NOTIFY` 和 `AGY_DART_DAEMON_AUTO_PROMOTE_MIN_TIMEOUT_SEC`。设置 `AGY_DART_DISABLE_IDLE_WAKEUP_GUARD=1` 可优先关闭守卫。Sidecar、`ctx_stats` 和 `ctx_doctor` 可查看防护计数和轨迹用量。节省的 Token 和美元按上次已知上下文的冷读成本估算，实际扣额取决于宿主。

## 更新日志

### v1.21.2

- **修复 Windows 额度探测周期性终端闪窗与账号资格拒绝误判（`sidecars/dashboard/quota-fetcher.mjs`，感谢 @midumedo 提交 PR #18 修复 #17）**：
  - **后台只读探测禁用 `agy` 自更新（`buildQuotaExecEnv`）**：透传协调器 `env`、按大小写无关剥离 `AGY_CLI_DISABLE_AUTO_UPDATE` 变体键并强制设置 `AGY_CLI_DISABLE_AUTO_UPDATE="true"`，防止 `agy.exe -p "/usage"` 每 15 分钟拉起 `--bg-updater -> --version` 导致 Windows Terminal 闪现空黑窗。
  - **未截断匹配资格拒绝并归类 `unavailable`（`UNAVAILABLE_QUOTA_ERROR_RE` / `isUnavailableQuotaError`）**：在 120 字符展示截断前统一对 `parseAgyUsageOutput` 与 `executeFetchOnce` 的原始错误/stderr 识别 `Eligibility check failed`、`not eligible`、`account ineligible`、`not currently available in your location` 与 `no account quota`，避免无资格账号落入 60s `error` 重试循环并清理陈旧缓存。
- **常驻前缀瘦身与打包白名单收紧（`rules/AGENTS.md`、`skills/agy-dart/SKILL.md`、`package.json`）**：
  - 无损精简常驻规则与按需 Skill 的上下文占用，并将 `package.json#files` 收紧为显式根目录 `.md` 白名单，确保开发文档（`AGENTS.md`）绝不混入发布 `.tgz`。

### v1.21.1

- **灵动岛「交接提示」同源同步、点击/悬停可靠性加固与思源黑体光学居中对齐（WinExe + WPF + Sidecar）**：
  - **4 段语义交接提示同源同步（`handoff-prompt.js`、`server.mjs`、`app.js`）**：抽出纯模块与主面板共享同一套 4 段语义模板和已保存的 `handoffGreeting` 偏好，通过 `POST /api/handoff` 增量参数 `includeHandoffPrompt: true` 直接下发双语 `handoffPrompt`（不改动既有响应契约，完整保留 Windows `full` 实时简报与 `/compact` 安全兜底）；同步修复 `handoff-prompt.js`、`settings-maintenance.js` 与 `handoff.js` 中 3 处 UTF-16 孤立代理项截断/入参缺陷。
  - **复制状态机、双击防吞键与双语悬停提示补全（`native/island-win/`、`popout-island-win.ps1`）**：WinExe 新增 `CopyActionController` 并与 WPF 兜底完整镜像，通过单调 `opSeq` + `targetEpoch` 拦截跨按钮乱序、`A → B → A` 及 `A → unbound` 过期回包；同按钮连点合并、HTTP 超时与 UI 截止统一为 `12000ms`、复制中阻止自动收起、剪贴板失败显式提示（且 `handoffPrompt` 为空时绝不静默退回 `markdown`）；按控件语义分发 `WM_LBUTTONDBLCLK` 解决保活 `−`/`+` 与复制按钮连点吞键；补齐 `CopyPromptBtn`/`CopyBriefBtn`/`KeepaliveMinusBtn`/`KeepalivePlusBtn` 与 WinExe 仅悬停 `Subtitle` 的中英提示，并在切控件/展开收起/隐藏/切语言时主动 `TTM_POP` 清除残留 Tooltip。
  - **思源黑体（`Source Han Sans CN`）光学垂直居中与紧致对齐（`renderer.cpp`、`unit_tests.cpp`）**：缓存 `Source Han Sans CN` 字体度量（`typoGap=500`）并在单行居中 `DrawPlainText` 启用 `DWRITE_LINE_SPACING_METHOD_UNIFORM`（行高 `(asc+desc)*fontSize`、基线 `asc*fontSize`），彻底消除 `+2.5..+4.9 DIP` 文字下坠与 96/144/192 DPI 下 9+ 处底边裁切；漫画主题字形改用 `SIL_CTR` 轮廓中心对齐并拦截空白串无限边界；统一 Row 0 芯片与 Row 1 徽标 `20.0 DIP` 等高，保活减号改用数学减号（`\u2212`）。

### v1.21.0

- **Windows x64 原生 C++20 `WinExe` 灵动岛（`agy-dart-island-win-x64.exe`，约 495 KB）**：
  - **极轻零依赖原生引擎（`native/island-win/`）**：采用 `/MT` 静态链接（0 VC++/UCRT 运行库依赖、仅 7 个 Windows 系统 DLL、0 `conhost.exe`/`csc.exe` 子进程）+ Per-Monitor V2 高分屏适配 + 软件 Direct2D/DirectWrite/WinHTTP 渲染通信。200% 4K 屏真机实测对比旧版 PowerShell+WPF 灵动岛：冷启动 **29 ms** 首帧可见 / **26 ms** SSE 建连（原 1.5–3 s）、空闲工作集 **15.99 MB**（原 184.36 MB，**-91.3%**）、空闲私有内存 **5.02 MB**（原 226.24 MB，**-97.8%**）、空闲与宿主隐藏态 **0.000%** CPU、忙碌 16 Hz 呼吸光晕通过零 D2D 局部快路径 `RenderBusyHaloOnly` 与空闲 D2D/DirectWrite 休眠压至 **0.104%** 单核 CPU、GDI **2** / USER **6**（200 次快照压测零增长），并通过 `ImmDisableIME` 与非激活 `focusSeq` 置顶杜绝 Win11 IME/Shell DLL 注入。
  - **16 套主题 1:1 视觉与协议完整对齐**：完整覆盖 8 套色板 × 明/暗共 16 套主题（含 `candy` 糖果弹窗与 `kairos`/`pandora`/`echo3` 无主之地漫画描边双层硬影）、8 通道阻尼弹簧物理动效、零缓冲实时 WinHTTP SSE（`/api/island-stream` + `/api/island-state` + 3 步旧版回退 + 异步 POST）、纯环境变量传参、共享 `Local\AgyDartCompanionIsland` 单实例互斥锁（退码 `11`）、父进程存活守护（退码 `10`）、回环地址硬守卫（退码 `2`）及全局 `'Source Han Sans CN'` 开源字体锁死。
  - **独立资产 Ed25519 验签分发与 PS1 无缝回退（`island-binary.mjs`、`version-check.mjs`、`popout-window.mjs`、`server.mjs`、`install.mjs`）**：作为独立 GitHub Release 资产发布（不混入 `.tgz`），在保留主清单签名完全向后兼容的基础上以 `ed25519/v1`（域 `agy-dart-island-binary-v1`）独立签名；运行时按需下载至 `~/.agy-dart/bin/`（支持国内镜像回退与 `--install-island` 预装），ARM64、无网、校验失败或启动 5 秒内早崩自动熔断并无缝回退至 `popout-island-win.ps1`。

### v1.20.10

- **新增第 8 套独立配色「糖果弹窗（Candy Window / `candy`）」浅色与深色双模式**：
  - **新粗野复古糖果弹窗视觉（`styles.css`、`index.html`、`i18n.js`）**：在外观菜单 `echo3` 与 `classic` 之间新增第 8 套配色（原默认 `macaron` 及既有 7 套配色一行未动），包含极轻点阵画布（浅色 `#F4F4F0` / 暗夜 `#111520`）、粗黑描边与零模糊硬投影、四分区实色糖果标题栏（`#98F5FF` / `#B1FF6B` / `#FF90E8` / `#D8C7FF`）、酸青柠安检栏白底黑框「详情 / 刷新」胶囊、`?popout=1` 迷你窗紧凑适配，全部 20 组明暗对比度达 WCAG AA ≥ 4.5:1，字体严格锁死开源思源黑体（`Source Han Sans CN`）。
  - **全链路同步（`theme-init.js`、`theme-nav.js`、`server.mjs`、`popout-window.mjs`、`popout-island-win.ps1`）**：同步扩展首屏防闪烁 `theme-color`、8 套配色下拉与快捷键轮转、`/api/popout` 白名单校验、Win11 16 组 DWM 小窗标题栏着色，以及 Windows WPF 灵动岛 `candy:light` / `candy:mocha` 与右键配色菜单，补齐完整回归测试。

### v1.20.9

- **全维度资源、磁盘与 Token 占用深度优化（Wave 1 + Wave 2）**：
  - **Windows WPF 灵动岛降频与渲染缓存（`popout-island-win.ps1`）**：将忙碌呼吸光晕在 `CompositionTarget.Rendering` 中的刷新节流至 15–20 Hz（消除高刷屏满帧分层窗口重绘，同时保持弹簧展开动画全速）；折叠/隐藏态跳过进度条弹簧重算并暂停 1s 定时器（保留 5s 存活保底）；缓存冻结的 `ComicTextVisual` 几何/画笔（完整保留 `v1.20.8` 无主之地双层描边阴影）；C# SSE 后台线程前置去重未变化快照，避免 UI 线程重复解析 JSON。
  - **Sidecar 轮询合并、增量解析与 SSD 减磨（`server.mjs`、`cache-analyzer.js`、`watchdog.js`、`watchdog-summaries.js`、`safety-monitor-audit.js`）**：`analyzeTranscriptCache` 单步记忆化分类并限制超大 `GENERIC` 输出错误扫描头尾切片，新增 16-entry LRU 增量 JSONL 尾读缓存；`WatchdogMonitor.tick()` 引入基于 SQLite `PRAGMA data_version` + `total_changes()` 变更戳的 1.5s 合并 TTL（变更操作 `force: true` 直穿）；单次灵动岛周期复用一份租约快照、移除无变化 5s SSE 强推并将轮询放宽至 2.5s；`fs.watch` 健康时将 `annotations/` 周期扫盘放宽至 180s 并淘汰超 14 天缓存；`safety-audit-state.json` 改为惰性分桶、稀疏去零序列化（单次落盘体积 `-93%`，向后兼容旧版文件）及 `120s / 64 KiB` 纯游标防抖写盘。
  - **磁盘空间回收、编译缓存止漏与 Hook 提速（`compile-cache.mjs`、`schema.js`、`settings-maintenance.js`、`post-tool-use.mjs`、`hook-bootstrap.mjs`、`popout-window.mjs`、`install.mjs`）**：为 Chromium 弹窗补齐 6 项禁后台联网/组件更新/同步/缓存限额启动参数，新增 `pruneStalePopoutProfiles` 并接入 Sidecar 空闲维护与 `uninstall --purge`；`compile-cache` 自动跳过 `NODE_TEST_CONTEXT`/`os.tmpdir()`、`runDoctor` 禁写、`keepRecent` 降为 1 并设 250 文件重置上限；SQLite 设 `PRAGMA wal_autocheckpoint = 250`、新增带忙锁快失败的 FTS5 墓碑安全压缩 `optimizeFtsIndexes` 并解锁 `maybeAutoVacuum` 或门禁（`>=8 MiB` 或 `>=2 MiB 且 >=20%`）；`PostToolUse` 良性 `read_file`/`view_file` 恢复真 0-SQLite 快路径并懒加载 `check-identity.js`，`hook-bootstrap.mjs` 在导入钩子前前置启用编译缓存。
  - **常驻 MCP 拆轻与多轮 Token 瘦身（`regex-safety.js`、`workspace-infer.js`、`failure-anchors.js`、`pre-tool-use.mjs`、`code-outline.js`、`json-crusher.js`、`fts.js`、`tools.js`、`AGENTS.md`、`prefix-budget.mjs`）**：拆出 3 个零重依赖轻量模块，切断常驻 MCP 启动拖入 `handoff`/`cache-analyzer`/`filter-rules`；省略未改写命令的冗余 `--orig-b64`；大文件大纲提示去重并修复单文件截断措辞；软化压缩后 `ctx_resume` 重复调用并精简 `recentEvents`；`json-crusher` 默认紧凑输出；`ctx_search` 截断提示上提为顶层 `expandHint`；恢复 Turn-0 门禁安全余量（`AGENTS.md` 359/400 tok、`fast` 3,018/3,100 B、`SERVER_INSTRUCTIONS` 24 tok）并补齐 `prefix-budget` 的 UI 宿主（`+98 tok`）与 Swarm 环境变量审计盲区。

### v1.20.8

- **《无主之地》美漫墨线三轮全量审美与 HUD 动效升级（凯罗斯 BL4 / 潘多拉 BL2 / ECHO-3 全息）**：
  - **暗色墨线可读性与赛璐璐控件**：非迷你窗舞台新增顶部补光（`--bl-glow`）、边缘暗角（`--bl-vignette`）、凯罗斯/ECHO-3 亮色 24px 蓝图网格（`--bl-grid`）与聚边 Ben-Day 网点；卡片补左上角 L 形笔锋出头、斜切小标题墨块与贴纸标签；英雄数字升级为「墨黑 + 强调色」双层硬投影与前倾伤害跳字；按钮文字改用 Bold 700 减重防中文糊芯，阴影拆分为可组合变量（`--bl-btn-inset` + `--_bl-lift`）修复悬停丢失斜面/暗色内框并补齐 `:focus-visible` 与 `:disabled` 态，血条与占比条补分段刻度、赛璐璐高光与墨线收口。
  - **主次信息层级与渐变网点**：主信息区 `.ctx-spotlight-box` 强化 5px 左侧色带、硬投影、纯 CSS 渐变网点暗部与低频高光斜扫，次级 `.kpi-strip` 退后为平整信息层。
  - **游戏手感动效（遵守系统减少动态效果）**：新增血条回弹与奶白伤害残影（`#kv-ctx-bar-ghost`）、红线低血脉冲、提示栏状态跃迁轻推/抖动以及同会话 Token 变化时的数字弹跳与单条勾边飘字，仅在无主之地非迷你窗触发且在 `prefers-reduced-motion: reduce` 下彻底关闭与隐藏。
  - **Windows WPF 灵动岛同步（`popout-island-win.ps1`）**：升级 `AgyDartIsland.ComicTextVisual`（向后兼容旧重载），按钮模板切 Bold 700 + 收窄描边防糊芯，按色板应用真墨色描边，暗色英雄数字新增强调色双层硬投影与 `-6deg` 轻倾，切回其他色板时完整复位。

### v1.20.7

- **Sidecar 三处高 CPU 性能修复**：
  - **脱敏正则复用 + 批内单次查配置 + `meta` 主键范围扫描**：`context/lib/security.js` 复用预编译全局正则并通过 `WeakMap` 缓存 `extraPatterns`，支持 `options.enabled` 跳过重复查配置；`listWatchdogLeases` 整批只读 1 次配置并对空文本直接短路；SQLite `listMetaByPrefix` / `deleteMetaByPrefix` 对 ASCII 结尾前缀改走主键索引范围扫描（`key >= ? AND key < ?`），117 条租约读取由 ~90 ms 降至 ~4 ms。
  - **Safety 日志扫描消除 4.8 万次冗余 `lstatSync`**：`discoverSafetyLogSources()` 复用外层 `lstatSync` 结果，超大 `cli_logs_dir` 目录先按 `cli-YYYYMMDD_HHMMSS.log` 时间戳截取最新候选再 `lstatSync`（小目录 `<= 96` 保留完整真实 `mtimeMs` 排序），单目录达 `maxFiles` 即止；2.4 万日志文件扫描从 48,621 次 `lstatSync`（~1.2 秒冻结）降至 ~102 次（~30 ms）。
  - **Watchdog `GetConversation` 分层缓存 TTL 与唤醒即时恢复**：按会话活跃度分层缓存（活跃 / `< 5 min` IDLE 15 s、5–60 min IDLE 2 min、`>= 60 min` IDLE 10 min、已归档或已确认非 Battle Mode 子代理 5 min、`>= 10 min` IDLE 负缓存 2 min，保留 `< 10 min` 10 s 负缓存重试），会话从 `IDLE` 唤醒切回活跃态立即恢复 15 s 轮询，稳态 RPC 频率下降约 89%。
- **Windows WPF 灵动岛展开卡片高度校准修复**：展开卡片、切换副标题/配额行及切换漫画色板前先刷新 WPF 布局队列（`UpdateLayout()` / `ActualHeight`），避免底部操作按钮被裁切，并将多行对话标题展平为单行显示。

### v1.20.6

- **直接「检查更新」交互极简化**：顶栏永久保留真正的「检查更新」按钮（不再变身成旧版本号吃掉入口），点击永远直接执行 `fresh: true` 实时查最新；移除打开面板 600ms 悄悄用 6 小时旧缓存弹更新横幅的逻辑；后端 `releaseChanged` 附回已验签 `latestRelease` / `alreadyCurrent`，前端原地刷出新版一步确认安装；更新横幅展开时切换更新源自动联动重查。

### v1.20.5

- **悬浮小窗自动跟随新对话修复、可选启动自启与对话标题显示（#16）**：
  - 修复无需先点开 Sidecar 插件面板、直接切入新对话时悬浮小窗在新对话结束后回弹到旧对话的问题：改按真实人类轮次时间戳 `lastUserTurnTs` 自动跟随（过滤子代理、CLI 会话、`stale_cleanup`/`disabled` 与合成续温/唤醒轮次），同步修复 `popout-island-win.ps1` 降级轮询。
  - 在 `SessionStart` 与 `PreInvocation` 写入单调 `last_primary_turn` 锚点，即使关闭 Watchdog 或新对话 `.pbtxt` 尚未落盘也能即时跟随；新对话启动时保留小窗恢复态与本会话关闭标记（仅完整宿主重启清理）；修复离开旧标签触发 `annotations` 突发刷新导致的焦点误判。
  - 新增默认关闭的「启动 Antigravity 时自动打开悬浮小窗」开关（Windows 灵动岛右键菜单、`~/.agy-dart/config.json` `islandAutoLaunch`、`AGY_DART_ISLAND_AUTO_LAUNCH`、`/api/popout` `setAutoLaunch`），跨重启按偏好自动拉起且本会话手动关闭后不复弹；支持在展开卡片与悬停提示展示当前跟随对话标题。
- **Windows / PowerShell `PreToolUse` 误报修复（#15）**：
  - 在 `hooks/pre-tool-use.mjs` 引入平衡 `{ ... }` 与 PowerShell `@{ ... }` 哈希表解析，消除 `[PSCustomObject]@{ ... }` 与 `Select-Object` 计算属性被误判为无分页 `type` 倾倒文件的问题，同时继续递归审计脚本块与哈希表右值表达式防止绕过。
  - 识别 PowerShell 常用与分页带值参数（`-ErrorAction`/`-ea`、`-WarningAction`、`-TotalCount`、`-Head`、`-First`、`-Tail`、`-Last`、冒号写法及已捕获/过滤变量路径），并保留 GNU `cat` 短参数防绕过校验。

### v1.20.4

- **自更新 UI 重试恢复补丁**：当原地升级遇到 `releaseChanged`（目标版本已落后于线上最新）时自动清掉旧目标缓存、立刻恢复顶栏「检查更新」按钮，并让横幅「重试」及任意更新报错后的顶栏点击直接触发带 `fresh: true` 的重新检查，彻底消除旧版本死循环。

### v1.20.3

- **全栈稳定性、并发可靠性、共享架构除重与门禁加固版**：
  - **热路径与 SQLite 并发加固**：大文件放行钥匙核验 `file_size`/`mtime_ms` 并在单文件失效时归零；新增可重入 `SAVEPOINT` 事务并统一 `meta`、`finishClaudeRead`、会话工作区与 TTL 状态写入的重试与事务保护；修复单轮显式 `/compact` + 缩容双倍计数。
  - **看门狗、KV-Cache 与 Sidecar 运行时**：修复有符号休眠/NTP 回拨时钟漂移、无 `tool_call_id` 回执匹配与 CAS 抢占/忙等重试；活跃任务期间自动推迟后台 `VACUUM` 并修正关停顺序；补齐 SidecarApp iframe 兼容 CSP、修复 macOS 灵动岛置顶状态、断连与压缩失败提示、异步乱序竞态、更新源回显、主面板→灵动岛主题同步及 `probeSingleLoopbackBind` 死锁风险。
  - **共享 `check-identity.js` 与门禁补盲**：抽离零依赖 `context/lib/check-identity.js` 收拢约 2,775 行三份拷贝逻辑；修复 OpenAI 内含 `reasoning_tokens` 计费、`atMs` 时段定价、Claude Code `message.usage`、Battle Mode 误判子代理、空闲 0-`statSync` 与离线 CLI 口径；`verify:pkg` 覆盖扩至 81 个可达模块（含 `/ui/*` 与双端灵动岛）并新增 `files[]`/多文件版本一致性校验，`prefix:budget` 纳入 `metadataTokens` 与自定义 Agent 阻断，`gen-review-brief.mjs` 纳入 `.css`/`.ps1`/`.sh`。

### v1.20.2

- **安全专项加固版（Ed25519 清单离线签名、有界拉取、Windows 防 CWD 劫持与 ReDoS 屏障修复）**：
  - **自更新供应链防伪**：在 `sidecars/dashboard/version-check.mjs` 引入零依赖 `node:crypto` Ed25519 公钥验签。所有第三方镜像/CDN（`ghfast.top`、`gh-proxy.com`、`cdn.jsdelivr.net`）返回的静态 `latest.json` 必须通过 Ed25519 验签才予采信，既保留国内镜像秒更体验又彻底阻断镜像劫持风险。
  - **清单安全拉取与防 OOM**：移除静态清单拉取中的 `redirect: "follow"` 与无上限 `res.json()`，改为 HTTPS 主机白名单受控重定向（最多 2 跳）与流式字节封顶（清单 `64 KiB` / GitHub API `512 KiB`）。
  - **Windows 防 CWD 劫持加固**：移除 `hooks/cli-filter.mjs` 在 Windows 下回退 `cmd.exe`（`shell: true`）的路径，单命令一律优先走纯 `%PATH%` `.exe` 直启并回退至绝对路径 `%SystemRoot%` `powershell.exe`；清除 `sidecars/dashboard/server.mjs` 的 `execSync('powershell ...')`，并统一收口 `watchdog-notify.js`、`executor.js` 的 `%SystemRoot%` 绝对路径与 `cwd: os.tmpdir()`。
  - **ReDoS 校验器加固**：修复 `hooks/filter-rules.mjs` 中 `isSafeRegex` 隔离符屏障的周期错位 `O(N^5)` 绕过漏洞并补充回归测试。

### v1.20.1

- **压后锚点与仓库清理补丁**：修复 `buildPostCompactAnchorText` 在 `summary` 为空时漏读 checkpoint `failureExcerpt` 的问题、同步 `context/ui/diagnostics.html` 版本号至 `1.20.1`，并从 Git 跟踪移除误提交的历史 `docs/` 归档（加入 `.gitignore`）。

### v1.20.0

- **压缩全生命周期升级（`D1`–`D5`）**：`ctx_resume` 补齐用户红线约束与 `task.md` 未完成项、一键复制 `/compact <focus>` 指令（Sidecar + Popout + 灵动岛）、`compactionCount` 簇去重与 `handoff_fresh_window` / `high_reasoning_purify` 分级建议、以及 `PreInvocation` 无感一次性硬锚点回注。

### v1.19.1

- **Windows NTFS `fstatSync(fd)` 安全审查增量读修复**（`context/lib/safety-monitor-audit.js`、`tests/v1.8-safety-monitor-audit.test.mjs`）：
  - 增量扫描活跃 `language_server.log` 时改为先 `openSync` 再调用 `fs.fstatSync(fd)` 读取实时文件体积、`mtimeMs` 与 `ino`（所有返回路径统一 `finally` 关闭 `fd`），彻底消除 Windows NTFS 目录项缓存导致的漏扫与误判 `truncatedRestart`。
- **Antigravity 2.36.0 宿主路径兼容（`ANTIGRAVITY_GEMINI_DIR` 与 `ANTIGRAVITY_EXECUTABLE_DATA_DIR`）**（`context/lib/safety-monitor-audit.js`、`hooks/post-tool-use.mjs`、`context/lib/watchdog-summaries.js`、`context/lib/cache/transcript-locator.js`）：
  - 在安全审查日志发现、brain 路径识别、`conversation_summaries.db` 与逐字稿定位中优先读取严格绝对非 UNC 的 `ANTIGRAVITY_GEMINI_DIR` / `ANTIGRAVITY_EXECUTABLE_DATA_DIR`，兼容自定义宿主数据目录。
- **额度查询 `agy` CLI 路径探测增强**（`sidecars/dashboard/quota-fetcher.mjs`、`tests/v1.19.0-quota-display.test.mjs`）：
  - 兼容小写 `env.path` 并补齐 `%LOCALAPPDATA%\Programs\agy\agy.exe`、`~/.local/bin/agy.exe`、`~/.gemini/bin/agy(.exe)` 候选目录，同时保持 Windows 仅直调 `agy.exe`（零 shell 执行风险）。

### v1.19.0

- **Windows 灵动岛小窗「仅在 Antigravity 内显示」自动隐藏开关**（`sidecars/dashboard/popout-island-win.ps1`、`sidecars/dashboard/server.mjs`、`sidecars/dashboard/popout-window.mjs`、`tests/v1.19.1-island-host-only.test.mjs`）：
  - **事件驱动 Win32 前台跟随（默认开启）**：基于 `SetWinEventHook` 监听前台窗口切换与最小化事件（静默 0% CPU），切到浏览器/其他程序或最小化 Antigravity 后约 90ms 自动收起并隐藏，切回任意 Antigravity 窗口时以 `SW_SHOWNA` **0ms 秒显且绝不抢键盘焦点**；拖拽移动与打开右键菜单期间自动锁定防误藏；
  - **顶栏图标 + 右键勾选双向切换与持久化**：展开顶栏新增窗口图标，右键菜单新增可勾选「仅在 Antigravity 内显示（切程序自动隐藏）」，一键切回全局常驻悬浮；偏好写入 SQLite `meta`（`island_host_only`），通过 `POST /api/popout`（`setHostOnly`）与 `/api/island-stream` SSE 实时同步，并在 Sidecar 与 CLI `--popout` 双路径通过 `AGY_DART_ISLAND_HOST_ONLY` 环境变量安全透传。
- **Gemini 剩余额度实时展示（5h 与周额度）**（`sidecars/dashboard/quota-fetcher.mjs`、`sidecars/dashboard/server.mjs`、`sidecars/dashboard/index.html`、`sidecars/dashboard/ui/*`、`sidecars/dashboard/popout-island-win.ps1`、`context/lib/config.js`、`tests/v1.19.0-quota-display.test.mjs`）：
  - 基于官方 `agy -p "/usage" --output-format json` 构建只读零 Token 消耗的额度协调器（`POST /api/quota`，默认 `quotaWatch: true`，SQLite 持久化、单飞冷却节流与跨重置点自动刷新）；
  - 在右侧 Sidecar 顶栏、Web 伴侣小窗（`?popout=1`）及 Windows 灵动岛内实时展示 5 小时与周额度进度条及重置倒计时，灵动岛内置额度条显示开关图标与右键菜单项（`setShowQuota` 持久化 + SSE 同步）。
- **全新「零号机 Unit-00」配色与顶栏极简收纳**（`sidecars/dashboard/ui/styles.css`、`sidecars/dashboard/ui/theme-init.js`、`sidecars/dashboard/ui/theme-nav.js`、`sidecars/dashboard/index.html`、`sidecars/dashboard/popout-window.mjs`、`sidecars/dashboard/popout-island-win.ps1`、`tests/dashboard-theme.test.mjs`）：
  - 新增第 4 套完整主题配色 **零号机（Unit-00 浅色 / 深海暗夜）**，全链路同步 Sidecar 面板、Win11 DWM 标题栏与 WPF 灵动岛（共 8 套配色）；
  - 精简 Sidecar 吸顶顶栏，移除冗余状态/刷新按钮、压缩保活胶囊宽度，并将配色与浅/深/跟随系统整合为统一的「外观」下拉菜单。

### v1.18.6

- 全面重构 **Windows 原生 WPF 无框灵动岛** 的响应速度、动效帧率与前后端同步链路（`sidecars/dashboard/popout-island-win.ps1`、`sidecars/dashboard/server.mjs`、`tests/v1.13.0-popout-companion.test.mjs`）：
  - **后端聚合接口与毫秒级 SSE 实时推送**：新增鉴权回环接口 `GET/POST /api/island-state` 与 `GET /api/island-stream`（强制 `X-Agy-Dart-Token` 与 Host/Origin 校验、`setNoDelay(true)` 零 Nagle 延迟，切主题/中英文/置顶/保活/焦点变更即时推帧，无客户端 0 定时器开销，`server.close()` 优雅关流防死锁），将原先每 1.5 秒 3 次串行主线程阻塞轮询升级为单路后台实时推送，并兼容旧版服务端 404 自动降级；
  - **零布局重排亚像素矢量渲染 + VSync 天鹅绒弹簧引擎**：将网络、渲染与物理热路径沉入内联编译 C# 5.0（`IslandNetClient`、`IslandShadowVisual`、`IslandShellVisual`、`IslandSpringEngine`、`IslandWin32`），彻底移除 `DropShadowEffect` CPU 软渲与每帧布局抖动，改为亚像素浮点矢量壳体 + 3 层矢量阴影、预排版固定锚点 `PillView`/`ExpandedView`（消除 1px 居中晃动与展开中途水位条收缩）、`RenderingTime` VSync 去重近临界阻尼弹簧（静止自动解绑 0% 闲置 CPU）、过渡期瞬态 `BitmapCache`、0ms 悬停微扩 Peek、忙碌呼吸光晕、顶部边缘磁吸、多屏工作区感知以及 `WS_EX_NOACTIVATE` + `WS_EX_TOOLWINDOW` 不抢编辑器焦点悬浮；
  - **完整回归测试**：新增 `/api/island-state` 与 `/api/island-stream` 鉴权/即时推送/无死锁关服单测，以及 Windows 本机 PowerShell 5.1 C# 5.0 实编译 + WPF `DispatcherFrame` 异步回调与 3 步旧版降级实跑校验。

### v1.18.5

- 精简 **Sidecar 右侧面板吸顶顶栏布局**（`sidecars/dashboard/ui/styles.css`、`tests/dashboard-theme.test.mjs`）：
  - 隐藏日常很少使用的板块跳转胶囊条（`.section-jump-strip`），在侧栏常见宽度下直接省出一整行顶栏高度，同时保留隐藏标签恢复时的自动唤醒刷新逻辑；
  - 侧栏窄宽换行时将状态与自动续温按钮组（`运行中` + `自动续温`）自动右对齐，与下方「悬浮小窗 / Star / 语言 / 主题 / 刷新」工具栏右侧齐平，拉宽至单行可容纳时仍自动两端分布，且完全保持迷你悬浮小窗（`?popout=1`）原布局不变。

### v1.18.4

- 修复 **Windows 原生 WPF 无框灵动岛偶发卡在展开卡片、无法自动收起回胶囊** 的问题（`sidecars/dashboard/popout-island-win.ps1`）：
  - 新增零闲置开销的鼠标边界兜底（`Test-PointerInsideShell` 通过内置 `System.Windows.Forms.Cursor.Position` + WPF `PointFromScreen` 全 DPI 判定，配合 `Schedule-CollapseIfPointerOutside`）：收起成胶囊、已锁定展开或右键菜单打开时完全跳过（0 额外开销），仅在展开且未锁定时复用现有 1 秒定时器兜底检查；
  - 精准补齐 4 条漏触发 `MouseLeave` 的路径：拖拽移动（`DragMove()`）松手后、窗口失焦（`Deactivated`）、侧边面板重复点击「独立小窗」（`focusSeq` 展开后保留 2.5 秒 `FocusHoldUntil`，若鼠标未移入则自动缩回胶囊）、以及取消图钉/双击锁定后自动触发收起；
  - 同步修正 `Recalibrate-CardHeight`，在展开状态下切换中/英文时立即重设可见卡片高度。

### v1.18.3

- 修复**更新检查被 jsDelivr 12 小时强缓存挡住及国内镜像 `.tgz` 下载未生效**的问题（`sidecars/dashboard/version-check.mjs`、`version-update.mjs`、`update-coordinator.mjs`、`ui/app.js`）：
  - 国内源（`cn`）静态清单检查顺序调整为短缓存国内镜像（`ghfast.top` → `gh-proxy.com`）优先，`cdn.jsdelivr.net`（`s-maxage=43200`）降级为第 3 位兜底并标记 `staleProne: true`；手动点击「检查更新」命中 `jsDelivr` 旧版时不再直接短路，会继续探测后续源以发现新版本（若后续源不可达仍优雅回退返回 `current`）；
  - 面板点击「立即更新」（`runPluginUpdate`）现会透传当前更新源 `source` 与界面语言 `lang` 至 `POST /api/update`，生产默认更新器同步接入带异常保护与 `source !== "default"` 判定的语言回退，使国内镜像 `.tgz` 下载（`ghfast.top` → `gh-proxy.com` → `github.com`，全程 SHA-256 校验）与「官方直连」切换真正全链路生效。
- 明确 `skills/agy-dart/SKILL.md` 与 `skills/agy-dart/references/memory-consolidate-playbook.md` 中记忆整理与复盘 CLI 的跨目录调用方式（在目标工作区运行 `node "<agy-dart-dir>/bin/agy-dart.mjs" ... --workspace .`）。

### v1.18.2

- 打通**无框灵动岛独立小窗与右侧 `agy-dart Context` 面板的中/英文双向实时同步**：从右侧面板点击「独立小窗」时自动透传当前面板语言（`/api/popout` 新增可选 `lang: "zh" | "en"`，macOS `framelessUrl` 同步携带 `&lang=`），命令行或未显式传参时自动读取面板持久化语言（`store.getUiLangInfo()`）而不再固定回落英文；在右侧面板切换中文/英文时，已打开的 Windows 原生 WPF 灵动岛会在 1.5 秒内自动热切换文案并重校卡片高度，右键灵动岛切语言也会反向同步回持久化设置。

### v1.18.1

- 空闲守卫拦截唤醒后，重复的 Stop 回调会保留原有缓存起点和空闲起点。普通停止和冷却放行仍会正常更新计时。

### v1.18.0

- 新增**后台空闲唤醒守卫与成本统计**（`context/lib/idle-wakeup-guard.js`、`hooks/pre-invocation.mjs`、`hooks/pre-tool-use.mjs`）：默认开启 `idleWakeupGuard: "block"`（支持 `block` / `observe` / `off` 及 `idleWakeupSpinCooldownSec` 冷却、`idleWakeupDesktopNotify` 提醒），当主会话轨迹上次模型响应后仅出现宿主后台空闲通知时在推理前拦截并避免无效冷读消耗（用户输入、任务完工与未知通知均放行）；同时 `PreToolUse` 会将显式 `NotificationTimeoutSeconds >= daemonAutoPromoteMinTimeoutSec`（默认 1800 秒）的长耗时命令自动补全 `IsDaemon: true`；Sidecar 面板、`ctx_stats` 与 `ctx_doctor` 新增拦截计数与估算节省 Token/美元展示（`f58694b`）。
- 修复 Windows 上拉起原生 WPF 无框灵动岛独立小窗（`sidecars/dashboard/popout-window.mjs`）时因同时传入 `detached: true` 与 `windowsHide: true` 导致 libuv 下发 `DETACHED_PROCESS`（而非 `CREATE_NO_WINDOW`）、使 `powershell.exe` 在执行脚本前以退出码 `0` 静默退出的高危启动回归。Windows 现改用 `detached: false` + `windowsHide: true`（无控制台闪窗、稳定拉起置顶分层透明窗并实时同步本机 API），macOS 保持 `detached: true`，并在 `tests/v1.13.0-popout-companion.test.mjs` 补齐双端回归测试。

### v1.17.0

- 新增**路线 A 零依赖无框灵动岛独立小窗**，彻底去掉浏览器/系统顶部标题栏：Windows 默认启动原生 WPF 灵动岛（`sidecars/dashboard/popout-island-win.ps1`），平时自动收起为精致圆角胶囊，悬停或点击平滑展开为同心圆角监控卡片，配备**横向玻璃温度计上下文水位条**、高分屏动态高度校准（零按钮裁切）、环境变量直传鉴权 Token（绝不进命令行参数）、实时自动跟随/保活调控与一键复制交接单；macOS 启动原生无框 `NSPanel + WKWebView` 浮窗（`sidecars/dashboard/popout-island-mac.js`）；Linux 或指定浏览器无缝回退 `--app=` / Firefox（同步温度计样式）。
- 仪表盘与独立小窗全面升级为**三档正交主题循环**：**马卡龙（默认）→ S19 樱花粉雪奶昔 / 深莓暗夜樱花（全粉莓蜜桃零绿）→ 经典**，与浅色/深色（Mocha）正交组合共 6 套配色；支持防白闪初始化、思源黑体等宽数字、WCAG AA ≥ 4.5:1 对比度、樱花粉雪专属近 N 轮命中图例及 Win11/灵动岛实时同步。

### v1.16.1

- 将 `agy-dart_fast` 全部 4 个工具的 `maxChars` / `maxVerifyChars` Schema 统一改为 `{ type: "integer", minimum: 1 }`（移除前置 `maximum` 硬拒绝，改由运行期软夹紧与 `<=8.8 KB` 线缆封顶兜底），将 `batch_search` / `run_checks` 的非数值回退统一对齐为 `clampIntWithDefault`，并在工具描述、`rules/AGENTS.md` 与 `skills/agy-dart/SKILL.md` 补齐 `<=8800` / `<=7500` 上限说明（#12）。
- 在 `rules/AGENTS.md`、`skills/agy-dart/SKILL.md` 与 `skills/agy-dart/references/error-playbook.md` 补齐 Antigravity `fast-eager` 模式下直调 `mcp_agy-dart_fast_*` 需携带宿主必填参数 `toolSummary` 的提示与 `tool-loading lazy` 切换建议，不污染 MCP `inputSchema.required`（#11）。
- 更新 `rules/AGENTS.md` 显式向工作区规则与用户全局规则让渡优先级，将 `agy-dart_fast` 相对 `&&` 命令链的优先范围收口至工作区内只读搜索与短检查（外部 worktree 与构建测试链交由 `run_command`），并为独立验证/评审复跑已通过检查或 diff 补充显式豁免（#13）。
- 为 `scripts/targets/dsh.mjs` 的 `ownedRange()` 增加零依赖 YAML 1.2 语义等价比对回退，修复 DSH 宿主重序列化 `cordis.patch.yml`（如 `args: [ '...' ]`、结束标记前空行、块/流/引号/键序差异）导致后续 `install` / `doctor` / `uninstall` 误报 `Conflicting agy-dart DSH patch block` 的问题，同时继续严格拦截语义篡改、受管块内注释、重复键、Tab 缩进、锚点/标签及损坏标记（#14）。

### v1.16.0

- 为 `read_file` 读去重热记忆衰减窗口新增第三维——**距上次读取后累计新增 Token 数**（`readDedupMaxDeltaTokens`，默认 `50000`，环境变量 `AGY_DART_READ_DEDUP_MAX_DELTA_TOKENS`，设 `0` 关闭）：兼容 Antigravity（`PLANNER_RESPONSE`）与 Claude Code（`assistant` / `message.usage`，隔离 `isSidechain`），支持 Turn-0 自动回填、压缩边界自动重置、Antigravity 放行热路径零额外开销与 SQLite Schema v156 幂等升级，并在 `ctx_doctor` 与诊断卡片同步展示。
- 新增原地编辑失败自动预解锁单次重读（`armReadBypassForPath`）：当 `edit_file` / `replace_file_content` / `apply_edits` 等因文本漂移匹配失败时，自动为失败文件预置一次即时重读放行，避免多撞一次 2-strike 拦截，同时严格排除 `dryRun`、用户取消与策略/校验中止场景。

### v1.15.2

- 修复悬浮小窗（`?popout=1`）在提示词缓存过期或窄余量状态下右侧文案向左溢出、与左侧「缓存 TTL」重叠的问题，提供小窗专属精简状态文案（悬停仍保留完整档位与提示）及防溢出省略保护。
- 固定小窗上下文标题单行排版、隐藏 Firefox/Chromium 数字输入框原生微调箭头、统一 TTL 状态数字的思源黑体等宽特性，并将小窗默认高度微调至 `200px`，避免高分屏触发纵向滚动条遮挡底部快捷交接按钮。

### v1.15.1

- 多子仓工作区的开场快照会优先提取核心验证脚本并共享未用满的目录预算，避免排在前面的子项目占满篇幅后把后续项目截断。
- 移除 `rules/AGENTS.md` 中重复的无条件 `/plan` 审批提示，编辑审批完全遵循工作区自身规范。

### v1.15.0

- 目录索引支持按文件模式筛选并限制文件数。检索支持双字中文词，摘要围绕命中位置生成，并可展开相邻文本块。
- Git 彩色词级差异保留原生输出。深层文件被外部修改后，重复搜索会重新验证结果，无法验证完整范围时会重新搜索。

### v1.14.1
- 短构建日志会保留第一条警告，包括解码回退和进度行里的超时原因。长日志预览优先保留诊断上下文，采集不完整时会标明缺口。
- 批量读取和搜索会给各项结果分配空间。即使十条检查里九条成功，预览和检查点也能保留失败命令及原因。
- 上下文执行预览会保留首尾线索，搜索按实际返回的命中分页。交接简报优先列出失败检查，限长读取会保留恰好落在窗口起点的完整记录。
- Windows 下，同一目录的长文件名和 8.3 短文件名现在会被识别为同一位置，编辑保护和项目记忆维护都能正确处理这两种写法。

### v1.14.0
- **缓存命中率口径对齐与 >2 MiB 全量防失真**：消除 `transcript_full.jsonl` 超过 2 MiB 仅尾读导致前半段高命中轮次被截掉的问题——按三档加载（优先同目录 ≤4 MiB 精简 `transcript.jsonl` + 锚点校验与边界就地拼接 → 无精简文件时走 64 KiB 分块流式 `readTranscriptFullLight` ≤32 MiB 且保留真实字节/token 归因 → 超 32 MiB 回退尾读），同时通过非破坏性尾覆盖保留完整 `checkStatus` 报错摘录与失败优先规则；将未上报缓存读数（`cacheReadReported === false`）从命中率分母、成本节省与失效计数中剔除并单独标出（支持单/多会话、ASCII/Markdown 与面板中英文悬浮详情和中性标识），并按主会话/子代理隔离就地去重重复 `step_index`。
- **多源静态更新清单（`latest.json`）与国内镜像回退**：检查更新优先读取 `jsDelivr` / 国内镜像 / GitHub raw 静态清单（免受 GitHub API 限流），下载安装包支持多镜像自动回退与严格 SHA-256 校验，并在面板顶栏提供「自动 / 官方直连 / 国内镜像」一键切换。
- **悬浮小窗支持非 C 盘浏览器自动识别**：Windows 下除默认安装目录外，自动查询注册表 `App Paths` 识别安装在 D/E 盘等任意盘符的 Edge / Chrome / Brave / Chromium / Firefox，并支持通过 `popoutBrowserPath` 或环境变量 `AGY_DART_POPOUT_BROWSER_PATH` 指定便携版/自定义路径。

### v1.13.2
- **交接指令称呼可自由切换（回应 #10）**：在右侧面板「交接简报」抽屉新增称呼选项——默认保留「宝宝 / Sweetie」，同时新增中性鼓励称呼（「伙伴 / Partner」「战友 / Wingman」）、适合工作协作与截图分享的「无称呼」，以及最多 24 字的「自定义称呼」（自动清洗特殊符号与首尾标点，留空按无称呼处理）；指令开头与交接单首句约束同步联动，并经 SQLite 持久化自动同步到悬浮小窗。
- **悬浮小窗支持 Firefox 浏览器**：未安装 Edge / Chrome / Brave / Chromium 时自动回退到 Firefox，也可通过 `popoutBrowser: "firefox"`、环境变量 `AGY_DART_POPOUT_BROWSER=firefox` 或 `agy-dart popout --firefox` 指定，全程使用独立防节流与无工具栏配置档，不影响日常浏览器。
- **全链路安全边界与防误改加固**：加固 `apply_edits` 工作区边界与符号链接逃逸拦截、跨进程并发写协调、CAS 冲突保护、非 UTF-8 文件防损与安全回滚；补强 `batch_search(git)` 选项绕过防护、Hook 引导防目录/符号链接劫持、`cache-audit` 默认跳过未受信任工作区 MCP 探测、`install.mjs` 固定 ripgrep 14.1.1 + SHA-256 校验、自更新路径穿越检查以及凭据/代理 URL 脱敏。
- **缓存、上下文、看门狗与记忆库稳定性升级**：统一模型计价与 TTL 校准口径、消除 ReDoS 隐患、修复 Battle Mode 主对话被误判为子 Agent、加固 `ctx_resume` 8.8 KB 预算与子会话回溯、将时间范围推入 SQL 搜索过滤、完善远程告警去重与重试、实现看门狗空闲轮询零磁盘 `statSync`，并补齐 `memory apply --dry-run` 与 `memory prune` 路径保护。

### v1.13.1
- **切出 Antigravity 写文档时悬浮小窗不再假死**：彻底修复切到其他软件（如写 Markdown、看浏览器）后置顶小窗停止刷新的问题——为小窗启用独立防节流/防遮挡浏览器配置档并关闭休眠标签与效率模式，引入同源 Web Worker 1 秒心跳持续驱动数据轮询与缓存倒计时，移除小窗模式下的隐藏跳过，增加 6.5 秒挂起请求自动超时抢占与唤醒自愈，并在连续刷新失败时高亮刷新按钮提示。
- **修复重开悬浮小窗偶发双窗与冷启动置顶超时**：切新端口启动时自动关闭残留旧小窗并在窗口定位阶段自动去重，屏蔽独立配置档异常退出后的恢复弹窗，同时放宽 Windows 冷启动定位超时以提升首次置顶成功率。

### v1.13.0
- **一键呼出自动跟随的极简悬浮小窗**：点击面板顶栏「↗ 悬浮小窗」（或运行 `agy-dart popout`）即可弹出靠右置顶的迷你伴随窗口，跨窗口切换对话或发消息时自动跟随，一屏看清当前上下文水位、提示词缓存 TTL 进度条与快捷续温，并支持一键复制交接指令和实时简报，不用一直占着完整侧边栏。
- **根治偶发“显示 0 上下文”抖动**：自动过滤后台 `agy` CLI 无头测试会话与延迟识别的子 Agent 抢占，增加 Windows 写入 transcript 瞬态文件锁/空读宽限，并消除切对话瞬间进度条闪现 `0%` 的现象。
- **记忆库自动整理、日志模板折叠与多端加固**：新增 `agy-dart memory prune` 确定性清理与重复坑点合并，增强终端刷屏日志与堆栈模板折叠（稳守 8.8 KB 上限并保护关键报错行），为 1M 超大窗模型扣除预留输出水位，并完善 DeepSeek Harness 压缩缓存失效与面板事件循环耗时诊断。

### v1.12.1
- **切换窗口秒级刷新，不再卡 2–3 秒**：消除了面板加载时同步查询造成的短暂卡顿，并加快了左侧栏切对话、跨项目切工作区以及切回应用时的刷新响应，切过去就能立刻看到当前窗口的最新数据。
- **卡片先到先显，多窗口来回切更顺手**：不再等所有接口全回来才一起显示，切窗时立刻取消旧窗口还没跑完的请求，并扩大优化了多窗口缓存，反复切窗更丝滑、不串数据也不重复刷屏。

### v1.12.0
- **记忆库体检与安全整理（`agy-dart memory audit`）**：一键检查跨窗口记忆库是否快写满、有没有过期任务、失效文件路径或重复坑点，并提供带并发锁与自动脱敏的安全写回工具，不增加任何首轮 Token 开销。
- **跨会话自动复盘（`agy-dart audit retro`）**：几秒内只读扫描最近多场对话，汇总哪些文件反复改错、用户高频纠偏点、常见报错和缓存表现，自动生成紧凑摘要、规则补丁建议，还支持导出零外链离线 HTML 报告。

### v1.11.0
- **零大模型跨窗口记忆库（默认关闭）**：对话结束、换窗交接或归档时，自动把关键决策、踩坑根因和修改记录脱敏存成纯文本 Markdown，新窗口可直接按需搜索回忆，不占首轮提示词额度。
- **看门狗远程消息推送（默认关闭）**：支持 Webhook、Telegram、飞书、钉钉、Bark、ntfy 六种单向推送，对话卡死、额度临警或续温耗尽时第一时间通知手机，只发脱敏摘要、绝不外发代码和聊天内容，可在右侧面板直接配置并测试。
- **换窗交接保留中途红线要求**：你在对话中途强调过的禁令与约束会自动原样保留进交接简报，防止 `/compact` 压缩或新开窗口后 AI 忘掉之前的红线。
- **中等文档直读自动截取前段（默认关闭）**：可选开启后，直接读取几十 KB 的普通文档/配置时会自动改读安全前段，省去一次“先被拦、再重读”的往返。
- **安全审查避坑提示 & 省轮次小技巧**：在后台安全审查告警中补充了常见高敏命令避坑建议，并在技能说明里加入用 `contextLines` 减少“先搜再读”往返的提示。

### v1.10.7
- **全面遵守 `.antigravityignore`**：启动快照、代码热点分析和批量搜索统一跳过忽略目录，不再把归档文件或无关目录扫进上下文。
- **修复 Windows 检查命令引号截断**：含复杂引号或换行的检查命令不再经过 `cmd.exe` 二次拆解，避免命令报错或留下脏文件。
- **减少 PowerShell 误拦截**：统计管道（如 `Measure-Object`）和常见循环变量不再被误判成刷屏日志拦截。

### v1.10.6
- **精简默认安装包体积**：将离线配额查账工具放回 `--with-devtools` 可选开发工具组，默认安装更轻量，原有思考成本统计和烧额提醒全部保留。

### v1.10.5
- **思考成本明细与分模型均价表（`agy-dart audit quota`）**：单独拆出深度思考（Thinking）的 Token 和估算花费，并按模型汇总单次对话均价，一眼看出是否因一直挂着高推理档位在烧额度。
- **高推理烧额提醒**：当单场对话的思考 Token 和成本占比同时偏高时，在界面弹出一次温和提醒（不污染对话上下文）。

### v1.10.4
- **修好测试通过后状态栏仍卡红的问题**：重跑测试耗时变了、或者顺手跑了 `git status` 等查看类命令时，面板不再把旧失败挂着不消，只有真正的测试/构建失败才会继续提醒。
- **切项目窗口时面板自动跟着走**：切换工作区或打开新对话后，右侧面板会自动解绑旧窗口并切到当前项目，不再停留在上个项目的旧数据上。

### v1.10.3
- **新增额度查账工具（`agy-dart audit quota`）**：离线一眼查清最近花掉的额度去哪了——拆清 Gemini 和 Claude/GPT 两个额度池的消耗、是否误用自定义 Agent 触发了 4 倍扣费，以及后台安全审查占了多少。
- **软件关掉后监控进程自动退出**：Antigravity 关闭或崩溃后，右侧面板后台进程会自动优雅退场，不再偷偷常驻占内存（升级或续温进行中会等完成再退）。

### v1.10.2
- **识别“短间隔缓存突然掉零”并暂停白续温**：如果服务端在很短时间内频繁把缓存清零，面板会直接标出提示，并自动暂停白花钱的自动续温（手动点「续温 1×」不受影响）。

### v1.10.1
- **移除内置自定义助手，彻底避开 4 倍扣费**：删掉自带的自定义子助手，防止在新版 Antigravity 中误触发 4 倍额度扣费；平时直接用主会话或官方内置助手即可，全部加速工具照常生效。
- **体检工具新增 4 倍扣费风险扫描**：跑缓存体检时会自动扫出本机里还在启用、可能触发 4 倍扣费的自定义 Agent 并给出提醒。

### v1.10.0
- **整体更轻快、本地库支持一键瘦身**：优化了钩子和历史记录读取速度；右侧面板新增「无损压缩库」按钮，也能在空闲时自动回收数据库碎片，不删任何记录。
- **面板体验打磨**：修复拉窄侧边栏时偶尔卡顿和顶栏太挤的问题，所有核心开关都会标明当前是配置文件还是环境变量生效，代码结构也拆得更清晰便于维护。
- **缓存体检支持只看当前项目**：新增 `--workspace-only` 参数，单项目体检时不再被本机其他全局插件的提示刷屏。

### v1.9.4
- **全面安全与稳定性加固**：修完一轮完整审计发现的 23 处细节隐患——多工具（Codex / DSH）安装卸载更稳妥、自动更新强制校验哈希且支持失败自动回滚、大日志截断后不再弄丢末尾报错原因，后台配置读取次数也大幅下降。
- **面板与卡片细节修补**：修复取消读文件后缓存没清掉、快速搜索时旧结果盖掉新结果的问题，并提升了暗黑模式输入框文字的清晰度。

### v1.9.3
- **右侧面板新增暗黑主题（感谢 `@Ansg2022` 贡献 #8）**：支持跟随系统深浅色、左键一键切暗黑/浅色、右键恢复自动，打开时直接呈现暗黑底色不会闪白屏。
- **顶栏新增快速跳转**：面板顶部加了分节快跳标签，点一下就能直达对应区域，窄侧边栏下也能整齐折行不截断。

### v1.9.2
- **聊天诊断卡片更安全好用**：修复点卡片刷新时误清空统计的问题，安全告警卡片会直接显示具体原因和建议。
- **大文件与多会话稳定性修复**：补齐超长对话历史和本地接口的安全超时，修复批量改几十个文件时失败记录丢失，以及多宿主升级残留旧文件的问题。

### v1.9.1
- **开场更省 Token、安装包更小**：精简了自带规则与排错手册的冗余字数（读排错文档一次直省约 36%），同时不再把仅用于 GitHub 展示的图文复制到本机插件目录，体积更轻巧。

### v1.9.0
- **全面适配 Gemini 4 缓存计价**：同步更新 Gemini 4 各档位的 95% 缓存折扣、起步门槛和成本算法，面板里的命中率和省钱估算更准确。
- **聊天里直接显示交互式诊断卡片**：新版 Antigravity 中查看统计或健康状态时，直接在聊天框展示可刷新的小卡片，同时给模型传极简摘要省字数，还支持一键直达右侧面板。
- **历史对话再多也不卡**：面板和卡死监控优先直连软件本地接口查询状态，聊上千个窗口依然流畅；同步优化了按行读大文件、多智能体 `/swarm` 隔离和钩子响应速度。

### v1.8.2
- **读单个大文件彻底躲开后台云端审查，开场更省字数**：AI 看单个大文件时，插件先免费递上带行号的目录，再让 AI 直接用 Antigravity 自带的分段读文件功能（完全不触发后台云端审查，不再绕弯调插件工具）；只有同时读多个文件、批量搜代码或一次改多个文件时才合并打包，并顺手精简了自带规则，开场再省一点额度。
- **后台偷烧新增桌面弹窗，换新对话只要 2 步**：面板新增「**偷烧弹窗提醒：关/开**」（默认关闭，开启后每 15 分钟最多提醒一次防刷屏），一旦检测到后台正在狂烧或连续报 429 立刻弹窗提醒；进度条旁也加了大白话提示，对话太长时顺手提醒你适时换窗省额度；点「**整理进度，换新对话**」会自动复制交接摘要，照着 2 步提示贴进新对话就能接着干。
- **修好后台偷烧偶尔漏算字数的问题**：如果一次耗时的后台重审正好跨了两次统计刷新，以前偶尔会把字数记成 `0` 或漏记原因，现在能完整接上，账目不再算漏。

### v1.8.1
- **面板里的「后台偷烧」卡片全改成大白话**：去掉难懂的英文和原始数字——最上面置顶「现在怎么做」操作指引，耗时换算成 `14 分 15 秒`，Token 换算成「万」，触发原因全汉化，按钮也改成直观的「整理进度，换新对话」和「复制排查证据（已去隐私）」。
- **修好窄侧边栏挤版和状态区分**：解决侧边栏拉窄时标题折成三行、标签被截断、摘要重复显示的问题；同时把「前 5 小时烧过但近 5 分钟已平稳（淡黄 `刚有偷烧 · 已平稳`）」和「此刻正在狂烧（红色 `正在偷烧额度`）」区分开，没重启丢记录时自动隐藏多余提示。

### v1.8.0
- **新增「后台偷烧额度」监测，重启也不丢账本**：自动读取 Antigravity 桌面端和命令行的本地日志，按分钟把后台审查记录存进本机，重启软件清空日志也不会丢现场。平时没异常时在面板安静收成一行；一旦出现连续 429 报错、反复重审大段对话，或快撞上 5 小时额度红线，面板自动展开提醒，支持一键换新对话或复制去隐私后的排查报告（命令行也可跑 `node bin/agy-dart.mjs audit safety` 查看）。
- **读项目外的大文件不再误招后台重审**：以前 AI 读当前项目以外的大文件时，插件会引导改用外部工具，容易误触发几十万字的后台重型审查；现在改为先递目录、再让 AI 直接用自带工具分段读，既省额度又躲开误审，换窗交接摘要也会提醒断开重审循环。
- **修好部分 Antigravity 版本发消息时崩溃的问题**：默认关闭往聊天框直接插提示横幅的做法，避开部分软件版本的崩溃问题；右侧面板的缓存倒计时、卡死监控和桌面弹窗照常工作。
- **修好新开对话偶发「找不到项目目录」的报错**：插件现在会自动记住当前打开的项目目录，切换项目窗口也会跟着刷新，不用每次手填路径；多窗口同时活跃、拿不准是哪一个时仍会安全拦住，防止跨项目改错文件。

### v1.7.8
- **新增可选的「自动更新」开关（默认关闭）**：面板顶栏加上了「**自动更新：关/开**」按钮。开启后，启动和每 6 小时会自动检查同大版本的新发布，验完安装包在后台静默升级；会自动避开正在进行的缓存续温，万一某个版本升失败也不会反复死磕，升完重载后会弹一次可关闭的提示。

### v1.7.7
- **新增支持 DeepSeek Harness（`--target dsh`）**：除了 Antigravity、Claude Code 和 Codex，现在也能一键装到 DeepSeek Harness，自动配好防盲读和日志瘦身，还能跑 `node bin/agy-dart.mjs dashboard` 在浏览器里单独打开监控面板；对 Antigravity 用户零影响，不多占任何额度。
- **已归档的对话自动暂停续温和提醒**：旧对话归档后自动停掉后台续温、手动预热和桌面弹窗，不再白花额度；以后取消归档会原样恢复，不丢状态。

### v1.7.6
- **面板新增一键在线更新**（感谢 [@bestmulicc](https://github.com/bestmulicc) 贡献，[#5](https://github.com/zou172866/Antigravity-agy-dart/pull/5)）：右侧面板打开时会自动检查有没有新版本，点顶栏「**检查更新**」/「**立即更新**」就能原地升级，不用再开终端敲安装命令（不想启动时检查也可在配置里关掉）。
- **升级先校验、失败自动还原，保留个人配置**：优先下载带完整性校验的发布包，遇到文件被占用会自动回滚恢复原版；升级完自动刷新面板，你本地自建的 `rules/*.local.md`、工具模式和同步副本都会保留。

### v1.7.5
- **面板新增一键「续温 1×」按钮**：缓存倒计时旁边可以直接手动点一次续温。就算平时关着自动续温也能随时点，而且不扣自动续温次数（防连点，发送失败也不白算）。
- **快过期时不白续，倒计时统一**：缓存只剩最后十几秒、来不及送达时会自动放弃续温以免白花 token，改弹桌面提醒；面板、后台监控和弹窗提醒统一用同一个倒计时，不再两边对不上。如果缓存其实已经失效，也会及时停手不再空续。

### v1.7.4
- **交接指令话术更自然**：点「复制给当前窗口的交接指令」时，中英文模板加上了更亲切的开头称呼（中文「宝宝，」、英文 `Sweetie,`），并让 AI 生成的交接单直接按同样开头起笔，依然只吐正文、不带废话。

### v1.7.3
- **自动续温支持自选间隔**：全局和单个窗口都能选 **动态（自动估算）**、**固定 4 / 9 / 15 分钟** 或 **自定义（1–60 分钟）**，单窗口改完点「随全局」即可恢复默认；原有的省钱保护（次数上限、对话太短不续、缓存失效即停、跳过后台子任务）照常生效。
- **修好测试超时误报和面板误判通过**：命令只是跑超时了，不再误报“AI 在反复改错”；只跑过无关测试或单个用例，不会盖掉之前失败的完整测试；后台测试报错后就算改了别的文件也不会漏掉；测试日志太长被截断、看不清哪条没过时，面板会一直提醒重跑，不会当成已通过。
- **换新对话更好交接，缓存失效原因更清楚**：换窗或压缩前可一键复制更干净的进度摘要（自动打码密钥和口令），面板也能更准确标出为什么没命中缓存。

### v1.7.2
- **给插件自带说明「瘦身」，新增 Skills 体检命令**：把示例脚本和排错手册拆成用到再读，平时不白占开场上下文；新增 `node bin/agy-dart.mjs audit skills`，一键查出本机所有已装 Skill 各自占了多少开场额度、有没有把大段资料全塞进主说明里。
- **自带的两个轻量子助手更省输出** _（后续为规避 Antigravity `1.5.17+` #1890 的 4× 自定义 Agent 配额扣费已移除，推荐改用默认主会话或内置 `self` / `research`）_：内置的改代码助手（`dart-coder`）和审查助手（`dart-reviewer`）继续保持轻装上阵（不额外背一堆工具和全局规则），现在跑快速检查也会自动精简输出，减少把超长日志直接倒进对话。

### v1.7.1
- **修好面板「已挡废话」一直显示 0 的问题**：以前按段读代码、批量搜代码、精简检查输出省下来的字数没记进面板，现在按实际省下的大小如实统计，多开窗口也不会算串或重复计数。
- **后台子任务省下的额度汇总到主对话**：存长文档、批量查资料以及子任务省下来的 token，现在统一归到主对话里展示，账目更准。
- **修好 Windows 下部分命令没被精简的问题**：像 `npm --prefix`、`pnpm -C`、`yarn --cwd` 以及带 `--` 参数的命令，现在在 Windows / PowerShell 下也能正常过滤刷屏日志。

### v1.7.0
- **拦住整篇硬读大文件时，顺手把目录递给 AI**：AI 第一次想整篇读大代码文件被拦下时，插件会直接附上一份带行号的函数和类清单，AI 不用再多问一轮目录，直接挑要看的那几行去读。
- **新增统一命令行工具，支持装到 Claude Code 和 Codex**：用 `node bin/agy-dart.mjs` 可安装到 Antigravity、Claude Code 或 Codex，还能直接查看代码大纲、对比不同对话花了多少 token；同时内置了轻量的改代码 / 审查子助手，并加强了多项目隔离和 Node.js 环境检查。

<details>
<summary>展开查看更早版本更新记录（v1.1.0 – v1.6.0）</summary>

### v1.6.0
- **常用 4 个工具改为直连，修好多文件修改偶发丢内容**：把最常用的 4 个功能（批量搜、看大纲、改文件、跑检查）改成直接预载，避开以前偶尔把多文件改动清空的坑；另外 8 个处理大日志的工具继续用到再加载，省开场额度。
- **修好自动续温偶尔失效，后台子任务不再乱续温**：更新插件后后台面板会自动重启，不再被旧进程卡住；`/boost`、浏览器、工作流派出去的后台子任务和已经关掉的旧对话，一律不再发续温请求，也不再挤占面板顶部状态栏。
- **后台子任务读文件直接放行，防止 AI 误改插件自身**：子任务读大文件或重读文件不再弹红字卡住；漏传路径误落进插件安装目录时直接拦住，防止误搜或误改插件自身。
- **支持终端一行命令直装**：不用手动克隆仓库，复制一行 PowerShell 或 Shell 命令就能装好。
- **其他优化**：短检查省下的输出额度会自动让给真正报错的长堆栈；限制 Git 只读查询，防止陌生仓库偷跑外部命令；修好 Windows 退出卡死；升级保留个人规则（`rules/*.local.md`），补齐安全说明与深浅色架构图。

### v1.5.4
- **点击提醒直达对应会话**：点右下角弹窗或右侧面板里的跨窗口告警，自动切出对应项目窗口并跳进那段对话；面板新增多窗口会话切换栏。
- **按需续温**：开启后，主对话会在缓存快到期前发送续温请求；面板可调整每段对话的次数，发新消息后重新计数。
- 把当前上下文用量、缓存倒计时和已拦废话量放大移到面板第一栏。

### v1.5.3
- **多窗口弹窗标明项目与对话标题**：右下角提醒和面板告警直接显示目录名（如 `work/agy-dart`）与会话短标题，不露聊天正文。
- **上下文快满了弹窗提醒**：接近上限时右下角提醒一次，跑完 `/compact` 自动重置。

### v1.5.2
- 加快读文件与新对话启动；支持提取几千行 `.html` / `.astro` 和 `.dart` 的代码目录；修 Windows 下 Python / PowerShell 中文乱码，面板切后台自动停刷。

### v1.5.1
- 补全中文面板漏译词；调准文件修改后的拦截建议。

### v1.5.0
- **读取模型实际缓存过期时间**：按近期使用记录读取当前模型的实际缓存过期时间（如 5 分钟或 15 分钟），新开对话直接沿用。
- 新增可选的缓存临期桌面提醒（过期前 1 分钟弹窗），命令行加入自动续期成本测算。

### v1.4.0
- **卡死检测与抢救摘要**：后台发现对话长时间转圈不出字时（避开长打包和电脑休眠），面板标红指出卡在哪一步，并自动生成进度摘要（改过的文件、最后执行的命令、当前步骤），可一键复制去新对话继续。

### v1.3.1
- 跑完 `/compact` 压缩后立即可重读文件；读 4 KB 以下的小段代码免拦截；长报错日志额外保留中段报错行。

### v1.3.0
- **分档放行读文件**：普通代码放宽到 45 KB（800 行）、`.patch` 补丁放宽到 128 KB 直读，刷屏日志维持 16 KB 拦截；超限重试一次放行，审补丁和子代理不再卡住。
- 支持列出 `.patch` 改动目录，精简 `git diff` 时保留上下文行。

### v1.2.2
- **长任务不断流**：去掉中途催用户 `/compact` 的旧规则，超过 1 分钟的测试、打包和后台服务直走原生后台通道。
- 挡住误读 `.env`、修 Windows 特殊符号与残留子进程等 42 项问题。

### v1.2.1
- 多文件同时修改出错自动回滚，修路径与命令参数等 76 项稳定性问题。

### v1.2.0
- 配置统一存进 `~/.agy-dart/config.json`；本地面板接口加安全校验；**超大 JSON 自动提取结构、首尾样本与报错项**；新增 `gh`、`kubectl`、`terraform`、`playwright` 输出精简与交接摘要。

### v1.1.0
- **终端输出自动瘦身**：自动清掉 `git`、测试、打包、安装命令里的进度条和刷屏内容，原文存本地备查。
- 同文件未改动防重复读取；AI 反复改错原地打转时给出界面提示；抓网页时禁止访问本机和内网地址、日志密钥自动打码、面板一键清理旧数据。

</details>

---

## 在其他 AI 工具里使用（CLI 命令行）

`node bin/agy-dart.mjs` 默认装到 Antigravity，也可以加上 `--target` 装到其他工具（安装时会自动记一份还原清单在 `~/.agy-dart/` 里，以后卸载能干净恢复原样，不会弄乱你原来的配置）：

```bash
node bin/agy-dart.mjs install                        # 装到 Antigravity（默认）
node bin/agy-dart.mjs install --target dsh           # 装到 DeepSeek Harness（可选 --profile <名称> 或 --mcp-only）
node bin/agy-dart.mjs install --target claude        # 装到 Claude Code
node bin/agy-dart.mjs install --target codex         # 装到 Codex
```

几个顺手的命令行小工具：

```bash
node bin/agy-dart.mjs dashboard                      # 在浏览器里单独打开监控面板
node bin/agy-dart.mjs audit safety                   # 查最近有没有后台“偷烧额度”
node bin/agy-dart.mjs audit skills                   # 体检本机已装 Skill 各自占了多少开场额度
node bin/agy-dart.mjs outline <文件>                 # 查看大文件的函数/类目录（带行号）
node bin/agy-dart.mjs session <ID>                   # 看某次对话花了多少 token
node bin/agy-dart.mjs compare <前> <后>              # 对比两次对话的消耗
```

---

<details>
<summary><strong>开发者本地自检（改插件源码后用）</strong></summary>

```bash
npm test                                           # 跑全套测试
npm run verify:pkg                                 # 检查安装包文件完整性
npm run prefix:budget                              # 估算 Antigravity 首轮占用与全量工具占用
npm run brief:check                                # 检查 AI_REVIEW_BRIEF.md 里的行数和测试数是不是最新的
node scripts/cache-audit.mjs --workspace . --no-live
node bin/agy-dart.mjs audit skills --workspace .   # 检查本机已装 Skills 的开场上下文占用和文件拆分情况
npm run cache:simulate
```

改了源码文件或增删测试后，记得顺手同步下面三处，不然本地自检会报错：
- **打包清单**（`scripts/install.mjs`）：新增或删除文件后，同步改 `RUNTIME_FILES`（默认安装的文件）或 `DEVTOOLS_FILES`（加 `--with-devtools` 才装的文件），否则 `npm run verify:pkg` 会拦截。
- **测试总数**（`tests/v1.2-hardening.test.mjs`）：增删用例后，把里面写死的 `computeBriefMetrics(ROOT).testCases` 数量改成和 `npm test` 一致。
- **审阅简报**（`AI_REVIEW_BRIEF.md`）：改完核心代码或测试后，跑一遍 `node scripts/gen-review-brief.mjs --write` 自动更新行数和测试数，再用 `npm run brief:check` 确认通过。

</details>

---

## 致谢与开源协议

感谢 `INK-Q/agy-fast` 的贡献者。批量编辑会在写文件前校验验证命令，搜索长行时会围绕命中位置截取片段，检查失败时会保留长日志的首尾。这三处实现都借鉴了该项目。[对应的上游源码与许可说明](THIRD_PARTY_NOTICES.md#11-ink-qagy-fast-mit-license)

`daoif/tokless` 为 v1.7 的代码大纲、读取大文件时的大纲提示、分角色工具权限、会话用量对比和多宿主安装提供了参考。结构化日志压缩借鉴了 `headroomlabs-ai/headroom` 的 SmartCrusher，定期清理过期数据的思路来自 `antigravity-panel`。[设计来源与本地实现](THIRD_PARTY_NOTICES.md#additional-design-references)

[MIT 协议](LICENSE) 开源。部分代码整合改造自同为 MIT 协议的 [INK-Q/agy-fast](https://github.com/INK-Q/agy-fast) 与 [Domush/antigravity-plugin-context-mode](https://github.com/Domush/antigravity-plugin-context-mode)，完整第三方声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## Star History

<a href="https://www.star-history.com/?repos=zou172866%2FAntigravity-agy-dart&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/image?repos=zou172866/antigravity-agy-dart&type=date&theme=dark&legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/image?repos=zou172866/antigravity-agy-dart&type=date&legend=top-left" />
    <img alt="Star History Chart" src="https://api.star-history.com/image?repos=zou172866/antigravity-agy-dart&type=date&legend=top-left" />
  </picture>
</a>
