(function (global) {
  const AGY = (global.AGY_CTX = global.AGY_CTX || {});

  function renderStats(container, session, callbacks) {
    const { t, fmtTokens, fmtCompactCount, fmtCost, fmtPct, fmtDuration, escHtml, getLang } = AGY.i18n;
    const { stats, meta, commands, timeline } = session;
    const cs = stats.context || {};
    const ts = stats.tokens || {};
    const tokenPlanner = ts.planner || null;
    const tokenCompaction = ts.compaction || null;
    const cacheTitle = [
      t('cacheHitFormula'),
      `${fmtTokens(ts.cacheReadTokens || 0)} / (${fmtTokens(ts.inputTokens || 0)} + ${fmtTokens(ts.cacheReadTokens || 0)} + ${fmtTokens(ts.cacheCreationTokens || 0)})`,
      tokenPlanner && tokenCompaction && tokenCompaction.calls > 0
        ? `${t('tokenSplitPlanner')} ${fmtPct(tokenPlanner.cacheHitRate, 2)} · ${t('tokenSplitCompaction')} ${fmtPct(tokenCompaction.cacheHitRate, 2)} · ${t('tokenSplitTotal')} ${fmtPct(ts.totalCacheHitRate ?? ts.cacheHitRate, 2)}`
        : '',
    ].filter(Boolean).join('\n');
    const tm = stats.timing || {};
    const evSum = cs.eventsSummary || {};
    const fileOps = cs.fileOps || { read: 0, written: 0, searched: 0, images: 0 };
    const topTools = cs.topTools || [];
    const cmdProgs = commands?.programs || [];
    const cmdTotal = commands?.summary?.total || 0;
    const p = meta.pricing || {};
    const fam = session.fleet || null;
    const version = document.body.getAttribute('data-version') || '0.1.6';
    const isZh = getLang() === 'zh';
    const modelDisplay = (isZh ? meta.modelLabelZh : meta.modelLabel) || meta.modelLabel || meta.model;
    const route = session.modelUsage?.route || null;
    const routePlanner = route ? ((isZh ? route.plannerLabelZh : route.plannerLabelEn) || route.plannerModel) : '';
    const routeExecutor = route ? ((isZh ? route.executorLabelZh : route.executorLabelEn) || route.executorModel) : '';

    const pricingTitle = `${t('pricingHint')}\n${modelDisplay}\nIn: $${p.inputPerM}/1M · Cache: $${p.cacheReadPerM}/1M · Out: $${p.outputPerM}/1M${p.isFallback ? ' (fallback)' : ''}`;
    const primarySpeed = tm.latestOutputTokensPerSec > 0 ? tm.latestOutputTokensPerSec : (tm.outputTokensPerSec || 0);
    const speedMode = callbacks?.speedMode === 'e2e' ? 'e2e' : 'decode';
    const displayedSpeed = speedMode === 'e2e' ? (tm.endToEndTokensPerSec || 0) : primarySpeed;
    const showAvg = speedMode === 'decode' && tm.latestOutputTokensPerSec > 0 && tm.outputTokensPerSec > 0 && tm.latestOutputTokensPerSec !== tm.outputTokensPerSec;
    const ttlInfo = ts.cacheTtl || null;
    let ttlBadgeHtml = '';
    if (ttlInfo && Number(ttlInfo.lastCallMs) > 0) {
      const elapsedSec = Math.max(0, Math.floor((Date.now() - Number(ttlInfo.lastCallMs)) / 1000));
      const elapsedText = elapsedSec >= 3600
        ? '>60m'
        : elapsedSec >= 60
          ? `${Math.floor(elapsedSec / 60)}m${elapsedSec % 60 > 0 ? `${elapsedSec % 60}s` : ''}`
          : `${elapsedSec}s`;
      const warnSec = Number(ttlInfo.warnSec) || 180;
      const expireSec = Number(ttlInfo.expireSec) || 300;
      const ttlCls = elapsedSec >= expireSec ? 'is-expired' : elapsedSec >= warnSec ? 'is-warning' : 'is-fresh';
      const ttlLabel = elapsedSec >= expireSec ? t('cacheTtlExpired') : elapsedSec >= warnSec ? t('cacheTtlWarn') : t('cacheTtlFresh');
      const missLabels = {
        first_turn: t('cacheMissFirstTurn'),
        compaction: t('cacheMissCompaction'),
        model_switch: t('cacheMissModelSwitch'),
        ttl_expired: t('cacheMissTtlExpired'),
        ttl_warning: t('cacheMissTtlWarning'),
        other: t('cacheMissOther'),
      };
      const missParts = Object.entries(ttlInfo.missSummary || {})
        .filter(([, cnt]) => Number(cnt) > 0)
        .map(([key, cnt]) => `${missLabels[key] || key} ×${cnt}`);
      const ttlTip = [
        ttlInfo.lastCallAt ? `${t('callsColTime')}: ${ttlInfo.lastCallAt}` : '',
        missParts.length > 0 ? `${t('cacheMissBreakdown')}: ${missParts.join(' · ')}` : '',
      ].filter(Boolean).join('\n');
      ttlBadgeHtml = `<span class="cache-ttl-badge ${ttlCls} mono" title="${escHtml(ttlTip)}">${escHtml(ttlLabel)} ${escHtml(elapsedText)}</span>`;
    }
    const speedLines = [
      tm.speedSource === 'streaming' ? t('speedTooltipStreaming') : t('speedTooltipEstimated'),
      tm.latestOutputTokensPerSec > 0 ? `${t('latestSpeedLabel')}: ${tm.latestOutputTokensPerSec} tok/s` : '',
      tm.outputTokensPerSec > 0 ? `${t('avgSpeedLabel')}: ${tm.outputTokensPerSec} tok/s` : '',
      tm.avgTtftMs > 0 ? `${t('avgTtftLabel')}: ${fmtDuration(tm.avgTtftMs)}` : '',
      tm.endToEndTokensPerSec > 0 ? `${t('endToEndSpeedLabel')}: ${tm.endToEndTokensPerSec} tok/s` : '',
    ].filter(Boolean);
    const speedTitle = speedLines.join('\n');
    const ioTotal = (cs.userInputs || 0) + (fileOps.read || 0) + (fileOps.written || 0);
    const extraToolsCount = Math.max(0, topTools.length - 2);

    container.innerHTML = `
      <!-- Row 1: Context Stats (Left) + Plugin Info (Right) -->
      <div class="dsh-sess-top">
        <div class="card">
          <div class="card-header">
            <span class="card-title">⛁ ${escHtml(t('contextStats'))}</span>
            <span class="card-subtitle mono">${escHtml(meta.title || '')}</span>
          </div>

          <!-- 5-Tile Top Strip -->
          <div class="dsh-stat-strip">
            <div class="dsh-stat-tile">
              <div class="dsh-stat-num" style="color:var(--good)">${cs.turns || 0}</div>
              <div class="dsh-stat-lbl">${escHtml(t('turns'))}</div>
            </div>
            <div class="dsh-stat-tile">
              <div class="dsh-stat-num" style="color:var(--accent)">${cs.requests || 0}</div>
              <div class="dsh-stat-lbl">${escHtml(t('requests'))}</div>
            </div>
            <div class="dsh-stat-tile">
              <div class="dsh-stat-num" style="color:var(--cat-injected)">${cs.skillsLoaded || 0}</div>
              <div class="dsh-stat-lbl">${escHtml(t('skillsLoadedLabel'))}</div>
            </div>
            <div class="dsh-stat-tile">
              <div class="dsh-stat-num" style="color:#16a34a">${cs.userInputs || 0}</div>
              <div class="dsh-stat-lbl">${escHtml(t('userInputsLabel'))}</div>
            </div>
            <div class="dsh-stat-tile" data-jump="events" style="cursor:pointer">
              <div class="dsh-stat-lbl">${escHtml(t('ctxEventsLabel'))}</div>
              <div class="dsh-ev-inline">
                <span style="color:var(--good)">${escHtml(t('evInjection'))} ${evSum.injection || 0}</span>
                <span style="color:var(--ink-muted)">/</span>
                <span style="color:var(--danger)">${escHtml(t('evCompaction'))} ${evSum.compaction || 0}</span>
                <span style="color:var(--ink-muted)">/</span>
                <span style="color:var(--cat-injected)">${escHtml(t('evError'))} ${evSum.error || 0}</span>
              </div>
            </div>
          </div>

          <!-- Detailed Metadata Grid (Left: I/O + Tools + Commands | Right: Model & Billing) -->
          <div class="dsh-meta-grid">
            <div class="dsh-meta-col">
            <!-- Input / Output -->
            <div class="dsh-meta-block">
              <div class="dsh-meta-head">
                <span>${escHtml(t('ioSummary'))}</span>
                <span class="mono">${ioTotal}</span>
              </div>
              <div class="dsh-meta-pills">
                <button class="dsh-dot-stat" data-jump="user">
                  <span class="legend-swatch" style="background:var(--cat-user)"></span>
                  ${escHtml(t('userInputs'))} <b class="mono">${cs.userInputs || 0}</b>
                </button>
                <button class="dsh-dot-stat" data-jump="file:read">
                  <span class="legend-swatch" style="background:var(--ink-muted)"></span>
                  ${escHtml(t('fRead'))} <b class="mono">${fileOps.read || 0}</b>
                </button>
                <button class="dsh-dot-stat" data-jump="file:written">
                  <span class="legend-swatch" style="background:var(--good)"></span>
                  ${escHtml(t('fWritten'))} <b class="mono">${fileOps.written || 0}</b>
                </button>
                ${(fileOps.searched || 0) > 0 ? `
                  <button class="dsh-dot-stat" data-jump="file:searched">
                    <span class="legend-swatch" style="background:var(--accent)"></span>
                    ${escHtml(t('fSearched'))} <b class="mono">${fileOps.searched}</b>
                  </button>
                ` : ''}
              </div>
            </div>

            <!-- Tool Calls -->
            <div class="dsh-meta-block">
              <div class="dsh-meta-head">
                <span>${escHtml(t('toolCalls'))}</span>
                <span class="mono">${cs.toolCalls || 0}</span>
              </div>
              <div class="dsh-meta-pills">
                ${topTools.length === 0
                  ? `<span class="card-subtitle">${escHtml(t('noRecords'))}</span>`
                  : topTools.slice(0, 2).map((tl, idx) => `
                      <span class="dsh-dot-stat" style="cursor:default">
                        <span class="legend-swatch" style="background:${idx === 0 ? 'var(--cat-tools)' : 'var(--accent)'}"></span>
                        <span class="mono">${escHtml(tl.name)}</span> <b class="mono">${tl.count}</b>
                      </span>
                    `).join('') + (extraToolsCount > 0 ? `<span class="card-subtitle">${escHtml(t('otherTools'))} +${extraToolsCount}</span>` : '')
                }
              </div>
            </div>

            <!-- Command Executions -->
            <div class="dsh-meta-block">
              <div class="dsh-meta-head">
                <span>${escHtml(t('cmdsTitle'))}</span>
                <span class="mono">${cmdTotal}</span>
              </div>
              <div class="dsh-meta-pills">
                ${cmdProgs.length === 0
                  ? `<span class="card-subtitle">${escHtml(t('noRecords'))}</span>`
                  : cmdProgs.slice(0, 3).map(pr => `
                      <button class="dsh-dot-stat" data-jump="commands">
                        <span class="legend-swatch" style="background:var(--cat-tool-def)"></span>
                        <span class="mono">${escHtml(pr.name)}</span> <b class="mono">${pr.count}</b>
                      </button>
                    `).join('')
                }
              </div>
            </div>

            </div>
            <div class="dsh-meta-col">
            <!-- Model & Billing -->
            <div class="dsh-meta-block">
              <div class="dsh-meta-head">
                <span style="display:inline-flex;align-items:center;gap:5px">
                  ${escHtml(t('modelBilling'))}
                  <span class="hint-badge" title="${escHtml(pricingTitle)}">?</span>
                </span>
                <span class="mono">${escHtml(fmtTokens(ts.billableTotal || 0))} / ${escHtml(fmtCost(cs.cost || 0))}</span>
              </div>
              <div class="dsh-plugin-rows" style="gap:4px">
                <div class="dsh-plugin-row">
                  <span class="dsh-plugin-key">${escHtml(t('currentModel'))}</span>
                  <span class="dsh-plugin-val mono" title="${escHtml(meta.model || '')}">${escHtml(modelDisplay)}</span>
                </div>
                <div class="dsh-plugin-row" style="font-size:11px;color:var(--ink-muted)">
                  <span>In ${escHtml(fmtTokens(ts.inputTokens))} · Cache ${escHtml(fmtTokens(ts.cacheReadTokens))}</span>
                  <span class="mono">Out ${escHtml(fmtTokens(ts.outputTokens))}</span>
                </div>
                ${route ? `
                  <div class="orch-route-pill" data-cross-pool="${route.isCrossPool ? 'true' : 'false'}" title="${escHtml(`${routePlanner} → ${routeExecutor}`)}">
                    <span class="orch-route-label">${escHtml(t('orchRouteBadge'))}</span>
                    <span class="orch-route-pair">${escHtml(routePlanner)} <span class="orch-route-arrow" aria-hidden="true">→</span> ${escHtml(routeExecutor)}</span>
                    ${route.isCrossPool ? `<span class="orch-route-badge">${escHtml(t('orchCrossPool'))}</span>` : ''}
                  </div>
                ` : ''}
              </div>
            </div>
            </div>
          </div>
        </div>

        <!-- Right Column: Plugin Info Card -->
        <div class="card" style="justify-content:space-between">
          <div style="display:flex;flex-direction:column;gap:10px">
            <div class="card-header">
              <span class="card-title">✦ ${escHtml(t('pluginInfo'))}</span>
              <span class="pill" style="font-size:10.5px">Antigravity</span>
            </div>
            <div class="dsh-plugin-rows">
              <div class="dsh-plugin-row">
                <span class="dsh-plugin-key">插件</span>
                <span class="dsh-plugin-val mono">agy-context (v${escHtml(version)})</span>
              </div>
              <div class="dsh-plugin-row">
                <span class="dsh-plugin-key">${isZh ? '工作区' : 'Workspace'}</span>
                <span class="dsh-plugin-val">${escHtml(meta.workspaceName || 'Workspace')}</span>
              </div>
              <div class="dsh-plugin-row">
                <span class="dsh-plugin-key">${escHtml(t('effectiveWindow'))}</span>
                <span class="dsh-plugin-val mono">${escHtml(fmtTokens(meta.contextWindow || 0))}</span>
              </div>
              <div class="dsh-plugin-row">
                <span class="dsh-plugin-key">${escHtml(t('nativeWindow'))}</span>
                <span class="dsh-plugin-val mono">${escHtml(fmtTokens(meta.nativeContextWindow || 0))}</span>
              </div>
              <div class="dsh-plugin-row">
                <span class="dsh-plugin-key">${escHtml(t('pluginSettings'))}</span>
                <button class="btn btn-sm" id="ctx-open-settings" style="font-weight:600">${escHtml(t('openPluginSettings'))}</button>
              </div>
            </div>
            ${fam && fam.agents > 0 ? `
              <button class="dsh-family-cell" data-jump="fleet" title="${escHtml(t('fleetAgentNetworkHint'))}">
                <span class="dsh-family-left">
                  <span class="dsh-family-title">🕸 ${escHtml(t('fleetAgentNetwork'))}</span>
                  <span class="card-subtitle">${fam.agents} ${escHtml(t('fleetAgentCount'))} · ${fam.children} ${escHtml(t('fleetChildCount'))}${fam.running > 0 ? ` · ${fam.running} ${escHtml(t('fleetRunning'))}` : ''}</span>
                </span>
                <span class="dsh-family-val mono">${escHtml(fmtTokens(fam.billableTokens || 0))}<br/>${escHtml(fmtCost(fam.cost || 0))}</span>
              </button>
            ` : ''}
          </div>
          ${callbacks?.onGoInsights ? `
          <div style="border-top:1px solid var(--border);padding-top:9px;display:flex;align-items:center;justify-content:space-between;gap:6px">
            <span class="card-subtitle">${isZh ? '全局跨会话汇总' : 'Cross-session summary'}</span>
            <button class="btn btn-sm" id="ctx-go-insights">${escHtml(t('navInsights'))} →</button>
          </div>
          ` : ''}
        </div>
      </div>

      <!-- Row 2: Token Stats Donut + Timing Stats Donut & Ribbon -->
      <div class="dsh-donut-row">
        <div class="card">
          <div class="card-header">
            <span class="card-title">⛁ ${escHtml(t('tokenStats'))}</span>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              ${ttlBadgeHtml}
              <span class="card-subtitle mono" style="cursor:help" title="${escHtml(cacheTitle)}">${escHtml(t('cacheHit'))} ${escHtml(fmtPct(ts.cacheHitRate, 2))}${tokenCompaction && tokenCompaction.calls > 0 ? ` · ${escHtml(t('tokenSplitCompaction'))} ${tokenCompaction.calls}` : ''}</span>
            </div>
          </div>
          ${tokenPlanner && tokenCompaction && tokenCompaction.calls > 0 ? `
            <div class="dsh-token-split">
              <span><span class="dsh-token-split-key">${escHtml(t('tokenSplitPlanner'))}</span> ${tokenPlanner.calls} · ${escHtml(fmtTokens(tokenPlanner.billableTotal || 0))}</span>
              <span><span class="dsh-token-split-key">${escHtml(t('tokenSplitCompaction'))}</span> ${tokenCompaction.calls} · ${escHtml(fmtTokens(tokenCompaction.billableTotal || 0))}</span>
              <span><span class="dsh-token-split-key">${escHtml(t('tokenSplitTotal'))}</span> ${escHtml(fmtTokens(ts.billableTotal || 0))}</span>
            </div>
          ` : ''}
          <div id="ctx-token-donut"></div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-title">◷ ${escHtml(t('timingStats'))}</span>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="speed-mode-toggle" role="group">
                <button class="speed-mode-btn ${speedMode === 'decode' ? 'active' : ''}" type="button" data-stats-speed="decode">${escHtml(t('speedModeDecode'))}</button>
                <button class="speed-mode-btn ${speedMode === 'e2e' ? 'active' : ''}" type="button" data-stats-speed="e2e">${escHtml(t('speedModeE2e'))}</button>
              </span>
              <span class="card-subtitle mono" style="cursor:help" title="${escHtml(speedTitle)}">${escHtml(t('outputSpeed'))} ${displayedSpeed} tok/s${showAvg ? ` (${escHtml(t('speedAvgShort'))} ${tm.outputTokensPerSec})` : ''}</span>
            </div>
          </div>
          <div id="ctx-timing-donut"></div>
          ${AGY.charts.renderTimingRibbonHtml(timeline?.steps || [], tm.totalActiveMs || 0)}
        </div>
      </div>
    `;

    // Render Token Donut
    const tokHost = container.querySelector('#ctx-token-donut');
    if (tokHost) {
      const b = ts.buckets || {};
      const tokenItems = [
        { label: t('catSystemBase'), color: 'var(--cat-system)', value: b.systemBase || 0, sub: `≈${fmtTokens(b.systemBase || 0)}` },
      { label: t('catToolDefs'), color: 'var(--cat-tool-def)', value: b.toolDefs || 0, sub: `≈${fmtTokens(b.toolDefs || 0)}` },
        { label: t('catTools'), color: 'var(--cat-tools)', value: b.tools || 0, sub: `≈${fmtTokens(b.tools || 0)}` },
        { label: t('catUser'), color: 'var(--cat-user)', value: b.user || 0, sub: `≈${fmtTokens(b.user || 0)}` },
        { label: t('catInjected'), color: 'var(--cat-injected)', value: b.injected || 0, sub: `≈${fmtTokens(b.injected || 0)}` },
        { label: t('catSkills'), color: 'var(--cat-skills)', value: b.skills || 0, sub: `≈${fmtTokens(b.skills || 0)}` },
        { label: t('catThinking'), color: 'var(--cat-thinking)', value: b.thinking || 0, sub: `≈${fmtTokens(b.thinking || 0)}` },
        { label: t('catAssistant'), color: 'var(--cat-assistant)', value: b.assistant || 0, sub: `≈${fmtTokens(b.assistant || 0)}` },
        { label: t('catMedia'), color: 'var(--cat-media)', value: b.media || 0, sub: `≈${fmtTokens(b.media || 0)}` },
        { label: t('catOther'), color: 'var(--cat-other)', value: b.other || 0, sub: `≈${fmtTokens(b.other || 0)}` },
      ];
      AGY.charts.renderDshDonut(tokHost, {
        centerValue: fmtTokens(ts.billableTotal || 0),
        centerLabel: t('totalUsage'),
        items: tokenItems,
      });
    }

    // Render Timing Donut
    const timHost = container.querySelector('#ctx-timing-donut');
    if (timHost) {
      const timesSuffix = isZh ? '次' : ' calls';
      const timingItems = [
        { label: t('modelTime'), color: 'var(--time-model)', value: tm.modelMs || 0, sub: `${fmtDuration(tm.modelMs || 0)} · ${fmtCompactCount(cs.requests || 0)}${timesSuffix}` },
        { label: t('toolTime'), color: 'var(--time-tool)', value: tm.toolMs || 0, sub: `${fmtDuration(tm.toolMs || 0)} · ${fmtCompactCount(cs.toolCalls || 0)}${timesSuffix}` },
        { label: t('overheadTime'), color: 'var(--time-overhead)', value: tm.overheadMs || 0, sub: fmtDuration(tm.overheadMs || 0) },
      ];
      AGY.charts.renderDshDonut(timHost, {
        centerValue: fmtDuration(tm.totalActiveMs || 0),
        centerLabel: t('activeDuration'),
        items: timingItems,
      });
    }

    // Event bindings
    container.querySelectorAll('[data-jump]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-jump');
        callbacks?.onJump?.(target);
      });
    });

    container.querySelector('#ctx-open-settings')?.addEventListener('click', () => {
      callbacks?.onOpenSettings?.();
    });

    container.querySelector('#ctx-go-insights')?.addEventListener('click', () => {
      callbacks?.onGoInsights?.();
    });

    container.querySelectorAll('[data-stats-speed]').forEach(btn => {
      btn.addEventListener('click', () => {
        callbacks?.onChangeSpeedMode?.(btn.getAttribute('data-stats-speed') || 'decode');
      });
    });
  }

  function resolveObservationMeta(t, tokenSource, tokenSourceReason) {
    if (tokenSource === 'unavailable') {
      return {
        cls: 'is-unavailable',
        label: t('sourceUnavailable'),
        tip: t('sourceTipUnavailable'),
      };
    }
    if (tokenSource === 'measured') {
      return {
        cls: 'is-measured',
        label: t('sourceMeasured'),
        tip: tokenSourceReason === 'official_usage' ? t('sourceTipMeasuredUsage') : t('sourceTipMeasuredBreakdown'),
      };
    }
    if (tokenSourceReason === 'post_compaction_estimate') {
      return {
        cls: 'is-estimated',
        label: t('sourcePostCompactEstimated'),
        tip: t('sourceTipPostCompact'),
      };
    }
    return {
      cls: 'is-estimated',
      label: t('sourceEstimated'),
      tip: t('sourceTipEstimated'),
    };
  }

  function renderCurrentContext(container, session) {
    const { t, fmtTokens, escHtml } = AGY.i18n;
    const { meta, currentContext } = session;
    const obs = session.observation || null;
    const comp = currentContext?.composition || {};
    const usedTokens = obs ? obs.usedTokens : (currentContext?.usedTokens ?? comp.total ?? 0);
    const usagePct = obs ? Number(obs.usagePct || 0) : Number(currentContext?.usagePct || 0);
    const nativeUsagePct = obs ? Number(obs.nativeUsagePct || 0) : Number(currentContext?.nativeUsagePct || 0);
    const effectiveWindow = obs?.compactionLimit || currentContext?.contextWindow || 0;
    const nativeWindow = obs?.nativeLimit || Number(currentContext?.nativeContextWindow || meta.contextWindow || 0);
    const fallbackSource = String(meta.contextSource || '').startsWith('official') ? 'measured' : 'estimated';
    const tokenSource = obs?.tokenSource || currentContext?.tokenSource || fallbackSource;
    const tokenSourceReason = obs?.tokenSourceReason || currentContext?.tokenSourceReason || '';
    const sourceMeta = resolveObservationMeta(t, tokenSource, tokenSourceReason);
    const isUnavailable = tokenSource === 'unavailable';
    const pctColor = isUnavailable
      ? 'var(--ink-muted)'
      : usagePct >= 80
        ? 'var(--danger)'
        : usagePct >= 60
          ? 'var(--warn)'
          : 'var(--ink)';
    const isZh = AGY.i18n.getLang() === 'zh';
    const modelDisplay = (isZh ? meta.modelLabelZh : meta.modelLabel) || meta.modelLabel || meta.model;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <span class="card-title">◔ ${escHtml(t('currentContext'))}</span>
          <span class="card-subtitle mono">${escHtml(modelDisplay)}</span>
        </div>
        <div class="dsh-ctx-head-stats">
          <div>
            <span class="dsh-ctx-big">${isUnavailable ? '—' : escHtml(fmtTokens(usedTokens))}</span>
            <span class="card-subtitle mono"> / ${escHtml(fmtTokens(effectiveWindow))} tokens · ${escHtml(t('effectiveWindow'))}</span>
          </div>
          <div style="display:flex;align-items:baseline;gap:5px">
            <span class="dsh-ctx-pct" style="color:${pctColor}">${isUnavailable ? '—' : `${usagePct.toFixed(1)}%`}</span>
            <span class="card-subtitle">${escHtml(t('ctxUsedLabel'))}</span>
          </div>
        </div>
        <div class="card-subtitle mono" style="margin-bottom:6px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <span>${escHtml(t('nativeWindow'))} ${escHtml(fmtTokens(nativeWindow))} · ${isUnavailable ? '—' : `${nativeUsagePct.toFixed(1)}%`}</span>
          <span class="obs-source-badge ${sourceMeta.cls}" title="${escHtml(sourceMeta.tip)}">${escHtml(sourceMeta.label)}</span>
        </div>
        ${AGY.charts.renderCompositionBarHtml(comp, {
          contextWindow: effectiveWindow,
          autocompactReserve: currentContext?.autocompactReserve || 0,
          maxOutput: currentContext?.maxOutput || 0,
        })}
        <div class="legend-row">
          ${AGY.charts.CAT_META.map(c => {
            const val = comp[c.key] || 0;
            const pct = comp.total > 0 ? ((val / comp.total) * 100).toFixed(1) : '0.0';
            return `<span class="legend-item"><span class="legend-swatch" style="background:${c.color}"></span>${escHtml(t(c.i18n))}: <b class="mono">~${escHtml(fmtTokens(val))}</b> <span style="color:var(--ink-muted)">(${pct}%)</span></span>`;
          }).join('')}
          ${(currentContext?.autocompactReserve || 0) > 0 ? `<span class="legend-item"><span class="legend-swatch" style="background:var(--reserve-stripe);border:1px solid var(--border)"></span>${escHtml(t('autocompactReserve'))}: <span class="mono">${escHtml(fmtTokens(currentContext?.autocompactReserve || 0))}</span></span>` : ''}
          <span class="legend-item"><span class="legend-swatch" style="background:var(--output-stripe);border:1px solid var(--border)"></span>${escHtml(t('outputReserve'))}: <span class="mono">${escHtml(fmtTokens(currentContext?.maxOutput || 0))}</span></span>
        </div>
      </div>
    `;
  }

  AGY.views = AGY.views || {};
  AGY.views.stats = { render: renderStats, renderCurrentContext };
})(window);
