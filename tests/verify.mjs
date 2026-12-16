import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { PLUGIN_VERSION } from '../sidecars/context_panel/lib/env.mjs';
import { clearLsCache, getGeneratorMetadata, getUserQuotaSummary, getUserStatus } from '../sidecars/context_panel/lib/ls-rpc.mjs';
import { ProjectionStore } from '../sidecars/context_panel/lib/projection.mjs';
import { createRouter, startStandaloneServer } from '../sidecars/context_panel/lib/router.mjs';
import { clearGitBranchCache, resolveGitBranch } from '../sidecars/context_panel/lib/git-branch.mjs';
import { buildHudSnapshot } from '../sidecars/context_panel/lib/hud-snapshot.mjs';
import { buildManualLaunchCommand, isAntigravityMainTarget, readDevToolsPort, resolveDevToolsPortFile } from '../sidecars/context_panel/lib/cdp-client.mjs';
import { HUD_BINDING_NAME, createNativeHudHost } from '../sidecars/context_panel/lib/native-hud-host.mjs';
import vm from 'node:vm';
import { buildNativeHudScript } from '../sidecars/context_panel/lib/native-hud-script.mjs';
import {
  classifyCacheStart,
  evaluateCallSpeed,
  isBufferedBurst,
  officialCompositionWithSplit,
  officialFixedTotals,
  parseDurationMs,
  parseOfficialContext,
} from '../sidecars/context_panel/lib/official-context.mjs';
import { analyzeSession, SessionDetailStore } from '../sidecars/context_panel/lib/session-detail.mjs';
import {
  WEEKLY_WINDOW_MS,
  inferModelQuotaPool,
  parseUserQuotaSummary,
  resolveWeeklyQuotaWindow,
} from '../sidecars/context_panel/lib/quota.mjs';
import {
  QuotaRunwayTracker,
  buildQuotaOverview,
  computeBillingRenewal,
  parseUserStatus,
  resolveQuotaWindowView,
} from '../sidecars/context_panel/lib/quota-runway.mjs';
import { estimateStepCost, resolveModelMeta } from '../sidecars/context_panel/lib/pricing.mjs';
import { annotateCacheDiagnostics, buildContextObservation, resolveStepBilling } from '../sidecars/context_panel/lib/observation.mjs';
import {
  compareSemver,
  createUpdater,
  extractZip,
  installBundle,
  normalizeRelease,
  parseChecksums,
  parseSemver,
} from '../sidecars/context_panel/lib/updater.mjs';
import { DEFAULT_PREFS, sanitizePrefs, savePrefs } from '../sidecars/context_panel/lib/prefs.mjs';
import { countLines, estimateTokens } from '../sidecars/context_panel/lib/tokenizer.mjs';
import { parseToolResultContent } from '../sidecars/context_panel/lib/parser.mjs';
import { readConversationMetaMap } from '../sidecars/context_panel/lib/sqlite-meta.mjs';

const TEST_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let value = i;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[i] = value >>> 0;
  }
  return table;
})();

function testCrc32(buffer) {
  let value = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) value = TEST_CRC_TABLE[(value ^ buffer[i]) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function makeTestZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const nameBuffer = Buffer.from(name, 'utf8');
    const content = Buffer.from(text, 'utf8');
    const compressed = deflateRawSync(content);
    const checksum = testCrc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuffer, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuffer);
    offset += local.length + nameBuffer.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

