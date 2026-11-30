/**
 * Dual-window quota view (5h / 7d / tightest), AI credits & plan parsing from
 * `GetUserStatus`, optional local billing-day renewal estimation, and
 * 45-minute rolling burn-rate / runway forecasting.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseStrictResetTimestamp } from './quota.mjs';

export const BURN_WINDOW_MS = 45 * 60 * 1000;
export const MIN_BURN_SPAN_MS = 60 * 1000;
export const RECOVERY_JUMP_FRACTION = 0.05;
export const RECOVERY_HIGH_THRESHOLD = 0.9;
export const RESET_ROLLOVER_TOLERANCE_MS = 60 * 1000;
export const RECOVERY_NOTICE_MS = 15 * 60 * 1000;
export const JITTER_EPSILON = 1e-4;
export const MAX_SAMPLES_PER_SERIES = 200;

const PERSIST_THROTTLE_MS = 30 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const LEGACY_CREDIT_TYPES = new Set(['PROMPT', 'FLOW', 'PROMPT_CREDITS', 'FLOW_CREDITS']);

function clampFraction(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function normalizeCreditType(rawType) {
  return String(rawType || '').trim().toUpperCase().replace(/^CREDIT_TYPE_/, '');
}

function parseCreditAmount(raw) {
  if (typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim())) {
    raw = Number(raw.trim());
  }
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
}

function creditDisplayLabel(normalizedType) {
  if (normalizedType === 'GOOGLE_ONE_AI' || normalizedType === 'GOOGLE_AI') {
    return { en: 'Google AI credits', zh: 'Google AI 积分' };
  }
  if (normalizedType === 'GOOGLE_AI_STUDIO') {
    return { en: 'Google AI Studio credits', zh: 'Google AI Studio 积分' };
  }
  const fallback = normalizedType ? normalizedType.replace(/_/g, ' ') : 'AI credits';
  return { en: fallback, zh: normalizedType ? fallback : 'AI 积分' };
}

/**
 * Parse `GetUserStatus` Connect-RPC payload into normalized plan/tier and AI credit balance.
 * Legacy PROMPT / FLOW credits are excluded to match official Antigravity AI credits accounting.
 */
export function parseUserStatus(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const payload =
    raw.response && typeof raw.response === 'object' && !Array.isArray(raw.response)
      ? raw.response
      : raw;
  const us = payload.userStatus;
  if (!us || typeof us !== 'object' || Array.isArray(us)) return null;

  const planInfo = us.planStatus?.planInfo || {};
  const userTier = us.userTier || {};
  const rawCredits = Array.isArray(userTier.availableCredits) ? userTier.availableCredits : [];

  const dedup = new Map();
  for (const item of rawCredits) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (typeof item.creditType !== 'string' || !item.creditType.trim()) continue;
    const creditType = normalizeCreditType(item.creditType);
    if (!creditType || LEGACY_CREDIT_TYPES.has(creditType)) continue;
    const creditAmount = parseCreditAmount(item.creditAmount);
    const minRaw = parseCreditAmount(item.minimumCreditAmountForUsage);
    const existing = dedup.get(creditType);
    if (existing) {
      if (existing.creditAmount !== creditAmount) {
        existing.creditAmount = null;
      }
      continue;
    }
    const labels = creditDisplayLabel(creditType);
    dedup.set(creditType, {
      creditType,
      labelEn: labels.en,
      labelZh: labels.zh,
      creditAmount,
      minimumCreditAmountForUsage: minRaw ?? 0,
    });
  }

  const credits = [...dedup.values()];
  let totalCredits = null;
  if (credits.length > 0 && credits.every(c => typeof c.creditAmount === 'number' && Number.isFinite(c.creditAmount))) {
    const sum = credits.reduce((acc, c) => acc + c.creditAmount, 0);
    totalCredits = Number.isInteger(sum) ? sum : Math.round(sum * 100) / 100;
  }

  return {
    planName: typeof planInfo.planName === 'string' ? planInfo.planName.trim() : '',
    teamsTier: typeof planInfo.teamsTier === 'string' ? planInfo.teamsTier.trim() : '',
    userTierName: typeof userTier.name === 'string' ? userTier.name.trim() : '',
    userTierId: typeof userTier.id === 'string' ? userTier.id.trim() : '',
    canBuyMoreCredits: Boolean(planInfo.canBuyMoreCredits),
    credits,
    totalCredits,
  };
}

