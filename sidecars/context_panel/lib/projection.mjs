import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatLocalDateKey, resolveBrainDir, resolveDataDir, toMillis } from './env.mjs';
import { parseTranscriptFile } from './parser.mjs';
import { resolveModelMeta } from './pricing.mjs';
import { buildContextObservation, resolveStepBilling } from './observation.mjs';
import { readConversationMetaMap } from './sqlite-meta.mjs';
import { getGeneratorMetadata, getUserQuotaSummary, getUserStatus } from './ls-rpc.mjs';
import { loadPrefs } from './prefs.mjs';
import { WEEKLY_WINDOW_MS, inferModelQuotaPool, resolveWeeklyQuotaWindow } from './quota.mjs';
import { QuotaRunwayTracker, buildQuotaOverview } from './quota-runway.mjs';
import {
  MIN_OUTPUT_TOKENS_FOR_SPEED,
  MIN_STREAM_MS,
  estimateComposition,
  evaluateCallSpeed,
  normalizeOutputRatios,
  officialCompositionWithSplit,
  officialFixedTotals,
  parseOfficialContext,
} from './official-context.mjs';

const CACHE_VERSION = 17;
const SLICE_MS = 5 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function resolveQuotaPool(modelId) {
  const pool = resolveModelMeta(modelId).quotaPool;
  return pool && pool !== 'other' ? pool : inferModelQuotaPool(modelId);
}

function getCachePath() {
  const live = Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN);
  return join(resolveDataDir(), `projection-cache-v${CACHE_VERSION}-${live ? 'live' : 'local'}.json`);
}

function resolveRootConversationId(conv, convsMap) {
  let currId = String(conv?.parentConversationId || '').trim();
  if (!currId) return '';
  const visited = new Set([conv.id]);
  while (currId && !visited.has(currId)) {
    visited.add(currId);
    const parent = convsMap?.[currId];
    if (!parent) return currId;
    const nextParent = String(parent.parentConversationId || '').trim();
    if (!nextParent) return parent.id || currId;
    currId = nextParent;
  }
  return currId;
}

/**
 * Build a lightweight projection summary for a single conversation from transcript.jsonl.
 * Keeps cache tiny (no raw message bodies) while capturing exact daily ledgers,
 * skill/tool/command counts, composition snapshot, and latest context size.
 */
