# 开发文档

本文档面向 `agy-context` 维护者与贡献者，说明工程架构、口径约定、HTTP 协议、调试测试与发版规范。

---

## 1. 概述与原则

- **零依赖、零构建**：不引入 npm 包、不加打包步骤、不使用前端框架。
- **运行时**：直接运行在 Antigravity 内置 Node.js（v24+）上，使用标准 ES Modules（`.mjs`）与内置模块（`node:sqlite`、`node:http`、`node:zlib`、`node:crypto`、`fetch`）。
- **前端形态**：原生浏览器脚本（IIFE 挂载 `window.AGY_CTX`）+ 原生 CSS。
- **开源合规**：衍生自 [dsh-context](https://github.com/bowenliang123/dsh-context)（Apache-2.0），必须保留仓库根目录的 `LICENSE`、`NOTICE` 与归属说明。

---

## 2. 运行模式

入口为 `sidecars/context_panel/main.mjs`：

| 模式 | 触发条件 | 传输层 | 默认地址 / 入口 |
| --- | --- | --- | --- |
| **Sidecar 模式** | 未传 `--standalone-port`，且 `ANTIGRAVITY_SIDECAR_WEB_PORT`、`ANTIGRAVITY_LS_ADDRESS`、`ANTIGRAVITY_CSRF_TOKEN` 均存在 | 动态导入宿主 `sidecar_sdk`（`SidecarApp`） | 宿主管理；注册 `/`（`AUX_PANE`）与 `/full`（`SIDEBAR`） |
| **Standalone 模式** | 其他情况（或显式传入 `--standalone-port <port>`） | `node:http` 回环服务器（`startStandaloneServer`） | `http://127.0.0.1:17846`（`/` 或 `/aux` 为辅助面板，`/full` 为全宽页） |

命令行参数（`parseCliArgs`）：

- `--standalone-port <port>` / `--standalone-port=<port>`：指定端口（`0` 表示随机可用端口）。
- `--print-url`：在 Standalone 模式下只向 stdout 输出最终监听 URL（便于测试脚本读取）。

HTML 渲染方式（`router.mjs` `renderHtml`）：

- 将 `web/index.html` 与白名单 CSS/JS 在服务端内联拼接并按 `viewMode`（`aux` / `sidebar`）缓存模板。
- 每次响应注入最新 `window.__AGY_INIT_PREFS__`、`data-theme="__AGY_INIT_THEME__"`（`prefs.themeMode` 为 `light` / `dark` / `hc` 时直接 SSR 写入防闪烁，`auto` 时默认写入 `dark` 并由前端按宿主/系统接管）、`data-view="__AGY_VIEW_MODE__"` 与 `data-version="__AGY_VERSION__"`。
- Standalone 下 `/preload.js` 返回空脚本；Sidecar 下由宿主提供注入脚本与 `window.sidecar`。

---

## 3. 架构与数据流

```mermaid
flowchart LR
  DB["conversation_summaries.db (L1 元数据)"] --> Proj["ProjectionStore (L2 增量缓存 v15)"]
  T["transcript.jsonl"] --> Proj
  TF["transcript_full.jsonl / transcript.jsonl"] --> Detail["SessionDetailStore (L3 LRU=4)"]
  LS["Antigravity 语言服务 (Connect-RPC)"] --> Detail
  LS --> Proj
  Proj --> Fleet["FleetStore (家族谱系与协作)"]
  Detail --> Fleet
  Proj --> Router["router.mjs (HTTP + ETag/rev)"]
  Detail --> Router
  Fleet --> Router
  Router --> Web["web/ (原生 JS + CSS)"]
```

三层数据源与缓存机制：

1. **L1 元数据（`lib/sqlite-meta.mjs`）**：通过 `node:sqlite` 以只读方式读取 `~/.gemini/antigravity/conversation_summaries.db` 的 `conversation_summaries` 表（含 `agent_name`、`parent_conversation_id`、`nesting_depth` 等）；不可用时平滑降级为基于 `transcript.jsonl` 的推导。
2. **L2 增量投影（`lib/projection.mjs`）**：`ProjectionStore` 扫描 `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl`，按文件 `mtimeMs + size` 与元数据变化（`metaChanged`）增量更新精简摘要，1.2 秒内节流重复扫描，删除已不存在的会话。
   - 磁盘缓存路径：`resolveDataDir()` 下的 `projection-cache-v<CACHE_VERSION>-<live|local>.json`（当前 `CACHE_VERSION = 15`；区分有无语言服务环境）。
   - **重要约定**：凡修改投影结构或聚合产出字段，必须将 `CACHE_VERSION` 加 1，避免旧磁盘缓存污染。
3. **L3 按需明细（`lib/session-detail.mjs`）**：优先读取 `transcript_full.jsonl`（不存在时回退 `transcript.jsonl`），流式解析完整步骤与正文，内存 LRU 保留最近 `MAX_LRU_SESSIONS = 4` 个会话并做 `inFlight` 并发去重。

---

## 4. 语言服务 RPC 与回退

`lib/ls-rpc.mjs` 通过回环地址 `ANTIGRAVITY_LS_ADDRESS` 与请求头 `x-codeium-csrf-token` 调用 `/exa.language_server_pb.LanguageServerService/<Method>`（Connect-RPC JSON）：

| RPC 方法 | 调用时机 | 内存缓存 TTL | 默认超时 | 失败 / 离线回退 |
| --- | --- | --- | --- | --- |
| `GetCascadeTrajectoryGeneratorMetadata` | 加载单会话官方上下文快照与模型请求明细 | `2s` | `15s` | 返回 `[]`，`official-context.mjs` 回退到 transcript 估算并标注 `tokenSource = 'estimated'` |
| `RetrieveUserQuotaSummary` | `getInsights` 拉取 `gemini` / `premium` 双窗口配额 | `30s` | `8s` | 返回 `null`，`weekly_quota` 回退自然周（`getCalendarWeekWindow`），配额条隐藏/显示无数据状态 |
| `GetUserStatus` | `getInsights` 拉取套餐等级与 AI 积分余额 | `30s` | `8s` | 返回 `null`，UI 隐藏套餐/积分条 |

所有 RPC 均带单次超时保护、64MB 响应上限与 `inFlight*` 并发合并；Standalone 模式下因缺少注入变量会直接走离线回退路径。

---

## 5. 计费与观测口径

- **官方上下文快照与构成对齐（`lib/official-context.mjs`）**：
  - `parseOfficialContext(...)`：主指标 `usedTokens` 优先取最后一轮真实 API `usage.totalBillableTokens`（当 `usage.totalPromptTokens > 0` 时，等于 `input + cacheRead + cacheCreation + output`，与 Antigravity 官方 UI 精确对齐），无有效 prompt usage 时依次回退 `estimatedTokensUsed` → `breakdownSum` → `usage.outputTokens`；同时保留原始 `estimatedTokensUsed` 与 `latestOutputTokens`。
  - `normalizeComposition(...)` / `officialCompositionWithSplit(...)`：先把本轮 `latestOutputTokens` 计入 `assistant`，再按 `tokenBreakdown` 比例对十个分类桶等比缩放并用最大桶守恒补偿尾差，确保全桶非负整数且总和严格等于 `usedTokens`。
- **统一观测与计费（`lib/observation.mjs`）**：
  - `resolveStepBilling(step, officialCall, fallbackModel)`：优先使用官方调用的 `inputTokens` / `cacheReadTokens` / `cacheCreationTokens` / `outputTokens`，计算 `totalPromptTokens`、`totalBillableTokens` 与估算费用。
  - `buildContextObservation(...)`：生成 Insights 卡片、会话概览与当前上下文仪表盘共用的只读观测对象（区分 `compactionLimit` 与 `nativeLimit`）。
  - `annotateCacheDiagnostics(plannerSnapshots)`：计算同模型空闲间隔 `idleGapSec`，以 `180s`（warning）和 `300s`（5 分钟 TTL expired）判定缓存温度，并将冷/部分命中归因为 `first_turn`、`compaction`、`model_switch`、`ttl_expired`、`ttl_warning`、`other`。
- **模型目录与计价（`lib/pricing.mjs`）**：
  - 所有模型定义集中在 `FAMILY_SPECS` 与别名解析 `resolveModelMeta`。
  - 新增或调整模型时，需同时核对 `baseLabel`、`quotaPool`（`gemini` / `premium` / `other`）、`contextWindow`、`maxOutput` 与 `pricing(atMs)`（按时间分段单价）。

### 核心指标口径与阈值

| 指标 | 计算公式 / 口径 | 门控与阈值 | 源码位置 |
| --- | --- | --- | --- |
| **解码速度（Decode）** | `outputTokens / (streamingDuration / 1000)`，**不含 TTFT**，衡量吐出首字后的纯流式生成速率。Context Stats 顶部「输出速度」卡在解码模式下主值优先显示最近一次有效调用速度（`latestOutputTokensPerSec`），副文附带会话加权均值（`outputTokensPerSec`）。 | 单次调用展示（`evaluateCallSpeed`）：`outputTokens < 16` 或耗时 `< 300ms` 视为短样本毛刺，Calls 表隐藏显示为 `—`。<br>会话级聚合：`effectiveStreamMs >= 50ms` 且 `effectiveStreamOut >= 2` 才采用纯流式口径，否则回退端到端估算。 | `lib/official-context.mjs`（`evaluateCallSpeed`、`extractTimingTelemetry`）、`lib/session-detail.mjs`、`web/js/views/stats.js` |
| **E2E 速度（端到端）** | 单次：`outputTokens / ((TTFT + streamingDuration) / 1000)`；会话汇总：`totalOutputTokens / (totalModelDurationMs / 1000)`，**包含首字等待时间 TTFT**，反映真实体感吞吐。 | 单次调用同样受短样本门控（`outputTokens < 16` 或 `callTotalMs < 300ms` 显示 `—`）；长上下文或缓存冷启动导致 TTFT 升高时，E2E 会明显低于解码速度。 | `lib/official-context.mjs`、`lib/session-detail.mjs`、`web/js/views/calls.js` |
| **首字延迟（TTFT）** | 语言服务 `chatModel.timeToFirstToken`（请求发出到首个输出 token 到达的等待耗时）；会话均值为有效 TTFT 样本的算术平均。 | 仅统计 `ttft > 0` 的样本。 | `lib/official-context.mjs`、`lib/session-detail.mjs` |
| **缓存命中率与温度** | `cacheReadTokens / (inputTokens + cacheReadTokens + cacheCreationTokens)`；默认按计划调用（`PLANNER_RESPONSE`）统计，排除 `CHECKPOINT` 压缩调用，悬浮提示另行展示压缩与合计口径。 | `classifyCacheStart` 温度分级：`< 10%` 冷启动（`cold`）、`10% ~ < 70%` 部分命中（`partial`）、`>= 70%` 热缓存（`warm`）。 | `lib/official-context.mjs`（`classifyCacheStart`、`extractCacheTelemetry`） |
| **5 分钟 TTL 与失效归因** | 计算同模型连续调用的空闲间隔 `idleGapSec`；当某次调用为 `cold` / `partial` 或发生冷切换时判定失配根因。 | TTL 状态：`first`（首次）、`fresh`（`< 180s`）、`warning`（`>= 180s`）、`expired`（`>= 300s`）。<br>归因优先级：`first_turn` > `compaction` > `model_switch` > `ttl_expired` > `ttl_warning` > `other`。 | `lib/observation.mjs`（`annotateCacheDiagnostics`） |
| **上下文用量与观测来源** | 双基准对比：`compactionLimit`（有效压缩上限，如 `512K`）与 `nativeLimit`（模型原生窗口，如 `1M`）。常规回合取最新 API `usage.totalBillableTokens`；`/compact` 刚结束且尚未发起下一轮调用时，以 `officialFixedTotal + 摘要本地估算` 做临时展示。 | `tokenSource` / `tokenSourceReason`：`measured`（`official_breakdown`、`official_usage`）、`estimated`（`post_compaction_estimate`、`transcript_estimate`）、`unavailable`（`no_data`）。`/compact` 空窗期可能与官方 UI 存在数千 token 短暂估算差，发起下一轮请求后立即以真实 API `usage` 对齐。 | `lib/official-context.mjs`、`lib/observation.mjs`（`buildContextObservation`）、`lib/session-detail.mjs` |

---

## 6. 子代理与会话家族口径

这是跨页一致性核心约定（`projection.mjs`、`router.mjs`、`insights.js`）：

1. **禁止在 `listSessions()` 过滤子代理**：`ProjectionStore.listSessions()` 与 `listSessionsFast()` 必须返回全部会话（根会话 + 子代理），`FleetStore` 依赖全量列表还原父子谱系。
2. **子代理判定**：投影保留 `isSubagent`、`agentName`、`parentConversationId`、`nestingDepth`；满足任一条件（`isSubagent || parentConversationId || nestingDepth > 0`）即视为子代理。
3. **Insights 聚合与列表口径**：
   - `matchingSessions`（会话卡片列表）、`kpi.sessionsCount`、`totalSessionsAll`、项目卡片会话数及热力图 `sessions` 模式 **仅统计根会话**。
   - **子代理真实用量绝不丢弃**：全部子代理 Token、费用、请求数、工具/技能/命令次数、耗时与项目 Token 均计入全局 `kpi`（额外给出 `kpi.subagentsCount`、`kpi.subagentBillableTokens`、`kpi.subagentCost`）、`rankings.projects`、7 日柱状图与热力图 `tokens` 模式。
4. **多级嵌套与家族汇总**：
   - `resolveRootConversationId(conv, convsMap)` 沿 `parentConversationId` 向上追溯至根会话（带 `visited` 环检测，支持 depth ≥ 2）。
   - 每张根会话卡片保留自身 `billableTokens` / `cost`（保证与单会话页自身口径对齐），并附加 `subagentsCount`、`subagentBillableTokens`、`subagentCost`、`familyBillableTokens`、`familyCost`。
   - 前端根会话卡片有子代理时主数字展示 `familyBillableTokens` / `familyCost`，副行显示“自身 X + N 子代理 Y”。
   - `sort=tokens` 与 `sort=cost` 按 `familyBillableTokens` / `familyCost` 排序。
5. **顶部下拉框**：`router.mjs` 的 `mapSessionOptions(sessions, currentConvId)` 默认隐藏子代理，仅当用户当前正在查看某子代理（`s.id === currentConvId`）时临时保留在选项中。

---

## 7. 配额与续航

主要由 `lib/quota.mjs` 与 `lib/quota-runway.mjs` 负责：

- **分池与双窗口**：按模型划分 `gemini` 与 `premium` 池，支持 `5h`、`7d` 与 `tightest`（取剩余比例更紧的窗口）切换，以及 `remaining` / `used` 显示方向切换。
- **45 分钟燃烧率与续航预测**：`QuotaRunwayTracker` 为每个 `${pool}:${window}` 序列记录样本（持久化至数据目录 `quota-samples.json`，每系列最多 200 点），以 `BURN_WINDOW_MS = 45 分钟` 滚动窗与至少 `MIN_BURN_SPAN_MS = 1 分钟` 计算消耗速率及预计耗尽时间。
- **积分与续费日**：`parseUserStatus` 解析 `GetUserStatus` AI 积分（排除已废弃的 `PROMPT`/`FLOW` 积分）；当用户在偏好中设置本地 `billingDay`（`1~31`，`0` 表示关闭）时，计算下一续费日与剩余天数。

---

## 8. HTTP API 参考

所有 API 统一注册于 `router.mjs` 与 `main.mjs`（共 14 个 `/api/*` 接口）：

| 方法 | 路径 | 查询 / 请求参数 | 返回要点 | 缓存与短路 |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | 无 | `{ ok, name, version, sessionsCount, latestSessionId, timestamp }`（优先统计根会话） | 无 |
| `GET` | `/api/insights` | `range`、`quotaPool`、`day`、`workspace`、`q`、`skill`、`tool`、`cmd`、`sort`、`rev`、`force` | KPI、7 日图、56 天热力图、排行、配额、根会话家族列表、当前 `rev` | 计算 `ETag` 与 `rev`，未变化且非 `force` 返回 `{ unchanged: true, rev }` |
| `GET` | `/api/session` | `id`、`step`、`rev`、`omitSessions`、`force` | 会话概览、模型/文件/命令/事件统计、Fleet 摘要与可选 `sessions` 列表 | `rev` 命中且非 `force` 返回 `{ unchanged: true, rev }`；`omitSessions=1` 省去列表 |
| `GET` | `/api/fleet` | `id`、`force` | 当前会话所属家族 `agents`、`edges`、`tasks`、`timeline`、`summary` | 无服务端 `rev` 短路，前端用签名比对 |
| `GET` | `/api/step` | `id`、`step`、`baseline`（`prev_turn`\|`prev_step`）、`itemId`、`q`、`rev`、`force` | 轻量化分类/DNA 视图；传 `itemId` 按需返回单条完整正文；传 `q` 走后端全文检索 | 非 `itemId`/`q`/`force` 且 `rev` 命中返回 `{ unchanged: true, rev }` |
| `GET` | `/api/attachment` | `id`、`path` | 图片附件二进制流（限会话目录内图片扩展名） | `Cache-Control: private, max-age=300` |
| `GET` | `/api/prefs` | 无 | 经过 `sanitizePrefs` 校验的偏好配置 JSON | 无 |
| `POST` | `/api/prefs` | JSON body（上限 64KB） | 合并并持久化至 `prefs.json`，返回最新偏好 | 无 |
| `GET` | `/api/update/status` | 无 | 当前版本与最近一次检查快照 | `Cache-Control: no-store` |
| `POST` | `/api/update/check` | JSON body `{ force?: boolean }`（上限 64KB） | 触发 GitHub Release 检查（非 `force` 时受 6h 节流并去重） | `Cache-Control: no-store` |
| `POST` | `/api/update/apply` | 无（body 上限 64KB） | 下载 zip 与校验和并执行原子替换更新 | `Cache-Control: no-store` |
| `GET` | `/api/hud` | `id`、`rev`、`force` | 轻量 Native HUD 快照（`context`/`speed`/`git`/`rev`），无 `id` 不回退 `sessions[0]` | `rev` 命中且非 `force` 返回 `{ unchanged: true, rev }` |
| `GET` | `/api/native-hud/status` | 无 | Native HUD 当前连接状态、已挂载窗口列表与只读参考启动命令 | `Cache-Control: no-store` |
| `POST` | `/api/native-hud/reconnect` | 无 | 在已启动且启用状态下触发重新探测与挂载，返回最新诊断状态 | `Cache-Control: no-store` |

页面与静态资源路由：

- `/`（Aux 面板）、`/aux`（仅 Standalone 别名）、`/full`（Sidebar 全宽页）、`/preload.js`（仅 Standalone 空桩）。
- `STATIC_WEB_PATHS` 白名单内的 CSS/JS 资源。

---

## 9. 前端结构

所有前端脚本位于 `sidecars/context_panel/web/`，按顺序内联加载并挂载至 `window.AGY_CTX`（简称 `AGY`）：

| 文件 | 职责 |
| --- | --- |
| `web/index.html` | 最小骨架与占位符（`__INLINE_CSS__`、`__INLINE_JS__`、`__AGY_INIT_THEME__`、`__AGY_INIT_PREFS__`） |
| `web/styles/theme.css` | Linear / Vercel 风格三主题（`data-theme="dark|light|hc"`）语义色板、圆角、阴影与间距变量 |
| `web/styles/app.css` | 全局布局、面板组件、配额条、440px 窄栏适配、会话家族副行等样式 |
| `web/js/i18n.js` | 中英文案字典（`AGY.i18n`）与 Token/成本/耗时格式化函数 |
| `web/js/host-bridge.js` | 4 档主题控制与宿主同步（`initThemeSync` / `setThemeMode` / `getThemeMode` / `getResolvedTheme` / `applyTheme`，非 `auto` 时忽略宿主 `theme-change`）、会话切换监听、`apiFetch` 封装与全局悬浮提示（`AGY.bridge`） |
| `web/js/charts.js` | 7 日柱图、56 天热力图、甜甜圈图、时间线与 DNA 色带（`AGY.charts`） |
| `web/js/main.js` | 全局 `appState`、页面切换、顶栏主题快捷循环按钮（`auto → dark → light → hc`，Aux 窄栏收紧为纯图标）、3 秒可见性门控轮询、手刷按钮与前端 `sessionCache`（LRU=4） |
| `web/js/views/insights.js` | 跨会话洞察页、配额条、版本芯片、7 日/热力图、排行榜与家族会话卡片 |
| `web/js/views/fleet.js` | 多智能体编队拓扑、谱系树与任务协作时间线 |
| `web/js/views/stats.js` | 单会话 8 格遥测统计卡（缓存命中率 / 速度折线 / 上下文用量 + 5 格活动卡）、当前上下文状态卡与观测来源标签 |
| `web/js/views/models.js` | 模型路由、按调用/阶段用量拆分与压缩检查点行 |
| `web/js/views/timeline.js` | 步级/轮级上下文增长时间线（Total / Delta / Overview）与悬停/固定选中 |
| `web/js/views/calls.js` | 单次模型调用诊断表（延迟、Cache 温度与 miss 归因） |
| `web/js/views/browser.js` | 上下文浏览器与 DNA 视图，按 `itemId` 懒加载并缓存展开正文 |
| `web/js/views/events.js` | 压缩检查点与模型/角色切换事件流 |
| `web/js/views/files.js` | 文件读/写/搜/图操作统计 |
| `web/js/views/commands.js` | 终端命令执行状态、耗时与高频程序统计 |
| `web/js/views/settings.js` | 设置抽屉（语言、主题外观 4 档分段选择并与顶栏双向同步、默认时间范围/排序、配额窗口/方向、`billingDay`、自动更新与代理） |

硬性前端约定：

- **会话定位**：在 Aux 面板下，会话 ID 只能读取 `AGY.bridge.getHostConversationId()`（URL 参数、`window.sidecar.conversationId` 或宿主 `postMessage`），**严禁用 `sessions[0]` 兜底**，防止错乱展示其他会话。
- **文案**：新增任何界面文案必须同时写入 `i18n.js` 的 `zh` 与 `en` 键。
- **样式与主题**：颜色、边框、阴影与圆角优先复用 `theme.css` 自定义属性，避免硬编码破坏浅色或高对比度主题；主题切换统一经 `AGY.bridge.setThemeMode()` 驱动，不得绕过它直接改写 `body[data-theme]`。

---

## 10. 偏好与自动更新

### 偏好存储（`lib/prefs.mjs`）

配置通过临时文件 + `renameSync` 原子写入 `<dataDir>/prefs.json`，读取时经 `sanitizePrefs` 白名单兜底：

- `lang`（`zh` \| `en`）、`themeMode`（`auto` \| `dark` \| `light` \| `hc`，默认 `auto`）、`insightsRange`（`today` \| `weekly_quota` \| `7d` \| `30d` \| `all`）、`insightsSort`（`recent` \| `tokens` \| `context` \| `cost`）
- `timelineGranularity`（`step` \| `turn`）、`timelineMode`（`total` \| `delta` \| `overview`）、`browserBaseline`（`prev_turn` \| `prev_step`）
- `fleetTab`（`show` \| `hide`）、`filesSort`（`ops` \| `changes` \| `name`）、`toolsSort`（`count` \| `tokens` \| `name`）
- `quotaWindow`（`tightest` \| `5h` \| `7d`）、`quotaDirection`（`remaining` \| `used`）、`billingDay`（`0..31`）
- `autoCheckUpdates`（布尔）、`updateProxy`（仅允许 `http://` / `https://`）、`lastUpdateCheck`（检查结果快照）
- `nativeHudEnabled`（布尔，默认 `false`）、`nativeHudShowContext`、`nativeHudShowSpeed`、`nativeHudShowGit`（布尔，均默认 `true`）

### 可选 Native HUD（CDP + Shadow DOM）

1. **默认关闭、零侵入**：`prefs.nativeHudEnabled` 默认 `false`；关闭状态下不扫描 `DevToolsActivePort`、不发起 HTTP/WebSocket 连接、不注入任何脚本，且绝不自动修改系统快捷方式或重启客户端。
2. **零 CSP 拦截通信与模块拆分**：后端（`lib/cdp-client.mjs` + `lib/native-hud-host.mjs`）通过 Node 24 原生 `fetch`/`WebSocket` 连接本机回环 CDP，经 `Runtime.addBinding` + `Runtime.bindingCalled` 接收页面消息并通过 `Runtime.evaluate` 回推快照；注入端源码拆分为独立可静态校验的 `lib/hud/inject.js` 与 `lib/hud/inject.css`（按 `:host([data-agy-context-hud-root="..."])` 隔离三个 Shadow Root），由薄装配器 `lib/native-hud-script.mjs` 缓存读取并轻量压缩 CSS 后通过占位符装配输出，关闭开关或退出时调用 `dispose()` 彻底清理 DOM、定时器与事件监听。
3. **行内挂载、交互卡片与实时自愈**：主路径将两个行内指标直接挂载于 `[data-testid="model-selector-trigger"]` 右侧（上下文环 + 速度表与 5m TTL 点），工作区/Git 只读条挂载于输入框上方，独立 `position: fixed` Shadow 弹层承载两张交互式悬浮详卡（上下文窗口 9 项拆分与缓存复用条 / 会话统计与近 14 次 SVG 双曲线图）及 Git 信息卡。后端通过 `SessionDetailStore` 2.5s 内存官方元数据指纹刷新、CDP 周期探活自愈与精确窗口过滤（仅排除 `title === 'agy-context'` 与自身 Sidecar 端口）保障持续实时同步。

### 自动更新（`lib/updater.mjs`）

1. **检查与节流**：Sidecar 启动延迟 6 秒触发检查；默认 6 小时节流（`CHECK_INTERVAL_MS`），并发检查经 `inFlightCheck` 去重；升级后通过 `reconcileCachedRelease` 重新核对缓存版本与当前版本。
2. **源与代理**：优先请求 GitHub Releases API（支持 `If-None-Match` 304 复用缓存），失败时回退解析 `releases/latest` 重定向；所有请求限域名白名单 `ALLOWED_HOSTS`（`github.com`、`api.github.com`、`objects.githubusercontent.com`、`release-assets.githubusercontent.com`），代理优先读取 `prefs.updateProxy`，否则读取环境代理变量（例如 `http://127.0.0.1:7890`）。
3. **下载与安全校验**：同时拉取 `agy-context-<ver>.zip`（上限 50MB）与 `SHA256SUMS.txt` 并校验 SHA-256；内置 ZIP 解压（`extractZip`）校验条目上限（2000）、解压体积上限（120MB）并拒绝绝对路径、`..` 穿越与符号链接。
4. **安全安装**：仅当运行目录为 `~/.gemini/config/plugins/agy-context`（或设置 `AGY_CONTEXT_ALLOW_SELF_UPDATE=1`）时允许 `applyUpdate()`；更新前先备份至 `<dataDir>/updates/`，优先整目录切换，遇到 Windows 文件锁（`EPERM`/`EBUSY` 等）自动降级为 `replaceTreeInPlace` 逐文件原子替换并在失败时回滚。

---

## 11. 环境变量全表

| 变量名 | 用途 | 读取模块 | 默认值 / 缺失行为 |
| --- | --- | --- | --- |
| `ANTIGRAVITY_SIDECAR_WEB_PORT` | Sidecar HTTP 端口（宿主注入） | `main.mjs` | 缺失时进入 Standalone 调试模式 |
| `ANTIGRAVITY_LS_ADDRESS` | Antigravity 语言服务地址（宿主注入） | `main.mjs`、`ls-rpc.mjs`、`projection.mjs` | 缺失时无法调用官方 RPC，回退估算 |
| `ANTIGRAVITY_CSRF_TOKEN` | 语言服务 CSRF 令牌（宿主注入） | `main.mjs`、`ls-rpc.mjs`、`projection.mjs` | 同上 |
| `ANTIGRAVITY_EXECUTABLE_DATA_DIR` | 持久化数据目录（投影缓存、偏好、配额样本、更新备份） | `env.mjs` | `~/.gemini/antigravity/sidecar_data/agy-context_context_panel/data` |
| `AGY_CONTEXT_ANTIGRAVITY_DIR` | 覆盖 Antigravity 数据根目录（含 `conversation_summaries.db`） | `env.mjs` | `~/.gemini/antigravity` |
| `AGY_CONTEXT_BRAIN_DIR` | 覆盖 `brain` 会话目录（测试隔离常用） | `env.mjs` | `<AGY_CONTEXT_ANTIGRAVITY_DIR>/brain` |
| `AGY_CONTEXT_ALLOW_SELF_UPDATE` | 设为 `1` 时允许非标准插件目录执行自更新（测试用） | `updater.mjs` | 未设置（仅限 `~/.gemini/config/plugins/agy-context`） |
| `AGY_CONTEXT_CDP_PORT_FILE` | 覆盖 `DevToolsActivePort` 端口文件路径（调试与测试用） | `cdp-client.mjs` | 按平台使用 Antigravity 标准配置目录 |
| `AGY_CONTEXT_ENABLE_NATIVE_HUD_IN_STANDALONE` | 设为 `1` 时允许 Standalone 调试模式启动 Native HUD 探测 | `main.mjs` | 未设置（Standalone 默认不启动探测） |

---

## 12. 测试与验证

### 常用检查命令

```bash
# 1. 对修改的模块做语法检查
node --check sidecars/context_panel/lib/projection.mjs

# 2. 启动独立本地服务（无语言服务快照，仅用于接口与界面布局验证）
node sidecars/context_panel/main.mjs --standalone-port 17846

# 3. 后端全量自检（提交前必须通过）
node tests/verify.mjs
```

> 调试进程使用完请及时退出，避免占用端口或锁住缓存目录。Standalone 模式只能验证布局、交互逻辑与估算回退链路；涉及语言服务快照、宿主配色同步或真实多 Agent 数据时，必须在 Antigravity App 内实测。

### `tests/verify.mjs` 覆盖范围

- 更新器语义版本、SHA-256 校验、ZIP 安全边界、安装回滚与 304 缓存重算
- 官方 `streamingDuration`、TTFT、缓存温度、5 分钟 TTL / 失效归因，以及真实 API `usage` 与启发式估算对齐（含高估/低估/回退与十桶非负守恒）
- 双窗口配额（`5h`/`7d`/`tightest`）、积分、续费日、45 分钟燃烧率与自然周解析
- 统一观测对象、`resolveStepBilling`、模型定价比对与 `modelUsage`
- `getOverview` 轻量载荷、严密隔离与跨页口径对齐（Insights vs Session）
- `/api/step` 按需 `itemId`、后端检索 `?q=`、`omitSessions=1`、`rev` 短路与 HTML `__AGY_INIT_PREFS__` / `data-theme` 首屏 SSR 注入
- `/api/prefs` 读写（含 `themeMode` 白名单校验与非法值回退）、`ls-rpc` 与 `ProjectionStore` 并发去重、`listSessionsFast`
- 子代理过滤 + 2 级嵌套家族汇总 + 家族排序 + 零 Token 丢失回归

### 新增隔离回归测试范式

参考 `tests/verify.mjs` 末尾的子代理回归测试，不依赖开发者本机真实会话数据：

1. 用 `mkdtempSync` 创建临时根目录，临时覆写 `AGY_CONTEXT_ANTIGRAVITY_DIR` 与 `ANTIGRAVITY_EXECUTABLE_DATA_DIR`（`finally` 中还原环境变量并清理目录）。
2. 通过 `node:sqlite` 创建最小 `conversation_summaries.db`，写入占位 ID（如 `root-1`、`sub-l1`）。
3. 写入精简 `transcript.jsonl`，直接实例化 `ProjectionStore` / `createRouter` 验证接口输出。

---

## 13. 部署与发版

### 本地部署（Windows）

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-plugin.ps1
```

脚本将 `plugin.json`、`README*.md`、`LICENSE`、`NOTICE`、`assets`、`docs`、`skills`、`sidecars` 复制到 `%USERPROFILE%\.gemini\config\plugins\agy-context`。**不要直接修改部署目录中的文件**（会被下次安装覆盖）；修改仓库代码后重新运行安装脚本，并在 Antigravity 中重载插件。

### 发版流程

1. 同步更新版本号：`plugin.json`、`sidecars/context_panel/main.mjs`、`sidecars/context_panel/lib/router.mjs`、`sidecars/context_panel/web/js/views/stats.js` 保持一致，并更新 `README.md` / `README.en.md` 更新日志与 `docs/DEVELOPMENT.md`。
2. 运行 `node tests/verify.mjs` 确认全部通过，并完成本地安装与宿主回归。
3. 创建带注释标签并推送：`git tag -a vX.Y.Z -m "vX.Y.Z"` → `git push origin vX.Y.Z`。
4. `.github/workflows/release.yml` 监听 `v*` 标签：自动校验 tag 与 `plugin.json` 版本一致，打包 `agy-context-<ver>.zip` 与 `SHA256SUMS.txt` 并发布 GitHub Release（注意先检查 GitHub Actions 运行状态再通知用户更新）。

---

## 14. 截图与脱敏

### 截图规范

- `docs/screenshots/` 中所有截图必须使用合成/脱敏数据生成，**禁止直接截取含真实会话的窗口**。
- 生成后必须逐张目检确认：会话标题、工作区路径、终端命令输出与预览对话内容均为示例文本。

### 提交前脱敏清单

1. **凭据密钥**：零 `ghp_` / `gho_` / `github_pat_` / `AIza` / `sk-`、CSRF Token、私钥或 `.env` 文件。
2. **本机与网络**：剥离真实操作系统用户名、本机绝对路径（统一使用 `~`、`<repo>`、`%USERPROFILE%`）、内网 IP 与个人代理端口/域名（代理占位使用 `http://127.0.0.1:7890`）。
3. **个人数据**：严禁提交真实 `transcript*.jsonl`、`conversation_summaries.db`、真实会话 UUID、个人邮箱（保持 `git config user.email` 为 GitHub noreply 邮箱）及仅本地使用的 `AGENTS.md`。
4. **门禁方式**：只显式 `git add <file>`，严禁 `git add -A` / `.`，提交前核对 `git status -sb` 与 `git diff --cached`。

---

## 15. 常见坑

1. **改投影字段忘记 bump `CACHE_VERSION`**：用户或本地测试会继续命中旧版 `projection-cache-v*.json`，导致字段缺失或数字异常。
2. **改聚合口径忘记更新 `ETag` / `rev`**：`router.mjs` 的 `handleInsights` 与 `session-detail.mjs` 的 `getOverview` 靠摘要计算 `rev`；若新字段未纳入摘要，前端 3 秒轮询会直接命中 `{ unchanged: true }` 而不重绘。
3. **在 `listSessions()` 层过滤子代理**：会导致 `FleetStore` 无法发现子代节点与边缘关系，破坏编队谱系；子代理过滤只能在 Insights 展示/统计层或 `mapSessionOptions` 做。
4. **Windows 下文件锁 `EPERM` / `EBUSY`**：停止调试服务或关闭子进程后立即递归删除临时目录可能偶发权限错误，测试清理与原地更新逻辑需容错或带延迟重试。
5. **插件菜单名被宿主自动汉化**：`plugin.json` 与 `sidecar.json` 的外部展示名保持 `agy-context`，页面内部品牌文字由 `i18n.js` 控制，勿随意改回纯英文单词 `Context`。
