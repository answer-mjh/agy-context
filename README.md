# Antigravity Context

**中文** · [English](README.en.md)

为 Google Antigravity 打造的上下文洞察插件。把每一次请求的上下文组成、Token 消耗、时间线演化、文件与命令活动，以及多 Agent 编队，集中展示在同一个面板里。

- 零第三方依赖、零构建步骤，直接运行在 Antigravity 内置的 Node.js 运行时上
- 中英双语一键切换，自动跟随 Antigravity 深色 / 浅色 / 高对比度主题
- 数据全部来自本机的 `~/.gemini/antigravity`，不联网、不上传
- 衍生自 [dsh-context](https://github.com/bowenliang123/dsh-context)（Apache-2.0，见 [NOTICE](NOTICE)）

![上下文洞察](docs/screenshots/insights.png?v=2)

## 目录

- [功能](#功能)
- [截图](#截图)
- [安装](#安装)
- [使用](#使用)
- [核心指标说明](#核心指标说明)
- [更新日志](#更新日志)
- [与 dsh-context 对比](#与-dsh-context-对比)
- [已知限制](#已知限制)
- [工作原理](#工作原理)
- [目录结构](#目录结构)
- [开发与测试](#开发与测试)
- [常见问题](#常见问题)
- [许可证](#许可证)

## 功能

### 1. 上下文洞察（左侧 `Context Insights` 全宽页 / 右侧面板同名标签）

- **周限额周期视图（`周限额`）**：对接 Antigravity 语言服务 `RetrieveUserQuotaSummary`，按真实 `[resetTime - 7d, resetTime)` 重置周期、以 **5 分钟 + 模型额度池（Gemini / Claude & GPT）** 切片精确统计，顶部展示各额度池剩余百分比与重置倒计时，并支持按池筛选；语言服务不可用时自动回退自然周。
- **KPI 栏**：总计费 Token、预估成本、加权缓存命中率（含 `cacheCreationTokens` 并排除 `CHECKPOINT`）、活跃会话与轮次数、工具执行数、活跃时长。
- **7 天用量与成本**：按每次请求的实际时间归因，成对柱状图展示每日 Token 与费用。
- **8 周热力图**：近 56 天每日用量密度，点击任意日期筛选当天会话。
- **排行**：技能加载（`SKILL.md`）、工具调用、命令执行程序分布，点击条目反向筛选会话。
- **计费组成环形图**：系统提示词 / 工具定义 / 工具调用 / 用户消息 / 注入内容 / 技能注入 / 模型思考 / 模型回复 / 媒体附件 / 其他。
- **会话卡片**：按最近活跃 / Token / 上下文大小 / 成本排序，支持工作区与关键词筛选，点击直达该会话的 Context 仪表板。

### 2. Context 面板（右侧辅助面板，默认页）

- **会话级隔离与极速刷新**：读取宿主注入的 `conversationId`，3 秒增量轮询（`rev` 无变化短路，仅返回几十字节、零重绘）；切换顶部「洞察 / Context / 编队」标签页优先用内存缓存秒开渲染并在后台静默校对。
- **Stats 三卡**：Context Stats（顶部 8 格统一遥测卡：首行 3 张主指标卡含「缓存命中率」+ 5 分钟 TTL 徽标与进度条、「输出速度」+ 解码/E2E 原地切换与趋势折线、「上下文用量」+ 观测来源徽标与进度条，次行 5 张语义图标活动卡覆盖轮次 / 步数 / 技能加载 / 用户输入 / 上下文事件状态胶囊并支持一键跳转，下方保留输入输出 / 工具 / 命令 / 计费明细）、Token Stats（计费总量 + 分类占比 + 官方口径缓存命中率，工具定义与工具调用分列）、Timing Stats（纯流式生成速度含最近一次 + 会话加权平均 + 首字延迟 TTFT 悬浮明细、模型等待 / 工具执行 / 其他开销）。
- **模型与编排消耗**：精准显示中/英模型与档位名；编排会话顶部展示路由胶囊，下方新增可折叠 **编排模型 vs 执行模型**（非编排展示 **模型消耗**）卡片，按角色/模型/压缩统计次数、Token、缓存与费用。
- **当前上下文**：优先读取 Antigravity 语言服务官方快照，同时显示有效窗口（如 512k）与原生窗口（如 1M）双基准、真实占用比例、`/compact` 检查点后立即清零重置的上下文组成条（系统提示词、工具定义、用户消息、注入内容、技能注入、模型回复、工具调用、媒体、输出预留）。
- **上下文时间线**：`Step / Turn` 粒度 × `Total / Delta / 总览` 模式，事件旗标（压缩、技能、切模型、错误、最慢、最大增长），悬停联动浏览器，附 `User / In / Response` 三行步骤摘要。
- **最近调用明细（可折叠分页表格）**：11 列官方级单次模型调用遥测——`时间`、`实际模型`（支持基于交接点的两遍归因 `编排` / `执行` 徽标）、`输入`、`净增量 Δ`、`输出`（含显式/隐式思考占比）、`缓存命中率`（`热缓存` / `部分命中` / `冷启动` / `切换冷启动`）、`费用`、`首字耗时`、`总耗时`、`速度`（`短样本` 噪声守卫）、`状态`（成功 / 重试 / 失败）；支持 `10 / 20 / 50` 条分页、状态筛选与点击行跳转定位时间线及浏览器。
- **上下文浏览器**：按列表瘦身 + 按需加载单条正文（`/api/step?itemId=...`）与后端全文检索（`?q=...`）运行，大长会话点击分类/条目 0ms 跟手展开；支持分类内排序、`vs Prev Turn / vs Prev Step` 差异徽标、`Thinking / Tools / Answer` 筛选、`Raw / Markdown` 原地切换、图片附件缩略卡与 **DNA 色带**。
- **事件、文件、命令**：三张卡片均支持顶部一键 0ms 原地折叠/展开；注入 / 压缩 / 技能 / 切模型 / 错误事件流；按 Read / Written / Searched / Images 筛选的文件活动（单文件明细同样原地展开）与增删行估算；程序分布、最慢 / 失败命令与命令执行流，均可跳转到对应步骤。

### 3. 编队（Fleet）

- **编队摘要**：Agent 数、运行中、工作项、消息数、家族计费 Token 与预估成本。
- **Agent 网络**：当前 Agent、父级与全部子 Agent 各一张实时卡片（类型 / 模型 / 上下文占用 / 组成条 / 步数 / 请求 / 活跃时长 / 计费），悬停点亮整条谱系，点击卡片查看详情或直接打开该会话。
- **跨 Agent 协作**：按 Agent 分泳道的统一时间线，叠加委派、消息与完成标记，支持泳道搜索与早期 / 最新切换。
- **协作任务**：把每次子 Agent 委派呈现为任务卡，含状态筛选、任务简报、开始 / 完成时间与最终回报。
- **事件检查**：委派、消息、完成事件汇入同一可筛选事件流，展示发送方 → 接收方与完整记录。

## 截图

| Context 面板 | 编队 |
| --- | --- |
| ![Context 面板](docs/screenshots/context.png?v=2) | ![编队](docs/screenshots/fleet.png?v=2) |

<p align="center">
  <img src="docs/screenshots/aux-pane.png?v=2" width="360" alt="480px 辅助面板">
</p>

## 安装

### 前置条件

- 已安装 Antigravity App，并至少完成过一次对话（插件读取 `~/.gemini/antigravity` 下的会话记录）
- 平台：Windows / macOS / Linux；本仓库在 **Windows + Antigravity App** 上实测，其他平台可手动复制安装但未验证

### 一键安装（Windows）

```powershell
git clone https://github.com/answer-mjh/agy-context.git
cd agy-context
powershell -ExecutionPolicy Bypass -File .\scripts\install-plugin.ps1
```

默认安装到 `%USERPROFILE%\.gemini\config\plugins\agy-context`，可用 `-TargetDir` 覆盖。

### 手动安装（macOS / Linux）

```bash
git clone https://github.com/answer-mjh/agy-context.git
mkdir -p ~/.gemini/config/plugins
cp -R agy-context ~/.gemini/config/plugins/agy-context
```

### 启用

1. 打开 Antigravity **Customizations → agy-context**。
2. 启用插件，并开启 **Antigravity Context** sidecar。
3. 打开面板：
   - 左侧边栏 **Plugins → Context Insights**：全宽洞察页（跨会话汇总）
   - 右侧面板 **`+` → Context**：当前会话仪表板

### 自动更新

Antigravity 不会自动更新第三方插件。agy-context **0.1.6+** 在插件内部检查 GitHub Releases：

- 打开 **偏好设置 → 版本与更新**，可手动检查或开启「自动检查 GitHub Releases 新版本」（启动后检查，6 小时节流）。
- 更新包必须是 Release 中的 `agy-context-<version>.zip`，并提供 `SHA256SUMS.txt`；校验通过后替换已安装插件，失败会保留旧版本备份。
- 更新完成需重载插件或重启 Antigravity 生效。GitHub 不可达时可在同卡片填写更新代理。

## 使用

- **看当前会话花了多少上下文**：打开右侧 `Context 面板`。`Token 统计` 是计费口径，`当前上下文` 是官方快照口径（有效窗口 vs 原生窗口）。
- **找是谁吃掉了上下文**：在 `上下文浏览器` 展开分类并按大小排序；`模型回复` 里再用 `Tools / Thinking / Answer` 筛选。切到 `对比上一轮` 会显示有符号差异。
- **看上下文怎么涨起来的**：切到 `上下文时间线` 的 `变化 (Delta)`，图表会标出压缩、切模型、最慢与最大增长。
- **看跨会话消耗与排行**：左侧 `Context Insights`，按日期 / 工作区筛选，点会话卡回到单会话视图。
- **看多 Agent 协作**：`编队` 标签页查看父子谱系、泳道时间线与任务回报。
- 面板右上角：刷新、主题快捷切换（`自动 / 深色 / 浅色 / 高对比`）、`EN / 中文` 切换、偏好设置（范围、趋势粒度与模式、浏览器基线、编队标签显隐、主题外观）。

## 核心指标说明

- **输出速度：解码（Decode）vs E2E（端到端）**
  - **解码（Decode）**：模型吐出第一个字之后的纯流式生成速度（`输出 Token ÷ streamingDuration`，**不含首字等待 TTFT**），反映模型本身吐字有多快。Context Stats 顶部「输出速度」卡在解码模式下主数字显示最近一次调用速度，副行附会话均值。
  - **E2E（端到端）**：从请求发出到整条回复结束的真实体感速度（`输出 Token ÷ (TTFT + streamingDuration)`，**包含首字等待 TTFT**）。当上下文很长、缓存未命中或服务端排队导致 TTFT 升高时，E2E 会明显低于解码速度。
  - **短样本保护（`—`）**：单次调用若输出 `< 16 tokens` 或耗时 `< 300ms`，极易算出失真毛刺，Calls 列表会自动隐藏并显示为 `—`。
- **缓存命中率、温度与 5 分钟 TTL**
  - 计算口径为 `cacheRead ÷ (input + cacheRead + cacheCreation)`，默认仅计计划调用（排除 `/compact` 压缩调用）。
  - 温度分级：`< 10%` 为**冷启动**、`10%–70%` 为**部分命中**、`≥ 70%` 为**热缓存**。
  - 同模型空闲间隔达到 `180s` 提示 **TTL 预警**，达到 `300s`（5 分钟）标记 **TTL 过期**，并自动归因缓存未命中原因（首轮 / 压缩 / 切模型 / TTL 过期等）。
- **上下文用量、双窗口与 `/compact` 空窗期**
  - 常规回合直接取最后一轮真实 API `usage`（`input + cacheRead + cacheCreation + output`），与 Antigravity 官方主界面一致；同时展示**有效压缩上限**（如 `512K`）与**模型原生窗口**（如 `1M`）。
  - 执行 `/compact` 刚结束、尚未发送下一条消息前，没有新一轮 API 实测账单，面板会暂用 `固定段 + 摘要估算`（`post_compaction_estimate`），与官方 UI 可能存在轻微估算差；发送任意新消息后立即恢复真实值完全对齐。

- **可选原生界面内联 HUD（Native HUD）**：在偏好设置抽屉开启后（默认关闭、零侵入），经本机回环 CDP（需以 `--remote-debugging-port=0` 启动 Antigravity）在输入框模型选择器右侧直接显示上下文环形进度与输出速度表 + 5 分钟缓存 TTL 圆点，并在输入框上方展示只读工作区与 Git 分支条；悬停可交互展开两张详卡。

## 更新日志

### v0.1.15
- **恢复会话侧面板（`aux`）统一排版布局**：移除 `v0.1.14` 针对侧面板单独引入的「当前上下文」置顶重排、2×2 `.aux-hero-strip` 拆分与「详细遥测与元数据」折叠栏（`<details id="aux-telemetry-details">`），使会话侧面板与主页面保持一致的模块顺序与完整 9-Tile 统计展示，保留其余 UI/图标/Popover/TTL 倒计时与样式去重优化。

### v0.1.14
- **Insights 周配额图表、5 分钟切片与按池统计全面对齐**：将周配额按池独立周期统计（Gemini / Claude & GPT 等）精确对齐到 5 分钟时间切片（避免重置前 10 分钟内的技能/工具/命令泄露进新周期），统一 7 天柱状图、8 周热力图 `inCycle` 边界与 KPI 口径，并支持周期滚转 ETag 失效与未触碰配额池零值归位。
- **前端 UI 交互与样式体系重构**：新增统一线性 SVG 图标库（`AGY.icons`）与声明式富文本 Tooltip / Popover（`data-tip` / `data-popover`），替换原有 Unicode 符号与长 `title`；重构顶栏、图表与各视图交互为事件委托，补齐焦点保持、`Escape` 关抽屉、`:focus-visible` 键盘焦点环及窄侧栏次级遥测折叠；新增 1 秒轻量级缓存 TTL 局部倒计时刷新，并合并清理 `app.css` 中 67 组重复选择器覆写与补充主题语义变量。

### v0.1.13
- **后端热路径与解析性能全面优化**：`tokenizer.mjs` 采用高位 Unicode `CJK_TEST_RE` ASCII 快路径与 `indexOf('\n')` 行计数；`pricing.mjs` 新增 4 纪元 `MODEL_META_CACHES`（每桶 FIFO 512）；`parser.mjs` 限制前 4096 字符提取时间戳、安全取尾部 `exitCode`（避免 stdout 字面量误遮蔽）并以游标索引替代 `shift()`；`session-detail.mjs` 新增单趟早停流式 `truncate()`、媒体 `statSync` 缓存及 `_overviewCache` / `_stepBrowserCache`；`sqlite-meta.mjs` 增加 1s 成功结果 TTL 缓存（失败绝不缓存）；`native-hud-script.mjs` 预切分模板免重复正则替换；`updater.mjs` 优先复用原生 `zlib.crc32`。
- **HTTP 响应缓存、异步启动预热与卡片悬停预取**：`router.mjs` 缓存静态资源预编码 `Buffer` 与预切分 HTML 模板，新增 `sessionResponseCache`（覆盖全量与 `omitSessions=1` 并预序列化 `out.json`），热 `/api/session` 与 `/api/step` 响应耗时显著降低；Sidecar/Standalone 启动监听后异步单飞预热最近会话，Native HUD 与 Insights 会话卡片新增 `GET /api/prefetch` 节流预取（120ms 防抖且点击自动清理定时器）。

### v0.1.12
- **修复 Native HUD 弹窗展开「更多统计」后掉到输入框下方无法触达的问题**：重构 `positionPopover()`，在展开高内容时比较锚点上方与下方可用视口高度，优先保持在空间更大的一侧（底部输入框始终停留在上方），并动态约束 `maxHeight` 配合 `.hud-popover` 内部细滚动条（`overflow-y: auto`、`overscroll-behavior: contain`），在矮窗口或展开折叠区时不再翻转溢出屏幕底边。

### v0.1.11
- **Context 面板「上下文统计」新增「Token 消耗」核心指标卡**：顶部遥测带升级为 9 格满行网格（4 张 Hero 卡 + 5 张 Mini 卡，全断点零留白），新增第 4 张 Hero 卡直观展示累计计费 Token 总量、参考费用徽章、缓存/新输入/输出三段占比条与 `入/缓/出` 拆解，点击直达下方「Token 统计」环形图。
- **统一 Native HUD 与面板「轮次 / 步数」口径**：修复 Native HUD 速度弹窗主行误用底层轨迹总条数（`totalSteps`）导致与面板步数（`requests`）不一致的问题；主行统一显示模型推理请求数，并将底层轨迹总条数移入「更多统计」折叠区作为「轨迹步数 / Raw Steps」保留。
- **修复速度峰值与均速受短样本及整块到达（Buffered Burst）污染**：在 `official-context.mjs` 抽出共用函数 `isBufferedBurst`，同步覆盖单步测速、官方汇总、`session-detail.mjs` 与 `projection.mjs`（`CACHE_VERSION` 升至 `16`），并在 `hud-snapshot.mjs` 禁止 `isShortSample` 穿透至未过滤原始速率，消除 `7,000~14,000+ tok/s` 异常尖刺与均速虚高。
- **修复 Native HUD 切换 E2E 弹窗联动与流式徽章**：速度弹窗标题栏新增可点击的 `解码 | E2E` 模式切换胶囊（与行内速度环双向同步），弹窗内平均/峰值/最近速度、吞吐曲线与折叠区对照行全部实时联动；修复 `speedSource === 'streaming'` 被误标为「估算」的徽章判定。

### v0.1.10
- **安装包与本地部署瘦身（-43.5%）**：GitHub Release 打包与 `scripts/install-plugin.ps1` 排除非运行时 `docs/` 目录并自动清理旧版残留，安装目录体积从 `1.64 MB` 降至 `0.93 MB`。
- **移除模型选择器旁冗余账号额度环**：官方主界面已内置账号额度提示，本次从 Native HUD 前后端、偏好设置抽屉与每 3 秒 LS RPC 轮询中彻底移除双环配额及账号额度悬浮卡（侧边栏 Insights 页的配额续航条与 AI 积分条保持不动）；行内栏精简为上下文环 + 速度表/5m TTL 圆点。
- **Native HUD 注入脚本模块化拆分**：将 `lib/native-hud-script.mjs` 从 2000+ 行模板字符串精简为 56 行薄装配器，拆出独立可静态校验的 `lib/hud/inject.js` 与 `lib/hud/inject.css`（单次声明主题变量 + 轻量安全去空白），CDP 注入载荷较 `v0.1.9` 缩减 23%。
- **源码精准清理与版本单点收口**：在 `lib/env.mjs` 统一导出 `PLUGIN_VERSION` 消除多处版本号硬编码；`router.mjs` 复用 `STATIC_WEB_PATHS`；修复 `i18n.js` 中 `catToolDefs` 重复键并清理 16 个无用键、3 个无引用死代码及 9 个孤立 CSS 类。

### v0.1.9
- **新增可选原生界面内联 HUD（Native HUD，默认关闭）**：通过 Node 24 原生本机回环 CDP 与 Shadow DOM 零侵入挂载至模型选择器右侧（上下文环 → 速度表 + 5m TTL 点 → 双环配额），并在输入框上方展示只读工作区与 Git 分支条；偏好设置抽屉新增独立总开关、4 项模块显隐开关与实时诊断/重连卡。
- **三张交互式悬浮详卡**：支持悬停桥接（160ms 防误关）与 Light / Dark / High-Contrast 三主题自适应及中英双语：
  - **上下文窗口**：官方 9 项明细独立拆分（含 `子智能体` / `插件` / `规则`）+ 剩余空间、点击展开子明细、底部双色本步缓存复用与新增输入条。
  - **会话统计**：轮次/步数、实际模型、累计 Token、美元（`$`）API 参考费用、平均/峰值/最近速度、内嵌近 14 次吞吐与缓存双曲线 SVG 图、可折叠「更多统计」以及模型/工具用时与首 Token 延迟。
  - **账号额度**：支持手动 `↻` 强制刷新、5h 与 7d 进度条、周理论节奏刻度竖线、第 X/7 天余量预算与预计续航，以及底部套餐/AI 积分摘要与打开侧边栏入口。
- **实时刷新与自愈可靠性修复**：`SessionDetailStore` 新增 2.5s 内存官方元数据指纹检查防止磁盘未落盘时 LRU 锁死；新会话缺失索引时自动回查 SQLite 元数据；主窗口目标过滤改为精确排除 `agy-context` 自身面板，防止对话标题含 `agy-context` 被误踢断连；新增 Sidecar 周期探活自愈、断连/休眠温和提示条、`window.focus` 即时拉取与悬停卡片原地刷新保活。

### v0.1.8
- **上下文用量精确对齐官方真实 API Usage**：`official-context.mjs` 主指标 `usedTokens` 优先取最后一轮真实 API `usage`（`input + cacheRead + cacheCreation + output`），无有效 usage 时再回退 `estimatedTokensUsed` / `breakdownSum`，消除与 Antigravity 官方主界面之间的启发式估算偏差与漏计本轮输出问题。
- **分类构成条等比缩放守恒**：`normalizeComposition` 与 `officialCompositionWithSplit` 改为先将本轮输出计入 `assistant` 再对十桶等比缩放并以最大桶守恒补偿尾差，避免真实值与估算值存在正负差时冲零 `injected` 或出现负桶；同步将投影缓存升级至 `CACHE_VERSION = 15`，并更新 `docs/DEVELOPMENT.md` 开发架构文档。

### v0.1.7
- **新增 4 档手动主题切换与持久化**：顶栏新增紧凑主题循环按钮（`自动 / 深色 / 浅色 / 高对比`，440px Aux 窄侧栏自动收紧为纯图标），偏好设置抽屉新增 4 档分段选择器并实时双向同步；支持首屏 SSR 注入防闪烁，手动锁定主题时不被宿主 `theme-change` 覆盖，切回 `自动` 立即恢复宿主/系统主题。
- **全站 Linear / Vercel 风格三主题视觉精修**：重构 Light / Dark / High-Contrast 语义色板、圆角、阴影层次与 440px 侧栏零溢出排版。
- **Context Stats 升级为统一 8 格遥测条**：上排 3 张 Hero 卡（缓存命中率 / 输出速度含解码·E2E 切换与 sparkline / 上下文用量），下排 5 张 Mini 卡（轮次 / 步数 / 技能加载 / 用户输入 / 上下文事件），并新增 15 章开发架构文档 `docs/DEVELOPMENT.md`。
- **洞察列表子代理聚合**：自动过滤子代理独立行并将其消耗归集到所属根会话家族总计中。

### v0.1.6
- **新增「版本与更新」**：偏好设置顶部显示已安装版本、上次检查时间与最新版本状态，支持手动检查 GitHub Releases、自动检查开关和可选更新代理。
- **内置自更新器**：在已安装插件目录内直接下载 Release zip，校验 `SHA256SUMS.txt` 后替换文件；更新完成提示重载插件或重启 Antigravity。Antigravity 本身不会自动更新第三方插件，需由插件自行完成。

### v0.1.5
- **新增配额续航与 AI 积分条**：洞察页顶部支持 `最紧 / 5h / 7d` 视角与 `剩余 / 已用` 双向瞬切，对接 `GetUserStatus` 展示账号方案与 AI 积分余额（可选本地每月账单日推算续期倒计时），并基于 45 分钟滚动斜率估算各池燃烧速率（`%/h`）与预计耗尽时间。

### v0.1.4
- **修复「总量与步骤对不上」**：Token 统计拆分为「计划调用 / 压缩调用 / 合计」，最近调用明细纳入 `CHECKPOINT` 行并标记「压缩」；压缩调用不再只出现在模型消耗卡里。
- **口径明确**：缓存命中率默认采用计划调用口径，悬浮提示同时给出压缩与合计口径；计费总量、输入、输出均改为按官方逐调用值累计，并计入 `cacheCreationTokens`。

### v0.1.3
- **新增「编排模型 vs 执行模型 / 模型消耗」卡片与路由胶囊**：支持精准模型档位显示、切换冷启动提示及 0ms 原地折叠，顶部「工具调用」移至左列使布局更平衡。
- **计价与对账统一**：对齐官方单价与生效日期表，并将压缩（`CHECKPOINT`）费用计入 `modelUsage`，总费用与顶部「模型与计费」完全一致。

### v0.1.2
- **新增 Context 面板「最近调用明细」可折叠分页表格**：完整呈现 11 列单次模型调用遥测（含 `编排`/`执行` 角色标签、显式/隐式思考占比、`热缓存/部分命中/冷启动/切换冷启动`、`短样本` 速度守卫、重试与错误状态），支持分页、筛选及点击跳转时间线。
- **全卡片 0ms 原地折叠与性能重构**：为「调用明细」「上下文事件」「文件活动」「命令执行」补充卡片折叠；`/api/step` 列表瘦身约 94% 并改为按需加载单条正文（保留后端全文搜索 `?q=`）；新增 3 秒轮询 `rev` 增量短路、顶部标签页缓存秒切与 `content-visibility: auto`。

### v0.1.1
- **新增「周限额」洞察视角**：对接语言服务 `RetrieveUserQuotaSummary` 展示 `Gemini` / `Claude & GPT` 剩余额度与重置倒计时，按 `[resetTime - 7d, resetTime)` 及 5 分钟 + 模型池切片精确聚合；对齐官方纯流式生成速度（最近一次 + 加权平均）与含 `cacheCreationTokens` 的缓存命中率口径，支持 `/compact` 后上下文立即清零。

### v0.1.0
- 初始版本：跨会话上下文洞察、单会话 Context 面板、Context 浏览器与 DNA 视图、事件/文件/命令追踪及多 Agent 编队视图。

## 与 dsh-context 对比

参考实现：[dsh-context](https://github.com/bowenliang123/dsh-context) 0.87（DeepSeek Harness 插件）。逐项说明见 [docs/parity-with-dsh-context.md](docs/parity-with-dsh-context.md)。

| 能力 | dsh-context | agy-context |
| --- | :---: | :---: |
| 跨会话洞察（KPI / 7 天图 / 热力图 / 排行 / 会话卡） | ✅ | ✅ |
| 单会话 Context 仪表板（Stats / Token / Timing） | ✅ | ✅ |
| 官方上下文快照 + 双窗口基准 | ✅ | ✅（语言服务可用时） |
| 时间线 Step/Turn × Total/Delta/Overview | ✅ | ✅ |
| 上下文浏览器 / DNA / 差异徽标 | ✅ | ✅ |
| 事件 / 文件活动 / 命令执行 | ✅ | ✅ |
| 多 Agent 编队与协作时间线 | ✅ | ✅（基于会话元数据推断） |
| 一键跳回指定对话 | ✅ | ❌ 宿主无稳定 API |
| Pin / Lock to Main Agent | ✅ | ❌ 依赖宿主扩展 API |
| `/context` 斜杠命令 | ✅ | ❌ 斜杠列表由宿主固定 |
| 系统提示词前缀 / 后缀 | ✅ | ❌ 插件无法改写宿主提示词 |
| 附件内置预览（PDF / Office） | ✅ | ⚠️ 仅图片缩略图 |

## 已知限制

- **没有“对话”跳转**：sidecar 只能开关面板，无法稳定打开指定会话，因此移除了该入口。
- **左右两页口径略有差异**：左侧洞察页的分类来自投影缓存，`toolDefs` 记为 0；单会话 Context 页使用官方快照精确拆分，两页数值可能相差约 9%，属数据源差异而非重复计数。
- **子 Agent 归属是推断值**：依据 `conversation_summaries` 的 `agent_name / parent_conversation_id / nesting_depth` 与 `transcript.jsonl` 里的 `invoke_subagent` / `send_message`，不是宿主权威数据，缺少 blocked-by 依赖链。
- **编队首屏较慢**：首次需要解析家族成员的完整 transcript，成员多时约数秒，之后命中 LRU / 投影缓存。
- **语言服务不可用时回退估算**：缺少 `ANTIGRAVITY_LS_ADDRESS`（如 `--standalone-port` 调试模式）时没有官方快照，窗口退化为估算值，工具定义无法独立拆出。
- **附件只支持图片**：宿主只提供 `/api/attachment` 图片接口，其他文件仅显示元数据。

## 工作原理

- **L1 元数据**：只读 `~/.gemini/antigravity/conversation_summaries.db`（`node:sqlite`，不可用时降级为目录扫描）。
- **L2 增量投影缓存**：按 `transcript.jsonl` 的 `mtimeMs + size` 增量更新精简摘要，缓存到 `${ANTIGRAVITY_EXECUTABLE_DATA_DIR}`。
- **L3 按需明细**：打开单步浏览器时流式解析 `transcript_full.jsonl`，LRU 缓存最近 4 个会话。
- **官方上下文快照与周限额**：通过 sidecar 注入的 `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN` 调用 `GetCascadeTrajectoryGeneratorMetadata` 与 `RetrieveUserQuotaSummary`，读取双窗口上下文占比、思考/流式耗时、缓存创建/读取指标、模型配额池剩余百分比与重置时间；不可用时平滑回退本地估算与自然周。
- **按需正文与 `rev` 增量短路**：`/api/step` 列表仅传输轻量元数据，单条展开通过 `?itemId=` 毫秒级按需加载并缓存，全文搜索走 `?q=` 后端检索；轮询携带 `rev` 在数据未变更时直接返回 `{ unchanged: true }`，避免无意义传输与整页重建。
- **系统提示词与工具定义**：`system_base` 逐条展示官方 `promptSections`；`tool_defs` 展示工具的完整描述与 JSON Schema，并按 `MCP` / `Antigravity` / `native` / `raw` 标注来源。
- **压缩检查点**：识别 `CHECKPOINT` 步骤，重置累计上下文、把摘要计入新上下文，并单独记录压缩事件与计费。

## 目录结构

```
agy-context/
├─ plugin.json                  # 插件清单（名称、版本、图标、建议提示词）
├─ sidecars/
│  └─ context_panel/
│     ├─ main.mjs               # 入口：sidecar 模式 / standalone 调试模式
│     ├─ sidecar.json           # 视图注册（AUX_PANE + SIDEBAR）
│     ├─ lib/                   # 数据层：env、projection、session、fleet、router…
│     └─ web/                   # 前端：无构建的原生 JS + CSS（views / charts / i18n）
├─ skills/agy-context/SKILL.md  # 让 Agent 一键打开面板的 skill
├─ scripts/install-plugin.ps1   # Windows 安装脚本
├─ tests/verify.mjs             # 后端接口自检
└─ docs/                        # 开发文档、截图与对比文档
```

## 开发与测试

完整开发文档见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

```bash
# 独立调试（不需要 Antigravity；没有语言服务，官方快照会回退为估算）
node sidecars/context_panel/main.mjs --standalone-port 17846

# 后端自检：健康检查、洞察、单会话、步骤浏览器、编队、偏好设置
node tests/verify.mjs
```

环境变量：

| 变量 | 用途 |
| --- | --- |
| `ANTIGRAVITY_SIDECAR_WEB_PORT` | sidecar 模式端口（宿主注入） |
| `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN` | 语言服务地址与令牌（官方快照） |
| `ANTIGRAVITY_EXECUTABLE_DATA_DIR` | 缓存目录 |

## 常见问题

**为什么没有 `/context` 命令？**
Antigravity 的斜杠命令列表由宿主固定注册，插件无法追加。可用 `skills/agy-context/SKILL.md` 或插件的建议提示词一键打开面板。

**左侧和右侧的数字为什么不一样？**
左侧是跨会话投影口径，右侧当前会话是官方快照 + 明细口径。要看单会话精确拆分，以右侧 `Context 面板` 为准。

**会上传我的对话吗？**
不会。插件只读取本机会话文件，不发起网络请求。

**升级后界面没变？**
`scripts/install-plugin.ps1` 只会复制 `plugin.json / README*.md / LICENSE / NOTICE / assets / docs / skills / sidecars`；复制后在 Customizations 里重载插件或重启 Antigravity，再刷新面板。

## 致谢

- [dsh-context](https://github.com/bowenliang123/dsh-context)：交互与信息架构的参考实现
- Antigravity App 提供的 sidecar 与语言服务接口

本项目与 Google、DeepSeek 及 dsh-context 作者无隶属关系。

## 许可证

[Apache-2.0](LICENSE)。

本项目是 [dsh-context](https://github.com/bowenliang123/dsh-context)（Copyright 2025 bowenliang123，Apache-2.0）的衍生作品：沿用了其上下文洞察的功能设计与界面信息架构，改写为 Antigravity sidecar 运行时下的零构建实现。修改内容见 [NOTICE](NOTICE)，逐项功能差异见 [docs/parity-with-dsh-context.md](docs/parity-with-dsh-context.md)。
