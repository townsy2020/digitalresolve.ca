/* ==========================================================================
 * Operations Deck Live Telemetry Upgrades (ops-upgrades.js)
 * Isolated module for ops.html:
 *   - /api/adguard/status   -> #dns-kpi-*, #adguard-status-badge
 *   - /api/power/telemetry  -> #iot-* power & NUT UPS readiness
 *   - /api/health-digest/ai -> #ops-ai-digest-note (gracefully hidden on 503)
 * ========================================================================== */
(function () {
  'use strict';

  var REFRESH_MS = 30000;
  var pollTimer = null;
  var refreshing = false;

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getApiBases() {
    var bases = [];
    var proto = (window.location && window.location.protocol) || '';
    var isHttps = (proto === 'https:');
    if (typeof window.API_BASE === 'string' && window.API_BASE) {
      var b = window.API_BASE.replace(/\/$/, '');
      if (bases.indexOf(b) === -1) bases.push(b);
    }
    if (!isHttps && bases.indexOf('http://192.168.2.35:8082') === -1) {
      bases.push('http://192.168.2.35:8082');
    }
    if (bases.indexOf('https://wake-lan.digitalresolve.ca') === -1) {
      bases.push('https://wake-lan.digitalresolve.ca');
    }
    if (bases.indexOf('https://wake.digitalresolve.ca') === -1) {
      bases.push('https://wake.digitalresolve.ca');
    }
    return bases;
  }

  function getCredentialsMode(url) {
    return /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url) ? 'include' : 'omit';
  }

  async function fetchEndpointWithFallback(path, timeoutMs) {
    var bases = getApiBases();
    var ms = timeoutMs || 5000;
    for (var i = 0; i < bases.length; i++) {
      var url = bases[i] + path;
      var ctrl = null;
      var tid = null;
      var signal = null;
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        signal = AbortSignal.timeout(ms);
      } else if (typeof AbortController !== 'undefined') {
        ctrl = new AbortController();
        signal = ctrl.signal;
        tid = setTimeout(function () { ctrl.abort(); }, ms);
      }
      try {
        var opts = { method: 'GET', cache: 'no-store', credentials: getCredentialsMode(url) };
        if (signal) opts.signal = signal;
        var res = await fetch(url, opts);
        if (tid) clearTimeout(tid);
        if (res.status === 503) {
          return { ok: false, status: 503 };
        }
        if (!res.ok) continue;
        var ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.indexOf('application/json') === -1) continue;
        var data = await res.json();
        return { ok: true, status: res.status, data: data };
      } catch (_err) {
        if (tid) clearTimeout(tid);
      }
    }
    return { ok: false, status: 0 };
  }

  function formatInt(n) {
    var v = Number(n);
    if (!Number.isFinite(v)) return '0';
    return Math.round(v).toLocaleString('en-US');
  }

  function renderAdGuard(data) {
    if (!data || typeof data !== 'object' || data.ok === false) return;
    window._hasLiveAdGuard = true;

    var isOnline = Boolean(data.online && data.running);
    var daemonEl = document.getElementById('dns-kpi-daemon');
    if (daemonEl) {
      daemonEl.textContent = isOnline ? 'Online (Native)' : 'Service Offline';
      daemonEl.style.color = isOnline ? '#34d399' : '#fbbf24';
    }

    var blockEl = document.getElementById('dns-kpi-blocklists');
    if (blockEl) {
      var rules = Number(data.rulesCount);
      var filters = Number(data.enabledFilters);
      if (Number.isFinite(rules) && rules > 0) {
        blockEl.textContent = formatInt(rules) + ' Rules' + (Number.isFinite(filters) && filters > 0 ? (' \u2022 ' + filters + ' Filters') : '');
      } else {
        blockEl.textContent = isOnline ? 'Active (0 Rules)' : 'Not Installed';
      }
    }

    var routesEl = document.getElementById('dns-kpi-routes');
    if (routesEl) {
      var rw = Number(data.rewritesCount);
      if (Number.isFinite(rw) && rw > 0) {
        routesEl.textContent = rw + ' LAN Routes';
      }
    }

    var badgeEl = document.getElementById('adguard-status-badge');
    if (badgeEl) {
      if (isOnline) {
        badgeEl.className = 'item-tag online';
        badgeEl.style.background = 'rgba(16, 185, 129, 0.16)';
        badgeEl.style.color = '#34d399';
        badgeEl.style.border = '1px solid rgba(16, 185, 129, 0.35)';
        badgeEl.textContent = 'Online \u2022 Port 3000 & 53 Active';
      } else {
        badgeEl.className = 'item-tag warning';
        badgeEl.style.background = 'rgba(245, 158, 11, 0.15)';
        badgeEl.style.color = '#fbbf24';
        badgeEl.style.border = '1px solid rgba(245, 158, 11, 0.3)';
        badgeEl.textContent = 'Offline \u2022 Port 3000 Inactive';
      }
    }
  }

  function renderPowerTelemetry(data) {
    if (!data || typeof data !== 'object' || data.ok === false) return;
    window._hasLivePowerTelemetry = true;

    var totalEl = document.getElementById('iot-total-watts');
    var nucEl = document.getElementById('iot-nuc-watts');
    var deskEl = document.getElementById('iot-desk-watts');
    var costEl = document.getElementById('iot-grid-cost');
    var tagEl = document.getElementById('iot-power-tag');
    var upsEl = document.getElementById('iot-nut-ups-badge');

    var metered = Boolean(data.metered);
    var totalW = Number(data.totalWatts);
    var nucW = Number(data.nucWatts);
    var deskW = Number(data.deskWatts);
    var dailyKwh = Number(data.dailyKwh);

    if (metered && data.totalWatts !== null && Number.isFinite(totalW)) {
      if (totalEl) {
        totalEl.innerHTML = escapeHtml(totalW.toFixed(1)) + ' <span style="font-size: 0.9rem; color: #94a3b8;">Watts</span>';
      }
      if (nucEl) {
        nucEl.textContent = (data.nucWatts !== null && Number.isFinite(nucW)) ? (nucW.toFixed(1) + ' W') : 'Unmetered';
      }
      if (deskEl) {
        deskEl.textContent = (data.deskWatts !== null && Number.isFinite(deskW)) ? (deskW.toFixed(1) + ' W') : 'Unmetered';
      }
      if (costEl) {
        if (data.dailyKwh !== null && Number.isFinite(dailyKwh)) {
          var estMonthly = dailyKwh * 30 * 0.13;
          costEl.textContent = '$' + estMonthly.toFixed(2) + '/mo CAD (' + dailyKwh.toFixed(2) + ' kWh/d)';
        } else {
          costEl.textContent = 'Metered';
        }
      }
      if (tagEl) {
        tagEl.className = 'item-tag online';
        tagEl.style.background = 'rgba(34, 197, 94, 0.2)';
        tagEl.style.color = '#4ade80';
        tagEl.textContent = 'Live Metered';
      }
    } else {
      if (totalEl) {
        totalEl.innerHTML = 'Unmetered <span style="font-size: 0.9rem; color: #94a3b8;">Awaiting Smart Plug</span>';
      }
      if (nucEl) nucEl.textContent = 'Unmetered';
      if (deskEl) deskEl.textContent = 'Unmetered';
      if (costEl) costEl.textContent = 'Unmetered';
      if (tagEl) {
        tagEl.className = 'item-tag';
        tagEl.style.background = 'rgba(148, 163, 184, 0.16)';
        tagEl.style.color = '#cbd5e1';
        tagEl.textContent = 'Unmetered';
      }
    }

    if (upsEl) {
      var ups = (data.ups && typeof data.ups === 'object') ? data.ups : {};
      if (ups.online) {
        var loadStr = (ups.loadPct !== null && Number.isFinite(Number(ups.loadPct))) ? (Number(ups.loadPct) + '% Load') : 'Load --';
        var battStr = (ups.batteryPct !== null && Number.isFinite(Number(ups.batteryPct))) ? (Number(ups.batteryPct) + '% Batt') : 'Batt --';
        var runStr = (ups.runtimeMin !== null && Number.isFinite(Number(ups.runtimeMin))) ? (' (' + Number(ups.runtimeMin) + 'm)') : '';
        upsEl.className = 'item-tag online';
        upsEl.style.background = 'rgba(16, 185, 129, 0.16)';
        upsEl.style.color = '#34d399';
        upsEl.style.border = '1px solid rgba(16, 185, 129, 0.35)';
        upsEl.textContent = 'NUT UPS: Online \u2022 ' + loadStr + ' \u2022 ' + battStr + runStr;
      } else {
        upsEl.className = 'item-tag';
        upsEl.style.background = 'rgba(245, 158, 11, 0.12)';
        upsEl.style.color = '#fcd34d';
        upsEl.style.border = '1px solid rgba(245, 158, 11, 0.3)';
        upsEl.textContent = 'NUT UPS: Staged \u2022 Awaiting USB-HID UPS';
      }
    }
  }

  function renderAiDigestNote(res) {
    var host = document.getElementById('ops-ai-digest-note');
    if (!host) return;
    if (!res || !res.ok || !res.data || res.data.ok === false || !res.data.headline) {
      host.style.display = 'none';
      host.innerHTML = '';
      return;
    }

    var d = res.data;
    var issueCount = Number(d.issueCount || 0);
    var isWarn = issueCount > 0 || d.status === 'explained' || d.status === 'offline_fallback';
    var border = isWarn ? 'rgba(245, 158, 11, 0.36)' : 'rgba(16, 185, 129, 0.34)';
    var bg = isWarn ? 'rgba(245, 158, 11, 0.08)' : 'rgba(16, 185, 129, 0.08)';
    var pillBg = isWarn ? 'rgba(245, 158, 11, 0.18)' : 'rgba(16, 185, 129, 0.18)';
    var pillFg = isWarn ? '#fde68a' : '#6ee7b7';
    var tagTxt = d.status === 'all-clear' ? 'Qwen4 Digest \u2022 All Clear' : ('AI Anomaly Explainer \u2022 ' + issueCount + ' Issue' + (issueCount === 1 ? '' : 's'));

    var actions = Array.isArray(d.recommendedActions) ? d.recommendedActions.slice(0, 3) : [];
    var actionsHtml = '';
    if (actions.length > 0) {
      actionsHtml = '<ul style="margin:6px 0 0;padding-left:18px;font-size:0.74rem;color:#cbd5e1;line-height:1.45;">' +
        actions.map(function (a) { return '<li>' + escapeHtml(a) + '</li>'; }).join('') +
        '</ul>';
    }

    host.style.display = 'block';
    host.innerHTML =
      '<div style="background:' + bg + ';border:1px solid ' + border + ';border-radius:10px;padding:12px 16px;margin-bottom:14px;">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:6px;">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
            '<span class="mono" style="font-size:0.68rem;font-weight:700;padding:2px 8px;border-radius:999px;background:' + pillBg + ';color:' + pillFg + ';">' + escapeHtml(tagTxt) + '</span>' +
            '<strong style="font-size:0.84rem;color:#f8fafc;">' + escapeHtml(d.headline) + '</strong>' +
          '</div>' +
          (d.model ? ('<span class="mono" style="font-size:0.68rem;color:#94a3b8;">Model: ' + escapeHtml(d.model) + '</span>') : '') +
        '</div>' +
        (d.explanation ? ('<div style="font-size:0.78rem;color:#cbd5e1;line-height:1.5;">' + escapeHtml(d.explanation) + '</div>') : '') +
        actionsHtml +
      '</div>';
  }

  async function refreshAll() {
    if (refreshing) return;
    refreshing = true;
    try {
      var results = await Promise.allSettled([
        fetchEndpointWithFallback('/api/adguard/status', 5000),
        fetchEndpointWithFallback('/api/power/telemetry', 5000),
        fetchEndpointWithFallback('/api/health-digest/ai', 5000)
      ]);
      if (results[0].status === 'fulfilled' && results[0].value && results[0].value.ok) {
        renderAdGuard(results[0].value.data);
      }
      if (results[1].status === 'fulfilled' && results[1].value && results[1].value.ok) {
        renderPowerTelemetry(results[1].value.data);
      }
      if (results[2].status === 'fulfilled') {
        renderAiDigestNote(results[2].value);
      }
    } finally {
      refreshing = false;
    }
  }

  function init() {
    if (!document.getElementById('pane-dns') && !document.getElementById('pane-iot')) return;
    refreshAll();
    var pollBtn = document.getElementById('btn-poll-real-data');
    if (pollBtn) {
      pollBtn.addEventListener('click', function () {
        refreshAll();
      });
    }
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(refreshAll, REFRESH_MS);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      } else if (!pollTimer) {
        refreshAll();
        pollTimer = setInterval(refreshAll, REFRESH_MS);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