async function run() {
  // 0a. Updater primitives: semver, checksums, prefs, safe ZIP extraction
  assert.equal(parseSemver('v0.1.6').normalized, '0.1.6');
  assert.ok(compareSemver('0.1.6', '0.1.5') > 0);
  assert.equal(compareSemver('0.1.6', '0.1.6'), 0);
  assert.ok(compareSemver('0.1.6', '0.1.7') < 0);
  assert.ok(compareSemver('1.0.0-beta.2', '1.0.0-beta.1') > 0);
  assert.ok(compareSemver('1.0.0', '1.0.0-beta.9') > 0);
  assert.equal(parseChecksums(`${'a'.repeat(64)}  agy-context-0.1.6.zip\n`).get('agy-context-0.1.6.zip'), 'a'.repeat(64));
  assert.equal(DEFAULT_PREFS.autoCheckUpdates, true);
  assert.equal(DEFAULT_PREFS.themeMode, 'auto');
  for (const mode of ['auto', 'dark', 'light', 'hc']) {
    assert.equal(sanitizePrefs({ themeMode: mode }).themeMode, mode);
  }
  for (const badMode of ['solarized', '', null, 42]) {
    assert.equal(sanitizePrefs({ themeMode: badMode }).themeMode, 'auto');
  }
  assert.equal(sanitizePrefs({ autoCheckUpdates: false }).autoCheckUpdates, false);
  assert.equal(sanitizePrefs({ updateProxy: '127.0.0.1:7890' }).updateProxy, 'http://127.0.0.1:7890');
  assert.equal(sanitizePrefs({ updateProxy: 'file:///tmp/proxy' }).updateProxy, '');
  const fallbackRel = normalizeRelease({ tag_name: 'v0.1.7' }, '0.1.6');
  assert.equal(fallbackRel.assetUrl, 'https://github.com/answer-mjh/agy-context/releases/download/v0.1.7/agy-context-0.1.7.zip');
  assert.equal(fallbackRel.checksumsUrl, 'https://github.com/answer-mjh/agy-context/releases/download/v0.1.7/SHA256SUMS.txt');
  assert.equal(fallbackRel.updateAvailable, true);

  const zipRoot = mkdtempSync(join(tmpdir(), 'agy-context-zip-'));
  try {
    const zip = makeTestZip([
      ['agy-context-0.1.6/plugin.json', '{"name":"agy-context","version":"0.1.6"}'],
      ['agy-context-0.1.6/sidecars/context_panel/main.mjs', 'console.log("update")'],
    ]);
    const extracted = extractZip(zip, join(zipRoot, 'ok'));
    assert.equal(extracted.entries.length, 2);
    assert.ok(existsSync(join(zipRoot, 'ok', 'agy-context-0.1.6', 'plugin.json')));
    const traversal = makeTestZip([['../escape.txt', 'nope']]);
    assert.throws(() => extractZip(traversal, join(zipRoot, 'bad')), /Unsafe ZIP entry/);
    console.log('[verify] Updater semver/checksum/ZIP safety OK');
  } finally {
    rmSync(zipRoot, { recursive: true, force: true });
  }

  const installRoot = mkdtempSync(join(tmpdir(), 'agy-context-install-'));
  const prevAllowUpdate = process.env.AGY_CONTEXT_ALLOW_SELF_UPDATE;
  const prevDataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  try {
    const target = join(installRoot, 'agy-context');
    const stage = join(installRoot, 'stage');
    mkdirSync(join(target, 'sidecars', 'context_panel'), { recursive: true });
    mkdirSync(join(stage, 'sidecars', 'context_panel'), { recursive: true });
    writeFileSync(join(target, 'plugin.json'), JSON.stringify({ name: 'agy-context', version: '0.1.5' }));
    writeFileSync(join(target, 'sidecars', 'context_panel', 'main.mjs'), 'old');
    writeFileSync(join(target, 'sidecars', 'context_panel', 'sidecar.json'), '{}');
    writeFileSync(join(stage, 'plugin.json'), JSON.stringify({ name: 'agy-context', version: '0.1.6' }));
    writeFileSync(join(stage, 'sidecars', 'context_panel', 'main.mjs'), 'new');
    writeFileSync(join(stage, 'sidecars', 'context_panel', 'sidecar.json'), '{}');
    process.env.AGY_CONTEXT_ALLOW_SELF_UPDATE = '1';
    process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = join(installRoot, 'data');
    const installed = installBundle(stage, target);
    const manifest = JSON.parse(readFileSync(join(target, 'plugin.json'), 'utf8'));
    assert.equal(manifest.version, '0.1.6');
    assert.equal(readFileSync(join(target, 'sidecars', 'context_panel', 'main.mjs'), 'utf8'), 'new');
    assert.ok(existsSync(installed.backupDir), 'update backup should be preserved');
    // Cached update status must reconcile against currentVersion after upgrade
    savePrefs({
      lastUpdateCheck: {
        checkedAt: Date.now(),
        status: 'update_available',
        currentVersion: '0.1.5',
        latestVersion: '0.1.6',
        tagName: 'v0.1.6',
        updateAvailable: true,
        installable: true,
      },
    });
    const reconciledStatus = createUpdater({ currentVersion: '0.1.6', pluginRoot: target }).getStatus();
    assert.equal(reconciledStatus.status, 'up_to_date');
    assert.equal(reconciledStatus.updateAvailable, false);
    console.log('[verify] Updater install/swap/backup & 304 reconciliation OK');
  } finally {
    if (prevAllowUpdate === undefined) delete process.env.AGY_CONTEXT_ALLOW_SELF_UPDATE;
    else process.env.AGY_CONTEXT_ALLOW_SELF_UPDATE = prevAllowUpdate;
    if (prevDataDir === undefined) delete process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
    else process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = prevDataDir;
    rmSync(installRoot, { recursive: true, force: true });
  }

  // 0. Unit checks for official streamingDuration & TTFT parsing
  assert.ok(Math.abs(parseDurationMs('7.574362700s') - 7574.3627) < 0.01);
  assert.equal(parseDurationMs({ seconds: 2, nanos: 500_000_000 }), 2500);
  assert.equal(parseDurationMs('-1s'), 0);
  const parsedTiming = parseOfficialContext([
    {
      stepIndices: [1],
      chatModel: {
        model: 'MODEL_PLACEHOLDER_M532',
        streamingDuration: '7.574362700s',
        timeToFirstToken: '10.668614500s',
        usage: { inputTokens: '3597', cacheReadTokens: '392366', cacheCreationTokens: '4037', outputTokens: '1310' },
      },
    },
    {
      stepIndices: [2],
      chatModel: {
        model: 'MODEL_PLACEHOLDER_M532',
        streamingDuration: '0.00158s',
        timeToFirstToken: '0.5s',
        usage: { inputTokens: '0', cacheReadTokens: '0', outputTokens: '401' },
      },
    },
  ]);
  assert.ok(parsedTiming?.timing?.byStep?.get(1));
  assert.equal(parsedTiming.timing.totals.samples, 1);
  assert.equal(parsedTiming.timing.totals.streamingOutputTokens, 1310);
  assert.equal(parsedTiming.timing.totals.latestOutputTokensPerSec, 173);
  assert.equal(
    Math.round(parsedTiming.timing.totals.streamingOutputTokens / (parsedTiming.timing.totals.streamingMsExact / 1000)),
    173
  );
  assert.ok(Math.abs(parsedTiming.cache.cacheHitRate - 392366 / (3597 + 392366 + 4037)) < 1e-6);
  console.log('[verify] Official streamingDuration/TTFT/cache parsing OK');

  // 0b. Post-compaction context drop unit test (CHECKPOINT after latest PLANNER_RESPONSE)
  const staleOfficial = parseOfficialContext([
    {
      stepIndices: [2],
      chatModel: {
        model: 'MODEL_PLACEHOLDER_M532',
        usage: { inputTokens: '10000', cacheReadTokens: '390000', outputTokens: '500' },
        chatStartMetadata: {
          contextWindowMetadata: {
            estimatedTokensUsed: 400000,
            maxContextTokens: 512000,
            tokenBreakdown: {
              groups: [
                { type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 15000 },
                { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: 385000 },
              ],
            },
          },
        },
      },
    },
  ]);
  const postCompactAnalyzed = analyzeSession(
    'post-compact-test',
    {
      mtimeMs: Date.now(),
      size: 1234,
      isFull: true,
      steps: [
        {
          stepIndex: 1,
          turnIndex: 1,
          type: 'USER_INPUT',
          createdAt: '2026-11-27T04:00:00Z',
          createdMs: 1700000000000,
          cleanText: 'hi',
          rawText: 'hi',
          tokensEst: 100,
          mediaTokensEst: 0,
        },
        {
          stepIndex: 2,
          turnIndex: 1,
          type: 'PLANNER_RESPONSE',
          createdAt: '2026-11-27T04:00:05Z',
          createdMs: 1700000005000,
          model: 'gemini-4-neon-high',
          modelLabel: 'Gemini',
          contextWindow: 512000,
          maxOutput: 65536,
          inputTokens: 10000,
          cacheReadTokens: 390000,
          outputTokens: 500,
          totalPromptTokens: 400000,
          totalBillableTokens: 400500,
          cost: 0.1,
          thinkingTokensEst: 100,
          answerTokensEst: 400,
          toolCallTokensEst: 0,
          toolCalls: [],
        },
        {
          stepIndex: 3,
          turnIndex: 1,
          type: 'CHECKPOINT',
          createdAt: '2026-11-27T04:01:00Z',
          createdMs: 1700000060000,
          tokensEst: 5800,
          inputTokens: 410000,
          cacheReadTokens: 0,
          outputTokens: 3000,
          totalPromptTokens: 410000,
          totalBillableTokens: 413000,
          cost: 0.2,
          content: 'Summary',
        },
      ],
    },
    { title: 'compact-test' },
    staleOfficial
  );
  assert.equal(postCompactAnalyzed._compactedAfterLatestPlanner, true);
  assert.ok(
    postCompactAnalyzed.currentContext.composition.total > 0 &&
    postCompactAnalyzed.currentContext.composition.total <= 25000,
    `Expected post-compact context <= 25000, got ${postCompactAnalyzed.currentContext.composition.total}`
  );
  assert.ok(postCompactAnalyzed.currentContext.usagePct < 10);
  assert.equal(
    postCompactAnalyzed.currentContext.actual.totalPromptTokens,
    postCompactAnalyzed.currentContext.composition.total
  );
  assert.ok(
    Math.abs(postCompactAnalyzed.stats.tokens.cacheHitRate - 390000 / 400000) < 1e-6,
    `Expected cacheHitRate to exclude CHECKPOINT (0.975), got ${postCompactAnalyzed.stats.tokens.cacheHitRate}`
  );
  assert.equal(postCompactAnalyzed.stats.tokens.billableTotal, 813500);
  assert.equal(postCompactAnalyzed.stats.tokens.planner?.billableTotal, 400500);
  assert.equal(postCompactAnalyzed.stats.tokens.compaction?.billableTotal, 413000);
  assert.equal(
    postCompactAnalyzed.stats.tokens.planner.billableTotal +
      postCompactAnalyzed.stats.tokens.compaction.billableTotal,
    postCompactAnalyzed.stats.tokens.billableTotal
  );
  assert.equal(postCompactAnalyzed.timeline.checkpoints?.length, 1);
  assert.equal(postCompactAnalyzed.timeline.checkpoints?.[0]?.isCheckpoint, true);
  assert.equal(postCompactAnalyzed.modelUsage?.compaction?.calls, 1);
  assert.ok(
    Math.abs((postCompactAnalyzed.stats?.context?.cost || 0) - (postCompactAnalyzed.modelUsage?.totalCost || 0)) < 1e-9,
    'post-compact stats.context.cost must match modelUsage.totalCost'
  );
  assert.equal(postCompactAnalyzed.observation?.tokenSource, 'estimated');
  assert.equal(postCompactAnalyzed.observation?.tokenSourceReason, 'post_compaction_estimate');
  assert.equal(postCompactAnalyzed.observation?.usedTokens, postCompactAnalyzed.currentContext.composition.total);
  console.log(`[verify] Post-compaction context reset OK: ${postCompactAnalyzed.currentContext.composition.total} tokens`);

  // 0b-1b. Official context alignment (actual usage vs heuristic estimate)
  const COMP_KEYS = [
    'systemBase', 'toolDefs', 'tools', 'user', 'injected',
    'skills', 'assistant', 'thinking', 'media', 'other',
  ];
  const assertCompositionConserved = (comp, expectedTotal, label) => {
    assert.equal(comp.total, expectedTotal, `${label}: total mismatch`);
    let sum = 0;
    for (const k of COMP_KEYS) {
      assert.ok(Number.isInteger(comp[k]) && comp[k] >= 0, `${label}: bucket ${k} invalid (${comp[k]})`);
      sum += comp[k];
    }
    assert.equal(sum, expectedTotal, `${label}: 10-bucket sum (${sum}) !== total (${expectedTotal})`);
  };

  // Case 1: Actual usage > heuristic estimate (including latest outputTokens)
  const alignHigh = parseOfficialContext([
    {
      stepIndices: [267],
      chatModel: {
        model: 'claude-opus-4-6',
        usage: { inputTokens: '3489', cacheReadTokens: '99925', outputTokens: '2400' },
        chatStartMetadata: {
          contextWindowMetadata: {
            estimatedTokensUsed: 98653,
            maxContextTokens: 512000,
            tokenBreakdown: {
              groups: [
                { type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 12000 },
                { type: 'TOKEN_TYPE_TOOLS', numTokens: 18000 },
                { type: 'TOKEN_TYPE_SKILLS', numTokens: 6500 },
                { type: 'TOKEN_TYPE_RULES', numTokens: 8153 },
                {
                  type: 'TOKEN_TYPE_CHAT_MESSAGES',
                  numTokens: 54000,
                  children: [
                    { name: '0: USER_INPUT', numTokens: 10000 },
                    { name: '1: PLANNER_RESPONSE', numTokens: 20000 },
                    { name: '2: TOOL_RESULT', numTokens: 24000 },
                  ],
                },
              ],
            },
          },
        },
      },
    },
  ]);
  assert.equal(alignHigh.usedTokens, 105814);
  assert.equal(alignHigh.estimatedTokensUsed, 98653);
  assert.equal(alignHigh.latestOutputTokens, 2400);
  assertCompositionConserved(alignHigh.composition, 105814, 'alignHigh');
  const alignHighSplit = officialCompositionWithSplit(alignHigh, { media: 0 });
  assertCompositionConserved(alignHighSplit, 105814, 'alignHighSplit');

  // Case 2: Actual usage significantly lower than heuristic estimate (proportional scaling, no zeroed injected / negative buckets)
  const alignLow = parseOfficialContext([
    {
      stepIndices: [12],
      chatModel: {
        model: 'claude-opus-4-6',
        usage: { inputTokens: '2000', cacheReadTokens: '25790', outputTokens: '410' },
        chatStartMetadata: {
          contextWindowMetadata: {
            estimatedTokensUsed: 35814,
            maxContextTokens: 512000,
            tokenBreakdown: {
              groups: [
                { type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 3491 },
                { type: 'TOKEN_TYPE_TOOLS', numTokens: 11433 },
                { type: 'TOKEN_TYPE_SKILLS', numTokens: 5499 },
                { type: 'TOKEN_TYPE_RULES', numTokens: 7490 },
                {
                  type: 'TOKEN_TYPE_CHAT_MESSAGES',
                  numTokens: 7901,
                  children: [
                    { name: '0: USER_INPUT', numTokens: 2500 },
                    { name: '1: PLANNER_RESPONSE', numTokens: 3401 },
                    { name: '2: TOOL_RESULT', numTokens: 2000 },
                  ],
                },
              ],
            },
          },
        },
      },
    },
  ]);
  assert.equal(alignLow.usedTokens, 28200);
  assert.equal(alignLow.estimatedTokensUsed, 35814);
  assert.ok(alignLow.composition.injected > 0, `alignLow.composition.injected should remain > 0, got ${alignLow.composition.injected}`);
  assertCompositionConserved(alignLow.composition, 28200, 'alignLow');

  // Case 3: No prompt usage -> fallback to estimatedTokensUsed
  const alignFallback = parseOfficialContext([
    {
      stepIndices: [1],
      chatModel: {
        model: 'claude-opus-4-6',
        usage: {},
        chatStartMetadata: {
          contextWindowMetadata: {
            estimatedTokensUsed: 42000,
            maxContextTokens: 512000,
            tokenBreakdown: {
              groups: [
                { type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 10000 },
                { type: 'TOKEN_TYPE_TOOLS', numTokens: 15000 },
                { type: 'TOKEN_TYPE_RULES', numTokens: 7000 },
                {
                  type: 'TOKEN_TYPE_CHAT_MESSAGES',
                  numTokens: 10000,
                  children: [
                    { name: '0: USER_INPUT', numTokens: 4000 },
                    { name: '1: PLANNER_RESPONSE', numTokens: 6000 },
                  ],
                },
              ],
            },
          },
        },
      },
    },
  ]);
  assert.equal(alignFallback.usedTokens, 42000);
  assert.equal(alignFallback.latestOutputTokens, 0);
  assertCompositionConserved(alignFallback.composition, 42000, 'alignFallback');
  console.log('[verify] Official context alignment (actual usage vs heuristic estimate) OK');

  // 0b-2. Unified observation & shared step billing unit tests
  const obsMeasuredBd = buildContextObservation({
    subjectId: 's1',
    compactionLimit: 512000,
    nativeLimit: 1000000,
    usedTokens: 128000,
    official: { hasBreakdown: true, usedTokens: 128000, usage: { totalPromptTokens: 120000 } },
    compactedAfterLatestPlanner: false,
    measuredAt: 1700000000000,
  });
  assert.equal(obsMeasuredBd.tokenSource, 'measured');
  assert.equal(obsMeasuredBd.tokenSourceReason, 'official_breakdown');
  assert.ok(Math.abs(obsMeasuredBd.usagePct - 25) < 1e-6);
  const obsMeasuredUsage = buildContextObservation({
    subjectId: 's1',
    compactionLimit: 512000,
    usedTokens: 51200,
    official: { hasBreakdown: false, usedTokens: 0, usage: { totalPromptTokens: 51200 } },
    compactedAfterLatestPlanner: false,
  });
  assert.equal(obsMeasuredUsage.tokenSource, 'measured');
  assert.equal(obsMeasuredUsage.tokenSourceReason, 'official_usage');
  const obsTranscriptEst = buildContextObservation({
    subjectId: 's1',
    compactionLimit: 512000,
    usedTokens: 25600,
    official: null,
    compactedAfterLatestPlanner: false,
  });
  assert.equal(obsTranscriptEst.tokenSource, 'estimated');
  assert.equal(obsTranscriptEst.tokenSourceReason, 'transcript_estimate');
  const obsUnavailable = buildContextObservation({
    subjectId: 's1',
    compactionLimit: 512000,
    usedTokens: 0,
    official: null,
    compactedAfterLatestPlanner: true,
  });
  assert.equal(obsUnavailable.tokenSource, 'unavailable');
  assert.equal(obsUnavailable.tokenSourceReason, 'no_data');
  const stepBill = resolveStepBilling(
    { type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', inputTokens: 10, cacheReadTokens: 20, outputTokens: 5, createdAt: '2026-11-28T00:00:00Z' },
    { inputTokens: 100, cacheReadTokens: 900, cacheCreationTokens: 50, outputTokens: 20 }
  );
  assert.equal(stepBill.totalPromptTokens, 1050);
  assert.equal(stepBill.totalBillableTokens, 1070);
  console.log('[verify] Unified observation & resolveStepBilling unit checks OK');

  // 0b-3. Cache 5m TTL status & miss reason attribution unit tests
  const cacheSnaps = [
    { seq: 0, createdAt: '2026-11-30T00:00:00Z', canonicalModelKey: 'm-neon', historyEpoch: 0, actual: { totalPromptTokens: 1000, cacheStart: 'cold' } },
    { seq: 1, createdAt: '2026-11-30T00:01:00Z', canonicalModelKey: 'm-neon', historyEpoch: 0, actual: { totalPromptTokens: 2000, cacheStart: 'warm' } },
    { seq: 2, createdAt: '2026-11-30T00:04:20Z', canonicalModelKey: 'm-neon', historyEpoch: 0, actual: { totalPromptTokens: 3000, cacheStart: 'partial' } },
    { seq: 3, createdAt: '2026-11-30T00:10:00Z', canonicalModelKey: 'm-neon', historyEpoch: 0, actual: { totalPromptTokens: 4000, cacheStart: 'cold' } },
    { seq: 4, createdAt: '2026-11-30T00:10:10Z', canonicalModelKey: 'm-hydro', historyEpoch: 0, isRoleSwitch: true, isColdCacheSwitch: true, actual: { totalPromptTokens: 5000, cacheStart: 'cold' } },
    { seq: 5, createdAt: '2026-11-30T00:10:20Z', canonicalModelKey: 'm-hydro', historyEpoch: 1, isCompactionDrop: true, actual: { totalPromptTokens: 2500, cacheStart: 'cold' } },
  ];
  const ttlSummary = annotateCacheDiagnostics(cacheSnaps);
  assert.equal(cacheSnaps[0].cacheTtlStatus, 'first');
  assert.equal(cacheSnaps[0].cacheMissReason, 'first_turn');
  assert.equal(cacheSnaps[1].cacheTtlStatus, 'fresh');
  assert.equal(cacheSnaps[1].cacheMissReason, '');
  assert.equal(cacheSnaps[2].cacheTtlStatus, 'warning');
  assert.equal(cacheSnaps[2].idleGapSec, 200);
  assert.equal(cacheSnaps[2].cacheMissReason, 'ttl_warning');
  assert.equal(cacheSnaps[3].cacheTtlStatus, 'expired');
  assert.equal(cacheSnaps[3].idleGapSec, 340);
  assert.equal(cacheSnaps[3].cacheMissReason, 'ttl_expired');
  assert.equal(cacheSnaps[4].cacheMissReason, 'model_switch');
  assert.equal(cacheSnaps[5].cacheMissReason, 'compaction');
  assert.equal(ttlSummary.missSummary.first_turn, 1);
  assert.equal(ttlSummary.missSummary.ttl_warning, 1);
  assert.equal(ttlSummary.missSummary.ttl_expired, 1);
  assert.equal(ttlSummary.missSummary.model_switch, 1);
  assert.equal(ttlSummary.missSummary.compaction, 1);
  console.log('[verify] Cache 5m TTL & miss reason attribution unit checks OK');

  // 0c. Weekly quota parsing & window resolution unit tests
  assert.equal(inferModelQuotaPool('gemini-4-neon-high'), 'gemini');
  assert.equal(inferModelQuotaPool('claude-opus-4-6'), 'premium');
  assert.equal(inferModelQuotaPool('gpt-5.4'), 'premium');
  assert.equal(inferModelQuotaPool('custom-local-model'), 'other');

  const nowMs = Date.parse('2026-11-27T12:00:00Z');
  const parsedQuotaSingle = parseUserQuotaSummary({
    groups: [
      {
        displayName: 'Gemini Models',
        buckets: [
          { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.8, resetTime: '2026-11-27T16:00:00Z' },
          { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.6, resetTime: '2026-12-02T00:00:00Z' },
        ],
      },
      {
        displayName: 'Claude and GPT models',
        buckets: [
          { bucketId: '3p-5h', remainingFraction: 1, resetTime: '1970-01-01T00:00:00Z' },
          { bucketId: '3p-weekly', resetTime: '1970-01-01T00:00:00Z' },
        ],
      },
    ],
  });
  assert.ok(parsedQuotaSingle && parsedQuotaSingle.groups.length === 2);
  assert.equal(parsedQuotaSingle.groups[0].pool, 'gemini');
  assert.equal(parsedQuotaSingle.groups[1].pool, 'premium');
  assert.equal(parsedQuotaSingle.groups[1].weekly.remainingFraction, 1);
  assert.equal(parsedQuotaSingle.groups[1].weekly.resetAt, null);

  const winSingle = resolveWeeklyQuotaWindow(parsedQuotaSingle, 'all', nowMs);
  assert.equal(winSingle.source, 'official');
  assert.equal(winSingle.hasDistinctResets, false);
  assert.equal(winSingle.cycleEndMs - winSingle.cycleStartMs, WEEKLY_WINDOW_MS);

  const parsedQuotaDistinct = parseUserQuotaSummary({
    groups: [
      {
        displayName: 'Gemini Models',
        buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.4, resetTime: '2026-12-02T00:00:00Z' }],
      },
      {
        displayName: 'Claude and GPT models',
        buckets: [{ bucketId: '3p-weekly', window: 'weekly', resetTime: '2026-12-03T12:00:00Z' }],
      },
    ],
  });
  assert.equal(parsedQuotaDistinct.groups[1].weekly.remainingFraction, 0);
  const winDistinct = resolveWeeklyQuotaWindow(parsedQuotaDistinct, 'all', nowMs);
  assert.equal(winDistinct.hasDistinctResets, true);
  assert.ok(winDistinct.poolWindows.gemini && winDistinct.poolWindows.premium);
  const winPremiumOnly = resolveWeeklyQuotaWindow(parsedQuotaDistinct, 'premium', nowMs);
  assert.equal(winPremiumOnly.source, 'official');
  assert.equal(winPremiumOnly.cycleEndMs, Date.parse('2026-12-03T12:00:00Z'));

  const winFallback = resolveWeeklyQuotaWindow(null, 'all', nowMs);
  assert.equal(winFallback.source, 'fallback_calendar_week');
  assert.equal(winFallback.cycleEndMs - winFallback.cycleStartMs, WEEKLY_WINDOW_MS);
  console.log('[verify] Weekly quota parsing & window resolution OK');

  // 0c-bis. Dual-window (5h/7d/tightest), AI credits, billing renewal & 45m burn-rate/runway tests
  assert.equal(parseUserStatus(null), null);
  assert.equal(parseUserStatus({}), null);
  const parsedStatus = parseUserStatus({
    userStatus: {
      planStatus: {
        planInfo: { planName: 'Google AI Ultra', teamsTier: 'ULTRA', canBuyMoreCredits: true },
      },
      userTier: {
        id: 'tier-ultra',
        name: 'Google AI Ultra',
        availableCredits: [
          { creditType: 'PROMPT_CREDITS', creditAmount: '999' },
          { creditType: 'CREDIT_TYPE_FLOW_CREDITS', creditAmount: 500 },
          { creditType: 'CREDIT_TYPE_GOOGLE_ONE_AI', creditAmount: '1250', minimumCreditAmountForUsage: '10' },
          { creditType: 'GOOGLE_AI_STUDIO', creditAmount: 50 },
        ],
      },
    },
  });
  assert.ok(parsedStatus);
  assert.equal(parsedStatus.planName, 'Google AI Ultra');
  assert.equal(parsedStatus.credits.length, 2);
  assert.equal(parsedStatus.totalCredits, 1300);

  const renewalSameDay = computeBillingRenewal(15, new Date(2026, 1, 15, 18, 0, 0).getTime());
  assert.equal(renewalSameDay.daysUntilRenewal, 0);
  assert.equal(renewalSameDay.nextRenewalDate, '2026-02-15');
  const renewalFebClamp = computeBillingRenewal(31, new Date(2026, 1, 10, 9, 0, 0).getTime());
  assert.equal(renewalFebClamp.daysUntilRenewal, 18);
  assert.equal(renewalFebClamp.nextRenewalDate, '2026-02-28');
  const renewalNextMonth = computeBillingRenewal(5, new Date(2026, 10, 20, 12, 0, 0).getTime());
  assert.equal(renewalNextMonth.daysUntilRenewal, 15);
  assert.equal(renewalNextMonth.nextRenewalDate, '2026-12-05');
  assert.equal(computeBillingRenewal(0), null);
  assert.equal(computeBillingRenewal(32), null);

  const samplePoolEntry = {
    window5h: { remainingFraction: 0.8, remainingPct: 80, usedPct: 20, resetAt: nowMs + 3_600_000, runway: { status: 'safe_until_reset' } },
    window7d: { remainingFraction: 0.35, remainingPct: 35, usedPct: 65, resetAt: nowMs + 86_400_000, runway: { status: 'at_risk' } },
  };
  const viewTightest = resolveQuotaWindowView(samplePoolEntry, 'tightest', 'used', nowMs);
  assert.equal(viewTightest.effectiveWindow, '7d');
  assert.equal(viewTightest.selectedByTightest, true);
  assert.equal(viewTightest.displayPct, 65);
  const view5h = resolveQuotaWindowView(samplePoolEntry, '5h', 'remaining', nowMs);
  assert.equal(view5h.effectiveWindow, '5h');
  assert.equal(view5h.displayPct, 80);
  const viewTie = resolveQuotaWindowView(
    {
      window5h: { remainingFraction: 0.5, resetAt: nowMs + 1000 },
      window7d: { remainingFraction: 0.5, resetAt: nowMs + 9000 },
    },
    'tightest',
    'remaining',
    nowMs
  );
  assert.equal(viewTie.effectiveWindow, '5h');

  const tmpTrackerDir = mkdtempSync(join(tmpdir(), 'agy-runway-'));
  try {
    const persistFile = join(tmpTrackerDir, 'quota-samples.json');
    const tracker = new QuotaRunwayTracker({ persistPath: persistFile });
    const t0 = nowMs;
    const resetSoon = t0 + 2 * 3_600_000;
    tracker.record('gemini:5h', 0.9, t0, resetSoon);
    assert.equal(tracker.estimate('gemini:5h', t0 + 30_000).status, 'insufficient_data');
    // Drop 30% over 30 minutes => 60%/h burn; 60% remaining => exhausts in 1h (< 2h reset) => at_risk
    tracker.record('gemini:5h', 0.6, t0 + 30 * 60_000, resetSoon);
    const riskEst = tracker.estimate('gemini:5h', t0 + 30 * 60_000);
    assert.equal(riskEst.status, 'at_risk');
    assert.equal(riskEst.burnRatePctPerHour, 60);
    assert.equal(riskEst.estExhaustMs, 3_600_000);

    // Slow burn: 2% drop over 30m => 4%/h; 78% left => ~19.5h >> 2h reset => safe_until_reset
    tracker.record('premium:5h', 0.8, t0, resetSoon);
    tracker.record('premium:5h', 0.78, t0 + 30 * 60_000, resetSoon);
    const safeEst = tracker.estimate('premium:5h', t0 + 30 * 60_000);
    assert.equal(safeEst.status, 'safe_until_reset');
    assert.equal(safeEst.burnRatePctPerHour, 4);

    // Recovery jump clears old burn slope and flags recoveredRecently
    tracker.record('gemini:5h', 1.0, t0 + 35 * 60_000, resetSoon + 5 * 3_600_000);
    const recEst = tracker.estimate('gemini:5h', t0 + 35 * 60_000);
    assert.equal(recEst.recoveredRecently, true);
    assert.equal(recEst.status, 'insufficient_data');

    // Stationary observation > minSpan => safe_until_reset with 0%/h
    tracker.record('gemini:5h', 1.0, t0 + 38 * 60_000, resetSoon + 5 * 3_600_000);
    const stationary = tracker.estimate('gemini:5h', t0 + 38 * 60_000);
    assert.equal(stationary.status, 'safe_until_reset');
    assert.equal(stationary.burnRatePctPerHour, 0);

    // Exhausted
    tracker.record('other:5h', 0, t0, resetSoon);
    assert.equal(tracker.estimate('other:5h', t0).status, 'exhausted');

    const overview = buildQuotaOverview(parsedQuotaSingle, parsedStatus, tracker, {
      nowMs: t0 + 38 * 60_000,
      billingDay: 15,
    });
    assert.equal(overview.available, true);
    assert.equal(overview.pools.length, 2);
    assert.equal(overview.account.totalCredits, 1300);
    assert.ok(overview.renewal && overview.renewal.billingDay === 15);
    assert.ok(overview.pools[0].window5h && overview.pools[0].window7d && overview.pools[0].tightest);
  } finally {
    rmSync(tmpTrackerDir, { recursive: true, force: true });
  }
  console.log('[verify] Quota 5h/7d/tightest, credits, billing renewal & 45m runway checks OK');

  // 0d. Per-call telemetry diagnostics & 2-pass orchestrator/executor attribution tests
  assert.equal(classifyCacheStart(0.05, 1000), 'cold');
  assert.equal(classifyCacheStart(0.4, 1000), 'partial');
  assert.equal(classifyCacheStart(0.95, 1000), 'warm');
  assert.equal(classifyCacheStart(0.9, 0), 'unknown');

  const shortBurst = evaluateCallSpeed(170, 1.58);
  assert.equal(shortBurst.isShortSample, true);
  assert.equal(shortBurst.displaySpeed, null);
  const shortTokens = evaluateCallSpeed(10, 500);
  assert.equal(shortTokens.isShortSample, true);
  assert.equal(shortTokens.displaySpeed, null);
  const validSpeed = evaluateCallSpeed(669, 6180);
  assert.equal(validSpeed.isShortSample, false);
  assert.equal(validSpeed.displaySpeed, 108.3);

  const mockCallsOfficial = parseOfficialContext([
    {
      stepIndices: [2],
      chatModel: {
        model: 'MODEL_PLACEHOLDER_M532',
        responseModel: 'gemini-4-neon',
        streamingDuration: '6.18s',
        timeToFirstToken: '2.5s',
        usage: { inputTokens: '1000', cacheReadTokens: '9000', outputTokens: '669', thinkingOutputTokens: '335' },
      },
    },
    {
      stepIndices: [3],
      plannerConfig: { planExecuteConfig: { executionModel: 'MODEL_PLACEHOLDER_M525' } },
      chatModel: {
        model: 'MODEL_PLACEHOLDER_M532',
        responseModel: 'gemini-4-neon',
        streamingDuration: '4.0s',
        timeToFirstToken: '1.2s',
        usage: { inputTokens: '2000', cacheReadTokens: '10000', outputTokens: '400', responseOutputTokens: '250' },
        retryInfos: [{ error: 'transient' }, {}],
      },
    },
    {
      stepIndices: [4],
      error: 'rate limit exceeded',
      chatModel: {
        model: 'MODEL_PLACEHOLDER_M525',
        responseModel: 'gemini-4-hydrogen',
        streamingDuration: '0.01s',
        timeToFirstToken: '1.0s',
        usage: { inputTokens: '13000', cacheReadTokens: '0', outputTokens: '20' },
      },
    },
  ]);
  const callsAnalyzed = analyzeSession(
    'calls-attrib-test',
    {
      mtimeMs: Date.now(),
      size: 1000,
      isFull: true,
      steps: [
        { stepIndex: 1, turnIndex: 1, type: 'USER_INPUT', createdAt: '2026-11-27T10:00:00Z', createdMs: 1700000000000, cleanText: 'go', rawText: 'go', tokensEst: 20, mediaTokensEst: 0 },
        { stepIndex: 2, turnIndex: 1, type: 'PLANNER_RESPONSE', createdAt: '2026-11-27T10:00:05Z', createdMs: 1700000005000, model: 'gemini-4-neon-high', modelLabel: 'Gemini', contextWindow: 512000, maxOutput: 65536, inputTokens: 1000, cacheReadTokens: 9000, outputTokens: 669, totalPromptTokens: 10000, totalBillableTokens: 10669, cost: 0.02, thinkingTokensEst: 100, answerTokensEst: 569, toolCallTokensEst: 0, toolCalls: [] },
        { stepIndex: 3, turnIndex: 1, type: 'PLANNER_RESPONSE', createdAt: '2026-11-27T10:00:15Z', createdMs: 1700000015000, model: 'gemini-4-neon-high', modelLabel: 'Gemini', contextWindow: 512000, maxOutput: 65536, inputTokens: 2000, cacheReadTokens: 10000, outputTokens: 400, totalPromptTokens: 12000, totalBillableTokens: 12400, cost: 0.03, thinkingTokensEst: 50, answerTokensEst: 350, toolCallTokensEst: 0, toolCalls: [] },
        { stepIndex: 4, turnIndex: 1, type: 'PLANNER_RESPONSE', createdAt: '2026-11-27T10:00:25Z', createdMs: 1700000025000, model: 'gemini-4-hydrogen-high', modelLabel: 'Gemini', contextWindow: 512000, maxOutput: 65536, inputTokens: 13000, cacheReadTokens: 0, outputTokens: 20, totalPromptTokens: 13000, totalBillableTokens: 13020, cost: 0.04, thinkingTokensEst: 0, answerTokensEst: 20, toolCallTokensEst: 0, toolCalls: [] },
      ],
    },
    { title: 'attrib-test' },
    mockCallsOfficial
  );
  const cs = callsAnalyzed.timeline.steps;
  assert.equal(cs.length, 3);
  assert.equal(cs[0].callRole, 'orchestrator');
  assert.equal(cs[0].actual.thinkingPct, 50);
  assert.equal(cs[0].actual.cacheStart, 'warm');
  assert.equal(cs[0].netDeltaTokens, null);
  assert.equal(cs[1].callRole, 'orchestrator');
  assert.equal(cs[1].actual.thinkingOutputTokens, 150);
  assert.equal(cs[1].actual.thinkingPct, 38);
  assert.equal(cs[1].netDeltaTokens, 2000);
  assert.equal(cs[1].callStatus, 'retry');
  assert.equal(cs[1].retries, 1);
  assert.equal(cs[2].callRole, 'executor');
  assert.equal(cs[2].isColdCacheSwitch, true);
  assert.equal(cs[2].isShortSample, true);
  assert.equal(cs[2].callStatus, 'error');
  assert.equal(cs[2].errorMessage, 'rate limit exceeded');

  // Regression: planner has exit_plan_mode (no executionModel field), executor has cid === executionModel
  const handoffOfficial = parseOfficialContext([
    {
      stepIndices: [2],
      chatModel: {
        model: 'MODEL_PLACEHOLDER_M532',
        responseModel: 'gemini-4-neon',
        streamingDuration: '2.0s',
        timeToFirstToken: '1.0s',
        usage: { inputTokens: '500', cacheReadTokens: '4500', outputTokens: '200' },
      },
    },
    {
      stepIndices: [3],
      plannerConfig: { planExecuteConfig: { executionModel: 'MODEL_PLACEHOLDER_M525' } },
      chatModel: {
        model: 'MODEL_PLACEHOLDER_M525',
        responseModel: 'gemini-4-hydrogen',
        streamingDuration: '2.0s',
        timeToFirstToken: '1.0s',
        usage: { inputTokens: '600', cacheReadTokens: '4400', outputTokens: '300' },
      },
    },
  ]);
  const handoffAnalyzed = analyzeSession(
    'calls-handoff-regression',
    {
      mtimeMs: Date.now(),
      size: 500,
      isFull: true,
      steps: [
        { stepIndex: 1, turnIndex: 1, type: 'USER_INPUT', createdAt: '2026-11-27T10:00:00Z', createdMs: 1700000000000, cleanText: 'go', rawText: 'go', tokensEst: 20, mediaTokensEst: 0 },
        { stepIndex: 2, turnIndex: 1, type: 'PLANNER_RESPONSE', createdAt: '2026-11-27T10:00:05Z', createdMs: 1700000005000, model: 'gemini-4-neon-high', modelLabel: 'Gemini', contextWindow: 512000, maxOutput: 65536, inputTokens: 500, cacheReadTokens: 4500, outputTokens: 200, totalPromptTokens: 5000, totalBillableTokens: 5200, cost: 0.01, thinkingTokensEst: 0, answerTokensEst: 200, toolCallTokensEst: 0, toolCalls: [{ callIndex: 0, name: 'exit_plan_mode', args: {}, argsTokensEst: 10 }] },
        { stepIndex: 3, turnIndex: 1, type: 'PLANNER_RESPONSE', createdAt: '2026-11-27T10:00:10Z', createdMs: 1700000010000, model: 'gemini-4-hydrogen-high', modelLabel: 'Gemini', contextWindow: 512000, maxOutput: 65536, inputTokens: 600, cacheReadTokens: 4400, outputTokens: 300, totalPromptTokens: 5000, totalBillableTokens: 5300, cost: 0.01, thinkingTokensEst: 0, answerTokensEst: 300, toolCallTokensEst: 0, toolCalls: [] },
      ],
    },
    { title: 'handoff-regression' },
    handoffOfficial
  );
  assert.equal(handoffAnalyzed.timeline.steps[0].callRole, 'orchestrator');
  assert.equal(handoffAnalyzed.timeline.steps[1].callRole, 'executor');

  // 0e. Model directory, localized names, dated pricing & modelUsage card aggregation
  const neonMeta = resolveModelMeta('gemini-4-neon-high');
  assert.equal(neonMeta.canonicalKey, 'MODEL_PLACEHOLDER_M532');
  assert.equal(neonMeta.labelEn, 'Gemini 4 Neon (High)');
  assert.equal(neonMeta.labelZh, 'Gemini 4 Neon (高)');
  assert.equal(neonMeta.quotaPool, 'gemini');
  assert.equal(neonMeta.inputPerM, 3);
  assert.equal(neonMeta.cacheReadPerM, 0.15);
  assert.equal(neonMeta.outputPerM, 15);

  const m532Meta = resolveModelMeta('MODEL_PLACEHOLDER_M532');
  assert.equal(m532Meta.labelZh, 'Gemini 4 Neon (高)');
  const m525Meta = resolveModelMeta('MODEL_PLACEHOLDER_M525');
  assert.equal(m525Meta.labelZh, 'Gemini 4 Hydrogen (高)');
  assert.equal(m525Meta.inputPerM, 1.5);
  const m537Meta = resolveModelMeta('MODEL_PLACEHOLDER_M537');
  assert.equal(m537Meta.pricingProvenance, 'mapped_base');
  assert.equal(m537Meta.inputPerM, 3);
  const m669Meta = resolveModelMeta('MODEL_PLACEHOLDER_M669');
  assert.equal(m669Meta.pricingProvenance, 'mapped_base');
  assert.equal(m669Meta.inputPerM, 1.5);
  const opus55Meta = resolveModelMeta('claude-opus-5-5-high');
  assert.equal(opus55Meta.labelZh, 'Claude Opus 5.5 (高)');
  assert.equal(opus55Meta.quotaPool, 'premium');
  assert.equal(opus55Meta.inputPerM, 4);

  const carbonIntro = estimateStepCost('gemini-4-carbon-high', 1_000_000, 0, 0, { at: '2026-11-28T00:00:00Z' });
  const carbonStd = estimateStepCost('gemini-4-carbon-high', 1_000_000, 0, 0, { at: '2026-12-01T00:00:00Z' });
  assert.equal(carbonIntro.cost, 2);
  assert.equal(carbonStd.cost, 4);

  // Verify cross-model orchestrator attribution + cold cache switch from callsAnalyzed
  assert.ok(callsAnalyzed.modelUsage?.route, 'expected route on orchestrated session');
  assert.equal(callsAnalyzed.modelUsage.route.plannerLabelZh, 'Gemini 4 Neon (高)');
  assert.equal(callsAnalyzed.modelUsage.route.executorLabelZh, 'Gemini 4 Hydrogen (高)');
  assert.equal(callsAnalyzed.modelUsage.route.isCrossPool, false);
  const split = callsAnalyzed.modelUsage.orchestratorSplit;
  assert.ok(split && split.isMultiModelOrchestrated);
  assert.equal(split.orchestrator.calls, 2);
  assert.equal(split.executor.calls, 1);
  assert.equal(split.coldCacheSwitchCount, 1);
  assert.equal(split.coldCacheSwitchInputTokens, 13000);
  assert.equal(callsAnalyzed.modelUsage.byModel.length, 2);
  assert.equal(callsAnalyzed.meta.model, 'gemini-4-neon-high', 'primary model should protect orchestrator');

  // Mid-conversation reconfig + cross-pool session
  const reconfigAnalyzed = analyzeSession(
    'model-usage-reconfig-cross-pool',
    {
      mtimeMs: Date.now(),
      size: 600,
      isFull: true,
      steps: [
        { stepIndex: 1, turnIndex: 1, type: 'USER_INPUT', createdAt: '2026-11-27T10:00:00Z', createdMs: 1700000000000, cleanText: 'plan', rawText: 'plan', tokensEst: 20, mediaTokensEst: 0 },
        { stepIndex: 2, turnIndex: 1, type: 'PLANNER_RESPONSE', createdAt: '2026-11-27T10:00:05Z', createdMs: 1700000005000, model: 'gemini-4-neon-high', inputTokens: 1000, cacheReadTokens: 0, outputTokens: 100, totalPromptTokens: 1000, totalBillableTokens: 1100, cost: 0, thinkingTokensEst: 0, answerTokensEst: 100, toolCallTokensEst: 0, toolCalls: [{ callIndex: 0, name: 'exit_plan_mode', args: {}, argsTokensEst: 10 }] },
        { stepIndex: 3, turnIndex: 1, type: 'PLANNER_RESPONSE', createdAt: '2026-11-27T10:00:10Z', createdMs: 1700000010000, model: 'gemini-4-hydrogen-high', inputTokens: 2000, cacheReadTokens: 0, outputTokens: 200, totalPromptTokens: 2000, totalBillableTokens: 2200, cost: 0, thinkingTokensEst: 0, answerTokensEst: 200, toolCallTokensEst: 0, toolCalls: [{ callIndex: 0, name: 'enter_plan_mode', args: {}, argsTokensEst: 10 }] },
        { stepIndex: 4, turnIndex: 1, type: 'PLANNER_RESPONSE', createdAt: '2026-11-27T10:00:15Z', createdMs: 1700000015000, model: 'claude-opus-5-5-high', inputTokens: 3000, cacheReadTokens: 0, outputTokens: 300, totalPromptTokens: 3000, totalBillableTokens: 3300, cost: 0, thinkingTokensEst: 0, answerTokensEst: 300, toolCallTokensEst: 0, toolCalls: [{ callIndex: 0, name: 'exit_plan_mode', args: {}, argsTokensEst: 10 }] },
        { stepIndex: 5, turnIndex: 1, type: 'PLANNER_RESPONSE', createdAt: '2026-11-27T10:00:20Z', createdMs: 1700000020000, model: 'gemini-4-hydrogen-high', inputTokens: 4000, cacheReadTokens: 0, outputTokens: 400, totalPromptTokens: 4000, totalBillableTokens: 4400, cost: 0, thinkingTokensEst: 0, answerTokensEst: 400, toolCallTokensEst: 0, toolCalls: [] },
      ],
    },
    { title: 'reconfig-cross-pool' },
    null
  );
  assert.equal(reconfigAnalyzed.modelUsage.orchestratorSplit.hasMidConversationReconfig, true);
  assert.equal(reconfigAnalyzed.modelUsage.route.isCrossPool, true);
  assert.equal(reconfigAnalyzed.modelUsage.route.plannerPool, 'premium');
  assert.equal(reconfigAnalyzed.modelUsage.route.executorPool, 'gemini');

  // Single-model direct session
  const singleDirect = analyzeSession(
    'single-direct-session',
    {
      mtimeMs: Date.now(),
      size: 200,
      isFull: true,
      steps: [
        { stepIndex: 1, turnIndex: 1, type: 'USER_INPUT', createdAt: '2026-11-27T10:00:00Z', createdMs: 1700000000000, cleanText: 'hi', rawText: 'hi', tokensEst: 10, mediaTokensEst: 0 },
        { stepIndex: 2, turnIndex: 1, type: 'PLANNER_RESPONSE', createdAt: '2026-11-27T10:00:05Z', createdMs: 1700000005000, model: 'gemini-4-neon-high', inputTokens: 500, cacheReadTokens: 4500, outputTokens: 200, totalPromptTokens: 5000, totalBillableTokens: 5200, cost: 0, thinkingTokensEst: 0, answerTokensEst: 200, toolCallTokensEst: 0, toolCalls: [] },
      ],
    },
    { title: 'single-direct' },
    null
  );
  assert.equal(singleDirect.modelUsage.route, null);
  assert.equal(singleDirect.modelUsage.orchestratorSplit, null);
  assert.equal(singleDirect.modelUsage.byModel.length, 1);
  assert.equal(singleDirect.modelUsage.byModel[0].labelZh, 'Gemini 4 Neon (高)');
  console.log('[verify] Per-call telemetry diagnostics, pricing & modelUsage OK');

  // 0f. Slim overview payload unit checks (commandLine truncation <= 600, inactive steps brief === null)
  const tmpBrain = mkdtempSync(join(tmpdir(), 'agy-verify-slim-'));
  const prevBrainEnv = process.env.AGY_CONTEXT_BRAIN_DIR;
  try {
    const convId = 'slim-payload-test';
    const logsDir = join(tmpBrain, convId, '.system_generated', 'logs');
    mkdirSync(logsDir, { recursive: true });
    const longCmd = 'echo ' + 'x'.repeat(900);
    const synthSteps = [
      { stepIndex: 1, type: 'USER_INPUT', created_at: '2026-11-28T00:00:00Z', content: 'step 1' },
      { stepIndex: 2, type: 'PLANNER_RESPONSE', created_at: '2026-11-28T00:00:02Z', model: 'gemini-4-neon-high', input_tokens: 100, cache_read_tokens: 0, output_tokens: 50, content: 'r1' },
      { stepIndex: 3, type: 'PLANNER_RESPONSE', created_at: '2026-11-28T00:00:04Z', model: 'gemini-4-neon-high', input_tokens: 120, cache_read_tokens: 0, output_tokens: 60, content: 'r2', tool_calls: [{ name: 'run_command', args: { CommandLine: longCmd } }] },
      { stepIndex: 4, type: 'GENERIC', created_at: '2026-11-28T00:00:05Z', content: 'ok', duration_ms: 120, exit_code: 0 },
      { stepIndex: 5, type: 'PLANNER_RESPONSE', created_at: '2026-11-28T00:00:07Z', model: 'gemini-4-neon-high', input_tokens: 140, cache_read_tokens: 0, output_tokens: 70, content: 'r3' },
    ];
    writeFileSync(join(logsDir, 'transcript.jsonl'), synthSteps.map(s => JSON.stringify(s)).join('\n'), 'utf8');
    process.env.AGY_CONTEXT_BRAIN_DIR = tmpBrain;
    const slimStore = new SessionDetailStore();
    const overviewLatest = await slimStore.getOverview(convId, { title: 'slim-test' }, -1);
    assert.ok(overviewLatest && overviewLatest.timeline.steps.length === 3);
    assert.equal(overviewLatest.timeline.steps[0].brief, null, 'inactive step 0 brief must be null');
    assert.equal(overviewLatest.timeline.steps[1].brief, null, 'inactive step 1 brief must be null');
    assert.ok(overviewLatest.timeline.steps[2].brief !== null, 'latest step brief must be preserved');
    assert.equal(overviewLatest.commands.items.length, 1);
    assert.equal(overviewLatest.commands.items[0].commandLine.length, 600);
    assert.ok(overviewLatest.commands.items[0].commandLine.endsWith('…'));

    const overviewPinned0 = await slimStore.getOverview(convId, { title: 'slim-test' }, 0);
    assert.ok(overviewPinned0.timeline.steps[0].brief !== null, 'pinned step 0 brief must be preserved');
    assert.equal(overviewPinned0.timeline.steps[1].brief, null, 'inactive step 1 brief must be null when step 0 pinned');
    assert.ok(overviewPinned0.timeline.steps[2].brief !== null, 'latest step brief must be preserved');
    console.log('[verify] Slim overview payload unit checks OK');
  } finally {
    if (prevBrainEnv === undefined) delete process.env.AGY_CONTEXT_BRAIN_DIR;
    else process.env.AGY_CONTEXT_BRAIN_DIR = prevBrainEnv;
    rmSync(tmpBrain, { recursive: true, force: true });
  }

  const router = createRouter({ version: '0.1.0-test' });
  const server = await startStandaloneServer(router, { port: 0, host: '127.0.0.1' });

  try {
    console.log(`[verify] Standalone server started at ${server.url}`);

    // 1. Health endpoint
    const healthRes = await fetch(`${server.url}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    console.log(`[verify] Health OK: ${health.sessionsCount} sessions discovered, latest=${health.latestSessionId}`);

    // 1b. Update status endpoint (no network request)
    const updateStatusRes = await fetch(`${server.url}/api/update/status`);
    assert.equal(updateStatusRes.status, 200);
    const updateStatus = await updateStatusRes.json();
    assert.equal(updateStatus.currentVersion, '0.1.0-test');
    assert.equal(typeof updateStatus.autoCheckUpdates, 'boolean');
    console.log(`[verify] Update status OK: current=${updateStatus.currentVersion}, autoCheck=${updateStatus.autoCheckUpdates}`);

    // 2. Insights endpoint
    const t0 = Date.now();
    const insightsRes = await fetch(`${server.url}/api/insights?range=30d`);
    assert.equal(insightsRes.status, 200);
    const insights = await insightsRes.json();
    const elapsed1 = Date.now() - t0;
    assert.ok(Array.isArray(insights.chart7Days) && insights.chart7Days.length === 7);
    assert.ok(Array.isArray(insights.heatmap56) && insights.heatmap56.length === 56);
    assert.ok(Array.isArray(insights.sessions));
    assert.ok(Number.isFinite(insights.timing?.outputTokensPerSec) && insights.timing.outputTokensPerSec >= 0);
    console.log(
      `[verify] Insights OK (${elapsed1}ms): sessions=${insights.sessions.length}, ` +
      `billable=${insights.kpi.billableTokens}, cacheHit=${(insights.kpi.cacheHitRate * 100).toFixed(1)}%, ` +
      `cost=$${insights.kpi.cost.toFixed(4)}, speed=${insights.timing.outputTokensPerSec} tok/s (${insights.timing.speedSource}), ` +
      `skills=${insights.rankings.skills.length}, tools=${insights.rankings.tools.length}, cmds=${insights.rankings.commands.length}`
    );

    // 3. Cached second call speed check
    const t1 = Date.now();
    const insightsRes2 = await fetch(`${server.url}/api/insights?range=30d`);
    assert.equal(insightsRes2.status, 200);
    await insightsRes2.json();
    console.log(`[verify] Insights cached pass OK (${Date.now() - t1}ms)`);

    // 3b. Strict session isolation checks (never fall back to sessions[0])
    const noIdSess = await (await fetch(`${server.url}/api/session`)).json();
    assert.equal(noIdSess.empty, true, '/api/session without id must not fall back to sessions[0]');
    assert.equal(noIdSess.reason, 'missing_conversation_id');
    assert.equal(noIdSess.session, null);

    const noIdFleet = await (await fetch(`${server.url}/api/fleet`)).json();
    assert.equal(noIdFleet.empty, true, '/api/fleet without id must not fall back to sessions[0]');
    assert.equal(noIdFleet.reason, 'missing_conversation_id');

    const noIdStep = await (await fetch(`${server.url}/api/step`)).json();
    assert.equal(noIdStep.empty, true, '/api/step without id must not fall back to sessions[0]');
    assert.equal(noIdStep.reason, 'missing_conversation_id');

    const missingIdSess = await (await fetch(`${server.url}/api/session?id=nonexistent-session-id-check`)).json();
    assert.equal(missingIdSess.empty, true, '/api/session with unknown id must stay empty');
    assert.equal(missingIdSess.reason, 'no_transcript_yet');
    assert.equal(missingIdSess.session, null);

    // Insights KPI must equal the sum of matching root sessions + subagent billable tokens
    const insightsSum = insights.sessions.reduce((acc, item) => acc + (item.billableTokens || 0), 0);
    assert.equal(insights.kpi.billableTokens, insightsSum + (insights.kpi.subagentBillableTokens || 0), 'insights kpi.billableTokens should equal root sessions + subagents');
    const projSum = (insights.rankings?.projects || []).reduce((acc, p) => acc + (p.tokens || 0), 0);
    assert.equal(projSum, insights.kpi.billableTokens, 'rankings.projects tokens should equal kpi.billableTokens');
    console.log('[verify] Strict isolation & Insights aggregation OK');

    // 3c. Weekly quota Insights endpoints
    const weeklyAllRes = await fetch(`${server.url}/api/insights?range=weekly_quota`);
    assert.equal(weeklyAllRes.status, 200);
    const weeklyAll = await weeklyAllRes.json();
    assert.equal(weeklyAll.range, 'weekly_quota');
    assert.ok(
      weeklyAll.weeklyQuota &&
      (
        (weeklyAll.weeklyQuota.cycleStartMs < weeklyAll.weeklyQuota.cycleEndMs) ||
        (weeklyAll.weeklyQuota.source === 'official' && weeklyAll.weeklyQuota.hasDistinctResets && Object.keys(weeklyAll.weeklyQuota.poolWindows || {}).length >= 2) ||
        (weeklyAll.weeklyQuota.source === 'official' && weeklyAll.weeklyQuota.untouched)
      )
    );
    const weeklyAllSum = weeklyAll.sessions.reduce((acc, item) => acc + (item.billableTokens || 0), 0);
    assert.equal(weeklyAll.kpi.billableTokens, weeklyAllSum + (weeklyAll.kpi.subagentBillableTokens || 0), 'weekly_quota kpi.billableTokens should equal root sessions + subagents');

    const weeklyGeminiRes = await fetch(`${server.url}/api/insights?range=weekly_quota&quotaPool=gemini`);
    assert.equal(weeklyGeminiRes.status, 200);
    const weeklyGemini = await weeklyGeminiRes.json();
    assert.equal(weeklyGemini.quotaPool, 'gemini');
    const weeklyGeminiSum = weeklyGemini.sessions.reduce((acc, item) => acc + (item.billableTokens || 0), 0);
    assert.equal(weeklyGemini.kpi.billableTokens, weeklyGeminiSum + (weeklyGemini.kpi.subagentBillableTokens || 0), 'weekly_quota gemini kpi.billableTokens should equal root sessions + subagents');
    console.log(
      `[verify] Weekly quota API OK: source=${weeklyAll.weeklyQuota.source}, ` +
      `allSessions=${weeklyAll.sessions.length}, geminiSessions=${weeklyGemini.sessions.length}`
    );

    // 4. Session overview & step browser endpoints
    if (health.latestSessionId) {
      const sessRes = await fetch(`${server.url}/api/session?id=${encodeURIComponent(health.latestSessionId)}`);
      assert.equal(sessRes.status, 200);
      assert.match(String(sessRes.headers.get('cache-control') || ''), /no-cache/i);
      const sessForceRes = await fetch(`${server.url}/api/session?id=${encodeURIComponent(health.latestSessionId)}&force=1`);
      assert.equal(sessForceRes.status, 200);
      assert.match(String(sessForceRes.headers.get('cache-control') || ''), /no-cache/i);
      await sessForceRes.json();
      const sessPayload = await sessRes.json();
      assert.equal(sessPayload.empty, false);
      assert.ok(sessPayload.session);
      assert.equal(sessPayload.session.id, health.latestSessionId);
      const s = sessPayload.session;
      assert.ok(Number.isFinite(s.stats?.timing?.outputTokensPerSec) && s.stats.timing.outputTokensPerSec >= 0);
      assert.ok(['streaming', 'estimated'].includes(s.stats?.timing?.speedSource));
      console.log(
        `[verify] Session OK: title="${s.meta.title}", model=${s.meta.model}, ` +
        `requests=${s.timeline.steps.length}, turns=${s.timeline.turns.length}, ` +
        `speed=${s.stats.timing.outputTokensPerSec} tok/s (${s.stats.timing.speedSource}), ` +
        `events=${s.events.length}, files=${s.fileActivity.totalFiles}, cmds=${s.commands.summary.total}`
      );
      if (insights.sessions.length >= 2) {
        const secondId = insights.sessions.find(item => item.id !== health.latestSessionId)?.id;
        if (secondId) {
          const secondPayload = await (await fetch(`${server.url}/api/session?id=${encodeURIComponent(secondId)}`)).json();
          assert.equal(secondPayload.empty, false);
          assert.equal(secondPayload.session.id, secondId, 'second session returned wrong conversation id');
          assert.notEqual(secondPayload.session.id, s.id);
          console.log(`[verify] Second distinct session OK: id=${secondId.slice(0, 8)}, billable=${secondPayload.session.stats.tokens.billableTotal}`);
        }
      }
      const [callsAssetRes, modelsAssetRes] = await Promise.all([
        fetch(`${server.url}/js/views/calls.js`),
        fetch(`${server.url}/js/views/models.js`),
      ]);
      assert.equal(callsAssetRes.status, 200);
      assert.equal(modelsAssetRes.status, 200);
      assert.ok(s.modelUsage && Array.isArray(s.modelUsage.byModel), 'session modelUsage missing');
      assert.ok(
        Math.abs((s.stats?.context?.cost || 0) - (s.modelUsage.totalCost || 0)) < 1e-6,
        `stats.context.cost (${s.stats?.context?.cost}) != modelUsage.totalCost (${s.modelUsage.totalCost})`
      );
      if (s.modelUsage.orchestratorSplit) {
        assert.ok(
          Math.abs((s.stats?.context?.cost || 0) - (s.modelUsage.orchestratorSplit.totalCost || 0)) < 1e-6,
          `stats.context.cost (${s.stats?.context?.cost}) != orchestratorSplit.totalCost (${s.modelUsage.orchestratorSplit.totalCost})`
        );
      }
      const firstCallSnap = s.timeline.steps[0];
      assert.ok(firstCallSnap.actualModel, 'actualModel missing on timeline step');
      assert.ok(['direct', 'orchestrator', 'executor'].includes(firstCallSnap.callRole));
      assert.ok(['ok', 'retry', 'error'].includes(firstCallSnap.callStatus));
      assert.ok(['warm', 'partial', 'cold', 'unknown'].includes(firstCallSnap.actual?.cacheStart));
      assert.ok(Number.isFinite(firstCallSnap.actual?.thinkingPct));

      const comp = s.currentContext?.composition || {};
      const compKeys = ['systemBase', 'toolDefs', 'tools', 'user', 'injected', 'skills', 'assistant', 'thinking', 'media', 'other'];
      const compSum = compKeys.reduce((acc, key) => acc + (comp[key] || 0), 0);
      assert.ok(Number(comp.toolDefs) >= 0, 'composition.toolDefs missing');
      assert.ok(comp.total > 0 && Math.abs(compSum - comp.total) <= 2, `composition sum ${compSum} != total ${comp.total}`);
      console.log(`[verify] Composition OK: toolDefs=${comp.toolDefs || 0}, sum=${compSum}, total=${comp.total}`);

      const stepRes = await fetch(`${server.url}/api/step?id=${encodeURIComponent(health.latestSessionId)}&baseline=prev_turn`);
      assert.equal(stepRes.status, 200);
      const stepRawText = await stepRes.text();
      assert.ok(stepRawText.length < 500 * 1024, `/api/step slim payload too large: ${stepRawText.length} bytes`);
      const stepData = JSON.parse(stepRawText);
      assert.ok(stepData.rev, '/api/step missing rev');
      assert.ok(Array.isArray(stepData.categories) && stepData.categories.length === 8);
      assert.ok(Array.isArray(stepData.dna?.ribbon));
      console.log(
        `[verify] Step Browser OK: seq=${stepData.seq}, categories=${stepData.categories.length}, ` +
        `dnaItems=${stepData.dna.ribbon.length}, payloadKB=${(stepRawText.length / 1024).toFixed(1)}`
      );

      // On-demand single item detail check (category item & DNA item)
      const catItemWithDetail = stepData.categories.flatMap(c => c.items || []).find(it => it.hasDetail);
      assert.ok(catItemWithDetail, 'expected at least one category item with detail');
      const itemDetailRes = await fetch(`${server.url}/api/step?id=${encodeURIComponent(health.latestSessionId)}&step=${stepData.seq}&itemId=${encodeURIComponent(catItemWithDetail.id)}`);
      assert.equal(itemDetailRes.status, 200);
      const itemDetailJson = await itemDetailRes.json();
      assert.ok(itemDetailJson.detail, 'on-demand category item detail missing');

      const dnaItemWithDetail = (stepData.dna?.list || []).find(it => it.hasDetail && it.itemId);
      assert.ok(dnaItemWithDetail, 'expected at least one DNA item with detail');
      const dnaDetailRes = await fetch(`${server.url}/api/step?id=${encodeURIComponent(health.latestSessionId)}&step=${stepData.seq}&itemId=${encodeURIComponent(dnaItemWithDetail.itemId)}`);
      assert.equal(dnaDetailRes.status, 200);
      const dnaDetailJson = await dnaDetailRes.json();
      assert.ok(dnaDetailJson.detail, 'on-demand DNA item detail missing');

      // Backend full-text search & rev short-circuit checks
      const stepSearchRes = await fetch(`${server.url}/api/step?id=${encodeURIComponent(health.latestSessionId)}&step=${stepData.seq}&q=antigravity`);
      assert.equal(stepSearchRes.status, 200);
      const stepSearchJson = await stepSearchRes.json();
      assert.ok(Array.isArray(stepSearchJson.categories));

      const stepUnchangedText = await (await fetch(`${server.url}/api/step?id=${encodeURIComponent(health.latestSessionId)}&step=${stepData.seq}&baseline=prev_turn&rev=${encodeURIComponent(stepData.rev)}`)).text();
      assert.ok(stepUnchangedText.length < 160 && JSON.parse(stepUnchangedText).unchanged === true, '/api/step rev short-circuit failed');

      const sessUnchangedText = await (await fetch(`${server.url}/api/session?id=${encodeURIComponent(health.latestSessionId)}&rev=${encodeURIComponent(sessPayload.rev)}`)).text();
      assert.ok(sessUnchangedText.length < 200 && JSON.parse(sessUnchangedText).unchanged === true, '/api/session rev short-circuit failed');

      const insUnchangedText = await (await fetch(`${server.url}/api/insights?range=30d&rev=${encodeURIComponent(insights.rev)}`)).text();
      assert.ok(insUnchangedText.length < 160 && JSON.parse(insUnchangedText).unchanged === true, '/api/insights rev short-circuit failed');
      console.log('[verify] On-demand detail, backend search & rev short-circuits OK');

      const fleetRes = await fetch(`${server.url}/api/fleet?id=${encodeURIComponent(health.latestSessionId)}`);
      assert.equal(fleetRes.status, 200);
      const fleet = await fleetRes.json();
      assert.ok(Array.isArray(fleet.agents) && fleet.agents.length >= 1);
      assert.ok(Array.isArray(fleet.tasks));
      assert.ok(Array.isArray(fleet.timeline));
      assert.ok(fleet.summary && fleet.summary.agents === fleet.agents.length);
      assert.ok(sessPayload.fleet && sessPayload.fleet.agents === fleet.agents.length, 'session fleet summary mismatch');
      const task = fleet.tasks[0] || null;
      if (task) {
        assert.ok(task.brief, 'fleet task brief missing');
        assert.ok(['in_progress', 'completed'].includes(task.status));
      }
      console.log(
        `[verify] Fleet OK: agents=${fleet.agents.length}, children=${fleet.summary.children}, ` +
        `tasks=${fleet.tasks.length}, timeline=${fleet.timeline.length}, messages=${fleet.summary.messages}`
      );

      // Parallel /api/session?omitSessions=1 + /api/step and slim payload checks
      const [parSessRes, parStepRes] = await Promise.all([
        fetch(`${server.url}/api/session?id=${encodeURIComponent(health.latestSessionId)}&omitSessions=1`),
        fetch(`${server.url}/api/step?id=${encodeURIComponent(health.latestSessionId)}`),
      ]);
      assert.equal(parSessRes.status, 200);
      assert.equal(parStepRes.status, 200);
      const [parSess, parStep] = await Promise.all([parSessRes.json(), parStepRes.json()]);
      assert.equal(parSess.empty, false);
      assert.ok(Array.isArray(parSess.sessions) && parSess.sessions.length === 0, 'omitSessions=1 must return empty sessions[]');
      assert.ok(parSess.session && parSess.session.id === health.latestSessionId);
      assert.ok(parStep && parStep.id === health.latestSessionId);
      for (const cmd of parSess.session.commands?.items || []) {
        assert.ok(typeof cmd.commandLine === 'string' && cmd.commandLine.length <= 600, `commandLine exceeded 600 chars: ${cmd.commandLine?.length}`);
      }
      const parSteps = parSess.session.timeline?.steps || [];
      if (parSteps.length > 2) {
        const activeIdx = parSess.session.selectedSeq;
        for (let i = 0; i < parSteps.length; i++) {
          if (i !== activeIdx && i !== parSteps.length - 1) {
            assert.equal(parSteps[i].brief, null, `inactive step ${i} brief should be null`);
          }
        }
      }
      console.log('[verify] Parallel session+step, omitSessions=1 & slim payload OK');

      // 4a-2. Cross-page Insights vs Session reconciliation check
      const insightsAllRes = await fetch(`${server.url}/api/insights?range=all`);
      assert.equal(insightsAllRes.status, 200);
      const insightsAll = await insightsAllRes.json();
      const matchedIns = (insightsAll.sessions || []).find(item => item.id === health.latestSessionId);
      assert.ok(matchedIns, 'latest session must exist in Insights range=all');
      assert.ok(s.observation && s.observation.tokenSource, 'session observation missing');
      assert.equal(matchedIns.billableTokens, s.stats.tokens.billableTotal, 'Insights vs Session billableTokens mismatch');
      assert.ok(Math.abs(matchedIns.cost - s.stats.context.cost) < 1e-6, 'Insights vs Session cost mismatch');
      assert.ok(Math.abs(matchedIns.cacheHitRate - s.stats.tokens.cacheHitRate) < 1e-6, 'Insights vs Session cacheHitRate mismatch');
      assert.equal(matchedIns.requestsCount, s.stats.context.requests, 'Insights vs Session requestsCount mismatch');
      assert.equal(matchedIns.latestPromptTokens, s.observation.usedTokens, 'Insights vs Session usedTokens mismatch');
      assert.ok(Math.abs(matchedIns.windowUsagePct - s.observation.usagePct) < 1e-6, 'Insights vs Session usagePct mismatch');
      assert.equal(matchedIns.tokenSource, s.observation.tokenSource, 'Insights vs Session tokenSource mismatch');
      assert.ok(s.stats?.tokens?.cacheTtl && typeof s.stats.tokens.cacheTtl.warnSec === 'number', 'session cacheTtl summary missing');
      assert.ok(['first', 'fresh', 'warning', 'expired'].includes(firstCallSnap.cacheTtlStatus), 'step cacheTtlStatus missing');
      assert.ok('e2eTokensPerSec' in firstCallSnap, 'step e2eTokensPerSec missing');
      console.log('[verify] Cross-page Insights vs Session reconciliation OK');
    }

    // 4b. Rendered HTML embeds window.__AGY_INIT_PREFS__=
    for (const htmlPath of ['/', '/aux', '/full']) {
      const htmlRes = await fetch(`${server.url}${htmlPath}`);
      assert.equal(htmlRes.status, 200);
      const htmlText = await htmlRes.text();
      assert.ok(htmlText.includes('window.__AGY_INIT_PREFS__='), `${htmlPath} missing window.__AGY_INIT_PREFS__=`);
      const m = htmlText.match(/window\.__AGY_INIT_PREFS__=(\{[\s\S]*?\});/);
      assert.ok(m, `${htmlPath} __AGY_INIT_PREFS__ assignment not parseable`);
      assert.ok(!htmlText.includes('__AGY_INIT_THEME__'), `${htmlPath} still contains raw __AGY_INIT_THEME__ placeholder`);
      assert.match(htmlText, /<body[^>]*\bdata-theme="(light|dark|hc)"/, `${htmlPath} missing valid initial data-theme`);
      const parsedPrefs = JSON.parse(m[1]);
      assert.ok(parsedPrefs && typeof parsedPrefs.lang === 'string');
      assert.ok(['auto', 'dark', 'light', 'hc'].includes(parsedPrefs.themeMode), `${htmlPath} invalid parsedPrefs.themeMode`);
    }
    console.log('[verify] Rendered HTML window.__AGY_INIT_PREFS__ injection OK');

    // 5. Prefs GET/POST (including weekly_quota & quota/billing prefs roundtrip without mutating saved pref)
    const prefsGet = await fetch(`${server.url}/api/prefs`);
    assert.equal(prefsGet.status, 200);
    const currentPrefs = await prefsGet.json();
    const prefsWeeklyPost = await fetch(`${server.url}/api/prefs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        insightsRange: 'weekly_quota',
        quotaWindow: '7d',
        quotaDirection: 'used',
        billingDay: 25,
        themeMode: 'hc',
      }),
    });
    assert.equal(prefsWeeklyPost.status, 200);
    const prefsWeeklySaved = await prefsWeeklyPost.json();
    assert.equal(prefsWeeklySaved.insightsRange, 'weekly_quota');
    assert.equal(prefsWeeklySaved.quotaWindow, '7d');
    assert.equal(prefsWeeklySaved.quotaDirection, 'used');
    assert.equal(prefsWeeklySaved.billingDay, 25);
    assert.equal(prefsWeeklySaved.themeMode, 'hc');
    const auxHcRes = await fetch(`${server.url}/aux`);
    assert.equal(auxHcRes.status, 200);
    const auxHcHtml = await auxHcRes.text();
    assert.ok(auxHcHtml.includes('data-theme="hc"'), '/aux should inject data-theme="hc"');
    assert.ok(auxHcHtml.includes('"themeMode":"hc"'), '/aux should embed "themeMode":"hc" in __AGY_INIT_PREFS__');
    const prefsInvalidThemePost = await fetch(`${server.url}/api/prefs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ themeMode: 'invalid-mode' }),
    });
    assert.equal(prefsInvalidThemePost.status, 200);
    const prefsInvalidThemeSaved = await prefsInvalidThemePost.json();
    assert.equal(prefsInvalidThemeSaved.themeMode, 'auto');
    const prefsRestore = await fetch(`${server.url}/api/prefs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lang: currentPrefs.lang,
        themeMode: currentPrefs.themeMode || 'auto',
        insightsRange: currentPrefs.insightsRange,
        quotaWindow: currentPrefs.quotaWindow || 'tightest',
        quotaDirection: currentPrefs.quotaDirection || 'remaining',
        billingDay: currentPrefs.billingDay ?? 0,
      }),
    });
    assert.equal(prefsRestore.status, 200);
    console.log('[verify] Prefs GET/POST OK');

    // 6. ls-rpc inFlightMetadata/quota/userStatus deduplication & ProjectionStore refresh deduplication
    let rpcHits = 0;
    const endpointHits = {};
    const mockLs = createHttpServer((req, res) => {
      rpcHits++;
      const ep = String(req.url || '').split('/').pop();
      endpointHits[ep] = (endpointHits[ep] || 0) + 1;
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (ep === 'GetUserStatus') {
          res.end(JSON.stringify({
            userStatus: {
              planStatus: { planInfo: { planName: 'Google AI Pro' } },
              userTier: {
                name: 'Google AI Pro',
                availableCredits: [{ creditType: 'GOOGLE_ONE_AI', creditAmount: 880 }],
              },
            },
          }));
          return;
        }
        if (ep === 'RetrieveUserQuotaSummary') {
          res.end(JSON.stringify({
            groups: [
              {
                displayName: 'Gemini Models',
                buckets: [
                  { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.72, resetTime: '2026-12-01T00:00:00Z' },
                  { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.85, resetTime: '2026-12-05T00:00:00Z' },
                ],
              },
            ],
          }));
          return;
        }
        res.end(JSON.stringify({ generatorMetadata: [{ stepIndices: [1], chatModel: { model: 'gemini-4-neon-high' } }] }));
      }, 40);
    });
    await new Promise((resolve) => mockLs.listen(0, '127.0.0.1', resolve));
    const prevLsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
    const prevLsToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
    try {
      const addr = mockLs.address();
      process.env.ANTIGRAVITY_LS_ADDRESS = `http://127.0.0.1:${addr.port}`;
      process.env.ANTIGRAVITY_CSRF_TOKEN = 'test-csrf-token';
      clearLsCache();

      const [m1, m2, q1, q2, u1, u2] = await Promise.all([
        getGeneratorMetadata('dedup-conv-1'),
        getGeneratorMetadata('dedup-conv-1'),
        getUserQuotaSummary(),
        getUserQuotaSummary(),
        getUserStatus(),
        getUserStatus(),
      ]);
      assert.equal(rpcHits, 3, `concurrent metadata/quota/status calls must coalesce to 3 RPCs, got ${rpcHits}`);
      assert.equal(m1.length, 1);
      assert.equal(m2.length, 1);
      assert.equal(q1.groups.length, 1);
      assert.equal(q2.groups.length, 1);
      assert.equal(u1.totalCredits, 880);
      assert.equal(u2.totalCredits, 880);

      const mForce = await getGeneratorMetadata('dedup-conv-1', { force: true });
      assert.equal(rpcHits, 4, 'force=true must bypass cache/inFlight');
      assert.equal(mForce.length, 1);
      clearLsCache();
    } finally {
      if (prevLsAddr === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS;
      else process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr;
      if (prevLsToken === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN;
      else process.env.ANTIGRAVITY_CSRF_TOKEN = prevLsToken;
      await new Promise((resolve) => mockLs.close(resolve));
    }

    const projStore = new ProjectionStore();
    let doRefreshCalls = 0;
    projStore._doRefresh = async () => {
      doRefreshCalls++;
      await new Promise(r => setTimeout(r, 30));
      projStore.lastScanMs = Date.now();
      return projStore.cache.conversations;
    };
    await Promise.all([projStore.refresh(false), projStore.refresh(false)]);
    assert.equal(doRefreshCalls, 1, 'concurrent refresh(false) must deduplicate');
    projStore.loaded = true;
    projStore.cache.conversations = { a: { id: 'a', lastMs: 10 }, b: { id: 'b', lastMs: 20 } };
    projStore.lastScanMs = Date.now() - 5000;
    const fastList = await projStore.listSessionsFast();
    assert.deepEqual(fastList.map(x => x.id), ['b', 'a']);
    await new Promise(r => setTimeout(r, 50));
    console.log('[verify] ls-rpc inFlight & ProjectionStore dedup/listSessionsFast OK');

    // 7. Regression: Insights filters subagents (depth 1 & 2) from session list while preserving 100% usage & root rollup
    const subRootDir = mkdtempSync(join(tmpdir(), 'agy-subagent-ins-'));
    const prevAgyDir = process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
    const prevDataDirSub = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
    try {
      const agyDir = join(subRootDir, 'agy');
      const brainDir = join(agyDir, 'brain');
      const dataDirSub = join(subRootDir, 'data');
      mkdirSync(brainDir, { recursive: true });
      mkdirSync(dataDirSub, { recursive: true });

      const rootId = '11111111-0000-4000-8000-000000000001';
      const root2Id = '44444444-0000-4000-8000-000000000004';
      const subL1Id = '22222222-0000-4000-8000-000000000002';
      const subL2Id = '33333333-0000-4000-8000-000000000003';
      const nowIso = new Date().toISOString();

      const db = new DatabaseSync(join(agyDir, 'conversation_summaries.db'));
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT,
          preview TEXT,
          step_count INTEGER,
          last_modified_time TEXT,
          workspace_uris TEXT,
          status TEXT,
          project_id TEXT,
          agent_name TEXT,
          parent_conversation_id TEXT,
          nesting_depth INTEGER,
          last_user_input_time TEXT
        );
      `);
      const ins = db.prepare(`
        INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      ins.run(rootId, 'Root Task', '', 2, nowIso, 'file:///ws/app', 'CASCADE_RUN_STATUS_IDLE', 'app', '', '', 0, nowIso);
      ins.run(root2Id, 'Standalone Large Root', '', 2, nowIso, 'file:///ws/app', 'CASCADE_RUN_STATUS_IDLE', 'app', '', '', 0, nowIso);
      ins.run(subL1Id, '', '', 2, nowIso, 'file:///ws/app', 'CASCADE_RUN_STATUS_IDLE', 'app', 'DeepInvestigator', rootId, 1, nowIso);
      ins.run(subL2Id, '', '', 2, nowIso, 'file:///ws/app', 'CASCADE_RUN_STATUS_IDLE', 'app', 'DeepWorkerL2', subL1Id, 2, nowIso);
      db.close();

      const writeMini = (cid, inTok, crTok, outTok) => {
        const logDir = join(brainDir, cid, '.system_generated', 'logs');
        mkdirSync(logDir, { recursive: true });
        writeFileSync(
          join(logDir, 'transcript.jsonl'),
          [
            JSON.stringify({ step_index: 0, type: 'USER_INPUT', source: 'USER', status: 'DONE', created_at: nowIso, content: 'task' }),
            JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', created_at: nowIso, model: 'gemini-4-neon-high', input_tokens: inTok, cache_read_tokens: crTok, output_tokens: outTok, content: 'ok', tool_calls: [] }),
          ].join('\n') + '\n',
          'utf8'
        );
      };
      writeMini(rootId, 1000, 9000, 500);     // 10,500 own billable; family = 63,000
      writeMini(root2Id, 4000, 34000, 2000);  // 40,000 own & family billable (larger own than root-1, smaller family)
      writeMini(subL1Id, 2000, 18000, 1000);  // 21,000 billable
      writeMini(subL2Id, 3000, 27000, 1500);  // 31,500 billable

      process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = agyDir;
      process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = dataDirSub;

      const isoStore = new ProjectionStore();
      const allList = await isoStore.listSessions();
      assert.equal(allList.length, 4, 'listSessions must retain all 4 conversations for Fleet');
      assert.equal(allList.filter(s => s.isSubagent).length, 2);

      const insData = await isoStore.getInsights({ range: 'all', sort: 'tokens', force: true });
      assert.equal(insData.sessions.length, 2, 'Insights session list must contain only 2 root sessions');
      assert.equal(insData.sessions[0].id, rootId, 'sort=tokens must rank by familyBillableTokens (63k > 40k)');
      assert.equal(insData.sessions[1].id, root2Id);
      assert.equal(insData.kpi.sessionsCount, 2);
      assert.equal(insData.totalSessionsAll, 2);
      assert.equal(insData.kpi.subagentsCount, 2);
      assert.equal(insData.kpi.billableTokens, 10500 + 40000 + 21000 + 31500, 'KPI billableTokens must retain 100% of subagent usage');
      assert.equal(insData.kpi.subagentBillableTokens, 21000 + 31500);
      assert.equal(insData.sessions[0].billableTokens, 10500, 'root card own billableTokens preserved for single-session reconciliation');
      assert.equal(insData.sessions[0].familyBillableTokens, 63000);
      assert.equal(insData.sessions[0].subagentsCount, 2);
      assert.equal(insData.sessions[0].subagentBillableTokens, 21000 + 31500);
      assert.ok(Math.abs(insData.sessions[0].familyCost - (insData.sessions[0].cost + insData.sessions[0].subagentCost)) < 1e-9);
      const insCostSorted = await isoStore.getInsights({ range: 'all', sort: 'cost' });
      assert.equal(insCostSorted.sessions[0].id, rootId, 'sort=cost must rank by familyCost');
      assert.equal(insData.rankings.projects[0].count, 2);
      assert.equal(insData.rankings.projects[0].tokens, 10500 + 40000 + 21000 + 31500);
      const todayCell = insData.heatmap56[insData.heatmap56.length - 1];
      assert.equal(todayCell.sessions, 2, 'heatmap sessions mode must count only root conversations');
      assert.equal(todayCell.tokens, 10500 + 40000 + 21000 + 31500);
      console.log('[verify] Subagent Insights filtering + 2-level rollup + family sort + zero token loss OK');
    } finally {
      if (prevAgyDir === undefined) delete process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
      else process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = prevAgyDir;
      if (prevDataDirSub === undefined) delete process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
      else process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = prevDataDirSub;
      rmSync(subRootDir, { recursive: true, force: true });
    }

    // 8. TASK-04: git-branch (normal repo, worktree, detached HEAD, non-git)
    {
      clearGitBranchCache();
      const gitTmp = mkdtempSync(join(tmpdir(), 'agy-git-branch-'));
      try {
        const normalRepo = join(gitTmp, 'normal-repo');
        const nestedDir = join(normalRepo, 'a', 'b', 'c');
        mkdirSync(join(normalRepo, '.git'), { recursive: true });
        mkdirSync(nestedDir, { recursive: true });
        writeFileSync(join(normalRepo, '.git', 'HEAD'), 'ref: refs/heads/feat/hud-test\n', 'utf8');
        const resNormal = resolveGitBranch(nestedDir, { force: true });
        assert.equal(resNormal.available, true);
        assert.equal(resNormal.branch, 'feat/hud-test');
        assert.equal(resNormal.detached, false);
        assert.equal(resNormal.repoRoot, normalRepo);

        const wtMeta = join(gitTmp, 'wt-meta');
        const wtDir = join(gitTmp, 'wt-work');
        mkdirSync(wtMeta, { recursive: true });
        mkdirSync(wtDir, { recursive: true });
        writeFileSync(join(wtMeta, 'HEAD'), 'ref: refs/heads/worktree-branch\n', 'utf8');
        writeFileSync(join(wtDir, '.git'), 'gitdir: ../wt-meta\n', 'utf8');
        const resWt = resolveGitBranch(wtDir, { force: true });
        assert.equal(resWt.available, true);
        assert.equal(resWt.branch, 'worktree-branch');
        assert.equal(resWt.detached, false);

        const detachedRepo = join(gitTmp, 'detached-repo');
        mkdirSync(join(detachedRepo, '.git'), { recursive: true });
        writeFileSync(join(detachedRepo, '.git', 'HEAD'), 'A1B2C3D4E5F60718293A4B5C6D7E8F9012345678\n', 'utf8');
        const resDetached = resolveGitBranch(detachedRepo, { force: true });
        assert.equal(resDetached.available, true);
        assert.equal(resDetached.branch, 'a1b2c3d');
        assert.equal(resDetached.detached, true);

        const plainDir = join(gitTmp, 'plain-dir');
        mkdirSync(plainDir, { recursive: true });
        const resPlain = resolveGitBranch(plainDir, { force: true });
        assert.equal(resPlain.available, false);
        assert.equal(resPlain.branch, '');
      } finally {
        clearGitBranchCache();
        rmSync(gitTmp, { recursive: true, force: true });
      }
      console.log('[verify] TASK-04 git-branch OK');
    }

    // 9. TASK-04/07: PLUGIN_VERSION & prefs nativeHud* validation & POST/GET persistence
    {
      const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
      assert.equal(PLUGIN_VERSION, manifest.version, 'PLUGIN_VERSION must match plugin.json version');
      assert.equal(DEFAULT_PREFS.nativeHudEnabled, false);
      assert.equal(DEFAULT_PREFS.nativeHudShowContext, true);
      assert.equal('nativeHudShowQuota' in DEFAULT_PREFS, false, 'DEFAULT_PREFS must not contain nativeHudShowQuota');
      assert.equal(DEFAULT_PREFS.nativeHudShowSpeed, true);
      assert.equal(DEFAULT_PREFS.nativeHudShowGit, true);
      const bad = sanitizePrefs({ nativeHudEnabled: 'yes', nativeHudShowContext: 0, nativeHudShowQuota: false, nativeHudShowSpeed: null, nativeHudShowGit: 'no' });
      assert.equal(bad.nativeHudEnabled, false);
      assert.equal(bad.nativeHudShowContext, true);
      assert.equal('nativeHudShowQuota' in bad, false, 'legacy nativeHudShowQuota must be silently ignored');
      assert.equal(bad.nativeHudShowSpeed, true);
      assert.equal(bad.nativeHudShowGit, true);

      const prefsTmp = mkdtempSync(join(tmpdir(), 'agy-hud-prefs-'));
      const prevDataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
      let prefsServer = null;
      try {
        process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = prefsTmp;
        const prefsRouter = createRouter({ version: '0.1.8' });
        prefsServer = await startStandaloneServer(prefsRouter, { port: 0, host: '127.0.0.1' });
        const postRes = await fetch(`${prefsServer.url}/api/prefs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nativeHudEnabled: true, nativeHudShowGit: false }),
        });
        assert.equal(postRes.status, 200);
        const postBody = await postRes.json();
        assert.equal(postBody.nativeHudEnabled, true);
        assert.equal(postBody.nativeHudShowGit, false);
        const getBody = await (await fetch(`${prefsServer.url}/api/prefs`)).json();
        assert.equal(getBody.nativeHudEnabled, true);
        assert.equal(getBody.nativeHudShowGit, false);
        const statusBody = await (await fetch(`${prefsServer.url}/api/native-hud/status`)).json();
        assert.equal(statusBody.status, 'disabled');
        const reconRes = await fetch(`${prefsServer.url}/api/native-hud/reconnect`, { method: 'POST' });
        assert.equal(reconRes.status, 200);
        const reconBody = await reconRes.json();
        assert.equal(reconBody.status, 'disabled', 'unstarted standalone reconnect must stay disabled');
        assert.equal(reconBody.attachedCount, 0);
      } finally {
        if (prefsServer) await prefsServer.close();
        if (prevDataDir === undefined) delete process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
        else process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = prevDataDir;
        rmSync(prefsTmp, { recursive: true, force: true });
      }
      console.log('[verify] TASK-04 prefs OK');
    }

    // 10. TASK-04: hud-snapshot & /api/hud isolation + rev short-circuit
    {
      const hudTmp = mkdtempSync(join(tmpdir(), 'agy-hud-api-'));
      const prevAgyDir = process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
      const prevDataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
      let hudServer = null;
      try {
        const agyDir = join(hudTmp, 'agy');
        const brainDir = join(agyDir, 'brain');
        const dataDir = join(hudTmp, 'data');
        const wsDir = join(hudTmp, 'demo-ws');
        mkdirSync(brainDir, { recursive: true });
        mkdirSync(dataDir, { recursive: true });
        mkdirSync(join(wsDir, '.git'), { recursive: true });
        writeFileSync(join(wsDir, '.git', 'HEAD'), 'ref: refs/heads/hud/demo\n', 'utf8');

        const convId = 'conv-test-hud-1';
        const nowIso = new Date().toISOString();
        const wsUri = `file:///${wsDir.replace(/\\/g, '/')}`;
        const db = new DatabaseSync(join(agyDir, 'conversation_summaries.db'));
        db.exec('CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, step_count INTEGER, last_modified_time TEXT, workspace_uris TEXT, status TEXT, project_id TEXT, agent_name TEXT, parent_conversation_id TEXT, nesting_depth INTEGER, last_user_input_time TEXT);');
        db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
          convId, 'HUD Test Session', '', 2, nowIso, wsUri, 'CASCADE_RUN_STATUS_IDLE', 'demo-ws', '', '', 0, nowIso
        );
        db.close();

        const logDir = join(brainDir, convId, '.system_generated', 'logs');
        mkdirSync(logDir, { recursive: true });
        writeFileSync(
          join(logDir, 'transcript.jsonl'),
          [
            JSON.stringify({ step_index: 0, type: 'USER_INPUT', source: 'USER', status: 'DONE', created_at: nowIso, content: 'hello hud' }),
            JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', created_at: nowIso, model: 'gemini-4-neon-high', input_tokens: 1200, cache_read_tokens: 800, output_tokens: 250, duration_ms: 1500, content: 'hud reply', tool_calls: [] }),
          ].join('\n') + '\n',
          'utf8'
        );

        process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = agyDir;
        process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = dataDir;
        const hudRouter = createRouter({ version: '0.1.8' });
        hudServer = await startStandaloneServer(hudRouter, { port: 0, host: '127.0.0.1' });

        const emptyBody = await (await fetch(`${hudServer.url}/api/hud`)).json();
        assert.equal(emptyBody.hasSession, false);
        assert.equal(emptyBody.reason, 'missing_conversation_id');
        assert.equal(emptyBody.context, null);
        assert.equal(emptyBody.quota, undefined, 'empty /api/hud snapshot must not contain quota');

        const fullBody = await (await fetch(`${hudServer.url}/api/hud?id=${encodeURIComponent(convId)}`)).json();
        assert.equal(fullBody.hasSession, true);
        assert.equal(fullBody.conversationId, convId);
        assert.ok(fullBody.context && fullBody.context.compactionLimit > 0);
        assert.equal(fullBody.quota, undefined, 'full /api/hud snapshot must not contain quota');
        assert.ok(fullBody.speed && typeof fullBody.speed.avgDecodeTps === 'number');
        assert.equal(fullBody.git.available, true);
        assert.equal(fullBody.git.branch, 'hud/demo');
        assert.equal(fullBody.rev.length, 16);

        const unchangedBody = await (await fetch(`${hudServer.url}/api/hud?id=${encodeURIComponent(convId)}&rev=${encodeURIComponent(fullBody.rev)}`)).json();
        assert.deepEqual(unchangedBody, { unchanged: true, rev: fullBody.rev });

        // Direct buildHudSnapshot without quota must omit quota and preserve stable rev across 25ms
        const mockProjStore = { listSessionsFast: async () => [] };
        const snap1 = await buildHudSnapshot({
          conversationId: '',
          projectionStore: mockProjStore,
        });
        await new Promise(r => setTimeout(r, 25));
        const snap2 = await buildHudSnapshot({
          conversationId: '',
          projectionStore: mockProjStore,
        });
        assert.equal(snap1.quota, undefined, 'direct buildHudSnapshot must not include quota');
        assert.equal(snap2.quota, undefined, 'direct buildHudSnapshot must not include quota');
        assert.equal(snap2.rev, snap1.rev, 'buildHudSnapshot rev must stay stable across 25ms');
      } finally {
        if (hudServer) await hudServer.close();
        if (prevAgyDir === undefined) delete process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
        else process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = prevAgyDir;
        if (prevDataDir === undefined) delete process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
        else process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = prevDataDir;
        clearGitBranchCache();
        rmSync(hudTmp, { recursive: true, force: true });
      }
      console.log('[verify] TASK-04 /api/hud OK');
    }

    // 11. TASK-04: cdp-client port parsing & target filtering
    {
      const cdpTmp = mkdtempSync(join(tmpdir(), 'agy-cdp-test-'));
      try {
        const validFile = join(cdpTmp, 'DevToolsActivePort');
        writeFileSync(validFile, '9222\n/devtools/browser/abc\n', 'utf8');
        assert.equal(readDevToolsPort(validFile), 9222);
        const badFile = join(cdpTmp, 'BadPort');
        writeFileSync(badFile, '70000\n', 'utf8');
        assert.equal(readDevToolsPort(badFile), null);
        assert.equal(readDevToolsPort(join(cdpTmp, 'Missing')), null);
        assert.equal(resolveDevToolsPortFile({ env: { AGY_CONTEXT_CDP_PORT_FILE: validFile } }), validFile);
        assert.ok(buildManualLaunchCommand({ platform: 'win32' }).includes('--remote-debugging-port=0'));
        assert.equal(isAntigravityMainTarget({ type: 'page', url: 'https://127.0.0.1:12345/c/abc', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1' }), true);
        assert.equal(isAntigravityMainTarget({ type: 'page', url: 'https://127.0.0.1:31772/c/abc?tab=sidecar__agy-context%2Fcontext_panel__%2F', title: 'Agy-Context-New - Plugin - Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1b' }), true);
        assert.equal(isAntigravityMainTarget({ type: 'page', url: 'http://127.0.0.1:17846/', title: 'agy-context', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1c' }), false);
        assert.equal(isAntigravityMainTarget({ type: 'page', url: 'https://127.0.0.1:12345/swarm', title: 'Swarm', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/2' }), false);
        assert.equal(isAntigravityMainTarget({ type: 'page', url: 'https://example.com/c/abc', title: 'Remote', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/3' }), false);
        assert.equal(isAntigravityMainTarget({ type: 'background_page', url: 'https://127.0.0.1:12345/c/abc', title: 'BG', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/4' }), false);
      } finally {
        rmSync(cdpTmp, { recursive: true, force: true });
      }
      console.log('[verify] TASK-04 cdp-client OK');
    }

    // 12. TASK-04: native-hud-host lifecycle with mock CDP
    {
      let mockPrefs = { lang: 'zh', themeMode: 'dark', nativeHudEnabled: false, nativeHudShowContext: true, nativeHudShowSpeed: true, nativeHudShowGit: true };
      let mockPort = null;
      let discoverCalls = 0;
      let connectCalls = 0;
      const sentCalls = [];
      let bindingHandler = null;
      let mockOpen = true;
      let closeCalled = false;
      const mockClient = {
        async send(method, params = {}) { sentCalls.push({ method, params }); return {}; },
        onEvent(method, fn) { if (method === 'Runtime.bindingCalled') bindingHandler = fn; return () => {}; },
        onClose() { return () => {}; },
        close() { mockOpen = false; closeCalled = true; },
        isOpen() { return mockOpen; },
      };
      const fakeSnap = { conversationId: 'conv-1', hasSession: true, context: { usedTokens: 1200, compactionLimit: 200000, usagePct: 0.6 }, speed: { avgDecodeTps: 42 }, git: { available: true, branch: 'main', detached: false, workspaceName: 'demo' }, rev: '0123456789abcdef', updatedAt: Date.now() };
      const host = createNativeHudHost({
        version: '0.1.8',
        portFile: 'mock-port-file',
        platform: 'win32',
        pollIntervalMs: 60000,
        getPrefs: () => mockPrefs,
        getHudSnapshot: async ({ conversationId }) => ({ ...fakeSnap, conversationId }),
        readPort: () => mockPort,
        discoverTargets: async () => { discoverCalls++; return [{ id: 'target-1', type: 'page', title: 'Antigravity', url: 'https://127.0.0.1:12345/c/conv-1', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/target-1' }]; },
        connectTarget: async () => { connectCalls++; mockOpen = true; closeCalled = false; return mockClient; },
      });

      host.start();
      assert.equal(host.getStatus().status, 'disabled');
      assert.equal(discoverCalls, 0);
      assert.equal(connectCalls, 0);

      mockPrefs = { ...mockPrefs, nativeHudEnabled: true };
      const missingStatus = await host.syncPrefs(mockPrefs);
      assert.equal(missingStatus.status, 'port_missing');
      assert.ok(missingStatus.manualLaunchCmd.includes('--remote-debugging-port=0'));

      mockPort = 9222;
      const connectedStatus = await host.reconnect();
      assert.equal(connectedStatus.status, 'connected');
      assert.equal(connectedStatus.attachedCount, 1);
      assert.ok(sentCalls.some(c => c.method === 'Runtime.addBinding' && c.params?.name === HUD_BINDING_NAME));
      assert.ok(sentCalls.some(c => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('__agyContextHud')));

      const beforeR1 = sentCalls.length;
      bindingHandler({ name: HUD_BINDING_NAME, payload: JSON.stringify({ type: 'requestSnapshot', requestId: 'r1', conversationId: 'conv-1' }) });
      await new Promise(r => setTimeout(r, 20));
      const r1 = sentCalls.slice(beforeR1).find(c => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('"requestId":"r1"'));
      assert.ok(r1 && r1.params.expression.includes('"unchanged":false') && r1.params.expression.includes(`"rev":"${fakeSnap.rev}"`));

      const beforeR2 = sentCalls.length;
      bindingHandler({ name: HUD_BINDING_NAME, payload: JSON.stringify({ type: 'requestSnapshot', requestId: 'r2', conversationId: 'conv-1', rev: fakeSnap.rev }) });
      await new Promise(r => setTimeout(r, 20));
      const r2 = sentCalls.slice(beforeR2).find(c => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('"requestId":"r2"'));
      assert.ok(r2 && r2.params.expression.includes('"unchanged":true'));

      const beforeOff = sentCalls.length;
      mockPrefs = { ...mockPrefs, nativeHudEnabled: false };
      const offStatus = await host.syncPrefs(mockPrefs);
      assert.equal(offStatus.status, 'disabled');
      assert.equal(offStatus.attachedCount, 0);
      assert.equal(closeCalled, true);
      assert.ok(sentCalls.slice(beforeOff).some(c => c.method === 'Runtime.evaluate' && String(c.params?.expression).includes('dispose')));

      await host.stop();
      console.log('[verify] TASK-04 native-hud-host lifecycle OK');
    }

    // 13. TASK-05: Native HUD Shadow DOM script syntax, router wiring & i18n hud* symmetry
    {
      // 13a. Standalone hud/inject.js & hud/inject.css integrity, vm.Script syntax & assembler idempotency
      const injectJsUrl = new URL('../sidecars/context_panel/lib/hud/inject.js', import.meta.url);
      const injectCssUrl = new URL('../sidecars/context_panel/lib/hud/inject.css', import.meta.url);
      assert.equal(existsSync(injectJsUrl), true, 'lib/hud/inject.js must exist');
      assert.equal(existsSync(injectCssUrl), true, 'lib/hud/inject.css must exist');
      const rawInjectJs = readFileSync(injectJsUrl, 'utf8');
      const rawInjectCss = readFileSync(injectCssUrl, 'utf8');
      assert.ok(rawInjectJs.trim().length > 0, 'lib/hud/inject.js must be non-empty');
      assert.ok(rawInjectCss.trim().length > 0, 'lib/hud/inject.css must be non-empty');
      assert.doesNotThrow(() => new vm.Script(rawInjectJs), 'lib/hud/inject.js must parse directly as classic script');
      assert.equal(/^\s*(?:import|export)\s+/m.test(rawInjectJs), false, 'lib/hud/inject.js must not contain top-level import/export');

      const hudSource = buildNativeHudScript({
        version: '0.1.8',
        config: {
          lang: 'zh',
          themeMode: 'auto',
          showContext: true,
          showSpeed: true,
          showGit: true,
        },
      });
      assert.doesNotThrow(() => new vm.Script(hudSource), 'buildNativeHudScript must parse cleanly as classic script');
      assert.equal(/^\s*(?:import|export)\s+/m.test(hudSource), false, 'injected script must not contain top-level import/export');
      assert.equal(hudSource.includes('__AGY_HUD_VERSION__'), false, 'output must not leave __AGY_HUD_VERSION__ placeholder');
      assert.equal(hudSource.includes('__AGY_HUD_INIT_CFG__'), false, 'output must not leave __AGY_HUD_INIT_CFG__ placeholder');
      assert.equal(hudSource.includes('__AGY_HUD_CSS__'), false, 'output must not leave __AGY_HUD_CSS__ placeholder');
      const hudCssMatch = hudSource.match(/const HUD_CSS = ("(?:\\.|[^"\\])*");/);
      assert.ok(hudCssMatch, 'output must embed HUD_CSS JSON string literal');
      const embeddedHudCss = JSON.parse(hudCssMatch[1]);
      assert.ok(embeddedHudCss.includes(':host([data-agy-context-hud-root="inline"])'), 'compacted CSS must keep inline :host selector');
      assert.ok(embeddedHudCss.includes(':host([data-agy-context-hud-root="fallback"])'), 'compacted CSS must keep fallback :host selector');
      assert.ok(embeddedHudCss.includes(':host([data-agy-context-hud-root="git"])'), 'compacted CSS must keep git :host selector');
      assert.ok(embeddedHudCss.includes(':host([data-agy-context-hud-root="popover"])'), 'compacted CSS must keep popover :host selector');
      assert.ok(embeddedHudCss.includes('.hud-popover.is-open'), 'compacted CSS must keep .hud-popover.is-open selector');
      const hudSourceEn = buildNativeHudScript({ version: '9.9.9', config: { lang: 'en', themeMode: 'light', showGit: false } });
      assert.ok(hudSourceEn.includes('"9.9.9"') && hudSourceEn.includes('"lang":"en"') && hudSourceEn.includes('"showGit":false'), 'second call must inject its own version and config');
      const hudSourceZhAgain = buildNativeHudScript({ version: '0.1.8', config: { lang: 'zh', themeMode: 'auto', showContext: true, showSpeed: true, showGit: true } });
      assert.equal(hudSourceZhAgain, hudSource, 'repeated calls with identical inputs must be idempotent without cache pollution');
      assert.ok(hudSource.includes('attachShadow'), 'injected script must use Shadow DOM');
      assert.ok(hudSource.includes('data-agy-context-hud-root'), 'injected script must mark root container');
      assert.ok(hudSource.includes('__agyContextHud'), 'injected script must expose __agyContextHud');
      assert.ok(hudSource.includes('__agyContextHudSend'), 'injected script must use __agyContextHudSend');
      assert.ok(hudSource.includes('dispose'), 'injected script must implement dispose()');
      assert.ok(hudSource.includes("tokenSource === 'measured'"), 'injected script must check tokenSource === measured');
      assert.ok(hudSource.includes('bucket_other'), 'injected script must include bucket_other for 10-bucket composition');
      assert.equal(hudSource.includes('bucket_toolResults'), false, 'injected script must not use non-existent bucket_toolResults');

      // 13b. createRouter wires full Shadow DOM script (not placeholder) into nativeHudHost
      const rTmp = mkdtempSync(join(tmpdir(), 'agy-hud-wire-'));
      const prevDataDirWire = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
      try {
        process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = rTmp;
        const evalExpressions = [];
        const mockWireClient = {
          async send(method, params = {}) {
            if (method === 'Runtime.evaluate' && params?.expression) {
              evalExpressions.push(String(params.expression));
            }
            return {};
          },
          onEvent() { return () => {}; },
          onClose() { return () => {}; },
          close() {},
          isOpen() { return true; },
        };
        const wireRouter = createRouter({
          version: '0.1.8',
          nativeHudOptions: {
            portFile: 'mock-port-file',
            pollIntervalMs: 60000,
            readPort: () => 9222,
            discoverTargets: async () => [{
              id: 'wire-1',
              type: 'page',
              title: 'Antigravity',
              url: 'https://127.0.0.1:12345/c/wire-1',
              webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/wire-1',
            }],
            connectTarget: async () => mockWireClient,
          },
        });
        wireRouter.startNativeHud();
        wireRouter.handleSavePrefs({ nativeHudEnabled: true });
        await wireRouter.handleNativeHudReconnect();
        const injectedExpr = evalExpressions.find(e => e.includes('data-agy-context-hud-root') && e.includes('attachShadow'));
        assert.ok(injectedExpr, 'createRouter must inject full Shadow DOM script into nativeHudHost');
        await wireRouter.stopNativeHud();
      } finally {
        if (prevDataDirWire === undefined) delete process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
        else process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = prevDataDirWire;
        rmSync(rTmp, { recursive: true, force: true });
      }

      // 13c. i18n.js zh/en hud* key symmetry & non-empty strings
      const i18nSrc = readFileSync(new URL('../sidecars/context_panel/web/js/i18n.js', import.meta.url), 'utf8');
      const sandbox = { window: {} };
      sandbox.globalThis = sandbox;
      vm.runInNewContext(i18nSrc, sandbox);
      const i18nMod = sandbox.window.AGY_CTX?.i18n;
      assert.ok(i18nMod && typeof i18nMod.t === 'function' && typeof i18nMod.setLang === 'function', 'i18n API must load cleanly');
      const enSplitIdx = i18nSrc.indexOf('\n    en: {');
      assert.ok(enSplitIdx > 0, 'i18n.js must contain zh and en sections');
      const zhPart = i18nSrc.slice(0, enSplitIdx);
      const enPart = i18nSrc.slice(enSplitIdx);
      const extractHudKeys = (part) => [...part.matchAll(/^\s+(hud[A-Za-z0-9_]+)\s*:/gm)].map(m => m[1]).sort();
      const zhHudKeys = extractHudKeys(zhPart);
      const enHudKeys = extractHudKeys(enPart);
      assert.equal(zhHudKeys.includes('hudShowQuota'), false, 'hudShowQuota must be removed from i18n.js');
      assert.ok(zhHudKeys.length >= 15, 'expected full set of hud* i18n keys');
      assert.deepEqual(zhHudKeys, enHudKeys, 'zh and en hud* i18n keys must match 1-to-1');
      const extractAllKeys = (part) => [...part.matchAll(/^      ([A-Za-z0-9_]+)\s*:/gm)].map(m => m[1]);
      const zhAllKeys = extractAllKeys(zhPart);
      const enAllKeys = extractAllKeys(enPart);
      assert.equal(new Set(zhAllKeys).size, zhAllKeys.length, 'i18n.js zh must have no duplicate keys');
      assert.equal(new Set(enAllKeys).size, enAllKeys.length, 'i18n.js en must have no duplicate keys');
      assert.equal(zhAllKeys.filter(k => k === 'catToolDefs').length, 1, 'zh catToolDefs must appear once');
      assert.equal(enAllKeys.filter(k => k === 'catToolDefs').length, 1, 'en catToolDefs must appear once');
      assert.deepEqual([...zhAllKeys].sort(), [...enAllKeys].sort(), 'i18n.js zh and en full key sets must match 1-to-1');
      for (const k of zhHudKeys) {
        i18nMod.setLang('zh');
        const zhVal = i18nMod.t(k);
        i18nMod.setLang('en');
        const enVal = i18nMod.t(k);
        assert.ok(typeof zhVal === 'string' && zhVal.trim().length > 0 && zhVal !== k, `zh.${k} must resolve`);
        assert.ok(typeof enVal === 'string' && enVal.trim().length > 0 && enVal !== k, `en.${k} must resolve`);
      }
      for (const k of ['tokenUsageLabel', 'tokenInShort', 'tokenCacheShort', 'tokenOutShort']) {
        assert.ok(zhAllKeys.includes(k) && enAllKeys.includes(k), `i18n.js must include ${k} in both zh and en`);
        i18nMod.setLang('zh');
        const zhVal = i18nMod.t(k);
        i18nMod.setLang('en');
        const enVal = i18nMod.t(k);
        assert.ok(typeof zhVal === 'string' && zhVal.trim().length > 0 && zhVal !== k, `zh.${k} must resolve`);
        assert.ok(typeof enVal === 'string' && enVal.trim().length > 0 && enVal !== k, `en.${k} must resolve`);
      }
      const statsViewSrc = readFileSync(new URL('../sidecars/context_panel/web/js/views/stats.js', import.meta.url), 'utf8');
      assert.ok(statsViewSrc.includes('tokenUsageLabel'), 'stats.js must render Token Usage rich tile');
      assert.ok(statsViewSrc.includes('dsh-tile-bar--segmented'), 'stats.js must include segmented token bar');
      assert.ok(statsViewSrc.includes('dsh-token-cost-badge'), 'stats.js must include token cost badge');
      const appCssSrc = readFileSync(new URL('../sidecars/context_panel/web/styles/app.css', import.meta.url), 'utf8');
      assert.equal(appCssSrc.includes('.dsh-stat-tile:nth-child(8)'), false, 'app.css must replace :nth-child(8) with .dsh-stat-tile--events');
      assert.ok(appCssSrc.includes('.dsh-stat-tile--events'), 'app.css must style .dsh-stat-tile--events');
      assert.ok(appCssSrc.includes('.dsh-tile-bar--segmented'), 'app.css must style .dsh-tile-bar--segmented');
      console.log('[verify] TASK-05 Native HUD script, router wiring & i18n symmetry OK');
    }

    // 14. TASK-06: Official plugins/subagents/rules split, live SessionDetailStore refresh, HUD snapshot fields & host self-heal
    {
      // 14a. official-context independent split for plugins / subagents / rules
      const splitParsed = parseOfficialContext([
        {
          stepIndices: [1],
          chatModel: {
            model: 'gemini-4-neon-high',
            usage: { inputTokens: 12000, cacheReadTokens: 38000, outputTokens: 400 },
            chatStartMetadata: {
              contextWindowMetadata: {
                estimatedTokensUsed: 50000,
                maxContextTokens: 1000000,
                tokenBreakdown: {
                  groups: [
                    { type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 10000 },
                    { type: 'TOKEN_TYPE_TOOLS', numTokens: 8000 },
                    { type: 'TOKEN_TYPE_MCP_TOOLS', numTokens: 2000 },
                    { type: 'TOKEN_TYPE_SKILLS', numTokens: 3000 },
                    { type: 'TOKEN_TYPE_PLUGINS', numTokens: 1500 },
                    { type: 'TOKEN_TYPE_SUBAGENTS', numTokens: 2500 },
                    { type: 'TOKEN_TYPE_RULES', numTokens: 1000 },
                    { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: 22000, children: [{ name: '0: USER_INPUT', numTokens: 22000 }] },
                  ],
                },
              },
            },
          },
        },
      ]);
      assert.ok(splitParsed && splitParsed.hasBreakdown);
      assert.equal(splitParsed.fixed.plugins, 1500);
      assert.equal(splitParsed.fixed.subagents, 2500);
      assert.equal(splitParsed.fixed.rules, 1000);
      assert.equal(officialFixedTotals(splitParsed).injected, 5000);

      // 14b. SessionDetailStore live official metadata refresh even when transcript mtimeMs/size unchanged
      const liveTmp = mkdtempSync(join(tmpdir(), 'agy-live-official-'));
      const prevAgyDirLive = process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
      const prevLsAddrLive = process.env.ANTIGRAVITY_LS_ADDRESS;
      const prevLsTokenLive = process.env.ANTIGRAVITY_CSRF_TOKEN;
      let lsStage = 1;
      const mockLsServer = createHttpServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (lsStage === 1) {
          res.end(JSON.stringify({
            generatorMetadata: [
              {
                stepIndices: [1],
                chatModel: {
                  model: 'gemini-4-neon-high',
                  usage: { inputTokens: 10000, cacheReadTokens: 40000, outputTokens: 200 },
                  streamingDuration: '2.0s',
                  timeToFirstToken: '0.5s',
                  chatStartMetadata: {
                    contextWindowMetadata: {
                      estimatedTokensUsed: 50000,
                      maxContextTokens: 1000000,
                      tokenBreakdown: {
                        groups: [{ type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 10000 }],
                      },
                    },
                  },
                },
              },
            ],
          }));
        } else {
          res.end(JSON.stringify({
            generatorMetadata: [
              {
                stepIndices: [1],
                chatModel: {
                  model: 'gemini-4-neon-high',
                  usage: { inputTokens: 10000, cacheReadTokens: 40000, outputTokens: 200 },
                  streamingDuration: '2.0s',
                  timeToFirstToken: '0.5s',
                },
              },
              {
                stepIndices: [3],
                chatModel: {
                  model: 'gemini-4-neon-high',
                  usage: { inputTokens: 20000, cacheReadTokens: 100000, outputTokens: 600 },
                  streamingDuration: '4.0s',
                  timeToFirstToken: '0.6s',
                  chatStartMetadata: {
                    contextWindowMetadata: {
                      estimatedTokensUsed: 120000,
                      maxContextTokens: 1000000,
                      tokenBreakdown: {
                        groups: [{ type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 10000 }],
                      },
                    },
                  },
                },
              },
            ],
          }));
        }
      });

      try {
        await new Promise((resolve) => mockLsServer.listen(0, '127.0.0.1', resolve));
        const lsPort = mockLsServer.address().port;
        process.env.ANTIGRAVITY_LS_ADDRESS = `http://127.0.0.1:${lsPort}`;
        process.env.ANTIGRAVITY_CSRF_TOKEN = 'test-csrf-live';
        clearLsCache();

        const convIdLive = 'conv-live-official-1';
        const brainDirLive = join(liveTmp, 'brain');
        const logDirLive = join(brainDirLive, convIdLive, '.system_generated', 'logs');
        mkdirSync(logDirLive, { recursive: true });
        const nowIsoLive = new Date().toISOString();
        writeFileSync(
          join(logDirLive, 'transcript.jsonl'),
          [
            JSON.stringify({ step_index: 0, type: 'USER_INPUT', source: 'USER', status: 'DONE', created_at: nowIsoLive, content: 'hi' }),
            JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', created_at: nowIsoLive, model: 'gemini-4-neon-high', input_tokens: 1000, output_tokens: 200, duration_ms: 1500, content: 'ok', tool_calls: [] }),
          ].join('\n') + '\n',
          'utf8'
        );
        process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = liveTmp;

        const liveStore = new SessionDetailStore();
        const firstLoaded = await liveStore.load(convIdLive, { id: convIdLive, title: 'Live' }, { force: false });
        assert.ok(firstLoaded);
        assert.equal(firstLoaded.currentContext.usedTokens, 50200);

        lsStage = 2;
        clearLsCache();
        firstLoaded._officialCheckedAt = Date.now() - 5000;
        const refreshedLoaded = await liveStore.load(convIdLive, { id: convIdLive, title: 'Live' }, { force: false });
        assert.ok(refreshedLoaded);
        assert.equal(refreshedLoaded.currentContext.usedTokens, 120600, 'SessionDetailStore must rebuild cache when official metadata fingerprint changes');
      } finally {
        await new Promise((resolve) => mockLsServer.close(resolve));
        clearLsCache();
        if (prevAgyDirLive === undefined) delete process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
        else process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = prevAgyDirLive;
        if (prevLsAddrLive === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS;
        else process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddrLive;
        if (prevLsTokenLive === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN;
        else process.env.ANTIGRAVITY_CSRF_TOKEN = prevLsTokenLive;
        rmSync(liveTmp, { recursive: true, force: true });
      }

      // 14c. buildHudSnapshot new breakdown, stepCache, speed.session, meta fallback & rev stability
      const mockSteps = Array.from({ length: 16 }, (_, idx) => ({
        seq: idx,
        actualModel: 'gemini-4-neon',
        model: 'gemini-4-neon',
        displayTokensPerSec: 110 + idx * 5,
        tokensPerSec: 110 + idx * 5,
        ttftMs: 1200 + idx * 50,
        actual: {
          outputTokens: 300 + idx * 10,
          totalPromptTokens: 100000,
          cacheReadTokens: 90000,
          cacheHitRate: 0.9,
        },
      }));
      const mockOverview = {
        id: 'conv-snap-6',
        meta: {
          id: 'conv-snap-6',
          model: 'gemini-4-neon',
          modelLabel: 'Gemini 4 Neon',
          modelLabelZh: 'Gemini 4 Neon',
          workspacePath: '',
          workspaceName: '',
        },
        currentContext: {
          usedTokens: 484300,
          contextWindow: 786400,
          nativeContextWindow: 1000000,
          usagePct: 61.6,
          nativeUsagePct: 48.4,
          tokenSource: 'measured',
          tokenSourceReason: 'official_breakdown',
          compactedAfterLatestPlanner: false,
          actual: {
            inputTokens: 12000,
            cacheCreationTokens: 3000,
            cacheReadTokens: 469300,
            totalPromptTokens: 484300,
          },
          official: {
            hasBreakdown: true,
            fixed: {
              systemPrompt: 32000,
              tools: 24000,
              mcpTools: 6000,
              skills: 9000,
              subagents: 4000,
              plugins: 3500,
              rules: 2500,
              media: 1000,
              other: 2300,
            },
            chat: {
              total: 400000,
              user: 60000,
              assistant: 180000,
              toolResults: 150000,
              injected: 10000,
              media: 0,
              other: 0,
            },
            sections: [
              { title: 'Base Instructions', tokenType: 'TOKEN_TYPE_SYSTEM_PROMPT', tokens: 32000 },
              { title: 'My Skill', tokenType: 'TOKEN_TYPE_SKILLS', tokens: 9000 },
              { title: 'Subagent A', tokenType: 'TOKEN_TYPE_SUBAGENTS', tokens: 4000 },
              { title: 'Plugin A', tokenType: 'TOKEN_TYPE_PLUGINS', tokens: 3500 },
              { title: 'AGENTS.md', tokenType: 'TOKEN_TYPE_RULES', tokens: 2500 },
            ],
            tools: [
              { name: 'read_file', tokens: 12000 },
              { name: 'mcp_github_search', tokens: 6000 },
            ],
          },
        },
        stats: {
          context: { turns: 12, totalSteps: 372, requests: 16, toolCalls: 48, checkpoints: 2, cost: 10.8512 },
          tokens: { billableTotal: 31765000, plannerCacheHitRate: 0.945, cacheTtl: { lastCallMs: 1700000000000 } },
          timing: { latestOutputTokensPerSec: 148.2, outputTokensPerSec: 139.9, endToEndTokensPerSec: 92.4, avgTtftMs: 9500, speedSource: 'measured', modelMs: 1838000, toolMs: 1584000 },
        },
        timeline: { steps: mockSteps },
      };
      const snapOpts = {
        conversationId: 'conv-snap-6',
        projectionStore: { listSessionsFast: async () => [] },
        detailStore: { getOverview: async () => mockOverview },
        readMetaMap: async () => new Map([['conv-snap-6', { title: 'Fallback Title', workspacePath: '/mock/ws', workspaceName: 'mock-ws', status: '' }]]),
        resolveBranch: (wsPath) => ({ available: Boolean(wsPath), branch: 'feat/task-06', detached: false }),
      };
      const hudSnapA = await buildHudSnapshot(snapOpts);
      await new Promise((r) => setTimeout(r, 25));
      const hudSnapB = await buildHudSnapshot(snapOpts);
      assert.equal(hudSnapA.quota, undefined, 'TASK-07 buildHudSnapshot must not include quota');
      assert.equal(hudSnapA.rev, hudSnapB.rev, 'buildHudSnapshot rev must stay stable across 25ms');
      assert.equal(hudSnapA.context.remainingTokens, 786400 - 484300);
      assert.equal(hudSnapA.context.breakdown.source, 'official');
      assert.deepEqual(
        hudSnapA.context.breakdown.items.map((i) => i.key),
        ['messages', 'systemPrompt', 'systemTools', 'skills', 'subagents', 'plugins', 'otherOverhead', 'mcpTools', 'rules']
      );
      assert.ok(hudSnapA.context.stepCache && hudSnapA.context.stepCache.freshInputTokens === 15000);
      assert.equal(hudSnapA.speed.session.turns, 12);
      assert.equal(hudSnapA.speed.session.requests, 16);
      assert.equal(hudSnapA.speed.session.totalSteps, 372);
      assert.equal(hudSnapA.speed.session.costUsd, 10.8512);
      assert.equal(hudSnapA.speed.session.peakDecodeTps, 185);
      assert.equal(hudSnapA.speed.session.recentCalls.length, 14);
      assert.equal(hudSnapA.git.available, true);
      assert.equal(hudSnapA.git.branch, 'feat/task-06');
      assert.equal(hudSnapA.git.workspaceName, 'mock-ws');

      // 14d. native-hud-script syntax, zh/en I18N symmetry & interactive markers
      const hudSrc6 = buildNativeHudScript({ version: '0.1.8', config: { lang: 'zh', themeMode: 'auto' } });
      assert.doesNotThrow(() => new vm.Script(hudSrc6), 'TASK-06 native-hud-script must parse cleanly');
      assert.equal(hudSrc6.includes('data-hud-pill="quota"'), false, 'HUD must not render quota pill');
      assert.equal(hudSrc6.includes('renderQuotaPopover'), false, 'HUD must not include renderQuotaPopover');
      assert.equal(hudSrc6.includes('data-quota-refresh'), false, 'HUD must not include data-quota-refresh');
      assert.equal(hudSrc6.includes('data-open-panel'), false, 'HUD must not include data-open-panel');
      assert.ok(hudSrc6.includes('is-stale'), 'HUD must include offline stale state class');
      assert.ok(hudSrc6.includes('pop-chart-svg'), 'speed card must include SVG throughput & cache chart');
      assert.ok(hudSrc6.includes('data-ctx-toggle'), 'context card must support expandable breakdown rows');
      assert.ok(hudSrc6.includes('data-speed-more'), 'speed card must support collapsible more stats');
      assert.ok(hudSrc6.includes('sess.requests != null'), 'speed card Turns/Steps row must use sess.requests with fallback');
      assert.ok(hudSrc6.includes('speedRawSteps'), 'speed card more stats must include speedRawSteps');
      const i18nMatch = hudSrc6.match(/const I18N = (\{[\s\S]*?\n  \});/);
      assert.ok(i18nMatch, 'must extract I18N block from native-hud-script');
      const extractedI18n = vm.runInNewContext(`(${i18nMatch[1]})`);
      const zhKeys6 = Object.keys(extractedI18n.zh).sort();
      const enKeys6 = Object.keys(extractedI18n.en).sort();
      assert.deepEqual(zhKeys6, enKeys6, 'native-hud-script zh and en I18N keys must be strictly symmetric');
      for (const k of zhKeys6) {
        assert.ok(typeof extractedI18n.zh[k] === 'string' && extractedI18n.zh[k].trim().length > 0, `hud zh.${k} non-empty`);
        assert.ok(typeof extractedI18n.en[k] === 'string' && extractedI18n.en[k].trim().length > 0, `hud en.${k} non-empty`);
      }

      // 14e. native-hud-host periodic liveness probe & self-healing re-injection
      let healConnects = 0;
      let probeAlive = true;
      const healHost = createNativeHudHost({
        version: '0.1.8',
        portFile: 'mock-heal-port',
        pollIntervalMs: 60000,
        getPrefs: () => ({ nativeHudEnabled: true, lang: 'zh', themeMode: 'dark' }),
        getHudSnapshot: async () => null,
        readPort: () => 9222,
        discoverTargets: async () => [{
          id: 'heal-target-1',
          type: 'page',
          title: 'Antigravity',
          url: 'https://127.0.0.1:12345/c/heal-1',
          webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/heal-1',
        }],
        connectTarget: async () => {
          healConnects++;
          let open = true;
          return {
            async send(method, params = {}) {
              if (method === 'Runtime.evaluate' && params?.returnByValue && String(params.expression).includes('__agyContextHud.ready')) {
                return { result: { value: probeAlive } };
              }
              return {};
            },
            onEvent() { return () => {}; },
            onClose() { return () => {}; },
            close() { open = false; },
            isOpen() { return open; },
          };
        },
      });
      healHost.start();
      await healHost.pollOnce();
      assert.equal(healConnects, 1);
      await healHost.pollOnce();
      assert.equal(healConnects, 1, 'alive target must not be re-injected');
      probeAlive = false;
      await healHost.pollOnce();
      assert.equal(healConnects, 2, 'target failing liveness probe must be evicted and re-injected');
      assert.equal(healHost.getStatus().attachedCount, 1);
      await healHost.stop();
      console.log('[verify] TASK-06 official split, live refresh, HUD cards & host self-heal OK');
    }

    // 15. TASK-10: Buffered burst gating, HUD E2E popover sync & streaming badge
    {
      // 15a. isBufferedBurst & evaluateCallSpeed 3-arg gating
      assert.equal(isBufferedBurst(3540, 500, 20000), true, '7080 tok/s buffered tail flush must be flagged');
      const burstEval = evaluateCallSpeed(3540, 500, 20000);
      assert.equal(burstEval.isShortSample, true);
      assert.equal(burstEval.displaySpeed, null);
      assert.equal(burstEval.rawSpeed, 7080);
      assert.equal(isBufferedBurst(436, 1000, 6211), true, '436 tok/s at 16.1% stream ratio must be flagged as buffered burst');
      assert.equal(isBufferedBurst(1687, 4800, 6000), false, '351.4 tok/s over 4.8s real streaming must not be flagged');
      const realFastEval = evaluateCallSpeed(1687, 4800, 6000);
      assert.equal(realFastEval.isShortSample, false);
      assert.equal(realFastEval.displaySpeed, 351.5);
      assert.equal(isBufferedBurst(2500, 1000), true, '2500 tok/s without totalCallMs must still exceed MAX_PLAUSIBLE_DECODE_TPS');
      const implausibleEval = evaluateCallSpeed(2500, 1000);
      assert.equal(implausibleEval.isShortSample, true);
      assert.equal(implausibleEval.displaySpeed, null);

      // 15b. parseOfficialContext filters buffered burst samples from timing totals
      const parsedBurst = parseOfficialContext([
        {
          stepIndices: [1],
          chatModel: {
            model: 'gemini-4-neon-high',
            streamingDuration: '2s',
            timeToFirstToken: '1s',
            usage: { inputTokens: 1000, cacheReadTokens: 9000, outputTokens: 200 },
          },
        },
        {
          stepIndices: [2],
          chatModel: {
            model: 'gemini-4-neon-high',
            streamingDuration: '0.5s',
            timeToFirstToken: '20s',
            usage: { inputTokens: 1000, cacheReadTokens: 9000, outputTokens: 3540 },
          },
        },
      ]);
      assert.equal(parsedBurst.timing.totals.samples, 1, 'buffered burst sample must be excluded from timing.totals.samples');
      assert.equal(parsedBurst.timing.totals.streamingOutputTokens, 200, 'buffered burst outputTokens must not pollute streamingOutputTokens');
      assert.equal(parsedBurst.timing.totals.latestOutputTokensPerSec, 100);

      // 15c. buildHudSnapshot never penetrates isShortSample & populates E2E peak/latest/recentCalls
      const snap10 = await buildHudSnapshot({
        conversationId: 'conv-task-10',
        projectionStore: { listSessionsFast: async () => [] },
        detailStore: {
          getOverview: async () => ({
            id: 'conv-task-10',
            meta: { id: 'conv-task-10', model: 'gemini-4-neon', modelLabel: 'Gemini 4 Neon', modelLabelZh: 'Gemini 4 Neon' },
            stats: {
              context: { turns: 3, totalSteps: 20, requests: 4, toolCalls: 2, checkpoints: 0, cost: 0.5 },
              tokens: { billableTotal: 50000 },
              timing: { latestOutputTokensPerSec: 120, outputTokensPerSec: 115, endToEndTokensPerSec: 42.5, speedSource: 'streaming' },
            },
            timeline: {
              steps: [
                {
                  displayTokensPerSec: 110,
                  tokensPerSec: 110,
                  e2eTokensPerSec: 38.2,
                  isShortSample: false,
                  actual: { outputTokens: 220, totalPromptTokens: 10000, cacheReadTokens: 9000, cacheHitRate: 0.9 },
                },
                {
                  displayTokensPerSec: null,
                  tokensPerSec: 14746.8,
                  rawTokensPerSec: 565243.2,
                  e2eTokensPerSec: 0,
                  isShortSample: true,
                  actual: { outputTokens: 3540, totalPromptTokens: 10000, cacheReadTokens: 9000, cacheHitRate: 0.9 },
                },
                {
                  displayTokensPerSec: 125,
                  tokensPerSec: 125,
                  e2eTokensPerSec: 51.6,
                  isShortSample: false,
                  actual: { outputTokens: 250, totalPromptTokens: 10000, cacheReadTokens: 9200, cacheHitRate: 0.92 },
                },
              ],
            },
          }),
        },
        readMetaMap: async () => new Map(),
        resolveBranch: () => ({ available: false }),
      });
      assert.equal(snap10.speed.session.peakDecodeTps, 125, 'isShortSample burst must not pollute peakDecodeTps');
      assert.equal(snap10.speed.session.peakE2eTps, 51.6, 'peakE2eTps must reflect max valid e2eTokensPerSec');
      assert.equal(snap10.speed.session.latestE2eTps, 51.6, 'latestE2eTps must reflect latest valid e2eTokensPerSec');
      assert.equal(snap10.speed.session.recentCalls.length, 2, 'zero-speed burst step must be filtered from recentCalls');
      assert.deepEqual(snap10.speed.session.recentCalls.map((c) => c.e2eTps), [38.2, 51.6]);

      // 15d. buildNativeHudScript markers for mode toggle, streaming badge & I18N symmetry
      const hudSrc10 = buildNativeHudScript({ version: '0.1.10', config: { lang: 'zh', themeMode: 'auto' } });
      assert.doesNotThrow(() => new vm.Script(hudSrc10), 'TASK-10 native-hud-script must parse cleanly');
      assert.ok(hudSrc10.includes('data-speed-mode'), 'HUD speed popover must include data-speed-mode toggle');
      assert.ok(hudSrc10.includes("s.speedSource === 'streaming'"), 'HUD speed popover must recognize streaming speedSource');
      assert.ok(hudSrc10.includes('.pop-mode-toggle'), 'HUD CSS must include .pop-mode-toggle');
      assert.ok(hudSrc10.includes('spaceAbove >= spaceBelow'), 'HUD positionPopover must prefer larger side instead of flipping below bottom composer');
      assert.ok(hudSrc10.includes('overflow-y:auto') || hudSrc10.includes('overflow-y: auto'), 'HUD popover CSS must allow internal vertical scrolling');
      const i18nMatch10 = hudSrc10.match(/const I18N = (\{[\s\S]*?\n  \});/);
      assert.ok(i18nMatch10, 'must extract I18N block from TASK-10 native-hud-script');
      const extractedI18n10 = vm.runInNewContext(`(${i18nMatch10[1]})`);
      assert.deepEqual(Object.keys(extractedI18n10.zh).sort(), Object.keys(extractedI18n10.en).sort(), 'TASK-10 HUD I18N zh/en must be strictly symmetric');
      console.log('[verify] TASK-10 buffered burst gating, HUD E2E popover sync & streaming badge OK');
    }

    // 16. TASK-11: Hot-path optimizations (tokenizer, pricing 4-epoch cache, parser exitCode, sqlite-meta cache, HUD template, router cache/prefetch/warmup, insights click timer cleanup)
    {
      // 16a. tokenizer ASCII fast path, CJK charCodeAt loop & countLines
      assert.equal(estimateTokens(''), 0);
      assert.equal(estimateTokens('a'), 1);
      assert.equal(estimateTokens('hello world 1234'), 4);
      assert.equal(estimateTokens('你好世界'), Math.max(1, Math.round(4 / 1.5)));
      assert.equal(estimateTokens('Hello 世界'), Math.max(1, Math.round(2 / 1.5 + 6 / 4)));
      assert.equal(estimateTokens('こんにちは世界한국어'), Math.max(1, Math.round(10 / 1.5)));
      assert.equal(countLines(''), 0);
      assert.equal(countLines('single line'), 1);
      assert.equal(countLines('a\nb\nc'), 3);
      assert.equal(countLines('a\r\nb\r\n'), 3);

      // 16b. pricing 4-epoch cutovers (2026-08-13 / 2026-12-01 / 2027-01-01) & cache hits
      const f36E0 = resolveModelMeta('gemini-3.6-flash-high', { at: '2026-08-12T23:59:59Z' });
      const f36E1a = resolveModelMeta('gemini-3.6-flash-high', { at: '2026-08-13T00:00:00Z' });
      const f36E1b = resolveModelMeta('gemini-3.6-flash-high', { at: '2026-10-15T12:00:00Z' });
      const f36E2 = resolveModelMeta('gemini-3.6-flash-high', { at: '2026-12-01T00:00:00Z' });
      const f36E3 = resolveModelMeta('gemini-3.6-flash-high', { at: '2027-01-01T00:00:00Z' });
      assert.equal(f36E0.inputPerM, 1.50);
      assert.equal(f36E1a.inputPerM, 0.75);
      assert.equal(f36E1a, f36E1b, 'same pricing epoch must hit MODEL_META_CACHES');
      assert.equal(f36E2.inputPerM, 0.75);
      assert.equal(f36E3.inputPerM, 1.50);
      const carbE1 = resolveModelMeta('gemini-4-carbon-high', { at: '2026-11-30T23:59:59Z' });
      const carbE2a = resolveModelMeta('gemini-4-carbon-high', { at: '2026-12-01T00:00:00Z' });
      const carbE2b = resolveModelMeta('gemini-4-carbon-high', { at: '2026-12-15T00:00:00Z' });
      assert.equal(carbE1.inputPerM, 2.00);
      assert.equal(carbE2a.inputPerM, 4.00);
      assert.equal(carbE2a, carbE2b, 'same carbon epoch must hit cache');

      // 16c. parser parseToolResultContent last exitCode (stdout literal + tail exitCode, incl. lowercase)
      const resExact = parseToolResultContent(
        'Created At: 2026-12-10T00:00:00Z\nCompleted At: 2026-12-10T00:00:02Z\nstdout: Command exited with code 0\nCommand exited with code 2\n',
        'DONE',
        ''
      );
      assert.equal(resExact.exitCode, 2, 'must take trailing exit code 2 instead of stdout literal 0');
      assert.equal(resExact.isError, true);
      assert.equal(resExact.durationMs, 2000);

      const resLowerTail = parseToolResultContent(
        'stdout: Command exited with code 0\ncommand exited with code 2\n',
        'DONE',
        ''
      );
      assert.equal(resLowerTail.exitCode, 2, 'must take trailing lowercase exit code 2');
      assert.equal(resLowerTail.isError, true);

      const resAllLower = parseToolResultContent(
        'stdout: command exited with code 0\ncommand exited with code 2\n',
        'DONE',
        ''
      );
      assert.equal(resAllLower.exitCode, 2, 'must take trailing exit code when all matches are lowercase');
      assert.equal(resAllLower.isError, true);

      // 16d. sqlite-meta corrupted DB failure must not poison 1s cache
      const metaTmp = mkdtempSync(join(tmpdir(), 'agy-sqlite-meta-11-'));
      const prevAgyMeta = process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
      try {
        const dbFile = join(metaTmp, 'conversation_summaries.db');
        writeFileSync(dbFile, 'CORRUPT_SQLITE_HEADER_DATA', 'utf8');
        process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = metaTmp;
        const badMap = await readConversationMetaMap();
        assert.equal(badMap.size, 0, 'corrupted DB must return empty Map');

        rmSync(dbFile, { force: true });
        const goodDb = new DatabaseSync(dbFile);
        goodDb.exec('CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, step_count INTEGER, last_modified_time TEXT, workspace_uris TEXT, status TEXT, project_id TEXT, agent_name TEXT, parent_conversation_id TEXT, nesting_depth INTEGER, last_user_input_time TEXT);');
        goodDb.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
          'conv-meta-ok', 'Recovered Title', '', 2, '2026-12-10T00:00:00Z', 'file:///ws/demo', 'CASCADE_RUN_STATUS_IDLE', 'demo', '', '', 0, '2026-12-10T00:00:00Z'
        );
        goodDb.close();

        const goodMap1 = await readConversationMetaMap();
        assert.equal(goodMap1.size, 1, 'valid DB immediately after corrupted failure must not be blocked by cache');
        assert.equal(goodMap1.get('conv-meta-ok')?.title, 'Recovered Title');
        const goodMap2 = await readConversationMetaMap();
        assert.equal(goodMap2, goodMap1, 'successful query must hit 1s TTL cache');
      } finally {
        if (prevAgyMeta === undefined) delete process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
        else process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = prevAgyMeta;
        rmSync(metaTmp, { recursive: true, force: true });
      }

      // 16e. native-hud-script multiple configs produce independent valid scripts
      const hudScriptA = buildNativeHudScript({
        version: '0.1.12-alpha',
        config: { lang: 'zh', themeMode: 'dark', showContext: true, showSpeed: true, showGit: true },
      });
      const hudScriptB = buildNativeHudScript({
        version: '0.1.12-beta',
        config: { lang: 'en', themeMode: 'light', showContext: false, showSpeed: true, showGit: false },
      });
      assert.doesNotThrow(() => new vm.Script(hudScriptA));
      assert.doesNotThrow(() => new vm.Script(hudScriptB));
      assert.notEqual(hudScriptA, hudScriptB);
      assert.ok(hudScriptA.includes('"0.1.12-alpha"') && hudScriptA.includes('"lang":"zh"') && hudScriptA.includes('"themeMode":"dark"'));
      assert.ok(hudScriptB.includes('"0.1.12-beta"') && hudScriptB.includes('"lang":"en"') && hudScriptB.includes('"themeMode":"light"') && hudScriptB.includes('"showGit":false'));
      assert.ok(!hudScriptA.includes('__AGY_HUD_VERSION__') && !hudScriptA.includes('__AGY_HUD_INIT_CFG__') && !hudScriptA.includes('__AGY_HUD_CSS__'));

      // 16f. router sessionResponseCache (full + omitSessions=1 with out.json), warmRecentSession, GET /api/prefetch, serveStaticAsset Buffer cache & insights.js click clears prefetchTimer
      const r11Tmp = mkdtempSync(join(tmpdir(), 'agy-task11-router-'));
      const prevAgy11 = process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
      const prevData11 = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
      let r11Server = null;
      try {
        const agyDir11 = join(r11Tmp, 'agy');
        const brainDir11 = join(agyDir11, 'brain');
        const dataDir11 = join(r11Tmp, 'data');
        const conv11 = 'conv-task11-root';
        const logDir11 = join(brainDir11, conv11, '.system_generated', 'logs');
        mkdirSync(logDir11, { recursive: true });
        mkdirSync(dataDir11, { recursive: true });
        const ts11 = new Date().toISOString();
        writeFileSync(
          join(logDir11, 'transcript.jsonl'),
          [
            JSON.stringify({ step_index: 0, type: 'USER_INPUT', source: 'USER', status: 'DONE', created_at: ts11, content: 'hello task 11' }),
            JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', created_at: ts11, model: 'gemini-4-neon-high', input_tokens: 1000, cache_read_tokens: 500, output_tokens: 200, content: 'reply 11', tool_calls: [] }),
          ].join('\n') + '\n',
          'utf8'
        );

        process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = agyDir11;
        process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = dataDir11;
        const router11 = createRouter({ version: '0.1.12' });

        // Single-flight warmRecentSession
        const wp1 = router11.warmRecentSession();
        const wp2 = router11.warmRecentSession();
        assert.equal(wp1, wp2, 'concurrent warmRecentSession must share single-flight promise');
        await wp1;

        // sessionResponseCache full & omitSessions=1
        const full1 = await router11.handleSession({ id: conv11 });
        const full2 = await router11.handleSession({ id: conv11 });
        assert.equal(full1, full2, 'handleSession full payload must hit sessionResponseCache');
        assert.equal(typeof full1.json, 'string', 'cached full handleSession must carry pre-serialized out.json');
        assert.equal(JSON.parse(full1.json).session.id, conv11);
        assert.ok(full1.body.sessions.length >= 1);

        const omit1 = await router11.handleSession({ id: conv11, omitSessions: '1' });
        const omit2 = await router11.handleSession({ id: conv11, omitSessions: '1' });
        assert.equal(omit1, omit2, 'handleSession omitSessions=1 must hit sessionResponseCache');
        assert.notEqual(omit1, full1, 'omitSessions=1 and full must use distinct cache entries');
        assert.equal(typeof omit1.json, 'string', 'cached omitSessions=1 must carry pre-serialized out.json');
        assert.equal(JSON.parse(omit1.json).sessions.length, 0);

        // serveStaticAsset cache hit with Buffer
        const asset1 = router11.serveStaticAsset('/js/views/insights.js');
        const asset2 = router11.serveStaticAsset('/js/views/insights.js');
        assert.equal(asset1, asset2, 'serveStaticAsset must return cached entry');
        assert.ok(Buffer.isBuffer(asset1._buf), 'cached static asset must include pre-encoded Buffer');
        assert.equal(asset1._buf.toString('utf8'), asset1.body);

        // GET /api/prefetch 200
        r11Server = await startStandaloneServer(router11, { port: 0, host: '127.0.0.1' });
        const prefetchRes = await fetch(`${r11Server.url}/api/prefetch?id=${encodeURIComponent(conv11)}&omitSessions=1`);
        assert.equal(prefetchRes.status, 200);
        assert.equal(prefetchRes.headers.get('cache-control'), 'no-store');
        const prefetchJson = await prefetchRes.json();
        assert.deepEqual(prefetchJson, { ok: true });

        // insights.js click clears pending prefetchTimer
        assert.ok(asset1.body.includes('pointerenter') && asset1.body.includes('pointerleave'), 'insights.js must bind pointerenter/pointerleave for prefetch');
        const fakeListeners = new Map();
        const fakeCard = {
          getAttribute: (name) => (name === 'data-open-session' ? conv11 : ''),
          addEventListener: (ev, fn) => fakeListeners.set(ev, fn),
        };
        const fakeContainer = {
          innerHTML: '',
          querySelector: () => null,
          querySelectorAll: (sel) => (sel === '[data-open-session]' ? [fakeCard] : []),
        };
        let prefetchedCount = 0;
        let openedId = '';
        const mockWindow = {
          AGY_CTX: {
            icons: {
              svg: (name) => `<svg data-icon="${name}"></svg>`,
            },
            i18n: {
              t: (k) => k,
              fmtTokens: (n) => String(n || 0),
              fmtCompactCount: (n) => String(n || 0),
              fmtCost: (n) => String(n || 0),
              fmtPct: (n) => String(n || 0),
              fmtDuration: (n) => String(n || 0),
              fmtRelativeTime: () => '',
              escHtml: (s) => String(s ?? ''),
              getLang: () => 'zh',
            },
            charts: {
              renderCompositionBarHtml: () => '',
              renderSevenDayChart: () => {},
              renderHeatmap56: () => {},
              renderDshDonut: () => {},
            },
          },
        };
        const vmCtx = vm.createContext({
          window: mockWindow,
          document: { body: { getAttribute: () => '0.1.12' }, createElement: () => ({ innerHTML: '' }) },
          setTimeout,
          clearTimeout,
        });
        vm.runInContext(asset1.body, vmCtx);
        mockWindow.AGY_CTX.views.insights.render(
          fakeContainer,
          { kpi: {}, timing: {}, composition: {}, rankings: {}, sessions: [{ id: conv11, title: 'T', workspaceName: 'W' }], workspaces: [] },
          { range: '30d' },
          {
            onPrefetchSession: () => { prefetchedCount++; },
            onOpenSession: (id) => { openedId = id; },
          }
        );
        fakeListeners.get('pointerenter')();
        fakeListeners.get('click')();
        await new Promise((r) => setTimeout(r, 180));
        assert.equal(openedId, conv11, 'click on session card must invoke onOpenSession');
        assert.equal(prefetchedCount, 0, 'click must clear prefetchTimer so debounced prefetch does not fire');
      } finally {
        if (r11Server) await r11Server.close();
        if (prevAgy11 === undefined) delete process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
        else process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = prevAgy11;
        if (prevData11 === undefined) delete process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
        else process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = prevData11;
        rmSync(r11Tmp, { recursive: true, force: true });
      }

      console.log('[verify] TASK-11 hot-path optimizations, caches, prefetch & warmup OK');
    }

    // 17. TASK-12: Weekly quota multi-cycle isolation, untouched pools, expiry cache invalidation & ETag fingerprint
    {
      // 17a. resolveWeeklyQuotaWindow staggered 2-pool scenario (Gemini 12/13->12/20 + Premium 12/09->12/16)
      const now12 = Date.parse('2026-12-13T08:00:00Z');
      const geminiResetIso = '2026-12-20T06:55:00Z';
      const premiumResetIso = '2026-12-16T07:32:00Z';
      const geminiResetMs = Date.parse(geminiResetIso);
      const premiumResetMs = Date.parse(premiumResetIso);
      const staggeredSummary = parseUserQuotaSummary({
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [
              { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.92, resetTime: geminiResetIso },
            ],
          },
          {
            displayName: 'Claude and GPT models',
            buckets: [
              { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.65, resetTime: premiumResetIso },
            ],
          },
        ],
      });

      const winAll12 = resolveWeeklyQuotaWindow(staggeredSummary, 'all', now12);
      assert.equal(winAll12.source, 'official');
      assert.equal(winAll12.hasDistinctResets, true);
      assert.equal(winAll12.cycleStartMs, null, 'multi-cycle all mode must not fabricate a >7d union cycleStartMs');
      assert.equal(winAll12.cycleEndMs, null, 'multi-cycle all mode must not fabricate a >7d union cycleEndMs');
      assert.equal(winAll12.resetAt, null);
      assert.equal(winAll12.resetTime, null);
      assert.equal(winAll12.poolWindows.gemini.cycleEndMs - winAll12.poolWindows.gemini.cycleStartMs, WEEKLY_WINDOW_MS);
      assert.equal(winAll12.poolWindows.premium.cycleEndMs - winAll12.poolWindows.premium.cycleStartMs, WEEKLY_WINDOW_MS);
      assert.equal(winAll12.poolWindows.gemini.label, 'Gemini');
      assert.equal(winAll12.poolWindows.gemini.resetAt, geminiResetMs);
      assert.equal(winAll12.poolWindows.premium.label, 'Claude / GPT');
      assert.equal(winAll12.poolWindows.premium.resetAt, premiumResetMs);

      const winGem12 = resolveWeeklyQuotaWindow(staggeredSummary, 'gemini', now12);
      assert.equal(winGem12.source, 'official');
      assert.equal(winGem12.cycleStartMs, geminiResetMs - WEEKLY_WINDOW_MS);
      assert.equal(winGem12.cycleEndMs, geminiResetMs);

      const winPrem12 = resolveWeeklyQuotaWindow(staggeredSummary, 'premium', now12);
      assert.equal(winPrem12.source, 'official');
      assert.equal(winPrem12.cycleStartMs, premiumResetMs - WEEKLY_WINDOW_MS);
      assert.equal(winPrem12.cycleEndMs, premiumResetMs);

      // 17b. Single-pool and all-pool untouched scenarios
      const partialUntouched = parseUserQuotaSummary({
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.88, resetTime: geminiResetIso }],
          },
          {
            displayName: 'Claude and GPT models',
            buckets: [{ bucketId: '3p-weekly', window: 'weekly', remainingFraction: 1 }],
          },
        ],
      });
      const winPremUntouched = resolveWeeklyQuotaWindow(partialUntouched, 'premium', now12);
      assert.equal(winPremUntouched.source, 'official');
      assert.equal(winPremUntouched.untouched, true);
      assert.equal(winPremUntouched.cycleStartMs, null);
      assert.equal(winPremUntouched.cycleEndMs, null);
      assert.equal(winPremUntouched.resetAt, null);
      assert.equal(winPremUntouched.resetTime, null);

      const allUntouchedSummary = parseUserQuotaSummary({
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 1 }],
          },
          {
            displayName: 'Claude and GPT models',
            buckets: [{ bucketId: '3p-weekly', window: 'weekly', remainingFraction: 1 }],
          },
        ],
      });
      const winAllUntouched = resolveWeeklyQuotaWindow(allUntouchedSummary, 'all', now12);
      assert.equal(winAllUntouched.source, 'official');
      assert.equal(winAllUntouched.untouched, true);
      assert.equal(winAllUntouched.cycleStartMs, null);
      assert.equal(winAllUntouched.cycleEndMs, null);

      // 17c. ls-rpc getUserQuotaSummary auto-invalidation on expired resetAt <= Date.now()
      let quotaExpiryHits = 0;
      const expiredIso = new Date(Date.now() - 10_000).toISOString();
      const freshIso = new Date(Date.now() + WEEKLY_WINDOW_MS).toISOString();
      const mockLsExpiry = createHttpServer((req, res) => {
        quotaExpiryHits++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        const resetTime = quotaExpiryHits === 1 ? expiredIso : freshIso;
        res.end(JSON.stringify({
          groups: [
            {
              displayName: 'Gemini Models',
              buckets: [
                { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: quotaExpiryHits === 1 ? 0.4 : 1, resetTime },
              ],
            },
          ],
        }));
      });
      await new Promise((resolve) => mockLsExpiry.listen(0, '127.0.0.1', resolve));
      const prevLsAddr12c = process.env.ANTIGRAVITY_LS_ADDRESS;
      const prevLsToken12c = process.env.ANTIGRAVITY_CSRF_TOKEN;
      try {
        const addr12c = mockLsExpiry.address();
        process.env.ANTIGRAVITY_LS_ADDRESS = `http://127.0.0.1:${addr12c.port}`;
        process.env.ANTIGRAVITY_CSRF_TOKEN = 'task12-expiry-csrf';
        clearLsCache();

        const firstQuota = await getUserQuotaSummary();
        assert.equal(quotaExpiryHits, 1);
        assert.equal(firstQuota.groups[0].weekly.resetTime, expiredIso);

        const secondQuota = await getUserQuotaSummary();
        assert.equal(quotaExpiryHits, 2, 'expired resetAt <= now must bypass 30s TTL cache and re-fetch');
        assert.equal(secondQuota.groups[0].weekly.resetTime, freshIso);

        const thirdQuota = await getUserQuotaSummary();
        assert.equal(quotaExpiryHits, 2, 'fresh non-expired resetAt must hit 30s TTL cache');
        assert.equal(thirdQuota.groups[0].weekly.resetTime, freshIso);
        clearLsCache();
      } finally {
        if (prevLsAddr12c === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS;
        else process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr12c;
        if (prevLsToken12c === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN;
        else process.env.ANTIGRAVITY_CSRF_TOKEN = prevLsToken12c;
        await new Promise((resolve) => mockLsExpiry.close(resolve));
      }

      // 17d. ProjectionStore.getInsights({ range: 'weekly_quota' }) + router.handleInsights ETag integration
      const t12Tmp = mkdtempSync(join(tmpdir(), 'agy-task12-int-'));
      const prevAgy12 = process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
      const prevData12 = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
      const prevLsAddr12d = process.env.ANTIGRAVITY_LS_ADDRESS;
      const prevLsToken12d = process.env.ANTIGRAVITY_CSRF_TOKEN;

      const baseNow = Date.now();
      const HOUR = 60 * 60 * 1000;
      const DAY = 24 * HOUR;
      let mockQuotaMode = 'staggered_v1';
      const mockLsInt = createHttpServer((req, res) => {
        const ep = (req.url || '').split('/').pop();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (ep === 'RetrieveUserQuotaSummary') {
          if (mockQuotaMode === 'staggered_v1' || mockQuotaMode === 'staggered_v2') {
            const gemReset = new Date(baseNow + WEEKLY_WINDOW_MS - (mockQuotaMode === 'staggered_v1' ? 2 * HOUR : 1 * HOUR)).toISOString();
            const premReset = new Date(baseNow + 3 * DAY).toISOString();
            res.end(JSON.stringify({
              groups: [
                {
                  displayName: 'Gemini Models',
                  buckets: [
                    { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.9, resetTime: new Date(baseNow + 3 * HOUR).toISOString() },
                    { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.85, resetTime: gemReset },
                  ],
                },
                {
                  displayName: 'Claude and GPT models',
                  buckets: [
                    { bucketId: '3p-5h', window: '5h', remainingFraction: 0.7, resetTime: new Date(baseNow + 2 * HOUR).toISOString() },
                    { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.6, resetTime: premReset },
                  ],
                },
              ],
            }));
            return;
          }
          if (mockQuotaMode === 'premium_untouched') {
            const gemReset = new Date(baseNow + WEEKLY_WINDOW_MS - 2 * HOUR).toISOString();
            res.end(JSON.stringify({
              groups: [
                {
                  displayName: 'Gemini Models',
                  buckets: [
                    { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.85, resetTime: gemReset },
                  ],
                },
                {
                  displayName: 'Claude and GPT models',
                  buckets: [
                    { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 1 },
                  ],
                },
              ],
            }));
            return;
          }
        }
        res.end(JSON.stringify({}));
      });
      await new Promise((resolve) => mockLsInt.listen(0, '127.0.0.1', resolve));

      try {
        const agyDir12 = join(t12Tmp, 'agy');
        const brainDir12 = join(agyDir12, 'brain');
        const dataDir12 = join(t12Tmp, 'data');
        mkdirSync(dataDir12, { recursive: true });

        const writeConv = (id, model, createdAtMs, inputTokens) => {
          const logDir = join(brainDir12, id, '.system_generated', 'logs');
          mkdirSync(logDir, { recursive: true });
          const iso = new Date(createdAtMs).toISOString();
          writeFileSync(
            join(logDir, 'transcript.jsonl'),
            [
              JSON.stringify({ step_index: 0, type: 'USER_INPUT', source: 'USER', status: 'DONE', created_at: iso, content: `prompt ${id}` }),
              JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', created_at: iso, model, input_tokens: inputTokens, cache_read_tokens: 0, output_tokens: 100, content: `reply ${id}`, tool_calls: [] }),
            ].join('\n') + '\n',
            'utf8'
          );
        };

        // Gemini old cycle (2d ago, before Gemini's cycleStart ~2h ago) -> filtered out
        writeConv('conv-t12-gem-old', 'gemini-4-neon-high', baseNow - 2 * DAY, 1000);
        // Gemini active cycle (30m ago) -> kept
        writeConv('conv-t12-gem-act', 'gemini-4-neon-high', baseNow - 30 * 60 * 1000, 2000);
        // Premium active cycle (3d ago, inside [baseNow-4d, baseNow+3d)) -> kept
        writeConv('conv-t12-prem-act', 'claude-sonnet-4-6', baseNow - 3 * DAY, 3000);
        // Other model outside 7d rolling fallback (9d ago) -> filtered out
        writeConv('conv-t12-other-old', 'custom-local-model-x', baseNow - 9 * DAY, 4000);
        // Other model inside 7d rolling fallback (1d ago) -> kept
        writeConv('conv-t12-other-act', 'custom-local-model-x', baseNow - 1 * DAY, 5000);

        process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = agyDir12;
        process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = dataDir12;
        const addr12d = mockLsInt.address();
        process.env.ANTIGRAVITY_LS_ADDRESS = `http://127.0.0.1:${addr12d.port}`;
        process.env.ANTIGRAVITY_CSRF_TOKEN = 'task12-int-csrf';
        clearLsCache();

        const router12 = createRouter({ version: '0.1.13' });
        const ins1 = await router12.handleInsights({ range: 'weekly_quota' });
        assert.equal(ins1.status, 200);
        const idsAll = ins1.body.sessions.map(s => s.id).sort();
        assert.deepEqual(
          idsAll,
          ['conv-t12-gem-act', 'conv-t12-other-act', 'conv-t12-prem-act'],
          'multi-cycle weekly_quota must filter out Gemini old cycle and >7d other slice while keeping active pools'
        );
        assert.equal(ins1.body.weeklyQuota.hasDistinctResets, true);
        assert.equal(ins1.body.weeklyQuota.cycleStartMs, null);
        assert.equal(ins1.body.weeklyQuota.cycleEndMs, null);

        // ETag rev must invalidate when window7d.resetAt changes even if remainingPct & KPI are unchanged
        const rev1 = ins1.body.rev;
        assert.ok(rev1);
        mockQuotaMode = 'staggered_v2';
        clearLsCache();
        const ins2 = await router12.handleInsights({ range: 'weekly_quota', rev: rev1 });
        assert.notEqual(ins2.body.unchanged, true, 'resetAt change with same remainingPct & KPI must not return unchanged:true');
        assert.notEqual(ins2.body.rev, rev1, 'ETag rev must change when window7d.resetAt changes');

        // Untouched pool isolation: Premium untouched must exclude conv-t12-prem-act in both all and premium modes
        mockQuotaMode = 'premium_untouched';
        clearLsCache();
        const insUntouchedAll = await router12.handleInsights({ range: 'weekly_quota' });
        assert.ok(!insUntouchedAll.body.sessions.some(s => s.id === 'conv-t12-prem-act'), 'untouched premium history must be isolated in all mode');
        const insUntouchedPrem = await router12.handleInsights({ range: 'weekly_quota', quotaPool: 'premium' });
        assert.equal(insUntouchedPrem.body.weeklyQuota.untouched, true);
        assert.equal(insUntouchedPrem.body.sessions.length, 0, 'untouched single pool must return zero sessions');
        clearLsCache();
      } finally {
        if (prevAgy12 === undefined) delete process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
        else process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = prevAgy12;
        if (prevData12 === undefined) delete process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
        else process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = prevData12;
        if (prevLsAddr12d === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS;
        else process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr12d;
        if (prevLsToken12d === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN;
        else process.env.ANTIGRAVITY_CSRF_TOKEN = prevLsToken12d;
        await new Promise((resolve) => mockLsInt.close(resolve));
        rmSync(t12Tmp, { recursive: true, force: true });
      }

      // 17e. Static contract checks for i18n.js, insights.js & main.js
      const i18nSrc12 = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/js/i18n.js'), 'utf8');
      const i18nWin12 = {};
      vm.runInNewContext(i18nSrc12, { window: i18nWin12 });
      const requiredKeys12 = [
        'weeklyQuotaMultiCycleBadge',
        'weeklyQuotaMultiCycleHint',
        'weeklyQuotaCyclePrefix',
        'weeklyQuotaFilterActive',
        'weeklyQuotaFilterCue',
      ];
      for (const k of requiredKeys12) {
        i18nWin12.AGY_CTX.i18n.setLang('zh');
        const zhVal = i18nWin12.AGY_CTX.i18n.t(k);
        i18nWin12.AGY_CTX.i18n.setLang('en');
        const enVal = i18nWin12.AGY_CTX.i18n.t(k);
        assert.ok(zhVal && zhVal !== k, `i18n.js zh must define ${k}`);
        assert.ok(enVal && enVal !== k, `i18n.js en must define ${k}`);
      }
      const insightsSrc12 = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/js/views/insights.js'), 'utf8');
      assert.ok(insightsSrc12.includes('weeklyQuotaMultiCycleBadge'), 'insights.js must use weeklyQuotaMultiCycleBadge');
      assert.ok(insightsSrc12.includes('formatPoolWeeklyCycle'), 'insights.js must define formatPoolWeeklyCycle');
      assert.ok(insightsSrc12.includes('computeRangeTitle'), 'insights.js must define computeRangeTitle');
      assert.ok(insightsSrc12.includes('dsh-quota-cycle'), 'insights.js must render .dsh-quota-cycle');
      assert.ok(insightsSrc12.includes('dsh-quota-filter-tag'), 'insights.js must render .dsh-quota-filter-tag');
      const mainSrc12 = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/js/main.js'), 'utf8');
      assert.ok(mainSrc12.includes('QUOTA_EXPIRY_FORCE_COOLDOWN_MS'), 'main.js must define QUOTA_EXPIRY_FORCE_COOLDOWN_MS');
      assert.ok(mainSrc12.includes('hasExpiredInsightsQuota'), 'main.js must define hasExpiredInsightsQuota');

      console.log('[verify] TASK-12 weekly quota multi-cycle, untouched pools, expiry invalidation & ETag OK');
    }

    // 18. TASK-13: Weekly quota chart/heatmap reconciliation, 5m slice precision, rollover, untouched & UI contracts
    {
      const t13Tmp = mkdtempSync(join(tmpdir(), 'agy-task13-int-'));
      const prevAgy13 = process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
      const prevData13 = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
      const prevLsAddr13 = process.env.ANTIGRAVITY_LS_ADDRESS;
      const prevLsToken13 = process.env.ANTIGRAVITY_CSRF_TOKEN;

      const fmtLocalDay = (ms) => {
        const d = new Date(ms);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${dd}`;
      };

      // Use exact 2026-12-13..12-20 / 2026-12-09..12-16 local dates when current clock precedes 2026-12-16,
      // falling back to relative local dates if run in a later year so tests stay time-proof.
      const useExactSpecDates = Date.now() < new Date(2026, 11, 16, 0, 0, 0).getTime();
      const baseAnchor = useExactSpecDates ? new Date(2026, 11, 13, 0, 0, 0) : (() => {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        return d;
      })();
      const makeLocalMs = (dayOffset, hour, minute) =>
        new Date(baseAnchor.getFullYear(), baseAnchor.getMonth(), baseAnchor.getDate() + dayOffset, hour, minute, 0, 0).getTime();

      const gemStartMs = makeLocalMs(0, 6, 55);          // 2026-12-13 06:55
      const gemEndMs = gemStartMs + WEEKLY_WINDOW_MS;    // 2026-12-20 06:55
      const premStartMs = makeLocalMs(-4, 7, 32);        // 2026-12-09 07:32
      const premEndMs = premStartMs + WEEKLY_WINDOW_MS;  // 2026-12-16 07:32

      let quotaMode13 = 'staggered';
      const mockLs13 = createHttpServer((req, res) => {
        const ep = (req.url || '').split('/').pop();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (ep === 'RetrieveUserQuotaSummary') {
          if (quotaMode13 === 'staggered') {
            res.end(JSON.stringify({
              groups: [
                {
                  displayName: 'Gemini Models',
                  buckets: [
                    { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.9, resetTime: new Date(gemEndMs).toISOString() },
                  ],
                },
                {
                  displayName: 'Claude and GPT models',
                  buckets: [
                    { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.7, resetTime: new Date(premEndMs).toISOString() },
                  ],
                },
              ],
            }));
            return;
          }
          if (quotaMode13 === 'rolled_over') {
            res.end(JSON.stringify({
              groups: [
                {
                  displayName: 'Gemini Models',
                  buckets: [
                    { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.99, resetTime: new Date(gemEndMs + WEEKLY_WINDOW_MS).toISOString() },
                  ],
                },
                {
                  displayName: 'Claude and GPT models',
                  buckets: [
                    { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.98, resetTime: new Date(premEndMs + WEEKLY_WINDOW_MS).toISOString() },
                  ],
                },
              ],
            }));
            return;
          }
          if (quotaMode13 === 'premium_untouched') {
            res.end(JSON.stringify({
              groups: [
                {
                  displayName: 'Gemini Models',
                  buckets: [
                    { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.9, resetTime: new Date(gemEndMs).toISOString() },
                  ],
                },
                {
                  displayName: 'Claude and GPT models',
                  buckets: [
                    { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 1 },
                  ],
                },
              ],
            }));
            return;
          }
          if (quotaMode13 === 'all_untouched') {
            res.end(JSON.stringify({
              groups: [
                {
                  displayName: 'Gemini Models',
                  buckets: [
                    { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 1 },
                  ],
                },
                {
                  displayName: 'Claude and GPT models',
                  buckets: [
                    { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 1 },
                  ],
                },
              ],
            }));
            return;
          }
        }
        res.end(JSON.stringify({}));
      });
      await new Promise((resolve) => mockLs13.listen(0, '127.0.0.1', resolve));

      try {
        const agyDir13 = join(t13Tmp, 'agy');
        const brainDir13 = join(agyDir13, 'brain');
        const dataDir13 = join(t13Tmp, 'data');
        mkdirSync(dataDir13, { recursive: true });

        const writeConv13 = (id, steps) => {
          const logDir = join(brainDir13, id, '.system_generated', 'logs');
          mkdirSync(logDir, { recursive: true });
          writeFileSync(
            join(logDir, 'transcript.jsonl'),
            steps.map((s) => JSON.stringify(s)).join('\n') + '\n',
            'utf8'
          );
        };

        // 1) Old cycle slice (12/07 12:00) -> outside both pools
        const oldIso = new Date(makeLocalMs(-6, 12, 0)).toISOString();
        writeConv13('conv-t13-old', [
          { step_index: 0, type: 'USER_INPUT', source: 'USER', status: 'DONE', created_at: oldIso, content: 'old prompt' },
          { step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', created_at: oldIso, model: 'gemini-4-neon-high', input_tokens: 9000, cache_read_tokens: 0, output_tokens: 1000, content: 'old reply', tool_calls: [] },
        ]);

        // 2) Same-hour pre-reset Gemini slice (12/13 06:45, 10 min BEFORE Gemini reset 06:55) with skill/tool/command
        const preResetIso = new Date(makeLocalMs(0, 6, 45)).toISOString();
        writeConv13('conv-t13-prereset', [
          { step_index: 0, type: 'USER_INPUT', source: 'USER', status: 'DONE', created_at: preResetIso, content: 'run pre-reset check' },
          {
            step_index: 1,
            type: 'PLANNER_RESPONSE',
            source: 'MODEL',
            status: 'DONE',
            created_at: preResetIso,
            model: 'gemini-4-neon-high',
            input_tokens: 4000,
            cache_read_tokens: 0,
            output_tokens: 500,
            content: 'pre-reset reply',
            tool_calls: [
              { name: 'pre_reset_tool', arguments: '{}' },
              { name: 'view_file', arguments: JSON.stringify({ AbsolutePath: '/skills/pre-reset-skill/SKILL.md' }) },
              { name: 'run_command', arguments: JSON.stringify({ CommandLine: 'preresetcmd --check' }) },
            ],
          },
          { step_index: 2, type: 'VIEW_FILE', source: 'TOOL', status: 'DONE', created_at: preResetIso, path: '/skills/pre-reset-skill/SKILL.md' },
          { step_index: 3, type: 'RUN_COMMAND', source: 'TOOL', status: 'DONE', created_at: preResetIso, command: 'preresetcmd --check', exit_code: 0 },
        ]);

        // 3) Gemini active cycle slice (12/13 07:15, 20 min AFTER Gemini reset 06:55) -> 2100 billable
        const gemActIso = new Date(makeLocalMs(0, 7, 15)).toISOString();
        writeConv13('conv-t13-gem-act', [
          { step_index: 0, type: 'USER_INPUT', source: 'USER', status: 'DONE', created_at: gemActIso, content: 'active gemini' },
          {
            step_index: 1,
            type: 'PLANNER_RESPONSE',
            source: 'MODEL',
            status: 'DONE',
            created_at: gemActIso,
            model: 'gemini-4-neon-high',
            input_tokens: 2000,
            cache_read_tokens: 0,
            output_tokens: 100,
            content: 'active gemini reply',
            tool_calls: [
              { name: 'active_gem_tool', arguments: '{}' },
            ],
          },
        ]);

        // 4) Premium active cycle slice (12/10 10:15, inside 12/09 07:32 -> 12/16 07:32) -> 3200 billable
        const premActIso = new Date(makeLocalMs(-3, 10, 15)).toISOString();
        writeConv13('conv-t13-prem-act', [
          { step_index: 0, type: 'USER_INPUT', source: 'USER', status: 'DONE', created_at: premActIso, content: 'active premium' },
          { step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', created_at: premActIso, model: 'claude-sonnet-4-6', input_tokens: 3000, cache_read_tokens: 0, output_tokens: 200, content: 'active premium reply', tool_calls: [] },
        ]);

        process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = agyDir13;
        process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = dataDir13;
        const addr13 = mockLs13.address();
        process.env.ANTIGRAVITY_LS_ADDRESS = `http://127.0.0.1:${addr13.port}`;
        process.env.ANTIGRAVITY_CSRF_TOKEN = 'task13-int-csrf';
        clearLsCache();

        const router13 = createRouter({ version: '0.1.13' });
        const sumChart = (arr) => (arr || []).reduce((acc, d) => acc + (d.tokens || 0), 0);

        // 18a. Weekly quota bar chart reconciliation (all / gemini / premium)
        const resAll13 = await router13.handleInsights({ range: 'weekly_quota', quotaPool: 'all', force: '1' });
        assert.equal(resAll13.status, 200);
        const bodyAll13 = resAll13.body;
        assert.equal(bodyAll13.chartMeta.mode, 'weekly_quota');
        const allDates = bodyAll13.chart7Days.map((d) => d.date);
        const oldDay1 = fmtLocalDay(makeLocalMs(-6, 12, 0)); // 12-07
        const oldDay2 = fmtLocalDay(makeLocalMs(-5, 12, 0)); // 12-08
        assert.equal(allDates.includes(oldDay1), false, 'all mode chart7Days must exclude 12-07');
        assert.equal(allDates.includes(oldDay2), false, 'all mode chart7Days must exclude 12-08');
        assert.equal(bodyAll13.kpi.billableTokens, 2100 + 3200, 'all mode KPI must equal active Gemini + Premium only');
        assert.equal(bodyAll13.weeklyQuota.poolUsage.gemini.billableTokens, 2100, 'all mode poolUsage.gemini must equal active Gemini tokens');
        assert.equal(bodyAll13.weeklyQuota.poolUsage.premium.billableTokens, 3200, 'all mode poolUsage.premium must equal active Premium tokens');
        assert.equal(sumChart(bodyAll13.chart7Days), bodyAll13.kpi.billableTokens, 'all mode sum(chart7Days.tokens) must equal kpi.billableTokens');

        const resGem13 = await router13.handleInsights({ range: 'weekly_quota', quotaPool: 'gemini', force: '1' });
        const bodyGem13 = resGem13.body;
        assert.equal(bodyGem13.chartMeta.mode, 'weekly_quota');
        assert.equal(bodyGem13.chart7Days[0].date, fmtLocalDay(gemStartMs));
        assert.equal(bodyGem13.chart7Days[bodyGem13.chart7Days.length - 1].date, fmtLocalDay(gemEndMs - 1));
        if (useExactSpecDates) {
          assert.equal(bodyGem13.chart7Days[0].date, '2026-12-13');
          assert.equal(bodyGem13.chart7Days[bodyGem13.chart7Days.length - 1].date, '2026-12-20');
        }
        assert.equal(bodyGem13.kpi.billableTokens, 2100);
        assert.equal(bodyGem13.weeklyQuota.poolUsage.gemini.billableTokens, 2100);
        assert.equal(bodyGem13.weeklyQuota.poolUsage.premium.billableTokens, 3200, 'single-pool view must keep other pool cycle usage accurate');
        assert.equal(sumChart(bodyGem13.chart7Days), bodyGem13.kpi.billableTokens, 'gemini mode sum(chart7Days.tokens) must equal kpi.billableTokens');

        const resPrem13 = await router13.handleInsights({ range: 'weekly_quota', quotaPool: 'premium', force: '1' });
        const bodyPrem13 = resPrem13.body;
        assert.equal(bodyPrem13.chartMeta.mode, 'weekly_quota');
        assert.equal(bodyPrem13.chart7Days[0].date, fmtLocalDay(premStartMs));
        assert.equal(bodyPrem13.chart7Days[bodyPrem13.chart7Days.length - 1].date, fmtLocalDay(premEndMs - 1));
        if (useExactSpecDates) {
          assert.equal(bodyPrem13.chart7Days[0].date, '2026-12-09');
          assert.equal(bodyPrem13.chart7Days[bodyPrem13.chart7Days.length - 1].date, '2026-12-16');
        }
        assert.equal(bodyPrem13.kpi.billableTokens, 3200);
        assert.equal(sumChart(bodyPrem13.chart7Days), bodyPrem13.kpi.billableTokens, 'premium mode sum(chart7Days.tokens) must equal kpi.billableTokens');

        // 18b. 5-minute slice precision: same-hour pre-reset skill/tool/command must not leak into new cycle rankings
        assert.equal(
          (bodyGem13.rankings.skills || []).some((s) => String(s.name).includes('pre-reset-skill')),
          false,
          'pre-reset skill 10m before reset must not leak into new cycle rankings.skills'
        );
        assert.equal(
          (bodyGem13.rankings.tools || []).some((t) => t.name === 'pre_reset_tool'),
          false,
          'pre-reset tool 10m before reset must not leak into new cycle rankings.tools'
        );
        assert.equal(
          (bodyGem13.rankings.commands || []).some((c) => String(c.name).includes('preresetcmd')),
          false,
          'pre-reset command 10m before reset must not leak into new cycle rankings.commands'
        );
        assert.equal(
          (bodyGem13.rankings.tools || []).some((t) => t.name === 'active_gem_tool'),
          true,
          'post-reset active tool must remain in rankings.tools'
        );

        // 18c. Heatmap inCycle alignment & selectedDay boundary enforcement
        const outOfCycleCells = (bodyAll13.heatmap56 || []).filter((c) => c.inCycle === false);
        assert.ok(outOfCycleCells.length > 0, 'heatmap56 must contain out-of-cycle cells');
        assert.ok(outOfCycleCells.every((c) => c.tokens === 0), 'all out-of-cycle heatmap56 cells must have tokens === 0');
        const oldHmCell = (bodyAll13.heatmap56 || []).find((c) => c.date === oldDay1);
        if (oldHmCell) {
          assert.equal(oldHmCell.inCycle, false);
          assert.equal(oldHmCell.tokens, 0);
        }
        const premDayKey = fmtLocalDay(makeLocalMs(-3, 10, 15));
        const resDayGem = await router13.handleInsights({ range: 'weekly_quota', quotaPool: 'gemini', day: premDayKey });
        assert.equal(resDayGem.body.kpi.billableTokens, 0, 'day filter under quotaPool=gemini must not pull in premium slices');
        const resDayPrem = await router13.handleInsights({ range: 'weekly_quota', quotaPool: 'premium', day: premDayKey });
        assert.equal(resDayPrem.body.kpi.billableTokens, 3200, 'day filter under quotaPool=premium must retain matching premium slice');
        const resDayOld = await router13.handleInsights({ range: 'weekly_quota', quotaPool: 'all', day: oldDay1 });
        assert.equal(resDayOld.body.kpi.billableTokens, 0, 'day filter for out-of-cycle date must stay 0 in weekly_quota mode');

        // 18d. Official weekly quota refresh rollover (+7 days)
        const revBeforeRollover = bodyAll13.rev;
        quotaMode13 = 'rolled_over';
        clearLsCache();
        const resRolled = await router13.handleInsights({ range: 'weekly_quota', quotaPool: 'all', rev: revBeforeRollover });
        assert.equal(resRolled.status, 200);
        assert.notEqual(resRolled.body.unchanged, true, 'rollover must invalidate ETag rev');
        assert.notEqual(resRolled.body.rev, revBeforeRollover);
        assert.equal(resRolled.body.chartMeta.startDate, fmtLocalDay(premStartMs + WEEKLY_WINDOW_MS));
        assert.equal(resRolled.body.chartMeta.endDate, fmtLocalDay(gemEndMs + WEEKLY_WINDOW_MS - 1));
        assert.equal(resRolled.body.chart7Days[0].date, resRolled.body.chartMeta.startDate);
        assert.equal(resRolled.body.chart7Days[resRolled.body.chart7Days.length - 1].date, resRolled.body.chartMeta.endDate);
        assert.equal(resRolled.body.kpi.billableTokens, 0, 'old cycle KPI must immediately drop to 0 on rollover');
        assert.equal(sumChart(resRolled.body.chart7Days), 0, 'old cycle chart7Days must immediately drop to 0 on rollover');

        // 18e. Untouched pool and all-untouched zeroing
        quotaMode13 = 'premium_untouched';
        clearLsCache();
        const resPremUntouched13 = await router13.handleInsights({ range: 'weekly_quota', quotaPool: 'premium' });
        assert.equal(resPremUntouched13.body.weeklyQuota.untouched, true);
        assert.equal(resPremUntouched13.body.kpi.billableTokens, 0);
        assert.equal(sumChart(resPremUntouched13.body.chart7Days), 0);
        assert.equal((resPremUntouched13.body.heatmap56 || []).every((c) => c.tokens === 0), true);

        quotaMode13 = 'all_untouched';
        clearLsCache();
        const resAllUntouched13 = await router13.handleInsights({ range: 'weekly_quota', quotaPool: 'all' });
        assert.equal(resAllUntouched13.body.weeklyQuota.untouched, true);
        assert.equal(resAllUntouched13.body.kpi.billableTokens, 0);
        assert.equal(sumChart(resAllUntouched13.body.chart7Days), 0);
        assert.equal((resAllUntouched13.body.heatmap56 || []).every((c) => c.tokens === 0), true);
        clearLsCache();
      } finally {
        if (prevAgy13 === undefined) delete process.env.AGY_CONTEXT_ANTIGRAVITY_DIR;
        else process.env.AGY_CONTEXT_ANTIGRAVITY_DIR = prevAgy13;
        if (prevData13 === undefined) delete process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
        else process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR = prevData13;
        if (prevLsAddr13 === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS;
        else process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr13;
        if (prevLsToken13 === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN;
        else process.env.ANTIGRAVITY_CSRF_TOKEN = prevLsToken13;
        await new Promise((resolve) => mockLs13.close(resolve));
        rmSync(t13Tmp, { recursive: true, force: true });
      }

      // 18f. Static contract checks for i18n.js, insights.js, charts.js & app.css
      const i18nSrc13 = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/js/i18n.js'), 'utf8');
      const i18nWin13 = {};
      vm.runInNewContext(i18nSrc13, { window: i18nWin13 });
      for (const k of ['chartWeeklyTitle', 'heatmapWeeklySub', 'weeklyQuotaUntouchedTip', 'chartFutureDay', 'weeklyQuotaCycleUsed']) {
        i18nWin13.AGY_CTX.i18n.setLang('zh');
        const zhVal = i18nWin13.AGY_CTX.i18n.t(k);
        i18nWin13.AGY_CTX.i18n.setLang('en');
        const enVal = i18nWin13.AGY_CTX.i18n.t(k);
        assert.ok(zhVal && zhVal !== k, `i18n.js zh must define ${k}`);
        assert.ok(enVal && enVal !== k, `i18n.js en must define ${k}`);
      }
      const insightsSrc13 = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/js/views/insights.js'), 'utf8');
      assert.ok(insightsSrc13.includes('chartWeeklyTitle'), 'insights.js must use chartWeeklyTitle');
      assert.ok(insightsSrc13.includes('heatmapWeeklySub'), 'insights.js must use heatmapWeeklySub');
      assert.ok(insightsSrc13.includes('weeklyQuotaUntouchedTip'), 'insights.js must use weeklyQuotaUntouchedTip');
      assert.ok(insightsSrc13.includes('dsh-cycle-chip'), 'insights.js must apply dsh-cycle-chip');
      const chartsSrc13 = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/js/charts.js'), 'utf8');
      assert.ok(chartsSrc13.includes('weeklyMode'), 'charts.js must support weeklyMode option in renderHeatmap56');
      assert.ok(chartsSrc13.includes('chartFutureDay'), 'charts.js must render chartFutureDay tooltip hint');
      const appCssSrc13 = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/styles/app.css'), 'utf8');
      assert.ok(appCssSrc13.includes('.dsh-chip.dsh-cycle-chip'), 'app.css must define .dsh-chip.dsh-cycle-chip with higher specificity than .dsh-chip');

      console.log('[verify] TASK-13 weekly quota chart/heatmap reconciliation, 5m slices, rollover & UI contracts OK');
    }

    // 19. UI Polish contracts: focus preservation, dialog/Esc a11y, theme tokens, unified aux layout & HUD font stack
    {
      const mainSrcUi = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/js/main.js'), 'utf8');
      assert.ok(mainSrcUi.includes('captureFocusState') && mainSrcUi.includes('restoreFocusState'), 'main.js must preserve search focus & selection');
      assert.ok(mainSrcUi.includes('closeSettingsDrawer') && mainSrcUi.includes("ev.key === 'Escape'"), 'main.js must support Escape key to close settings drawer');
      const settingsSrcUi = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/js/views/settings.js'), 'utf8');
      assert.ok(settingsSrcUi.includes('role="dialog"') && settingsSrcUi.includes('aria-modal="true"'), 'settings.js drawer must expose dialog a11y semantics');
      const themeSrcUi = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/styles/theme.css'), 'utf8');
      for (const tok of ['--flag-compaction', '--flag-slowest', '--rank-1', '--rank-skills']) {
        assert.ok(themeSrcUi.includes(tok), `theme.css must define ${tok}`);
      }
      const statsSrcUi = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/js/views/stats.js'), 'utf8');
      assert.ok(!statsSrcUi.includes('aux-telemetry-details') && !statsSrcUi.includes('aux-hero-strip'), 'stats.js must keep unified layout without aux telemetry collapse');
      const appCssSrcUi = readFileSync(join(process.cwd(), 'sidecars/context_panel/web/styles/app.css'), 'utf8');
      assert.ok(appCssSrcUi.includes(':focus-visible'), 'app.css must define unified :focus-visible styles');
      assert.ok(!appCssSrcUi.includes('.aux-telemetry-details') && !appCssSrcUi.includes('.aux-hero-strip'), 'app.css must not split aux stats into collapsed telemetry strip');
      const hudCssSrcUi = readFileSync(join(process.cwd(), 'sidecars/context_panel/lib/hud/inject.css'), 'utf8');
      assert.ok(hudCssSrcUi.includes('PingFang SC') && hudCssSrcUi.includes('--hud-accent-ink'), 'HUD inject.css must include CJK font fallback and --hud-accent-ink');
      console.log('[verify] UI polish contracts (focus, dialog/Esc a11y, theme tokens, unified aux layout, HUD font) OK');
    }

    console.log('[verify] ALL BACKEND CHECKS PASSED');
  } finally {
    await server.close();
  }
}

run().catch((err) => {
  console.error('[verify] FAILED:', err);
  process.exit(1);
});
