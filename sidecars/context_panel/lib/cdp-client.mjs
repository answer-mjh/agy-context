import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const EXCLUDED_PATH_PREFIXES = ['/swarm', '/devtools', '/sidecar'];

export function resolveDevToolsPortFile({
  env = process.env,
  platform = process.platform,
  home = homedir(),
} = {}) {
  const override = typeof env?.AGY_CONTEXT_CDP_PORT_FILE === 'string'
    ? env.AGY_CONTEXT_CDP_PORT_FILE.trim()
    : '';
  if (override) return override;

  if (platform === 'win32') {
    const appData = env?.APPDATA || join(home, 'AppData', 'Roaming');
    return join(appData, 'Antigravity', 'DevToolsActivePort');
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  }
  const xdgConfig = env?.XDG_CONFIG_HOME || join(home, '.config');
  return join(xdgConfig, 'Antigravity', 'DevToolsActivePort');
}

export function readDevToolsPort(portFile) {
  if (typeof portFile !== 'string' || !portFile.trim()) return null;
  if (!existsSync(portFile)) return null;
  try {
    const raw = readFileSync(portFile, 'utf8');
    const firstLine = (raw.split(/\r?\n/)[0] || '').trim();
    if (!/^\d+$/.test(firstLine)) return null;
    const port = Number(firstLine);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return port;
  } catch {
    return null;
  }
}

export function buildManualLaunchCommand({ platform = process.platform } = {}) {
  if (platform === 'win32') {
    return '"%LOCALAPPDATA%\\Programs\\Antigravity\\Antigravity.exe" --remote-debugging-port=0';
  }
  if (platform === 'darwin') {
    return 'open -a "Antigravity" --args --remote-debugging-port=0';
  }
  return 'antigravity --remote-debugging-port=0';
}

export function isAntigravityMainTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.type !== 'page') return false;
  if (typeof target.webSocketDebuggerUrl !== 'string' || !target.webSocketDebuggerUrl.startsWith('ws')) {
    return false;
  }
  if (typeof target.url !== 'string' || !target.url.trim()) return false;

  const title = typeof target.title === 'string' ? target.title.trim().toLowerCase() : '';
  if (title === 'agy-context') return false;

  let parsed;
  try {
    parsed = new URL(target.url);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return false;

  const ownSidecarPort = String(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || '').trim();
  if (ownSidecarPort && parsed.port === ownSidecarPort) return false;

  const pathname = (parsed.pathname || '/').toLowerCase();
  for (const prefix of EXCLUDED_PATH_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return false;
  }
  if (pathname === '/full' || pathname.startsWith('/full/')) return false;

  return true;
}

export async function discoverAntigravityTargets(port, {
  fetchImpl = globalThis.fetch,
  timeoutMs = 2000,
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid CDP port: ${port}`);
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is unavailable in this runtime');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(100, Number(timeoutMs) || 2000));
  timer.unref?.();

  try {
    const res = await fetchImpl(`http://127.0.0.1:${port}/json/list`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res || !res.ok) {
      throw new Error(`CDP target discovery failed with HTTP ${res?.status ?? 'unknown'}`);
    }
    const list = await res.json();
    if (!Array.isArray(list)) return [];
    return list.filter(isAntigravityMainTarget);
  } finally {
    clearTimeout(timer);
  }
}

function attachWsListener(ws, event, handler) {
  if (typeof ws.addEventListener === 'function') {
    ws.addEventListener(event, handler);
  } else if (typeof ws.on === 'function') {
    ws.on(event, handler);
  }
}