function clampedLocalDate(year, monthIndex, billingDay) {
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  return new Date(year, monthIndex, Math.min(billingDay, daysInMonth), 0, 0, 0, 0);
}

/**
 * Estimate next monthly subscription/credits renewal locally from a configured billing day (1..31).
 */
export function computeBillingRenewal(billingDay, nowMs = Date.now()) {
  const day = Number(billingDay);
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  const now = new Date(nowMs);
  if (Number.isNaN(now.getTime())) return null;

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const thisMonth = clampedLocalDate(todayStart.getFullYear(), todayStart.getMonth(), day);
  const nextDate = thisMonth.getTime() >= todayStart.getTime()
    ? thisMonth
    : clampedLocalDate(todayStart.getFullYear(), todayStart.getMonth() + 1, day);

  const daysUntilRenewal = Math.max(0, Math.round((nextDate.getTime() - todayStart.getTime()) / DAY_MS));
  const pad = (n) => String(n).padStart(2, '0');
  const nextRenewalDate = `${nextDate.getFullYear()}-${pad(nextDate.getMonth() + 1)}-${pad(nextDate.getDate())}`;

  return {
    billingDay: day,
    daysUntilRenewal,
    nextRenewalDate,
  };
}

function toWindowDetail(bucket, runway, nowMs) {
  if (!bucket || bucket.remainingFraction == null) return null;
  const frac = clampFraction(bucket.remainingFraction);
  if (frac === null) return null;
  const remainingPct = Math.round(frac * 100);
  const usedPct = Math.max(0, 100 - remainingPct);
  const resetAt = typeof bucket.resetAt === 'number' && bucket.resetAt > 0 ? bucket.resetAt : null;
  const timeToResetMs = resetAt !== null ? Math.max(0, resetAt - nowMs) : null;
  return {
    remainingFraction: frac,
    remainingPct,
    usedPct,
    resetAt,
    resetTime: bucket.resetTime || null,
    timeToResetMs,
    runway: runway || null,
  };
}

/**
 * Select active window view (`tightest` | `5h` | `7d`) and direction (`remaining` | `used`)
 * for a normalized pool containing `window5h` and `window7d`.
 */
export function resolveQuotaWindowView(poolEntry, windowMode = 'tightest', directionMode = 'remaining', nowMs = Date.now()) {
  const requestedWindow = windowMode === '5h' || windowMode === '7d' ? windowMode : 'tightest';
  const dir = directionMode === 'used' ? 'used' : 'remaining';
  const w5 = poolEntry?.window5h || null;
  const w7 = poolEntry?.window7d || null;
  const f5 = clampFraction(w5?.remainingFraction);
  const f7 = clampFraction(w7?.remainingFraction);

  let effectiveWindow = null;
  let picked = null;
  let selectedByTightest = false;

  if (requestedWindow === '5h') {
    if (f5 !== null) {
      effectiveWindow = '5h';
      picked = w5;
    }
  } else if (requestedWindow === '7d') {
    if (f7 !== null) {
      effectiveWindow = '7d';
      picked = w7;
    }
  } else if (f5 !== null && f7 !== null) {
    selectedByTightest = true;
    if (f7 < f5) {
      effectiveWindow = '7d';
      picked = w7;
    } else {
      effectiveWindow = '5h';
      picked = w5;
    }
  } else if (f5 !== null) {
    effectiveWindow = '5h';
    picked = w5;
  } else if (f7 !== null) {
    effectiveWindow = '7d';
    picked = w7;
  }

  if (!picked) {
    return {
      requestedWindow,
      effectiveWindow: null,
      selectedByTightest: false,
      directionMode: dir,
      remainingFraction: null,
      remainingPct: null,
      usedPct: null,
      displayPct: null,
      resetAt: null,
      resetTime: null,
      timeToResetMs: null,
      runway: null,
    };
  }

  const frac = clampFraction(picked.remainingFraction);
  const remainingPct = Math.round(frac * 100);
  const usedPct = Math.max(0, 100 - remainingPct);
  const displayPct = dir === 'used' ? usedPct : remainingPct;
  const resetAt = typeof picked.resetAt === 'number' && picked.resetAt > 0 ? picked.resetAt : null;
  const timeToResetMs = resetAt !== null ? Math.max(0, resetAt - nowMs) : null;

  return {
    requestedWindow,
    effectiveWindow,
    selectedByTightest,
    directionMode: dir,
    remainingFraction: frac,
    remainingPct,
    usedPct,
    displayPct,
    resetAt,
    resetTime: picked.resetTime || null,
    timeToResetMs,
    runway: picked.runway || null,
  };
}

