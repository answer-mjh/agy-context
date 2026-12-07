import { createHash } from 'node:crypto';
import { resolveGitBranch } from './git-branch.mjs';
import { getUserQuotaSummary, getUserStatus } from './ls-rpc.mjs';
import { resolveModelMeta } from './pricing.mjs';
import { buildQuotaOverview } from './quota-runway.mjs';
import { readConversationMetaMap } from './sqlite-meta.mjs';

function toInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function round1(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : 0;
}

function isMcpToolName(name) {
  const lower = String(name || '').trim().toLowerCase();
  return lower.startsWith('mcp_') || lower === 'call_mcp_tool';
}

function isRulesSectionType(type) {
  return type === 'TOKEN_TYPE_RULES'
    || type === 'TOKEN_TYPE_USER_RULES'
    || type === 'TOKEN_TYPE_CUSTOM_INSTRUCTIONS'
    || type === 'TOKEN_TYPE_AGENTS_MD';
}

function isSystemBaseSectionType(type) {
  if (!type) return true;
  if (type === 'TOKEN_TYPE_MCP_TOOLS') return false;
  if (type === 'TOKEN_TYPE_SKILLS' || type === 'TOKEN_TYPE_SKILL') return false;
  if (type === 'TOKEN_TYPE_PLUGINS' || type === 'TOKEN_TYPE_SUBAGENTS') return false;
  if (isRulesSectionType(type)) return false;
  return true;
}

function buildContextBreakdown(cc) {
  const official = cc?.official;
  if (official?.hasBreakdown) {
    const fixed = official.fixed || {};
    const chat = official.chat || {};
    const sections = Array.isArray(official.sections) ? official.sections : [];
    const tools = Array.isArray(official.tools) ? official.tools : [];

    const pickSections = (predicate) => sections
      .filter((s) => s && toInt(s.tokens) > 0 && predicate(String(s.tokenType || '').trim().toUpperCase()))
      .sort((a, b) => toInt(b.tokens) - toInt(a.tokens))
      .slice(0, 6)
      .map((s) => ({
        label: String(s.title || 'section'),
        tokens: toInt(s.tokens),
      }));

    const pickTools = (wantMcp) => tools
      .filter((t) => t && toInt(t.tokens) > 0 && isMcpToolName(t.name) === wantMcp)
      .sort((a, b) => toInt(b.tokens) - toInt(a.tokens))
      .slice(0, 6)
      .map((t) => ({
        label: String(t.name || 'tool'),
        tokens: toInt(t.tokens),
      }));

    const chatChildKeys = ['user', 'assistant', 'toolResults', 'injected', 'media', 'other'];
    const chatChildren = chatChildKeys
      .map((key) => ({ key, tokens: toInt(chat[key]) }))
      .filter((item) => item.tokens > 0);

    const rawItems = [
      {
        key: 'messages',
        tokens: toInt(chat.total),
        children: chatChildren,
      },
      {
        key: 'systemPrompt',
        tokens: toInt(fixed.systemPrompt ?? fixed.systemBase),
        children: pickSections(isSystemBaseSectionType),
      },
      {
        key: 'systemTools',
        tokens: toInt(fixed.tools),
        children: pickTools(false),
      },
      {
        key: 'skills',
        tokens: toInt(fixed.skills),
        children: pickSections((t) => t === 'TOKEN_TYPE_SKILLS' || t === 'TOKEN_TYPE_SKILL'),
      },
      {
        key: 'subagents',
        tokens: toInt(fixed.subagents),
        children: pickSections((t) => t === 'TOKEN_TYPE_SUBAGENTS'),
      },
      {
        key: 'plugins',
        tokens: toInt(fixed.plugins),
        children: pickSections((t) => t === 'TOKEN_TYPE_PLUGINS'),
      },
      {
        key: 'otherOverhead',
        tokens: toInt(fixed.other) + toInt(fixed.media),
        children: [],
      },
      {
        key: 'mcpTools',
        tokens: toInt(fixed.mcpTools),
        children: pickTools(true),
      },
      {
        key: 'rules',
        tokens: toInt(fixed.rules),
        children: pickSections(isRulesSectionType),
      },
    ];

    const total = rawItems.reduce((acc, item) => acc + item.tokens, 0);
    const items = total > 0 ? rawItems.filter((item) => item.tokens > 0) : [];
    return {
      source: 'official',
      items,
    };
  }

  const comp = cc?.composition && typeof cc.composition === 'object' ? cc.composition : null;
  if (!comp) {
    return { source: 'estimated', items: [] };
  }

  const estOrder = [
    'user',
    'assistant',
    'thinking',
    'tools',
    'systemBase',
    'toolDefs',
    'skills',
    'injected',
    'media',
    'other',
  ];
  const items = estOrder
    .map((key) => ({ key, tokens: toInt(comp[key]), children: [] }))
    .filter((item) => item.tokens > 0);

  return {
    source: 'estimated',
    items,
  };
}

