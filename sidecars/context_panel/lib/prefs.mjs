import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveDataDir } from './env.mjs';

export const DEFAULT_PREFS = Object.freeze({
  lang: 'zh',
  themeMode: 'auto',
  insightsRange: '30d',
  insightsSort: 'recent',
  timelineGranularity: 'step',
  timelineMode: 'total',
  browserBaseline: 'prev_turn',
  fleetTab: 'show',
  filesSort: 'ops',
  toolsSort: 'count',
  quotaWindow: 'tightest',
  quotaDirection: 'remaining',
  billingDay: 0,
  autoCheckUpdates: true,
  updateProxy: '',
  lastUpdateCheck: null,
  nativeHudEnabled: false,
  nativeHudShowContext: true,
  nativeHudShowQuota: true,
  nativeHudShowSpeed: true,
  nativeHudShowGit: true,
});

const ALLOWED_ENUMS = {
  lang: new Set(['zh', 'en']),
  themeMode: new Set(['auto', 'dark', 'light', 'hc']),
  insightsRange: new Set(['today', 'weekly_quota', '7d', '30d', 'all']),
  insightsSort: new Set(['recent', 'tokens', 'context', 'cost']),
  timelineGranularity: new Set(['step', 'turn']),
  timelineMode: new Set(['total', 'delta', 'overview']),
  browserBaseline: new Set(['prev_turn', 'prev_step']),
  fleetTab: new Set(['show', 'hide']),
  filesSort: new Set(['ops', 'changes', 'name']),
  toolsSort: new Set(['count', 'tokens', 'name']),
  quotaWindow: new Set(['tightest', '5h', '7d']),
  quotaDirection: new Set(['remaining', 'used']),
};

function getPrefsPath() {
  return join(resolveDataDir(), 'prefs.json');
}

function sanitizeLastUpdateCheck(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const pickString = (value, max = 500) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : '';
  const checkedAt = Number(raw.checkedAt);
  return {
    checkedAt: Number.isFinite(checkedAt) && checkedAt > 0 ? Math.floor(checkedAt) : 0,
    status: pickString(raw.status, 40),
    currentVersion: pickString(raw.currentVersion, 40),
    latestVersion: pickString(raw.latestVersion, 40),
    tagName: pickString(raw.tagName, 40),
    updateAvailable: raw.updateAvailable === true,
    installable: raw.installable === true,
    releaseUrl: pickString(raw.releaseUrl, 500),
    assetName: pickString(raw.assetName, 200),
    assetUrl: pickString(raw.assetUrl, 1000),
    checksumsUrl: pickString(raw.checksumsUrl, 1000),
    etag: pickString(raw.etag, 200),
    error: pickString(raw.error, 500),
  };
}

function sanitizeProxy(raw) {
  if (typeof raw !== 'string') return '';
  const value = raw.trim().slice(0, 300);
  if (!value) return '';
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

export function sanitizePrefs(raw) {
  const next = { ...DEFAULT_PREFS };
  if (!raw || typeof raw !== 'object') return next;
  for (const [key, allowed] of Object.entries(ALLOWED_ENUMS)) {
    if (typeof raw[key] === 'string' && allowed.has(raw[key])) {
      next[key] = raw[key];
    }
  }
  const rawDay = raw.billingDay;
  if (rawDay !== undefined && rawDay !== null && rawDay !== '') {
    const parsedDay = Number(rawDay);
    if (Number.isInteger(parsedDay) && parsedDay >= 0 && parsedDay <= 31) {
      next.billingDay = parsedDay;
    }
  }
  if (raw.autoCheckUpdates === false) next.autoCheckUpdates = false;
  next.updateProxy = sanitizeProxy(raw.updateProxy);
  next.lastUpdateCheck = sanitizeLastUpdateCheck(raw.lastUpdateCheck);
  if (raw.nativeHudEnabled === true) next.nativeHudEnabled = true;
  if (raw.nativeHudShowContext === false) next.nativeHudShowContext = false;
  if (raw.nativeHudShowQuota === false) next.nativeHudShowQuota = false;
  if (raw.nativeHudShowSpeed === false) next.nativeHudShowSpeed = false;
  if (raw.nativeHudShowGit === false) next.nativeHudShowGit = false;
  return next;
}

export function loadPrefs() {
  const filePath = getPrefsPath();
  if (!existsSync(filePath)) {
    return { ...DEFAULT_PREFS };
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    return sanitizePrefs(raw);
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(patch) {
  const current = loadPrefs();
  const merged = sanitizePrefs({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) });
  const filePath = getPrefsPath();
  const tmpPath = `${filePath}.tmp`;
  try {
    writeFileSync(tmpPath, JSON.stringify(merged, null, 2), 'utf8');
    renameSync(tmpPath, filePath);
  } catch {
    try {
      writeFileSync(filePath, JSON.stringify(merged, null, 2), 'utf8');
    } catch {
      // ignore if data dir is read-only
    }
  }
  return merged;
}
