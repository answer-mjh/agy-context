import {
  buildManualLaunchCommand,
  connectCdpTarget,
  discoverAntigravityTargets,
  readDevToolsPort,
  resolveDevToolsPortFile,
} from './cdp-client.mjs';

export const HUD_BINDING_NAME = '__agyContextHudSend';

function buildDefaultInjectedScript(version = '0.1.8') {
  return `(() => {
    try {
      if (globalThis.__agyContextHud && typeof globalThis.__agyContextHud.dispose === 'function') {
        globalThis.__agyContextHud.dispose();
      }
    } catch {}
    globalThis.__agyContextHud = {
      version: ${JSON.stringify(String(version || '0.1.8'))},
      ready: true,
      receive() {},
      updateConfig() {},
      dispose() {
        try { delete globalThis.__agyContextHud; } catch {}
      },
    };
  })();`;
}

function extractHudConfig(prefs) {
  const p = prefs && typeof prefs === 'object' ? prefs : {};
  return {
    lang: p.lang === 'en' ? 'en' : 'zh',
    themeMode: typeof p.themeMode === 'string' ? p.themeMode : 'auto',
    showContext: p.nativeHudShowContext !== false,
    showQuota: p.nativeHudShowQuota !== false,
    showSpeed: p.nativeHudShowSpeed !== false,
    showGit: p.nativeHudShowGit !== false,
  };
}

