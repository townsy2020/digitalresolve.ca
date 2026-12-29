/* ==========================================================================
   DigitalResolve - Jellyfin Next-Episode Auto-Downloader (next-episode.js)
   Isolated controller for media.html consuming /api/next-episode/*
   ========================================================================== */
(function () {
  'use strict';

  const GATEWAY = 'https://wake.digitalresolve.ca';
  const isHttps = typeof window !== 'undefined' && window.location && window.location.protocol === 'https:';

  let state = {
    enabled: false,
    deferDuringPlayback: true,
    loaded: false,
    saving: false,
    lastCheck: null,
    lastAction: '',
    checkedResult: null
  };

  function apiBases() {
    if (isHttps) return ['https://wake-lan.digitalresolve.ca', GATEWAY];
    return ['http://192.168.2.35:8082', 'https://wake-lan.digitalresolve.ca', GATEWAY];
  }

  async function apiRequest(path, opts) {
    const bases = apiBases();
    let lastErr = null;
    for (const base of bases) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const headers = Object.assign({ Accept: 'application/json' }, (opts && opts.headers) || {});
        if (typeof window.getAdminAuthHeaders === 'function') {
          Object.assign(headers, window.getAdminAuthHeaders());
        }
        const res = await fetch(base + path, Object.assign({}, opts || {}, {
          headers,
          credentials: base === GATEWAY ? 'include' : 'omit',
          signal: controller.signal
        }));
        clearTimeout(timer);
        const ct = (res.headers && typeof res.headers.get === 'function') ? (res.headers.get('content-type') || '') : '';
        if (ct.indexOf('application/json') !== -1) {
          const data = await res.json();
          if (!res.ok) {
            return Object.assign({ ok: false, status: res.status }, data);
          }
          return data;
        }
        if (res.status === 401 || res.status === 403 || ct.indexOf('text/html') !== -1) {
          lastErr = new Error('Authentication required (sign in with M365 SSO).');
          continue;
        }
        lastErr = new Error('HTTP ' + res.status);
      } catch (err) {
        clearTimeout(timer);
        lastErr = err;
      }
    }
    return { ok: false, error: (lastErr && lastErr.message) ? lastErr.message : 'Unable to reach NUC media gateway.' };
  }

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function notify(type, title, detail) {
    if (typeof window.showToast === 'function') {
      window.showToast(type, title, detail || '');
    }
  }

  function renderConfigUI() {
    const badge = document.getElementById('next-ep-status-badge');
    const toggleBtn = document.getElementById('next-ep-toggle-btn');
    const deferChk = document.getElementById('next-ep-defer-chk');
    const metaEl = document.getElementById('next-ep-meta');
    if (!badge || !toggleBtn) return;

    if (!state.loaded) {
      badge.textContent = 'Checking...';
      badge.className = 'item-tag';
      return;
    }

    if (state.enabled) {
      badge.textContent = 'AUTO ON • 5m Poll';
      badge.className = 'item-tag online';
      toggleBtn.textContent = 'Disable Auto-Download';
      toggleBtn.style.background = 'rgba(16, 185, 129, 0.18)';
      toggleBtn.style.borderColor = 'rgba(16, 185, 129, 0.5)';
      toggleBtn.style.color = '#34d399';
      toggleBtn.setAttribute('aria-pressed', 'true');
    } else {
      badge.textContent = 'AUTO OFF';
      badge.className = 'item-tag';
      toggleBtn.textContent = 'Enable Auto-Download';
      toggleBtn.style.background = 'rgba(148, 163, 184, 0.14)';
      toggleBtn.style.borderColor = 'rgba(148, 163, 184, 0.35)';
      toggleBtn.style.color = '#cbd5e1';
      toggleBtn.setAttribute('aria-pressed', 'false');
    }
    toggleBtn.disabled = state.saving;

    if (deferChk) {
      deferChk.checked = !!state.deferDuringPlayback;
      deferChk.disabled = state.saving;
    }

    if (metaEl) {
      const parts = [];
      if (state.lastCheck) parts.push('Last check: ' + state.lastCheck);
      if (state.lastAction) parts.push(state.lastAction);
      metaEl.textContent = parts.length
        ? parts.join(' • ')
        : 'Watches Jellyfin playback & recently watched episodes; queues missing SxxE(yy+1) via Sonarr/Prowlarr.';
    }
  }

  async function loadConfig() {
    const data = await apiRequest('/api/next-episode/config', { method: 'GET' });
    if (data && data.ok !== false && typeof data.enabled === 'boolean') {
      state.enabled = !!data.enabled;
      state.deferDuringPlayback = data.deferDuringPlayback !== false;
      state.lastCheck = data.lastCheck || null;
      state.lastAction = data.lastAction || '';
      state.loaded = true;
      renderConfigUI();
    } else {
      const badge = document.getElementById('next-ep-status-badge');
      const metaEl = document.getElementById('next-ep-meta');
      if (badge) {
        badge.textContent = 'Gateway Offline';
        badge.className = 'item-tag';
      }
      if (metaEl && data && data.error) {
        metaEl.textContent = data.error;
      }
    }
  }

  async function saveConfig(nextEnabled, nextDefer) {
    if (state.saving) return;
    state.saving = true;
    renderConfigUI();
    const data = await apiRequest('/api/next-episode/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: !!nextEnabled,
        deferDuringPlayback: !!nextDefer
      })
    });
    state.saving = false;
    if (data && data.ok !== false && typeof data.enabled === 'boolean') {
      state.enabled = !!data.enabled;
      state.deferDuringPlayback = data.deferDuringPlayback !== false;
      state.loaded = true;
      renderConfigUI();
      notify(
        'success',
        state.enabled ? 'Auto Next Episode Enabled' : 'Auto Next Episode Paused',
        state.enabled
          ? 'Missing next episodes in Jellyfin series will auto-queue via Sonarr/Prowlarr.'
          : 'Automatic next-episode downloads paused. On-demand checks remain available.'
      );
    } else {
      renderConfigUI();
      notify('error', 'Update Failed', (data && data.error) || 'Could not save next-episode config.');
    }
  }

  function renderCheckResult(res) {
    const box = document.getElementById('next-ep-result');
    if (!box) return;
    box.style.display = 'block';
    if (!res || res.ok === false) {
      box.innerHTML = '<div style="color:#f87171;font-size:0.82rem;">' + escHtml((res && res.error) || 'Series lookup failed.') + '</div>';
      return;
    }

    const series = escHtml(res.seriesName || '');
    const code = escHtml(res.nextCode || '');
    const title = res.nextTitle ? ' — ' + escHtml(res.nextTitle) : '';
    const current = res.currentCode ? 'Latest in Jellyfin: <strong>' + escHtml(res.currentCode) + '</strong>' : '';

    if (res.status === 'missing') {
      box.innerHTML =
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">' +
          '<div style="font-size:0.82rem;color:#e2e8f0;">' +
            '<span style="color:#fbbf24;font-weight:700;">Missing Next Episode:</span> ' +
            '<strong>' + series + ' ' + code + '</strong>' + title +
            (current ? ' <span style="color:#94a3b8;">(' + current + ')</span>' : '') +
          '</div>' +
          '<button type="button" id="next-ep-dl-btn" class="btn btn-primary" style="font-size:0.78rem;padding:6px 14px;cursor:pointer;">' +
            '&darr; Download ' + code +
          '</button>' +
        '</div>';
      const dlBtn = document.getElementById('next-ep-dl-btn');
      if (dlBtn) {
        dlBtn.addEventListener('click', function () {
          triggerDownload(res.seriesName, res.nextSeason, res.nextEpisode, dlBtn);
        });
      }
      return;
    }

    if (res.status === 'downloading') {
      box.innerHTML = '<div style="font-size:0.82rem;color:#38bdf8;">&#9203; <strong>' + series + ' ' + code + '</strong>' + title + ' is already queued / downloading.</div>';
      return;
    }

    if (res.status === 'not_aired_yet') {
      const airInfo = res.airDate ? ' (airs ' + escHtml(String(res.airDate).slice(0, 10)) + ')' : '';
      box.innerHTML = '<div style="font-size:0.82rem;color:#34d399;">&#10003; Up to date in Jellyfin &bull; Next episode <strong>' + code + '</strong>' + title + airInfo + ' has not aired yet.</div>';
      return;
    }

    if (res.status === 'up_to_date') {
      box.innerHTML = '<div style="font-size:0.82rem;color:#34d399;">&#10003; <strong>' + series + '</strong> is up to date in Jellyfin' + (current ? ' (' + current + ')' : '') + '.</div>';
      return;
    }

    box.innerHTML = '<div style="font-size:0.82rem;color:#94a3b8;">' + escHtml(res.message || ('No matching Jellyfin series found for "' + (res.seriesName || '') + '".')) + '</div>';
  }

  async function checkSeries() {
    const input = document.getElementById('next-ep-series-input');
    const btn = document.getElementById('next-ep-check-btn');
    const box = document.getElementById('next-ep-result');
    if (!input || !btn) return;
    const series = (input.value || '').trim();
    if (!series) {
      notify('warning', 'Enter Series Name', 'Type a Jellyfin TV series name (e.g. Scrubs, Severance) to check.');
      input.focus();
      return;
    }
    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = 'Checking...';
    if (box) {
      box.style.display = 'block';
      box.innerHTML = '<div style="font-size:0.82rem;color:#94a3b8;">Checking Jellyfin library &amp; Sonarr episode guide...</div>';
    }
    const res = await apiRequest('/api/next-episode/check?series=' + encodeURIComponent(series), { method: 'GET' });
    btn.disabled = false;
    btn.textContent = origText;
    state.checkedResult = res;
    renderCheckResult(res);
  }

  async function triggerDownload(seriesName, season, episode, btnEl) {
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'Queueing...';
    }
    const res = await apiRequest('/api/next-episode/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ series: seriesName, season: season, episode: episode })
    });
    if (res && res.ok) {
      if (btnEl) {
        btnEl.textContent = 'Queued ✓';
        btnEl.style.background = 'rgba(16, 185, 129, 0.22)';
        btnEl.style.borderColor = 'rgba(16, 185, 129, 0.5)';
        btnEl.style.color = '#34d399';
      }
      notify('success', 'Next Episode Queued', res.message || ((res.seriesName || seriesName) + ' ' + (res.episodeCode || '') + ' queued.'));
      loadConfig();
    } else {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = 'Retry Download';
      }
      notify('error', 'Download Queue Failed', (res && (res.error || res.message)) || 'Could not queue episode.');
    }
  }

  function init() {
    const card = document.getElementById('next-episode-card');
    if (!card) return;

    const toggleBtn = document.getElementById('next-ep-toggle-btn');
    const deferChk = document.getElementById('next-ep-defer-chk');
    const checkBtn = document.getElementById('next-ep-check-btn');
    const input = document.getElementById('next-ep-series-input');

    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        saveConfig(!state.enabled, state.deferDuringPlayback);
      });
    }
    if (deferChk) {
      deferChk.addEventListener('change', function () {
        saveConfig(state.enabled, deferChk.checked);
      });
    }
    if (checkBtn) {
      checkBtn.addEventListener('click', checkSeries);
    }
    if (input) {
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          checkSeries();
        }
      });
    }

    loadConfig();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
