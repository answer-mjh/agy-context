function toSafeLiteral(value) {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(/<\//g, '<\\/');
}

export function buildNativeHudScript({ version = '0.1.8', config = {} } = {}) {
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

  const VERSION = ${toSafeLiteral(String(version || '0.1.8'))};
  const ROOT_ATTR = 'data-agy-context-hud-root';
  const POLL_MS = 3000;
  const TTL_TICK_MS = 1000;
  const DEBOUNCE_MS = 200;

  const I18N = {
    zh: {
      ctxTitle: '上下文窗口',
      ctxUsed: '已用 / 上限',
      ctxNative: '原生窗口',
      ctxSource: '观测来源',
      srcOfficial: '实测',
      srcPostCompact: '压缩后估算',
      srcEstimated: '估算',
      srcUnavailable: '暂不可用',
      quotaTitle: '配额窗口',
      quota5h: '5 小时',
      quota7d: '周限额',
      quotaReset: '重置',
      quotaBurn: '消耗',
      quotaExhaust: '预计耗尽',
      speedTitle: '生成速度与缓存',
      speedLatest: '最近解码',
      speedAvg: '会话均值',
      speedE2e: '端到端 E2E',
      speedTtft: '平均 TTFT',
      speedCache: '缓存命中率',
      speedTtl: '5m TTL 空闲',
      speedTtlWarm: '热缓存',
      speedTtlCooling: '即将过期',
      speedTtlCold: '已冷却',
      speedClickHint: '点击切换 Decode / E2E',
      gitTitle: '工作区与分支',
      gitBranch: '当前分支',
      gitWorkspace: '工作区',
      gitDetached: '分离头指针 (Detached HEAD)',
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
    },
    en: {
      ctxTitle: 'Context Window',
      ctxUsed: 'Used / Limit',
      ctxNative: 'Native Window',
      ctxSource: 'Source',
      srcOfficial: 'Measured',
      srcPostCompact: 'Post-Compact Est.',
      srcEstimated: 'Estimated',
      srcUnavailable: 'Unavailable',
      quotaTitle: 'Quota Windows',
      quota5h: '5-Hour',
      quota7d: 'Weekly',
      quotaReset: 'Resets in',
      quotaBurn: 'Burn rate',
      quotaExhaust: 'Est. exhaust',
      speedTitle: 'Speed & Cache TTL',
      speedLatest: 'Latest Decode',
      speedAvg: 'Session Avg',
      speedE2e: 'End-to-End',
      speedTtft: 'Avg TTFT',
      speedCache: 'Cache Hit',
      speedTtl: '5m TTL Idle',
      speedTtlWarm: 'Warm',
      speedTtlCooling: 'Cooling',
      speedTtlCold: 'Cold',
      speedClickHint: 'Click to toggle Decode / E2E',
      gitTitle: 'Workspace & Git Branch',
      gitBranch: 'Branch',
      gitWorkspace: 'Workspace',
      gitDetached: 'Detached HEAD',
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
    },
  };

  const BUCKET_COLORS = {
    systemBase: '#64748b',
    toolDefs: '#8b5cf6',
    user: '#3b82f6',
    injected: '#06b6d4',
    skills: '#14b8a6',
    assistant: '#22c55e',
    thinking: '#eab308',
    tools: '#f97316',
    media: '#a855f7',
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

  function tr(key) {
    const dict = I18N[cfg.lang === 'en' ? 'en' : 'zh'] || I18N.zh;
    return dict[key] || I18N.en[key] || key;
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtTokens(n) {
    const v = Math.max(0, Number(n) || 0);
    if (v >= 1000000) return (v / 1000000).toFixed(v >= 10000000 ? 1 : 2) + 'M';
    if (v >= 1000) return (v / 1000).toFixed(v >= 100000 ? 0 : 1) + 'K';
    return String(Math.round(v));
  }

  function fmtDuration(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const d = Math.floor(totalSec / 86400);
    const h = Math.floor((totalSec % 86400) / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm ' + s + 's';
    return s + 's';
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
      --hud-track: rgba(255, 255, 255, 0.16);
      --hud-ring-neutral: #d4d4d8;
      --hud-accent: #38bdf8;
      --hud-good: #4ade80;
      --hud-warn: #f59e0b;
      --hud-danger: #f87171;
      --hud-border: rgba(255, 255, 255, 0.12);
      --hud-pop-bg: #18181b;
      --hud-pop-border: rgba(255, 255, 255, 0.16);
      --hud-pop-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
      color: var(--hud-ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
    }
    .hud-wrap[data-theme="light"] {
      --hud-ink: #3f3f46;
      --hud-muted: #71717a;
      --hud-subtle: #a1a1aa;
      --hud-hover-bg: rgba(24, 24, 27, 0.06);
      --hud-track: rgba(24, 24, 27, 0.14);
      --hud-ring-neutral: #52525b;
      --hud-accent: #0284c7;
      --hud-good: #3d8b40;
      --hud-warn: #d97706;
      --hud-danger: #dc2626;
      --hud-border: rgba(24, 24, 27, 0.1);
      --hud-pop-bg: #ffffff;
      --hud-pop-border: rgba(24, 24, 27, 0.14);
      --hud-pop-shadow: 0 10px 28px rgba(0, 0, 0, 0.14);
    }
    .hud-wrap[data-theme="hc"] {
      --hud-ink: #ffffff;
      --hud-muted: #e4e4e7;
      --hud-subtle: #d4d4d8;
      --hud-hover-bg: rgba(255, 255, 255, 0.16);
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
      min-width: 224px;
      max-width: 316px;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--hud-pop-border);
      background: var(--hud-pop-bg);
      color: var(--hud-ink);
      box-shadow: var(--hud-pop-shadow);
      font-size: 11.5px;
      line-height: 1.45;
      font-variant-numeric: tabular-nums;
      box-sizing: border-box;
    }
    .hud-popover.is-open {
      opacity: 1;
    }
    .pop-title {
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 6px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .pop-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin: 2px 0;
    }
    .pop-key {
      color: var(--hud-muted);
    }
    .pop-val {
      font-weight: 500;
      text-align: right;
    }
    .pop-bar {
      display: flex;
      height: 6px;
      border-radius: 999px;
      overflow: hidden;
      background: var(--hud-track);
      margin: 6px 0;
    }
    .pop-seg {
      height: 100%;
    }
    .pop-dot {
      display: inline-block;
      width: 6px;
      height: 6px;
      border-radius: 999px;
      margin-right: 5px;
      vertical-align: middle;
    }
    .pop-div {
      height: 1px;
      background: var(--hud-border);
      margin: 6px 0;
    }
    .pop-hint {
      margin-top: 6px;
      font-size: 10.5px;
      color: var(--hud-muted);
    }
  \`;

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
    }
    if (gitWrapEl) gitWrapEl.setAttribute('data-theme', theme);
    if (popWrapEl) popWrapEl.setAttribute('data-theme', theme);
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

  function renderPopoverHtml(type) {
    if (!snapshot) return '';
    if (type === 'context' && snapshot.context) {
      const ctx = snapshot.context;
      const srcLabel = ctx.compactedAfterLatestPlanner || ctx.tokenSourceReason === 'post_compaction_estimate'
        ? tr('srcPostCompact')
        : (ctx.tokenSource === 'measured'
          ? tr('srcOfficial')
          : (ctx.tokenSource === 'unavailable' ? tr('srcUnavailable') : tr('srcEstimated')));
      let html = '<div class="pop-title"><span>' + esc(tr('ctxTitle')) + '</span><span>' + esc(fmtPctText(ctx.usagePct, ctx.usedTokens)) + '</span></div>';
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('ctxUsed')) + '</span><span class="pop-val">'
        + esc(fmtTokens(ctx.usedTokens) + ' / ' + fmtTokens(ctx.compactionLimit)) + '</span></div>';
      if (ctx.nativeLimit && ctx.nativeLimit !== ctx.compactionLimit) {
        html += '<div class="pop-row"><span class="pop-key">' + esc(tr('ctxNative')) + '</span><span class="pop-val">'
          + esc(fmtTokens(ctx.nativeLimit) + ' (' + (Number(ctx.nativeUsagePct) || 0).toFixed(1) + '%)') + '</span></div>';
      }
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('ctxSource')) + '</span><span class="pop-val">' + esc(srcLabel) + '</span></div>';

      const comp = ctx.composition && typeof ctx.composition === 'object' ? ctx.composition : null;
      if (comp) {
        const entries = Object.keys(BUCKET_COLORS)
          .map((k) => ({ key: k, val: Math.max(0, Number(comp[k]) || 0), color: BUCKET_COLORS[k] }))
          .filter((e) => e.val > 0);
        const total = entries.reduce((acc, e) => acc + e.val, 0);
        if (total > 0) {
          html += '<div class="pop-bar">';
          for (const e of entries) {
            html += '<div class="pop-seg" style="width:' + ((e.val / total) * 100).toFixed(2) + '%;background:' + e.color + ';"></div>';
          }
          html += '</div>';
          const top4 = entries.slice().sort((a, b) => b.val - a.val).slice(0, 4);
          for (const e of top4) {
            html += '<div class="pop-row"><span class="pop-key"><span class="pop-dot" style="background:' + e.color + '"></span>'
              + esc(tr('bucket_' + e.key)) + '</span><span class="pop-val">' + esc(fmtTokens(e.val)) + '</span></div>';
          }
        }
      }
      return html;
    }

    if (type === 'quota' && snapshot.quota && Array.isArray(snapshot.quota.pools)) {
      let html = '<div class="pop-title"><span>' + esc(tr('quotaTitle')) + '</span></div>';
      const now = Date.now();
      snapshot.quota.pools.forEach((p, idx) => {
        if (idx > 0) html += '<div class="pop-div"></div>';
        html += '<div class="pop-row"><span class="pop-val">' + esc(p.label || p.pool) + '</span></div>';
        const renderWin = (label, win) => {
          if (!win || typeof win.remainingPct !== 'number') return;
          const resetMs = typeof win.resetAt === 'number' && win.resetAt > now ? (win.resetAt - now) : (win.timeToResetMs || 0);
          html += '<div class="pop-row"><span class="pop-key">' + esc(label) + '</span><span class="pop-val">'
            + Math.round(win.remainingPct) + '%' + (resetMs > 0 ? ' · ' + esc(tr('quotaReset') + ' ' + fmtDuration(resetMs)) : '')
            + '</span></div>';
          if (win.runway && typeof win.runway.burnRatePctPerHour === 'number' && win.runway.burnRatePctPerHour > 0) {
            html += '<div class="pop-row"><span class="pop-key">' + esc(tr('quotaBurn')) + '</span><span class="pop-val">'
              + win.runway.burnRatePctPerHour.toFixed(1) + '%/h'
              + (win.runway.estExhaustMs ? ' · ' + esc(tr('quotaExhaust') + ' ' + fmtDuration(win.runway.estExhaustMs)) : '')
              + '</span></div>';
          }
        };
        renderWin(tr('quota5h'), p.window5h);
        renderWin(tr('quota7d'), p.window7d);
      });
      return html;
    }

    if (type === 'speed' && snapshot.speed) {
      const s = snapshot.speed;
      const ttl = getTtlState();
      let html = '<div class="pop-title"><span>' + esc(tr('speedTitle')) + '</span><span>' + esc(speedMode.toUpperCase()) + '</span></div>';
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedLatest')) + '</span><span class="pop-val">'
        + (s.latestDecodeTps ? Number(s.latestDecodeTps).toFixed(1) + ' tok/s' : '--') + '</span></div>';
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedAvg')) + '</span><span class="pop-val">'
        + (Number(s.avgDecodeTps) || 0).toFixed(1) + ' tok/s</span></div>';
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedE2e')) + '</span><span class="pop-val">'
        + (Number(s.e2eTps) || 0).toFixed(1) + ' tok/s</span></div>';
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedTtft')) + '</span><span class="pop-val">'
        + Math.round(Number(s.avgTtftMs) || 0) + ' ms</span></div>';
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedCache')) + '</span><span class="pop-val">'
        + ((Number(s.cacheHitRate) || 0) * 100).toFixed(1) + '%</span></div>';
      if (ttl.hasCall) {
        html += '<div class="pop-row"><span class="pop-key">' + esc(tr('speedTtl')) + '</span><span class="pop-val">'
          + ttl.idleSec + 's · ' + esc(ttl.label) + '</span></div>';
      }
      html += '<div class="pop-hint">' + esc(tr('speedClickHint')) + '</div>';
      return html;
    }

    if (type === 'git' && snapshot.git) {
      const g = snapshot.git;
      let html = '<div class="pop-title"><span>' + esc(tr('gitTitle')) + '</span></div>';
      html += '<div class="pop-row"><span class="pop-key">' + esc(tr('gitBranch')) + '</span><span class="pop-val">' + esc(g.branch) + '</span></div>';
      if (g.detached) {
        html += '<div class="pop-row"><span class="pop-key">HEAD</span><span class="pop-val">' + esc(tr('gitDetached')) + '</span></div>';
      }
      if (g.workspaceName) {
        html += '<div class="pop-row"><span class="pop-key">' + esc(tr('gitWorkspace')) + '</span><span class="pop-val">' + esc(g.workspaceName) + '</span></div>';
      }
      return html;
    }

    return '';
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
    popoverEl.innerHTML = html;
    popoverEl.classList.add('is-open');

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

  function hidePopover() {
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
    if (dot) {
      const ttl = getTtlState();
      dot.className = 'hud-dot ' + ttl.cls;
    }
    if (activePillType && activePillEl && activePillEl.isConnected) {
      showPopover(activePillType, activePillEl);
    }
  }

  function bindPillEvents(container) {
    if (!container) return;
    const pills = container.querySelectorAll('[data-hud-pill]');
    pills.forEach((pill) => {
      const type = pill.getAttribute('data-hud-pill');
      pill.addEventListener('mouseenter', () => showPopover(type, pill));
      pill.addEventListener('mouseleave', () => hidePopover());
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

  function renderBar() {
    if (disposed) return;
    if (!ensureMounted() || !inlineBarEl) return;
    syncThemeAndCompact();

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
  }

  async function requestSnapshot(force = false) {
    if (disposed || fetchInFlight) return;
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
      if (disposed || !reply) return;
      if (reply.unchanged === true) {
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
    }
  }

  function handleRouteChange() {
    if (disposed) return;
    const nextConv = getConversationId();
    if (nextConv !== currentConvId) {
      currentConvId = nextConv;
      lastRev = '';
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
