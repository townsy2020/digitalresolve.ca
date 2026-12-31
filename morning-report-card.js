/* ==========================================================================
 * Daily Morning Report Viewer Card (Isolated Module for ops.html)
 * Read-only consumer of /api/morning-report with LAN + WAN fallback.
 * ========================================================================== */
(function () {
  'use strict';

  var TARGET_BODY_ID = 'ops-morning-report-body';
  var TARGET_SECTION_ID = 'ops-morning-report-card';
  var DETAILS_ID = 'ops-morning-report-details';
  var REFRESH_MS = 300000;
  var pollTimer = null;
  var fetching = false;
  var isExpanded = false;

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getRoot() {
    return document.getElementById(TARGET_BODY_ID) || document.getElementById(TARGET_SECTION_ID);
  }

  function fmtRel(iso) {
    if (!iso) return 'Unknown';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return 'Unknown';
    var diffMin = Math.round((Date.now() - d.getTime()) / 60000);
    if (diffMin < 1) return 'Just now';
    if (diffMin < 60) return diffMin + 'm ago';
    var h = Math.floor(diffMin / 60);
    if (h < 48) return h + 'h ' + (diffMin % 60) + 'm ago';
    return Math.floor(h / 24) + 'd ago';
  }

  function fmtBytes(bytes) {
    var n = Number(bytes);
    if (!isFinite(n) || n <= 0) return '--';
    if (n < 1024) return n + ' B';
    return (n / 1024).toFixed(1) + ' KB';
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

  async function fetchMorningReport() {
    var bases = getApiBases();
    var lastErr = null;
    var ssoRequired = false;
    for (var i = 0; i < bases.length; i++) {
      var url = bases[i] + '/api/morning-report';
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, 5000) : null;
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
        if (data && data.ok === true && typeof data.markdown === 'string') {
          return { ok: true, data: data };
        }
        lastErr = (data && data.message) ? String(data.message) : 'Invalid payload';
      } catch (err) {
        if (tid) clearTimeout(tid);
        lastErr = err && err.message ? err.message : 'Network error';
      }
    }
    return { ok: false, ssoRequired: ssoRequired, error: lastErr || 'Unavailable' };
  }

  function toneForHighlight(label, value) {
    var v = String(value || '').toLowerCase();
    if (!v || v === 'unavailable' || v === 'unknown') {
      return {
        bg: 'rgba(148,163,184,0.12)',
        bd: 'rgba(148,163,184,0.28)',
        fg: '#cbd5e1',
        accent: '#94a3b8'
      };
    }
    if (/drifted|err|fail|alert|warning|degraded|timeout|offline|stale/i.test(v)) {
      return {
        bg: 'rgba(245,158,11,0.12)',
        bd: 'rgba(245,158,11,0.35)',
        fg: '#fde68a',
        accent: '#fbbf24'
      };
    }
    if (label === 'Edge TLS & Tunnel') {
      return {
        bg: 'rgba(56,189,248,0.1)',
        bd: 'rgba(56,189,248,0.3)',
        fg: '#bae6fd',
        accent: '#38bdf8'
      };
    }
    if (label === 'HEVC Reclaim') {
      return {
        bg: 'rgba(168,85,247,0.12)',
        bd: 'rgba(168,85,247,0.32)',
        fg: '#e9d5ff',
        accent: '#c084fc'
      };
    }
    return {
      bg: 'rgba(16,185,129,0.11)',
      bd: 'rgba(16,185,129,0.3)',
      fg: '#a7f3d0',
      accent: '#34d399'
    };
  }

  function buildHighlightPill(label, value, sub) {
    var displayVal = value ? String(value) : 'Unavailable';
    var tone = toneForHighlight(label, displayVal);
    return (
      '<div style="background:' + tone.bg + ';border:1px solid ' + tone.bd + ';border-radius:10px;padding:9px 12px;min-width:0;max-width:100%;display:flex;flex-direction:column;gap:3px;">' +
        '<div style="font-size:0.67rem;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:' + tone.accent + ';">' + escapeHtml(label) + '</div>' +
        '<div class="mono" style="font-size:0.75rem;font-weight:600;color:' + tone.fg + ';line-height:1.35;word-break:break-word;overflow-wrap:anywhere;">' + escapeHtml(displayVal) + '</div>' +
        (sub ? '<div style="font-size:0.66rem;color:#94a3b8;word-break:break-word;">' + escapeHtml(sub) + '</div>' : '') +
      '</div>'
    );
  }

  function renderReport(d) {
    var root = getRoot();
    if (!root) return;

    var existingDetails = document.getElementById(DETAILS_ID);
    if (existingDetails) {
      isExpanded = Boolean(existingDetails.open);
    }

    var hl = (d && d.highlights && typeof d.highlights === 'object') ? d.highlights : {};
    var relUpdated = fmtRel(d.updatedAt);
    var exactUpdated = '';
    if (d.updatedAt) {
      var dt = new Date(d.updatedAt);
      if (!isNaN(dt.getTime())) {
        exactUpdated = dt.toLocaleString();
      }
    }
    var hostLabel = String(d.host || 'NUC').toUpperCase();
    var sizeLabel = fmtBytes(d.sizeBytes);
    var lineCount = d.markdown ? String(d.markdown).split(/\r?\n/).length : 0;

    var pillsHtml =
      buildHighlightPill('Updated', relUpdated, exactUpdated || 'Daily 6:00 AM Audit') +
      buildHighlightPill('Edge TLS & Tunnel', hl.tls, '') +
      buildHighlightPill('Script Parity', hl.parity, '') +
      buildHighlightPill('Backups', hl.backups, '') +
      buildHighlightPill('HEVC Reclaim', hl.hevc, '');

    root.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 14px;margin-bottom:14px;min-width:0;">' +
        '<div style="min-width:0;">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
            '<span class="dropdown-dot" style="background-color:#38bdf8;box-shadow:0 0 8px #38bdf8;"></span>' +
            '<h2 style="margin:0;font-size:1.08rem;font-weight:800;color:#f8fafc;">Daily Morning Report</h2>' +
            '<span class="mono" style="font-size:0.68rem;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(56,189,248,0.14);border:1px solid rgba(56,189,248,0.34);color:#38bdf8;">' + escapeHtml(hostLabel) + ' &bull; ' + escapeHtml(sizeLabel) + '</span>' +
          '</div>' +
          '<div style="font-size:0.76rem;color:#94a3b8;margin-top:3px;word-break:break-word;">Read-only executive infrastructure briefing &bull; Updated ' + escapeHtml(relUpdated) + (exactUpdated ? (' (' + escapeHtml(exactUpdated) + ')') : '') + '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
          '<button type="button" class="btn btn-secondary" id="btn-refresh-morning-report" style="font-size:0.74rem;padding:5px 12px;">Refresh</button>' +
        '</div>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;margin-bottom:14px;min-width:0;">' +
        pillsHtml +
      '</div>' +
      '<details id="' + DETAILS_ID + '"' + (isExpanded ? ' open' : '') + ' style="background:rgba(2,6,23,0.68);border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:10px 14px;min-width:0;max-width:100%;">' +
        '<summary style="cursor:pointer;font-size:0.8rem;font-weight:700;color:#bae6fd;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;user-select:none;">' +
          '<span>View Full Masked Markdown Briefing (' + escapeHtml(String(lineCount)) + ' lines)</span>' +
          '<span class="mono" style="font-size:0.7rem;color:#94a3b8;">Expand / Collapse</span>' +
        '</summary>' +
        '<pre class="mono" style="margin:12px 0 2px;padding:12px 14px;border-radius:8px;background:rgba(15,23,42,0.88);border:1px solid rgba(56,189,248,0.18);color:#e2e8f0;font-size:0.74rem;line-height:1.55;max-height:440px;overflow-y:auto;overflow-x:hidden;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;max-width:100%;box-sizing:border-box;">' +
          escapeHtml(d.markdown) +
        '</pre>' +
      '</details>';

    var detailsEl = document.getElementById(DETAILS_ID);
    if (detailsEl) {
      detailsEl.addEventListener('toggle', function () {
        isExpanded = Boolean(detailsEl.open);
      });
    }
    var btn = document.getElementById('btn-refresh-morning-report');
    if (btn) {
      btn.addEventListener('click', function () {
        loadAndRender();
      });
    }
  }

  function renderOffline(res) {
    var root = getRoot();
    if (!root) return;
    var sso = Boolean(res && res.ssoRequired);
    var msg = sso
      ? 'Sign in with Microsoft 365 SSO or connect via LAN to view the Daily Morning Report.'
      : ('Morning report endpoint unavailable (' + escapeHtml(res && res.error ? res.error : 'Offline') + ').');

    root.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">' +
        '<div style="min-width:0;">' +
          '<div style="display:flex;align-items:center;gap:8px;">' +
            '<span class="dropdown-dot" style="background-color:#f59e0b;box-shadow:0 0 8px #f59e0b;"></span>' +
            '<h2 style="margin:0;font-size:1.05rem;font-weight:800;color:#f8fafc;">Daily Morning Report</h2>' +
          '</div>' +
          '<div style="font-size:0.78rem;color:#94a3b8;margin-top:4px;word-break:break-word;">' + msg + '</div>' +
        '</div>' +
        '<button type="button" class="btn btn-secondary" id="btn-retry-morning-report" style="font-size:0.74rem;padding:5px 12px;">Retry</button>' +
      '</div>';

    var btn = document.getElementById('btn-retry-morning-report');
    if (btn) {
      btn.addEventListener('click', function () {
        loadAndRender();
      });
    }
  }

  async function loadAndRender() {
    if (fetching) return;
    fetching = true;
    try {
      var res = await fetchMorningReport();
      if (res.ok) {
        renderReport(res.data);
      } else {
        renderOffline(res);
      }
    } catch (_err) {
      renderOffline({ ok: false, error: 'Unexpected error' });
    } finally {
      fetching = false;
    }
  }

  function init() {
    if (!getRoot()) return;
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