/**
 * Rolling 45-minute burn-rate and quota runway estimator per `${pool}:${window}` series.
 */
export class QuotaRunwayTracker {
  constructor(options = {}) {
    this.windowMs = Number(options.windowMs) > 0 ? Number(options.windowMs) : BURN_WINDOW_MS;
    this.minSpanMs = Number(options.minSpanMs) >= 0 ? Number(options.minSpanMs) : MIN_BURN_SPAN_MS;
    this.persistPath = typeof options.persistPath === 'string' && options.persistPath.trim()
      ? options.persistPath.trim()
      : null;
    this.series = new Map();
    this.lastPersistMs = 0;
    this._loadFromDisk();
  }

  _loadFromDisk() {
    if (!this.persistPath || !existsSync(this.persistPath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.persistPath, 'utf8'));
      if (!raw || typeof raw !== 'object' || !raw.series || typeof raw.series !== 'object') return;
      const now = Date.now();
      const cutoff = now - this.windowMs * 2;
      for (const [key, item] of Object.entries(raw.series)) {
        if (!item || typeof item !== 'object' || !Array.isArray(item.samples)) continue;
        const samples = item.samples
          .filter(s => s && Number.isFinite(s.timestampMs) && Number.isFinite(s.remainingFraction) && s.timestampMs >= cutoff)
          .slice(-MAX_SAMPLES_PER_SERIES);
        if (samples.length === 0) continue;
        this.series.set(key, {
          seriesKey: key,
          samples,
          lastObservedAtMs: Number.isFinite(item.lastObservedAtMs) ? item.lastObservedAtMs : samples[samples.length - 1].timestampMs,
          lastResetAt: Number.isFinite(item.lastResetAt) ? item.lastResetAt : null,
          recoveredAtMs: Number.isFinite(item.recoveredAtMs) ? item.recoveredAtMs : null,
        });
      }
    } catch {
      // Ignore corrupt cache file and start fresh.
    }
  }

  _saveToDisk(force = false) {
    if (!this.persistPath) return;
    const now = Date.now();
    if (!force && now - this.lastPersistMs < PERSIST_THROTTLE_MS) return;
    this.lastPersistMs = now;
    try {
      mkdirSync(dirname(this.persistPath), { recursive: true });
      const payload = { version: 1, savedAt: now, series: Object.fromEntries(this.series.entries()) };
      const tmp = `${this.persistPath}.tmp`;
      writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      renameSync(tmp, this.persistPath);
    } catch {
      // Ignore non-fatal persistence errors.
    }
  }

  _prune(entry, nowMs) {
    const cutoff = nowMs - this.windowMs;
    const kept = entry.samples.filter(s => s.timestampMs >= cutoff);
    if (kept.length === 0 && entry.samples.length > 0) {
      // Keep last sample if still recently observed so stationary span can be tracked.
      entry.samples = [entry.samples[entry.samples.length - 1]];
    } else {
      entry.samples = kept;
    }
    if (entry.samples.length > MAX_SAMPLES_PER_SERIES) {
      entry.samples = entry.samples.slice(-MAX_SAMPLES_PER_SERIES);
    }
  }

  record(seriesKey, remainingFraction, timestampMs = Date.now(), resetAt = null) {
    const key = typeof seriesKey === 'string' ? seriesKey.trim() : '';
    const frac = clampFraction(remainingFraction);
    if (!key || frac === null || !Number.isFinite(timestampMs) || timestampMs < 0) return;

    const ts = Math.round(timestampMs);
    const parsedResetAt = typeof resetAt === 'number' && Number.isFinite(resetAt) && resetAt > 0
      ? Math.round(resetAt)
      : (typeof resetAt === 'string' ? parseStrictResetTimestamp(resetAt) : null);
    const validResetAt = parsedResetAt && parsedResetAt > 0 ? parsedResetAt : null;

    const existing = this.series.get(key);
    if (!existing || existing.samples.length === 0) {
      this.series.set(key, {
        seriesKey: key,
        samples: [{ remainingFraction: frac, timestampMs: ts, resetAt: validResetAt }],
        lastObservedAtMs: ts,
        lastResetAt: validResetAt,
        recoveredAtMs: null,
      });
      this._saveToDisk();
      return;
    }

    const last = existing.samples[existing.samples.length - 1];
    if (ts < last.timestampMs || (existing.lastObservedAtMs !== null && ts < existing.lastObservedAtMs)) {
      return;
    }

    const prevReset = existing.lastResetAt;
    const resetRolled = Boolean(prevReset && validResetAt && validResetAt - prevReset > RESET_ROLLOVER_TOLERANCE_MS);
    const delta = frac - last.remainingFraction;
    const jumpedUp =
      delta >= RECOVERY_JUMP_FRACTION ||
      (last.remainingFraction < RECOVERY_HIGH_THRESHOLD && frac >= RECOVERY_HIGH_THRESHOLD && delta >= JITTER_EPSILON);

    if (resetRolled || jumpedUp) {
      const recovered = jumpedUp || (resetRolled && (delta > JITTER_EPSILON || frac >= RECOVERY_HIGH_THRESHOLD));
      existing.samples = [{ remainingFraction: frac, timestampMs: ts, resetAt: validResetAt }];
      existing.lastObservedAtMs = ts;
      existing.lastResetAt = validResetAt ?? existing.lastResetAt;
      existing.recoveredAtMs = recovered ? ts : null;
      this._saveToDisk();
      return;
    }

    if (validResetAt !== null) {
      existing.lastResetAt = validResetAt;
    }
    existing.lastObservedAtMs = ts;

    if (Math.abs(delta) >= JITTER_EPSILON) {
      const nextSample = {
        remainingFraction: frac,
        timestampMs: ts,
        resetAt: validResetAt ?? last.resetAt ?? null,
      };
      if (ts === last.timestampMs) {
        existing.samples[existing.samples.length - 1] = nextSample;
      } else {
        existing.samples.push(nextSample);
      }
    }

    this._prune(existing, ts);
    this._saveToDisk();
  }

  estimate(seriesKey, nowMs = Date.now()) {
    const key = typeof seriesKey === 'string' ? seriesKey.trim() : '';
    const empty = (status, extra = {}) => ({
      seriesKey: key,
      status,
      burnRatePctPerHour: null,
      estExhaustMs: null,
      timeToResetMs: null,
      recoveredRecently: false,
      sampleCount: 0,
      spanMs: 0,
      ...extra,
    });

    const entry = this.series.get(key);
    if (!entry || entry.samples.length === 0) {
      return empty('insufficient_data');
    }

    const last = entry.samples[entry.samples.length - 1];
    const evalMs = Number.isFinite(nowMs) ? Math.round(nowMs) : (entry.lastObservedAtMs ?? last.timestampMs);
    const obsMs = Math.max(last.timestampMs, entry.lastObservedAtMs ?? last.timestampMs);
    const resetAt = entry.lastResetAt ?? last.resetAt ?? null;
    const timeToResetMs = resetAt !== null && resetAt > 0 ? Math.max(0, resetAt - evalMs) : null;
    const recoveredRecently = Boolean(
      entry.recoveredAtMs && evalMs >= entry.recoveredAtMs && evalMs - entry.recoveredAtMs <= RECOVERY_NOTICE_MS
    );

    const winStart = evalMs - this.windowMs;
    const inWin = entry.samples.filter(s => s.timestampMs >= winStart && s.timestampMs <= evalMs);

    let burnRate = null;
    let spanMs = 0;

    if (inWin.length >= 2) {
      const first = inWin[0];
      const latest = inWin[inWin.length - 1];
      spanMs = Math.max(0, Math.max(obsMs, latest.timestampMs) - first.timestampMs);
      if (spanMs >= this.minSpanMs) {
        const dropPct = Math.max(0, (first.remainingFraction - latest.remainingFraction) * 100);
        burnRate = Math.round((dropPct / (spanMs / HOUR_MS)) * 10) / 10;
      }
    } else if (inWin.length === 1) {
      spanMs = Math.max(0, obsMs - inWin[0].timestampMs);
      if (spanMs >= this.minSpanMs) {
        burnRate = 0;
      }
    } else if (obsMs >= winStart && obsMs <= evalMs) {
      spanMs = Math.max(0, obsMs - last.timestampMs);
      if (spanMs >= this.minSpanMs) {
        burnRate = 0;
      }
    }

    if (last.remainingFraction <= 0) {
      return empty('exhausted', {
        burnRatePctPerHour: burnRate,
        estExhaustMs: 0,
        timeToResetMs,
        recoveredRecently,
        sampleCount: inWin.length,
        spanMs,
      });
    }

    if (burnRate === null) {
      return empty('insufficient_data', {
        timeToResetMs,
        recoveredRecently,
        sampleCount: inWin.length,
        spanMs,
      });
    }

    if (burnRate <= 0) {
      return empty('safe_until_reset', {
        burnRatePctPerHour: 0,
        estExhaustMs: null,
        timeToResetMs,
        recoveredRecently,
        sampleCount: inWin.length,
        spanMs,
      });
    }

    const estHours = (last.remainingFraction * 100) / burnRate;
    const estExhaustMs = Number.isFinite(estHours) && estHours >= 0 ? Math.round(estHours * HOUR_MS) : null;
    let status = 'insufficient_data';
    if (estExhaustMs !== null) {
      if (timeToResetMs !== null && timeToResetMs > 0 && estExhaustMs > timeToResetMs) {
        status = 'safe_until_reset';
      } else {
        status = 'at_risk';
      }
    }

    return empty(status, {
      burnRatePctPerHour: burnRate,
      estExhaustMs,
      timeToResetMs,
      recoveredRecently,
      sampleCount: inWin.length,
      spanMs,
    });
  }
}

