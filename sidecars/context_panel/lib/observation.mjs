import { estimateStepCost, resolveModelMeta } from './pricing.mjs';

/**
 * Resolve canonical token counts and estimated cost for a PLANNER_RESPONSE or
 * CHECKPOINT step, preferring official language-server usage when present.
 */
export function resolveStepBilling(step, officialCall = null, fallbackModel = '') {
  const inputTokens = Math.max(0, Number(officialCall ? officialCall.inputTokens : step?.inputTokens) || 0);
  const cacheReadTokens = Math.max(0, Number(officialCall ? officialCall.cacheReadTokens : step?.cacheReadTokens) || 0);
  const cacheCreationTokens = Math.max(
    0,
    Number(officialCall ? officialCall.cacheCreationTokens : step?.cacheCreationTokens) || 0
  );
  const outputTokens = Math.max(0, Number(officialCall ? officialCall.outputTokens : step?.outputTokens) || 0);
  const isCheckpoint = step?.type === 'CHECKPOINT';
  const modelRaw = isCheckpoint
    ? (officialCall?.model || officialCall?.responseModel || step?.model || fallbackModel || '')
    : (step?.model || officialCall?.model || officialCall?.responseModel || fallbackModel || '');
  const costModel = modelRaw || officialCall?.responseModel || '';
  const meta = resolveModelMeta(modelRaw, { at: step?.createdAt });
  const cost = estimateStepCost(costModel, inputTokens, cacheReadTokens, outputTokens, {
    at: step?.createdAt,
  }).cost;
  const totalPromptTokens = inputTokens + cacheReadTokens + cacheCreationTokens;
  const totalBillableTokens = totalPromptTokens + outputTokens;

  return {
    modelRaw,
    meta,
    inputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    outputTokens,
    totalPromptTokens,
    totalBillableTokens,
    cost,
  };
}

/**
 * Build a unified, immutable context-window observation shared across
 * Insights cards, session Overview, and Current Context gauges.
 */
export function buildContextObservation({
  subjectId = '',
  rev = '',
  basis = 'compaction',
  compactionLimit = 0,
  nativeLimit = 0,
  usedTokens = 0,
  official = null,
  compactedAfterLatestPlanner = false,
  measuredAt = 0,
} = {}) {
  const cleanCompactionLimit = Math.max(0, Number(compactionLimit) || 0);
  const cleanNativeLimit = Math.max(cleanCompactionLimit, Number(nativeLimit) || 0);
  const cleanUsed = Math.max(0, Math.round(Number(usedTokens) || 0));

  let tokenSource = 'unavailable';
  let tokenSourceReason = 'no_data';

  if (compactedAfterLatestPlanner) {
    if (cleanUsed > 0) {
      tokenSource = 'estimated';
      tokenSourceReason = 'post_compaction_estimate';
    }
  } else if (official?.hasBreakdown && (Number(official.usedTokens) || 0) > 0) {
    tokenSource = 'measured';
    tokenSourceReason = 'official_breakdown';
  } else if ((Number(official?.usage?.totalBillableTokens) || Number(official?.usage?.totalPromptTokens) || 0) > 0) {
    tokenSource = 'measured';
    tokenSourceReason = 'official_usage';
  } else if (cleanUsed > 0) {
    tokenSource = 'estimated';
    tokenSourceReason = 'transcript_estimate';
  }

  const usagePct = cleanCompactionLimit > 0 ? Math.max(0, (cleanUsed / cleanCompactionLimit) * 100) : 0;
  const nativeUsagePct = cleanNativeLimit > 0 ? Math.max(0, (cleanUsed / cleanNativeLimit) * 100) : 0;

  return Object.freeze({
    subjectId: String(subjectId || ''),
    rev: String(rev || ''),
    basis: basis === 'native' ? 'native' : 'compaction',
    compactionLimit: cleanCompactionLimit,
    nativeLimit: cleanNativeLimit,
    usedTokens: cleanUsed,
    usagePct,
    nativeUsagePct,
    tokenSource,
    tokenSourceReason,
    compactedAfterLatestPlanner: Boolean(compactedAfterLatestPlanner),
    measuredAt: Number(measuredAt) || 0,
  });
}