function toSafeJsJson(value) {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(/<\//g, '<\\/');
}

function configKey(cfg) {
  return JSON.stringify(cfg);
}

export function createNativeHudHost({
  version = '0.1.8',
  getHudSnapshot,
  getPrefs,
  savePrefs: _savePrefs,
  getInjectedScript,
  portFile,
  platform = process.platform,
  env = process.env,
  readPort = readDevToolsPort,
  discoverTargets = discoverAntigravityTargets,
  connectTarget = connectCdpTarget,
  pollIntervalMs = 4000,
} = {}) {
  const resolvedPortFile = portFile || resolveDevToolsPortFile({ env, platform });
  const manualLaunchCmd = buildManualLaunchCommand({ platform });
  const intervalMs = Math.max(250, Number(pollIntervalMs) || 4000);

  let started = false;
  let enabled = false;
  let status = 'disabled';
  let port = null;
  let lastError = '';
  let lastCheckedAt = 0;
  let pollTimer = null;
  let pollInFlight = null;
  let lastConfigKey = '';

  /** @type {Map<string, { target: { id: string, title: string, url: string }, client: any }>} */
  const attached = new Map();

  function currentPrefs() {
    try {
      return (typeof getPrefs === 'function' ? getPrefs() : null) || {};
    } catch {
      return {};
    }
  }

  function resolveSource() {
    if (typeof getInjectedScript === 'function') {
      const custom = getInjectedScript({ version, config: extractHudConfig(currentPrefs()) });
      if (typeof custom === 'string' && custom.trim()) return custom;
    }
    return buildDefaultInjectedScript(version);
  }

  function clearPollTimer() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function ensurePollTimer() {
    if (pollTimer || !started || !enabled) return;
    pollTimer = setInterval(() => {
      void pollOnce().catch(() => {});
    }, intervalMs);
    pollTimer.unref?.();
  }

  async function sendDisposeAndCloseAll() {
    const entries = [...attached.values()];
    attached.clear();
    await Promise.all(
      entries.map(async ({ client }) => {
        try {
          if (client.isOpen?.()) {
            await client.send('Runtime.evaluate', {
              expression: 'try { globalThis.__agyContextHud?.dispose?.(); } catch {}',
            });
          }
        } catch {
          // ignore dispose failures during disconnect
        } finally {
          try { client.close?.(); } catch { /* ignore */ }
        }
      })
    );
  }

  async function broadcastConfig(cfg) {
    const expr = `try { globalThis.__agyContextHud?.updateConfig?.(${toSafeJsJson(cfg)}); } catch {}`;
    const entries = [...attached.values()];
    await Promise.all(
      entries.map(async ({ client }) => {
        try {
          if (client.isOpen?.()) {
            await client.send('Runtime.evaluate', { expression: expr });
          }
        } catch {
          // ignore per-target broadcast errors
        }
      })
    );
  }

  async function handleBindingMessage(client, params) {
    if (!params || params.name !== HUD_BINDING_NAME) return;
    if (typeof params.payload !== 'string') return;

    let msg;
    try {
      msg = JSON.parse(params.payload);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    const requestId = msg.requestId ?? null;
    let reply = null;

    if (msg.type === 'ping') {
      reply = { requestId, ok: true, ts: Date.now() };
    } else if (msg.type === 'getConfig') {
      reply = { requestId, config: extractHudConfig(currentPrefs()) };
    } else if (msg.type === 'openPanel') {
      reply = {
        requestId,
        ok: true,
        panelUri: 'sidecar://agy-context/panel/',
      };
    } else if (msg.type === 'requestSnapshot' || msg.type === 'refreshQuota') {
      try {
        const force = msg.type === 'refreshQuota' ? true : Boolean(msg.force);
        const snap = typeof getHudSnapshot === 'function'
          ? await getHudSnapshot({
              conversationId: typeof msg.conversationId === 'string' ? msg.conversationId : '',
              force,
            })
          : null;
        if (!force && msg.rev && snap?.rev && msg.rev === snap.rev) {
          reply = { requestId, unchanged: true, rev: snap.rev };
        } else {
          reply = { requestId, unchanged: false, snapshot: snap };
        }
      } catch (err) {
        reply = {
          requestId,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    if (!reply || !client.isOpen?.()) return;
    try {
      await client.send('Runtime.evaluate', {
        expression: `try { globalThis.__agyContextHud?.receive?.(${toSafeJsJson(reply)}); } catch {}`,
      });
    } catch {
      // ignore send failure if target closed mid-flight
    }
  }

  async function attachTarget(target) {
    const client = await connectTarget(target.webSocketDebuggerUrl);
    const targetId = String(target.id || target.webSocketDebuggerUrl);
    const meta = {
      id: targetId,
      title: typeof target.title === 'string' ? target.title : '',
      url: typeof target.url === 'string' ? target.url : '',
    };

    try {
      await client.send('Runtime.enable');
      await client.send('Runtime.addBinding', { name: HUD_BINDING_NAME });
      client.onEvent('Runtime.bindingCalled', (params) => {
        void handleBindingMessage(client, params);
      });
      client.onClose(() => {
        const cur = attached.get(targetId);
        if (cur && cur.client === client) {
          attached.delete(targetId);
          if (enabled && attached.size === 0 && status === 'connected') {
            status = 'connecting';
          }
        }
      });

      const source = resolveSource();
      await client.send('Page.addScriptToEvaluateOnNewDocument', { source }).catch(() => {});
      await client.send('Runtime.evaluate', { expression: source });

      const cfg = extractHudConfig(currentPrefs());
      lastConfigKey = configKey(cfg);
      await client.send('Runtime.evaluate', {
        expression: `try { globalThis.__agyContextHud?.updateConfig?.(${toSafeJsJson(cfg)}); } catch {}`,
      }).catch(() => {});

      attached.set(targetId, { target: meta, client });
    } catch (err) {
      try { client.close?.(); } catch { /* ignore */ }
      throw err;
    }
  }

  async function doPollOnce() {
    if (!enabled) {
      status = 'disabled';
      return getStatus();
    }

    lastCheckedAt = Date.now();
    let detectedPort = null;
    try {
      detectedPort = readPort(resolvedPortFile);
    } catch {
      detectedPort = null;
    }

    if (!detectedPort) {
      if (attached.size > 0) {
        await sendDisposeAndCloseAll();
      }
      port = null;
      status = 'port_missing';
      lastError = '';
      return getStatus();
    }

    port = detectedPort;
    if (attached.size === 0) {
      status = 'connecting';
    }

    let targets = [];
    try {
      const discovered = await discoverTargets(detectedPort);
      targets = Array.isArray(discovered) ? discovered : [];
    } catch (err) {
      status = 'error';
      lastError = err instanceof Error ? err.message : String(err);
      return getStatus();
    }

    const activeIds = new Set(targets.map((t) => String(t.id || t.webSocketDebuggerUrl)));
    const probeExpression = `Boolean(globalThis.__agyContextHud && globalThis.__agyContextHud.ready && globalThis.__agyContextHud.version === ${JSON.stringify(String(version || '0.1.8'))})`;
    for (const [id, entry] of [...attached.entries()]) {
      if (!activeIds.has(id) || !entry.client.isOpen?.()) {
        attached.delete(id);
        try { entry.client.close?.(); } catch { /* ignore */ }
        continue;
      }
      try {
        const probeRes = await entry.client.send(
          'Runtime.evaluate',
          { expression: probeExpression, returnByValue: true },
          1500
        );
        if (probeRes?.result?.value === false) {
          attached.delete(id);
          try { entry.client.close?.(); } catch { /* ignore */ }
        }
      } catch {
        attached.delete(id);
        try { entry.client.close?.(); } catch { /* ignore */ }
      }
    }

    let attachError = '';
    for (const target of targets) {
      if (!enabled) break;
      const targetId = String(target.id || target.webSocketDebuggerUrl);
      if (attached.has(targetId)) continue;
      try {
        await attachTarget(target);
      } catch (err) {
        attachError = err instanceof Error ? err.message : String(err);
      }
    }

    if (!enabled) {
      await sendDisposeAndCloseAll();
      status = 'disabled';
      return getStatus();
    }

    if (attached.size > 0) {
      status = 'connected';
      lastError = '';
    } else if (attachError) {
      status = 'error';
      lastError = attachError;
    } else {
      status = 'connecting';
      lastError = '';
    }

    return getStatus();
  }

  function pollOnce() {
    if (pollInFlight) return pollInFlight;
    pollInFlight = doPollOnce().finally(() => {
      pollInFlight = null;
    });
    return pollInFlight;
  }

  function start() {
    started = true;
    const prefs = currentPrefs();
    enabled = prefs.nativeHudEnabled === true;
    lastConfigKey = configKey(extractHudConfig(prefs));
    if (!enabled) {
      status = 'disabled';
      return;
    }
    ensurePollTimer();
    void pollOnce().catch(() => {});
  }

  async function syncPrefs(nextPrefs) {
    const prefs = nextPrefs && typeof nextPrefs === 'object' ? nextPrefs : currentPrefs();
    const wasEnabled = enabled;
    const nextEnabled = prefs.nativeHudEnabled === true;
    const nextConfig = extractHudConfig(prefs);
    const nextKey = configKey(nextConfig);

    enabled = nextEnabled;

    if (!nextEnabled) {
      clearPollTimer();
      await sendDisposeAndCloseAll();
      status = 'disabled';
      port = null;
      lastError = '';
      lastConfigKey = nextKey;
      return getStatus();
    }

    if (!wasEnabled) {
      lastConfigKey = nextKey;
      if (started) {
        ensurePollTimer();
        await pollOnce();
      }
      return getStatus();
    }

    if (nextKey !== lastConfigKey) {
      lastConfigKey = nextKey;
      if (attached.size > 0) {
        await broadcastConfig(nextConfig);
      }
    }

    return getStatus();
  }

  async function reconnect() {
    lastError = '';
    const prefs = currentPrefs();
    enabled = prefs.nativeHudEnabled === true;
    if (!enabled || !started) {
      status = 'disabled';
      return getStatus();
    }
    ensurePollTimer();
    return pollOnce();
  }

  async function stop() {
    started = false;
    enabled = false;
    clearPollTimer();
    await sendDisposeAndCloseAll();
    status = 'disabled';
    port = null;
    lastError = '';
  }

  function getStatus() {
    return {
      enabled,
      status,
      portFile: resolvedPortFile,
      port,
      attachedCount: attached.size,
      targets: [...attached.values()].map(({ target }) => ({
        id: target.id,
        title: target.title,
        url: target.url,
      })),
      lastError,
      lastCheckedAt,
      manualLaunchCmd,
    };
  }

  return {
    start,
    stop,
    syncPrefs,
    pollOnce,
    reconnect,
    getStatus,
  };
}