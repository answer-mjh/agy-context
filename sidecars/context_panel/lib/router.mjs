import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { isPathInside, resolveBrainDir, SIDECAR_ROOT } from './env.mjs';
import { FleetStore } from './fleet.mjs';
import { buildHudSnapshot } from './hud-snapshot.mjs';
import { createNativeHudHost } from './native-hud-host.mjs';
import { buildNativeHudScript } from './native-hud-script.mjs';
import { loadPrefs, savePrefs } from './prefs.mjs';
import { ProjectionStore } from './projection.mjs';
import { SessionDetailStore } from './session-detail.mjs';
import { createUpdater } from './updater.mjs';

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const WEB_ROOT = join(SIDECAR_ROOT, 'web');

// Allowlisted static web assets for SidecarApp exact-path registration
export const STATIC_WEB_PATHS = [
  '/styles/theme.css',
  '/styles/app.css',
  '/js/i18n.js',
  '/js/host-bridge.js',
  '/js/charts.js',
  '/js/views/insights.js',
  '/js/views/fleet.js',
  '/js/views/stats.js',
  '/js/views/models.js',
  '/js/views/timeline.js',
  '/js/views/calls.js',
  '/js/views/browser.js',
  '/js/views/events.js',
  '/js/views/files.js',
  '/js/views/commands.js',
  '/js/views/settings.js',
  '/js/main.js',
];

function computeEtag(payload) {
  const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 20);
  return `"${hash}"`;
}

function normalizeQuery(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) out[k] = v[0];
    else if (v !== undefined && v !== null) out[k] = String(v);
  }
  return out;
}

