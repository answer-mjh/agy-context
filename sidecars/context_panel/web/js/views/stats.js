(function (global) {
  const AGY = (global.AGY_CTX = global.AGY_CTX || {});

  function resolveCurrentContextMetrics(session, t) {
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
    const tone = isUnavailable
      ? 'muted'
      : usagePct >= 80
        ? 'danger'
        : usagePct >= 60
          ? 'warn'
          : 'accent';
    const pctColor = isUnavailable
      ? 'var(--ink-muted)'
      : usagePct >= 80
        ? 'var(--danger)'
        : usagePct >= 60
          ? 'var(--warn)'
          : 'var(--ink)';
    const barColor = isUnavailable
      ? 'var(--ink-muted)'
      : usagePct >= 80
        ? 'var(--danger)'
        : usagePct >= 60
          ? 'var(--warn)'
          : 'var(--accent)';
    return {
      comp,
      usedTokens,
      usagePct,
      nativeUsagePct,
      effectiveWindow,
      nativeWindow,
      tokenSource,
      tokenSourceReason,
      sourceMeta,
      isUnavailable,
      tone,
      pctColor,
      barColor,
    };
  }

  function renderSpeedSparklineHtml(steps, speedMode) {
    const raw = Array.isArray(steps) ? steps : [];
    const vals = [];
    for (let i = 0; i < raw.length; i++) {
      const s = raw[i];
      if (!s) continue;
      const v = speedMode === 'e2e'
        ? Number(s.e2eTokensPerSec || 0)
        : Number(s.displayTokensPerSec ?? s.tokensPerSec ?? 0);
      if (Number.isFinite(v) && v > 0) vals.push(v);
    }
    const pts = vals.slice(-12);
    if (pts.length < 2) {
      return `
        <svg class="dsh-tile-spark" viewBox="0 0 120 14" preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" y1="7" x2="120" y2="7" stroke="var(--border-strong)" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.75" vector-effect="non-scaling-stroke"></line>
        </svg>
      `;
    }
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = Math.max(max - min, max * 0.25, 1);
    const padY = 2;
    const h = 14 - padY * 2;
    const coords = pts.map((v, idx) => {
      const x = (idx / (pts.length - 1)) * 120;
      const norm = (v - min) / span;
      const y = 14 - padY - norm * h;
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });
    const linePath = coords.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join(' ');
    const areaPath = `${linePath} L120,14 L0,14 Z`;
    return `
      <svg class="dsh-tile-spark" viewBox="0 0 120 14" preserveAspectRatio="none" aria-hidden="true">
        <path d="${areaPath}" fill="var(--accent)" opacity="0.16"></path>
        <path d="${linePath}" fill="none" stroke="var(--accent)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>
      </svg>
    `;
  }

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
    const version = document.body.getAttribute('data-version') || '';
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
      ttlBadgeHtml = `<span class="cache-ttl-badge ${ttlCls} mono" data-cache-ttl-ms="${Number(ttlInfo.lastCallMs)}" data-cache-warn="${warnSec}" data-cache-expire="${expireSec}" data-tip="${escHtml(ttlTip)}">${escHtml(ttlLabel)} ${escHtml(elapsedText)}</span>`;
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
    const totalPromptTokens = (ts.inputTokens || 0) + (ts.cacheReadTokens || 0) + (ts.cacheCreationTokens || 0);
    const hasCacheData = totalPromptTokens > 0;
    const cacheRate = Math.max(0, Math.min(1, Number(ts.cacheHitRate) || 0));
    const cachePct = cacheRate * 100;
    const cacheTone = !hasCacheData ? 'muted' : cachePct >= 70 ? 'good' : cachePct >= 40 ? 'warn' : 'danger';
    const cacheColor = !hasCacheData
      ? 'var(--ink-muted)'
      : cachePct >= 70
        ? 'var(--good)'
        : cachePct >= 40
          ? 'var(--warn)'
          : 'var(--danger)';

    const ctxMetrics = resolveCurrentContextMetrics(session, t);
    const ctxClampedPct = ctxMetrics.isUnavailable ? 0 : Math.max(0, Math.min(100, ctxMetrics.usagePct));
    const ctxTileTitle = [
      `${t('effectiveWindow')}: ${ctxMetrics.isUnavailable ? '—' : fmtTokens(ctxMetrics.usedTokens)} / ${fmtTokens(ctxMetrics.effectiveWindow)} (${ctxMetrics.isUnavailable ? '—' : `${ctxMetrics.usagePct.toFixed(1)}%`})`,
      ctxMetrics.nativeWindow > 0 ? `${t('nativeWindow')}: ${fmtTokens(ctxMetrics.nativeWindow)} (${ctxMetrics.isUnavailable ? '—' : `${ctxMetrics.nativeUsagePct.toFixed(1)}%`})` : '',
      ctxMetrics.sourceMeta.tip || '',
    ].filter(Boolean).join('\n');

    const billableTotal = Math.max(0, Number(ts.billableTotal) || 0);
    const freshInTokens = Math.max(0, Number(ts.inputTokens) || 0) + Math.max(0, Number(ts.cacheCreationTokens) || 0);
    const cacheReadTokens = Math.max(0, Number(ts.cacheReadTokens) || 0);
    const outputTokens = Math.max(0, Number(ts.outputTokens) || 0);
    const hasBillableTokens = billableTotal > 0;
    const tokenSegDenom = Math.max(1, freshInTokens + cacheReadTokens + outputTokens);
    const tokenCachePct = hasBillableTokens ? (cacheReadTokens / tokenSegDenom) * 100 : 0;
    const tokenFreshPct = hasBillableTokens ? (freshInTokens / tokenSegDenom) * 100 : 0;
    const tokenOutPct = hasBillableTokens ? Math.max(0, 100 - tokenCachePct - tokenFreshPct) : 0;
    const tokenUsageTitle = [
      `${t('tokenUsageLabel')}: ${fmtTokens(billableTotal)} (${fmtCost(cs.cost || 0)})`,
      `${t('tokenInShort')}: ${fmtTokens(ts.inputTokens || 0)}${(ts.cacheCreationTokens || 0) > 0 ? ` (+${fmtTokens(ts.cacheCreationTokens)} cache write)` : ''} · ${t('tokenCacheShort')}: ${fmtTokens(cacheReadTokens)} · ${t('tokenOutShort')}: ${fmtTokens(outputTokens)}`,
      tokenPlanner && tokenCompaction && tokenCompaction.calls > 0
        ? `${t('tokenSplitPlanner')} ${fmtTokens(tokenPlanner.billableTotal || 0)} · ${t('tokenSplitCompaction')} ${fmtTokens(tokenCompaction.billableTotal || 0)}`
        : '',
    ].filter(Boolean).join('\n');
    const tokenUsageSub = hasBillableTokens
      ? `${t('tokenInShort')} ${fmtTokens(freshInTokens)} · ${t('tokenCacheShort')} ${fmtTokens(cacheReadTokens)} · ${t('tokenOutShort')} ${fmtTokens(outputTokens)}`
      : t('noRecords');

    const speedSubParts = [];
    if (showAvg) speedSubParts.push(`${t('speedAvgShort')} ${tm.outputTokensPerSec}`);
    if (tm.avgTtftMs > 0) speedSubParts.push(`${t('ttftShort')} ${fmtDuration(tm.avgTtftMs)}`);
    if (tm.speedSource !== 'streaming' && displayedSpeed > 0) speedSubParts.push(t('speedEstShort'));
    const speedSubText = speedSubParts.join(' · ') || (speedMode === 'e2e' ? t('speedModeE2e') : t('speedModeDecode'));
    const speedSparkHtml = renderSpeedSparklineHtml(timeline?.steps || [], speedMode);

    const turnsCount = cs.turns || 0;
    const reqsCount = cs.requests || 0;
    const skillsCount = cs.skillsLoaded || 0;
    const userInputsCount = cs.userInputs || 0;
    const evInj = evSum.injection || 0;
    const evComp = evSum.compaction || 0;
    const evErr = evSum.error || 0;
    const evTotal = evInj + evComp + evErr;
    const evTone = evErr > 0 ? 'danger' : evComp > 0 ? 'warn' : evInj > 0 ? 'good' : 'muted';
    const turnsSubText = tm.totalActiveMs > 0 ? fmtDuration(tm.totalActiveMs) : '';
    const stepsSubText = turnsCount > 0 && reqsCount > 0
      ? `${(reqsCount / turnsCount).toFixed(1)}/${isZh ? '轮' : 't'}`
      : '';
    const skillsSubText = skillsCount > 0 ? (isZh ? '已加载' : 'Loaded') : t('noRecords');
    const userSubTextHtml = userInputsCount > 0
      ? `${escHtml(isZh ? '查看' : 'View')} ${AGY.icons.svg('arrow-up-right', { size: 11 })}`
      : escHtml(t('noRecords'));

    const iconTurnsSvg = AGY.icons.svg('refresh', { size: 16 });
    const iconStepsSvg = AGY.icons.svg('layers', { size: 16 });
    const iconSkillsSvg = AGY.icons.svg('sparkles', { size: 16 });
    const iconUserSvg = AGY.icons.svg('message', { size: 16 });

    const isAux = document.body.getAttribute('data-view') === 'aux';
    const auxTelemetryOpen = Boolean(callbacks?.auxTelemetryOpen);

    const richTilesHtml = `
            <div class="dsh-stat-tile dsh-stat-tile--rich" role="button" tabindex="0" data-tone="${cacheTone}" data-jump="token-stats" data-tip="${escHtml(cacheTitle)}">
              <div class="dsh-tile-top">
                <div class="dsh-stat-num" style="color:${cacheColor}">${hasCacheData ? escHtml(fmtPct(cacheRate, 1)) : '—'}</div>
                ${ttlBadgeHtml}
              </div>
              <div class="dsh-tile-visual">
                <div class="dsh-tile-bar"><div class="dsh-tile-fill" style="width:${hasCacheData ? cachePct.toFixed(1) : '0'}%;background:${cacheColor}"></div></div>
              </div>
              <div class="dsh-tile-foot">
                <span class="dsh-stat-lbl">${escHtml(t('cacheHitRateLabel'))}</span>
                <span class="dsh-tile-sub mono">${hasCacheData ? `${escHtml(t('cacheReadShort'))} ${escHtml(fmtTokens(ts.cacheReadTokens || 0))}/${escHtml(fmtTokens(totalPromptTokens))}` : escHtml(t('noRecords'))}</span>
              </div>
            </div>

            <div class="dsh-stat-tile dsh-stat-tile--rich" role="button" tabindex="0" data-tone="${displayedSpeed > 0 ? 'accent' : 'muted'}" data-jump="calls" data-tip="${escHtml(speedTitle)}">
              <div class="dsh-tile-top">
                <div class="dsh-stat-num" style="color:${displayedSpeed > 0 ? 'var(--accent)' : 'var(--ink-muted)'}">
                  ${displayedSpeed > 0 ? escHtml(String(displayedSpeed)) : '—'}<span class="dsh-tile-unit">tok/s</span>
                </div>
                <span class="speed-mode-toggle" role="group">
                  <button class="speed-mode-btn ${speedMode === 'decode' ? 'active' : ''}" type="button" data-stats-speed="decode">${escHtml(t('speedModeDecode'))}</button>
                  <button class="speed-mode-btn ${speedMode === 'e2e' ? 'active' : ''}" type="button" data-stats-speed="e2e">${escHtml(t('speedModeE2e'))}</button>
                </span>
              </div>
              <div class="dsh-tile-visual">${speedSparkHtml}</div>
              <div class="dsh-tile-foot">
                <span class="dsh-stat-lbl">${escHtml(t('outputSpeed'))}</span>
                <span class="dsh-tile-sub mono">${escHtml(speedSubText)}</span>
              </div>
            </div>

            <div class="dsh-stat-tile dsh-stat-tile--rich" role="button" tabindex="0" data-tone="${ctxMetrics.tone}" data-jump="current-context" data-tip="${escHtml(ctxTileTitle)}">
              <div class="dsh-tile-top">
                <div class="dsh-stat-num" style="color:${ctxMetrics.barColor}">${ctxMetrics.isUnavailable ? '—' : `${ctxMetrics.usagePct.toFixed(1)}%`}</div>
                <span class="obs-source-badge ${ctxMetrics.sourceMeta.cls}" data-tip="${escHtml(ctxMetrics.sourceMeta.tip)}">${escHtml(ctxMetrics.sourceMeta.label)}</span>
              </div>
              <div class="dsh-tile-visual">
                <div class="dsh-tile-bar"><div class="dsh-tile-fill" style="width:${ctxClampedPct.toFixed(1)}%;background:${ctxMetrics.barColor}"></div></div>
              </div>
              <div class="dsh-tile-foot">
                <span class="dsh-stat-lbl">${escHtml(t('contextUsageLabel'))}</span>
                <span class="dsh-tile-sub mono">${ctxMetrics.isUnavailable ? '—' : escHtml(fmtTokens(ctxMetrics.usedTokens))} / ${escHtml(fmtTokens(ctxMetrics.effectiveWindow))}</span>
              </div>
            </div>

            <div class="dsh-stat-tile dsh-stat-tile--rich" role="button" tabindex="0" data-tone="${hasBillableTokens ? 'purple' : 'muted'}" data-jump="token-stats" data-tip="${escHtml(tokenUsageTitle)}">
              <div class="dsh-tile-top">
                <div class="dsh-stat-num" style="color:${hasBillableTokens ? 'var(--cat-injected)' : 'var(--ink-muted)'}">${hasBillableTokens ? escHtml(fmtTokens(billableTotal)) : '—'}</div>
                ${hasBillableTokens ? `<span class="dsh-token-cost-badge mono">${escHtml(fmtCost(cs.cost || 0))}</span>` : ''}
              </div>
              <div class="dsh-tile-visual">
                <div class="dsh-tile-bar dsh-tile-bar--segmented">
                  ${hasBillableTokens ? `
                    <div class="dsh-tile-seg" style="width:${tokenCachePct.toFixed(1)}%;background:var(--good)"></div>
                    <div class="dsh-tile-seg" style="width:${tokenFreshPct.toFixed(1)}%;background:var(--cat-user)"></div>
                    <div class="dsh-tile-seg" style="width:${tokenOutPct.toFixed(1)}%;background:var(--cat-assistant)"></div>
                  ` : ''}
                </div>
              </div>
              <div class="dsh-tile-foot">
                <span class="dsh-stat-lbl">${escHtml(t('tokenUsageLabel'))}</span>
                <span class="dsh-tile-sub mono">${escHtml(tokenUsageSub)}</span>
              </div>
            </div>`;

    const miniTilesHtml = `
            <div class="dsh-stat-tile dsh-stat-tile--mini" data-tone="good" title="${escHtml(`${t('turns')}: ${turnsCount}${turnsSubText ? ` · ${t('activeDuration')} ${turnsSubText}` : ''}`)}">
              <div class="dsh-tile-top">
                <div class="dsh-stat-num" style="color:var(--good)">${turnsCount}</div>
                <span class="dsh-tile-icon" aria-hidden="true">${iconTurnsSvg}</span>
              </div>
              <div class="dsh-tile-foot">
                <span class="dsh-stat-lbl">${escHtml(t('turns'))}</span>
                ${turnsSubText ? `<span class="dsh-tile-sub mono">${escHtml(turnsSubText)}</span>` : ''}
              </div>
            </div>

            <div class="dsh-stat-tile dsh-stat-tile--mini" role="button" tabindex="0" data-tone="accent" data-jump="calls" title="${escHtml(`${t('requests')}: ${reqsCount}${stepsSubText ? ` (${stepsSubText})` : ''}`)}">
              <div class="dsh-tile-top">
                <div class="dsh-stat-num" style="color:var(--accent)">${reqsCount}</div>
                <span class="dsh-tile-icon" aria-hidden="true">${iconStepsSvg}</span>
              </div>
              <div class="dsh-tile-foot">
                <span class="dsh-stat-lbl">${escHtml(t('requests'))}</span>
                ${stepsSubText ? `<span class="dsh-tile-sub mono">${escHtml(stepsSubText)}</span>` : ''}
              </div>
            </div>

            <div class="dsh-stat-tile dsh-stat-tile--mini" data-tone="purple" title="${escHtml(`${t('skillsLoadedLabel')}: ${skillsCount}`)}">
              <div class="dsh-tile-top">
                <div class="dsh-stat-num" style="color:var(--cat-injected)">${skillsCount}</div>
                <span class="dsh-tile-icon" aria-hidden="true">${iconSkillsSvg}</span>
              </div>
              <div class="dsh-tile-foot">
                <span class="dsh-stat-lbl">${escHtml(t('skillsLoadedLabel'))}</span>
                <span class="dsh-tile-sub">${escHtml(skillsSubText)}</span>
              </div>
            </div>

            <div class="dsh-stat-tile dsh-stat-tile--mini" role="button" tabindex="0" data-tone="good" data-jump="user" title="${escHtml(`${t('userInputsLabel')}: ${userInputsCount}`)}">
              <div class="dsh-tile-top">
                <div class="dsh-stat-num" style="color:var(--good)">${userInputsCount}</div>
                <span class="dsh-tile-icon" aria-hidden="true">${iconUserSvg}</span>
              </div>
              <div class="dsh-tile-foot">
                <span class="dsh-stat-lbl">${escHtml(t('userInputsLabel'))}</span>
                <span class="dsh-tile-sub u-inline-icon">${userSubTextHtml}</span>
              </div>
            </div>

            <div class="dsh-stat-tile dsh-stat-tile--mini dsh-stat-tile--events" role="button" tabindex="0" data-tone="${evTone}" data-jump="events" title="${escHtml(`${t('ctxEventsLabel')}: ${t('evInjection')} ${evInj} / ${t('evCompaction')} ${evComp} / ${t('evError')} ${evErr}`)}">
              <div class="dsh-ev-pills">
                <span class="dsh-ev-pill is-good ${evInj > 0 ? '' : 'is-zero'}">
                  <i class="dsh-ev-dot" aria-hidden="true"></i>
                  <span>${escHtml(t('evInjection'))}</span>
                  <b class="mono">${evInj}</b>
                </span>
                <span class="dsh-ev-pill is-danger ${evComp > 0 ? '' : 'is-zero'}">
                  <i class="dsh-ev-dot" aria-hidden="true"></i>
                  <span>${escHtml(t('evCompaction'))}</span>
                  <b class="mono">${evComp}</b>
                </span>
                <span class="dsh-ev-pill is-purple ${evErr > 0 ? '' : 'is-zero'}">
                  <i class="dsh-ev-dot" aria-hidden="true"></i>
                  <span>${escHtml(t('evError'))}</span>
                  <b class="mono">${evErr}</b>
                </span>
              </div>
              <div class="dsh-tile-foot">
                <span class="dsh-stat-lbl">${escHtml(t('ctxEventsLabel'))}</span>
                <span class="dsh-tile-sub mono">${escHtml(t('dshSubTotal'))} ${evTotal}</span>
              </div>
            </div>`;

    const statsTopHtml = isAux ? `
      <div class="card aux-hero-card">
        <div class="card-header">
          <span class="card-title">${AGY.icons.svg('layers', { size: 14 })} ${escHtml(t('contextStats'))}</span>
          <span class="card-subtitle mono">${escHtml(meta.title || '')}</span>
        </div>
        <div class="dsh-stat-strip aux-hero-strip">${richTilesHtml}</div>
      </div>
      <details class="aux-telemetry-details" id="aux-telemetry-details"${auxTelemetryOpen ? ' open' : ''}>
        <summary class="aux-telemetry-summary">
          <span class="ui-chevron u-muted">${AGY.icons.svg('chevron-right', { size: 11 })}</span>
          <span>${escHtml(t('auxDetailedTelemetry'))}</span>
          <span class="mono aux-telemetry-meta">${turnsCount}T · ${reqsCount} req · ${escHtml(fmtCost(cs.cost || 0))}</span>
        </summary>
        <div class="aux-telemetry-body">
          <div class="dsh-sess-top">
            <div class="card">
              <div class="dsh-stat-strip">${miniTilesHtml}</div>
    ` : `
      <!-- Row 1: Context Stats (Left) + Plugin Info (Right) -->
      <div class="dsh-sess-top">
        <div class="card">
          <div class="card-header">
            <span class="card-title">${AGY.icons.svg('layers', { size: 14 })} ${escHtml(t('contextStats'))}</span>
            <span class="card-subtitle mono">${escHtml(meta.title || '')}</span>
          </div>

          <!-- 9-Tile Unified Stats Strip (4 Telemetry Hero Tiles + 5 Activity Tiles) -->
          <div class="dsh-stat-strip">
            ${richTilesHtml}
            ${miniTilesHtml}
          </div>
    `;

    container.innerHTML = statsTopHtml + `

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
                  <button type="button" class="hint-badge" data-popover="pricing" data-popover-title="${escHtml(t('pricingHint'))}" data-popover-body="${escHtml(`${modelDisplay}\nIn: $${p.inputPerM}/1M · Cache: $${p.cacheReadPerM}/1M · Out: $${p.outputPerM}/1M${p.isFallback ? ' (fallback)' : ''}`)}" data-tip="${escHtml(pricingTitle)}" aria-expanded="false">?</button>
                </span>
                <span class="mono">${escHtml(fmtTokens(ts.billableTotal || 0))} / ${escHtml(fmtCost(cs.cost || 0))}</span>
              </div>
              <div class="dsh-plugin-rows" style="gap:4px">
                <div class="dsh-plugin-row">
                  <span class="dsh-plugin-key">${escHtml(t('currentModel'))}</span>
                  <span class="dsh-plugin-val mono" title="${escHtml(meta.model || '')}">${escHtml(modelDisplay)}</span>
                </div>
                <div class="dsh-plugin-row u-fs11 u-muted">
                  <span>In ${escHtml(fmtTokens(ts.inputTokens))} · Cache ${escHtml(fmtTokens(ts.cacheReadTokens))}</span>
                  <span class="mono">Out ${escHtml(fmtTokens(ts.outputTokens))}</span>
                </div>
                ${route ? `
                  <div class="orch-route-pill" data-cross-pool="${route.isCrossPool ? 'true' : 'false'}" data-tip="${escHtml(`${routePlanner} → ${routeExecutor}`)}">
                    <span class="orch-route-label">${escHtml(t('orchRouteBadge'))}</span>
                    <span class="orch-route-pair">${escHtml(routePlanner)} <span class="orch-route-arrow" aria-hidden="true">${AGY.icons.svg('arrow-right', { size: 11 })}</span> ${escHtml(routeExecutor)}</span>
                    ${route.isCrossPool ? `<span class="orch-route-badge">${escHtml(t('orchCrossPool'))}</span>` : ''}
                  </div>
                ` : ''}
              </div>
            </div>
            </div>
          </div>
        </div>

        <!-- Right Column: Plugin Info Card -->
        <div class="card u-between">
          <div class="u-col-10">
            <div class="card-header">
              <span class="card-title">${AGY.icons.svg('sparkles', { size: 14 })} ${escHtml(t('pluginInfo'))}</span>
              <span class="pill" style="font-size:10.5px">Antigravity</span>
            </div>
            <div class="dsh-plugin-rows">
              <div class="dsh-plugin-row">
                <span class="dsh-plugin-key">${isZh ? '插件' : 'Plugin'}</span>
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
                <button class="btn btn-sm u-fw600" id="ctx-open-settings">${escHtml(t('openPluginSettings'))}</button>
              </div>
            </div>
            ${fam && fam.agents > 0 ? `
              <button class="dsh-family-cell" data-jump="fleet" data-tip="${escHtml(t('fleetAgentNetworkHint'))}">
                <span class="dsh-family-left">
                  <span class="dsh-family-title">${AGY.icons.svg('network', { size: 13 })} ${escHtml(t('fleetAgentNetwork'))}</span>
                  <span class="card-subtitle">${fam.agents} ${escHtml(t('fleetAgentCount'))} · ${fam.children} ${escHtml(t('fleetChildCount'))}${fam.running > 0 ? ` · ${fam.running} ${escHtml(t('fleetRunning'))}` : ''}</span>
                </span>
                <span class="dsh-family-val mono">${escHtml(fmtTokens(fam.billableTokens || 0))}<br/>${escHtml(fmtCost(fam.cost || 0))}</span>
              </button>
            ` : ''}
          </div>
          ${callbacks?.onGoInsights ? `
          <div style="border-top:1px solid var(--border);padding-top:9px;display:flex;align-items:center;justify-content:space-between;gap:6px">
            <span class="card-subtitle">${isZh ? '全局跨会话汇总' : 'Cross-session summary'}</span>
            <button class="btn btn-sm" id="ctx-go-insights">${escHtml(t('navInsights'))} ${AGY.icons.svg('arrow-right', { size: 12 })}</button>
          </div>
          ` : ''}
        </div>
      </div>

      <!-- Row 2: Token Stats Donut + Timing Stats Donut & Ribbon -->
      <div class="dsh-donut-row">
        <div class="card">
          <div class="card-header">
            <span class="card-title">${AGY.icons.svg('layers', { size: 14 })} ${escHtml(t('tokenStats'))}</span>
            <div class="u-row-wrap-6">
              ${ttlBadgeHtml}
              <span class="card-subtitle mono u-help" role="button" tabindex="0" data-tip="${escHtml(cacheTitle)}" data-popover="cache" data-popover-title="${escHtml(t('cacheHit'))}" data-popover-body="${escHtml(cacheTitle)}" aria-expanded="false">${escHtml(t('cacheHit'))} ${escHtml(fmtPct(ts.cacheHitRate, 2))}${tokenCompaction && tokenCompaction.calls > 0 ? ` · ${escHtml(t('tokenSplitCompaction'))} ${tokenCompaction.calls}` : ''}</span>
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
            <span class="card-title">${AGY.icons.svg('clock', { size: 14 })} ${escHtml(t('timingStats'))}</span>
            <div class="u-row-wrap-6">
              <span class="speed-mode-toggle" role="group">
                <button class="speed-mode-btn ${speedMode === 'decode' ? 'active' : ''}" type="button" data-stats-speed="decode">${escHtml(t('speedModeDecode'))}</button>
                <button class="speed-mode-btn ${speedMode === 'e2e' ? 'active' : ''}" type="button" data-stats-speed="e2e">${escHtml(t('speedModeE2e'))}</button>
              </span>
              <span class="card-subtitle mono u-help" role="button" tabindex="0" data-tip="${escHtml(speedTitle)}" data-popover="speed" data-popover-title="${escHtml(t('outputSpeed'))}" data-popover-body="${escHtml(speedTitle)}" aria-expanded="false">${escHtml(t('outputSpeed'))} ${displayedSpeed} tok/s${showAvg ? ` (${escHtml(t('speedAvgShort'))} ${tm.outputTokensPerSec})` : ''}</span>
            </div>
          </div>
          <div id="ctx-timing-donut"></div>
          ${AGY.charts.renderTimingRibbonHtml(timeline?.steps || [], tm.totalActiveMs || 0)}
        </div>
      </div>
      ${isAux ? '</div></details>' : ''}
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

    // Event bindings (delegated on container)
    container.onclick = (ev) => {
      const target = ev.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('[data-popover]')) return;
      const speedBtn = target.closest('[data-stats-speed]');
      if (speedBtn) {
        ev.stopPropagation();
        callbacks?.onChangeSpeedMode?.(speedBtn.getAttribute('data-stats-speed') || 'decode');
        return;
      }
      if (target.closest('#ctx-open-settings')) {
        callbacks?.onOpenSettings?.();
        return;
      }
      if (target.closest('#ctx-go-insights')) {
        callbacks?.onGoInsights?.();
        return;
      }
      const jumpBtn = target.closest('[data-jump]');
      if (jumpBtn) {
        callbacks?.onJump?.(jumpBtn.getAttribute('data-jump'));
      }
    };

    const auxDetails = container.querySelector('#aux-telemetry-details');
    if (auxDetails) {
      auxDetails.addEventListener('toggle', () => {
        callbacks?.onToggleAuxTelemetry?.(auxDetails.open);
      });
    }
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
    const {
      comp,
      usedTokens,
      usagePct,
      nativeUsagePct,
      effectiveWindow,
      nativeWindow,
      sourceMeta,
      isUnavailable,
      pctColor,
    } = resolveCurrentContextMetrics(session, t);
    const isZh = AGY.i18n.getLang() === 'zh';
    const modelDisplay = (isZh ? meta.modelLabelZh : meta.modelLabel) || meta.modelLabel || meta.model;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <span class="card-title">${AGY.icons.svg('pie', { size: 14 })} ${escHtml(t('currentContext'))}</span>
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
        <div class="card-subtitle mono u-row-wrap-6 u-mb6">
          <span>${escHtml(t('nativeWindow'))} ${escHtml(fmtTokens(nativeWindow))} · ${isUnavailable ? '—' : `${nativeUsagePct.toFixed(1)}%`}</span>
          <span class="obs-source-badge ${sourceMeta.cls}" data-tip="${escHtml(sourceMeta.tip)}">${escHtml(sourceMeta.label)}</span>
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
