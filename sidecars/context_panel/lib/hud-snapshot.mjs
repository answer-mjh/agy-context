import { createHash } from 'node:crypto';
import { resolveGitBranch } from './git-branch.mjs';
import { getUserQuotaSummary, getUserStatus } from './ls-rpc.mjs';
import { resolveModelMeta } from './pricing.mjs';
import { buildQuotaOverview } from './quota-runway.mjs';

function mapWindowForHud(win) {
  if (!win) return null;
  return {
    remainingPct: win.remainingPct,
    usedPct: win.usedPct,
    resetAt: win.resetAt,
    timeToResetMs: win.timeToResetMs,
    runway: win.runway || null,
  };
}

function stripVolatileRunwayFields(runway) {
  if (!runway) return null;
  return {
    status: runway.status || '',
    burnRatePctPerHour: runway.burnRatePctPerHour ?? null,
    estExhaustMs: runway.estExhaustMs ?? null,
    recoveredRecently: Boolean(runway.recoveredRecently),
    sampleCount: runway.sampleCount ?? 0,
  };
}

function stripVolatileWindowFields(win) {
  if (!win) return null;
  return {
    remainingPct: win.remainingPct,
    usedPct: win.usedPct,
    resetAt: win.resetAt,
    runway: stripVolatileRunwayFields(win.runway),
  };
}

function computeSnapshotRev({ conversationId, hasSession, context, quota, speed, git }) {
  const stableQuota = quota
    ? {
        ...quota,
        pools: (quota.pools || []).map((p) => ({
          pool: p.pool,
          label: p.label,
          window5h: stripVolatileWindowFields(p.window5h),
          window7d: stripVolatileWindowFields(p.window7d),
          tightestWindow: p.tightestWindow || null,
        })),
      }
    : null;

  return createHash('sha256')
    .update(JSON.stringify({
      conversationId,
      hasSession,
      context,
      quota: stableQuota,
      speed,
      git,
    }))
    .digest('hex')
    .slice(0, 16);
}

export async function buildHudSnapshot({
  conversationId = '',
  projectionStore,
  detailStore,
  prefs = {},
  force = false,
  getQuotaSummary = getUserQuotaSummary,
  getStatus = getUserStatus,
  resolveBranch = resolveGitBranch,
} = {}) {
  const convId = typeof conversationId === 'string' ? conversationId.trim() : '';

  const [quotaSummary, userStatus] = await Promise.all([
    Promise.resolve()
      .then(() => getQuotaSummary({ force }))
      .catch(() => null),
    Promise.resolve()
      .then(() => getStatus({ force }))
      .catch(() => null),
  ]);

  const quotaOverview = buildQuotaOverview(
    quotaSummary,
    userStatus,
    projectionStore?.runwayTracker || null,
    { billingDay: prefs?.billingDay || 0 }
  );

  const pools = (quotaOverview?.pools || []).map((p) => ({
    pool: p.pool,
    label: p.label,
    window5h: mapWindowForHud(p.window5h),
    window7d: mapWindowForHud(p.window7d),
    tightestWindow: p.tightest?.effectiveWindow || null,
  }));

  const buildQuotaPayload = (activePool = 'gemini') => ({
    available: Boolean(quotaOverview?.available),
    source: quotaOverview?.source || 'unavailable',
    activePool,
    pools,
    account: quotaOverview?.account
      ? {
          totalCredits: quotaOverview.account.totalCredits ?? null,
          planName: quotaOverview.account.planName || '',
        }
      : null,
  });

  const emptyGit = { available: false, branch: '', detached: false, workspaceName: '' };

  if (!convId) {
    const quota = buildQuotaPayload('gemini');
    const rev = computeSnapshotRev({
      conversationId: '',
      hasSession: false,
      context: null,
      quota,
      speed: null,
      git: emptyGit,
    });
    return {
      conversationId: '',
      hasSession: false,
      reason: 'missing_conversation_id',
      context: null,
      quota,
      speed: null,
      git: emptyGit,
      rev,
      updatedAt: Date.now(),
    };
  }

  let sessions = [];
  if (projectionStore) {
    if (force) {
      await projectionStore.refresh(true);
      sessions = await projectionStore.listSessions();
    } else {
      sessions = await projectionStore.listSessionsFast();
    }
  }

  const meta = (sessions || []).find((s) => s.id === convId) || null;
  const overview = detailStore
    ? await detailStore.getOverview(convId, meta, -1, { force })
    : null;

  if (!overview) {
    const quota = buildQuotaPayload('gemini');
    const rev = computeSnapshotRev({
      conversationId: convId,
      hasSession: false,
      context: null,
      quota,
      speed: null,
      git: emptyGit,
    });
    return {
      conversationId: convId,
      hasSession: false,
      reason: 'no_transcript_yet',
      context: null,
      quota,
      speed: null,
      git: emptyGit,
      rev,
      updatedAt: Date.now(),
    };
  }

  const modelSpec = resolveModelMeta(overview.meta?.model);
  const activePool = modelSpec?.quotaPool === 'premium' ? 'premium' : 'gemini';
  const quota = buildQuotaPayload(activePool);

  const cc = overview.currentContext || {};
  const context = {
    usedTokens: cc.usedTokens || 0,
    compactionLimit: cc.contextWindow || 0,
    nativeLimit: cc.nativeContextWindow || 0,
    usagePct: cc.usagePct ?? 0,
    nativeUsagePct: cc.nativeUsagePct ?? 0,
    tokenSource: cc.tokenSource || 'unavailable',
    tokenSourceReason: cc.tokenSourceReason || 'no_data',
    compactedAfterLatestPlanner: Boolean(cc.compactedAfterLatestPlanner),
    composition: cc.composition || null,
  };

  const timing = overview.stats?.timing || {};
  const tokens = overview.stats?.tokens || {};
  const speed = {
    latestDecodeTps: timing.latestOutputTokensPerSec ?? null,
    avgDecodeTps: timing.outputTokensPerSec ?? 0,
    e2eTps: timing.endToEndTokensPerSec ?? 0,
    avgTtftMs: timing.avgTtftMs ?? 0,
    speedSource: timing.speedSource || 'estimated',
    cacheHitRate: tokens.plannerCacheHitRate ?? tokens.cacheHitRate ?? 0,
    cacheTtl: tokens.cacheTtl || null,
    modelLabel: overview.meta?.modelLabel || '',
    modelLabelZh: overview.meta?.modelLabelZh || '',
  };

  const workspacePath = overview.meta?.workspacePath || '';
  const workspaceName = overview.meta?.workspaceName || '';
  let git = { available: false, branch: '', detached: false, workspaceName };
  if (prefs?.nativeHudShowGit !== false && workspacePath) {
    const resolved = resolveBranch(workspacePath, { force });
    if (resolved && resolved.available) {
      git = {
        available: true,
        branch: resolved.branch || '',
        detached: Boolean(resolved.detached),
        workspaceName,
      };
    }
  }

  const rev = computeSnapshotRev({
    conversationId: convId,
    hasSession: true,
    context,
    quota,
    speed,
    git,
  });

  return {
    conversationId: convId,
    hasSession: true,
    context,
    quota,
    speed,
    git,
    rev,
    updatedAt: Date.now(),
  };
}