export function createRouter({ version = '0.1.9', pluginRoot, nativeHudOptions } = {}) {
  const projectionStore = new ProjectionStore();
  const detailStore = new SessionDetailStore();
  const fleetStore = new FleetStore(projectionStore, detailStore);
  const htmlTemplateCache = new Map();
  const updater = createUpdater({ currentVersion: version, pluginRoot });
  const nativeHudHost = createNativeHudHost({
    version,
    getHudSnapshot: ({ conversationId = '', force = false } = {}) =>
      buildHudSnapshot({
        conversationId,
        projectionStore,
        detailStore,
        prefs: loadPrefs(),
        force,
      }),
    getPrefs: loadPrefs,
    savePrefs,
    getInjectedScript: buildNativeHudScript,
    ...(nativeHudOptions || {}),
  });

  function renderHtml(viewMode) {
    let template = htmlTemplateCache.get(viewMode);
    if (!template) {
      const htmlPath = join(WEB_ROOT, 'index.html');
      const rawHtml = readFileSync(htmlPath, 'utf8');
      const cssParts = ['/styles/theme.css', '/styles/app.css'].map(rel =>
        readFileSync(resolve(WEB_ROOT, `.${rel}`), 'utf8')
      );
      const jsFiles = [
        '/js/i18n.js',
        '/js/host-bridge.js',
        '/js/charts.js',
        '/js/views/insights.js',
        '/js/views/fleet.js',
        '/js/views/stats.js',
        '/js/views/models.js',
        '/js/views/timeline.js',
        '/js/views/calls.js',
        '/js/views/browser.js',
        '/js/views/events.js',
        '/js/views/files.js',
        '/js/views/commands.js',
        '/js/views/settings.js',
        '/js/main.js',
      ];
      const jsParts = jsFiles.map(rel =>
        `/* ${rel} */\n` + readFileSync(resolve(WEB_ROOT, `.${rel}`), 'utf8').replace(/<\/script/gi, '<\\/script')
      );
      template = rawHtml
        .replace('__INLINE_CSS__', () => cssParts.join('\n'))
        .replace('__INLINE_JS__', () => jsParts.join('\n;\n'))
        .replace(/__AGY_VIEW_MODE__/g, viewMode)
        .replace(/__AGY_VERSION__/g, version);
      htmlTemplateCache.set(viewMode, template);
    }
    const prefs = loadPrefs();
    const initTheme = (prefs.themeMode === 'light' || prefs.themeMode === 'dark' || prefs.themeMode === 'hc')
      ? prefs.themeMode
      : 'dark';
    const prefsJson = JSON.stringify(prefs).replace(/</g, '\\u003c');
    const html = template
      .replace('__AGY_INIT_THEME__', () => initTheme)
      .replace('=__AGY_INIT_PREFS__;', () => `=${prefsJson};`);
    return {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: html,
      headers: { 'Cache-Control': 'no-cache' },
    };
  }

  function serveStaticAsset(reqPath) {
    if (!STATIC_WEB_PATHS.includes(reqPath)) {
      return { status: 404, contentType: 'text/plain; charset=utf-8', body: 'Not Found' };
    }
    const target = resolve(WEB_ROOT, `.${reqPath}`);
    if (!isPathInside(WEB_ROOT, target) || !existsSync(target)) {
      return { status: 404, contentType: 'text/plain; charset=utf-8', body: 'Not Found' };
    }
    const ext = extname(target).toLowerCase();
    return {
      status: 200,
      contentType: MIME_BY_EXT[ext] || 'application/octet-stream',
      body: readFileSync(target, 'utf8'),
      headers: { 'Cache-Control': 'no-cache' },
    };
  }

  async function handleHealth() {
    const sessions = await projectionStore.listSessions();
    const rootSessions = sessions.filter(s => !(s.isSubagent || s.parentConversationId || (s.nestingDepth || 0) > 0));
    return {
      status: 200,
      body: {
        ok: true,
        name: 'agy-context',
        version,
        sessionsCount: rootSessions.length,
        latestSessionId: rootSessions[0]?.id || sessions[0]?.id || null,
        timestamp: Date.now(),
      },
    };
  }

  async function handleInsights(rawQuery) {
    const q = normalizeQuery(rawQuery);
    const force = q.force === '1' || q.force === 'true';
    const data = await projectionStore.getInsights(q);
    if (detailStore.lru.size === 0 && data.sessions?.[0]?.id) {
      const topSess = data.sessions[0];
      setImmediate(() => {
        void detailStore.load(topSess.id, topSess).catch(() => {});
      });
    }
    const rev = computeEtag({
      kpi: data.kpi,
      sessions: data.sessions.map(s => [s.id, s.lastMs, s.billableTokens, s.subagentBillableTokens || 0]),
      range: data.range,
      quotaPool: data.quotaPool || 'all',
      weeklyQuotaReset: data.weeklyQuota?.resetAt || data.weeklyQuota?.cycleEndMs || 0,
      quotaPools: (data.quotaOverview?.pools || []).map(p => [
        p.pool,
        p.window5h?.remainingPct ?? null,
        p.window7d?.remainingPct ?? null,
        p.tightest?.runway?.status || '',
        p.tightest?.runway?.burnRatePctPerHour ?? null,
      ]),
      credits: data.quotaOverview?.account?.totalCredits ?? null,
      billingDay: data.quotaOverview?.renewal?.billingDay ?? 0,
      selectedDay: data.selectedDay,
    });
    if (!force && q.rev && q.rev === rev) {
      return {
        status: 200,
        body: { unchanged: true, rev },
        headers: { ETag: rev, 'Cache-Control': 'no-cache' },
      };
    }
    return {
      status: 200,
      body: { ...data, rev },
      headers: { ETag: rev, 'Cache-Control': 'no-cache' },
    };
  }

  function mapSessionOptions(sessions, currentConvId = '') {
    return (sessions || [])
      .filter(s => !(s.isSubagent || s.parentConversationId || (s.nestingDepth || 0) > 0) || (currentConvId && s.id === currentConvId))
      .map(s => ({
        id: s.id,
        title: s.title,
        workspaceName: s.workspaceName,
        lastMs: s.lastMs,
        latestModelLabel: s.latestModelLabel,
        windowUsagePct: s.windowUsagePct,
        billableTokens: s.totalBillableTokens,
      }));
  }

  async function handleSession(rawQuery) {
    const q = normalizeQuery(rawQuery);
    const force = q.force === '1' || q.force === 'true';
    const convId = (q.id || '').trim();
    const sessions = force
      ? (await projectionStore.refresh(true), await projectionStore.listSessions())
      : await projectionStore.listSessionsFast();
    const sessionOptions = q.omitSessions === '1' ? [] : mapSessionOptions(sessions, convId);
    if (!convId) {
      return {
        status: 200,
        body: {
          empty: true,
          reason: 'missing_conversation_id',
          sessions: sessionOptions,
          fleet: null,
          session: null,
        },
        headers: { 'Cache-Control': 'no-cache' },
      };
    }

    const meta = sessions.find(s => s.id === convId) || null;
    const stepSeq = q.step !== undefined && q.step !== '' ? Number(q.step) : -1;
    const [overview, fleetSummary] = await Promise.all([
      detailStore.getOverview(convId, meta, Number.isFinite(stepSeq) ? stepSeq : -1, { force }),
      fleetStore.getSummary(convId, sessions).catch(() => null),
    ]);

    if (!overview) {
      return {
        status: 200,
        body: {
          empty: true,
          reason: 'no_transcript_yet',
          id: convId,
          sessions: sessionOptions,
          fleet: null,
          session: null,
        },
        headers: { 'Cache-Control': 'no-cache' },
      };
    }

    const rev = `${overview.rev}|${fleetSummary?.agents || 0}:${fleetSummary?.running || 0}|${sessions.length}:${sessions[0]?.id || ''}:${sessions[0]?.lastMs || 0}`;
    if (!force && q.rev && q.rev === rev) {
      return {
        status: 200,
        body: { unchanged: true, rev },
        headers: { 'Cache-Control': 'no-cache' },
      };
    }

    return {
      status: 200,
      body: {
        empty: false,
        rev,
        sessions: sessionOptions,
        fleet: fleetSummary,
        session: overview,
      },
      headers: { 'Cache-Control': 'no-cache' },
    };
  }

  async function handleFleet(rawQuery) {
    const q = normalizeQuery(rawQuery);
    const force = q.force === '1' || q.force === 'true';
    if (force) {
      await projectionStore.refresh(true);
    }
    const sessions = await projectionStore.listSessions();
    const convId = (q.id || '').trim();
    const sessionOptions = mapSessionOptions(sessions, convId);
    if (!convId) {
      return {
        status: 200,
        body: {
          empty: true,
          reason: 'missing_conversation_id',
          sessions: sessionOptions,
          agents: [],
          edges: [],
          tasks: [],
          timeline: [],
          summary: null,
        },
        headers: { 'Cache-Control': 'no-cache' },
      };
    }
    const data = await fleetStore.getFleet(convId);
    if (!data) {
      return {
        status: 200,
        body: {
          empty: true,
          reason: 'no_transcript_yet',
          id: convId,
          sessions: sessionOptions,
          agents: [],
          edges: [],
          tasks: [],
          timeline: [],
          summary: null,
        },
        headers: { 'Cache-Control': 'no-cache' },
      };
    }
    return {
      status: 200,
      body: {
        empty: false,
        sessions: sessionOptions,
        ...data,
      },
      headers: { 'Cache-Control': 'no-cache' },
    };
  }

  async function handleStep(rawQuery) {
    const q = normalizeQuery(rawQuery);
    const force = q.force === '1' || q.force === 'true';
    const convId = (q.id || '').trim();
    if (!convId) {
      return {
        status: 200,
        body: { empty: true, reason: 'missing_conversation_id', categories: [], dna: { ribbon: [], list: [], totalTokens: 0 } },
        headers: { 'Cache-Control': 'no-cache' },
      };
    }
    const sessions = await projectionStore.listSessionsFast();
    const meta = sessions.find(s => s.id === convId) || null;
    const seq = q.step !== undefined && q.step !== '' ? Number(q.step) : -1;
    const baseline = q.baseline === 'prev_step' ? 'prev_step' : 'prev_turn';
    const itemId = (q.itemId || '').trim();
    const searchQ = (q.q || '').trim();
    const ifRev = (q.rev || '').trim();
    const data = await detailStore.getStepBrowser(convId, meta, Number.isFinite(seq) ? seq : -1, baseline, {
      force,
      itemId,
      q: searchQ,
    });
    if (!data) {
      return {
        status: 200,
        body: { empty: true, reason: 'no_transcript_yet', id: convId, categories: [], dna: { ribbon: [], list: [], totalTokens: 0 } },
        headers: { 'Cache-Control': 'no-cache' },
      };
    }
    if (itemId) {
      return { status: 200, body: data, headers: { 'Cache-Control': 'no-cache' } };
    }
    if (!force && !searchQ && ifRev && data.rev && ifRev === data.rev) {
      return {
        status: 200,
        body: { unchanged: true, rev: data.rev },
        headers: { 'Cache-Control': 'no-cache' },
      };
    }
    return { status: 200, body: data, headers: { 'Cache-Control': 'no-cache' } };
  }

  function handleAttachment(rawQuery) {
    const q = normalizeQuery(rawQuery);
    const convId = q.id || '';
    const relPath = q.path || '';
    if (!convId || !relPath || /[/\\]\.\.[/\\]/.test(relPath)) {
      return { status: 400, contentType: 'text/plain; charset=utf-8', body: 'Invalid attachment parameters' };
    }
    const brainDir = resolveBrainDir();
    const convDir = join(brainDir, convId);
    const target = resolve(convDir, relPath);
    if (!isPathInside(convDir, target) || !existsSync(target)) {
      return { status: 404, contentType: 'text/plain; charset=utf-8', body: 'Attachment not found' };
    }
    const ext = extname(target).toLowerCase();
    const mime = MIME_BY_EXT[ext] || 'application/octet-stream';
    if (!mime.startsWith('image/')) {
      return { status: 403, contentType: 'text/plain; charset=utf-8', body: 'Only image previews are served' };
    }
    return {
      status: 200,
      contentType: mime,
      body: readFileSync(target),
      headers: { 'Cache-Control': 'private, max-age=300' },
    };
  }

  function handleGetPrefs() {
    return { status: 200, body: loadPrefs() };
  }

  function handleSavePrefs(payload) {
    const saved = savePrefs(payload);
    void nativeHudHost.syncPrefs(saved).catch(() => {});
    return { status: 200, body: saved };
  }

  async function handleHud(rawQuery) {
    const q = normalizeQuery(rawQuery);
    const force = q.force === '1' || q.force === 'true';
    const convId = (q.id || '').trim();
    const snap = await buildHudSnapshot({
      conversationId: convId,
      projectionStore,
      detailStore,
      prefs: loadPrefs(),
      force,
    });
    if (!force && q.rev && q.rev === snap.rev) {
      return {
        status: 200,
        body: { unchanged: true, rev: snap.rev },
        headers: { 'Cache-Control': 'no-cache' },
      };
    }
    return {
      status: 200,
      body: snap,
      headers: { 'Cache-Control': 'no-cache' },
    };
  }

  function handleNativeHudStatus() {
    return {
      status: 200,
      body: nativeHudHost.getStatus(),
      headers: { 'Cache-Control': 'no-store' },
    };
  }

  async function handleNativeHudReconnect() {
    const status = await nativeHudHost.reconnect();
    return {
      status: 200,
      body: status,
      headers: { 'Cache-Control': 'no-store' },
    };
  }

  function handleUpdateStatus() {
    return { status: 200, body: updater.getStatus() };
  }

  async function handleUpdateCheck(payload) {
    const force = payload?.force === true || payload?.force === 1 || payload?.force === '1';
    try {
      const info = await updater.checkForUpdate({ force });
      return { status: 200, body: info };
    } catch (error) {
      return {
        status: 200,
        body: {
          ...updater.getStatus(),
          status: 'error',
          error: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  async function handleUpdateApply() {
    try {
      const result = await updater.applyUpdate();
      return { status: 200, body: result };
    } catch (error) {
      return {
        status: 400,
        body: { ok: false, error: error instanceof Error ? error.message : String(error) },
      };
    }
  }

  function scheduleAutoUpdateCheck(delayMs = 6000) {
    if (loadPrefs().autoCheckUpdates === false) return;
    const timer = setTimeout(() => {
      void updater.checkForUpdate({ force: false }).catch(() => {});
    }, Math.max(0, Number(delayMs) || 0));
    if (typeof timer.unref === 'function') timer.unref();
  }

  return {
    renderHtml,
    serveStaticAsset,
    handleHealth,
    handleInsights,
    handleSession,
    handleFleet,
    handleStep,
    handleAttachment,
    handleGetPrefs,
    handleSavePrefs,
    handleUpdateStatus,
    handleUpdateCheck,
    handleUpdateApply,
    handleHud,
    handleNativeHudStatus,
    handleNativeHudReconnect,
    startNativeHud: () => nativeHudHost.start(),
    stopNativeHud: () => nativeHudHost.stop(),
    nativeHudHost,
    scheduleAutoUpdateCheck,
  };
}

/**
 * Standalone loopback HTTP server for local browser preview and automated tests.
 */
export async function startStandaloneServer(router, { port = 17846, host = '127.0.0.1' } = {}) {
  const server = createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${host}:${port}`);
      const pathname = urlObj.pathname;
      const query = Object.fromEntries(urlObj.searchParams.entries());

      if (pathname === '/' || pathname === '/aux') {
        const out = router.renderHtml('aux');
        res.writeHead(out.status, { 'Content-Type': out.contentType, ...(out.headers || {}) });
        res.end(out.body);
        return;
      }

      if (pathname === '/preload.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end('/* standalone noop preload */');
        return;
      }

      if (pathname === '/full') {
        const out = router.renderHtml('sidebar');
        res.writeHead(out.status, { 'Content-Type': out.contentType, ...(out.headers || {}) });
        res.end(out.body);
        return;
      }

      if (STATIC_WEB_PATHS.includes(pathname)) {
        const out = router.serveStaticAsset(pathname);
        res.writeHead(out.status, { 'Content-Type': out.contentType, ...(out.headers || {}) });
        res.end(out.body);
        return;
      }

      if (pathname === '/api/health') {
        const out = await router.handleHealth();
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out.body));
        return;
      }

      if (pathname === '/api/insights') {
        const out = await router.handleInsights(query);
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', ...(out.headers || {}) });
        res.end(JSON.stringify(out.body));
        return;
      }

      if (pathname === '/api/session') {
        const out = await router.handleSession(query);
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', ...(out.headers || {}) });
        res.end(JSON.stringify(out.body));
        return;
      }

      if (pathname === '/api/fleet') {
        const out = await router.handleFleet(query);
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', ...(out.headers || {}) });
        res.end(JSON.stringify(out.body));
        return;
      }

      if (pathname === '/api/step') {
        const out = await router.handleStep(query);
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', ...(out.headers || {}) });
        res.end(JSON.stringify(out.body));
        return;
      }

      if (pathname === '/api/attachment') {
        const out = router.handleAttachment(query);
        res.writeHead(out.status, { 'Content-Type': out.contentType, ...(out.headers || {}) });
        res.end(out.body);
        return;
      }

      if (pathname === '/api/prefs' && req.method === 'GET') {
        const out = router.handleGetPrefs();
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out.body));
        return;
      }

      if (pathname === '/api/prefs' && req.method === 'POST') {
        const chunks = [];
        let total = 0;
        for await (const chunk of req) {
          total += chunk.length;
          if (total > 64 * 1024) {
            res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Payload too large' }));
            return;
          }
          chunks.push(chunk);
        }
        let body = {};
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        } catch {
          body = {};
        }
        const out = router.handleSavePrefs(body);
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out.body));
        return;
      }

      if (pathname === '/api/hud' && req.method === 'GET') {
        const out = await router.handleHud(query);
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', ...(out.headers || {}) });
        res.end(JSON.stringify(out.body));
        return;
      }

      if (pathname === '/api/native-hud/status' && req.method === 'GET') {
        const out = router.handleNativeHudStatus();
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', ...(out.headers || {}) });
        res.end(JSON.stringify(out.body));
        return;
      }

      if (pathname === '/api/native-hud/reconnect' && req.method === 'POST') {
        const out = await router.handleNativeHudReconnect();
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', ...(out.headers || {}) });
        res.end(JSON.stringify(out.body));
        return;
      }

      if (pathname === '/api/update/status' && req.method === 'GET') {
        const out = router.handleUpdateStatus();
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(out.body));
        return;
      }

      if ((pathname === '/api/update/check' || pathname === '/api/update/apply') && req.method === 'POST') {
        const chunks = [];
        let total = 0;
        for await (const chunk of req) {
          total += chunk.length;
          if (total > 64 * 1024) {
            res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Payload too large' }));
            return;
          }
          chunks.push(chunk);
        }
        let body = {};
        if (chunks.length) {
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          } catch {
            body = {};
          }
        }
        const out = pathname === '/api/update/check'
          ? await router.handleUpdateCheck(body)
          : await router.handleUpdateApply();
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(out.body));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not Found', path: pathname }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => resolveListen());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {
    url: `http://${host}:${actualPort}`,
    port: actualPort,
    close: () => new Promise(res => server.close(() => res())),
  };
}