export const CACHE_TTL_WARN_SEC = 180;
export const CACHE_TTL_EXPIRE_SEC = 300;

/**
 * Annotate planner snapshots in place with same-model idle gaps, 5m TTL status,
 * and deterministic cache miss root causes, returning session-level summary telemetry.
 */
export function annotateCacheDiagnostics(plannerSnapshots = []) {
  const lastCallMsByModel = new Map();
  let prevModelKey = '';
  let prevEpoch = 0;
  const missSummary = {
    first_turn: 0,
    compaction: 0,
    model_switch: 0,
    ttl_expired: 0,
    ttl_warning: 0,
    other: 0,
  };

  for (const snap of plannerSnapshots) {
    const modelKey = String(snap.canonicalModelKey || snap.actualModel || snap.model || 'unknown');
    const callMs = Date.parse(snap.createdAt) || 0;
    const prevSameModelMs = lastCallMsByModel.get(modelKey) || 0;
    const idleGapSec = callMs > 0 && prevSameModelMs > 0 && callMs >= prevSameModelMs
      ? Math.round((callMs - prevSameModelMs) / 1000)
      : null;
    const cacheTtlStatus = idleGapSec === null
      ? 'first'
      : idleGapSec >= CACHE_TTL_EXPIRE_SEC
        ? 'expired'
        : idleGapSec >= CACHE_TTL_WARN_SEC
          ? 'warning'
          : 'fresh';

    const hasPrompt = (snap.actual?.totalPromptTokens || 0) > 0;
    const cacheStart = snap.actual?.cacheStart || 'unknown';
    const isMiss = hasPrompt && (cacheStart === 'cold' || cacheStart === 'partial' || Boolean(snap.isColdCacheSwitch));
    const snapEpoch = Number.isInteger(snap.historyEpoch) ? snap.historyEpoch : prevEpoch;

    let cacheMissReason = '';
    if (isMiss) {
      if (snap.seq === 0) {
        cacheMissReason = 'first_turn';
      } else if (snapEpoch > prevEpoch || Boolean(snap.isCompactionDrop)) {
        cacheMissReason = 'compaction';
      } else if (
        Boolean(snap.isColdCacheSwitch) ||
        Boolean(snap.isRoleSwitch) ||
        (prevModelKey && prevModelKey !== modelKey)
      ) {
        cacheMissReason = 'model_switch';
      } else if (idleGapSec !== null && idleGapSec >= CACHE_TTL_EXPIRE_SEC) {
        cacheMissReason = 'ttl_expired';
      } else if (idleGapSec !== null && idleGapSec >= CACHE_TTL_WARN_SEC) {
        cacheMissReason = 'ttl_warning';
      } else {
        cacheMissReason = 'other';
      }
    }

    snap.idleGapSec = idleGapSec;
    snap.cacheTtlStatus = cacheTtlStatus;
    snap.cacheMissReason = cacheMissReason;

    if (cacheMissReason && missSummary[cacheMissReason] !== undefined) {
      missSummary[cacheMissReason]++;
    }
    if (callMs > 0) {
      lastCallMsByModel.set(modelKey, callMs);
    }
    prevModelKey = modelKey;
    prevEpoch = snapEpoch;
  }

  const latest = plannerSnapshots[plannerSnapshots.length - 1] || null;
  const latestMs = latest ? (Date.parse(latest.createdAt) || 0) : 0;

  return {
    lastCallAt: latest?.createdAt || '',
    lastCallMs: latestMs,
    modelKey: latest ? String(latest.canonicalModelKey || latest.actualModel || latest.model || '') : '',
    modelLabel: latest?.modelLabel || '',
    modelLabelZh: latest?.modelLabelZh || '',
    warnSec: CACHE_TTL_WARN_SEC,
    expireSec: CACHE_TTL_EXPIRE_SEC,
    missSummary,
  };
}
