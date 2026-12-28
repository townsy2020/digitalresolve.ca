/* ==========================================================================
 * Penny's Cat Hub - AI Activity & Meal Correlation Timeline (Isolated Module)
 * Read-only consumer of /api/penny/timeline (NUC Track-PennyActivity.ps1).
 * ========================================================================== */
(function () {
  'use strict';

  var CONTAINER_ID = 'penny-timeline-card';
  var REFRESH_MS = 60000;
  var pollTimer = null;

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtRel(iso) {
    if (!iso) return 'None yet';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return 'Unknown';
    var diffMin = Math.round((Date.now() - d.getTime()) / 60000);
    if (diffMin < 1) return 'Just now';
    if (diffMin < 60) return diffMin + 'm ago';
    var h = Math.floor(diffMin / 60);
    if (h < 48) return h + 'h ' + (diffMin % 60) + 'm ago';
    var days = Math.floor(h / 24);
    return days + 'd ' + (h % 24) + 'h ago';
  }

  function fmtTimeShort(iso) {
    if (!iso) return '--:--';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '--:--';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function getApiBases() {
    var bases = [];
    var host = (window.location && window.location.hostname) || '';
    var isLocal = (host === 'localhost' || host === '127.0.0.1' || /^192\.168\./.test(host) || (window.location && window.location.protocol === 'file:'));
    if (isLocal) {
      bases.push('http://127.0.0.1:8082');
    }
    if (bases.indexOf('https://wake-lan.digitalresolve.ca') === -1) {
      bases.push('https://wake-lan.digitalresolve.ca');
    }
    if (typeof window.API_BASE === 'string' && window.API_BASE) {
      var b = window.API_BASE.replace(/\/$/, '');
      if (bases.indexOf(b) === -1) bases.push(b);
    }
    if (bases.indexOf('https://wake.digitalresolve.ca') === -1) {
      bases.push('https://wake.digitalresolve.ca');
    }
    return bases;
  }

  async function fetchPennyTimeline() {
    var bases = getApiBases();
    var lastErr = null;
    for (var i = 0; i < bases.length; i++) {
      var url = bases[i] + '/api/penny/timeline';
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, 4500) : null;
      try {
        var opts = { method: 'GET', cache: 'no-store' };
        if (ctrl) opts.signal = ctrl.signal;
        if (/^https:\/\/wake\.digitalresolve\.ca/i.test(url)) {
          opts.credentials = 'include';
        }
        var res = await fetch(url, opts);
        if (tid) clearTimeout(tid);
        if (!res.ok) {
          lastErr = 'HTTP ' + res.status;
          continue;
        }
        var ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.indexOf('application/json') === -1) {
          lastErr = 'SSO Auth Required';
          continue;
        }
        var data = await res.json();
        if (data && typeof data === 'object' && data.summary) {
          try { localStorage.setItem('dr_penny_timeline_cache_v1', JSON.stringify(data)); } catch (_ce) {}
          return { ok: true, data: data };
        }
        lastErr = 'Invalid payload';
      } catch (err) {
        if (tid) clearTimeout(tid);
        lastErr = err && err.message ? err.message : 'Network error';
      }
    }
    try {
      var cached = JSON.parse(localStorage.getItem('dr_penny_timeline_cache_v1') || 'null');
      if (cached && cached.summary) return { ok: true, data: cached };
    } catch (_ce2) {}
    return { ok: false, error: lastErr || 'Unavailable' };
  }

  function renderTimeline(data) {
    var root = document.getElementById(CONTAINER_ID);
    if (!root) return;

    var s = data.summary || {};
    var status = String(data.status || 'resting').toLowerCase();
    var badgeClass = 'online';
    var badgeLabel = 'Active';
    if (status === 'alert') {
      badgeClass = 'offline';
      badgeLabel = 'Wellness Alert (>18h)';
    } else if (status === 'offline' || !data.cameraReachable) {
      badgeClass = 'offline';
      badgeLabel = 'Camera Offline';
    } else if (status === 'resting') {
      badgeClass = 'online';
      badgeLabel = 'Resting / Monitoring';
    }

    var motionScore = Number(s.currentMotionScore || 0);
    var bowlScore = Number(s.bowlZoneScore || 0);
    var brightness = Number(s.brightness || 0);
    var lightLabel = brightness < 55 ? 'Night / IR' : (brightness < 115 ? 'Dim' : 'Daylight');

    // Build 24-hour heatmap cells
    var heatmap = Array.isArray(data.hourlyHeatmap) ? data.hourlyHeatmap : [];
    var maxMotion = 1;
    for (var h = 0; h < heatmap.length; h++) {
      var m = Number(heatmap[h].avgMotion || 0);
      if (m > maxMotion) maxMotion = m;
    }
    var heatCellsHtml = '';
    for (var i = 0; i < 24; i++) {
      var cell = heatmap[i] || { hour: i, visits: 0, avgMotion: 0, meals: 0 };
      var intensity = Math.min(1, Math.max(0.08, (Number(cell.avgMotion || 0) / Math.max(maxMotion, 10)) + (Number(cell.visits || 0) * 0.25)));
      var bg = cell.meals > 0
        ? 'rgba(244, 114, 182, ' + Math.min(0.95, 0.35 + intensity * 0.6).toFixed(2) + ')'
        : (cell.visits > 0
          ? 'rgba(16, 185, 129, ' + Math.min(0.92, 0.3 + intensity * 0.6).toFixed(2) + ')'
          : 'rgba(56, 189, 248, ' + (0.08 + intensity * 0.35).toFixed(2) + ')');
      var hrLbl = (i < 10 ? '0' : '') + i;
      var tip = hrLbl + ':00 — Visits: ' + (cell.visits || 0) + ', Meals: ' + (cell.meals || 0) + ', Avg Motion: ' + Number(cell.avgMotion || 0).toFixed(1);
      heatCellsHtml +=
        '<div title="' + escapeHtml(tip) + '" style="flex:1;min-width:16px;height:34px;border-radius:4px;background:' + bg +
        ';border:1px solid rgba(255,255,255,0.08);display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:0.62rem;color:#e2e8f0;">' +
        '<span>' + hrLbl + '</span>' +
        (cell.visits > 0 ? '<span style="font-size:0.55rem;color:#a7f3d0;font-weight:700;">' + cell.visits + 'v</span>' : '') +
        '</div>';
    }

    // Build 7-day breakdown rows
    var daily = Array.isArray(data.dailySummary) ? data.dailySummary : [];
    var dailyHtml = '';
    for (var dIdx = daily.length - 1; dIdx >= 0; dIdx--) {
      var day = daily[dIdx];
      var barPct = Math.min(100, Math.round((Number(day.peakMotion || 0) / 40) * 100));
      dailyHtml +=
        '<div style="display:grid;grid-template-columns:88px 54px 54px 1fr 56px;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;background:rgba(15,23,42,0.55);border:1px solid rgba(255,255,255,0.05);font-size:0.76rem;">' +
        '<span style="color:#e2e8f0;font-weight:600;font-family:var(--font-mono,monospace);">' + escapeHtml(day.date || '--') + '</span>' +
        '<span style="color:#6ee7b7;">' + Number(day.visits || 0) + ' visits</span>' +
        '<span style="color:#f472b6;">' + Number(day.meals || 0) + ' meals</span>' +
        '<div style="height:6px;background:rgba(255,255,255,0.08);border-radius:99px;overflow:hidden;"><div style="height:100%;width:' + barPct + '%;background:linear-gradient(90deg,#38bdf8,#f472b6);border-radius:99px;"></div></div>' +
        '<span style="color:#94a3b8;text-align:right;font-size:0.7rem;">' + Number(day.samples || 0) + ' pts</span>' +
        '</div>';
    }

    // Build recent events list
    var events = Array.isArray(data.recentEvents) ? data.recentEvents.slice(0, 8) : [];
    var eventsHtml = '';
    if (events.length === 0) {
      eventsHtml = '<div style="font-size:0.78rem;color:#94a3b8;padding:8px;">Monitoring active — waiting for Penny\'s next tower or bowl visit.</div>';
    } else {
      for (var eIdx = 0; eIdx < events.length; eIdx++) {
        var ev = events[eIdx];
        var dotColor = ev.type === 'meal' ? '#f472b6' : (ev.type === 'visit' ? '#10b981' : (ev.type === 'alert' ? '#ef4444' : '#38bdf8'));
        var meta = ev.grams ? (ev.grams + 'g') : (ev.score != null ? ('score ' + Number(ev.score).toFixed(1)) : '');
        eventsHtml +=
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:6px;background:rgba(2,6,23,0.45);border:1px solid rgba(255,255,255,0.05);font-size:0.76rem;">' +
          '<div style="display:flex;align-items:center;gap:8px;min-width:0;">' +
          '<span style="width:8px;height:8px;border-radius:50%;background:' + dotColor + ';flex-shrink:0;"></span>' +
          '<span style="color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(ev.label || ev.type) + '</span>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:10px;flex-shrink:0;color:#94a3b8;font-size:0.72rem;">' +
          (meta ? '<span style="color:#cbd5e1;">' + escapeHtml(meta) + '</span>' : '') +
          '<span>' + escapeHtml(fmtTimeShort(ev.timestamp)) + '</span>' +
          '</div></div>';
      }
    }

    var wellnessBanner = s.wellnessAlertActive
      ? '<div style="background:rgba(239,68,68,0.16);border:1px solid rgba(239,68,68,0.45);border-radius:8px;padding:10px 14px;color:#fecaca;font-size:0.8rem;margin-bottom:14px;">' +
        '<strong>Wellness Watch Triggered:</strong> No camera visit or meal detected for more than ' + Number(s.wellnessThresholdHours || 18) + ' hours. Check on Penny or inspect the live feed above.</div>'
      : '';

    root.innerHTML =
      '<div class="card-header" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">' +
        '<div>' +
          '<h3 style="margin:0;font-size:1.05rem;color:#f8fafc;">AI Activity &amp; Meal Correlation Timeline</h3>' +
          '<div style="font-size:0.76rem;color:#94a3b8;margin-top:2px;">Read-only 15-min motion &amp; bowl-zone analysis &bull; ' + escapeHtml(data.cameraName || 'Living Room Feeder Tower') + ' &bull; Updated ' + escapeHtml(fmtRel(data.updatedAt)) + '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;">' +
          '<span class="item-tag ' + badgeClass + '">' + escapeHtml(badgeLabel) + '</span>' +
          '<button type="button" class="btn btn-secondary" id="btn-refresh-penny-timeline" style="font-size:0.74rem;padding:4px 10px;">Refresh</button>' +
        '</div>' +
      '</div>' +
      wellnessBanner +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-bottom:16px;">' +
        '<div style="background:rgba(15,23,42,0.65);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:10px 12px;">' +
          '<div style="font-size:0.7rem;color:#94a3b8;text-transform:uppercase;">Last Sighting</div>' +
          '<div style="font-size:1.05rem;font-weight:700;color:#6ee7b7;margin-top:4px;">' + escapeHtml(fmtRel(s.lastActivityAt)) + '</div>' +
          '<div style="font-size:0.7rem;color:#64748b;">24h Visits: ' + Number(s.visits24h || 0) + ' &bull; 7d: ' + Number(s.visits7d || 0) + '</div>' +
        '</div>' +
        '<div style="background:rgba(15,23,42,0.65);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:10px 12px;">' +
          '<div style="font-size:0.7rem;color:#94a3b8;text-transform:uppercase;">Feeder / Meals</div>' +
          '<div style="font-size:1.05rem;font-weight:700;color:' + (s.feederOnline ? '#f472b6' : '#fbbf24') + ';margin-top:4px;">' + (s.feederOnline ? (Number(s.meals24h || 0) + ' today') : 'Feeder Offline') + '</div>' +
          '<div style="font-size:0.7rem;color:#64748b;">Last Meal: ' + escapeHtml(fmtRel(s.lastMealAt)) + '</div>' +
        '</div>' +
        '<div style="background:rgba(15,23,42,0.65);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:10px 12px;">' +
          '<div style="font-size:0.7rem;color:#94a3b8;text-transform:uppercase;">Motion / Bowl Delta</div>' +
          '<div style="font-size:1.05rem;font-weight:700;color:#38bdf8;margin-top:4px;">' + motionScore.toFixed(1) + ' / ' + bowlScore.toFixed(1) + '</div>' +
          '<div style="font-size:0.7rem;color:#64748b;">Scene: ' + escapeHtml(lightLabel) + ' (Luma ' + Math.round(brightness) + ')</div>' +
        '</div>' +
        '<div style="background:rgba(15,23,42,0.65);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:10px 12px;">' +
          '<div style="font-size:0.7rem;color:#94a3b8;text-transform:uppercase;">Wellness Guard</div>' +
          '<div style="font-size:1.05rem;font-weight:700;color:' + (s.wellnessAlertActive ? '#f87171' : '#34d399') + ';margin-top:4px;">' + (s.wellnessAlertActive ? 'Alert Active' : 'Armed (' + Number(s.wellnessThresholdHours || 18) + 'h)') + '</div>' +
          '<div style="font-size:0.7rem;color:#64748b;">ntfy alert if idle &gt;18h</div>' +
        '</div>' +
      '</div>' +
      '<div style="margin-bottom:16px;">' +
        '<div style="font-size:0.76rem;font-weight:700;color:#cbd5e1;margin-bottom:6px;">24-Hour Circadian Activity Heatmap (Local Hours 00–23)</div>' +
        '<div style="display:flex;gap:3px;flex-wrap:nowrap;overflow-x:auto;padding-bottom:2px;">' + heatCellsHtml + '</div>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;">' +
        '<div>' +
          '<div style="font-size:0.76rem;font-weight:700;color:#cbd5e1;margin-bottom:6px;">7-Day Rolling Correlation</div>' +
          '<div style="display:flex;flex-direction:column;gap:5px;">' + dailyHtml + '</div>' +
        '</div>' +
        '<div>' +
          '<div style="font-size:0.76rem;font-weight:700;color:#cbd5e1;margin-bottom:6px;">Recent Correlated Events</div>' +
          '<div style="display:flex;flex-direction:column;gap:5px;">' + eventsHtml + '</div>' +
        '</div>' +
      '</div>';

    var btn = document.getElementById('btn-refresh-penny-timeline');
    if (btn) {
      btn.addEventListener('click', function () { loadAndRender(); });
    }
  }

  function renderOffline(errText) {
    var root = document.getElementById(CONTAINER_ID);
    if (!root) return;
    root.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
        '<div>' +
          '<h3 style="margin:0;font-size:1rem;color:#f8fafc;">AI Activity &amp; Meal Correlation Timeline</h3>' +
          '<div style="font-size:0.78rem;color:#94a3b8;margin-top:4px;">Timeline telemetry currently unreachable (' + escapeHtml(errText) + ').</div>' +
        '</div>' +
        '<button type="button" class="btn btn-secondary" id="btn-retry-penny-timeline" style="font-size:0.75rem;padding:5px 12px;">Retry</button>' +
      '</div>';
    var btn = document.getElementById('btn-retry-penny-timeline');
    if (btn) btn.addEventListener('click', function () { loadAndRender(); });
  }

  var fetching = false;
  async function loadAndRender() {
    if (fetching) return;
    fetching = true;
    try {
      var result = await fetchPennyTimeline();
      if (result.ok) {
        renderTimeline(result.data);
      } else {
        renderOffline(result.error);
      }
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
