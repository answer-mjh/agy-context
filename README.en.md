# Antigravity Context

[中文](README.md) · **English**

A context insights plugin for **Google Antigravity**. It puts per-request context composition, token accounting, timeline evolution, file & command activity, and multi-agent fleets into a single panel.

- Zero third-party dependencies, zero build step — runs on Antigravity's bundled Node.js runtime
- Bilingual UI (EN / 中文) and automatic light / dark / high-contrast theming
- Reads only local data under `~/.gemini/antigravity`; no network, no uploads
- Derived from [dsh-context](https://github.com/bowenliang123/dsh-context) (Apache-2.0, see [NOTICE](NOTICE))

![Context insights](docs/screenshots/insights.png?v=2)

## Features

### 1. Context Insights

Full-width `Context Insights` page (sidebar) and the same tab in the aux pane.

- **Weekly Quota window (`Weekly Quota`)**: queries Antigravity `RetrieveUserQuotaSummary` for real `[resetTime - 7d, resetTime)` cycles using 5-minute + model-pool (`Gemini` / `Claude & GPT`) slices, displaying remaining quota %, reset countdowns, and pool filter chips (falls back to local calendar week when the LS is unavailable)
- **KPIs**: billable tokens, estimated cost, weighted cache hit rate (including `cacheCreationTokens` and excluding `CHECKPOINT` compaction overhead), active sessions & turns, tool executions, active time
- **7-day usage & cost** chart, **8-week heatmap** (click a day to filter sessions)
- **Rankings**: skills loaded, tool calls, command programs — click to filter
- **Billing composition** donut plus sortable session cards (recent / tokens / context size / cost)

### 2. Context panel

The right-hand aux pane, scoped to the current conversation.

- **Session isolation & instant switching**: reads the host-injected `conversationId`, polls every 3s with `rev` short-circuiting (skipping payloads & DOM rebuilds when unchanged), and switches top-level tabs instantaneously from memory cache with background revalidation
- **Stats**: Context (unified 8-tile telemetry strip: 3 hero KPI tiles for Cache Hit Rate + 5m TTL badge & bar, Output Speed + Decode/E2E inline toggle & sparkline, Context Usage + observation source badge & bar, plus 5 icon-badged activity tiles for turns / steps / skills / user inputs / context event pills with quick-jump links, alongside I/O, tools, commands & billing), Token (billable total, category split, official cache hit; tool definitions listed separately), Timing (official streaming decode tok/s for latest request + weighted average + TTFT tooltip, model wait / tool execution / overhead)
- **Model & Orchestrator Usage**: localized model/effort labels, top route pill (`Planner → Executor`), and collapsible **Orchestrator vs Executor** (or per-model **Model Usage**) card with cold-switch & compaction cost tracking
- **Current context**: official language-service snapshot with dual baselines (effective 512k vs native 1M), composition bar, immediate post-`/compact` reset, and per-category breakdown
- **Timeline**: Step/Turn × Total/Delta/Overview, event markers (compaction, skill, model switch, error, slowest, largest growth), hover sync, step brief
- **Recent Calls (collapsible paginated table)**: 11-column per-request official telemetry ledger (`Time`, `Actual Model` with two-pass `Plan` / `Exec` role badges, `Input`, `Net Δ`, `Output` with explicit/implicit `Think %`, `Cache Hit` with `Warm` / `Partial` / `Cold` / `Switch Cold`, `Cost`, `TTFT`, `Total`, `Speed` with `Short` sample guard, `Status`); supports `10 / 20 / 50` page sizes, filters, and row click to jump to timeline & browser
- **Context Browser & DNA**: slim list payload with ~94% smaller `/api/step`, on-demand single-item detail loading (`?itemId=`) + backend full-text search (`?q=`), zero-lag in-place category/item/Raw-Markdown toggles, sorting, `vs Prev Turn/Step` deltas, image thumbnails, and a read-order **DNA strip**
- **Events, File Activity, Command Executions**: all collapsible in-place (plus per-file expansion) and linked to the selected step

### 3. Fleet

- Fleet summary (agents, running, work items, messages, family tokens & cost)
- **Agent network**: one live card per agent (type, model, context usage, composition, steps, requests, active time, billing); hover to highlight the lineage, click to open that conversation
- **Cross-agent collaboration** swimlanes, delegation **task cards** with final reports, and a filterable event inspector

## Screenshots

| Context panel | Fleet |
| --- | --- |
| ![Context panel](docs/screenshots/context.png?v=2) | ![Fleet](docs/screenshots/fleet.png?v=2) |

<p align="center">
  <img src="docs/screenshots/aux-pane.png?v=2" width="360" alt="480px aux pane">
</p>

## Install

Requires the Antigravity App with at least one conversation. Tested on **Windows + Antigravity App**; other platforms can copy manually.

```powershell
# Windows
git clone https://github.com/answer-mjh/agy-context.git
cd agy-context
powershell -ExecutionPolicy Bypass -File .\scripts\install-plugin.ps1
```

```bash
# macOS / Linux
git clone https://github.com/answer-mjh/agy-context.git
mkdir -p ~/.gemini/config/plugins
cp -R agy-context ~/.gemini/config/plugins/agy-context
```

Then open **Customizations → agy-context**, enable the plugin and the **Antigravity Context** sidecar, and open the panel from **Plugins → Context Insights** (sidebar) or **`+` → Context** (aux pane).

### Auto-update

Antigravity does not auto-update third-party plugins. agy-context **0.1.6+** checks GitHub Releases from inside the plugin:

- Open **Preferences → Version & Updates** to check manually or enable automatic checks (checked at startup, throttled to 6 hours).
- A release must contain `agy-context-<version>.zip` plus `SHA256SUMS.txt`; after checksum verification the installed plugin is replaced and the previous version is kept as a backup.
- Reload the plugin or restart Antigravity after updating. An optional update proxy can be set in the same card when GitHub is unreachable.

## Usage

- `Context panel` → how much context the current conversation uses; `Token stats` is the billing view, `Current context` is the official snapshot view
- `Context Browser` → find what eats the context: expand a category, sort by size, filter `Thinking / Tools / Answer`, compare against the previous turn/step
- `Timeline` → switch to `Delta` to see how the context grew, with compaction and model-switch markers
- `Context Insights` → cross-session cost, rankings, and session cards
- `Fleet` → parent/child agents, collaboration swimlanes, delegation reports

## Metrics Glossary

- **Output Speed: Decode vs E2E**
  - **Decode**: pure streaming generation speed after the first token arrives (`outputTokens / streamingDuration`, **excluding TTFT**), reflecting raw model generation throughput. In Decode mode, the Context Stats Output Speed tile highlights the latest valid call alongside the session weighted average.
  - **E2E (End-to-End)**: wall-clock perceived throughput (`outputTokens / (TTFT + streamingDuration)`, **including Time To First Token**). Long prompts, cache misses, or server queuing raise TTFT and pull E2E noticeably below Decode.
  - **Short-sample guard (`—`)**: single calls with `< 16` output tokens or `< 300ms` duration are suppressed as `—` in Recent Calls to prevent noisy spikes.
- **Cache Hit Rate, Temperature & 5m TTL**
  - Computed as `cacheRead / (input + cacheRead + cacheCreation)` across planned calls (excluding `/compact` checkpoint calls).
  - Temperature tiers: `< 10%` **Cold**, `10%–70%` **Partial**, `≥ 70%` **Warm**.
  - Same-model idle gaps trigger a **TTL warning** at `180s` and **TTL expired** at `300s` (5 minutes), with deterministic miss-cause attribution (`first_turn`, `compaction`, `model_switch`, `ttl_expired`, `ttl_warning`, `other`).
- **Context Usage, Dual Baselines & Post-`/compact` Window**
  - Active turns use the latest real API `usage` (`input + cacheRead + cacheCreation + output`), matching Antigravity's official display across both the **effective compaction limit** (e.g., `512K`) and the **native context window** (e.g., `1M`).
  - Right after `/compact` and before the next model request fires, no new API usage exists yet; the panel temporarily shows a `post_compaction_estimate` (`fixed sections + summary estimate`), which may differ slightly from the host UI until the next turn completes.

- **Optional Native Inline HUD**: opt-in via the Preferences drawer (disabled by default, zero auto-modification of shortcuts). When Antigravity runs with `--remote-debugging-port=0`, mounts borderless inline indicators right beside the model selector (Context Ring and Speed Gauge + 5m cache TTL dot) plus a read-only Workspace & Git branch strip above the composer, with two interactive hover cards.

## Changelog

### v0.1.15
- **Restored unified context dashboard layout in the aux side pane**: removed the `v0.1.14` aux-only card reordering (pinning Current Context to top), 2×2 `.aux-hero-strip` split, and collapsible "Detailed telemetry & metadata" (`<details id="aux-telemetry-details">`) drawer so the side pane shares the same module order and full 9-tile stats strip as the main view while keeping all other SVG icon, popover, TTL tick, and stylesheet deduplication improvements.

### v0.1.14
- **Aligned weekly quota charts, 5-minute slices, and per-pool breakdown**: reconciled staggered per-pool weekly cycles (e.g., Gemini vs. Claude/GPT) at 5-minute slice granularity so pre-reset skills/tools/commands never leak across cycle boundaries, aligned 7-day chart totals and 8-week heatmap `inCycle` cells with KPIs, and handled cycle rollover ETag invalidation and untouched-pool zeroing.
- **UI architecture, accessibility & stylesheet polish**: introduced a unified inline SVG icon system (`AGY.icons`) and declarative rich Tooltip/Popover (`data-tip` / `data-popover`); migrated topbar, charts, and view handlers to event delegation with search focus preservation, `Escape`-to-close dialog a11y, `:focus-visible` rings, and collapsible aux-pane secondary telemetry; added 1s in-place cache TTL countdown ticks, semantic theme tokens, and deduplicated 67 repeated selector overrides in `app.css`.

### v0.1.13
- **End-to-end backend hot-path & parsing optimizations**: added `CJK_TEST_RE` ASCII fast path and `indexOf('\n')` line counting in `tokenizer.mjs`; 4-epoch `MODEL_META_CACHES` (512 FIFO per bucket) in `pricing.mjs`; 4096-char header timestamp lookup, safe trailing `exitCode` extraction, and cursor-indexed tool-call pairing in `parser.mjs`; streaming early-exit `truncate()`, media `statSync` cache, and `_overviewCache` / `_stepBrowserCache` in `session-detail.mjs`; 1s success-only TTL cache in `sqlite-meta.mjs`; pre-split HUD template assembly in `native-hud-script.mjs`; and native `zlib.crc32` fast path in `updater.mjs`.
- **Response caching, non-blocking startup warmup & hover prefetch**: added `Buffer`-backed static asset cache, pre-split HTML template cache, and `sessionResponseCache` (caching both full and `omitSessions=1` payloads with pre-serialized `out.json`) in `router.mjs`; added single-flight `warmRecentSession()` scheduled asynchronously via `setImmediate` after listening in `main.mjs`; and added `GET /api/prefetch` with bounded 10s TTL throttling from Native HUD and 120ms debounced Insights session-card hover (clearing timer on click/leave).

### v0.1.12
- **Fixed Native HUD popover flipping below the composer when expanding "More Stats"**: reworked `positionPopover()` to compare available space above vs. below the anchor and stay on the larger side (keeping bottom-composer popovers above the input box), clamping `maxHeight` dynamically with a themed internal vertical scrollbar (`overflow-y: auto`, `overscroll-behavior: contain`) so tall popovers remain reachable in short windows.

### v0.1.11
- **Added "Token Usage" Hero tile in Context Stats**: upgraded the top telemetry strip to a responsive 9-tile full-row grid (4 Hero tiles + 5 Mini tiles across desktop, tablet, and 440px sidebar), adding a dedicated Token Usage tile with total billable tokens, USD estimated cost badge, 3-segment Cache / Fresh Input / Output bar, breakdown subtitle, and click-to-jump to the Token Stats donut.
- **Aligned Native HUD & panel "Turns / Steps" metric**: fixed the Native HUD speed popover using raw trajectory event count (`totalSteps`) instead of LLM request steps (`requests`); the main row now matches the panel, while raw trajectory count is preserved under More Stats as `Raw Steps`.
- **Eliminated buffered-burst & short-sample speed spikes**: introduced shared `isBufferedBurst()` gating in `official-context.mjs` across per-call speed, official totals, `session-detail.mjs`, and `projection.mjs` (`CACHE_VERSION` bumped to `16`), and prevented `hud-snapshot.mjs` from falling back past `isShortSample` to unfiltered raw speeds—removing `7,000–14,000+ tok/s` peak artifacts and inflated session/Insights averages.
- **Full Decode / E2E popover sync & streaming badge fix**: added a synced `Decode | E2E` toggle pill in the Native HUD speed popover header so clicking either the inline gauge or the popover toggle updates Avg / Peak / Latest speed, the throughput sparkline, and the More Stats counterpart row together; fixed `speedSource === 'streaming'` being mislabeled as Estimated.

### v0.1.10
- **Slimmed release & local install footprint (-43.5%)**: excluded non-runtime `docs/` from GitHub Release zips and `scripts/install-plugin.ps1` while automatically cleaning up obsolete files on install, shrinking the installed plugin footprint from `1.64 MB` to `0.93 MB`.
- **Removed redundant inline Account Quota ring beside the model selector**: since Antigravity's native UI now displays account quota directly, removed the Native HUD dual-ring quota indicator, popover, Preferences toggle, and 3-second LS RPC quota polling (keeping the sidebar Insights quota runway & AI credits strip intact); inline indicators now focus cleanly on Context Ring + Speed Gauge/5m TTL dot.
- **Modularized Native HUD injected script**: refactored `lib/native-hud-script.mjs` from a 2,000-line template literal into a 56-line assembler loading standalone `lib/hud/inject.js` (directly lintable via `node --check`) and `lib/hud/inject.css` (single theme-variable block + lightweight CSS compaction), reducing CDP injection payload by 23% vs `v0.1.9`.
- **Targeted code hygiene & single-source versioning**: centralized `PLUGIN_VERSION` in `lib/env.mjs` removing scattered version hardcodes, reused `STATIC_WEB_PATHS` in `router.mjs`, fixed duplicate `catToolDefs` key in `i18n.js`, and cleaned up 16 unused i18n keys, 3 dead backend functions, and 9 orphan CSS classes.

### v0.1.9
- **Optional Native Inline HUD (opt-in, disabled by default)**: uses Node 24 native loopback CDP + Shadow DOM to mount inline indicators next to the model selector (Context Ring → Speed Gauge + 5m TTL dot → Dual-Ring Quota) and a read-only Workspace/Git branch strip above the composer; adds a dedicated Native HUD diagnostic/reconnect card and per-module toggles in Preferences.
- **Three interactive hover cards**: hover-bridge popovers (160ms grace timer) with zh/en i18n and Light / Dark / High-Contrast theme sync:
  - **Context Window**: all 9 official breakdown categories (splitting `Subagents`, `Plugins`, and `Rules` independently) + Remaining space, expandable per-category child lists, and bottom step cache-reuse vs fresh-input bar.
  - **Session Stats**: turns/steps, actual model, billable total tokens, USD (`$`) estimated API cost, avg/peak/latest speed, embedded dual-line SVG sparkline (last 14 calls throughput & cache hit %), collapsible More Stats, and Model/Tool/TTFT durations.
  - **Account Quota**: manual `↻` force refresh, 5h & 7d bars, weekly expected-pace tick marker, Day X/7 budget & runway estimate, plus plan/AI credits summary and a footer entry to open the sidebar.
- **Realtime refresh & resilience fixes**: added 2.5s in-memory official metadata fingerprint refresh in `SessionDetailStore` so live telemetry never stalls behind disk mtime; SQLite metadata fallback for brand-new conversations; fixed CDP target filtering so main windows whose title contains `agy-context` are never dropped; added periodic CDP liveness self-heal, stale/disconnected banner, `window.focus` refresh, and in-place popover refresh preserving expanded states.

### v0.1.8
- **Exact context usage alignment with official Antigravity API usage**: `official-context.mjs` now prefers the latest turn's actual API `usage` (`input + cacheRead + cacheCreation + output`) for `usedTokens`, falling back to `estimatedTokensUsed` / `breakdownSum` only when prompt usage is unavailable—eliminating heuristic tokenizer drift and missing latest-turn output against the official UI.
- **Proportional non-negative composition scaling**: `normalizeComposition` and `officialCompositionWithSplit` add latest-turn output to `assistant` before scaling all 10 buckets proportionally and reconciling rounding residuals cleanly without zeroing `injected` or producing negative buckets; bumped `CACHE_VERSION` to `15` and updated `docs/DEVELOPMENT.md`.

### v0.1.7
- **Manual 4-mode theme switcher with persistence**: added a compact topbar cycle button (`Auto / Dark / Light / HC`, collapsing to an icon button in the 440px Aux sidebar) and a synced 4-option segmented selector in Preferences; persists `themeMode` with SSR Zero-FOUC injection, locks manual themes against host `theme-change` events, and restores host/system detection when switched back to `Auto`.
- **Sitewide Linear/Vercel visual polish**: refined Light, Dark, and High-Contrast semantic tokens, card elevation, and 440px narrow-sidebar zero-overflow layout.
- **Unified 8-tile Context Stats strip & developer guide**: upgraded Context Stats into 3 Hero tiles (Cache Hit Rate, Output Speed with Decode/E2E toggle & sparkline, Context Usage) + 5 Mini tiles, and added the 15-chapter `docs/DEVELOPMENT.md`.
- **Subagent Insights rollup**: filters subagent rows from the Insights list while rolling their usage into the root session family totals.

### v0.1.6
- **Version & Updates card**: the Preferences drawer now shows the installed version, last check time and latest release status, with manual checks, an auto-check toggle and an optional update proxy.
- **Built-in self-updater**: downloads the GitHub Release zip into the installed plugin directory, verifies `SHA256SUMS.txt`, swaps files and asks for a plugin reload or Antigravity restart. Antigravity does not auto-update third-party plugins by itself.

### v0.1.5
- **Dual-window Quota Runway & AI Credits**: added an Insights top strip with instant `Tightest / 5h / 7d` and `Left / Used` toggles, `GetUserStatus` plan & AI credits balance (with optional local billing-day renewal countdown), and 45-minute rolling burn-rate (`%/h`) & exhaustion runway forecasting.

### v0.1.4
- **Fixed totals not matching timeline steps**: Token Stats now splits Planned / Compaction / Total, and Recent Calls includes `CHECKPOINT` rows with a Compaction badge.
- **Clarified cache accounting**: the primary cache-hit rate uses planned calls; the tooltip also shows compaction and combined rates. Billable, input and output totals now accumulate official per-call values including `cacheCreationTokens`.

### v0.1.3
- **Orchestrator vs Executor / Model Usage card & route pill**: localized model/effort labels, cold-switch tracking, 0ms folding, and left-aligned Tool Calls layout.
- **Unified pricing & compaction reconciliation**: aligned official dated rates and included `CHECKPOINT` compaction costs so cards match top billing totals.

### v0.1.2
- **Recent Calls collapsible paginated table**: 11-column per-call telemetry table with Plan/Exec role attribution, thinking share, Cold/Partial/Warm cache badges, short-sample speed guard, retry/error states, pagination (`10 / 20 / 50`), filters, and step jump links.
- **0ms in-place folding & performance overhaul**: added card-level in-place collapse toggles to Recent Calls, Events, Files, and Commands; slimmed `/api/step` by ~94% with on-demand item loading (`?itemId=`) and backend full-text search (`?q=`); added `rev` poll short-circuiting, stale-while-revalidate tab switching, and `content-visibility: auto`.

### v0.1.1
- **Weekly Quota Insights view**: added `Weekly Quota` range backed by `RetrieveUserQuotaSummary`, 5-minute + model-pool slicing, and calendar-week fallback; aligned streaming decode tok/s and cache hit rate with official telemetry plus immediate post-`/compact` context reset.

### v0.1.0
- Initial release: cross-session insights, Context dashboard, Context Browser & DNA view, Events/Files/Commands tracking, and multi-agent Fleet view.

## Compared with dsh-context

Reference: [dsh-context](https://github.com/bowenliang123/dsh-context) 0.87. See [docs/parity-with-dsh-context.md](docs/parity-with-dsh-context.md).

| Capability | dsh-context | agy-context |
| --- | :---: | :---: |
| Cross-session insights | ✅ | ✅ |
| Per-session context dashboard | ✅ | ✅ |
| Official snapshot + dual window | ✅ | ✅ (when LS is available) |
| Timeline Step/Turn × Total/Delta/Overview | ✅ | ✅ |
| Context Browser / DNA / deltas | ✅ | ✅ |
| Events / file activity / commands | ✅ | ✅ |
| Multi-agent fleet & collaboration timeline | ✅ | ✅ (inferred) |
| Jump back into a specific conversation | ✅ | ❌ no stable host API |
| Pin / Lock to Main Agent | ✅ | ❌ host extension API |
| `/context` slash command | ✅ | ❌ host-fixed slash list |
| System prompt prefix / suffix | ✅ | ❌ cannot rewrite host prompt |
| Inline attachment preview (PDF / Office) | ✅ | ⚠️ images only |

## Known limitations

- No “chat” jump: the sidecar can only toggle panes, not open a specific conversation
- Insights and per-session pages differ by ~9% because `toolDefs` is not available in cached cross-session projections
- Sub-agent lineage is inferred from `conversation_summaries` and `transcript.jsonl`, not authoritative host data
- First Fleet load parses full family transcripts (a few seconds); later loads hit the cache
- Without `ANTIGRAVITY_LS_ADDRESS` (standalone mode) there is no official snapshot and windows fall back to estimates
- Attachments: images only (`/api/attachment`)

## How it works

- **L1 metadata**: read-only `conversation_summaries.db` (`node:sqlite`, directory-scan fallback)
- **L2 incremental projection cache**: updated by `transcript.jsonl` `mtimeMs + size`
- **L3 on-demand details**: stream `transcript_full.jsonl` per step, LRU cache of 4 sessions
- **Official snapshot & quota**: `GetCascadeTrajectoryGeneratorMetadata` and `RetrieveUserQuotaSummary` via `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN`, with on-demand `/api/step?itemId=`, backend search (`?q=`), and `rev` short-circuit polling
- **Checkpoints**: `CHECKPOINT` steps reset the cumulative context and are recorded as compaction events

## Development

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the full developer guide (Chinese).

```bash
node sidecars/context_panel/main.mjs --standalone-port 17846   # standalone (no LS snapshot)
node tests/verify.mjs                                          # backend self-check
```

## License

[Apache-2.0](LICENSE).

This project is a derivative work of [dsh-context](https://github.com/bowenliang123/dsh-context) (Copyright 2025 bowenliang123, Apache-2.0): its context-insight feature set and UI information architecture were ported to the Antigravity sidecar runtime with a zero-build implementation. See [NOTICE](NOTICE) for the list of modifications.
