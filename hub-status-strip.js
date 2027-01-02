/* ==========================================================================
 * Live Homelab Status Strip (Isolated Module for index.html)
 * Consumes /api/sensors with LAN+WAN fallback pattern.
 * ========================================================================== */
(function () {
  'use strict';

  var CONTAINER_ID = 'hub-homelab-strip';
  var REFRESH_MS = 60000;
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

  function getSensorEndpoints() {
    var proto = (window.location && window.location.protocol) || '';
    var isHttps = (proto === 'https:');
    return isHttps
      ? ['https://wake-lan.digitalresolve.ca/api/sensors', 'https://sensors-lan.digitalresolve.ca/api/sensors', 'https://wake.digitalresolve.ca/api/sensors']
      : ['http://192.168.2.35:8097/api/sensors', 'https://wake-lan.digitalresolve.ca/api/sensors', 'https://sensors-lan.digitalresolve.ca/api/sensors', 'https://wake.digitalresolve.ca/api/sensors'];
  }

  function getCredentialsMode(url) {
    return /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url) ? 'include' : 'omit';
  }

  async function fetchSensors() {
    var endpoints = getSensorEndpoints();
    var lastErr = null;
    var ssoRequired = false;
    for (var i = 0; i < endpoints.length; i++) {
      var url = endpoints[i];
      var isWanWake = /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url);
      var timeoutMs = isWanWake ? 6000 : 2500;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
      try {
        var opts = { method: 'GET', cache: 'no-store', credentials: getCredentialsMode(url) };
        if (ctrl) opts.signal = ctrl.signal;
        var res = await fetch(url, opts);
        if (tid) clearTimeout(tid);
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) ssoRequired = true;
          lastErr = 'HTTP ' + res.status;
          continue;
        }
        var ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.indexOf('application/json') === -1) {
          ssoRequired = true;
          lastErr = 'SSO Auth Required';
          continue;
        }
        var data = await res.json();
        if (data && Array.isArray(data.sensors)) {
          return { ok: true, data: data };
        }
        lastErr = 'Invalid sensors payload';
      } catch (err) {
        if (tid) clearTimeout(tid);
        lastErr = err && err.message ? err.message : 'Network error';
      }
    }
    return { ok: false, ssoRequired: ssoRequired, error: lastErr || 'Unavailable' };
  }

  function parseHevcFiles(sensor) {
    if (!sensor) return null;
    if (typeof sensor.filesConverted === 'number' && isFinite(sensor.filesConverted)) {
      return sensor.filesConverted;
    }
    var msg = String(sensor.message || '');
    var m = msg.match(/(\d+)\s+files?\s+converted/i);
    return m ? Number(m[1]) : null;
  }

  function formatHevcSaved(sensor) {
    if (!sensor) return '--';
    if (typeof sensor.valueNum === 'number' && isFinite(sensor.valueNum)) {
      return sensor.valueNum.toFixed(2) + ' GB saved';
    }
    if (typeof sensor.value === 'string' && /\d/.test(sensor.value)) {
      var n = parseFloat(sensor.value);
      if (isFinite(n)) return n.toFixed(2) + ' GB saved';
      return sensor.value.trim() + ' saved';
    }
    return '--';
  }

  function renderStrip(data) {
    var root = document.getElementById(CONTAINER_ID);
    if (!root) return;

    var list = Array.isArray(data.sensors) ? data.sensors : [];
    var c = data.counts || null;
    var up = 0;
    var warn = 0;
    var down = 0;
    var total = list.length;

    if (c && c.up != null && c.total != null) {
      up = Number(c.up) || 0;
      warn = Number(c.warn) || 0;
      down = Number(c.down) || 0;
      total = Number(c.total) || total;
    } else {
      for (var i = 0; i < list.length; i++) {
        var st = list[i] && list[i].status;
        if (st === 'up') up++;
        else if (st === 'warn') warn++;
        else if (st === 'down') down++;
      }
    }

    var allUp = total > 0 && warn === 0 && down === 0;
    var sensorBg = allUp ? 'rgba(16, 185, 129, 0.16)' : 'rgba(245, 158, 11, 0.16)';
    var sensorBd = allUp ? 'rgba(16, 185, 129, 0.4)' : 'rgba(245, 158, 11, 0.42)';
    var sensorFg = allUp ? '#6ee7b7' : '#fbbf24';
    var sensorDot = allUp ? '#34d399' : '#fbbf24';

    var bmSensor = null;
    var hevcSensor = null;
    for (var si = 0; si < list.length; si++) {
      var item = list[si];
      if (!item) continue;
      if (item.id === 'homelab_baremetal_backup') bmSensor = item;
      else if (item.id === 'homelab_hevc_reclaim') hevcSensor = item;
    }

    var nucGbVal = bmSensor && (bmSensor.imageGB != null ? bmSensor.imageGB : bmSensor.valueNum);
    var nucGbTxt = (nucGbVal != null && isFinite(Number(nucGbVal))) ? (Number(nucGbVal).toFixed(1) + ' GB') : '--';
    var deskObj = bmSensor && bmSensor.desktop && typeof bmSensor.desktop === 'object' ? bmSensor.desktop : null;
    var deskGbTxt = (deskObj && deskObj.imageGB != null && isFinite(Number(deskObj.imageGB))) ? (Number(deskObj.imageGB).toFixed(1) + ' GB') : '--';

    var activePillHtml = '';
    if (bmSensor && bmSensor.drainActive) {
      activePillHtml =
        '<span class="mono" style="display:inline-flex;align-items:center;gap:5px;font-size:0.68rem;font-weight:700;padding:2px 8px;border-radius:9999px;background:rgba(56,189,248,0.16);border:1px solid rgba(56,189,248,0.42);color:#38bdf8;white-space:nowrap;">' +
          '<span class="pulse-dot" style="width:6px;height:6px;background:#38bdf8;box-shadow:0 0 6px #38bdf8;display:inline-block;flex-shrink:0;"></span>Draining' +
        '</span>';
    } else if (bmSensor && bmSensor.backupActive) {
      activePillHtml =
        '<span class="mono" style="display:inline-flex;align-items:center;gap:5px;font-size:0.68rem;font-weight:700;padding:2px 8px;border-radius:9999px;background:rgba(56,189,248,0.16);border:1px solid rgba(56,189,248,0.42);color:#38bdf8;white-space:nowrap;">' +
          '<span class="pulse-dot" style="width:6px;height:6px;background:#38bdf8;box-shadow:0 0 6px #38bdf8;display:inline-block;flex-shrink:0;"></span>Backup Active' +
        '</span>';
    }

    var hevcSavedTxt = formatHevcSaved(hevcSensor);
    var hevcFiles = parseHevcFiles(hevcSensor);
    var hevcFilesTxt = hevcFiles != null ? ('(' + hevcFiles.toLocaleString() + (hevcFiles === 1 ? ' file' : ' files') + ')') : '(-- files)';

    root.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 16px;min-width:0;">' +
        '<div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px;min-width:0;flex:1 1 auto;">' +
          '<div style="display:inline-flex;align-items:center;gap:7px;min-width:0;">' +
            '<span style="font-size:0.7rem;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.04em;">Sensors</span>' +
            '<span class="mono" style="display:inline-flex;align-items:center;gap:5px;font-size:0.72rem;font-weight:700;padding:2px 9px;border-radius:9999px;background:' + sensorBg + ';border:1px solid ' + sensorBd + ';color:' + sensorFg + ';white-space:nowrap;">' +
              '<span style="width:6px;height:6px;border-radius:50%;background:' + sensorDot + ';box-shadow:0 0 6px ' + sensorDot + ';display:inline-block;flex-shrink:0;"></span>' +
              escapeHtml(up + '/' + total + ' UP') +
            '</span>' +
          '</div>' +
          '<div style="display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px 8px;padding:4px 10px;border-radius:8px;background:rgba(2,6,23,0.45);border:1px solid rgba(255,255,255,0.06);min-width:0;max-width:100%;">' +
            '<span style="font-size:0.7rem;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.03em;">Bare-Metal Backups</span>' +
            '<span class="mono" style="font-size:0.74rem;font-weight:700;color:#e2e8f0;white-space:nowrap;">NUC ' + escapeHtml(nucGbTxt) + ' &middot; Desktop ' + escapeHtml(deskGbTxt) + '</span>' +
            activePillHtml +
          '</div>' +
          '<div style="display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px 8px;padding:4px 10px;border-radius:8px;background:rgba(2,6,23,0.45);border:1px solid rgba(255,255,255,0.06);min-width:0;max-width:100%;">' +
            '<span style="font-size:0.7rem;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.03em;">HEVC Reclaimed</span>' +
            '<span class="mono" style="font-size:0.74rem;font-weight:700;color:#38bdf8;white-space:nowrap;">' + escapeHtml(hevcSavedTxt) + ' <span style="color:#94a3b8;font-weight:600;">' + escapeHtml(hevcFilesTxt) + '</span></span>' +
          '</div>' +
        '</div>' +
        '<a href="storage.html" class="mono" style="display:inline-flex;align-items:center;gap:5px;font-size:0.75rem;font-weight:700;color:#38bdf8;text-decoration:none;padding:5px 11px;border-radius:8px;background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.28);white-space:nowrap;flex-shrink:0;">Storage Intelligence &rarr;</a>' +
      '</div>';
  }

  function renderFallback(res) {
    var root = document.getElementById(CONTAINER_ID);
    if (!root) return;
    var sso = Boolean(res && res.ssoRequired);
    var label = sso ? 'Sign in / LAN required' : 'Awaiting telemetry';
    var badgeBg = sso ? 'rgba(245, 158, 11, 0.14)' : 'rgba(148, 163, 184, 0.14)';
    var badgeBd = sso ? 'rgba(245, 158, 11, 0.35)' : 'rgba(148, 163, 184, 0.3)';
    var badgeFg = sso ? '#fbbf24' : '#cbd5e1';

    root.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 14px;min-width:0;">' +
        '<div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px 10px;min-width:0;">' +
          '<span style="font-size:0.72rem;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.04em;">Homelab Telemetry</span>' +
          '<span class="mono" style="font-size:0.72rem;font-weight:700;padding:2px 9px;border-radius:9999px;background:' + badgeBg + ';border:1px solid ' + badgeBd + ';color:' + badgeFg + ';">' + escapeHtml(label) + '</span>' +
        '</div>' +
        '<a href="storage.html" class="mono" style="display:inline-flex;align-items:center;gap:5px;font-size:0.75rem;font-weight:700;color:#38bdf8;text-decoration:none;padding:5px 11px;border-radius:8px;background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.28);white-space:nowrap;flex-shrink:0;">Storage Intelligence &rarr;</a>' +
      '</div>';
  }

  async function loadAndRender() {
    if (fetching) return;
    fetching = true;
    try {
      var res = await fetchSensors();
      if (res.ok) {
        renderStrip(res.data);
      } else {
        renderFallback(res);
      }
    } catch (_err) {
      renderFallback({ ok: false, ssoRequired: false });
    } finally {
      fetching = false;
    }
  }

  function init() {
    if (!document.getElementById(CONTAINER_ID)) return;
    loadAndRender();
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