export async function connectCdpTarget(wsUrl, {
  WebSocketImpl = globalThis.WebSocket,
  timeoutMs = 5000,
} = {}) {
  if (typeof wsUrl !== 'string' || !wsUrl.startsWith('ws')) {
    throw new Error(`Invalid CDP WebSocket URL: ${wsUrl}`);
  }
  if (typeof WebSocketImpl !== 'function') {
    throw new Error('WebSocket is unavailable in this runtime');
  }

  const ws = new WebSocketImpl(wsUrl);
  let nextId = 1;
  let open = false;
  let closed = false;
  const pending = new Map();
  const eventListeners = new Map();
  const closeListeners = new Set();

  function rejectAllPending(reason) {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(reason);
      pending.delete(id);
    }
  }

  function handleClose() {
    if (closed) return;
    closed = true;
    open = false;
    rejectAllPending(new Error('CDP connection closed'));
    for (const fn of closeListeners) {
      try {
        fn();
      } catch {
        // ignore listener errors
      }
    }
  }

  function handleMessage(evt) {
    const raw = evt && typeof evt === 'object' && 'data' in evt ? evt.data : evt;
    let text = '';
    if (typeof raw === 'string') {
      text = raw;
    } else if (raw instanceof ArrayBuffer) {
      text = Buffer.from(raw).toString('utf8');
    } else if (Buffer.isBuffer(raw)) {
      text = raw.toString('utf8');
    } else if (ArrayBuffer.isView(raw)) {
      text = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('utf8');
    }
    if (!text) return;

    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }

    if (typeof msg.id === 'number') {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        const errMsg = typeof msg.error === 'object' && msg.error.message
          ? msg.error.message
          : JSON.stringify(msg.error);
        entry.reject(new Error(`CDP ${entry.method} failed: ${errMsg}`));
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    if (typeof msg.method === 'string') {
      const listeners = eventListeners.get(msg.method);
      if (!listeners || listeners.size === 0) return;
      for (const fn of listeners) {
        try {
          fn(msg.params);
        } catch {
          // ignore listener errors
        }
      }
    }
  }

  await new Promise((resolveOpen, rejectOpen) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws.close?.(); } catch { /* ignore */ }
      rejectOpen(new Error(`CDP connect timed out after ${timeoutMs}ms`));
    }, Math.max(100, Number(timeoutMs) || 5000));
    timer.unref?.();

    attachWsListener(ws, 'open', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      open = true;
      resolveOpen();
    });

    attachWsListener(ws, 'error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const message = err?.message || err?.error?.message || 'CDP WebSocket error';
      rejectOpen(new Error(message));
    });

    attachWsListener(ws, 'close', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        rejectOpen(new Error('CDP WebSocket closed before opening'));
      }
      handleClose();
    });

    attachWsListener(ws, 'message', handleMessage);
  });

  function send(method, params = {}, callTimeoutMs = 5000) {
    if (!open || closed) {
      return Promise.reject(new Error('CDP connection is not open'));
    }
    const id = nextId++;
    return new Promise((resolveSend, rejectSend) => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        rejectSend(new Error(`CDP ${method} timed out after ${callTimeoutMs}ms`));
      }, Math.max(100, Number(callTimeoutMs) || 5000));
      timer.unref?.();

      pending.set(id, { method, resolve: resolveSend, reject: rejectSend, timer });
      try {
        ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        rejectSend(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  function onEvent(method, fn) {
    if (typeof method !== 'string' || typeof fn !== 'function') return () => {};
    let set = eventListeners.get(method);
    if (!set) {
      set = new Set();
      eventListeners.set(method, set);
    }
    set.add(fn);
    return () => {
      set.delete(fn);
      if (set.size === 0) eventListeners.delete(method);
    };
  }

  function onClose(fn) {
    if (typeof fn !== 'function') return () => {};
    closeListeners.add(fn);
    return () => {
      closeListeners.delete(fn);
    };
  }

  function close() {
    if (closed) return;
    try {
      ws.close?.();
    } catch {
      // ignore
    }
    handleClose();
  }

  function isOpen() {
    return open && !closed;
  }

  return {
    send,
    onEvent,
    onClose,
    close,
    isOpen,
  };
}