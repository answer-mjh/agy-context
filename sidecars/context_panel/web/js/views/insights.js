(function (global) {
  const AGY = (global.AGY_CTX = global.AGY_CTX || {});

  const RANK_DOT_COLORS = [
    'var(--rank-1)', 'var(--rank-2)', 'var(--rank-3)', 'var(--rank-4)',
    'var(--rank-5)', 'var(--rank-6)', 'var(--rank-7)', 'var(--rank-8)',
  ];

  function fmtCycleStamp(ms) {
    if (!(ms > 0)) return '';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (v) => String(v).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtShortDate(input) {
    if (typeof input === 'string') {
      const m = input.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (m) return `${m[2]}/${m[3]}`;
    }
    const ms = Number(input);
    if (!(ms > 0)) return '';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (v) => String(v).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  }

  function fmtCountdown(resetAt) {
    if (!(resetAt > 0)) return '';
    const diffMs = resetAt - Date.now();
    if (diffMs <= 0) return '0m';
    const totalMinutes = Math.floor(diffMs / 60000);
    const days = Math.floor(totalMinutes / (24 * 60));
    const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
    const minutes = totalMinutes % 60;
    if (days > 0) return `${days}d${hours}h`;
    if (hours > 0) return `${hours}h${minutes}m`;
    return `${minutes}m`;
  }

  const WEEKLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

  function formatPoolWeeklyCycle(poolEntry, weeklyQuota) {
    const { t } = AGY.i18n;
    const poolKey = poolEntry?.pool || '';
    const win = poolKey && weeklyQuota?.poolWindows?.[poolKey] ? weeklyQuota.poolWindows[poolKey] : null;
    if (win && win.cycleStartMs > 0 && win.cycleEndMs > 0) {
      return `${fmtCycleStamp(win.cycleStartMs)} → ${fmtCycleStamp(win.cycleEndMs)}`;
    }
    const weeklyPool = Array.isArray(weeklyQuota?.pools)
      ? weeklyQuota.pools.find(item => item.pool === poolKey)
      : null;
    if (weeklyPool && weeklyPool.cycleStartMs > 0 && weeklyPool.cycleEndMs > 0) {
      return `${fmtCycleStamp(weeklyPool.cycleStartMs)} → ${fmtCycleStamp(weeklyPool.cycleEndMs)}`;
    }
    const w7 = poolEntry?.window7d || null;
    if (w7?.resetAt > 0) {
      return `${fmtCycleStamp(w7.resetAt - WEEKLY_WINDOW_MS)} → ${fmtCycleStamp(w7.resetAt)}`;
    }
    if (
      weeklyPool?.untouched ||
      (w7 && w7.remainingFraction === 1 && !w7.resetAt)
    ) {
      return t('weeklyQuotaUntouched');
    }
    return '';
  }

  function computeRangeTitle(range, weeklyQuota) {
    const { t } = AGY.i18n;
    if (range !== 'weekly_quota') return '';
    if (weeklyQuota?.source === 'fallback_calendar_week') {
      return t('weeklyQuotaFallbackHint');
    }
    if (weeklyQuota?.source !== 'official') return '';
    const lines = [t('weeklyQuotaOfficialSource')];
    if (weeklyQuota.untouched) {
      lines.push(t('weeklyQuotaUntouchedTip'));
    }
    if (weeklyQuota.selectedPool === 'all' && weeklyQuota.hasDistinctResets) {
      const poolList = Array.isArray(weeklyQuota.pools) ? weeklyQuota.pools : [];
      for (const p of poolList) {
        const cycle = formatPoolWeeklyCycle(p, weeklyQuota);
        if (cycle) {
          lines.push(`${p.label || p.pool}: ${cycle}`);
        }
      }
      if (lines.length === 1 && weeklyQuota.poolWindows) {
        for (const [poolKey, win] of Object.entries(weeklyQuota.poolWindows)) {
          if (win?.cycleStartMs > 0 && win?.cycleEndMs > 0) {
            lines.push(`${win.label || poolKey}: ${fmtCycleStamp(win.cycleStartMs)} → ${fmtCycleStamp(win.cycleEndMs)}`);
          }
        }
      }
    }
    return lines.join('\n');
  }

  function computeRangeLabel(range, selectedDay, weeklyQuota) {
    const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (selectedDay) return selectedDay;
    const today = new Date();
    if (range === 'today') return `${fmt(today)} → ${fmt(today)}`;
    if (range === 'weekly_quota') {
      if (weeklyQuota?.source === 'official') {
        if (weeklyQuota.untouched) {
          return AGY.i18n.t('weeklyQuotaUntouched');
        }
        if (weeklyQuota.selectedPool === 'all' && weeklyQuota.hasDistinctResets) {
          const activePools = (Array.isArray(weeklyQuota.pools) ? weeklyQuota.pools : [])
            .filter(p => p && p.cycleStartMs > 0 && p.cycleEndMs > 0);
          if (activePools.length > 0 && activePools.length <= 2) {
            return activePools
              .map(p => `${p.label || p.pool} ${fmtShortDate(p.cycleStartMs)}→${fmtShortDate(p.cycleEndMs)}`)
              .join(' · ');
          }
          return AGY.i18n.t('weeklyQuotaMultiCycleBadge');
        }
        if (weeklyQuota.cycleStartMs && weeklyQuota.cycleEndMs) {
          return `${fmtCycleStamp(weeklyQuota.cycleStartMs)} → ${fmtCycleStamp(weeklyQuota.cycleEndMs)}`;
        }
      }
      if (weeklyQuota?.cycleStartMs && weeklyQuota?.cycleEndMs) {
        const s = new Date(weeklyQuota.cycleStartMs);
        const e = new Date(weeklyQuota.cycleEndMs - 1);
        return `${fmt(s)} → ${fmt(e)} (${AGY.i18n.t('weeklyQuotaFallbackTag')})`;
      }
      return AGY.i18n.t('rangeWeeklyQuota');
    }
    if (range === '7d') {
      const s = new Date(today);
      s.setDate(s.getDate() - 6);
      return `${fmt(s)} → ${fmt(today)}`;
    }
    if (range === '30d') {
      const s = new Date(today);
      s.setDate(s.getDate() - 29);
      return `${fmt(s)} → ${fmt(today)}`;
    }
    return AGY.i18n.t('rangeAll');
  }

  function fmtRunwayDuration(ms) {
    if (!(ms > 0)) return '1m';
    const totalMin = Math.max(1, Math.round(ms / 60000));
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hours > 0) return mins > 0 ? `${hours}h${mins}m` : `${hours}h`;
    return `${mins}m`;
  }

  function fmtCredits(val) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return '';
    return Number.isInteger(val) ? val.toLocaleString() : val.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }

  function pickPoolWindowView(pool, windowMode, directionMode) {
    const mode = windowMode === '5h' || windowMode === '7d' ? windowMode : 'tightest';
    const dir = directionMode === 'used' ? 'used' : 'remaining';
    let win = null;
    let effectiveWindow = mode;
    let selectedByTightest = false;

    if (mode === '5h') {
      win = pool.window5h || null;
      effectiveWindow = '5h';
    } else if (mode === '7d') {
      win = pool.window7d || null;
      effectiveWindow = '7d';
    } else {
      const t = pool.tightest || null;
      if (t && t.effectiveWindow) {
        win = t;
        effectiveWindow = t.effectiveWindow;
        selectedByTightest = Boolean(t.selectedByTightest);
      } else {
        win = pool.window5h || pool.window7d || null;
        effectiveWindow = pool.window5h ? '5h' : pool.window7d ? '7d' : '';
      }
    }

    const remPct = win?.remainingPct != null ? win.remainingPct : null;
    const usedPct = remPct != null ? Math.max(0, 100 - remPct) : null;
    const displayPct = remPct == null ? null : (dir === 'used' ? usedPct : remPct);

    return {
      effectiveWindow,
      selectedByTightest,
      directionMode: dir,
      remainingPct: remPct,
      usedPct,
      displayPct,
      remainingFraction: win?.remainingFraction ?? null,
      resetAt: win?.resetAt ?? null,
      resetTime: win?.resetTime ?? null,
      runway: win?.runway ?? null,
    };
  }

  function renderRunwayPill(runway, isZh) {
    const { escHtml, t } = AGY.i18n;
    const status = runway?.status || 'insufficient_data';
    const rate = typeof runway?.burnRatePctPerHour === 'number' && Number.isFinite(runway.burnRatePctPerHour)
      ? runway.burnRatePctPerHour
      : null;
    const rateText = rate !== null && rate > 0 ? ` · ${rate.toFixed(1)}%/h` : '';
    const recTag = runway?.recoveredRecently
      ? `<span class="dsh-runway-rec">${escHtml(t('quotaRunwayRecovered'))}</span>`
      : '';

    let cls = 'is-sampling';
    let label = t('quotaRunwaySampling');
    let tip = t('quotaRunwaySamplingTip');

    if (status === 'exhausted') {
      cls = 'is-exhausted';
      label = `${t('quotaRunwayExhausted')}${rateText}`;
      tip = t('quotaRunwayTooltipBase');
    } else if (status === 'at_risk') {
      cls = 'is-risk';
      label = `${t('quotaRunwayRisk')} ${fmtRunwayDuration(runway?.estExhaustMs)}${rateText}`;
      tip = `${t('quotaRunwayTooltipBase')}${rateText}`;
    } else if (status === 'safe_until_reset') {
      cls = 'is-safe';
      label = `${t('quotaRunwaySafe')}${rateText}`;
      tip = `${t('quotaRunwayTooltipBase')}${rateText}`;
    } else if (!runway) {
      return '';
    }

    return `<span class="dsh-runway-pill ${cls}" data-tip="${escHtml(tip)}">${escHtml(label)}${recTag}</span>`;
  }

  function svgIcon(name, opts) {
    return AGY.icons && typeof AGY.icons.svg === 'function' ? AGY.icons.svg(name, opts) : '';
  }

  function renderQuotaOverviewStrip(quotaOverview, weeklyQuota, filters, isWeeklyMode, isZh) {
    const { escHtml, t } = AGY.i18n;
    const pools = Array.isArray(quotaOverview?.pools) ? quotaOverview.pools : [];
    const account = quotaOverview?.account || null;
    const renewal = quotaOverview?.renewal || account?.renewal || null;
    const hasOverview = pools.length > 0 || Boolean(account);
    const hasFallbackWeekly = isWeeklyMode && weeklyQuota && weeklyQuota.source === 'fallback_calendar_week';

    if (!hasOverview && !hasFallbackWeekly) return '';

    const windowMode = filters.quotaWindow || 'tightest';
    const dirMode = filters.quotaDirection || 'remaining';
    const activePool = filters.quotaPool || weeklyQuota?.selectedPool || 'all';

    const controlsHtml = hasOverview ? `
      <div class="dsh-quota-head">
        <div class="dsh-quota-controls">
          <div class="speed-mode-toggle" role="group">
            ${['tightest', '5h', '7d'].map(w => `
              <button class="speed-mode-btn ${windowMode === w ? 'active' : ''}" data-qwin="${w}">${escHtml(t(w === 'tightest' ? 'quotaWindowTightest' : w === '5h' ? 'quotaWindow5h' : 'quotaWindow7d'))}</button>
            `).join('')}
          </div>
          <div class="speed-mode-toggle" role="group">
            ${['remaining', 'used'].map(d => `
              <button class="speed-mode-btn ${dirMode === d ? 'active' : ''}" data-qdir="${d}">${escHtml(t(d === 'remaining' ? 'quotaDirRemaining' : 'quotaDirUsed'))}</button>
            `).join('')}
          </div>
          ${isWeeklyMode && pools.length > 0 ? `
            <button class="dsh-quota-chip dsh-quota-all-btn ${activePool === 'all' ? 'active' : ''}" data-qpool="all">${escHtml(t('weeklyQuotaAllPools'))}</button>
          ` : ''}
        </div>
        <div class="dsh-quota-account">
          ${account && (account.userTierName || account.planName) ? `
            <span class="pill mono dsh-acct-pill" title="${escHtml(account.planName || account.userTierName)}">${escHtml(t('quotaPlanLabel'))}: ${escHtml(account.userTierName || account.planName)}</span>
          ` : ''}
          ${account && account.totalCredits !== null ? `
            <span class="pill mono dsh-acct-pill is-credits" data-tip="${escHtml((account.credits || []).map(c => `${isZh ? c.labelZh : c.labelEn}: ${fmtCredits(c.creditAmount)}`).join('\n'))}">${svgIcon('sparkles', { size: 12 })} ${escHtml(t('quotaCreditsLabel'))}: ${escHtml(fmtCredits(account.totalCredits))}</span>
          ` : ''}
          ${renewal ? `
            <button class="pill mono dsh-acct-pill dsh-acct-btn" id="ins-open-billing-settings" data-tip="${escHtml(t('quotaRenewalTip').replace('{day}', String(renewal.billingDay)) + ` (${renewal.nextRenewalDate})`)}">
              ${escHtml(renewal.daysUntilRenewal === 0 ? t('quotaRenewalToday') : `${renewal.daysUntilRenewal}${isZh ? '' : ' '}${t('quotaRenewalIn')}`)}
            </button>
          ` : (account ? `
            <button class="pill dsh-acct-pill dsh-acct-btn is-muted" id="ins-open-billing-settings">${escHtml(t('quotaRenewalUnset'))}</button>
          ` : '')}
        </div>
      </div>
    ` : '';

    const cardsHtml = pools.map(p => {
      const v = pickPoolWindowView(p, windowMode, dirMode);
      const remPct = v.remainingPct;
      const dotClass = remPct == null ? 'muted' : remPct >= 50 ? 'ok' : remPct >= 20 ? 'warn' : 'low';
      const dirLabel = dirMode === 'used' ? t('quotaDirUsed') : t('quotaDirRemaining');
      const pctText = v.displayPct != null ? `${dirLabel} ${v.displayPct}%` : '--';
      const barPct = v.displayPct != null ? Math.max(0, Math.min(100, v.displayPct)) : 0;
      const barColor = remPct == null ? 'var(--ink-muted)' : remPct >= 50 ? 'var(--good)' : remPct >= 20 ? 'var(--warn)' : 'var(--danger)';

      const countdown = v.resetAt && v.resetAt > Date.now() ? fmtCountdown(v.resetAt) : '';
      const resetStamp = v.resetAt ? fmtCycleStamp(v.resetAt) : '';
      const resetText = countdown
        ? `${countdown} ${t('weeklyQuotaResetIn')} (${resetStamp})`
        : (v.remainingFraction === 1 && !v.resetAt ? t('weeklyQuotaUntouched') : '');
      const winBadge = v.effectiveWindow
        ? `<span class="dsh-quota-wtag mono">${escHtml(v.effectiveWindow)}${v.selectedByTightest ? ` · ${escHtml(t('quotaTightestTag'))}` : ''}</span>`
        : '';
      const runwayHtml = renderRunwayPill(v.runway, isZh);
      const isActiveFilter = isWeeklyMode && activePool === p.pool;
      const clickAttr = isWeeklyMode ? ` data-qpool="${escHtml(p.pool)}"` : '';
      const filterTagHtml = isWeeklyMode
        ? `<span class="dsh-quota-filter-tag">${escHtml(isActiveFilter ? t('weeklyQuotaFilterActive') : t('weeklyQuotaFilterCue'))}</span>`
        : '';
      const cycleText = isWeeklyMode ? formatPoolWeeklyCycle(p, weeklyQuota) : '';
      const poolUsageEntry = isWeeklyMode ? weeklyQuota?.poolUsage?.[p.pool] : null;
      const poolUsedTokens = poolUsageEntry && typeof poolUsageEntry.billableTokens === 'number'
        ? poolUsageEntry.billableTokens
        : null;
      const poolUsedHtml = isWeeklyMode && poolUsedTokens !== null
        ? `<span class="dsh-quota-used-pill mono">${escHtml(t('weeklyQuotaCycleUsed'))} ${escHtml(AGY.i18n.fmtTokens(poolUsedTokens))}</span>`
        : '';
      const cycleHtml = isWeeklyMode && (cycleText || poolUsedHtml)
        ? `<div class="dsh-quota-cycle-row">${cycleText ? `<span class="dsh-quota-cycle mono">${escHtml(t('weeklyQuotaCyclePrefix'))} ${escHtml(cycleText)}</span>` : '<span></span>'}${poolUsedHtml}</div>`
        : '';
      const tipLines = [
        p.label,
        p.window5h ? `5h: ${p.window5h.remainingPct}% ${t('weeklyQuotaRemaining')}${p.window5h.resetAt ? ` (${fmtCycleStamp(p.window5h.resetAt)})` : ''}` : '',
        p.window7d ? `7d: ${p.window7d.remainingPct}% ${t('weeklyQuotaRemaining')}${p.window7d.resetAt ? ` (${fmtCycleStamp(p.window7d.resetAt)})` : ''}` : '',
        cycleText ? `${t('weeklyQuotaCyclePrefix')}: ${cycleText}` : '',
      ].filter(Boolean).join('\n');

      return `
        <div class="dsh-quota-card ${isWeeklyMode ? 'is-clickable' : ''} ${isActiveFilter ? 'active' : ''}"${clickAttr}${isWeeklyMode ? ' role="button" tabindex="0"' : ''} data-tip="${escHtml(tipLines)}">
          <div class="dsh-quota-card-top">
            <span class="dsh-quota-pool-title">
              <span class="dsh-quota-dot ${dotClass}"></span>
              <span>${escHtml(p.label)}</span>
              ${winBadge}
              ${filterTagHtml}
            </span>
            <span class="dsh-quota-pct mono">${escHtml(pctText)}</span>
          </div>
          <div class="dsh-quota-bar-track">
            <div class="dsh-quota-bar-fill" style="width:${barPct}%;background:${barColor}"></div>
          </div>
          <div class="dsh-quota-card-bot">
            <span class="dsh-quota-meta mono">${escHtml(resetText || '—')}</span>
            ${runwayHtml}
          </div>
          ${cycleHtml}
        </div>
      `;
    }).join('');

    const hasMultiCycleNote = isWeeklyMode && activePool === 'all' && Boolean(weeklyQuota?.hasDistinctResets);
    const multiCycleParts = [];
    if (hasMultiCycleNote) {
      const sourcePools = pools.length > 0 ? pools : (weeklyQuota?.pools || []);
      for (const p of sourcePools) {
        const cycle = formatPoolWeeklyCycle(p, weeklyQuota);
        if (cycle) multiCycleParts.push(`${p.label || p.pool}: ${cycle}`);
      }
    }
    const multiCycleHtml = hasMultiCycleNote
      ? `<div class="dsh-quota-note">${multiCycleParts.length > 0 ? `<span class="mono">${escHtml(multiCycleParts.join(' · '))}</span> · ` : ''}${escHtml(t('weeklyQuotaMultiCycleHint'))}</div>`
      : '';

    const fallbackHtml = hasFallbackWeekly
      ? `<div class="dsh-quota-note">${escHtml(t('weeklyQuotaFallbackHint'))}</div>`
      : '';

    return `
      <div class="dsh-quota-strip">
        ${controlsHtml}
        ${pools.length > 0 ? `<div class="dsh-quota-pools">${cardsHtml}</div>` : ''}
        ${multiCycleHtml}
        ${fallbackHtml}
      </div>
    `;
  }

  function buildProjectRankings(sessions) {
    const map = new Map();
    for (const s of sessions || []) {
      const name = s.workspaceName || 'Workspace';
      const prev = map.get(name) || { name, count: 0, tokens: 0, lastUsedMs: 0 };
      prev.count += 1;
      prev.tokens += (s.billableTokens || 0) + (s.subagentBillableTokens || 0);
      prev.lastUsedMs = Math.max(prev.lastUsedMs, s.lastMs || 0);
      map.set(name, prev);
    }
    return [...map.values()].sort((a, b) => b.tokens - a.tokens || b.count - a.count);
  }

  function renderDshRankCard({ icon, title, subtitle, items, activeKey, dataAttr, valueFmt, barColor }) {
    const { escHtml, t } = AGY.i18n;
    const list = items || [];
    const maxVal = Math.max(1, ...list.map(x => (x._barVal != null ? x._barVal : x.count) || 0));
    return `
      <div class="card">
        <div class="card-header">
          <span class="card-title">${icon} ${escHtml(title)}</span>
          <span class="card-subtitle mono">${escHtml(subtitle)}</span>
        </div>
        ${list.length === 0
          ? `<div class="empty-state" style="padding:18px 8px">${escHtml(t('noRecords'))}</div>`
          : `<div class="dsh-rank-list">
              ${list.slice(0, 12).map((it, idx) => {
                const v = (it._barVal != null ? it._barVal : it.count) || 0;
                const pct = Math.max(4, (v / maxVal) * 100);
                const col = barColor || RANK_DOT_COLORS[idx % RANK_DOT_COLORS.length];
                const isAct = activeKey && activeKey === it.name;
                return `
                  <div class="dsh-rank-item ${isAct ? 'active' : ''}" role="button" tabindex="0" data-${dataAttr}="${escHtml(it.name)}" title="${escHtml(it.name)}">
                    <div class="dsh-rank-top">
                      <span class="dsh-rank-label">
                        <span class="dsh-rank-dot" style="background:${col}"></span>
                        <span class="dsh-rank-name ${dataAttr === 'rproj' ? '' : 'mono'}">${escHtml(it.name)}</span>
                      </span>
                      <span class="dsh-rank-val mono">${valueFmt(it)}</span>
                    </div>
                    <div class="dsh-rank-track">
                      <div class="dsh-rank-bar" style="width:${pct.toFixed(1)}%;background:${col}"></div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>`
        }
      </div>
    `;
  }

  function fmtUpdateCheckedAt(ms) {
    const checkedAt = Number(ms) || 0;
    if (!checkedAt) return '';
    return new Date(checkedAt).toLocaleString([], {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  function buildUpdateSummary(update) {
    const { t } = AGY.i18n;
    const state = update || {};
    const info = state.info || {};
    const currentVersion = info.currentVersion || document.body.getAttribute('data-version') || '';
    const latestVersion = info.latestVersion || '';
    const checking = state.checking === true;
    const applying = state.applying === true;
    const hasUpdate = info.updateAvailable === true;
    const installable = info.installable !== false;
    const checkedText = fmtUpdateCheckedAt(info.checkedAt);
    const notice = state.notice || '';
    const errorText = state.error || info.error || '';

    let badgeClass = 'is-idle';
    let badgeText = t('updateUnknown');
    let chipLabel = '';

    if (checking) {
      badgeClass = 'is-busy';
      badgeText = t('updateChecking');
      chipLabel = t('updateChecking');
    } else if (applying) {
      badgeClass = 'is-busy';
      badgeText = t('updateApplying');
      chipLabel = t('updateApplying');
    } else if (errorText || info.status === 'error') {
      badgeClass = 'is-error';
      badgeText = t('updateError');
      chipLabel = t('updateError');
    } else if (hasUpdate) {
      badgeClass = installable ? 'is-update' : 'is-warn';
      badgeText = `${t('updateAvailable')} v${latestVersion}`;
      chipLabel = `${t('updateAvailable')} v${latestVersion}`;
    } else if (info.status === 'ahead') {
      badgeClass = 'is-latest';
      badgeText = t('updateAhead');
      chipLabel = t('updateAhead');
    } else if (info.status === 'up_to_date' || info.status === 'not_modified') {
      badgeClass = 'is-latest';
      badgeText = t('updateLatest');
      chipLabel = t('updateLatest');
    } else if (info.status === 'throttled') {
      badgeClass = 'is-idle';
      badgeText = t('updateThrottled');
    }

    const canApply = hasUpdate && installable && !checking && !applying;
    const actionable = hasUpdate || applying || Boolean(notice) || Boolean(errorText);

    return {
      currentVersion,
      latestVersion,
      checking,
      applying,
      hasUpdate,
      installable,
      checkedText,
      notice,
      errorText,
      badgeClass,
      badgeText,
      chipLabel,
      canApply,
      actionable,
      releaseUrl: info.releaseUrl || '',
    };
  }

  function renderVersionChip(update) {
    const { t, escHtml } = AGY.i18n;
    const s = buildUpdateSummary(update);
    const verText = s.currentVersion ? `v${s.currentVersion}` : '';
    if (!verText && !s.chipLabel) return '';
    const tipParts = [
      verText ? `${t('updateInstalled')} ${verText}` : '',
      s.checkedText ? `${t('updateLastCheck')} ${s.checkedText}` : t('updateNeverChecked'),
    ].filter(Boolean);
    return `
      <button class="dsh-chip dsh-chip-btn dsh-ver-chip ${s.badgeClass}" id="ins-update-chip" data-tip="${escHtml(tipParts.join('\n'))}">
        <span class="dsh-ver-dot ${s.badgeClass}"></span>
        ${verText ? `<span class="mono">${escHtml(verText)}</span>` : ''}
        ${s.chipLabel ? `<span class="dsh-ver-state">${escHtml(s.chipLabel)}</span>` : ''}
      </button>
    `;
  }

  function renderUpdateBanner(update) {
    const { t, escHtml } = AGY.i18n;
    const s = buildUpdateSummary(update);
    if (!s.actionable) return '';

    let toneClass = '';
    let detailText = '';
    if (s.applying) {
      toneClass = 'is-busy';
      detailText = t('updateApplyingHint');
    } else if (s.notice) {
      toneClass = 'is-ok';
      detailText = s.notice;
    } else if (s.errorText) {
      toneClass = 'is-error';
      detailText = s.errorText;
    } else if (s.hasUpdate && !s.installable) {
      toneClass = 'is-warn';
      detailText = t('updateNoAsset');
    } else if (s.hasUpdate) {
      toneClass = 'is-update';
      detailText = `v${s.currentVersion} → v${s.latestVersion}`;
    }

    return `
      <div class="ins-update-banner ${toneClass}" id="ins-update-banner">
        <div class="ins-update-banner-left">
          <span class="update-badge ${s.badgeClass}">${escHtml(s.badgeText)}</span>
          ${detailText ? `<span class="ins-update-banner-msg">${escHtml(detailText)}</span>` : ''}
        </div>
        <div class="ins-update-banner-actions">
          ${s.canApply ? `<button class="btn btn-sm btn-primary" id="ins-btn-apply-update">${escHtml(t('updateApply'))}</button>` : ''}
          ${s.errorText ? `<button class="btn btn-sm" id="ins-btn-retry-update" ${s.checking ? 'disabled' : ''}>${escHtml(s.checking ? t('updateChecking') : t('updateCheck'))}</button>` : ''}
          ${s.releaseUrl ? `<a class="update-link" href="${escHtml(s.releaseUrl)}" target="_blank" rel="noreferrer">${escHtml(t('updateReleaseNotes'))}</a>` : ''}
          <button class="btn btn-sm" id="ins-btn-update-settings">${escHtml(t('updateManage'))}</button>
        </div>
      </div>
    `;
  }

  function bindUpdateCard(container, callbacks) {
    container.querySelector('#ins-update-chip')?.addEventListener('click', () => {
      callbacks?.onOpenSettings?.();
    });
    container.querySelector('#ins-btn-apply-update')?.addEventListener('click', () => {
      callbacks?.onApplyUpdate?.();
    });
    container.querySelector('#ins-btn-retry-update')?.addEventListener('click', () => {
      callbacks?.onCheckUpdate?.();
    });
    container.querySelector('#ins-btn-update-settings')?.addEventListener('click', () => {
      callbacks?.onOpenSettings?.();
    });
  }

  function refreshUpdateCard(container, update, callbacks) {
    const chip = container.querySelector('#ins-update-chip');
    const nextChipHtml = renderVersionChip(update);
    if (chip && nextChipHtml) {
      const tmpChip = document.createElement('div');
      tmpChip.innerHTML = nextChipHtml;
      if (tmpChip.firstElementChild) chip.replaceWith(tmpChip.firstElementChild);
    }
    const slot = container.querySelector('#ins-update-banner-slot');
    if (slot) {
      slot.innerHTML = renderUpdateBanner(update);
    }
    bindUpdateCard(container, callbacks);
  }

  function renderInsights(container, data, filters, callbacks) {
    const { t, fmtTokens, fmtCompactCount, fmtCost, fmtPct, fmtDuration, fmtRelativeTime, escHtml, getLang } = AGY.i18n;
    if (!data) {
      container.innerHTML = `<div class="card"><div class="empty-state">${escHtml(t('loading'))}</div></div>`;
      return;
    }

    const kpi = data.kpi || {};
    const timing = data.timing || {};
    const comp = data.composition || {};
    const range = filters.range || data.range || '30d';
    const quotaPool = filters.quotaPool || data.quotaPool || 'all';
    const weeklyQuota = data.weeklyQuota || null;
    const hmMetric = filters.hmMetric || 'tokens';
    const hasActiveChips = Boolean(
      filters.day || filters.skill || filters.tool || filters.cmd || filters.workspace || filters.q ||
      (range === 'weekly_quota' && quotaPool && quotaPool !== 'all')
    );
    const isZh = getLang() === 'zh';

    const rawProjects = Array.isArray(data.rankings?.projects) && data.rankings.projects.length > 0
      ? data.rankings.projects
      : buildProjectRankings(data.sessions);
    const projects = rawProjects.map(p => Object.assign({}, p, { _barVal: p.tokens || p.count }));
    const skills = data.rankings?.skills || [];
    const tools = data.rankings?.tools || [];
    const cmds = data.rankings?.commands || [];

    const totalSkillLoads = skills.reduce((s, x) => s + (x.count || 0), 0);
    const totalToolCallsRank = tools.reduce((s, x) => s + (x.count || 0), 0);
    const totalCmdExecs = cmds.reduce((s, x) => s + (x.count || 0), 0);

    const speedLines = [
      timing.speedSource === 'streaming' ? t('speedTooltipStreaming') : t('speedTooltipEstimated'),
      timing.avgTtftMs > 0 ? `${t('avgTtftLabel')}: ${fmtDuration(timing.avgTtftMs)}` : '',
      timing.endToEndTokensPerSec > 0 ? `${t('endToEndSpeedLabel')}: ${timing.endToEndTokensPerSec} tok/s` : '',
    ].filter(Boolean);
    const speedTitle = speedLines.join('\n');

    const dateSpanLabel = computeRangeLabel(range, filters.day, weeklyQuota);
    const dateSpanTitleText = computeRangeTitle(range, weeklyQuota);
    const dateSpanTitle = dateSpanTitleText ? ` data-tip="${escHtml(dateSpanTitleText)}"` : '';
    const isWeeklyView = range === 'weekly_quota';
    const chartMeta = data.chartMeta || null;
    const chartTitleText = isWeeklyView ? t('chartWeeklyTitle') : t('chart7Title');
    let chartSubText = '';
    if (isWeeklyView) {
      if (weeklyQuota?.untouched || chartMeta?.untouched) {
        chartSubText = t('weeklyQuotaUntouched');
      } else if (chartMeta?.startDate && chartMeta?.endDate) {
        const poolPrefix = quotaPool === 'gemini'
          ? 'Gemini · '
          : quotaPool === 'premium'
            ? 'Claude / GPT · '
            : '';
        chartSubText = `${poolPrefix}${fmtShortDate(chartMeta.startDate)} → ${fmtShortDate(chartMeta.endDate)}`;
      }
    }

    let kpiPoolBreakdownText = '';
    if (isWeeklyView && quotaPool === 'all' && weeklyQuota?.source === 'official' && weeklyQuota?.poolUsage) {
      const poolList = Array.isArray(weeklyQuota.pools) ? weeklyQuota.pools : [];
      const parts = poolList
        .filter(p => p && weeklyQuota.poolUsage[p.pool])
        .map(p => `${p.label || p.pool} ${fmtTokens(weeklyQuota.poolUsage[p.pool].billableTokens || 0)}`);
      if (parts.length >= 2) {
        kpiPoolBreakdownText = parts.join(' + ');
      }
    }

    container.innerHTML = `
      <!-- DSH Insights Page Header -->
      <div class="dsh-ins-header">
        <div class="dsh-ins-title-group">
          <span class="dsh-page-title">${escHtml(t('navInsights'))}</span>
          <button class="dsh-chip dsh-chip-btn" id="ins-open-settings">${svgIcon('settings', { size: 12 })} ${escHtml(t('pluginSettings'))}</button>
          ${renderVersionChip(callbacks?.update || {})}
          <span class="dsh-chip mono dsh-cycle-chip"${dateSpanTitle}>${escHtml(dateSpanLabel)}</span>
          ${filters.day ? `<button class="dsh-chip dsh-chip-btn u-accent" id="ins-clear-day">${svgIcon('close', { size: 11 })} ${escHtml(filters.day)}</button>` : ''}
        </div>
        <div class="nav-tabs">
          ${[
            { key: 'today', label: t('rangeToday') },
            { key: 'weekly_quota', label: t('rangeWeeklyQuota') },
            { key: '7d', label: t('range7d') },
            { key: '30d', label: t('range30d') },
            { key: 'all', label: t('rangeAll') },
          ].map(r => `<button class="nav-tab ${range === r.key ? 'active' : ''}" data-irange="${r.key}">${escHtml(r.label)}</button>`).join('')}
        </div>
      </div>
      <div id="ins-update-banner-slot">${renderUpdateBanner(callbacks?.update || {})}</div>
      ${!filters.day ? renderQuotaOverviewStrip(data.quotaOverview || null, weeklyQuota, filters, range === 'weekly_quota', isZh) : ''}

      <!-- Row 1: 3-Column Bento (2x3 KPIs | 7-Day Usage | Activity Heatmap) -->
      <div class="dsh-ins-top">
        <div class="dsh-kpi-2x3">
          <div class="dsh-kpi-card">
            <div class="dsh-kpi-label">${escHtml(t('kpiAllSessions'))}</div>
            <div class="dsh-kpi-val">${kpi.sessionsCount || 0}</div>
            <div class="dsh-kpi-sub">${escHtml(t('dshSubTotal'))} ${data.totalSessionsAll || 0}${kpi.subagentsCount > 0 ? ` · +${kpi.subagentsCount} ${escHtml(t('dshSubAgents'))}` : ''}</div>
          </div>
          <div class="dsh-kpi-card"${kpi.subagentBillableTokens > 0 ? ` data-tip="${escHtml(t('dshSubAgentRollupTip').replace('{count}', String(kpi.subagentsCount || 0)).replace('{tokens}', fmtTokens(kpi.subagentBillableTokens)).replace('{cost}', fmtCost(kpi.subagentCost || 0)).replace('{totalTokens}', fmtTokens(kpi.billableTokens || 0)).replace('{totalCost}', fmtCost(kpi.cost || 0)))}"` : ''}>
            <div class="dsh-kpi-label">${escHtml(t('kpiBillable'))}</div>
            <div class="dsh-kpi-val">${escHtml(fmtTokens(kpi.billableTokens))}</div>
            <div class="dsh-kpi-sub">${escHtml(t('dshSubTurns'))} ${kpi.turnsCount || 0}${kpi.subagentsCount > 0 ? ` · +${escHtml(fmtTokens(kpi.subagentBillableTokens))} ${escHtml(t('dshSubAgents'))}` : ''}</div>
            ${kpiPoolBreakdownText ? `<div class="dsh-kpi-breakdown mono">${escHtml(kpiPoolBreakdownText)}</div>` : ''}
          </div>
          <div class="dsh-kpi-card">
            <div class="dsh-kpi-label">${escHtml(t('kpiCost'))}</div>
            <div class="dsh-kpi-val">${escHtml(fmtCost(kpi.cost))}</div>
            <div class="dsh-kpi-sub">${escHtml(t('dshSubReqs'))} ${escHtml(fmtCompactCount(kpi.requestsCount || 0))}</div>
          </div>
          <div class="dsh-kpi-card">
            <div class="dsh-kpi-label">${escHtml(t('kpiCache'))}</div>
            <div class="dsh-kpi-val">${escHtml(fmtPct(kpi.cacheHitRate, 2))}</div>
            <div class="dsh-kpi-sub">${isZh ? `含 ${kpi.sessionsCount || 0} 个会话` : `${kpi.sessionsCount || 0} sessions`}</div>
          </div>
          <div class="dsh-kpi-card">
            <div class="dsh-kpi-label">${escHtml(t('kpiTools'))}</div>
            <div class="dsh-kpi-val">${escHtml(fmtCompactCount(kpi.toolCallsCount || 0))}</div>
            <div class="dsh-kpi-sub">${escHtml(t('dshSubToolExec'))} ${escHtml(fmtDuration(kpi.toolDurationMs || timing.toolMs || 0))}</div>
          </div>
          <div class="dsh-kpi-card">
            <div class="dsh-kpi-label">${escHtml(t('kpiDuration'))}</div>
            <div class="dsh-kpi-val">${escHtml(fmtDuration(kpi.activeDurationMs || timing.totalActiveMs || 0))}</div>
            <div class="dsh-kpi-sub">${escHtml(t('dshSubReqs'))} ${escHtml(fmtCompactCount(kpi.requestsCount || 0))}</div>
          </div>
        </div>

        <!-- 7-Day Usage Bar Chart -->
        <div class="card u-between">
          <div class="card-header">
            <span class="card-title">${svgIcon('chart-bar', { size: 14 })} ${escHtml(chartTitleText)}</span>
            ${chartSubText ? `<span class="card-subtitle mono">${escHtml(chartSubText)}</span>` : ''}
          </div>
          <div class="chart-wrap" id="ins-chart7"></div>
          <div class="legend-row u-center u-fs11">
            <span class="legend-item"><span class="legend-swatch" style="background:var(--bar-token)"></span>Token</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--bar-cost)"></span>${escHtml(t('kpiCost'))} (${escHtml(t('chart7Sub'))})</span>
          </div>
        </div>

        <!-- 8-Week Activity Heatmap -->
        <div class="card u-between">
          <div class="card-header">
            <span class="card-title">${svgIcon('pie', { size: 14 })} ${escHtml(t('heatmapTitle'))}</span>
            <div class="filter-bar" style="gap:5px">
              <span class="card-subtitle">${escHtml(isWeeklyView ? t('heatmapWeeklySub') : t('heatmapSub'))}</span>
              <div class="nav-tabs">
                <button class="nav-tab ${hmMetric === 'sessions' ? 'active' : ''}" data-hm-metric="sessions" style="padding:2px 8px;font-size:11px">${escHtml(t('hmModeSessions'))}</button>
                <button class="nav-tab ${hmMetric === 'tokens' ? 'active' : ''}" data-hm-metric="tokens" style="padding:2px 8px;font-size:11px">${escHtml(t('hmModeTokens'))}</button>
              </div>
            </div>
          </div>
          <div class="chart-wrap" id="ins-heatmap"></div>
          <div class="dsh-hm-legend">
            <span>${escHtml(t('hmLess'))}</span>
            <span class="dsh-hm-swatch" style="background:var(--heat-0)"></span>
            <span class="dsh-hm-swatch" style="background:var(--heat-1)"></span>
            <span class="dsh-hm-swatch" style="background:var(--heat-2)"></span>
            <span class="dsh-hm-swatch" style="background:var(--heat-3)"></span>
            <span class="dsh-hm-swatch" style="background:var(--heat-4)"></span>
            <span>${escHtml(t('hmMore'))}</span>
          </div>
        </div>
      </div>

      <!-- Row 2: 2-Column Donut Analytics (Token Stats | Timing Stats) -->
      <div class="dsh-donut-row">
        <div class="card">
          <div class="card-header">
            <span class="card-title">${svgIcon('layers', { size: 14 })} ${escHtml(t('compDonutTitle'))}</span>
            <span class="card-subtitle mono">${escHtml(t('cacheHit'))} ${escHtml(fmtPct(kpi.cacheHitRate, 2))}</span>
          </div>
          <div id="ins-token-donut"></div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-title">${svgIcon('clock', { size: 14 })} ${escHtml(t('timingStatsTitle'))}</span>
            <span class="card-subtitle">${escHtml(t('sessionCumulative'))}</span>
            <span class="card-subtitle mono u-help" role="button" tabindex="0" data-tip="${escHtml(speedTitle)}" data-popover="ins-speed" data-popover-title="${escHtml(t('outputSpeed'))}" data-popover-body="${escHtml(speedTitle)}" aria-expanded="false">${escHtml(t('outputSpeed'))} ${timing.outputTokensPerSec || 0} tok/s</span>
          </div>
          <div id="ins-timing-donut"></div>
        </div>
      </div>

      <!-- Row 3: 4-Column Distribution Row (Projects | Skills | Tools | Commands) -->
      <div class="dsh-rank-4">
        ${renderDshRankCard({
          icon: svgIcon('copy', { size: 14 }),
          title: t('rankProjects'),
          subtitle: isZh ? `${projects.length} 个项目 · ${fmtTokens(kpi.billableTokens)}` : `${projects.length} projects · ${fmtTokens(kpi.billableTokens)}`,
          items: projects,
          activeKey: filters.workspace,
          dataAttr: 'rproj',
          valueFmt: (it) => `×${it.count} · ${escHtml(fmtTokens(it.tokens))}`,
        })}
        ${renderDshRankCard({
          icon: svgIcon('sparkles', { size: 14 }),
          title: t('rankSkills'),
          subtitle: isZh ? `${skills.length} 个技能 · ${fmtCompactCount(totalSkillLoads)} 次加载` : `${skills.length} skills · ${fmtCompactCount(totalSkillLoads)}`,
          items: skills,
          activeKey: filters.skill,
          dataAttr: 'rskill',
          barColor: 'var(--rank-skills)',
          valueFmt: (it) => `×${escHtml(fmtCompactCount(it.count))}`,
        })}
        ${renderDshRankCard({
          icon: svgIcon('code', { size: 14 }),
          title: t('rankTools'),
          subtitle: isZh ? `${tools.length} 个工具 · ${fmtCompactCount(totalToolCallsRank)} 次调用` : `${tools.length} tools · ${fmtCompactCount(totalToolCallsRank)}`,
          items: tools,
          activeKey: filters.tool,
          dataAttr: 'rtool',
          barColor: 'var(--rank-tools)',
          valueFmt: (it) => `×${escHtml(fmtCompactCount(it.count))}`,
        })}
        ${renderDshRankCard({
          icon: svgIcon('terminal', { size: 14 }),
          title: t('rankCommands'),
          subtitle: isZh ? `${cmds.length} 个程序 · ${fmtCompactCount(totalCmdExecs)} 次执行` : `${cmds.length} cmds · ${fmtCompactCount(totalCmdExecs)}`,
          items: cmds,
          activeKey: filters.cmd,
          dataAttr: 'rcmd',
          barColor: 'var(--rank-cmds)',
          valueFmt: (it) => `×${escHtml(fmtCompactCount(it.count))}${it.failed ? ` · <span class="u-danger">${it.failed}!</span>` : ''}`,
        })}
      </div>

      <!-- Row 4: Filterable Sessions Card -->
      <div class="card">
        <div class="card-header">
          <div class="filter-bar">
            <span class="card-title">${escHtml(t('sessionsTitle'))} <span class="pill mono">${(data.sessions || []).length}</span></span>
            ${range === 'weekly_quota' && quotaPool && quotaPool !== 'all' ? `<span class="pill pill-accent">${escHtml(quotaPool === 'gemini' ? 'Gemini' : 'Claude / GPT')}</span>` : ''}
            ${filters.workspace ? `<span class="pill pill-accent">${escHtml(filters.workspace)}</span>` : ''}
            ${filters.skill ? `<span class="pill pill-accent">Skill: ${escHtml(filters.skill)}</span>` : ''}
            ${filters.tool ? `<span class="pill pill-accent">Tool: ${escHtml(filters.tool)}</span>` : ''}
            ${filters.cmd ? `<span class="pill pill-accent">Cmd: ${escHtml(filters.cmd)}</span>` : ''}
            ${hasActiveChips ? `<button class="btn btn-sm" id="ins-clear">${escHtml(t('clearFilters'))}</button>` : ''}
          </div>
          <div class="filter-bar">
            <select class="select" id="ins-ws">
              <option value="">${escHtml(t('allWorkspaces'))}</option>
              ${(data.workspaces || []).map(w => `<option value="${escHtml(w)}" ${filters.workspace === w ? 'selected' : ''}>${escHtml(w)}</option>`).join('')}
            </select>
            <input class="input" id="ins-q" type="search" style="min-width:170px" placeholder="${escHtml(t('searchSessions'))}" value="${escHtml(filters.q || '')}"/>
            <select class="select" id="ins-sort">
              <option value="recent" ${filters.sort === 'recent' ? 'selected' : ''}>${escHtml(t('sortRecent'))}</option>
              <option value="tokens" ${filters.sort === 'tokens' ? 'selected' : ''}>${escHtml(t('sortTokens'))}</option>
              <option value="context" ${filters.sort === 'context' ? 'selected' : ''}>${escHtml(t('sortContext'))}</option>
              <option value="cost" ${filters.sort === 'cost' ? 'selected' : ''}>${escHtml(t('sortCost'))}</option>
            </select>
          </div>
        </div>
        ${(data.sessions || []).length === 0
          ? `<div class="empty-state">${escHtml(t('noSessions'))}</div>`
          : `<div class="grid-sessions">
              ${data.sessions.map(s => {
                const hasSubs = (s.subagentsCount || 0) > 0;
                const displayTokens = hasSubs
                  ? (s.familyBillableTokens ?? ((s.billableTokens || 0) + (s.subagentBillableTokens || 0)))
                  : (s.billableTokens || 0);
                const displayCost = hasSubs
                  ? (s.familyCost ?? ((s.cost || 0) + (s.subagentCost || 0)))
                  : (s.cost || 0);
                const familyTip = hasSubs
                  ? t('dshSubAgentSessionTip')
                    .replace('{selfTokens}', fmtTokens(s.billableTokens || 0))
                    .replace('{selfCost}', fmtCost(s.cost || 0))
                    .replace('{count}', String(s.subagentsCount))
                    .replace('{tokens}', fmtTokens(s.subagentBillableTokens || 0))
                    .replace('{cost}', fmtCost(s.subagentCost || 0))
                    .replace('{totalTokens}', fmtTokens(displayTokens))
                    .replace('{totalCost}', fmtCost(displayCost))
                  : '';
                return `
                <div class="session-card" role="button" tabindex="0" data-open-session="${escHtml(s.id)}">
                  <div class="session-card-title" title="${escHtml(s.title)}">${escHtml(s.title)}</div>
                  <div class="session-card-meta">
                    <span class="pill">${escHtml(s.workspaceName)}</span>
                    <span class="mono">${escHtml(fmtRelativeTime(s.lastMs))}</span>
                  </div>
                  ${AGY.charts.renderCompositionBarHtml(s.latestComposition, { mini: true })}
                  <div class="session-card-meta mono"${familyTip ? ` data-tip="${escHtml(familyTip)}"` : ''}>
                    <span>${escHtml(fmtTokens(displayTokens))} tok</span>
                    <span>${escHtml(fmtPct(s.cacheHitRate, 0))} cache</span>
                    <span class="u-good">${escHtml(fmtCost(displayCost))}</span>
                    <span>${s.turnsCount}T</span>
                  </div>
                  ${hasSubs ? `<div class="session-card-subline mono" data-tip="${escHtml(familyTip)}">${escHtml(t('dshSubAgentSelf'))} ${escHtml(fmtTokens(s.billableTokens || 0))} + ${s.subagentsCount} ${escHtml(t('dshSubAgents'))} ${escHtml(fmtTokens(s.subagentBillableTokens || 0))}</div>` : ''}
                  <div class="session-card-meta">
                    <span class="card-subtitle mono">${escHtml(s.latestModelLabel)}</span>
                    ${(() => {
                      const obs = s.observation || null;
                      const src = obs?.tokenSource || s.tokenSource || 'estimated';
                      const reason = obs?.tokenSourceReason || s.tokenSourceReason || '';
                      const used = obs ? obs.usedTokens : s.latestPromptTokens;
                      const pct = obs ? Number(obs.usagePct || 0) : Number(s.windowUsagePct || 0);
                      const srcLabel = src === 'unavailable'
                        ? t('sourceUnavailable')
                        : src === 'measured'
                          ? t('sourceMeasured')
                          : (reason === 'post_compaction_estimate' ? t('sourcePostCompactEstimated') : t('sourceEstimated'));
                      const tip = src === 'unavailable'
                        ? t('sourceTipUnavailable')
                        : src === 'measured'
                          ? (reason === 'official_usage' ? t('sourceTipMeasuredUsage') : t('sourceTipMeasuredBreakdown'))
                          : (reason === 'post_compaction_estimate' ? t('sourceTipPostCompact') : t('sourceTipEstimated'));
                      const pillCls = src === 'measured' ? 'is-measured' : src === 'unavailable' ? 'is-unavailable' : 'is-estimated';
                      const text = src === 'unavailable'
                        ? srcLabel
                        : `${pct.toFixed(1)}% · ${fmtTokens(used)} · ${srcLabel}`;
                      return `<span class="pill mono obs-source-badge ${pillCls} u-fs10" data-tip="${escHtml(tip)}">${escHtml(text)}</span>`;
                    })()}
                  </div>
                </div>
              `;
              }).join('')}
            </div>`
        }
      </div>
    `;

    // Render charts
    const c7Host = container.querySelector('#ins-chart7');
    if (c7Host) AGY.charts.renderSevenDayChart(c7Host, data.chart7Days || []);

    const hmHost = container.querySelector('#ins-heatmap');
    if (hmHost) {
      AGY.charts.renderHeatmap56(hmHost, data.heatmap56 || [], filters.day || '', (day) => {
        callbacks?.onFilterChange?.({ day });
      }, hmMetric, { weeklyMode: isWeeklyView });
    }

    const tokenDonutHost = container.querySelector('#ins-token-donut');
    if (tokenDonutHost) {
      const tokenItems = [
        { label: t('catSystemBase'), color: 'var(--cat-system)', value: comp.systemBase || 0, sub: `≈${fmtTokens(comp.systemBase || 0)}` },
      { label: t('catToolDefs'), color: 'var(--cat-tool-def)', value: comp.toolDefs || 0, sub: `≈${fmtTokens(comp.toolDefs || 0)}` },
        { label: t('catTools'), color: 'var(--cat-tools)', value: comp.tools || 0, sub: `≈${fmtTokens(comp.tools || 0)}` },
        { label: t('catUser'), color: 'var(--cat-user)', value: comp.user || 0, sub: `≈${fmtTokens(comp.user || 0)}` },
        { label: t('catInjected'), color: 'var(--cat-injected)', value: comp.injected || 0, sub: `≈${fmtTokens(comp.injected || 0)}` },
        { label: t('catSkills'), color: 'var(--cat-skills)', value: comp.skills || 0, sub: `≈${fmtTokens(comp.skills || 0)}` },
        { label: t('catThinking'), color: 'var(--cat-thinking)', value: comp.thinking || 0, sub: `≈${fmtTokens(comp.thinking || 0)}` },
        { label: t('catAssistant'), color: 'var(--cat-assistant)', value: comp.assistant || 0, sub: `≈${fmtTokens(comp.assistant || 0)}` },
        { label: t('catMedia'), color: 'var(--cat-media)', value: comp.media || 0, sub: `≈${fmtTokens(comp.media || 0)}` },
        { label: t('catOther'), color: 'var(--cat-other)', value: comp.other || 0, sub: `≈${fmtTokens(comp.other || 0)}` },
      ];
      AGY.charts.renderDshDonut(tokenDonutHost, {
        centerValue: fmtTokens(kpi.billableTokens || 0),
        centerLabel: t('totalUsage'),
        items: tokenItems,
      });
    }

    const timingDonutHost = container.querySelector('#ins-timing-donut');
    if (timingDonutHost) {
      const reqCount = fmtCompactCount(kpi.requestsCount || 0);
      const toolCount = fmtCompactCount(kpi.toolCallsCount || 0);
      const timesSuffix = isZh ? '次' : ' calls';
      const timingItems = [
        { label: t('modelTime'), color: 'var(--time-model)', value: timing.modelMs || 0, sub: `${fmtDuration(timing.modelMs || 0)} · ${reqCount}${timesSuffix}` },
        { label: t('toolTime'), color: 'var(--time-tool)', value: timing.toolMs || 0, sub: `${fmtDuration(timing.toolMs || 0)} · ${toolCount}${timesSuffix}` },
        { label: t('overheadTime'), color: 'var(--time-overhead)', value: timing.overheadMs || 0, sub: fmtDuration(timing.overheadMs || 0) },
      ];
      AGY.charts.renderDshDonut(timingDonutHost, {
        centerValue: fmtDuration(timing.totalActiveMs || kpi.activeDurationMs || 0),
        centerLabel: t('activeDuration'),
        items: timingItems,
      });
    }

    // Event bindings (delegated on container + per-card prefetch for session cards)
    bindUpdateCard(container, callbacks);

    let prefetchTimer = null;
    const clearPrefetchTimer = () => {
      if (prefetchTimer) {
        clearTimeout(prefetchTimer);
        prefetchTimer = null;
      }
    };

    container.onclick = (ev) => {
      const target = ev && ev.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('#ins-open-settings, #ins-open-billing-settings')) {
        callbacks?.onOpenSettings?.();
        return;
      }
      if (target.closest('#ins-clear-day')) {
        callbacks?.onFilterChange?.({ day: '' });
        return;
      }
      if (target.closest('#ins-clear')) {
        callbacks?.onFilterChange?.({ day: '', skill: '', tool: '', cmd: '', workspace: '', q: '', quotaPool: 'all' });
        return;
      }
      const irBtn = target.closest('[data-irange]');
      if (irBtn) {
        callbacks?.onRangeChange?.(irBtn.getAttribute('data-irange'));
        return;
      }
      const qpBtn = target.closest('[data-qpool]');
      if (qpBtn) {
        const targetPool = qpBtn.getAttribute('data-qpool') || 'all';
        const nextPool = targetPool !== 'all' && filters.quotaPool === targetPool ? 'all' : targetPool;
        callbacks?.onFilterChange?.({ quotaPool: nextPool, day: '' });
        return;
      }
      const qwBtn = target.closest('[data-qwin]');
      if (qwBtn) {
        callbacks?.onQuotaPrefChange?.({ quotaWindow: qwBtn.getAttribute('data-qwin') || 'tightest' });
        return;
      }
      const qdBtn = target.closest('[data-qdir]');
      if (qdBtn) {
        callbacks?.onQuotaPrefChange?.({ quotaDirection: qdBtn.getAttribute('data-qdir') || 'remaining' });
        return;
      }
      const hmBtn = target.closest('[data-hm-metric]');
      if (hmBtn) {
        callbacks?.onLocalFilterChange?.({ hmMetric: hmBtn.getAttribute('data-hm-metric') });
        return;
      }
      const rproj = target.closest('[data-rproj]');
      if (rproj) {
        const v = rproj.getAttribute('data-rproj');
        callbacks?.onFilterChange?.({ workspace: filters.workspace === v ? '' : v });
        return;
      }
      const rskill = target.closest('[data-rskill]');
      if (rskill) {
        const v = rskill.getAttribute('data-rskill');
        callbacks?.onFilterChange?.({ skill: filters.skill === v ? '' : v });
        return;
      }
      const rtool = target.closest('[data-rtool]');
      if (rtool) {
        const v = rtool.getAttribute('data-rtool');
        callbacks?.onFilterChange?.({ tool: filters.tool === v ? '' : v });
        return;
      }
      const rcmd = target.closest('[data-rcmd]');
      if (rcmd) {
        const v = rcmd.getAttribute('data-rcmd');
        callbacks?.onFilterChange?.({ cmd: filters.cmd === v ? '' : v });
      }
    };

    container.onchange = (ev) => {
      const target = ev && ev.target;
      if (!target) return;
      if (target.id === 'ins-ws') callbacks?.onFilterChange?.({ workspace: target.value });
      else if (target.id === 'ins-sort') callbacks?.onFilterChange?.({ sort: target.value });
    };

    container.querySelectorAll('[data-open-session]').forEach(card => {
      const convId = card.getAttribute('data-open-session');
      card.addEventListener('pointerenter', () => {
        clearPrefetchTimer();
        if (!convId || !callbacks?.onPrefetchSession) return;
        prefetchTimer = setTimeout(() => {
          prefetchTimer = null;
          callbacks.onPrefetchSession(convId);
        }, 120);
      });
      card.addEventListener('pointerleave', () => {
        clearPrefetchTimer();
      });
      card.addEventListener('click', () => {
        clearPrefetchTimer();
        callbacks?.onOpenSession?.(convId);
      });
    });

    const qInput = container.querySelector('#ins-q');
    if (qInput) {
      let timer = null;
      let composing = false;
      const scheduleFilter = () => {
        clearTimeout(timer);
        timer = setTimeout(() => callbacks?.onFilterChange?.({ q: qInput.value }), 180);
      };
      qInput.addEventListener('compositionstart', () => { composing = true; });
      qInput.addEventListener('compositionend', () => {
        composing = false;
        scheduleFilter();
      });
      qInput.addEventListener('input', () => {
        if (composing) return;
        scheduleFilter();
      });
    }
  }

  AGY.views = AGY.views || {};
  AGY.views.insights = { render: renderInsights, refreshUpdateCard };
})(window);
