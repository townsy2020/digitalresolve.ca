/* ==========================================================================
 * RF & SDR Telemetry Readiness Hooks (sensors-radio-hooks.js)
 * Isolated module for sensors.html:
 *   - Polls :8097/api/sensors/radio-status (LAN/HTTPS fallback)
 *   - Renders compact RTL-SDR / rtl_433 / tar1090 readiness strip
 * ========================================================================== */
(function () {
  'use strict';

  var CONTAINER_ID = 'sns-radio-strip';
  var REFRESH_MS = 30000;
  var pollTimer = null;
  var fetching = false;

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getCandidates() {
    var list = [
      'https://wake-lan.digitalresolve.ca/api/sensors/radio-status',
      'https://sensors-lan.digitalresolve.ca/api/sensors/radio-status'
    ];
    if (window.location && window.location.protocol === 'http:') {
      list.push('http://192.168.2.35:8097/api/sensors/radio-status');
    }
    list.push('https://wake.digitalresolve.ca/api/sensors/radio-status');
    return list;
  }

  async function fetchRadioStatus() {
    var urls = getCandidates();
    for (var i = 0; i < urls.length; i++) {
      var url = urls[i];
      var isWanWake = /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url);
      var timeoutMs = isWanWake ? 6000 : 2500;
      var ctrl = null;
      var tid = null;
      var signal = null;
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        signal = AbortSignal.timeout(timeoutMs);
      } else if (typeof AbortController !== 'undefined') {
        ctrl = new AbortController();
        signal = ctrl.signal;
        tid = setTimeout(function () { ctrl.abort(); }, timeoutMs);
      }
      try {
        var opts = { method: 'GET', cache: 'no-store', credentials: isWanWake ? 'include' : 'omit' };
        if (signal) opts.signal = signal;
        var res = await fetch(url, opts);
        if (tid) clearTimeout(tid);
        if (!res.ok) continue;
        var ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.indexOf('application/json') === -1) continue;
        var data = await res.json();
        if (data && typeof data === 'object' && data.ok !== false) {
          return { ok: true, data: data };
        }
      } catch (_err) {
        if (tid) clearTimeout(tid);
      }
    }
    return { ok: false };
  }

  function renderRadioStrip(res) {
    var host = document.getElementById(CONTAINER_ID);
    if (!host) return;

    var d = (res && res.ok && res.data) ? res.data : {
      ok: true,
      staged: true,
      active: false,
      rtl433Count: 0,
      tar1090Count: 0,
      status: 'Awaiting RTL-SDR Hardware'
    };

    var isActive = Boolean(d.active);
    var rtlCount = Number(d.rtl433Count || 0);
    var adsCount = Number(d.tar1090Count || 0);
    var statusText = String(d.status || (isActive ? 'Live SDR Active' : 'Awaiting RTL-SDR Hardware'));

    var border = isActive ? 'rgba(16, 185, 129, 0.38)' : 'rgba(168, 85, 247, 0.32)';
    var badgeBg = isActive ? 'rgba(16, 185, 129, 0.16)' : 'rgba(245, 158, 11, 0.14)';
    var badgeFg = isActive ? '#34d399' : '#fcd34d';
    var badgeBd = isActive ? 'rgba(16, 185, 129, 0.35)' : 'rgba(245, 158, 11, 0.32)';
    var chipStyle = 'display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;font-size:0.72rem;font-weight:600;background:rgba(15,23,42,0.75);border:1px solid rgba(148,163,184,0.25);color:#cbd5e1;white-space:nowrap;';

    host.style.display = 'block';
    host.innerHTML =
      '<div style="background:rgba(15,23,42,0.72);border:1px solid ' + border + ';border-radius:12px;padding:13px 16px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">' +
        '<div style="min-width:0;">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
            '<span style="font-size:0.86rem;font-weight:800;color:#f8fafc;">RF &amp; SDR Telemetry (RTL-SDR / rtl_433 / tar1090)</span>' +
            '<span id="sns-radio-status-badge" class="mono" style="font-size:0.7rem;font-weight:700;padding:2px 9px;border-radius:999px;background:' + badgeBg + ';color:' + badgeFg + ';border:1px solid ' + badgeBd + ';">' + escapeHtml(statusText) + '</span>' +
          '</div>' +
          '<div style="font-size:0.74rem;color:#94a3b8;margin-top:3px;">433 MHz ISM weather/sensor bridge &amp; 1090 MHz ADS-B aircraft feed sidecar hooks on NUC (:8097).</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
          '<span class="mono" id="sns-radio-rtl433-count" style="' + chipStyle + '">rtl_433: ' + escapeHtml(String(rtlCount)) + '</span>' +
          '<span class="mono" id="sns-radio-tar1090-count" style="' + chipStyle + '">tar1090: ' + escapeHtml(String(adsCount)) + '</span>' +
        '</div>' +
      '</div>';
  }

  async function loadAndRender() {
    if (fetching) return;
    fetching = true;
    try {
      var res = await fetchRadioStatus();
      renderRadioStrip(res);
    } finally {
      fetching = false;
    }
  }

  function init() {
    if (!document.getElementById(CONTAINER_ID)) return;
    renderRadioStrip({ ok: false });
    loadAndRender();
    var refBtn = document.getElementById('sns-btn-refresh');
    if (refBtn) {
      refBtn.addEventListener('click', function () {
        loadAndRender();
      });
    }
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(loadAndRender, REFRESH_MS);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      } else if (!pollTimer) {
        loadAndRender();
        pollTimer = setInterval(loadAndRender, REFRESH_MS);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
