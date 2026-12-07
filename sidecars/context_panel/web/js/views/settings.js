(function (global) {
  const AGY = (global.AGY_CTX = global.AGY_CTX || {});

  const THEME_OPTIONS = [
    { mode: 'auto', shortKey: 'themeAuto', fullKey: 'themeAutoFull' },
    { mode: 'dark', shortKey: 'themeDark', fullKey: 'themeDarkFull' },
    { mode: 'light', shortKey: 'themeLight', fullKey: 'themeLightFull' },
    { mode: 'hc', shortKey: 'themeHc', fullKey: 'themeHcFull' },
  ];

  function renderThemeIconSvg(mode) {
    if (mode === 'dark') {
      return '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 9.8A5.4 5.4 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7Z"/></svg>';
    }
    if (mode === 'light') {
      return '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2.8"/><path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"/></svg>';
    }
    if (mode === 'hc') {
      return '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M8 2.4a5.6 5.6 0 0 1 0 11.2V2.4Z" fill="currentColor" stroke="none"/></svg>';
    }
    return '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.6" width="12" height="8.4" rx="1.6"/><path d="M5.5 13.4h5M8 11v2.4"/></svg>';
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

  function renderUpdateSection(update) {
    const { t, escHtml } = AGY.i18n;
    const state = update || {};
    const info = state.info || {};
    const currentVersion = info.currentVersion || document.body.getAttribute('data-version') || '';
    const checking = state.checking === true;
    const applying = state.applying === true;
    const hasUpdate = info.updateAvailable === true;
    const installable = info.installable !== false;
    const checkedText = fmtUpdateCheckedAt(info.checkedAt);
    const autoCheck = info.autoCheckUpdates !== false;
    const proxy = info.updateProxy || '';

    let badgeClass = 'is-idle';
    let badgeText = t('updateUnknown');
    if (checking) {
      badgeClass = 'is-busy';
      badgeText = t('updateChecking');
    } else if (applying) {
      badgeClass = 'is-busy';
      badgeText = t('updateApplying');
    } else if (state.error || info.status === 'error') {
      badgeClass = 'is-error';
      badgeText = t('updateError');
    } else if (hasUpdate) {
      badgeClass = installable ? 'is-update' : 'is-warn';
      badgeText = `${t('updateAvailable')} v${escHtml(info.latestVersion || '')}`;
    } else if (info.status === 'ahead') {
      badgeClass = 'is-latest';
      badgeText = t('updateAhead');
    } else if (info.status === 'up_to_date' || info.status === 'not_modified') {
      badgeClass = 'is-latest';
      badgeText = t('updateLatest');
    } else if (info.status === 'throttled') {
      badgeClass = 'is-idle';
      badgeText = t('updateThrottled');
    }

    const notice = state.notice || '';
    const errorText = state.error || info.error || '';
    const canApply = hasUpdate && installable && !checking && !applying;
    const checkDisabled = checking || applying;

    return `
      <div class="update-card" id="settings-update-card">
        <div class="update-card-head">
          <span class="update-card-title"><span class="update-card-icon">⟳</span>${escHtml(t('updateTitle'))}</span>
          <span class="update-badge ${badgeClass}">${badgeText}</span>
        </div>
        <div class="update-meta-row">
          <span class="update-installed">${escHtml(t('updateInstalled'))} <span class="mono">v${escHtml(currentVersion)}</span></span>
          <span class="update-meta">· ${checkedText ? `${escHtml(t('updateLastCheck'))} ${escHtml(checkedText)}` : escHtml(t('updateNeverChecked'))}</span>
        </div>
        <div class="update-actions">
          <button class="btn btn-sm" id="settings-btn-check-update" ${checkDisabled ? 'disabled' : ''}>${escHtml(checking ? t('updateChecking') : t('updateCheck'))}</button>
          ${canApply ? `<button class="btn btn-sm btn-primary" id="settings-btn-apply-update">${escHtml(t('updateApply'))}</button>` : ''}
          ${info.releaseUrl ? `<a class="update-link" href="${escHtml(info.releaseUrl)}" target="_blank" rel="noreferrer">${escHtml(t('updateReleaseNotes'))}</a>` : ''}
        </div>
        ${hasUpdate && !installable ? `<div class="update-note is-warn">${escHtml(t('updateNoAsset'))}</div>` : ''}
        ${errorText ? `<div class="update-note is-error">${escHtml(errorText)}</div>` : ''}
        ${notice ? `<div class="update-note is-ok">${escHtml(notice)}</div>` : ''}
        ${applying ? `<div class="update-note">${escHtml(t('updateApplyingHint'))}</div>` : ''}
        <div class="update-divider"></div>
        <label class="update-toggle">
          <input type="checkbox" id="settings-update-auto-check" ${autoCheck ? 'checked' : ''}>
          <span class="update-toggle-track"></span>
          <span>${escHtml(t('updateAutoCheck'))}</span>
        </label>
        <div class="update-proxy-row">
          <label for="settings-update-proxy">${escHtml(t('updateProxy'))}</label>
          <input class="input update-input" id="settings-update-proxy" type="text" spellcheck="false"
            placeholder="${escHtml(t('updateProxyPlaceholder'))}" value="${escHtml(proxy)}">
        </div>
      </div>
    `;
  }

  function renderNativeHudSection(prefs, nativeHud) {
    const { t, escHtml } = AGY.i18n;
    const p = prefs || {};
    const state = nativeHud || {};
    const info = state.info || {};
    const enabled = p.nativeHudEnabled === true;
    const status = typeof info.status === 'string' && info.status
      ? info.status
      : (enabled ? 'connecting' : 'disabled');
    const reconnecting = state.reconnecting === true;
    const copied = state.copied === true;

    let badgeClass = 'is-idle';
    let badgeText = t('hudStatusDisabled');
    if (reconnecting) {
      badgeClass = 'is-busy';
      badgeText = t('hudReconnecting');
    } else if (status === 'connected') {
      badgeClass = 'is-latest';
      badgeText = t('hudStatusConnected');
    } else if (status === 'port_missing') {
      badgeClass = 'is-warn';
      badgeText = t('hudStatusPortMissing');
    } else if (status === 'connecting') {
      badgeClass = 'is-busy';
      badgeText = t('hudStatusConnecting');
    } else if (status === 'error' || state.error) {
      badgeClass = 'is-error';
      badgeText = t('hudStatusError');
    }

    const showDiag = enabled || status !== 'disabled';
    const cmdText = info.manualLaunchCmd || '';
    const errorText = state.error || info.lastError || '';
    const connectedDetail = t('hudConnectedDetail')
      .replace('{count}', String(info.attachedCount || 0))
      .replace('{port}', String(info.port || '-'));

    let diagHtml = '';
    if (showDiag) {
      if (status === 'connected') {
        diagHtml = `
          <div class="hud-diag">
            <div class="update-note is-ok">${escHtml(connectedDetail)}</div>
            <div class="hud-actions">
              <button type="button" class="btn btn-sm" id="settings-btn-reconnect-hud" ${reconnecting ? 'disabled' : ''}>${escHtml(reconnecting ? t('hudReconnecting') : t('hudReconnect'))}</button>
            </div>
          </div>
        `;
      } else if (status === 'port_missing' || status === 'error' || errorText) {
        diagHtml = `
          <div class="hud-diag">
            <div class="update-note ${status === 'error' || errorText ? 'is-error' : 'is-warn'}">${escHtml(errorText || t('hudPortMissingDesc'))}</div>
            ${cmdText ? `
              <div class="hud-cmd-label">${escHtml(t('hudLaunchCmdLabel'))}</div>
              <div class="hud-cmd-box"><code class="hud-cmd-code mono">${escHtml(cmdText)}</code></div>
            ` : ''}
            <div class="hud-actions">
              ${cmdText ? `<button type="button" class="btn btn-sm" id="settings-btn-copy-hud-cmd" data-cmd="${escHtml(cmdText)}">${escHtml(copied ? t('copied') : t('hudCopyCmd'))}</button>` : ''}
              <button type="button" class="btn btn-sm" id="settings-btn-reconnect-hud" ${reconnecting ? 'disabled' : ''}>${escHtml(reconnecting ? t('hudReconnecting') : t('hudReconnect'))}</button>
            </div>
          </div>
        `;
      } else {
        diagHtml = `
          <div class="hud-diag">
            <div class="hud-actions">
              <button type="button" class="btn btn-sm" id="settings-btn-reconnect-hud" ${reconnecting ? 'disabled' : ''}>${escHtml(reconnecting ? t('hudReconnecting') : t('hudReconnect'))}</button>
            </div>
          </div>
        `;
      }
    }

    return `
      <div class="hud-card" id="settings-hud-card">
        <div class="update-card-head">
          <span class="update-card-title">
            <span class="update-card-icon">◎</span>
            ${escHtml(t('hudTitle'))}
            <span class="hud-beta-tag">${escHtml(t('hudBeta'))}</span>
          </span>
          <span class="update-badge ${badgeClass}" id="settings-hud-status-badge">${escHtml(badgeText)}</span>
        </div>
        <label class="update-toggle">
          <input type="checkbox" id="settings-hud-enabled" ${enabled ? 'checked' : ''}>
          <span class="update-toggle-track"></span>
          <span>${escHtml(t('hudEnableLabel'))}</span>
        </label>
        <div class="hud-sub-grid">
          <label class="hud-sub-item">
            <input type="checkbox" id="settings-hud-show-context" data-hud-item="nativeHudShowContext" ${p.nativeHudShowContext !== false ? 'checked' : ''}>
            <span>${escHtml(t('hudShowContext'))}</span>
          </label>
          <label class="hud-sub-item">
            <input type="checkbox" id="settings-hud-show-quota" data-hud-item="nativeHudShowQuota" ${p.nativeHudShowQuota !== false ? 'checked' : ''}>
            <span>${escHtml(t('hudShowQuota'))}</span>
          </label>
          <label class="hud-sub-item">
            <input type="checkbox" id="settings-hud-show-speed" data-hud-item="nativeHudShowSpeed" ${p.nativeHudShowSpeed !== false ? 'checked' : ''}>
            <span>${escHtml(t('hudShowSpeed'))}</span>
          </label>
          <label class="hud-sub-item">
            <input type="checkbox" id="settings-hud-show-git" data-hud-item="nativeHudShowGit" ${p.nativeHudShowGit !== false ? 'checked' : ''}>
            <span>${escHtml(t('hudShowGit'))}</span>
          </label>
        </div>
        ${diagHtml}
        <div class="hud-safe-hint">${escHtml(t('hudSafeHint'))}</div>
      </div>
    `;
  }
  function renderSettingsDrawer(container, prefs, isOpen, callbacks) {
    const { t, escHtml } = AGY.i18n;
    container.className = `drawer-backdrop ${isOpen ? 'open' : ''}`;
    if (!isOpen) {
      container.innerHTML = '';
      return;
    }

    const currentThemeMode = (prefs && ['auto', 'dark', 'light', 'hc'].includes(prefs.themeMode))
      ? prefs.themeMode
      : 'auto';
    const resolvedTheme = AGY.bridge && typeof AGY.bridge.getResolvedTheme === 'function'
      ? AGY.bridge.getResolvedTheme()
      : (document.body.getAttribute('data-theme') || 'dark');
    const resolvedLabelKey = resolvedTheme === 'light'
      ? 'themeLightFull'
      : resolvedTheme === 'hc'
        ? 'themeHcFull'
        : 'themeDarkFull';
    const resolvedHint = currentThemeMode === 'auto'
      ? t('themeResolvedHint').replace('{theme}', t(resolvedLabelKey))
      : '';

    const themeButtonsHtml = THEME_OPTIONS.map((opt) => {
      const active = currentThemeMode === opt.mode;
      const fullLabel = t(opt.fullKey);
      return `<button type="button" class="theme-seg-btn ${active ? 'active' : ''}" data-theme-option="${opt.mode}" role="radio" aria-checked="${active ? 'true' : 'false'}" title="${escHtml(fullLabel)}">${renderThemeIconSvg(opt.mode)}<span>${escHtml(t(opt.shortKey))}</span></button>`;
    }).join('');

    container.innerHTML = `
      <div class="drawer-panel" id="settings-drawer-panel">
        <div class="card-header">
          <span class="card-title">${escHtml(t('settingsTitle'))}</span>
          <button class="btn btn-sm" id="pref-close">${escHtml(t('close'))}</button>
        </div>

        ${renderUpdateSection(callbacks?.update || {})}

        ${renderNativeHudSection(prefs, callbacks?.nativeHud || {})}

        <div class="setting-row">
          <span>${escHtml(t('prefLang'))}</span>
          <select class="select" data-pref="lang">
            <option value="zh" ${prefs.lang === 'zh' ? 'selected' : ''}>简体中文</option>
            <option value="en" ${prefs.lang === 'en' ? 'selected' : ''}>English</option>
          </select>
        </div>

        <div class="setting-row setting-row-theme">
          <div class="setting-row-head">
            <span>${escHtml(t('prefTheme'))}</span>
            ${resolvedHint ? `<span class="setting-row-hint">${escHtml(resolvedHint)}</span>` : ''}
          </div>
          <div class="theme-seg-group" role="radiogroup" aria-label="${escHtml(t('prefTheme'))}">
            ${themeButtonsHtml}
          </div>
        </div>

        <div class="setting-row">
          <span>${escHtml(t('prefRange'))}</span>
          <select class="select" data-pref="insightsRange">
            <option value="today" ${prefs.insightsRange === 'today' ? 'selected' : ''}>${escHtml(t('rangeToday'))}</option>
            <option value="weekly_quota" ${prefs.insightsRange === 'weekly_quota' ? 'selected' : ''}>${escHtml(t('rangeWeeklyQuota'))}</option>
            <option value="7d" ${prefs.insightsRange === '7d' ? 'selected' : ''}>${escHtml(t('range7d'))}</option>
            <option value="30d" ${prefs.insightsRange === '30d' ? 'selected' : ''}>${escHtml(t('range30d'))}</option>
            <option value="all" ${prefs.insightsRange === 'all' ? 'selected' : ''}>${escHtml(t('rangeAll'))}</option>
          </select>
        </div>

        <div class="setting-row">
          <span>${escHtml(t('prefGran'))}</span>
          <select class="select" data-pref="timelineGranularity">
            <option value="step" ${prefs.timelineGranularity === 'step' ? 'selected' : ''}>${escHtml(t('granStep'))}</option>
            <option value="turn" ${prefs.timelineGranularity === 'turn' ? 'selected' : ''}>${escHtml(t('granTurn'))}</option>
          </select>
        </div>

        <div class="setting-row">
          <span>${escHtml(t('prefMode'))}</span>
          <select class="select" data-pref="timelineMode">
            <option value="total" ${prefs.timelineMode === 'total' ? 'selected' : ''}>${escHtml(t('modeTotal'))}</option>
            <option value="delta" ${prefs.timelineMode === 'delta' ? 'selected' : ''}>${escHtml(t('modeDelta'))}</option>
            <option value="overview" ${prefs.timelineMode === 'overview' ? 'selected' : ''}>${escHtml(t('modeOverview'))}</option>
          </select>
        </div>

        <div class="setting-row">
          <span>${escHtml(t('prefBaseline'))}</span>
          <select class="select" data-pref="browserBaseline">
            <option value="prev_turn" ${prefs.browserBaseline === 'prev_turn' ? 'selected' : ''}>${escHtml(t('baselinePrevTurn'))}</option>
            <option value="prev_step" ${prefs.browserBaseline === 'prev_step' ? 'selected' : ''}>${escHtml(t('baselinePrevStep'))}</option>
          </select>
        </div>

        <div class="setting-row">
          <span>${escHtml(t('prefFleetTab'))}</span>
          <select class="select" data-pref="fleetTab">
            <option value="show" ${prefs.fleetTab !== 'hide' ? 'selected' : ''}>${escHtml(t('fleetShowTab'))}</option>
            <option value="hide" ${prefs.fleetTab === 'hide' ? 'selected' : ''}>${escHtml(t('fleetHideTab'))}</option>
          </select>
        </div>

        <div class="setting-row">
          <span>${escHtml(t('prefBillingDay'))}</span>
          <select class="select" data-pref="billingDay">
            <option value="0" ${!(Number(prefs.billingDay) >= 1 && Number(prefs.billingDay) <= 31) ? 'selected' : ''}>${escHtml(t('prefBillingDayUnset'))}</option>
            ${Array.from({ length: 31 }, (_, idx) => idx + 1).map(day => `<option value="${day}" ${Number(prefs.billingDay) === day ? 'selected' : ''}>${day}${escHtml(t('prefBillingDayUnit'))}</option>`).join('')}
          </select>
        </div>
      </div>
    `;

    container.onclick = (ev) => {
      if (ev.target === container) callbacks?.onClose?.();
    };
    const closeBtn = container.querySelector('#pref-close');
    if (closeBtn) closeBtn.addEventListener('click', () => callbacks?.onClose?.());

    container.querySelector('#settings-btn-check-update')?.addEventListener('click', () => callbacks?.onCheckUpdate?.());
    container.querySelector('#settings-btn-apply-update')?.addEventListener('click', () => callbacks?.onApplyUpdate?.());

    const hudEnabledInput = container.querySelector('#settings-hud-enabled');
    if (hudEnabledInput) {
      hudEnabledInput.addEventListener('change', () => {
        callbacks?.onToggleHudEnabled?.(hudEnabledInput.checked);
      });
    }
    container.querySelectorAll('[data-hud-item]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const key = inp.getAttribute('data-hud-item');
        if (key) callbacks?.onToggleHudItem?.(key, inp.checked);
      });
    });
    container.querySelector('#settings-btn-reconnect-hud')?.addEventListener('click', () => {
      callbacks?.onReconnectHud?.();
    });
    const copyHudBtn = container.querySelector('#settings-btn-copy-hud-cmd');
    if (copyHudBtn) {
      copyHudBtn.addEventListener('click', () => {
        const cmd = copyHudBtn.getAttribute('data-cmd') || '';
        if (cmd) callbacks?.onCopyHudCmd?.(cmd);
      });
    }

    const autoCheckInput = container.querySelector('#settings-update-auto-check');
    if (autoCheckInput) {
      autoCheckInput.addEventListener('change', () => {
        callbacks?.onToggleAutoCheck?.(autoCheckInput.checked);
      });
    }

    const proxyInput = container.querySelector('#settings-update-proxy');
    if (proxyInput) {
      const commit = () => callbacks?.onSaveProxy?.(proxyInput.value);
      proxyInput.addEventListener('change', commit);
      proxyInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          commit();
        }
      });
    }

    container.querySelectorAll('[data-theme-option]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextMode = btn.getAttribute('data-theme-option');
        if (nextMode && nextMode !== currentThemeMode) {
          callbacks?.onSavePref?.({ themeMode: nextMode });
        }
      });
    });

    container.querySelectorAll('[data-pref]').forEach(sel => {
      sel.addEventListener('change', () => {
        const key = sel.getAttribute('data-pref');
        const val = key === 'billingDay' ? Number(sel.value) : sel.value;
        callbacks?.onSavePref?.({ [key]: val });
      });
    });
  }

  AGY.views = AGY.views || {};
  AGY.views.settings = { render: renderSettingsDrawer };
})(window);