async function buildConversationProjection(convId, transcriptPath, meta) {
  const parsed = parseTranscriptFile(transcriptPath, { keepFullText: false });
  if (!parsed) return null;
  const officialRaw = await getGeneratorMetadata(convId);
  const transcriptModel = [...parsed.steps].reverse()
    .find(step => step.type === 'PLANNER_RESPONSE' && step.model)?.model || '';
  const official = parseOfficialContext(officialRaw, { modelId: transcriptModel });
  const officialStepTokens = new Map(
    (official?.chatSteps || [])
      .filter(item => Number.isInteger(item?.stepIndex) && item.stepIndex >= 0)
      .map(item => [item.stepIndex, item.tokens])
  );

  const daily = {}; // dateKey -> { inputTokens, cacheReadTokens, outputTokens, billableTokens, cost, requests, turnsSet, toolCalls }
  const slices = {}; // `${bucketMs}|${pool}` -> { t, p, in, cr, ceIn, ceCr, out, bill, cost, req, turns, tools }
  const skills = {}; // skillName -> { count, lastUsedMs }
  const tools = {}; // toolName -> { count, lastUsedMs }
  const commands = {}; // program -> { count, failed, lastUsedMs }
  const models = new Set();

  // Running visible context estimates for latest composition snapshot
  const cum = {
    user: 0,
    injected: 0,
    skills: 0,
    thinking: 0,
    assistant: 0,
    tools: 0,
    toolCall: 0,
    toolResult: 0,
    media: 0,
    other: 0,
  };

  let firstMs = 0;
  let lastMs = 0;
  let totalInput = 0;
  let totalCacheRead = 0;
  let totalCacheCreation = 0;
  let totalOutput = 0;
  let plannerInput = 0;
  let plannerCacheRead = 0;
  let plannerCacheCreation = 0;
  let totalCost = 0;
  let totalRequests = 0;
  let checkpointsCount = 0;
  let totalToolCalls = 0;
  let totalToolDurationMs = 0;
  let totalModelDurationMs = 0;
  let totalStreamingMs = 0;
  let totalStreamingOutputTokens = 0;
  let totalTtftMs = 0;
  let ttftSamples = 0;
  let totalOverheadMs = 0;
  let turnsCount = 0;
  let firstUserTitle = '';
  let latestPromptTokens = 0;
  let latestModel = '';
  let latestWindow = 0;
  let lastEstimatedBaseTokens = 0;
  let latestSnapComposition = null;
  let prevStepMs = 0;
  let prevStepType = '';
  let lastPool = '';
  let responseThinkingEst = 0;
  let responseAnswerEst = 0;
  let responseToolEst = 0;
  let lastPlannerStepIndex = -1;
  let lastCheckpointStepIndex = -1;

  // Track cumulative billable category weights for Insights donut
  const billableBuckets = {
    systemBase: 0,
    toolDefs: 0,
    user: 0,
    injected: 0,
    skills: 0,
    thinking: 0,
    assistant: 0,
    tools: 0,
    media: 0,
    other: 0,
  };

  const ensureDay = (dk) => {
    if (!dk) return null;
    if (!daily[dk]) {
      daily[dk] = {
        date: dk,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        cacheEligibleInput: 0,
        cacheEligibleRead: 0,
        outputTokens: 0,
        billableTokens: 0,
        cost: 0,
        requests: 0,
        turns: 0,
        toolCalls: 0,
      };
    }
    return daily[dk];
  };

  const ensureSlice = (createdMs, pool = 'other') => {
    if (!(createdMs > 0)) return null;
    const t = Math.floor(createdMs / SLICE_MS) * SLICE_MS;
    const p = pool || 'other';
    const key = `${t}|${p}`;
    if (!slices[key]) {
      slices[key] = {
        t,
        p,
        in: 0,
        cr: 0,
        cc: 0,
        ceIn: 0,
        ceCr: 0,
        out: 0,
        bill: 0,
        cost: 0,
        req: 0,
        turns: 0,
        tools: 0,
      };
    }
    return slices[key];
  };

  const recordBucketCount = (entry, createdMs, pool = 'other', isError = null) => {
    if (!entry || !(createdMs > 0)) return;
    if (!entry.buckets) entry.buckets = {};
    const key = `${Math.floor(createdMs / SLICE_MS) * SLICE_MS}|${pool || 'other'}`;
    if (isError === null) {
      entry.buckets[key] = (entry.buckets[key] || 0) + 1;
    } else {
      const prev =
        entry.buckets[key] && typeof entry.buckets[key] === 'object'
          ? entry.buckets[key]
          : { count: 0, failed: 0 };
      prev.count++;
      if (isError) prev.failed++;
      entry.buckets[key] = prev;
    }
  };

  const seenTurnDays = new Set();
  const seenTurnSlices = new Set();

  for (let idx = 0; idx < parsed.steps.length; idx++) {
    const s = parsed.steps[idx];
    if (s.createdMs > 0) {
      if (!firstMs || s.createdMs < firstMs) firstMs = s.createdMs;
      if (s.createdMs > lastMs) lastMs = s.createdMs;
    }

    if (s.type === 'USER_INPUT') {
      turnsCount++;
      if (!firstUserTitle && s.cleanText) {
        firstUserTitle = s.cleanText.replace(/\s+/g, ' ').slice(0, 72);
      }
      cum.user += Math.max(0, (s.tokensEst || 0) - (s.mediaTokensEst || 0));
      cum.media += s.mediaTokensEst || 0;
      const dayEntry = ensureDay(s.dateKey);
      if (dayEntry) {
        const turnKey = `${s.dateKey}:${s.turnIndex}`;
        if (!seenTurnDays.has(turnKey)) {
          seenTurnDays.add(turnKey);
          dayEntry.turns++;
        }
      }
      let turnPool = lastPool || 'other';
      for (let look = idx + 1; look < parsed.steps.length; look++) {
        const nextS = parsed.steps[look];
        if (nextS.type === 'USER_INPUT') break;
        if (nextS.type === 'PLANNER_RESPONSE' && nextS.model) {
          turnPool = resolveQuotaPool(nextS.model);
          break;
        }
      }
      const turnSlice = ensureSlice(s.createdMs, turnPool);
      if (turnSlice) {
        const sliceTurnKey = `${turnSlice.t}:${turnSlice.p}:${s.turnIndex}`;
        if (!seenTurnSlices.has(sliceTurnKey)) {
          seenTurnSlices.add(sliceTurnKey);
          turnSlice.turns++;
        }
      }
      prevStepMs = s.createdMs || prevStepMs;
      prevStepType = s.type;
      continue;
    }

    if (s.type === 'SYSTEM_MESSAGE' || s.type === 'ERROR_MESSAGE') {
      cum.injected += s.tokensEst || 0;
      prevStepMs = s.createdMs || prevStepMs;
      prevStepType = s.type;
      continue;
    }

    if (s.type === 'CHECKPOINT') {
      lastCheckpointStepIndex = Math.max(lastCheckpointStepIndex, s.stepIndex);
      checkpointsCount++;
      if (s.model) {
        models.add(s.model);
        latestModel = s.model;
      }
      const cpOfficial = official?.callsByStep?.get(s.stepIndex) || null;
      const cpBilling = resolveStepBilling(s, cpOfficial, latestModel);
      totalInput += cpBilling.inputTokens;
      totalCacheRead += cpBilling.cacheReadTokens;
      totalCacheCreation += cpBilling.cacheCreationTokens;
      totalOutput += cpBilling.outputTokens;
      totalCost += cpBilling.cost;

      for (const key of Object.keys(cum)) cum[key] = 0;
      const checkpointTokens = Math.max(0, officialStepTokens.get(s.stepIndex) || s.tokensEst || 0);
      cum.injected += checkpointTokens;
      latestPromptTokens = checkpointTokens;

      const dayEntry = ensureDay(s.dateKey);
      if (dayEntry) {
        dayEntry.inputTokens += cpBilling.inputTokens;
        dayEntry.cacheReadTokens += cpBilling.cacheReadTokens;
        dayEntry.cacheCreationTokens += cpBilling.cacheCreationTokens;
        dayEntry.outputTokens += cpBilling.outputTokens;
        dayEntry.billableTokens += cpBilling.totalBillableTokens;
        dayEntry.cost += cpBilling.cost;
      }

      const cpPool = resolveQuotaPool(cpBilling.modelRaw || latestModel);
      if (cpPool !== 'other') lastPool = cpPool;
      const cpSlice = ensureSlice(s.createdMs, cpPool);
      if (cpSlice) {
        cpSlice.in += cpBilling.inputTokens;
        cpSlice.cr += cpBilling.cacheReadTokens;
        cpSlice.cc += cpBilling.cacheCreationTokens;
        cpSlice.out += cpBilling.outputTokens;
        cpSlice.bill += cpBilling.totalBillableTokens;
        cpSlice.cost += cpBilling.cost;
      }

      billableBuckets.injected += cpBilling.totalPromptTokens;
      billableBuckets.assistant += cpBilling.outputTokens;
      prevStepMs = s.createdMs || prevStepMs;
      prevStepType = s.type;
      continue;
    }

    if (s.type === 'PLANNER_RESPONSE') {
      lastPlannerStepIndex = Math.max(lastPlannerStepIndex, s.stepIndex);
      totalRequests++;
      if (s.model) {
        models.add(s.model);
        latestModel = s.model;
        latestWindow = s.contextWindow || latestWindow;
      }

      const officialCall = official?.callsByStep?.get(s.stepIndex) || null;
      const prBilling = resolveStepBilling(s, officialCall, latestModel);
      totalInput += prBilling.inputTokens;
      totalCacheRead += prBilling.cacheReadTokens;
      totalCacheCreation += prBilling.cacheCreationTokens;
      totalOutput += prBilling.outputTokens;
      plannerInput += prBilling.inputTokens;
      plannerCacheRead += prBilling.cacheReadTokens;
      plannerCacheCreation += prBilling.cacheCreationTokens;
      totalCost += prBilling.cost;
      if (prBilling.totalPromptTokens > 0) {
        latestPromptTokens = prBilling.totalPromptTokens;
      } else if (s.totalPromptTokens > 0) {
        latestPromptTokens = s.totalPromptTokens;
      }

      // Prefer official streamingDuration + timeToFirstToken from language server.
      // When unavailable, estimate from next runtime step ONLY (never human idle before USER_INPUT).
      let modelDurMs = 0;
      let stepStreamingExact = 0;
      let stepSpeedValid = false;
      let stepTtftMs = 0;
      const officialTiming = official?.timing?.byStep?.get(s.stepIndex) || null;
      if (officialTiming && officialTiming.totalMs > 0) {
        modelDurMs = officialTiming.totalMs;
        stepStreamingExact = officialTiming.streamingMsExact ?? officialTiming.streamingMs ?? 0;
        stepSpeedValid = officialTiming.speedValid ?? (evaluateCallSpeed(s.outputTokens, stepStreamingExact, modelDurMs).displaySpeed !== null);
        stepTtftMs = officialTiming.ttftMs;
      } else {
        const nextStep = parsed.steps[idx + 1];
        if (
          nextStep &&
          nextStep.type !== 'USER_INPUT' &&
          nextStep.createdMs > s.createdMs &&
          nextStep.createdMs - s.createdMs < 180_000
        ) {
          modelDurMs = nextStep.createdMs - s.createdMs;
        } else if (
          prevStepMs > 0 &&
          (prevStepType === 'USER_INPUT' || prevStepType === 'GENERIC') &&
          s.createdMs > prevStepMs &&
          s.createdMs - prevStepMs < 60_000
        ) {
          modelDurMs = s.createdMs - prevStepMs;
        }
      }
      totalModelDurationMs += modelDurMs;
      if (stepSpeedValid) {
        totalStreamingMs += stepStreamingExact;
        totalStreamingOutputTokens += s.outputTokens;
      }
      if (stepTtftMs > 0) {
        totalTtftMs += stepTtftMs;
        ttftSamples++;
      }
      prevStepMs = s.createdMs || prevStepMs;
      prevStepType = s.type;

      responseThinkingEst += s.thinkingTokensEst || 0;
      responseAnswerEst += s.answerTokensEst || 0;
      responseToolEst += s.toolCallTokensEst || 0;

      // Snapshot this step's composition BEFORE appending its output, matching session-detail.mjs.
      const stepVisSum = cum.user + cum.injected + cum.skills + cum.thinking + cum.assistant + cum.tools + cum.media + cum.other;
      const stepEffectivePrompt = prBilling.totalPromptTokens > 0
        ? prBilling.totalPromptTokens
        : (s.totalPromptTokens > 0 ? s.totalPromptTokens : stepVisSum);
      const stepBarCum = {
        ...cum,
        assistant: cum.assistant + cum.thinking + cum.toolCall,
        thinking: 0,
        tools: cum.toolResult,
      };
      const stepEstimated = estimateComposition(stepBarCum, stepEffectivePrompt, official);
      lastEstimatedBaseTokens = stepEstimated.fixedApplied || stepEstimated.composition.systemBase;
      latestSnapComposition = stepEstimated.composition;

      // Prompt composition is measured from the official fixed sections when
      // available; response output is split by transcript estimates.
      const billingComposition = estimateComposition(cum, prBilling.totalPromptTokens || s.totalPromptTokens, official).composition;
      for (const key of Object.keys(billableBuckets)) {
        billableBuckets[key] += billingComposition[key] || 0;
      }
      const outputSplit = normalizeOutputRatios({
        thinking: s.thinkingTokensEst,
        answer: s.answerTokensEst,
        tool: s.toolCallTokensEst,
      });
      billableBuckets.thinking += Math.round(prBilling.outputTokens * outputSplit.thinking);
      billableBuckets.assistant += Math.round(prBilling.outputTokens * outputSplit.answer);
      billableBuckets.tools += Math.round(prBilling.outputTokens * outputSplit.tool);

      // Update cumulative visible history with this response
      cum.thinking += s.thinkingTokensEst || 0;
      cum.assistant += s.answerTokensEst || 0;
      cum.tools += s.toolCallTokensEst || 0;
      cum.toolCall += s.toolCallTokensEst || 0;

      const dayEntry = ensureDay(s.dateKey);
      if (dayEntry) {
        dayEntry.inputTokens += prBilling.inputTokens;
        dayEntry.cacheReadTokens += prBilling.cacheReadTokens;
        dayEntry.cacheCreationTokens += prBilling.cacheCreationTokens;
        dayEntry.cacheEligibleInput += prBilling.inputTokens + prBilling.cacheCreationTokens;
        dayEntry.cacheEligibleRead += prBilling.cacheReadTokens;
        dayEntry.outputTokens += prBilling.outputTokens;
        dayEntry.billableTokens += prBilling.totalBillableTokens;
        dayEntry.cost += prBilling.cost;
        dayEntry.requests++;
      }

      const prPool = resolveQuotaPool(prBilling.modelRaw || latestModel);
      if (prPool !== 'other') lastPool = prPool;
      const prSlice = ensureSlice(s.createdMs, prPool);
      if (prSlice) {
        prSlice.in += prBilling.inputTokens;
        prSlice.cr += prBilling.cacheReadTokens;
        prSlice.cc += prBilling.cacheCreationTokens;
        prSlice.ceIn += prBilling.inputTokens + prBilling.cacheCreationTokens;
        prSlice.ceCr += prBilling.cacheReadTokens;
        prSlice.out += prBilling.outputTokens;
        prSlice.bill += prBilling.totalBillableTokens;
        prSlice.cost += prBilling.cost;
        prSlice.req++;
      }

      for (const tc of s.toolCalls || []) {
        totalToolCalls++;
        if (!tools[tc.name]) tools[tc.name] = { count: 0, lastUsedMs: 0, daily: {}, buckets: {} };
        tools[tc.name].count++;
        tools[tc.name].daily[s.dateKey] = (tools[tc.name].daily[s.dateKey] || 0) + 1;
        recordBucketCount(tools[tc.name], s.createdMs, prPool, null);
        if (s.createdMs > tools[tc.name].lastUsedMs) tools[tc.name].lastUsedMs = s.createdMs;
        if (dayEntry) dayEntry.toolCalls++;
        if (prSlice) prSlice.tools++;

        if (tc.skill) {
          const sk = tc.skill.skillName;
          if (!skills[sk]) skills[sk] = { count: 0, lastUsedMs: 0, daily: {}, buckets: {} };
          skills[sk].count++;
          skills[sk].daily[s.dateKey] = (skills[sk].daily[s.dateKey] || 0) + 1;
          recordBucketCount(skills[sk], s.createdMs, prPool, null);
          if (s.createdMs > skills[sk].lastUsedMs) skills[sk].lastUsedMs = s.createdMs;
        }
      }
      continue;
    }

    if (s.type === 'GENERIC') {
      if (s.isSkillLoad) {
        cum.skills += s.tokensEst || 0;
      } else {
        cum.tools += s.tokensEst || 0;
        cum.toolResult += s.tokensEst || 0;
      }
      if (Array.isArray(s.media) && s.media.length > 0) {
        cum.media += s.mediaTokensEst || 0;
      }
      if (s.durationMs > 0) {
        totalToolDurationMs += s.durationMs;
      }
      if (prevStepMs > 0 && s.createdMs > prevStepMs) {
        const gap = s.createdMs - prevStepMs;
        if (gap < 30_000) {
          totalOverheadMs += Math.max(0, gap - (s.durationMs || 0));
        }
      }
      if (s.commandInfo) {
        const prog = s.commandInfo.program || 'shell';
        if (!commands[prog]) commands[prog] = { count: 0, failed: 0, lastUsedMs: 0, daily: {}, buckets: {} };
        commands[prog].count++;
        const cmdDay = commands[prog].daily[s.dateKey] || { count: 0, failed: 0 };
        cmdDay.count++;
        if (s.commandInfo.isError) {
          commands[prog].failed++;
          cmdDay.failed++;
        }
        commands[prog].daily[s.dateKey] = cmdDay;
        recordBucketCount(commands[prog], s.createdMs, lastPool || 'other', Boolean(s.commandInfo.isError));
        if (s.createdMs > commands[prog].lastUsedMs) commands[prog].lastUsedMs = s.createdMs;
      }
      prevStepMs = s.createdMs || prevStepMs;
      prevStepType = s.type;
    }
  }

  // Final composition snapshot. The official breakdown is exact for the
  // latest request; otherwise the transcript estimate is used.
  const compactedAfterLatestPlanner = lastCheckpointStepIndex > lastPlannerStepIndex;
  const officialFixed = official ? officialFixedTotals(official) : null;
  const officialFixedTotal = officialFixed
    ? Object.values(officialFixed).reduce((acc, v) => acc + v, 0)
    : 0;
  const visSum = cum.user + cum.injected + cum.skills + cum.thinking + cum.assistant + cum.tools + cum.media + cum.other;
  const barCum = {
    ...cum,
    assistant: cum.assistant + cum.thinking + cum.toolCall,
    thinking: 0,
    tools: cum.toolResult,
  };
  const postCompactVisSum = barCum.user + barCum.injected + barCum.skills + barCum.assistant + barCum.tools + barCum.media + barCum.other;
  let effectivePrompt;
  let latestComposition;
  if (compactedAfterLatestPlanner) {
    const baseForPostCompact = officialFixedTotal > 0 ? officialFixedTotal : lastEstimatedBaseTokens;
    const postCompactTotal = baseForPostCompact + postCompactVisSum;
    latestComposition = estimateComposition(barCum, postCompactTotal, official).composition;
    effectivePrompt = latestComposition.total;
  } else {
    const latestOfficialComposition = official?.hasBreakdown
      ? officialCompositionWithSplit(official, {
          thinking: responseThinkingEst,
          answer: responseAnswerEst,
          tool: responseToolEst,
          media: cum.media,
        })
      : null;
    latestComposition = latestOfficialComposition
      || latestSnapComposition
      || estimateComposition(barCum, latestPromptTokens || visSum, official).composition;
    effectivePrompt = official?.usedTokens || latestComposition?.total || 0;
  }

  const cacheEligibleInputTokens = plannerInput + plannerCacheCreation;
  const cacheEligibleReadTokens = plannerCacheRead;
  const totalPromptAll = cacheEligibleInputTokens + cacheEligibleReadTokens;
  const cacheHitRate = totalPromptAll > 0 ? cacheEligibleReadTokens / totalPromptAll : 0;
  const activeDurationMs =
    totalModelDurationMs + totalToolDurationMs + totalOverheadMs > 0
      ? totalModelDurationMs + totalToolDurationMs + totalOverheadMs
      : firstMs > 0 && lastMs >= firstMs
        ? Math.min(lastMs - firstMs, 60_000)
        : 0;

  const metaUpdatedMs = meta?.lastModifiedTime ? toMillis(meta.lastModifiedTime) : 0;
  const updatedMs = Math.max(lastMs, metaUpdatedMs, parsed.mtimeMs);
  const spec = resolveModelMeta(latestModel, { at: updatedMs || Date.now() });
  const effectiveWindow = official?.maxContextTokens || latestWindow || spec.contextWindow;
  const nativeWindow = Math.max(official?.nativeContextWindow || 0, spec.contextWindow, effectiveWindow);
  const observation = buildContextObservation({
    subjectId: convId,
    compactionLimit: effectiveWindow,
    nativeLimit: nativeWindow,
    usedTokens: effectivePrompt,
    official,
    compactedAfterLatestPlanner,
    measuredAt: official?.updatedAt || updatedMs,
  });

  const officialTotals = official?.timing?.totals || null;
  const effectiveStreamMs = totalStreamingMs > 0
    ? totalStreamingMs
    : (officialTotals?.streamingMsExact || officialTotals?.streamingMs || 0);
  const effectiveStreamOut = totalStreamingMs > 0 ? totalStreamingOutputTokens : (officialTotals?.streamingOutputTokens || 0);
  const effectiveTtftMs = ttftSamples > 0 ? totalTtftMs : (officialTotals?.ttftMs || 0);
  const effectiveTtftSamples = ttftSamples > 0 ? ttftSamples : (officialTotals?.ttftSamples || 0);

  const parentConversationId = String(meta?.parentConversationId || '').trim();
  const nestingDepth = Math.max(0, Number(meta?.nestingDepth) || 0);
  const agentName = String(meta?.agentName || '').trim();
  const isSubagent = Boolean(parentConversationId) || nestingDepth > 0;

  return {
    id: convId,
    mtimeMs: parsed.mtimeMs,
    size: parsed.size,
    title: meta?.title || firstUserTitle || convId.slice(0, 8),
    workspaceName: meta?.workspaceName || 'Workspace',
    workspacePath: meta?.workspacePath || '',
    status: meta?.status || '',
    isSubagent,
    agentName,
    parentConversationId,
    nestingDepth,
    firstMs,
    lastMs: updatedMs,
    stepCount: parsed.steps.length,
    turnsCount: Math.max(turnsCount, totalRequests > 0 ? 1 : 0),
    requestsCount: totalRequests,
    checkpointsCount,
    toolCallsCount: totalToolCalls,
    models: [...models],
    latestModel: latestModel || 'unknown',
    latestModelLabel: spec.label,
    contextWindow: effectiveWindow,
    nativeContextWindow: nativeWindow,
    contextSource: official?.hasBreakdown ? 'official' : (official ? 'official-usage' : 'transcript'),
    tokenSource: observation.tokenSource,
    tokenSourceReason: observation.tokenSourceReason,
    observation,
    latestPromptTokens: observation.usedTokens,
    windowUsagePct: observation.usagePct,
    nativeWindowUsagePct: observation.nativeUsagePct,
    totalInputTokens: totalInput,
    totalCacheReadTokens: totalCacheRead,
    totalCacheCreationTokens: totalCacheCreation,
    cacheEligibleInputTokens,
    cacheEligibleReadTokens,
    totalOutputTokens: totalOutput,
    totalBillableTokens: totalInput + totalCacheRead + totalCacheCreation + totalOutput,
    cacheHitRate,
    totalCost,
    activeDurationMs,
    modelDurationMs: totalModelDurationMs,
    toolDurationMs: totalToolDurationMs,
    overheadDurationMs: totalOverheadMs,
    streamingDurationMs: Math.round(effectiveStreamMs),
    streamingOutputTokens: effectiveStreamOut,
    ttftDurationMs: effectiveTtftMs,
    ttftSamples: effectiveTtftSamples,
    daily,
    slices: Object.values(slices),
    skills,
    tools,
    commands,
    latestComposition,
    billableBuckets,
  };
}

