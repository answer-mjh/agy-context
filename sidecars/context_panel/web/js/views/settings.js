(function (global) {
  const AGY = (global.AGY_CTX = global.AGY_CTX || {});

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

  function renderSettingsDrawer(container, prefs, isOpen, callbacks) {
    const { t, escHtml } = AGY.i18n;
    container.className = `drawer-backdrop ${isOpen ? 'open' : ''}`;
    if (!isOpen) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = `
      <div class="drawer-panel" id="settings-drawer-panel">
        <div class="card-header">
          <span class="card-title">${escHtml(t('settingsTitle'))}</span>
          <button class="btn btn-sm" id="pref-close">${escHtml(t('close'))}</button>
        </div>

        ${renderUpdateSection(callbacks?.update || {})}

        <div class="setting-row">
          <span>${escHtml(t('prefLang'))}</span>
          <select class="select" data-pref="lang">
            <option value="zh" ${prefs.lang === 'zh' ? 'selected' : ''}>简体中文</option>
            <option value="en" ${prefs.lang === 'en' ? 'selected' : ''}>English</option>
          </select>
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