function buildStepCache(actual) {
  const totalPromptTokens = toInt(actual?.totalPromptTokens);
  if (totalPromptTokens <= 0) return null;
  const cacheReadTokens = toInt(actual?.cacheReadTokens);
  const freshInputTokens = toInt(actual?.inputTokens) + toInt(actual?.cacheCreationTokens);
  return {
    cacheReadTokens,
    freshInputTokens,
    totalPromptTokens,
    cacheHitPct: Math.round((cacheReadTokens / totalPromptTokens) * 1000) / 10,
  };
}

function buildSpeedSessionStats(overview, tokens, timing) {
  const steps = Array.isArray(overview?.timeline?.steps) ? overview.timeline.steps : [];
  const latestStep = steps.length > 0 ? steps[steps.length - 1] : null;

  let peakDecodeTps = 0;
  const recentCalls = [];

  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const stepTps = Number(step.displayTokensPerSec)
      || Number(step.tokensPerSec)
      || Number(step.rawTokensPerSec)
      || 0;
    if (stepTps > peakDecodeTps) {
      peakDecodeTps = stepTps;
    }

    const totalPrompt = toInt(step.actual?.totalPromptTokens);
    const cacheRead = toInt(step.actual?.cacheReadTokens);
    const hasCacheRatio = typeof step.actual?.cacheHitRate === 'number' && Number.isFinite(step.actual.cacheHitRate);
    const cacheRatio = hasCacheRatio
      ? step.actual.cacheHitRate
      : (totalPrompt > 0 ? cacheRead / totalPrompt : 0);

    if (stepTps > 0 || totalPrompt > 0) {
      recentCalls.push({
        tps: round1(stepTps),
        cacheHitPct: Math.round(Math.max(0, Math.min(100, cacheRatio * 100)) * 10) / 10,
        outputTokens: toInt(step.actual?.outputTokens),
        ttftMs: toInt(step.ttftMs),
      });
    }
  }

  return {
    turns: Number(overview?.stats?.context?.turns) || 0,
    totalSteps: Number(overview?.stats?.context?.totalSteps) || 0,
    requests: Number(overview?.stats?.context?.requests) || 0,
    toolCalls: Number(overview?.stats?.context?.toolCalls) || 0,
    checkpoints: Number(overview?.stats?.context?.checkpoints) || 0,
    actualModel: String(latestStep?.actualModel || latestStep?.model || overview?.meta?.model || ''),
    billableTotal: Number(tokens?.billableTotal) || 0,
    costUsd: Math.round((Number(overview?.stats?.context?.cost) || 0) * 10000) / 10000,
    peakDecodeTps: round1(peakDecodeTps),
    modelMs: Number(timing?.modelMs) || 0,
    toolMs: Number(timing?.toolMs) || 0,
    latestOutputTokens: toInt(latestStep?.actual?.outputTokens),
    latestTtftMs: toInt(latestStep?.ttftMs),
    recentCalls: recentCalls.slice(-14),
  };
}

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
  readMetaMap = readConversationMetaMap,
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

  let meta = (sessions || []).find((s) => s.id === convId) || null;
  if (!meta && typeof readMetaMap === 'function') {
    try {
      const metaMap = await readMetaMap();
      const row = metaMap && typeof metaMap.get === 'function' ? metaMap.get(convId) : null;
      if (row) {
        meta = {
          id: convId,
          title: row.title || '',
          workspacePath: row.workspacePath || '',
          workspaceName: row.workspaceName || '',
          status: row.status || '',
        };
      }
    } catch {
      // ignore sqlite meta fallback failure
    }
  }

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
  const usedTokens = cc.usedTokens || 0;
  const compactionLimit = cc.contextWindow || 0;
  const context = {
    usedTokens,
    compactionLimit,
    remainingTokens: Math.max(0, compactionLimit - usedTokens),
    nativeLimit: cc.nativeContextWindow || 0,
    usagePct: cc.usagePct ?? 0,
    nativeUsagePct: cc.nativeUsagePct ?? 0,
    tokenSource: cc.tokenSource || 'unavailable',
    tokenSourceReason: cc.tokenSourceReason || 'no_data',
    compactedAfterLatestPlanner: Boolean(cc.compactedAfterLatestPlanner),
    composition: cc.composition || null,
    breakdown: buildContextBreakdown(cc),
    stepCache: buildStepCache(cc.actual),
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
    session: buildSpeedSessionStats(overview, tokens, timing),
  };

  const workspacePath = overview.meta?.workspacePath || meta?.workspacePath || '';
  const workspaceName = overview.meta?.workspaceName || meta?.workspaceName || '';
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