export class ProjectionStore {
  constructor() {
    this.cache = { version: CACHE_VERSION, conversations: {} };
    this.loaded = false;
    this.lastScanMs = 0;
    this.refreshPromise = null;
    this.runwayTracker = new QuotaRunwayTracker({ persistPath: join(resolveDataDir(), 'quota-samples.json') });
  }

  loadDiskCache() {
    if (this.loaded) return;
    this.loaded = true;
    const p = getCachePath();
    if (!existsSync(p)) return;
    try {
      const parsed = JSON.parse(readFileSync(p, 'utf8'));
      if (parsed && parsed.version === CACHE_VERSION && parsed.conversations) {
        this.cache = parsed;
      }
    } catch {
      this.cache = { version: CACHE_VERSION, conversations: {} };
    }
  }

  saveDiskCache() {
    const p = getCachePath();
    const tmp = `${p}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(this.cache), 'utf8');
      renameSync(tmp, p);
    } catch {
      try {
        writeFileSync(p, JSON.stringify(this.cache), 'utf8');
      } catch {
        // ignore write errors
      }
    }
  }

  async refresh(force = false) {
    if (!force && this.refreshPromise) {
      return this.refreshPromise;
    }
    const run = this._doRefresh(force);
    this.refreshPromise = run;
    try {
      return await run;
    } finally {
      if (this.refreshPromise === run) {
        this.refreshPromise = null;
      }
    }
  }

  async _doRefresh(force = false) {
    this.loadDiskCache();
    const now = Date.now();
    // Throttle filesystem scans to at most once every 1.2s unless forced
    if (!force && now - this.lastScanMs < 1200) {
      return this.cache.conversations;
    }
    this.lastScanMs = now;

    const brainDir = resolveBrainDir();
    if (!existsSync(brainDir)) {
      return this.cache.conversations;
    }

    const metaMap = await readConversationMetaMap({ force });
    const seenIds = new Set();
    let dirty = false;

    let entries = [];
    try {
      entries = readdirSync(brainDir, { withFileTypes: true });
    } catch {
      return this.cache.conversations;
    }

    for (const dirent of entries) {
      if (!dirent.isDirectory()) continue;
      const convId = dirent.name;
      const transcriptPath = join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
      if (!existsSync(transcriptPath)) continue;

      seenIds.add(convId);
      let stat;
      try {
        stat = statSync(transcriptPath);
      } catch {
        continue;
      }

      const meta = metaMap.get(convId);
      const cached = this.cache.conversations[convId];

      const metaChanged =
        cached &&
        meta &&
        (cached.title !== (meta.title || cached.title) ||
          cached.workspaceName !== (meta.workspaceName || cached.workspaceName) ||
          cached.status !== (meta.status || '') ||
          (cached.parentConversationId || '') !== (meta.parentConversationId || '') ||
          (cached.nestingDepth || 0) !== (Number(meta.nestingDepth) || 0) ||
          (cached.agentName || '') !== (meta.agentName || ''));

      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && !metaChanged) {
        continue;
      }

      const proj = await buildConversationProjection(convId, transcriptPath, meta);
      if (proj) {
        this.cache.conversations[convId] = proj;
        dirty = true;
      }
    }

    // Prune deleted conversations
    for (const existingId of Object.keys(this.cache.conversations)) {
      if (!seenIds.has(existingId)) {
        delete this.cache.conversations[existingId];
        dirty = true;
      }
    }

    if (dirty) {
      this.saveDiskCache();
    }

    return this.cache.conversations;
  }

  async listSessions() {
    const convs = await this.refresh();
    return Object.values(convs).sort((a, b) => (b.lastMs || 0) - (a.lastMs || 0));
  }

  async listSessionsFast() {
    this.loadDiskCache();
    if (Object.keys(this.cache.conversations).length === 0 && this.lastScanMs === 0) {
      return this.listSessions();
    }
    if (Date.now() - this.lastScanMs >= 1200 && !this.refreshPromise) {
      void this.refresh(false).catch(() => {});
    }
    return Object.values(this.cache.conversations).sort((a, b) => (b.lastMs || 0) - (a.lastMs || 0));
  }

  async getInsights(query = {}) {
    const force = Boolean(query.force);
    const convsMap = await this.refresh(force);
    const allConvs = Object.values(convsMap);

    const range = ['today', 'weekly_quota', '7d', '30d', 'all'].includes(query.range) ? query.range : '30d';
    const quotaPool = ['all', 'gemini', 'premium'].includes(query.quotaPool) ? query.quotaPool : 'all';
    const selectedDay = typeof query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.day) ? query.day : '';
    const workspaceFilter = typeof query.workspace === 'string' ? query.workspace.trim() : '';
    const searchQ = typeof query.q === 'string' ? query.q.trim().toLowerCase() : '';
    const skillFilter = typeof query.skill === 'string' ? query.skill.trim() : '';
    const toolFilter = typeof query.tool === 'string' ? query.tool.trim() : '';
    const cmdFilter = typeof query.cmd === 'string' ? query.cmd.trim() : '';
    const sortBy = ['recent', 'tokens', 'context', 'cost'].includes(query.sort) ? query.sort : 'recent';

    const [quotaSummary, userStatus] = await Promise.all([
      getUserQuotaSummary({ force }),
      getUserStatus({ force }),
    ]);
    const nowMs = Date.now();
    const weeklyQuota = range === 'weekly_quota'
      ? resolveWeeklyQuotaWindow(quotaSummary, quotaPool, nowMs)
      : null;
    const prefs = loadPrefs();
    const quotaOverview = buildQuotaOverview(quotaSummary, userStatus, this.runwayTracker, {
      billingDay: prefs.billingDay,
      nowMs,
    });

    const todayDate = new Date(nowMs);
    todayDate.setHours(0, 0, 0, 0);
    const todayKey = formatLocalDateKey(todayDate);

    // Compute cutoff date keys for range
    const dateKeyDaysAgo = (n) => {
      const d = new Date(todayDate);
      d.setDate(d.getDate() - n);
      return formatLocalDateKey(d);
    };

    const rangeStartKey =
      range === 'today' ? todayKey :
      range === '7d' ? dateKeyDaysAgo(6) :
      range === '30d' ? dateKeyDaysAgo(29) :
      '';

    const isWeeklyRange = range === 'weekly_quota' && Boolean(weeklyQuota);
    const untouchedPoolSet = new Set(
      (weeklyQuota?.pools || []).filter(p => p.untouched).map(p => p.pool)
    );
    const inWeeklyWindow = (bucketMs, bucketDurMs, pool) => {
      if (!weeklyQuota || !(bucketMs > 0)) return false;
      const midMs = bucketMs + bucketDurMs / 2;
      if (quotaPool !== 'all') {
        if (pool !== quotaPool || weeklyQuota.untouched) return false;
        if (weeklyQuota.cycleStartMs > 0 && weeklyQuota.cycleEndMs > 0) {
          return midMs >= weeklyQuota.cycleStartMs && midMs < weeklyQuota.cycleEndMs;
        }
        return false;
      }
      if (weeklyQuota.source === 'official') {
        if (weeklyQuota.untouched) return false;
        const win = weeklyQuota.poolWindows?.[pool];
        if (win && win.cycleStartMs > 0 && win.cycleEndMs > 0) {
          return midMs >= win.cycleStartMs && midMs < win.cycleEndMs;
        }
        if (untouchedPoolSet.has(pool)) return false;
        if (weeklyQuota.cycleStartMs > 0 && weeklyQuota.cycleEndMs > 0) {
          return midMs >= weeklyQuota.cycleStartMs && midMs < weeklyQuota.cycleEndMs;
        }
        return midMs >= nowMs - WEEKLY_WINDOW_MS && midMs <= nowMs;
      }
      if (weeklyQuota.cycleStartMs > 0 && weeklyQuota.cycleEndMs > 0) {
        return midMs >= weeklyQuota.cycleStartMs && midMs < weeklyQuota.cycleEndMs;
      }
      return false;
    };

    const resolveWeeklySliceDateKey = (bucketMs, bucketDurMs, pool) => {
      let winStart = 0;
      if (quotaPool !== 'all') {
        winStart = weeklyQuota?.cycleStartMs || 0;
      } else {
        winStart =
          weeklyQuota?.poolWindows?.[pool]?.cycleStartMs ??
          weeklyQuota?.cycleStartMs ??
          (nowMs - WEEKLY_WINDOW_MS);
      }
      const effectiveMs = winStart > 0 && bucketMs < winStart ? winStart : bucketMs;
      return formatLocalDateKey(new Date(effectiveMs));
    };

    const inWeeklySelection = (bucketMs, bucketDurMs, pool) => {
      if (!inWeeklyWindow(bucketMs, bucketDurMs, pool)) return false;
      if (selectedDay) {
        return resolveWeeklySliceDateKey(bucketMs, bucketDurMs, pool) === selectedDay;
      }
      return true;
    };

    const inPoolOwnWeeklyCycle = (bucketMs, bucketDurMs, pool) => {
      if (!weeklyQuota || weeklyQuota.source !== 'official' || !(bucketMs > 0) || !pool) return false;
      if (untouchedPoolSet.has(pool)) return false;
      const win = weeklyQuota.poolWindows?.[pool];
      if (!win || !(win.cycleStartMs > 0) || !(win.cycleEndMs > 0)) return false;
      const midMs = bucketMs + bucketDurMs / 2;
      if (!(midMs >= win.cycleStartMs && midMs < win.cycleEndMs)) return false;
      if (selectedDay) {
        const effectiveMs = bucketMs < win.cycleStartMs ? win.cycleStartMs : bucketMs;
        return formatLocalDateKey(new Date(effectiveMs)) === selectedDay;
      }
      return true;
    };

    const weeklyPoolUsage = {};
    if (isWeeklyRange && weeklyQuota?.source === 'official') {
      for (const p of weeklyQuota.pools || []) {
        weeklyPoolUsage[p.pool] = { billableTokens: 0, cost: 0, requests: 0 };
      }
    }

    const buildLocalDateRange = (startMs, endInclusiveMs, maxDays = 14) => {
      const startD = new Date(startMs);
      startD.setHours(0, 0, 0, 0);
      const endD = new Date(endInclusiveMs);
      endD.setHours(0, 0, 0, 0);
      if (Number.isNaN(startD.getTime()) || Number.isNaN(endD.getTime()) || endD < startD) {
        return [];
      }
      const keys = [];
      const cur = new Date(startD);
      while (cur <= endD) {
        keys.push(formatLocalDateKey(cur));
        cur.setDate(cur.getDate() + 1);
        if (keys.length > 60) break;
      }
      if (maxDays > 0 && keys.length > maxDays) {
        return keys.slice(keys.length - maxDays);
      }
      return keys;
    };

    // Build chart slots aligned to official weekly quota cycle when in weekly_quota mode, else rolling 7d
    const chart7Days = [];
    const chart7Map = new Map();
    let chartMeta = null;

    if (isWeeklyRange) {
      let dateKeys = [];
      let distinctCycles = false;
      const isUntouched = Boolean(weeklyQuota.untouched);

      if (isUntouched) {
        for (let i = 0; i < 7; i++) {
          const d = new Date(todayDate);
          d.setDate(d.getDate() + i);
          dateKeys.push(formatLocalDateKey(d));
        }
      } else if (weeklyQuota.cycleStartMs > 0 && weeklyQuota.cycleEndMs > 0) {
        dateKeys = buildLocalDateRange(weeklyQuota.cycleStartMs, weeklyQuota.cycleEndMs - 1, 14);
      } else if (quotaPool === 'all' && weeklyQuota.hasDistinctResets) {
        const validWins = Object.values(weeklyQuota.poolWindows || {}).filter(
          w => w && w.cycleStartMs > 0 && w.cycleEndMs > 0
        );
        if (validWins.length > 0) {
          const minStart = Math.min(...validWins.map(w => w.cycleStartMs));
          const maxEnd = Math.max(...validWins.map(w => w.cycleEndMs));
          dateKeys = buildLocalDateRange(minStart, maxEnd - 1, 14);
          distinctCycles = true;
        }
      }

      if (dateKeys.length === 0) {
        for (let i = 6; i >= 0; i--) {
          dateKeys.push(dateKeyDaysAgo(i));
        }
      }

      for (const dk of dateKeys) {
        const item = { date: dk, tokens: 0, cost: 0, requests: 0, isFuture: dk > todayKey };
        chart7Days.push(item);
        chart7Map.set(dk, item);
      }

      chartMeta = {
        mode: 'weekly_quota',
        startDate: chart7Days[0]?.date || todayKey,
        endDate: chart7Days[chart7Days.length - 1]?.date || todayKey,
        pool: quotaPool,
        distinctCycles,
        untouched: isUntouched,
      };
    } else {
      for (let i = 6; i >= 0; i--) {
        const dk = dateKeyDaysAgo(i);
        const item = { date: dk, tokens: 0, cost: 0, requests: 0 };
        chart7Days.push(item);
        chart7Map.set(dk, item);
      }
      chartMeta = {
        mode: 'rolling_7d',
        startDate: chart7Days[0]?.date || todayKey,
        endDate: chart7Days[chart7Days.length - 1]?.date || todayKey,
        pool: 'all',
        distinctCycles: false,
        untouched: false,
      };
    }

    const heatmap56 = [];
    const heatmapMap = new Map();
    for (let i = 55; i >= 0; i--) {
      const d = new Date(todayDate);
      d.setDate(d.getDate() - i);
      const dk = formatLocalDateKey(d);
      const item = isWeeklyRange
        ? { date: dk, dow: d.getDay(), tokens: 0, cost: 0, requests: 0, sessions: 0, inCycle: chart7Map.has(dk) }
        : { date: dk, dow: d.getDay(), tokens: 0, cost: 0, requests: 0, sessions: 0 };
      heatmap56.push(item);
      heatmapMap.set(dk, item);
    }

    // Collect workspaces list
    const workspaceSet = new Set();
    for (const c of allConvs) {
      if (c.workspaceName) workspaceSet.add(c.workspaceName);
    }

    // Helper: does dateKey fall in active time window?
    const inActiveWindow = (dk) => {
      if (!dk) return false;
      if (selectedDay) return dk === selectedDay;
      if (!rangeStartKey) return true;
      return dk >= rangeStartKey;
    };

    const windowCount = (entry) => {
      if (!entry) return 0;
      if (range === 'all' && !selectedDay) return entry.count || 0;
      if (isWeeklyRange) {
        if (!entry.buckets || typeof entry.buckets !== 'object') return 0;
        let total = 0;
        for (const [bKey, value] of Object.entries(entry.buckets)) {
          const sep = bKey.indexOf('|');
          if (sep <= 0) continue;
          const sliceMs = Number(bKey.slice(0, sep));
          const pool = bKey.slice(sep + 1);
          if (!inWeeklySelection(sliceMs, SLICE_MS, pool)) continue;
          total += typeof value === 'number' ? value : (value?.count || 0);
        }
        return total;
      }
      if (!entry.daily || typeof entry.daily !== 'object') return 0;
      let total = 0;
      for (const [dk, value] of Object.entries(entry.daily)) {
        if (!inActiveWindow(dk)) continue;
        total += typeof value === 'number' ? value : (value?.count || 0);
      }
      return total;
    };

    const windowFailed = (entry) => {
      if (!entry) return 0;
      if (range === 'all' && !selectedDay) return entry.failed || 0;
      if (isWeeklyRange) {
        if (!entry.buckets || typeof entry.buckets !== 'object') return 0;
        let total = 0;
        for (const [bKey, value] of Object.entries(entry.buckets)) {
          const sep = bKey.indexOf('|');
          if (sep <= 0) continue;
          const sliceMs = Number(bKey.slice(0, sep));
          const pool = bKey.slice(sep + 1);
          if (inWeeklySelection(sliceMs, SLICE_MS, pool) && value && typeof value === 'object') {
            total += value.failed || 0;
          }
        }
        return total;
      }
      if (!entry.daily || typeof entry.daily !== 'object') return 0;
      let total = 0;
      for (const [dk, value] of Object.entries(entry.daily)) {
        if (inActiveWindow(dk) && value && typeof value === 'object') {
          total += value.failed || 0;
        }
      }
      return total;
    };

    const rootConvsCount = allConvs.filter(c => !(c.isSubagent || c.parentConversationId || (c.nestingDepth || 0) > 0)).length;

    // Aggregate KPI, rankings, composition, charts, and filtered session cards
    const kpi = {
      billableTokens: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 0,
      cost: 0,
      cacheHitRate: 0,
      sessionsCount: 0,
      subagentsCount: 0,
      subagentBillableTokens: 0,
      subagentCost: 0,
      turnsCount: 0,
      requestsCount: 0,
      toolCallsCount: 0,
      toolDurationMs: 0,
      activeDurationMs: 0,
    };

    const timingAgg = {
      modelMs: 0,
      toolMs: 0,
      overheadMs: 0,
      totalActiveMs: 0,
      streamingMs: 0,
      streamingOutputTokens: 0,
      ttftMs: 0,
      ttftSamples: 0,
    };

    const projectAgg = new Map();
    const skillAgg = new Map();
    const toolAgg = new Map();
    const cmdAgg = new Map();
    const compAgg = {
      systemBase: 0,
      toolDefs: 0,
      user: 0,
      injected: 0,
      skills: 0,
      thinking: 0,
      assistant: 0,
      tools: 0,
      media: 0,
      other: 0,
    };

    const matchingSessions = [];
    const subagentRollupByRoot = new Map();
    let kpiCacheEligibleInput = 0;
    let kpiCacheEligibleRead = 0;

    for (const c of allConvs) {
      if (workspaceFilter && c.workspaceName !== workspaceFilter) continue;
      const isSub = Boolean(c.isSubagent || c.parentConversationId || (c.nestingDepth || 0) > 0);

      // Contribute to 7-day chart & 56-day heatmap (non-weekly uses c.daily; weekly uses official slices below)
      if (!isWeeklyRange) {
        for (const [dk, dObj] of Object.entries(c.daily || {})) {
          const c7 = chart7Map.get(dk);
          if (c7) {
            c7.tokens += dObj.billableTokens || 0;
            c7.cost += dObj.cost || 0;
            c7.requests += dObj.requests || 0;
          }
          const hm = heatmapMap.get(dk);
          if (hm) {
            hm.tokens += dObj.billableTokens || 0;
            hm.cost += dObj.cost || 0;
            hm.requests += dObj.requests || 0;
            if (!isSub && ((dObj.billableTokens || 0) > 0 || (dObj.requests || 0) > 0)) {
              hm.sessions++;
            }
          }
        }
      } else {
        const passesInteractiveFilters =
          (!skillFilter || windowCount(c.skills?.[skillFilter]) > 0) &&
          (!toolFilter || windowCount(c.tools?.[toolFilter]) > 0) &&
          (!cmdFilter || windowCount(c.commands?.[cmdFilter]) > 0) &&
          (!searchQ || `${c.title} ${c.id} ${c.workspaceName} ${c.workspacePath} ${c.latestModel}`.toLowerCase().includes(searchQ));
        if (passesInteractiveFilters) {
          const seenHmDays = new Set();
          for (const sl of c.slices || []) {
            if (weeklyQuota?.source === 'official' && inPoolOwnWeeklyCycle(sl.t, SLICE_MS, sl.p)) {
              const pu = weeklyPoolUsage[sl.p] || (weeklyPoolUsage[sl.p] = { billableTokens: 0, cost: 0, requests: 0 });
              pu.billableTokens += sl.bill || 0;
              pu.cost += sl.cost || 0;
              pu.requests += sl.req || 0;
            }
            if (!inWeeklyWindow(sl.t, SLICE_MS, sl.p)) continue;
            const dk = resolveWeeklySliceDateKey(sl.t, SLICE_MS, sl.p);
            const c7 = chart7Map.get(dk);
            if (c7) {
              c7.tokens += sl.bill || 0;
              c7.cost += sl.cost || 0;
              c7.requests += sl.req || 0;
            }
            const hm = heatmapMap.get(dk);
            if (hm) {
              hm.tokens += sl.bill || 0;
              hm.cost += sl.cost || 0;
              hm.requests += sl.req || 0;
              if (!isSub && ((sl.bill || 0) > 0 || (sl.req || 0) > 0) && !seenHmDays.has(dk)) {
                seenHmDays.add(dk);
                hm.sessions++;
              }
            }
          }
        }
      }

      // Check whether this conversation had activity in the selected range/day
      let rangeBillable = 0;
      let rangeInput = 0;
      let rangeCache = 0;
      let rangeCacheCreation = 0;
      let rangeCacheEligIn = 0;
      let rangeCacheEligRead = 0;
      let rangeOutput = 0;
      let rangeCost = 0;
      let rangeRequests = 0;
      let rangeTurns = 0;
      let rangeToolCalls = 0;
      let hasActivityInWindow = false;

      if (range === 'all' && !selectedDay) {
        hasActivityInWindow = true;
        rangeBillable = c.totalBillableTokens;
        rangeInput = c.totalInputTokens;
        rangeCache = c.totalCacheReadTokens;
        rangeCacheCreation = c.totalCacheCreationTokens || 0;
        rangeCacheEligIn = c.cacheEligibleInputTokens ?? c.totalInputTokens;
        rangeCacheEligRead = c.cacheEligibleReadTokens ?? c.totalCacheReadTokens;
        rangeOutput = c.totalOutputTokens;
        rangeCost = c.totalCost;
        rangeRequests = c.requestsCount;
        rangeTurns = c.turnsCount;
        rangeToolCalls = c.toolCallsCount;
      } else if (isWeeklyRange) {
        for (const sl of c.slices || []) {
          if (inWeeklySelection(sl.t, SLICE_MS, sl.p)) {
            hasActivityInWindow = true;
            rangeBillable += sl.bill || 0;
            rangeInput += sl.in || 0;
            rangeCache += sl.cr || 0;
            rangeCacheCreation += sl.cc || 0;
            rangeCacheEligIn += sl.ceIn || 0;
            rangeCacheEligRead += sl.ceCr || 0;
            rangeOutput += sl.out || 0;
            rangeCost += sl.cost || 0;
            rangeRequests += sl.req || 0;
            rangeTurns += sl.turns || 0;
            rangeToolCalls += sl.tools || 0;
          }
        }
      } else {
        for (const [dk, dObj] of Object.entries(c.daily || {})) {
          if (inActiveWindow(dk)) {
            hasActivityInWindow = true;
            rangeBillable += dObj.billableTokens || 0;
            rangeInput += dObj.inputTokens || 0;
            rangeCache += dObj.cacheReadTokens || 0;
            rangeCacheCreation += dObj.cacheCreationTokens || 0;
            rangeCacheEligIn += dObj.cacheEligibleInput ?? dObj.inputTokens ?? 0;
            rangeCacheEligRead += dObj.cacheEligibleRead ?? dObj.cacheReadTokens ?? 0;
            rangeOutput += dObj.outputTokens || 0;
            rangeCost += dObj.cost || 0;
            rangeRequests += dObj.requests || 0;
            rangeTurns += dObj.turns || 0;
            rangeToolCalls += dObj.toolCalls || 0;
          }
        }
      }

      if (!hasActivityInWindow) continue;

      // Aggregate rankings (before skill/tool/cmd click filters so the ranking cards stay interactive)
      for (const [name, info] of Object.entries(c.skills || {})) {
        const count = windowCount(info);
        if (count <= 0) continue;
        const prev = skillAgg.get(name) || { name, count: 0, sessions: 0, lastUsedMs: 0 };
        prev.count += count;
        prev.sessions++;
        prev.lastUsedMs = Math.max(prev.lastUsedMs, info.lastUsedMs || c.lastMs);
        skillAgg.set(name, prev);
      }
      for (const [name, info] of Object.entries(c.tools || {})) {
        const count = windowCount(info);
        if (count <= 0) continue;
        const prev = toolAgg.get(name) || { name, count: 0, sessions: 0, lastUsedMs: 0 };
        prev.count += count;
        prev.sessions++;
        prev.lastUsedMs = Math.max(prev.lastUsedMs, info.lastUsedMs || c.lastMs);
        toolAgg.set(name, prev);
      }
      for (const [name, info] of Object.entries(c.commands || {})) {
        const count = windowCount(info);
        if (count <= 0) continue;
        const prev = cmdAgg.get(name) || { name, count: 0, failed: 0, sessions: 0, lastUsedMs: 0 };
        prev.count += count;
        prev.failed += windowFailed(info);
        prev.sessions++;
        prev.lastUsedMs = Math.max(prev.lastUsedMs, info.lastUsedMs || c.lastMs);
        cmdAgg.set(name, prev);
      }

      // Apply card-level interactive filters (skill, tool, cmd, search)
      if (skillFilter && windowCount(c.skills?.[skillFilter]) <= 0) continue;
      if (toolFilter && windowCount(c.tools?.[toolFilter]) <= 0) continue;
      if (cmdFilter && windowCount(c.commands?.[cmdFilter]) <= 0) continue;
      if (searchQ) {
        const hay = `${c.title} ${c.id} ${c.workspaceName} ${c.workspacePath} ${c.latestModel}`.toLowerCase();
        if (!hay.includes(searchQ)) continue;
      }

      // Accumulate KPIs (include all real root + subagent usage; count only root user sessions)
      kpi.billableTokens += rangeBillable;
      kpi.inputTokens += rangeInput;
      kpi.cacheReadTokens += rangeCache;
      kpi.cacheCreationTokens += rangeCacheCreation;
      kpi.outputTokens += rangeOutput;
      kpiCacheEligibleInput += rangeCacheEligIn;
      kpiCacheEligibleRead += rangeCacheEligRead;
      kpi.cost += rangeCost;
      kpi.requestsCount += rangeRequests;
      kpi.toolCallsCount += rangeToolCalls;

      const projName = c.workspaceName || 'Workspace';
      const prevProj = projectAgg.get(projName) || { name: projName, count: 0, tokens: 0, lastUsedMs: 0 };
      prevProj.tokens += rangeBillable;
      prevProj.lastUsedMs = Math.max(prevProj.lastUsedMs, c.lastMs || 0);
      if (!isSub) prevProj.count += 1;
      projectAgg.set(projName, prevProj);

      // Scale billable composition & timing buckets to range ratio
      const ratio = c.totalBillableTokens > 0
        ? rangeBillable / c.totalBillableTokens
        : (rangeRequests > 0 && c.requestsCount > 0 ? rangeRequests / c.requestsCount : 0);
      kpi.activeDurationMs += Math.round((c.activeDurationMs || 0) * ratio);
      kpi.toolDurationMs += Math.round((c.toolDurationMs || 0) * ratio);
      timingAgg.modelMs += Math.round((c.modelDurationMs || 0) * ratio);
      timingAgg.toolMs += Math.round((c.toolDurationMs || 0) * ratio);
      timingAgg.overheadMs += Math.round((c.overheadDurationMs || 0) * ratio);
      timingAgg.totalActiveMs += Math.round((c.activeDurationMs || 0) * ratio);
      timingAgg.streamingMs += Math.round((c.streamingDurationMs || 0) * ratio);
      timingAgg.streamingOutputTokens += Math.round((c.streamingOutputTokens || 0) * ratio);
      timingAgg.ttftMs += Math.round((c.ttftDurationMs || 0) * ratio);
      timingAgg.ttftSamples += Math.round((c.ttftSamples || 0) * ratio);
      for (const k of Object.keys(compAgg)) {
        compAgg[k] += Math.round((c.billableBuckets?.[k] || 0) * ratio);
      }

      if (isSub) {
        kpi.subagentsCount += 1;
        kpi.subagentBillableTokens += rangeBillable;
        kpi.subagentCost += rangeCost;
        const rootId = resolveRootConversationId(c, convsMap);
        if (rootId) {
          const prevRollup = subagentRollupByRoot.get(rootId) || {
            count: 0,
            billableTokens: 0,
            cost: 0,
            requestsCount: 0,
          };
          prevRollup.count += 1;
          prevRollup.billableTokens += rangeBillable;
          prevRollup.cost += rangeCost;
          prevRollup.requestsCount += rangeRequests;
          subagentRollupByRoot.set(rootId, prevRollup);
        }
        continue;
      }

      kpi.sessionsCount++;
      kpi.turnsCount += rangeTurns;

      matchingSessions.push({
        id: c.id,
        title: c.title,
        workspaceName: c.workspaceName,
        workspacePath: c.workspacePath,
        status: c.status,
        lastMs: c.lastMs,
        latestModel: c.latestModel,
        latestModelLabel: c.latestModelLabel,
        contextWindow: c.contextWindow,
        nativeContextWindow: c.nativeContextWindow,
        contextSource: c.contextSource || 'transcript',
        tokenSource: c.tokenSource || 'estimated',
        tokenSourceReason: c.tokenSourceReason || '',
        observation: c.observation || null,
        latestPromptTokens: c.latestPromptTokens,
        windowUsagePct: c.windowUsagePct,
        turnsCount: range === 'all' && !selectedDay ? c.turnsCount : rangeTurns,
        requestsCount: range === 'all' && !selectedDay ? c.requestsCount : rangeRequests,
        checkpointsCount: c.checkpointsCount || 0,
        toolCallsCount: rangeToolCalls,
        billableTokens: rangeBillable,
        cacheHitRate: rangeCacheEligIn + rangeCacheEligRead > 0 ? rangeCacheEligRead / (rangeCacheEligIn + rangeCacheEligRead) : c.cacheHitRate,
        cost: rangeCost,
        activeDurationMs: Math.round((c.activeDurationMs || 0) * ratio),
        latestComposition: c.latestComposition,
      });
    }

    for (const s of matchingSessions) {
      const rollup = subagentRollupByRoot.get(s.id);
      s.subagentsCount = rollup ? rollup.count : 0;
      s.subagentBillableTokens = rollup ? rollup.billableTokens : 0;
      s.subagentCost = rollup ? rollup.cost : 0;
      s.subagentRequestsCount = rollup ? rollup.requestsCount : 0;
      s.familyBillableTokens = (s.billableTokens || 0) + s.subagentBillableTokens;
      s.familyCost = (s.cost || 0) + s.subagentCost;
    }

    const totalPromptKpi = kpiCacheEligibleInput + kpiCacheEligibleRead;
    kpi.cacheHitRate = totalPromptKpi > 0 ? kpiCacheEligibleRead / totalPromptKpi : 0;

    matchingSessions.sort((a, b) => {
      if (sortBy === 'tokens') return (b.familyBillableTokens ?? b.billableTokens) - (a.familyBillableTokens ?? a.billableTokens);
      if (sortBy === 'context') return b.latestPromptTokens - a.latestPromptTokens;
      if (sortBy === 'cost') return (b.familyCost ?? b.cost) - (a.familyCost ?? a.cost);
      return (b.lastMs || 0) - (a.lastMs || 0);
    });

    const sortRank = (m) =>
      [...m.values()].sort((a, b) => b.count - a.count || b.lastUsedMs - a.lastUsedMs).slice(0, 20);
    const sortedProjects = [...projectAgg.values()].sort((a, b) => b.tokens - a.tokens || b.count - a.count);

    const endToEndTokensPerSec = timingAgg.modelMs > 0
      ? Math.round((kpi.outputTokens / (timingAgg.modelMs / 1000)) * 10) / 10
      : 0;
    const hasStreamingSpeed = timingAgg.streamingMs >= MIN_STREAM_MS && timingAgg.streamingOutputTokens >= MIN_OUTPUT_TOKENS_FOR_SPEED;
    const outputTokensPerSec = hasStreamingSpeed
      ? Math.round((timingAgg.streamingOutputTokens / (timingAgg.streamingMs / 1000)) * 10) / 10
      : endToEndTokensPerSec;
    const avgTtftMs = timingAgg.ttftSamples > 0 ? Math.round(timingAgg.ttftMs / timingAgg.ttftSamples) : 0;
    const speedSource = hasStreamingSpeed ? 'streaming' : 'estimated';

    const weeklyQuotaPayload = isWeeklyRange && weeklyQuota
      ? {
          ...weeklyQuota,
          poolUsage: weeklyPoolUsage,
          pools: (weeklyQuota.pools || []).map(p => ({
            ...p,
            cycleBillableTokens: weeklyPoolUsage[p.pool]?.billableTokens ?? 0,
            cycleCost: weeklyPoolUsage[p.pool]?.cost ?? 0,
            cycleRequests: weeklyPoolUsage[p.pool]?.requests ?? 0,
          })),
        }
      : weeklyQuota;

    return {
      generatedAt: Date.now(),
      range,
      quotaPool: isWeeklyRange && weeklyQuota ? weeklyQuota.selectedPool : 'all',
      weeklyQuota: weeklyQuotaPayload,
      quotaOverview,
      selectedDay,
      workspaces: [...workspaceSet].sort(),
      kpi,
      timing: {
        ...timingAgg,
        avgTtftMs,
        outputTokensPerSec,
        endToEndTokensPerSec,
        speedSource,
      },
      chartMeta,
      chart7Days,
      heatmap56,
      rankings: {
        projects: sortedProjects,
        skills: sortRank(skillAgg),
        tools: sortRank(toolAgg),
        commands: sortRank(cmdAgg),
      },
      composition: compAgg,
      sessions: matchingSessions,
      totalSessionsAll: rootConvsCount,
      totalSubagentsAll: Math.max(0, allConvs.length - rootConvsCount),
    };
  }
}