function poolShortLabel(pool, fallbackName) {
  if (pool === 'gemini') return 'Gemini';
  if (pool === 'premium') return 'Claude / GPT';
  return fallbackName || 'Models';
}

/**
 * Combine `RetrieveUserQuotaSummary`, `GetUserStatus`, and `QuotaRunwayTracker`
 * into a compact UI-ready quota & credits overview for the Insights header.
 */
export function buildQuotaOverview(quotaSummary, userStatus, tracker, options = {}) {
  const nowMs = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const billingDay = Number(options.billingDay) || 0;
  const renewal = computeBillingRenewal(billingDay, nowMs);

  const poolMap = new Map();
  for (const group of quotaSummary?.groups || []) {
    const pool = group.pool || 'other';
    const prev = poolMap.get(pool) || {
      pool,
      label: poolShortLabel(pool, group.displayName),
      fiveHour: null,
      weekly: null,
    };
    if (group.fiveHour && !prev.fiveHour) prev.fiveHour = group.fiveHour;
    if (group.weekly && !prev.weekly) prev.weekly = group.weekly;
    poolMap.set(pool, prev);
  }

  const pools = [];
  for (const entry of poolMap.values()) {
    let runway5h = null;
    let runway7d = null;
    if (tracker) {
      if (entry.fiveHour && entry.fiveHour.remainingFraction != null) {
        tracker.record(`${entry.pool}:5h`, entry.fiveHour.remainingFraction, nowMs, entry.fiveHour.resetAt);
        runway5h = tracker.estimate(`${entry.pool}:5h`, nowMs);
      }
      if (entry.weekly && entry.weekly.remainingFraction != null) {
        tracker.record(`${entry.pool}:7d`, entry.weekly.remainingFraction, nowMs, entry.weekly.resetAt);
        runway7d = tracker.estimate(`${entry.pool}:7d`, nowMs);
      }
    }

    const window5h = toWindowDetail(entry.fiveHour, runway5h, nowMs);
    const window7d = toWindowDetail(entry.weekly, runway7d, nowMs);
    const tightest = resolveQuotaWindowView({ window5h, window7d }, 'tightest', 'remaining', nowMs);

    pools.push({
      pool: entry.pool,
      label: entry.label,
      window5h,
      window7d,
      tightest,
    });
  }

  const account = userStatus
    ? {
        ...userStatus,
        billingDay: renewal ? renewal.billingDay : 0,
        renewal,
      }
    : null;

  const available = pools.length > 0 || Boolean(account);
  return {
    available,
    source: available ? 'official' : 'unavailable',
    account,
    renewal,
    pools,
    updatedAt: nowMs,
  };
}
