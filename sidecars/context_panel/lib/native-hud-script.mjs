function toSafeLiteral(value) {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(/<\//g, '<\\/');
}

export function buildNativeHudScript({ version = '0.1.9', config = {} } = {}) {
  const initCfg = {
    lang: config?.lang === 'en' ? 'en' : 'zh',
    themeMode: typeof config?.themeMode === 'string' ? config.themeMode : 'auto',
    showContext: config?.showContext !== false,
    showQuota: config?.showQuota !== false,
    showSpeed: config?.showSpeed !== false,
    showGit: config?.showGit !== false,
  };

  return `(() => {
  try {
    if (globalThis.__agyContextHud && typeof globalThis.__agyContextHud.dispose === 'function') {
      globalThis.__agyContextHud.dispose();
    }
  } catch {}

  const VERSION = ${toSafeLiteral(String(version || '0.1.9'))};
  const ROOT_ATTR = 'data-agy-context-hud-root';
  const POLL_MS = 3000;
  const TTL_TICK_MS = 1000;
  const DEBOUNCE_MS = 200;
  const CLOSE_DELAY_MS = 160;
  const WEEK_MS = 7 * 86400000;

  const I18N = {
    zh: {
      offlineBanner: 'Sidecar 休眠或未连接 · 点击打开侧边栏可自动恢复',
      ctxTitle: '上下文窗口',
      ctxUsedLabel: '已使用',
      ctxRemaining: '剩余空间',
      ctxNative: '原生窗口',
      ctxCachedReuse: '缓存复用上下文',
      ctxFreshInput: '本步新增输入',
      srcOfficial: '实测',
      srcPostCompact: '压缩后估算',
      srcEstimated: '估算',
      srcUnavailable: '暂不可用',
      ctxItem_messages: '消息',
      ctxItem_systemPrompt: '系统提示',
      ctxItem_systemTools: '系统工具',
      ctxItem_skills: '技能',
      ctxItem_subagents: '子智能体',
      ctxItem_plugins: '插件',
      ctxItem_otherOverhead: '其他开销',
      ctxItem_mcpTools: 'MCP 工具',
      ctxItem_rules: '规则',
      chatChild_user: '用户输入',
      chatChild_assistant: '助手回复',
      chatChild_toolResults: '工具返回',
      chatChild_injected: '注入消息',
      chatChild_media: '媒体附件',
      chatChild_other: '其他消息',
      bucket_systemBase: '系统提示',
      bucket_toolDefs: '工具定义',
      bucket_user: '用户输入',
      bucket_injected: '注入上下文',
      bucket_skills: '技能',
      bucket_assistant: '助手回复',
      bucket_thinking: '思考过程',
      bucket_tools: '工具调用',
      bucket_media: '媒体附件',
      bucket_other: '其他',
      speedTitle: '会话统计',
      speedTurnsSteps: '轮次 / 步数',
      speedActualModel: '实际模型',
      speedTotalTokens: '累计 Token',
      speedEstCost: 'API 参考费用',
      speedAvg: '平均速度',
      speedPeak: '峰值速度',
      speedLatest: '最近速度',
      speedChartTitle: '近期吞吐与缓存',
      speedChartEmpty: '等待更多调用样本',
      speedLegendTps: '速度 (tok/s)',
      speedLegendCache: '缓存命中率 (%)',
      speedOutput: '输出',
      speedTtftShort: 'TTFT',
      speedSrcStream: '流式',
      speedSrcEst: '估算',
      speedCacheHit: '缓存命中',
      speedMoreStats: '更多统计',
      speedE2e: '端到端 E2E',
      speedTtl: '5m TTL 空闲',
      speedTtlWarm: '热缓存',
      speedTtlCooling: '即将过期',
      speedTtlCold: '已冷却',
      speedToolCalls: '工具调用',
      speedCompactions: '上下文压缩',
      speedClickHint: '点击速度表切换 Decode / E2E',
      speedModelTime: '模型用时',
      speedToolTime: '工具用时',
      speedFirstToken: '首 Token 延迟',
      quotaTitle: '账号额度',
      quotaRefreshTitle: '刷新额度',
      quota5h: '5h',
      quota7d: '周',
      quotaAhead: '超前',
      quotaSpare: '充裕',
      quotaOnTrack: '按当前节奏可撑至重置',
      quotaViewAccount: '查看账号与额度',
      quotaOpenPanelHint: '请在右侧插件栏打开 agy-context',
      quotaCreditsUnit: 'AI Credits',
      gitTitle: '工作区与分支',
      gitBranch: '当前分支',
      gitWorkspace: '工作区',
      gitDetached: '分离头指针 (Detached HEAD)',
    },
    en: {
      offlineBanner: 'Sidecar idle or disconnected · Open panel to resume',
      ctxTitle: 'Context Window',
      ctxUsedLabel: 'Used',
      ctxRemaining: 'Remaining',
      ctxNative: 'Native Window',
      ctxCachedReuse: 'Cached Context',
      ctxFreshInput: 'Fresh Input',
      srcOfficial: 'Measured',
      srcPostCompact: 'Post-Compact Est.',
      srcEstimated: 'Estimated',
      srcUnavailable: 'Unavailable',
      ctxItem_messages: 'Messages',
      ctxItem_systemPrompt: 'System Prompt',
      ctxItem_systemTools: 'System Tools',
      ctxItem_skills: 'Skills',
      ctxItem_subagents: 'Subagents',
      ctxItem_plugins: 'Plugins',
      ctxItem_otherOverhead: 'Other Overhead',
      ctxItem_mcpTools: 'MCP Tools',
      ctxItem_rules: 'Rules',
      chatChild_user: 'User',
      chatChild_assistant: 'Assistant',
      chatChild_toolResults: 'Tool Output',
      chatChild_injected: 'Injected',
      chatChild_media: 'Media',
      chatChild_other: 'Other',
      bucket_systemBase: 'System',
      bucket_toolDefs: 'Tool Defs',
      bucket_user: 'User',
      bucket_injected: 'Injected',
      bucket_skills: 'Skills',
      bucket_assistant: 'Assistant',
      bucket_thinking: 'Thinking',
      bucket_tools: 'Tool Calls',
      bucket_media: 'Media',
      bucket_other: 'Other',
      speedTitle: 'Session Stats',
      speedTurnsSteps: 'Turns / Steps',
      speedActualModel: 'Actual Model',
      speedTotalTokens: 'Total Tokens',
      speedEstCost: 'Est. API Cost',
      speedAvg: 'Avg Speed',
      speedPeak: 'Peak Speed',
      speedLatest: 'Latest Speed',
      speedChartTitle: 'Recent Throughput & Cache',
      speedChartEmpty: 'Waiting for more call samples',
      speedLegendTps: 'Speed (tok/s)',
      speedLegendCache: 'Cache Hit (%)',
      speedOutput: 'Output',
      speedTtftShort: 'TTFT',
      speedSrcStream: 'Stream',
      speedSrcEst: 'Est.',
      speedCacheHit: 'Cache Hit',
      speedMoreStats: 'More Stats',
      speedE2e: 'End-to-End',
      speedTtl: '5m TTL Idle',
      speedTtlWarm: 'Warm',
      speedTtlCooling: 'Cooling',
      speedTtlCold: 'Cold',
      speedToolCalls: 'Tool Calls',
      speedCompactions: 'Compactions',
      speedClickHint: 'Click gauge to toggle Decode / E2E',
      speedModelTime: 'Model Time',
      speedToolTime: 'Tool Time',
      speedFirstToken: 'First Token Latency',
      quotaTitle: 'Account Quota',
      quotaRefreshTitle: 'Refresh quota',
      quota5h: '5h',
      quota7d: '7d',
      quotaAhead: 'Ahead',
      quotaSpare: 'Spare',
      quotaOnTrack: 'On track until reset',
      quotaViewAccount: 'View Account & Quota',
      quotaOpenPanelHint: 'Open agy-context in right sidebar',
      quotaCreditsUnit: 'AI Credits',
      gitTitle: 'Workspace & Git Branch',
      gitBranch: 'Branch',
      gitWorkspace: 'Workspace',
      gitDetached: 'Detached HEAD',
    },
  };

  const OFFICIAL_ITEM_COLORS = {
    messages: '#2563eb',
    systemPrompt: '#ea580c',
    systemTools: '#0d9488',
    skills: '#78716c',
    subagents: '#6366f1',
    plugins: '#9333ea',
    otherOverhead: '#94a3b8',
    mcpTools: '#64748b',
    rules: '#a1a1aa',
  };

  const BUCKET_COLORS = {
    systemBase: '#ea580c',
    toolDefs: '#0d9488',
    user: '#2563eb',
    injected: '#6366f1',
    skills: '#78716c',
    assistant: '#3b82f6',
    thinking: '#eab308',
    tools: '#0d9488',
    media: '#9333ea',
    other: '#94a3b8',
  };

  let cfg = Object.assign({
    lang: 'zh',
    themeMode: 'auto',
    showContext: true,
    showQuota: true,
    showSpeed: true,
    showGit: true,
  }, ${toSafeLiteral(initCfg)});

  let disposed = false;
  let mounted = false;
  let mountMode = 'none'; // 'inline' | 'fallback' | 'none'

  let inlineRootEl = null;
  let inlineShadow = null;
  let inlineWrapEl = null;
  let inlineBarEl = null;
  let anchoredCardEl = null;
  let anchoredModelEl = null;

  let gitRootEl = null;
  let gitShadow = null;
  let gitWrapEl = null;
  let gitBarEl = null;

  let popRootEl = null;
  let popShadow = null;
  let popWrapEl = null;
  let popoverEl = null;
  let activePillType = '';
  let activePillEl = null;

  let currentConvId = '';
  let lastRev = '';
  let snapshot = null;
  let speedMode = 'decode';
  let reqSeq = 0;
  let fetchInFlight = false;
  let pendingForceRefresh = false;

  let consecutiveTimeouts = 0;
  let hostOffline = false;
  let expandedCtxKey = '';
  let moreStatsOpen = false;
  let quotaRefreshing = false;
  let closePopTimer = null;
  let openPanelHintTimer = null;
  let openPanelHintActive = false;

  const pendingRequests = new Map();
  let pollTimer = null;
  let ttlTimer = null;
  let observer = null;
  let observerDebounce = null;

  const origPushState = typeof history !== 'undefined' && typeof history.pushState === 'function'
    ? history.pushState
    : null;
  const origReplaceState = typeof history !== 'undefined' && typeof history.replaceState === 'function'
    ? history.replaceState
    : null;

  function isZh() {
    return cfg.lang !== 'en';
  }

  function tr(key) {
    const dict = I18N[isZh() ? 'zh' : 'en'] || I18N.zh;
    return dict[key] || I18N.en[key] || key;
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtTokensLoc(n) {
    const v = Math.max(0, Number(n) || 0);
    if (isZh()) {
      if (v >= 10000) {
        return (v / 10000).toFixed(v >= 1000000 ? 1 : 2) + '万';
      }
      return String(Math.round(v));
    }
    if (v >= 1000000) return (v / 1000000).toFixed(v >= 10000000 ? 1 : 2) + 'M';
    if (v >= 1000) return (v / 1000).toFixed(v >= 100000 ? 0 : 1) + 'K';
    return String(Math.round(v));
  }

  function fmtCostUsd(usd) {
    const v = Number(usd) || 0;
    if (v === 0) return '$0.00';
    if (v < 0.01) return '$' + v.toFixed(4);
    if (v < 1) return '$' + v.toFixed(3);
    return '$' + v.toFixed(2);
  }

  function fmtResetLoc(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const d = Math.floor(totalSec / 86400);
    const h = Math.floor((totalSec % 86400) / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (isZh()) {
      if (d > 0) return d + '天' + h + '小时后';
      if (h > 0) return h + '小时' + m + '分后';
      if (m > 0) return m + '分后';
      return s + '秒后';
    }
    if (d > 0) return 'in ' + d + 'd ' + h + 'h';
    if (h > 0) return 'in ' + h + 'h ' + m + 'm';
    if (m > 0) return 'in ' + m + 'm';
    return 'in ' + s + 's';
  }

  function fmtElapsedLoc(ms) {
    const v = Math.max(0, Number(ms) || 0);
    if (v <= 0) return isZh() ? '0秒' : '0s';
    if (v < 1000) return Math.round(v) + 'ms';
    if (v < 60000) return (v / 1000).toFixed(1) + (isZh() ? '秒' : 's');
    const totalSec = Math.floor(v / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return isZh() ? (h + '小时' + m + '分') : (h + 'h ' + m + 'm');
    return isZh() ? (m + '分' + s + '秒') : (m + 'm ' + s + 's');
  }

  function fmtInt(n) {
    const v = Math.round(Number(n) || 0);
    try {
      return v.toLocaleString('en-US');
    } catch {
      return String(v);
    }
  }

  function getConversationId() {
    try {
      const path = String(location && location.pathname ? location.pathname : '');
      const m = /^\\/c\\/([^/?#]+)/.exec(path);
      return m && m[1] ? decodeURIComponent(m[1]) : '';
    } catch {
      return '';
    }
  }

  function detectTheme() {
    if (cfg.themeMode === 'light' || cfg.themeMode === 'dark' || cfg.themeMode === 'hc') {
      return cfg.themeMode;
    }
    try {
      const parseBg = (el) => {
        if (!el) return null;
        const bg = getComputedStyle(el).backgroundColor || '';
        const m = /^rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)$/i.exec(bg);
        if (!m) return null;
        const alpha = m[4] === undefined ? 1 : Number(m[4]);
        if (alpha === 0) return null;
        return [Number(m[1]), Number(m[2]), Number(m[3])];
      };
      const rgb = parseBg(anchoredCardEl) || parseBg(document.body) || parseBg(document.documentElement);
      if (!rgb) return 'dark';
      const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
      return lum < 128 ? 'dark' : 'light';
    } catch {
      return 'dark';
    }
  }

  function callHost(payload, timeoutMs = 4500) {
    if (disposed || typeof globalThis.__agyContextHudSend !== 'function') {
      return Promise.resolve(null);
    }
    const requestId = 'hud-' + (++reqSeq);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        resolve(null);
      }, timeoutMs);
      pendingRequests.set(requestId, { resolve, timer });
      try {
        globalThis.__agyContextHudSend(JSON.stringify(Object.assign({}, payload, { requestId })));
      } catch {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        resolve(null);
      }
    });
  }

  function receive(reply) {
    if (!reply || typeof reply !== 'object') return;
    const id = reply.requestId;
    if (!id || !pendingRequests.has(id)) return;
    const entry = pendingRequests.get(id);
    pendingRequests.delete(id);
    clearTimeout(entry.timer);
    entry.resolve(reply);
  }

  function isExcludedNode(el, minWidth = 180) {
    if (!el || el.nodeType !== 1) return true;
    if (el.closest('[data-testid="side-question-tab-conversation"]')) return true;
    if (el.closest('.xterm')) return true;
    if (el.closest('[' + ROOT_ATTR + ']')) return true;
    try {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return true;
      const rect = el.getBoundingClientRect();
      if (!rect || rect.width < minWidth || rect.height <= 0) return true;
    } catch {
      return true;
    }
    return false;
  }

  function findModelTriggerAnchor() {
    if (!document || !document.body) return null;
    const triggers = document.querySelectorAll('[data-testid="model-selector-trigger"]');
    const valid = [];
    for (const model of triggers) {
      if (isExcludedNode(model, 24)) continue;
      const card = model.closest('.surface-composer-card') || model.closest('[data-testid="agent-input-box"]');
      if (card && isExcludedNode(card, 180)) continue;
      valid.push({ model, card: card || null });
    }
    if (!valid.length) return null;
    valid.sort((a, b) => b.model.getBoundingClientRect().bottom - a.model.getBoundingClientRect().bottom);
    const chosen = valid[0];
    const isRowFlex = (el) => {
      if (!el || el === chosen.card) return false;
      try {
        const cs = getComputedStyle(el);
        return (cs.display === 'flex' || cs.display === 'inline-flex')
          && !String(cs.flexDirection || 'row').startsWith('column');
      } catch {
        return false;
      }
    };
    const isSpreadFlex = (el) => {
      try {
        const jc = String(getComputedStyle(el).justifyContent || '');
        return jc === 'space-between' || jc === 'space-around' || jc === 'space-evenly';
      } catch {
        return false;
      }
    };
    const countNonHudChildren = (el) => {
      let n = 0;
      for (const ch of el.children) {
        if (!ch.hasAttribute(ROOT_ATTR)) n++;
      }
      return n;
    };
    const hasEnclosingNonSpreadRowFlex = (el) => {
      let cur = el.parentElement;
      while (cur && cur !== chosen.card) {
        if (isRowFlex(cur)) return !isSpreadFlex(cur);
        if (countNonHudChildren(cur) !== 1) return false;
        cur = cur.parentElement;
      }
      return false;
    };
    let anchor = chosen.model;
    while (anchor.parentElement && anchor.parentElement !== chosen.card) {
      const parent = anchor.parentElement;
      if (isRowFlex(parent)) {
        if (countNonHudChildren(parent) === 1 && hasEnclosingNonSpreadRowFlex(parent)) {
          anchor = parent;
          continue;
        }
        break;
      }
      anchor = parent;
    }
    if (!anchor.parentElement) return null;
    let beforeNode = anchor.nextSibling;
    while (beforeNode && beforeNode.nodeType === 1 && beforeNode.hasAttribute(ROOT_ATTR)) {
      beforeNode = beforeNode.nextSibling;
    }
    return {
      model: chosen.model,
      card: chosen.card,
      parent: anchor.parentElement,
      beforeNode,
    };
  }

  function findFallbackComposerHost() {
    if (!document || !document.body) return null;
    const collectValid = (nodes) => {
      const list = [];
      for (const el of nodes) {
        if (!isExcludedNode(el, 180)) list.push(el);
      }
      if (!list.length) return null;
      list.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
      return list[0];
    };

    let found = collectValid(document.querySelectorAll('.surface-composer-card'));
    if (found) return found;

    found = collectValid(document.querySelectorAll('[data-testid="agent-input-box"]'));
    if (found) return found;

    const inputs = document.querySelectorAll('[aria-label="Message input"], [data-agy-original-aria-label="Message input"]');
    const cards = [];
    for (const inp of inputs) {
      const card = inp.closest('.rounded-xl, .rounded-2xl, form, div');
      if (card && !cards.includes(card)) cards.push(card);
    }
    return collectValid(cards);
  }

  const THEME_VARS_CSS = \`
    .hud-wrap {
      --hud-ink: #e4e4e7;
      --hud-muted: #a1a1aa;
      --hud-subtle: #71717a;
      --hud-hover-bg: rgba(255, 255, 255, 0.08);
      --hud-row-hover: rgba(255, 255, 255, 0.06);
      --hud-track: rgba(255, 255, 255, 0.16);
      --hud-ring-neutral: #d4d4d8;
      --hud-accent: #38bdf8;
      --hud-good: #4ade80;
      --hud-warn: #f59e0b;
      --hud-danger: #f87171;
      --hud-border: rgba(255, 255, 255, 0.12);
      --hud-pop-bg: #18181b;
      --hud-pop-border: rgba(255, 255, 255, 0.16);
      --hud-pop-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
      --hud-card-bg: rgba(255, 255, 255, 0.045);
      --hud-badge-bg: rgba(255, 255, 255, 0.1);
      --hud-tick: #f4f4f5;
      --hud-offline-bg: rgba(245, 158, 11, 0.14);
      --hud-offline-border: rgba(245, 158, 11, 0.35);
      --hud-offline-ink: #fcd34d;
      --hud-chart-speed: #3b82f6;
      --hud-chart-fill: rgba(59, 130, 246, 0.16);
      --hud-chart-cache: #22c55e;
      --hud-chart-mean: rgba(161, 161, 170, 0.5);
      color: var(--hud-ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
    }
    .hud-wrap[data-theme="light"] {
      --hud-ink: #18181b;
      --hud-muted: #71717a;
      --hud-subtle: #a1a1aa;
      --hud-hover-bg: rgba(24, 24, 27, 0.06);
      --hud-row-hover: rgba(24, 24, 27, 0.045);
      --hud-track: rgba(24, 24, 27, 0.12);
      --hud-ring-neutral: #52525b;
      --hud-accent: #2563eb;
      --hud-good: #16a34a;
      --hud-warn: #d97706;
      --hud-danger: #dc2626;
      --hud-border: rgba(24, 24, 27, 0.1);
      --hud-pop-bg: #ffffff;
      --hud-pop-border: rgba(24, 24, 27, 0.14);
      --hud-pop-shadow: 0 12px 28px rgba(0, 0, 0, 0.14);
      --hud-card-bg: #f4f4f5;
      --hud-badge-bg: rgba(24, 24, 27, 0.07);
      --hud-tick: #27272a;
      --hud-offline-bg: rgba(217, 119, 6, 0.1);
      --hud-offline-border: rgba(217, 119, 6, 0.32);
      --hud-offline-ink: #92400e;
      --hud-chart-speed: #2563eb;
      --hud-chart-fill: rgba(37, 99, 235, 0.12);
      --hud-chart-cache: #16a34a;
      --hud-chart-mean: rgba(113, 113, 122, 0.45);
    }
    .hud-wrap[data-theme="hc"] {
      --hud-ink: #ffffff;
      --hud-muted: #e4e4e7;
      --hud-subtle: #d4d4d8;
      --hud-hover-bg: rgba(255, 255, 255, 0.18);
      --hud-row-hover: rgba(255, 255, 255, 0.16);
      --hud-track: rgba(255, 255, 255, 0.35);
      --hud-ring-neutral: #ffffff;
      --hud-accent: #38bdf8;
      --hud-good: #4ade80;
      --hud-warn: #facc15;
      --hud-danger: #f87171;
      --hud-border: #ffffff;
      --hud-pop-bg: #000000;
      --hud-pop-border: #ffffff;
      --hud-pop-shadow: 0 0 0 1px #ffffff;
      --hud-card-bg: #111111;
      --hud-badge-bg: rgba(255, 255, 255, 0.2);
      --hud-tick: #ffffff;
      --hud-offline-bg: #271a00;
      --hud-offline-border: #facc15;
      --hud-offline-ink: #facc15;
      --hud-chart-speed: #60a5fa;
      --hud-chart-fill: rgba(96, 165, 250, 0.22);
      --hud-chart-cache: #4ade80;
      --hud-chart-mean: rgba(255, 255, 255, 0.65);
    }
    .hud-wrap.is-stale {
      opacity: 0.55;
      transition: opacity 160ms ease;
    }
  \`;

  const INLINE_CSS = THEME_VARS_CSS + \`
    :host {
      display: inline-flex;
      align-items: center;
      flex-shrink: 0;
      vertical-align: middle;
    }
    .hud-inline-bar {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-height: 24px;
    }
    .hud-inline-bar:empty {
      display: none;
    }
    .hud-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 26px;
      padding: 0 6px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--hud-ink);
      font-size: 12.5px;
      font-weight: 500;
      line-height: 1;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      cursor: default;
      user-select: none;
      box-sizing: border-box;
      transition: background-color 120ms ease;
    }
    .hud-item.is-clickable {
      cursor: pointer;
    }
    .hud-item:hover {
      background: var(--hud-hover-bg);
    }
    .hud-item svg {
      flex-shrink: 0;
      display: block;
    }
    .hud-lbl {
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }
    .hud-wrap.is-compact .hud-lbl {
      display: none;
    }
    .hud-sep {
      color: var(--hud-subtle);
      font-weight: 400;
    }
    .hud-badge {
      font-size: 9.5px;
      font-weight: 600;
      padding: 1px 4px;
      border-radius: 4px;
      background: var(--hud-hover-bg);
      color: var(--hud-muted);
    }
    .hud-dot {
      width: 5px;
      height: 5px;
      border-radius: 999px;
      flex-shrink: 0;
    }
    .hud-dot.is-warm { background: var(--hud-good); }
    .hud-dot.is-cooling { background: var(--hud-warn); }
    .hud-dot.is-cold { background: var(--hud-subtle); }
  \`;

  const GIT_CSS = THEME_VARS_CSS + \`
    :host {
      display: block;
      width: 100%;
      box-sizing: border-box;
    }
    .hud-git-strip {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 0 10px 4px 10px;
      min-height: 0;
      font-size: 12px;
      line-height: 1.2;
      color: var(--hud-muted);
      user-select: none;
    }
    .hud-git-strip:empty {
      display: none;
      padding: 0;
    }
    .hud-git-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 5px;
      border-radius: 5px;
      color: var(--hud-muted);
      cursor: default;
      max-width: 100%;
      transition: background-color 120ms ease, color 120ms ease;
    }
    .hud-git-chip:hover {
      background: var(--hud-hover-bg);
      color: var(--hud-ink);
    }
    .hud-git-chip svg {
      flex-shrink: 0;
      display: block;
    }
    .hud-git-ws {
      max-width: 180px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .hud-git-br {
      max-width: 180px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
    }
    .hud-git-sep {
      color: var(--hud-subtle);
    }
  \`;

  const POPOVER_CSS = THEME_VARS_CSS + \`
    :host {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483647;
    }
    .hud-popover {
      position: fixed;
      top: -9999px;
      left: -9999px;
      z-index: 2147483647;
      pointer-events: none;
      opacity: 0;
      min-width: 240px;
      max-width: 320px;
      padding: 12px 14px;
      border-radius: 12px;
      border: 1px solid var(--hud-pop-border);
      background: var(--hud-pop-bg);
      color: var(--hud-ink);
      box-shadow: var(--hud-pop-shadow);
      font-size: 12px;
      line-height: 1.45;
      font-variant-numeric: tabular-nums;
      box-sizing: border-box;
      user-select: none;
    }
    .hud-popover.is-open {
      opacity: 1;
      pointer-events: auto;
    }
    .hud-popover.pop-w-context { width: 308px; }
    .hud-popover.pop-w-speed { width: 312px; }
    .hud-popover.pop-w-quota { width: 304px; }
    .hud-popover.pop-w-git { width: 256px; }

    .pop-offline {
      margin-bottom: 8px;
      padding: 5px 8px;
      border-radius: 7px;
      border: 1px solid var(--hud-offline-border);
      background: var(--hud-offline-bg);
      color: var(--hud-offline-ink);
      font-size: 11px;
      line-height: 1.35;
      font-weight: 500;
    }
    .pop-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 8px;
    }
    .pop-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--hud-ink);
    }
    .pop-pill-badge {
      display: inline-flex;
      align-items: center;
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 500;
      background: var(--hud-badge-bg);
      color: var(--hud-muted);
    }
    .pop-summary {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .pop-summary-main {
      font-size: 13px;
      font-weight: 600;
      color: var(--hud-ink);
    }
    .pop-summary-sub {
      font-size: 11.5px;
      color: var(--hud-muted);
    }
    .pop-bar {
      display: flex;
      height: 6px;
      border-radius: 999px;
      overflow: hidden;
      background: var(--hud-track);
      margin: 6px 0 8px 0;
    }
    .pop-bar.is-thin {
      height: 4px;
      margin: 6px 0;
    }
    .pop-seg {
      height: 100%;
      flex-shrink: 0;
    }
    .pop-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin: 3px 0;
      min-height: 20px;
    }
    .pop-key {
      color: var(--hud-muted);
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pop-val {
      font-weight: 500;
      color: var(--hud-ink);
      text-align: right;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .pop-val-trunc {
      max-width: 175px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
      color: var(--hud-ink);
      text-align: right;
    }
    .pop-ctx-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto 46px;
      align-items: center;
      gap: 6px;
      padding: 2px 4px;
      margin: 1px -4px;
      border-radius: 6px;
      font-size: 11.5px;
    }
    .pop-ctx-row.is-expandable {
      cursor: pointer;
    }
    .pop-ctx-row.is-expandable:hover {
      background: var(--hud-row-hover);
    }
    .pop-ctx-name {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
      color: var(--hud-ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pop-ctx-row.is-muted .pop-ctx-name {
      color: var(--hud-muted);
    }
    .pop-ctx-tok {
      color: var(--hud-ink);
      font-weight: 500;
      text-align: right;
      white-space: nowrap;
    }
    .pop-ctx-pct {
      color: var(--hud-muted);
      text-align: right;
      white-space: nowrap;
    }
    .pop-chev {
      display: inline-block;
      font-size: 10px;
      color: var(--hud-subtle);
      transition: transform 120ms ease;
    }
    .pop-chev.is-open {
      transform: rotate(90deg);
    }
    .pop-children {
      margin: 2px 0 4px 12px;
      padding-left: 8px;
      border-left: 1px solid var(--hud-border);
    }
    .pop-child-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 1.5px 0;
      font-size: 11px;
      color: var(--hud-muted);
    }
    .pop-child-lbl {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .pop-child-val {
      flex-shrink: 0;
      color: var(--hud-ink);
    }
    .pop-dot {
      display: inline-block;
      width: 7px;
      height: 7px;
      border-radius: 999px;
      flex-shrink: 0;
    }
    .pop-div {
      height: 1px;
      background: var(--hud-border);
      margin: 8px 0;
    }
    .pop-chart-card {
      margin: 8px 0;
      padding: 8px 10px;
      border-radius: 9px;
      background: var(--hud-card-bg);
      border: 1px solid var(--hud-border);
    }
    .pop-chart-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 11px;
      margin-bottom: 5px;
    }
    .pop-chart-title {
      font-weight: 600;
      color: var(--hud-ink);
    }
    .pop-chart-meta {
      color: var(--hud-muted);
      font-size: 10.5px;
    }
    .pop-chart-svg {
      display: block;
      width: 100%;
      height: 62px;
      overflow: visible;
    }
    .pop-chart-empty {
      height: 44px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      color: var(--hud-muted);
    }
    .pop-chart-legend {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-top: 4px;
      font-size: 10.5px;
      color: var(--hud-muted);
    }
    .pop-leg-item {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .pop-leg-line {
      display: inline-block;
      width: 10px;
      height: 2px;
      border-radius: 1px;
    }
    .pop-chart-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin-top: 5px;
      font-size: 10.5px;
      color: var(--hud-muted);
    }
    .pop-more-btn {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      padding: 4px 4px;
      margin: 2px -4px 0 -4px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--hud-muted);
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      box-sizing: content-box;
    }
    .pop-more-btn:hover {
      background: var(--hud-row-hover);
      color: var(--hud-ink);
    }
    .pop-more-body {
      margin-top: 4px;
      padding: 4px 6px;
      border-radius: 7px;
      background: var(--hud-card-bg);
    }
    .pop-hint {
      margin-top: 4px;
      font-size: 10.5px;
      color: var(--hud-muted);
    }
    .pop-refresh-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      padding: 0;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--hud-muted);
      font-size: 13px;
      cursor: pointer;
      transition: background-color 120ms ease, color 120ms ease;
    }
    .pop-refresh-btn:hover {
      background: var(--hud-row-hover);
      color: var(--hud-ink);
    }
    .pop-refresh-btn.is-spinning {
      animation: agyHudSpin 0.8s linear infinite;
      color: var(--hud-accent);
    }
    @keyframes agyHudSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    .pop-pool-title {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      color: var(--hud-ink);
      margin-bottom: 5px;
    }
    .pop-q-row {
      display: grid;
      grid-template-columns: 28px minmax(0, 1fr) auto;
      align-items: center;
      gap: 6px;
      font-size: 11.5px;
      margin-top: 4px;
    }
    .pop-q-lbl {
      color: var(--hud-ink);
      font-weight: 500;
    }
    .pop-q-reset {
      color: var(--hud-muted);
      font-size: 11px;
      text-align: right;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pop-q-pct {
      font-weight: 600;
      color: var(--hud-ink);
      text-align: right;
    }
    .pop-q-bar-wrap {
      position: relative;
      height: 6px;
      border-radius: 999px;
      background: var(--hud-track);
      margin: 4px 0 6px 0;
    }
    .pop-q-bar-fill {
      height: 100%;
      border-radius: 999px;
      transition: width 180ms ease;
    }
    .pop-q-tick {
      position: absolute;
      top: -2px;
      bottom: -2px;
      width: 2px;
      border-radius: 1px;
      background: var(--hud-tick);
      transform: translateX(-1px);
      pointer-events: none;
    }
    .pop-pace-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      color: var(--hud-muted);
      margin: 2px 0;
    }
    .pop-pace-good {
      color: var(--hud-good);
      font-weight: 500;
    }
    .pop-pace-warn {
      color: var(--hud-warn);
      font-weight: 500;
    }
    .pop-account-meta {
      font-size: 11px;
      color: var(--hud-muted);
      margin-bottom: 5px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pop-footer-btn {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      padding: 5px 6px;
      margin: 0 -6px -4px -6px;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: var(--hud-ink);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      box-sizing: content-box;
      transition: background-color 120ms ease;
    }
    .pop-footer-btn:hover {
      background: var(--hud-row-hover);
    }
  \`;

  function cancelClosePopover() {
    if (closePopTimer) {
      clearTimeout(closePopTimer);
      closePopTimer = null;
    }
  }

  function scheduleClosePopover() {
    cancelClosePopover();
    closePopTimer = setTimeout(() => {
      closePopTimer = null;
      hidePopover();
    }, CLOSE_DELAY_MS);
  }

  function tryOpenAgyContextPanel() {
    let clicked = false;
    try {
      const candidates = document.querySelectorAll('button, [role="tab"], [role="button"], a');
      for (const el of candidates) {
        if (!el || el.closest('[' + ROOT_ATTR + ']')) continue;
        const label = [
          el.getAttribute('aria-label') || '',
          el.getAttribute('title') || '',
          el.getAttribute('data-testid') || '',
          el.textContent || '',
        ].join(' ').toLowerCase();
        if (label.includes('agy-context')) {
          const rect = el.getBoundingClientRect();
          if (rect && rect.width > 0 && rect.height > 0) {
            el.click();
            clicked = true;
            break;
          }
        }
      }
    } catch {}

    if (clicked) {
      hidePopover();
      return;
    }

    void callHost({ type: 'openPanel' }, 2000).catch(() => null);
    openPanelHintActive = true;
    if (openPanelHintTimer) clearTimeout(openPanelHintTimer);
    if (activePillType === 'quota') {
      refreshOpenPopoverInPlace();
    }
    openPanelHintTimer = setTimeout(() => {
      openPanelHintTimer = null;
      openPanelHintActive = false;
      if (activePillType === 'quota') {
        refreshOpenPopoverInPlace();
      }
    }, 1800);
  }

  function handlePopoverClick(ev) {
    if (!ev || !ev.target || typeof ev.target.closest !== 'function') return;

    const ctxRow = ev.target.closest('[data-ctx-toggle]');
    if (ctxRow) {
      ev.stopPropagation();
      const key = ctxRow.getAttribute('data-ctx-toggle') || '';
      expandedCtxKey = expandedCtxKey === key ? '' : key;
      refreshOpenPopoverInPlace();
      return;
    }

    const moreBtn = ev.target.closest('[data-speed-more]');
    if (moreBtn) {
      ev.stopPropagation();
      moreStatsOpen = !moreStatsOpen;
      refreshOpenPopoverInPlace();
      return;
    }

    const refreshBtn = ev.target.closest('[data-quota-refresh]');
    if (refreshBtn) {
      ev.stopPropagation();
      if (quotaRefreshing) return;
      quotaRefreshing = true;
      refreshOpenPopoverInPlace();
      void requestSnapshot(true).finally(() => {
        quotaRefreshing = false;
        if (!disposed && activePillType === 'quota') {
          refreshOpenPopoverInPlace();
        }
      });
      return;
    }

    const openBtn = ev.target.closest('[data-open-panel]');
    if (openBtn) {
      ev.stopPropagation();
      tryOpenAgyContextPanel();
    }
  }

  function ensurePopoverHost() {
    if (disposed || !document || !document.body) return;
    if (popRootEl && popRootEl.isConnected) return;
    popRootEl = document.createElement('div');
    popRootEl.setAttribute(ROOT_ATTR, 'popover');
    popRootEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    document.body.appendChild(popRootEl);
    popShadow = popRootEl.attachShadow({ mode: 'open' });
    const styleEl = document.createElement('style');
    styleEl.textContent = POPOVER_CSS;
    popWrapEl = document.createElement('div');
    popWrapEl.className = 'hud-wrap';
    popoverEl = document.createElement('div');
    popoverEl.className = 'hud-popover';
    popoverEl.addEventListener('mouseenter', () => cancelClosePopover());
    popoverEl.addEventListener('mouseleave', () => scheduleClosePopover());
    popoverEl.addEventListener('click', handlePopoverClick);
    popWrapEl.appendChild(popoverEl);
    popShadow.appendChild(styleEl);
    popShadow.appendChild(popWrapEl);
  }

  function unmountGitDom() {
    if (gitRootEl && gitRootEl.parentNode) {
      gitRootEl.parentNode.removeChild(gitRootEl);
    }
    gitRootEl = null;
    gitShadow = null;
    gitWrapEl = null;
    gitBarEl = null;
  }

  function ensureGitMounted(cardEl) {
    if (disposed || !cardEl) {
      unmountGitDom();
      return false;
    }
    const targetEl = cardEl.closest('[data-testid="agent-input-box"]')
      || cardEl.closest('.surface-composer')
      || cardEl;
    if (!targetEl || !targetEl.parentElement) {
      unmountGitDom();
      return false;
    }
    if (gitRootEl && gitRootEl.isConnected && gitRootEl.nextSibling === targetEl) {
      return true;
    }
    unmountGitDom();
    gitRootEl = document.createElement('div');
    gitRootEl.setAttribute(ROOT_ATTR, 'git');
    gitRootEl.style.cssText = 'display:block;width:100%;box-sizing:border-box;';

    const parent = targetEl.parentElement;
    let insertInside = false;
    try {
      const ps = getComputedStyle(parent);
      if ((ps.display === 'flex' || ps.display === 'inline-flex') && String(ps.flexDirection || 'row').startsWith('row')) {
        insertInside = true;
      }
    } catch {}

    if (insertInside) {
      targetEl.insertBefore(gitRootEl, targetEl.firstChild);
    } else {
      parent.insertBefore(gitRootEl, targetEl);
    }

    gitShadow = gitRootEl.attachShadow({ mode: 'open' });
    const styleEl = document.createElement('style');
    styleEl.textContent = GIT_CSS;
    gitWrapEl = document.createElement('div');
    gitWrapEl.className = 'hud-wrap';
    gitBarEl = document.createElement('div');
    gitBarEl.className = 'hud-git-strip';
    gitWrapEl.appendChild(gitBarEl);
    gitShadow.appendChild(styleEl);
    gitShadow.appendChild(gitWrapEl);
    return true;
  }

  function unmountDom() {
    hidePopover();
    if (inlineRootEl && inlineRootEl.parentNode) {
      inlineRootEl.parentNode.removeChild(inlineRootEl);
    }
    inlineRootEl = null;
    inlineShadow = null;
    inlineWrapEl = null;
    inlineBarEl = null;
    anchoredCardEl = null;
    anchoredModelEl = null;
    unmountGitDom();
    if (popRootEl && popRootEl.parentNode) {
      popRootEl.parentNode.removeChild(popRootEl);
    }
    popRootEl = null;
    popShadow = null;
    popWrapEl = null;
    popoverEl = null;
    mounted = false;
    mountMode = 'none';
  }

  function ensureMounted() {
    if (disposed) return false;
    const modelAnchor = findModelTriggerAnchor();
    if (modelAnchor) {
      if (inlineRootEl && inlineRootEl.isConnected && mountMode === 'inline' && anchoredModelEl === modelAnchor.model && inlineRootEl.parentElement === modelAnchor.parent) {
        ensurePopoverHost();
        syncThemeAndCompact();
        mounted = true;
        return true;
      }
      unmountDom();
      inlineRootEl = document.createElement('span');
      inlineRootEl.setAttribute(ROOT_ATTR, 'inline');
      inlineRootEl.style.cssText = 'display:inline-flex;align-items:center;flex-shrink:0;margin-left:6px;';
      const refNode = modelAnchor.beforeNode && modelAnchor.beforeNode.parentNode === modelAnchor.parent
        ? modelAnchor.beforeNode
        : null;
      modelAnchor.parent.insertBefore(inlineRootEl, refNode);
      anchoredCardEl = modelAnchor.card || modelAnchor.parent;
      anchoredModelEl = modelAnchor.model;
      mountMode = 'inline';
    } else {
      const fallbackCard = findFallbackComposerHost();
      if (!fallbackCard) {
        unmountDom();
        return false;
      }
      if (inlineRootEl && inlineRootEl.isConnected && mountMode === 'fallback' && anchoredCardEl === fallbackCard) {
        ensurePopoverHost();
        syncThemeAndCompact();
        mounted = true;
        return true;
      }
      unmountDom();
      inlineRootEl = document.createElement('div');
      inlineRootEl.setAttribute(ROOT_ATTR, 'fallback');
      inlineRootEl.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:0 0 6px 0;';
      const parent = fallbackCard.parentElement;
      let insertInside = false;
      if (parent) {
        try {
          const ps = getComputedStyle(parent);
          if ((ps.display === 'flex' || ps.display === 'inline-flex') && String(ps.flexDirection || 'row').startsWith('row')) {
            insertInside = true;
          }
        } catch {}
      }
      if (insertInside || !parent) {
        fallbackCard.insertBefore(inlineRootEl, fallbackCard.firstChild);
      } else {
        parent.insertBefore(inlineRootEl, fallbackCard);
      }
      anchoredCardEl = fallbackCard;
      anchoredModelEl = null;
      mountMode = 'fallback';
    }

    inlineShadow = inlineRootEl.attachShadow({ mode: 'open' });
    const styleEl = document.createElement('style');
    styleEl.textContent = INLINE_CSS;
    inlineWrapEl = document.createElement('div');
    inlineWrapEl.className = 'hud-wrap';
    inlineBarEl = document.createElement('div');
    inlineBarEl.className = 'hud-inline-bar';
    inlineWrapEl.appendChild(inlineBarEl);
    inlineShadow.appendChild(styleEl);
    inlineShadow.appendChild(inlineWrapEl);

    ensurePopoverHost();
    syncThemeAndCompact();
    mounted = true;
    return true;
  }

  function syncThemeAndCompact() {
    const theme = detectTheme();
    if (inlineWrapEl) {
      inlineWrapEl.setAttribute('data-theme', theme);
      let compact = false;
      if (mountMode === 'inline' && anchoredCardEl) {
        try {
          const w = anchoredCardEl.getBoundingClientRect().width;
          if (w > 0 && w < 460) compact = true;
        } catch {}
      }
      inlineWrapEl.classList.toggle('is-compact', compact);
      inlineWrapEl.classList.toggle('is-stale', hostOffline);
    }
    if (gitWrapEl) {
      gitWrapEl.setAttribute('data-theme', theme);
      gitWrapEl.classList.toggle('is-stale', hostOffline);
    }
    if (popWrapEl) {
      popWrapEl.setAttribute('data-theme', theme);
    }
  }

  function getTtlState() {
    const ttl = snapshot && snapshot.speed ? snapshot.speed.cacheTtl : null;
    const lastCallMs = ttl && Number(ttl.lastCallMs) > 0 ? Number(ttl.lastCallMs) : 0;
    if (!lastCallMs) return { hasCall: false, idleSec: null, cls: '', label: '' };
    const idleSec = Math.max(0, Math.floor((Date.now() - lastCallMs) / 1000));
    if (idleSec < 180) return { hasCall: true, idleSec, cls: 'is-warm', label: tr('speedTtlWarm') };
    if (idleSec < 300) return { hasCall: true, idleSec, cls: 'is-cooling', label: tr('speedTtlCooling') };
    return { hasCall: true, idleSec, cls: 'is-cold', label: tr('speedTtlCold') };
  }

  function ringColorForPct(pct) {
    if (pct >= 88) return 'var(--hud-danger)';
    if (pct >= 70) return 'var(--hud-warn)';
    return 'var(--hud-ring-neutral)';
  }

  function quotaColorForRemaining(rem) {
    if (rem <= 15) return 'var(--hud-danger)';
    if (rem <= 35) return 'var(--hud-warn)';
    return 'var(--hud-good)';
  }

  function speedColorForTps(tps) {
    if (tps >= 50) return 'var(--hud-good)';
    if (tps >= 20) return 'var(--hud-ink)';
    if (tps > 0) return 'var(--hud-warn)';
    return 'var(--hud-muted)';
  }

  function fmtPctText(pct, usedTokens) {
    const v = Math.max(0, Math.min(100, Number(pct) || 0));
    if (v === 0 && (Number(usedTokens) || 0) > 0) return '<0.1%';
    return (v >= 100 ? '100' : v.toFixed(1)) + '%';
  }

  function renderContextItem(ctx) {
    const pct = Math.max(0, Math.min(100, Number(ctx.usagePct) || 0));
    const r = 5.6;
    const c = 2 * Math.PI * r;
    const offset = c * (1 - pct / 100);
    const prefix = ctx.tokenSource === 'estimated' ? '~' : '';
    const color = ringColorForPct(pct);
    return '<span class="hud-item" data-hud-pill="context">'
      + '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">'
      + '<circle cx="8" cy="8" r="' + r + '" fill="none" stroke="var(--hud-track)" stroke-width="1.8"/>'
      + '<circle cx="8" cy="8" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="1.8" stroke-linecap="round"'
      + ' stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + offset.toFixed(2) + '" transform="rotate(-90 8 8)"/>'
      + '</svg>'
      + '<span class="hud-lbl">' + esc(prefix + fmtPctText(pct, ctx.usedTokens)) + '</span>'
      + '</span>';
  }

  function renderSpeedItem(spd) {
    const val = speedMode === 'e2e'
      ? (Number(spd.e2eTps) || 0)
      : (Number(spd.latestDecodeTps) || Number(spd.avgDecodeTps) || 0);
    const ttl = getTtlState();
    const color = speedColorForTps(val);
    const angleDeg = val > 0 ? Math.max(-60, Math.min(60, (Math.log2(Math.max(val, 4) / 45) * 28))) : -45;
    const rad = (angleDeg - 90) * Math.PI / 180;
    const nx = (8 + Math.cos(rad) * 3.8).toFixed(2);
    const ny = (9.2 + Math.sin(rad) * 3.8).toFixed(2);
    const gaugeSvg = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">'
      + '<circle cx="8" cy="8" r="6" stroke="' + color + '" stroke-width="1.5" opacity="0.9"/>'
      + '<line x1="8" y1="9.2" x2="' + nx + '" y2="' + ny + '" stroke="' + color + '" stroke-width="1.5" stroke-linecap="round"/>'
      + '<circle cx="8" cy="9.2" r="1.1" fill="' + color + '"/>'
      + '</svg>';
    const dotHtml = ttl.hasCall ? '<span class="hud-dot ' + ttl.cls + '" data-hud-ttl-dot="1"></span>' : '';
    const modeTag = speedMode === 'e2e' ? '<span class="hud-badge">E2E</span>' : '';
    return '<span class="hud-item is-clickable" data-hud-pill="speed" style="color:' + color + ';">'
      + gaugeSvg
      + '<span class="hud-lbl">' + (val > 0 ? val.toFixed(1) + ' tok/s' : '-- tok/s') + modeTag + '</span>'
      + dotHtml
      + '</span>';
  }

  function pickQuotaPool(quota) {
    const pools = Array.isArray(quota && quota.pools) ? quota.pools : [];
    if (!pools.length) return null;
    return pools.find((p) => p.pool === quota.activePool) || pools[0];
  }

  function renderQuotaItem(quota) {
    const pool = pickQuotaPool(quota);
    if (!pool) return '';
    const w5 = pool.window5h;
    const w7 = pool.window7d;
    const rem5 = w5 && typeof w5.remainingPct === 'number' ? Math.max(0, Math.min(100, w5.remainingPct)) : null;
    const rem7 = w7 && typeof w7.remainingPct === 'number' ? Math.max(0, Math.min(100, w7.remainingPct)) : null;
    if (rem5 === null && rem7 === null) return '';

    const rOut = 6.3;
    const cOut = 2 * Math.PI * rOut;
    const rIn = 3.7;
    const cIn = 2 * Math.PI * rIn;

    let svg = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">';
    svg += '<circle cx="8" cy="8" r="' + rOut + '" fill="none" stroke="var(--hud-track)" stroke-width="1.6"/>';
    if (rem5 !== null) {
      svg += '<circle cx="8" cy="8" r="' + rOut + '" fill="none" stroke="' + quotaColorForRemaining(rem5)
        + '" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="' + cOut.toFixed(2)
        + '" stroke-dashoffset="' + (cOut * (1 - rem5 / 100)).toFixed(2) + '" transform="rotate(-90 8 8)"/>';
    }
    svg += '<circle cx="8" cy="8" r="' + rIn + '" fill="none" stroke="var(--hud-track)" stroke-width="1.5"/>';
    if (rem7 !== null) {
      svg += '<circle cx="8" cy="8" r="' + rIn + '" fill="none" stroke="' + quotaColorForRemaining(rem7)
        + '" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="' + cIn.toFixed(2)
        + '" stroke-dashoffset="' + (cIn * (1 - rem7 / 100)).toFixed(2) + '" transform="rotate(-90 8 8)"/>';
    }
    svg += '</svg>';

    let lblHtml = '';
    if (rem5 !== null && rem7 !== null) {
      lblHtml = '<span style="color:' + quotaColorForRemaining(rem5) + '">' + Math.round(rem5) + '%</span>'
        + '<span class="hud-sep">/</span>'
        + '<span style="color:' + quotaColorForRemaining(rem7) + '">' + Math.round(rem7) + '%</span>';
    } else if (rem5 !== null) {
      lblHtml = '<span style="color:' + quotaColorForRemaining(rem5) + '">' + Math.round(rem5) + '%</span>';
    } else {
      lblHtml = '<span style="color:' + quotaColorForRemaining(rem7) + '">' + Math.round(rem7) + '%</span>';
    }

    return '<span class="hud-item" data-hud-pill="quota">'
      + svg + '<span class="hud-lbl">' + lblHtml + '</span></span>';
  }

  function renderGitHtml(git) {
    const label = git.detached ? ('@' + git.branch) : git.branch;
    const folderIcon = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + '<path d="M2.2 4.4A1.2 1.2 0 0 1 3.4 3.2h3l1.3 1.4h4.9a1.2 1.2 0 0 1 1.2 1.2v6a1.2 1.2 0 0 1-1.2 1.2H3.4a1.2 1.2 0 0 1-1.2-1.2V4.4Z"/></svg>';
    const branchIcon = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + '<circle cx="5" cy="3.5" r="1.7"/><circle cx="5" cy="12.5" r="1.7"/><circle cx="11.5" cy="6.2" r="1.7"/>'
      + '<path d="M5 5.2v5.6M5 10.6c0-2 6.5-1.6 6.5-2.7"/></svg>';
    const wsPart = git.workspaceName
      ? folderIcon + '<span class="hud-git-ws">' + esc(git.workspaceName) + '</span><span class="hud-git-sep">·</span>'
      : '';
    return '<span class="hud-git-chip" data-hud-pill="git">'
      + wsPart + branchIcon + '<span class="hud-git-br">' + esc(label) + '</span></span>';
  }

  function buildSmoothPath(points) {
    if (!points.length) return '';
    if (points.length === 1) return 'M' + points[0].x.toFixed(1) + ',' + points[0].y.toFixed(1);
    let d = 'M' + points[0].x.toFixed(1) + ',' + points[0].y.toFixed(1);
    for (let i = 1; i < points.length; i++) {
      const p0 = points[i - 1];
      const p1 = points[i];
      const cx = ((p0.x + p1.x) / 2).toFixed(1);
      d += ' C' + cx + ',' + p0.y.toFixed(1) + ' ' + cx + ',' + p1.y.toFixed(1) + ' ' + p1.x.toFixed(1) + ',' + p1.y.toFixed(1);
    }
    return d;
  }

  function renderThroughputSvg(recentCalls, avgTps) {
    if (!Array.isArray(recentCalls) || recentCalls.length < 2) {
      return '<div class="pop-chart-empty">' + esc(tr('speedChartEmpty')) + '</div>';
    }
    const w = 264;
    const h = 62;
    const padX = 4;
    const padTop = 6;
    const padBot = 6;
    const innerW = w - padX * 2;
    const innerH = h - padTop - padBot;

    const tpsVals = recentCalls.map((c) => Math.max(0, Number(c.tps) || 0));
    const maxTps = Math.max(10, ...tpsVals, Number(avgTps) || 0) * 1.12;
    const stepX = innerW / Math.max(1, recentCalls.length - 1);

    const speedPts = recentCalls.map((c, idx) => {
      const x = padX + idx * stepX;
      const v = Math.max(0, Number(c.tps) || 0);
      const y = padTop + innerH * (1 - Math.min(1, v / maxTps));
      return { x, y };
    });
    const cachePts = recentCalls.map((c, idx) => {
      const x = padX + idx * stepX;
      const pct = Math.max(0, Math.min(100, Number(c.cacheHitPct) || 0));
      const y = padTop + innerH * (1 - pct / 100);
      return { x, y };
    });

    const speedLine = buildSmoothPath(speedPts);
    const lastSp = speedPts[speedPts.length - 1];
    const firstSp = speedPts[0];
    const speedArea = speedLine
      + ' L' + lastSp.x.toFixed(1) + ',' + (h - padBot).toFixed(1)
      + ' L' + firstSp.x.toFixed(1) + ',' + (h - padBot).toFixed(1) + ' Z';
    const cacheLine = buildSmoothPath(cachePts);
    const lastCa = cachePts[cachePts.length - 1];

    const meanVal = Number(avgTps) > 0
      ? Number(avgTps)
      : (tpsVals.reduce((a, b) => a + b, 0) / Math.max(1, tpsVals.length));
    const meanY = padTop + innerH * (1 - Math.min(1, meanVal / maxTps));

    return '<svg class="pop-chart-svg" viewBox="0 0 264 62" preserveAspectRatio="none" aria-hidden="true">'
      + '<line x1="' + padX + '" y1="' + meanY.toFixed(1) + '" x2="' + (w - padX) + '" y2="' + meanY.toFixed(1)
      + '" stroke="var(--hud-chart-mean)" stroke-width="1" stroke-dasharray="3 3"/>'
      + '<path d="' + speedArea + '" fill="var(--hud-chart-fill)"/>'
      + '<path d="' + speedLine + '" fill="none" stroke="var(--hud-chart-speed)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>'
      + '<path d="' + cacheLine + '" fill="none" stroke="var(--hud-chart-cache)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'
      + '<circle cx="' + lastSp.x.toFixed(1) + '" cy="' + lastSp.y.toFixed(1) + '" r="2.6" fill="var(--hud-chart-speed)"/>'
      + '<circle cx="' + lastCa.x.toFixed(1) + '" cy="' + lastCa.y.toFixed(1) + '" r="2.4" fill="var(--hud-chart-cache)"/>'
      + '</svg>';
  }

  function renderContextPopover(ctx) {
    const srcLabel = ctx.compactedAfterLatestPlanner || ctx.tokenSourceReason === 'post_compaction_estimate'
      ? tr('srcPostCompact')
      : (ctx.tokenSource === 'measured'
        ? tr('srcOfficial')
        : (ctx.tokenSource === 'unavailable' ? tr('srcUnavailable') : tr('srcEstimated')));

    const limit = Math.max(0, Number(ctx.compactionLimit) || 0);
    const used = Math.max(0, Number(ctx.usedTokens) || 0);
    const remaining = typeof ctx.remainingTokens === 'number'
      ? Math.max(0, ctx.remainingTokens)
      : Math.max(0, limit - used);
    const denom = limit > 0 ? limit : Math.max(1, used);

    let html = '<div class="pop-head"><span class="pop-title">' + esc(tr('ctxTitle')) + '</span>'
      + '<span class="pop-pill-badge">' + esc(srcLabel) + '</span></div>';

    html += '<div class="pop-summary">'
      + '<span class="pop-summary-main">' + esc(tr('ctxUsedLabel') + ' ' + fmtPctText(ctx.usagePct, used)) + '</span>'
      + '<span class="pop-summary-sub">' + esc(fmtTokensLoc(used) + ' / ' + fmtTokensLoc(limit)) + '</span>'
      + '</div>';

    const bd = ctx.breakdown && Array.isArray(ctx.breakdown.items) ? ctx.breakdown : null;
    const isOfficialBd = Boolean(bd && bd.source === 'official' && bd.items.length > 0);
    let items = [];
    if (bd && bd.items.length > 0) {
      items = bd.items.map((item) => ({
        key: item.key,
        tokens: Math.max(0, Number(item.tokens) || 0),
        color: isOfficialBd ? (OFFICIAL_ITEM_COLORS[item.key] || '#94a3b8') : (BUCKET_COLORS[item.key] || '#94a3b8'),
        label: isOfficialBd ? tr('ctxItem_' + item.key) : tr('bucket_' + item.key),
        children: Array.isArray(item.children) ? item.children : [],
      }));
    } else if (ctx.composition && typeof ctx.composition === 'object') {
      items = Object.keys(BUCKET_COLORS)
        .map((k) => ({
          key: k,
          tokens: Math.max(0, Number(ctx.composition[k]) || 0),
          color: BUCKET_COLORS[k],
          label: tr('bucket_' + k),
          children: [],
        }))
        .filter((item) => item.tokens > 0);
    }

    // Stacked progress bar (denominator = compactionLimit)
    html += '<div class="pop-bar">';
    let barPctSum = 0;
    for (const item of items) {
      if (item.tokens <= 0) continue;
      const wPct = Math.max(0, Math.min(100 - barPctSum, (item.tokens / denom) * 100));
      if (wPct <= 0) continue;
      barPctSum += wPct;
      html += '<div class="pop-seg" style="width:' + wPct.toFixed(2) + '%;background:' + item.color + ';"></div>';
    }
    html += '</div>';

    // Breakdown rows
    for (const item of items) {
      const pctStr = ((item.tokens / denom) * 100).toFixed(1) + '%';
      const hasChildren = item.children && item.children.length > 0;
      const isOpen = hasChildren && expandedCtxKey === item.key;
      const toggleAttr = hasChildren ? ' data-ctx-toggle="' + esc(item.key) + '"' : '';
      html += '<div class="pop-ctx-row' + (hasChildren ? ' is-expandable' : '') + '"' + toggleAttr + '>'
        + '<span class="pop-ctx-name"><span class="pop-dot" style="background:' + item.color + ';"></span>'
        + '<span>' + esc(item.label) + '</span>'
        + (hasChildren ? '<span class="pop-chev' + (isOpen ? ' is-open' : '') + '">&gt;</span>' : '')
        + '</span>'
        + '<span class="pop-ctx-tok">' + esc(fmtTokensLoc(item.tokens)) + '</span>'
        + '<span class="pop-ctx-pct">' + esc(pctStr) + '</span>'
        + '</div>';

      if (isOpen) {
        html += '<div class="pop-children">';
        for (const ch of item.children.slice(0, 6)) {
          const chLabel = ch.label ? String(ch.label) : tr('chatChild_' + ch.key);
          html += '<div class="pop-child-row">'
            + '<span class="pop-child-lbl" title="' + esc(chLabel) + '">' + esc(chLabel) + '</span>'
            + '<span class="pop-child-val">' + esc(fmtTokensLoc(ch.tokens)) + '</span>'
            + '</div>';
        }
        html += '</div>';
      }
    }

    // Remaining row
    const remPctStr = Math.max(0, (remaining / denom) * 100).toFixed(1) + '%';
    html += '<div class="pop-ctx-row is-muted">'
      + '<span class="pop-ctx-name"><span class="pop-dot" style="background:var(--hud-track);"></span>'
      + '<span>' + esc(tr('ctxRemaining')) + '</span></span>'
      + '<span class="pop-ctx-tok">' + esc(fmtTokensLoc(remaining)) + '</span>'
      + '<span class="pop-ctx-pct">' + esc(remPctStr) + '</span>'
      + '</div>';

    // Step cache reuse section
    const sc = ctx.stepCache;
    if (sc && Number(sc.totalPromptTokens) > 0) {
      const cachePct = Math.max(0, Math.min(100, Number(sc.cacheHitPct) || 0));
      const freshPct = Math.max(0, Math.min(100, 100 - cachePct));
      html += '<div class="pop-div"></div>';
      html += '<div class="pop-bar is-thin">'
        + '<div class="pop-seg" style="width:' + cachePct.toFixed(1) + '%;background:#2563eb;"></div>'
        + '<div class="pop-seg" style="width:' + freshPct.toFixed(1) + '%;background:#c2410c;"></div>'
        + '</div>';
      html += '<div class="pop-ctx-row">'
        + '<span class="pop-ctx-name"><span class="pop-dot" style="background:#2563eb;"></span><span>' + esc(tr('ctxCachedReuse')) + '</span></span>'
        + '<span class="pop-ctx-tok">' + esc(fmtTokensLoc(sc.cacheReadTokens)) + '</span>'
        + '<span class="pop-ctx-pct">' + cachePct.toFixed(1) + '%</span>'
        + '</div>';
      html += '<div class="pop-ctx-row">'
        + '<span class="pop-ctx-name"><span class="pop-dot" style="background:#c2410c;"></span><span>' + esc(tr('ctxFreshInput')) + '</span></span>'
        + '<span class="pop-ctx-tok">' + esc(fmtTokensLoc(sc.freshInputTokens)) + '</span>'
        + '<span class="pop-ctx-pct">' + freshPct.toFixed(1) + '%</span>'
        + '</div>';
    }

    return html;
  }

  function renderSpeedPopover(s) {
    const sess = s.session && typeof s.session === 'object' ? s.session : {};
    const ttl = getTtlState();
    const recentCalls = Array.isArray(sess.recentCalls) ? sess.recentCalls : [];
    const avgTps = Number(s.avgDecodeTps) || 0;
    const peakTps = Number(sess.peakDecodeTps) || 0;
    const latestTps = Number(s.latestDecodeTps) || 0;
    const modelText = String(sess.actualModel || (isZh() ? s.modelLabelZh : s.modelLabel) || s.modelLabel || '--');
    const srcBadge = s.speedSource === 'measured' || s.speedSource === 'official'
      ? tr('speedSrcStream')
      : tr('speedSrcEst');

    let html = '<div class="pop-head"><span class="pop-title">' + esc(tr('speedTitle')) + '</span></div>';

    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedTurnsSteps')) + '</span>'
      + '<span class="pop-val">' + esc((sess.turns || 0) + ' / ' + (sess.totalSteps || 0)) + '</span></div>';
    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedActualModel')) + '</span>'
      + '<span class="pop-val-trunc" title="' + esc(modelText) + '">' + esc(modelText) + '</span></div>';
    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedTotalTokens')) + '</span>'
      + '<span class="pop-val">' + esc(fmtTokensLoc(sess.billableTotal || 0)) + '</span></div>';
    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedEstCost')) + '</span>'
      + '<span class="pop-val">' + esc(fmtCostUsd(sess.costUsd || 0)) + '</span></div>';
    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedAvg')) + '</span>'
      + '<span class="pop-val">' + (avgTps > 0 ? avgTps.toFixed(1) + ' tok/s' : '--') + '</span></div>';
    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedPeak')) + '</span>'
      + '<span class="pop-val">' + (peakTps > 0 ? peakTps.toFixed(1) + ' tok/s' : '--') + '</span></div>';
    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedLatest')) + '</span>'
      + '<span class="pop-val">' + (latestTps > 0 ? latestTps.toFixed(1) + ' tok/s' : '--') + '</span></div>';

    // Embedded throughput & cache chart card
    const validRecentTps = recentCalls
      .map((c) => Number(c && c.tps) || 0)
      .filter((v) => v > 0);
    const recentAvgTps = validRecentTps.length > 0
      ? (validRecentTps.reduce((a, b) => a + b, 0) / validRecentTps.length)
      : avgTps;
    const chartMeta = recentCalls.length > 0
      ? (isZh()
        ? ('近 ' + recentCalls.length + ' 次 均值 ' + recentAvgTps.toFixed(0) + ' tok/s')
        : ('Last ' + recentCalls.length + ' · Avg ' + recentAvgTps.toFixed(0) + ' tok/s'))
      : '';
    html += '<div class="pop-chart-card">'
      + '<div class="pop-chart-head"><span class="pop-chart-title">' + esc(tr('speedChartTitle')) + '</span>'
      + '<span class="pop-chart-meta">' + esc(chartMeta) + '</span></div>'
      + renderThroughputSvg(recentCalls, recentAvgTps)
      + '<div class="pop-chart-legend">'
      + '<span class="pop-leg-item"><span class="pop-leg-line" style="background:var(--hud-chart-speed);"></span>' + esc(tr('speedLegendTps')) + '</span>'
      + '<span class="pop-leg-item"><span class="pop-leg-line" style="background:var(--hud-chart-cache);"></span>' + esc(tr('speedLegendCache')) + '</span>'
      + '</div>'
      + '<div class="pop-chart-foot">'
      + '<span>' + esc(tr('speedOutput') + ' ' + fmtTokensLoc(sess.latestOutputTokens || 0) + '  ' + tr('speedTtftShort') + ' ' + fmtElapsedLoc(sess.latestTtftMs || s.avgTtftMs || 0)) + '</span>'
      + '<span class="pop-pill-badge">' + esc(srcBadge) + '</span>'
      + '</div>'
      + '</div>';

    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedCacheHit')) + '</span>'
      + '<span class="pop-val">' + ((Number(s.cacheHitRate) || 0) * 100).toFixed(1) + '%</span></div>';

    // Collapsible More Stats
    html += '<button type="button" class="pop-more-btn" data-speed-more="1">'
      + '<span>' + esc(tr('speedMoreStats')) + '</span>'
      + '<span class="pop-chev' + (moreStatsOpen ? ' is-open' : '') + '">&gt;</span>'
      + '</button>';
    if (moreStatsOpen) {
      html += '<div class="pop-more-body">';
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedE2e')) + '</span>'
        + '<span class="pop-val">' + (Number(s.e2eTps) || 0).toFixed(1) + ' tok/s</span></div>';
      if (ttl.hasCall) {
        html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedTtl')) + '</span>'
          + '<span class="pop-val" data-pop-ttl-val="1">' + esc(ttl.idleSec + 's · ' + ttl.label) + '</span></div>';
      }
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedToolCalls')) + '</span>'
        + '<span class="pop-val">' + esc(fmtInt(sess.toolCalls || 0)) + '</span></div>';
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedCompactions')) + '</span>'
        + '<span class="pop-val">' + esc(fmtInt(sess.checkpoints || 0)) + '</span></div>';
      html += '<div class="pop-hint">' + esc(tr('speedClickHint')) + '</div>';
      html += '</div>';
    }

    html += '<div class="pop-div"></div>';
    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedModelTime')) + '</span>'
      + '<span class="pop-val">' + esc(fmtElapsedLoc(sess.modelMs || 0)) + '</span></div>';
    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedToolTime')) + '</span>'
      + '<span class="pop-val">' + esc(fmtElapsedLoc(sess.toolMs || 0)) + '</span></div>';
    html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedFirstToken')) + '</span>'
      + '<span class="pop-val">' + esc(fmtElapsedLoc(s.avgTtftMs || 0)) + '</span></div>';

    return html;
  }

  function renderQuotaPopover(quota) {
    const now = Date.now();
    const rawPools = Array.isArray(quota.pools) ? quota.pools.slice() : [];
    rawPools.sort((a, b) => {
      const aAct = a.pool === quota.activePool ? 0 : 1;
      const bAct = b.pool === quota.activePool ? 0 : 1;
      return aAct - bAct;
    });

    let html = '<div class="pop-head">'
      + '<span class="pop-title">' + esc(tr('quotaTitle')) + '</span>'
      + '<button type="button" class="pop-refresh-btn' + (quotaRefreshing ? ' is-spinning' : '')
      + '" data-quota-refresh="1" title="' + esc(tr('quotaRefreshTitle')) + '" aria-label="' + esc(tr('quotaRefreshTitle')) + '">&#8635;</button>'
      + '</div>';

    rawPools.forEach((p, idx) => {
      if (idx > 0) html += '<div class="pop-div"></div>';
      const dotColor = p.pool === 'premium' ? '#a855f7' : '#2563eb';
      html += '<div class="pop-pool-title"><span class="pop-dot" style="background:' + dotColor + ';"></span>'
        + '<span>' + esc(p.label || p.pool) + '</span></div>';

      const w5 = p.window5h;
      if (w5 && typeof w5.remainingPct === 'number') {
        const rem5 = Math.max(0, Math.min(100, w5.remainingPct));
        const resetMs5 = typeof w5.resetAt === 'number' && w5.resetAt > now ? (w5.resetAt - now) : (Number(w5.timeToResetMs) || 0);
        const resetAtAttr = typeof w5.resetAt === 'number' && w5.resetAt > 0 ? ' data-pop-reset="1" data-reset-at="' + w5.resetAt + '"' : '';
        html += '<div class="pop-q-row">'
          + '<span class="pop-q-lbl">' + esc(tr('quota5h')) + '</span>'
          + '<span class="pop-q-reset"' + resetAtAttr + '>' + (resetMs5 > 0 ? esc(fmtResetLoc(resetMs5)) : '') + '</span>'
          + '<span class="pop-q-pct">' + Math.round(rem5) + '%</span>'
          + '</div>'
          + '<div class="pop-q-bar-wrap">'
          + '<div class="pop-q-bar-fill" style="width:' + rem5.toFixed(1) + '%;background:' + quotaColorForRemaining(rem5) + ';"></div>'
          + '</div>';
      }

      const w7 = p.window7d;
      if (w7 && typeof w7.remainingPct === 'number') {
        const rem7 = Math.max(0, Math.min(100, w7.remainingPct));
        const resetMs7 = typeof w7.resetAt === 'number' && w7.resetAt > now ? (w7.resetAt - now) : (Number(w7.timeToResetMs) || 0);
        const resetAtAttr7 = typeof w7.resetAt === 'number' && w7.resetAt > 0 ? ' data-pop-reset="1" data-reset-at="' + w7.resetAt + '"' : '';
        let tickHtml = '';
        let paceHtml = '';

        if (resetMs7 > 0) {
          const elapsedMs = Math.max(0, Math.min(WEEK_MS, WEEK_MS - resetMs7));
          const expectedRemPct = Math.max(0, Math.min(100, (1 - elapsedMs / WEEK_MS) * 100));
          tickHtml = '<div class="pop-q-tick" style="left:' + expectedRemPct.toFixed(1) + '%;"></div>';

          const dayNum = Math.min(7, Math.max(1, Math.floor(elapsedMs / 86400000) + 1));
          const usedPct = Math.max(0, 100 - rem7);
          const elapsedPct = (elapsedMs / WEEK_MS) * 100;
          const paceDiff = Math.round(usedPct - elapsedPct);
          const dayText = isZh() ? ('第 ' + dayNum + ' / 7 天') : ('Day ' + dayNum + ' / 7');
          const paceStatusHtml = paceDiff > 0
            ? '<span class="pop-pace-warn">' + esc(tr('quotaAhead') + ' ' + paceDiff + '%') + '</span>'
            : '<span class="pop-pace-good">' + esc(tr('quotaSpare') + ' ' + Math.abs(paceDiff) + '%') + '</span>';

          const remDays = Math.max(0.1, resetMs7 / 86400000);
          const dailyBudget = Math.round(rem7 / remDays);
          const budgetText = isZh() ? ('后续日均 ' + dailyBudget + '%/天') : ('Budget ' + dailyBudget + '%/day');

          let runwayText = tr('quotaOnTrack');
          if (w7.runway && typeof w7.runway.estExhaustMs === 'number' && w7.runway.estExhaustMs > 0) {
            const estDays = w7.runway.estExhaustMs / 86400000;
            runwayText = isZh() ? ('预计可撑 ' + estDays.toFixed(1) + ' 天') : ('Est. ' + estDays.toFixed(1) + 'd left');
          } else if (usedPct > 0 && elapsedMs > 3600000) {
            const avgDaily = usedPct / (elapsedMs / 86400000);
            if (avgDaily > 0) {
              const estDays = rem7 / avgDaily;
              runwayText = isZh() ? ('预计可撑 ' + estDays.toFixed(1) + ' 天') : ('Est. ' + estDays.toFixed(1) + 'd left');
            }
          }

          paceHtml = '<div class="pop-pace-row"><span>' + esc(dayText) + '</span>' + paceStatusHtml + '</div>'
            + '<div class="pop-pace-row"><span>' + esc(budgetText) + '</span><span>' + esc(runwayText) + '</span></div>';
        }

        html += '<div class="pop-q-row">'
          + '<span class="pop-q-lbl">' + esc(tr('quota7d')) + '</span>'
          + '<span class="pop-q-reset"' + resetAtAttr7 + '>' + (resetMs7 > 0 ? esc(fmtResetLoc(resetMs7)) : '') + '</span>'
          + '<span class="pop-q-pct">' + Math.round(rem7) + '%</span>'
          + '</div>'
          + '<div class="pop-q-bar-wrap">'
          + '<div class="pop-q-bar-fill" style="width:' + rem7.toFixed(1) + '%;background:' + quotaColorForRemaining(rem7) + ';"></div>'
          + tickHtml
          + '</div>'
          + paceHtml;
      }
    });

    // Footer: account plan / credits summary + sidebar open entry
    html += '<div class="pop-div"></div>';
    const acc = quota.account;
    if (acc && (acc.planName || acc.totalCredits != null)) {
      const metaParts = [];
      if (acc.planName) metaParts.push(String(acc.planName));
      if (acc.totalCredits != null) metaParts.push(fmtInt(acc.totalCredits) + ' ' + tr('quotaCreditsUnit'));
      if (metaParts.length > 0) {
        html += '<div class="pop-account-meta">' + esc(metaParts.join(' · ')) + '</div>';
      }
    }
    const btnLabel = openPanelHintActive ? tr('quotaOpenPanelHint') : tr('quotaViewAccount');
    html += '<button type="button" class="pop-footer-btn" data-open-panel="1">'
      + '<span>' + esc(btnLabel) + '</span>'
      + '<span class="pop-chev">&gt;</span>'
      + '</button>';

    return html;
  }

  function renderPopoverHtml(type) {
    if (!snapshot) return '';
    let body = '';
    if (type === 'context' && snapshot.context) {
      body = renderContextPopover(snapshot.context);
    } else if (type === 'quota' && snapshot.quota && Array.isArray(snapshot.quota.pools)) {
      body = renderQuotaPopover(snapshot.quota);
    } else if (type === 'speed' && snapshot.speed) {
      body = renderSpeedPopover(snapshot.speed);
    } else if (type === 'git' && snapshot.git) {
      const g = snapshot.git;
      body = '<div class="pop-head"><span class="pop-title">' + esc(tr('gitTitle')) + '</span></div>'
        + '<div class="pop-row"><span class="pop-key">' + esc(tr('gitBranch')) + '</span><span class="pop-val">' + esc(g.branch) + '</span></div>'
        + (g.detached ? '<div class="pop-row"><span class="pop-key">HEAD</span><span class="pop-val">' + esc(tr('gitDetached')) + '</span></div>' : '')
        + (g.workspaceName ? '<div class="pop-row"><span class="pop-key">' + esc(tr('gitWorkspace')) + '</span><span class="pop-val">' + esc(g.workspaceName) + '</span></div>' : '');
    }
    if (!body) return '';
    const offlineHtml = hostOffline
      ? '<div class="pop-offline">' + esc(tr('offlineBanner')) + '</div>'
      : '';
    return offlineHtml + body;
  }

  function positionPopover(anchorEl) {
    if (!popoverEl || !anchorEl) return;
    const anchorRect = anchorEl.getBoundingClientRect();
    const popRect = popoverEl.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    let top = anchorRect.top - popRect.height - 8;
    if (top < 8) {
      top = anchorRect.bottom + 8;
    }
    let left = anchorRect.left + (anchorRect.width - popRect.width) / 2;
    const maxLeft = Math.max(8, vw - popRect.width - 8);
    if (left < 8) left = 8;
    if (left > maxLeft) left = maxLeft;
    popoverEl.style.top = Math.round(top) + 'px';
    popoverEl.style.left = Math.round(left) + 'px';
  }

  function showPopover(type, anchorEl) {
    ensurePopoverHost();
    if (!popoverEl || !anchorEl) return;
    const html = renderPopoverHtml(type);
    if (!html) {
      hidePopover();
      return;
    }
    syncThemeAndCompact();
    activePillType = type;
    activePillEl = anchorEl;
    popoverEl.className = 'hud-popover is-open pop-w-' + type;
    popoverEl.innerHTML = html;
    positionPopover(anchorEl);
  }

  function refreshOpenPopoverInPlace() {
    if (!activePillType || !popoverEl || !popoverEl.classList.contains('is-open')) return;
    const html = renderPopoverHtml(activePillType);
    if (!html) {
      hidePopover();
      return;
    }
    popoverEl.className = 'hud-popover is-open pop-w-' + activePillType;
    popoverEl.innerHTML = html;
    if (activePillEl && activePillEl.isConnected) {
      positionPopover(activePillEl);
    }
  }

  function hidePopover() {
    cancelClosePopover();
    activePillType = '';
    activePillEl = null;
    if (!popoverEl) return;
    popoverEl.classList.remove('is-open');
    popoverEl.style.top = '-9999px';
    popoverEl.style.left = '-9999px';
  }

  function refreshLocalTtlOnly() {
    if (!inlineBarEl) return;
    const dot = inlineBarEl.querySelector('[data-hud-ttl-dot]');
    const ttl = getTtlState();
    if (dot) {
      dot.className = 'hud-dot ' + ttl.cls;
    }
    if (!popoverEl || !popoverEl.classList.contains('is-open')) return;
    if (activePillType === 'speed' && moreStatsOpen && ttl.hasCall) {
      const ttlNode = popoverEl.querySelector('[data-pop-ttl-val]');
      if (ttlNode) {
        ttlNode.textContent = ttl.idleSec + 's · ' + ttl.label;
      }
    } else if (activePillType === 'quota') {
      const now = Date.now();
      const resetNodes = popoverEl.querySelectorAll('[data-pop-reset]');
      resetNodes.forEach((node) => {
        const resetAt = Number(node.getAttribute('data-reset-at')) || 0;
        if (resetAt > now) {
          node.textContent = fmtResetLoc(resetAt - now);
        }
      });
    }
  }

  function bindPillEvents(container) {
    if (!container) return;
    const pills = container.querySelectorAll('[data-hud-pill]');
    pills.forEach((pill) => {
      const type = pill.getAttribute('data-hud-pill');
      pill.addEventListener('mouseenter', () => {
        cancelClosePopover();
        showPopover(type, pill);
      });
      pill.addEventListener('mouseleave', () => {
        scheduleClosePopover();
      });
      if (type === 'speed') {
        pill.addEventListener('click', (ev) => {
          ev.stopPropagation();
          speedMode = speedMode === 'decode' ? 'e2e' : 'decode';
          renderBar();
          const refreshed = inlineBarEl ? inlineBarEl.querySelector('[data-hud-pill="speed"]') : null;
          if (refreshed) showPopover('speed', refreshed);
        });
      }
    });
  }

  function findPillByType(type) {
    if (!type) return null;
    const sel = '[data-hud-pill="' + type + '"]';
    return (inlineBarEl && inlineBarEl.querySelector(sel))
      || (gitBarEl && gitBarEl.querySelector(sel))
      || null;
  }

  function renderBar() {
    if (disposed) return;
    if (!ensureMounted() || !inlineBarEl) return;
    syncThemeAndCompact();

    const prevOpenType = (popoverEl && popoverEl.classList.contains('is-open')) ? activePillType : '';

    // Order right next to model selector: Context Ring -> Speed Gauge -> Dual-Ring Quota
    const parts = [];
    if (snapshot) {
      if (cfg.showContext && snapshot.hasSession && snapshot.context) {
        parts.push(renderContextItem(snapshot.context));
      }
      if (cfg.showSpeed && snapshot.hasSession && snapshot.speed) {
        parts.push(renderSpeedItem(snapshot.speed));
      }
      if (cfg.showQuota && snapshot.quota && snapshot.quota.available && Array.isArray(snapshot.quota.pools) && snapshot.quota.pools.length > 0) {
        const qHtml = renderQuotaItem(snapshot.quota);
        if (qHtml) parts.push(qHtml);
      }
    }

    inlineBarEl.innerHTML = parts.join('');
    bindPillEvents(inlineBarEl);

    // Optional read-only Git & Workspace header strip above composer card
    const shouldShowGit = Boolean(cfg.showGit && snapshot && snapshot.git && snapshot.git.available && snapshot.git.branch);
    if (shouldShowGit && anchoredCardEl) {
      if (ensureGitMounted(anchoredCardEl) && gitBarEl) {
        syncThemeAndCompact();
        gitBarEl.innerHTML = renderGitHtml(snapshot.git);
        bindPillEvents(gitBarEl);
      }
    } else {
      unmountGitDom();
    }

    // Preserve open popover & expanded state smoothly in place
    if (prevOpenType) {
      const nextAnchor = findPillByType(prevOpenType);
      if (nextAnchor) {
        activePillEl = nextAnchor;
        refreshOpenPopoverInPlace();
      } else {
        hidePopover();
      }
    }
  }

  async function requestSnapshot(force = false) {
    if (disposed) return;
    if (fetchInFlight) {
      if (force) pendingForceRefresh = true;
      return;
    }
    if (!force && document && document.hidden === true) return;
    const convId = getConversationId();
    if (convId !== currentConvId) {
      currentConvId = convId;
      lastRev = '';
    }
    fetchInFlight = true;
    try {
      const reply = await callHost({
        type: 'requestSnapshot',
        conversationId: convId,
        rev: force ? '' : lastRev,
        force: Boolean(force),
      });
      if (disposed) return;
      if (!reply) {
        consecutiveTimeouts++;
        if (consecutiveTimeouts >= 2 && !hostOffline) {
          hostOffline = true;
          syncThemeAndCompact();
          refreshOpenPopoverInPlace();
        }
        return;
      }

      consecutiveTimeouts = 0;
      const wasOffline = hostOffline;
      if (wasOffline) {
        hostOffline = false;
        syncThemeAndCompact();
      }

      if (reply.unchanged === true) {
        if (wasOffline) refreshOpenPopoverInPlace();
        refreshLocalTtlOnly();
        return;
      }
      if (reply.snapshot && typeof reply.snapshot === 'object') {
        snapshot = reply.snapshot;
        lastRev = typeof reply.snapshot.rev === 'string' ? reply.snapshot.rev : '';
        renderBar();
      }
    } finally {
      fetchInFlight = false;
      if (pendingForceRefresh && !disposed) {
        pendingForceRefresh = false;
        void requestSnapshot(true);
      }
    }
  }

  function handleRouteChange() {
    if (disposed) return;
    const nextConv = getConversationId();
    if (nextConv !== currentConvId) {
      currentConvId = nextConv;
      lastRev = '';
      expandedCtxKey = '';
      hidePopover();
      void requestSnapshot(true);
    }
    scheduleMountCheck();
  }

  function handleVisibilityChange() {
    if (disposed) return;
    if (document && document.hidden === false) {
      lastRev = '';
      void requestSnapshot(true);
    } else {
      hidePopover();
    }
  }

  function handleFocus() {
    if (disposed) return;
    void requestSnapshot(false);
  }

  function handleResize() {
    hidePopover();
    syncThemeAndCompact();
  }

  function scheduleMountCheck() {
    if (disposed) return;
    if (observerDebounce) clearTimeout(observerDebounce);
    observerDebounce = setTimeout(() => {
      observerDebounce = null;
      if (disposed) return;
      const wasMounted = mounted;
      const prevMode = mountMode;
      const ok = ensureMounted();
      if (ok && (!wasMounted || prevMode !== mountMode) && snapshot) {
        renderBar();
      }
    }, DEBOUNCE_MS);
  }

  function updateConfig(nextCfg) {
    if (disposed || !nextCfg || typeof nextCfg !== 'object') return;
    cfg = Object.assign({}, cfg, nextCfg);
    renderBar();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (ttlTimer) { clearInterval(ttlTimer); ttlTimer = null; }
    if (observerDebounce) { clearTimeout(observerDebounce); observerDebounce = null; }
    if (closePopTimer) { clearTimeout(closePopTimer); closePopTimer = null; }
    if (openPanelHintTimer) { clearTimeout(openPanelHintTimer); openPanelHintTimer = null; }
    if (observer) {
      try { observer.disconnect(); } catch {}
      observer = null;
    }
    for (const [id, entry] of pendingRequests.entries()) {
      clearTimeout(entry.timer);
      entry.resolve(null);
      pendingRequests.delete(id);
    }
    if (origPushState && typeof history !== 'undefined') {
      try { history.pushState = origPushState; } catch {}
    }
    if (origReplaceState && typeof history !== 'undefined') {
      try { history.replaceState = origReplaceState; } catch {}
    }
    try {
      window.removeEventListener('popstate', handleRouteChange);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('scroll', hidePopover, true);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    } catch {}
    unmountDom();
    try {
      delete globalThis.__agyContextHud;
    } catch {}
  }

  function getState() {
    return {
      mounted,
      mountMode,
      conversationId: currentConvId,
      rev: lastRev,
      speedMode,
      hostOffline,
      expandedCtxKey,
      moreStatsOpen,
      config: Object.assign({}, cfg),
      snapshot,
    };
  }

  if (origPushState && typeof history !== 'undefined') {
    history.pushState = function (...args) {
      const ret = origPushState.apply(this, args);
      handleRouteChange();
      return ret;
    };
  }
  if (origReplaceState && typeof history !== 'undefined') {
    history.replaceState = function (...args) {
      const ret = origReplaceState.apply(this, args);
      handleRouteChange();
      return ret;
    };
  }

  try {
    window.addEventListener('popstate', handleRouteChange);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('scroll', hidePopover, true);
    window.addEventListener('resize', handleResize);
    document.addEventListener('visibilitychange', handleVisibilityChange);
  } catch {}

  if (typeof MutationObserver === 'function' && document && document.body) {
    observer = new MutationObserver(() => scheduleMountCheck());
    observer.observe(document.body, { childList: true, subtree: true });
  }

  globalThis.__agyContextHud = {
    version: VERSION,
    ready: true,
    receive,
    updateConfig,
    dispose,
    getState,
  };

  currentConvId = getConversationId();
  ensureMounted();
  void requestSnapshot(true);

  pollTimer = setInterval(() => {
    void requestSnapshot(false);
  }, POLL_MS);
  ttlTimer = setInterval(() => {
    if (!disposed && (!document || document.hidden === false)) {
      refreshLocalTtlOnly();
    }
  }, TTL_TICK_MS);
})();`;
}
