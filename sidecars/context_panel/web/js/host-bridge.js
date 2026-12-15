(function (global) {
  const AGY = (global.AGY_CTX = global.AGY_CTX || {});

  let themeMode = 'auto';
  let lastHostTheme = undefined;
  let themeSyncInitialized = false;

  function getSidecarApi() {
    return (typeof window.sidecar === 'object' && window.sidecar !== null)
      ? window.sidecar
      : null;
  }

  function isConcreteTheme(value) {
    return value === 'light' || value === 'dark' || value === 'hc';
  }

  function normalizeThemeMode(mode) {
    return mode === 'auto' || isConcreteTheme(mode) ? mode : 'auto';
  }

  function parseColorRgb(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const s = raw.trim().toLowerCase();
    const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    if (hex) {
      const h = hex[1];
      if (h.length === 3) {
        return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
      }
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    const rgb = s.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)/);
    if (rgb) return [parseFloat(rgb[1]), parseFloat(rgb[2]), parseFloat(rgb[3])];
    return null;
  }

  function luminance(rgb) {
    if (!rgb) return null;
    const [r, g, b] = rgb.map(v => {
      const n = Math.max(0, Math.min(255, v)) / 255;
      return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function detectTheme() {
    if (window.matchMedia && window.matchMedia('(prefers-contrast: more)').matches) {
      return 'hc';
    }
    const rootStyle = getComputedStyle(document.documentElement);
    const hostBg = rootStyle.getPropertyValue('--background').trim();
    const lum = luminance(parseColorRgb(hostBg));
    if (lum !== null) {
      return lum > 0.45 ? 'light' : 'dark';
    }
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
    return 'dark';
  }

  function resolveTheme(explicitOverride) {
    if (themeMode !== 'auto') {
      return themeMode;
    }
    if (isConcreteTheme(explicitOverride)) {
      return explicitOverride;
    }
    if (isConcreteTheme(lastHostTheme)) {
      return lastHostTheme;
    }
    return detectTheme();
  }

  function applyTheme(explicit) {
    const resolved = resolveTheme(explicit);
    if (document.body) {
      document.body.setAttribute('data-theme', resolved);
    }
    return resolved;
  }

  function setThemeMode(mode) {
    themeMode = normalizeThemeMode(mode);
    return applyTheme();
  }

  function getThemeMode() {
    return themeMode;
  }

  function getResolvedTheme() {
    const attr = document.body ? document.body.getAttribute('data-theme') : '';
    if (isConcreteTheme(attr)) {
      return attr;
    }
    return resolveTheme();
  }

  let pushedConversationId = '';
  const conversationListeners = new Set();

  function notifyConversationChange(nextId) {
    const clean = typeof nextId === 'string' ? nextId.trim() : '';
    if (!clean || clean === pushedConversationId) return;
    pushedConversationId = clean;
    for (const fn of conversationListeners) {
      try { fn(clean); } catch { /* ignore */ }
    }
  }

  function initThemeSync(initialMode) {
    if (initialMode !== undefined) {
      themeMode = normalizeThemeMode(initialMode);
    } else if (global.__AGY_INIT_PREFS__ && global.__AGY_INIT_PREFS__.themeMode) {
      themeMode = normalizeThemeMode(global.__AGY_INIT_PREFS__.themeMode);
    }
    applyTheme();
    if (themeSyncInitialized) return;
    themeSyncInitialized = true;

    window.addEventListener('message', (ev) => {
      const data = ev && ev.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'theme-change' || data.command === 'theme-change') {
        const vars = (data.payload && data.payload.cssVariables) || data.vars;
        if (vars && typeof vars === 'object') {
          for (const [k, v] of Object.entries(vars)) {
            if (typeof k === 'string' && k.startsWith('--') && typeof v === 'string') {
              document.documentElement.style.setProperty(k, v);
            }
          }
        }
        const explicit = isConcreteTheme(data.theme) ? data.theme : undefined;
        lastHostTheme = explicit;
        if (themeMode === 'auto') {
          setTimeout(() => applyTheme(explicit), 15);
        }
      } else if (
        data.type === 'conversation-change' ||
        data.type === 'active-conversation' ||
        data.command === 'conversation-change'
      ) {
        const nextId =
          data.conversationId ||
          data.cascadeId ||
          data.payload?.conversationId ||
          data.payload?.cascadeId ||
          '';
        if (nextId) notifyConversationChange(nextId);
      }
    });

    if (window.matchMedia) {
      const mqScheme = window.matchMedia('(prefers-color-scheme: light)');
      if (mqScheme.addEventListener) {
        mqScheme.addEventListener('change', () => {
          if (themeMode === 'auto') applyTheme();
        });
      }
      const mqContrast = window.matchMedia('(prefers-contrast: more)');
      if (mqContrast.addEventListener) {
        mqContrast.addEventListener('change', () => {
          if (themeMode === 'auto') applyTheme();
        });
      }
    }
  }

  function getHostConversationId() {
    const params = new URLSearchParams(window.location.search || '');
    const urlConversationId =
      params.get('conversationId') ||
      params.get('conversation_id') ||
      params.get('cascadeId') ||
      '';
    if (urlConversationId && urlConversationId.trim()) {
      return urlConversationId.trim();
    }
    const sidecarApi = getSidecarApi();
    if (sidecarApi && typeof sidecarApi.conversationId === 'string' && sidecarApi.conversationId.trim()) {
      return sidecarApi.conversationId.trim();
    }
    if (pushedConversationId) {
      return pushedConversationId;
    }
    return '';
  }

  function onConversationChange(listener) {
    if (typeof listener !== 'function') return () => {};
    conversationListeners.add(listener);
    return () => conversationListeners.delete(listener);
  }

  async function apiFetch(url, options) {
    const opts = options || {};
    const sidecarApi = getSidecarApi();
    if (sidecarApi && typeof sidecarApi.fetch === 'function') {
      const res = await sidecarApi.fetch(url, opts);
      if (res && typeof res.json === 'function') {
        if (!res.ok) {
          let detail = '';
          try {
            const payload = await res.json();
            detail = payload?.error || payload?.message || '';
          } catch { /* ignore */ }
          throw new Error(detail || `HTTP ${res.status}`);
        }
        return res.json();
      }
      return res;
    }
    const headers = Object.assign({}, opts.headers || {});
    if (opts.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await window.fetch(url, Object.assign({}, opts, { headers }));
    if (!res.ok) {
      let detail = '';
      try {
        const payload = await res.json();
        detail = payload?.error || payload?.message || '';
      } catch { /* ignore */ }
      throw new Error(detail || `HTTP ${res.status}`);
    }
    return res.json();
  }

  async function copyText(text) {
    const value = String(text == null ? '' : text);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {
      // fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  // Global floating tooltip & popover helpers
  let tooltipEl = null;
  function ensureTooltip() {
    if (!tooltipEl) {
      tooltipEl = document.createElement('div');
      tooltipEl.className = 'chart-tooltip';
      document.body.appendChild(tooltipEl);
    }
    return tooltipEl;
  }

  function positionFloatingBox(el, event, anchorEl) {
    const pad = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = el.getBoundingClientRect();
    let cx = event && typeof event.clientX === 'number' ? event.clientX : 0;
    let cy = event && typeof event.clientY === 'number' ? event.clientY : 0;
    if ((!cx && !cy) && anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
      const ar = anchorEl.getBoundingClientRect();
      cx = ar.left + Math.min(ar.width / 2, 120);
      cy = ar.bottom;
    }
    let x = cx + pad;
    let y = cy + pad;
    if (x + rect.width > vw - 8) x = Math.max(8, cx - rect.width - pad);
    if (y + rect.height > vh - 8) y = Math.max(8, cy - rect.height - pad);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  function showTooltip(event, html, anchorEl) {
    const el = ensureTooltip();
    el.innerHTML = html;
    el.style.display = 'block';
    positionFloatingBox(el, event, anchorEl || (event && event.currentTarget));
  }

  function hideTooltip() {
    if (tooltipEl) tooltipEl.style.display = 'none';
  }

  function formatTipTextHtml(raw) {
    const esc = AGY.i18n && AGY.i18n.escHtml
      ? AGY.i18n.escHtml
      : (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    return String(raw || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, i) => `<div class="${i === 0 ? 'tip-head' : 'tip-line'}">${esc(line)}</div>`)
      .join('');
  }

  let popoverEl = null;
  let popoverTrigger = null;

  function hidePopover() {
    if (popoverEl) popoverEl.style.display = 'none';
    if (popoverTrigger) {
      popoverTrigger.setAttribute('aria-expanded', 'false');
      popoverTrigger = null;
    }
  }

  function showPopover(trigger) {
    if (!trigger) return;
    if (popoverTrigger === trigger && popoverEl && popoverEl.style.display === 'block') {
      hidePopover();
      return;
    }
    hideTooltip();
    if (!popoverEl) {
      popoverEl = document.createElement('div');
      popoverEl.className = 'ui-popover';
      popoverEl.setAttribute('role', 'dialog');
      popoverEl.setAttribute('aria-modal', 'false');
      document.body.appendChild(popoverEl);
    }
    const esc = AGY.i18n && AGY.i18n.escHtml
      ? AGY.i18n.escHtml
      : (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const title = trigger.getAttribute('data-popover-title') || '';
    const body = trigger.getAttribute('data-popover-body') || '';
    const lines = String(body).split('\n').map(s => s.trim()).filter(Boolean);
    popoverEl.innerHTML =
      (title ? `<div class="ui-popover-title">${esc(title)}</div>` : '') +
      `<div class="ui-popover-body">${lines.map(l => `<div class="ui-popover-line">${esc(l)}</div>`).join('')}</div>`;
    popoverEl.style.display = 'block';

    const ar = trigger.getBoundingClientRect();
    const pr = popoverEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let x = ar.left;
    let y = ar.bottom + 6;
    if (x + pr.width > vw - 10) x = Math.max(10, vw - pr.width - 10);
    if (y + pr.height > vh - 10) y = Math.max(10, ar.top - pr.height - 6);
    popoverEl.style.left = `${x}px`;
    popoverEl.style.top = `${y}px`;

    if (popoverTrigger) popoverTrigger.setAttribute('aria-expanded', 'false');
    popoverTrigger = trigger;
    popoverTrigger.setAttribute('aria-expanded', 'true');
  }

  let richUiBound = false;
  function initRichTooltips() {
    if (richUiBound || typeof document === 'undefined') return;
    richUiBound = true;
    let activeTipEl = null;

    document.addEventListener('pointerover', (ev) => {
      const target = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-tip]') : null;
      if (!target) return;
      const tip = target.getAttribute('data-tip');
      if (!tip) return;
      activeTipEl = target;
      showTooltip(ev, formatTipTextHtml(tip), target);
    });
    document.addEventListener('pointermove', (ev) => {
      if (!activeTipEl || !tooltipEl || tooltipEl.style.display !== 'block') return;
      if (!activeTipEl.isConnected) {
        activeTipEl = null;
        hideTooltip();
        return;
      }
      if (ev.target && typeof ev.target.closest === 'function' && ev.target.closest('[data-tip]') === activeTipEl) {
        positionFloatingBox(tooltipEl, ev, activeTipEl);
      }
    });
    document.addEventListener('pointerout', (ev) => {
      if (!activeTipEl) return;
      if (ev.relatedTarget && activeTipEl.contains(ev.relatedTarget)) return;
      const next = ev.relatedTarget && typeof ev.relatedTarget.closest === 'function' ? ev.relatedTarget.closest('[data-tip]') : null;
      if (next === activeTipEl) return;
      activeTipEl = null;
      hideTooltip();
    });
    document.addEventListener('focusin', (ev) => {
      const target = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-tip]') : null;
      if (!target) return;
      const tip = target.getAttribute('data-tip');
      if (!tip) return;
      activeTipEl = target;
      showTooltip(ev, formatTipTextHtml(tip), target);
    });
    document.addEventListener('focusout', () => {
      if (activeTipEl) {
        activeTipEl = null;
        hideTooltip();
      }
    });
    document.addEventListener('click', (ev) => {
      const popBtn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-popover]') : null;
      if (popBtn) {
        ev.stopPropagation();
        showPopover(popBtn);
        return;
      }
      if (popoverEl && popoverEl.style.display === 'block' && !popoverEl.contains(ev.target)) {
        hidePopover();
      }
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        hideTooltip();
        hidePopover();
      }
    });
    window.addEventListener('scroll', () => {
      hideTooltip();
      hidePopover();
    }, true);
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initRichTooltips);
    } else {
      initRichTooltips();
    }
  }

  // Unified inline linear SVG icon set (16x16 viewBox)
  const ICON_PATHS = {
    refresh: '<path d="M13 4.5V2.2M13 4.5H10.7"/><path d="M12.6 5.2A5 5 0 1 0 13 9.5"/>',
    check: '<path d="M3.2 8.4 6.5 11.7 12.8 4.8"/>',
    close: '<path d="M4 4l8 8M12 4l-8 8"/>',
    settings: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.8v1.3M8 12.9v1.3M1.8 8h1.3M12.9 8h1.3M3.6 3.6l.9.9M11.5 11.5l.9.9M12.4 3.6l-.9.9M4.5 11.5l-.9.9"/>',
    'chevron-right': '<path d="M6 3.5 10.5 8 6 12.5"/>',
    'chevron-down': '<path d="M3.5 6 8 10.5 12.5 6"/>',
    'arrow-left': '<path d="M12.5 8H3.5M7 4.5 3.5 8 7 11.5"/>',
    'arrow-right': '<path d="M3.5 8h9M9 4.5 12.5 8 9 11.5"/>',
    'arrow-up-right': '<path d="M4.5 11.5 11.5 4.5M6 4.5h5.5V10"/>',
    'chart-bar': '<path d="M3 13V9.5M8 13V4.5M13 13V7M2 13h12"/>',
    pie: '<path d="M8 2.5A5.5 5.5 0 1 0 13.5 8H8V2.5Z"/><path d="M10.2 2.2A5.5 5.5 0 0 1 13.8 5.8H10.2V2.2Z"/>',
    layers: '<path d="M8 2.5 13.5 5.5 8 8.5 2.5 5.5 8 2.5Z"/><path d="M2.5 8.5 8 11.5l5.5-3"/><path d="M2.5 11.5 8 14.5l5.5-3"/>',
    clock: '<circle cx="8" cy="8" r="5.5"/><path d="M8 4.8V8l2.2 1.4"/>',
    sparkles: '<path d="M8 2.2 9.4 6.6 13.8 8 9.4 9.4 8 13.8 6.6 9.4 2.2 8 6.6 6.6 8 2.2Z"/>',
    copy: '<rect x="5.2" y="5.2" width="8.3" height="8.3" rx="1.4"/><path d="M10.8 5.2V3.9A1.4 1.4 0 0 0 9.4 2.5H3.9A1.4 1.4 0 0 0 2.5 3.9v5.5a1.4 1.4 0 0 0 1.4 1.4h1.3"/>',
    code: '<path d="M5.5 4.5 2.2 8l3.3 3.5M10.5 4.5 13.8 8l-3.3 3.5M9 3.5 7 12.5"/>',
    terminal: '<path d="M3.2 4.5 6.8 8l-3.6 3.5M8 11.5h4.8"/>',
    grid: '<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>',
    fleet: '<circle cx="8" cy="3.5" r="1.6"/><circle cx="3.5" cy="12" r="1.6"/><circle cx="12.5" cy="12" r="1.6"/><path d="M7 4.9 4.4 10.6M9 4.9l2.6 5.7M5.1 12h5.8"/>',
    network: '<circle cx="8" cy="8" r="1.8"/><circle cx="3" cy="4" r="1.3"/><circle cx="13" cy="4" r="1.3"/><circle cx="3" cy="12" r="1.3"/><circle cx="13" cy="12" r="1.3"/><path d="M4.1 4.9 6.6 6.9M11.9 4.9 9.4 6.9M4.1 11.1 6.6 9.1M11.9 11.1 9.4 9.1"/>',
    message: '<path d="M13 4.2A1.7 1.7 0 0 0 11.3 2.5H4.7A1.7 1.7 0 0 0 3 4.2v5.1A1.7 1.7 0 0 0 4.7 11h.3v2.5L8 11h3.3A1.7 1.7 0 0 0 13 9.3V4.2Z"/>',
    activity: '<path d="M2 8.5h2.4l1.7-4 2.8 7 1.8-3H14"/>',
    tasks: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.3 8.2 7.2 10.1 10.8 6.2"/>',
    target: '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2.2"/>',
    zap: '<path d="M8.8 2 4 8.8h4L7.2 14 12 7.2H8L8.8 2Z"/>',
    diamond: '<path d="M8 2.4 13.4 8 8 13.6 2.6 8 8 2.4Z"/>',
    swap: '<path d="M3.5 5.5h9M10 3l2.5 2.5L10 8M12.5 10.5h-9M6 8l-2.5 2.5L6 13"/>',
    alert: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.5M8 11h.01"/>',
    'trend-up': '<path d="M2.5 11.2 6.4 7.3l2.6 2.6L13.5 5M10 5h3.5v3.5"/>',
    'theme-dark': '<path d="M13.2 9.8A5.4 5.4 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7Z"/>',
    'theme-light': '<circle cx="8" cy="8" r="2.8"/><path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"/>',
    'theme-hc': '<circle cx="8" cy="8" r="5.6"/><path d="M8 2.4a5.6 5.6 0 0 1 0 11.2V2.4Z" fill="currentColor" stroke="none"/>',
    'theme-auto': '<rect x="2" y="2.6" width="12" height="8.4" rx="1.6"/><path d="M5.5 13.4h5M8 11v2.4"/>',
  };

  function svgIcon(name, opts) {
    const o = opts || {};
    const size = Number(o.size) || 14;
    const sw = Number(o.strokeWidth) || 1.6;
    const cls = ['ui-icon', o.spin ? 'is-spinning' : '', o.className || ''].filter(Boolean).join(' ');
    const inner = ICON_PATHS[name] || ICON_PATHS.sparkles;
    return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  }

  function svgGroup(name, x, y, size, color) {
    const inner = ICON_PATHS[name] || ICON_PATHS.sparkles;
    const scale = (Number(size) || 10) / 16;
    return `<g transform="translate(${x.toFixed(1)}, ${y.toFixed(1)}) scale(${scale.toFixed(4)})" fill="none" stroke="${color || 'currentColor'}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;
  }

  AGY.icons = {
    svg: svgIcon,
    svgGroup,
    PATHS: ICON_PATHS,
  };

  AGY.bridge = {
    initThemeSync,
    applyTheme,
    setThemeMode,
    getThemeMode,
    getResolvedTheme,
    getHostConversationId,
    onConversationChange,
    apiFetch,
    copyText,
    showTooltip,
    hideTooltip,
    showPopover,
    hidePopover,
  };
})(window);
