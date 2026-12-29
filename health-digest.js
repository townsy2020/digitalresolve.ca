/* ==========================================================================
 * Live 24h Error Health Digest & Automated DR Verifier Widget (Isolated Module)
 * Read-only consumer of /api/health-digest (index.html & uptime.html).
 * ========================================================================== */
(function () {
  'use strict';

  var CONTAINER_ID = 'homelab-health-digest-card';
  var REFRESH_MS = 90000;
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

  async function fetchHealthDigest() {
    var bases = getApiBases();
    var lastErr = null;
    for (var i = 0; i < bases.length; i++) {
      var url = bases[i] + '/api/health-digest';
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, 4500) : null;
      try {
        var opts = { method: 'GET', cache: 'no-store', credentials: getCredentialsMode(url) };
        if (ctrl) opts.signal = ctrl.signal;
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
        if (data && typeof data === 'object' && ('issueCount' in data || 'drStatus' in data)) {
          return { ok: true, data: data };
        }
        lastErr = 'Invalid payload';
      } catch (err) {
        if (tid) clearTimeout(tid);
        lastErr = err && err.message ? err.message : 'Network error';
      }
    }
    return { ok: false, error: lastErr || 'Unavailable' };
  }

  function statusPill(st, text) {
    var bg = 'rgba(16,185,129,0.16)';
    var bd = 'rgba(16,185,129,0.4)';
    var fg = '#6ee7b7';
    if (st === 'warn' || st === 'degraded') {
      bg = 'rgba(245,158,11,0.16)';
      bd = 'rgba(245,158,11,0.4)';
      fg = '#fcd34d';
    } else if (st === 'fail' || st === 'critical') {
      bg = 'rgba(239,68,68,0.16)';
      bd = 'rgba(239,68,68,0.45)';
      fg = '#fca5a5';
    } else if (st === 'missing' || st === 'unknown') {
      bg = 'rgba(148,163,184,0.14)';
      bd = 'rgba(148,163,184,0.35)';
      fg = '#cbd5e1';
    }
    return '<span style="display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:0.7rem;font-weight:700;background:' + bg + ';border:1px solid ' + bd + ';color:' + fg + ';">' + escapeHtml(text) + '</span>';
  }

  function renderDigest(d) {
    var root = document.getElementById(CONTAINER_ID);
    if (!root) return;

    var issueCount = Number(d.issueCount || 0);
    var drStatus = String(d.drStatus || 'unknown').toLowerCase();
    var overallStatus = issueCount === 0 && drStatus === 'pass' ? 'pass' : (Number(d.drFail || 0) > 0 ? 'fail' : 'warn');
    var overallLabel = issueCount === 0 ? '0 Real Errors (24h)' : (issueCount + ' Active Issue' + (issueCount === 1 ? '' : 's') + ' (24h)');

    var failedTasks = Array.isArray(d.failedTasks) ? d.failedTasks : [];
    var incompleteRuns = Array.isArray(d.incompleteRuns) ? d.incompleteRuns : [];
    var logErrors = Array.isArray(d.logErrors) ? d.logErrors : [];
    var drChecks = Array.isArray(d.drChecks) ? d.drChecks : [];

    var incompleteHtml = '';
    if (incompleteRuns.length > 0) {
      for (var ir = 0; ir < incompleteRuns.length; ir++) {
        var inc = incompleteRuns[ir];
        var incBadge = inc.recovered
          ? '<span style="font-size:0.64rem;padding:1px 6px;border-radius:999px;background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.35);color:#6ee7b7;">Recovered</span>'
          : '<span style="font-size:0.64rem;padding:1px 6px;border-radius:999px;background:rgba(239,68,68,0.18);border:1px solid rgba(239,68,68,0.45);color:#fca5a5;">' + escapeHtml(inc.reason || 'INCOMPLETE') + '</span>';
        incompleteHtml +=
          '<div style="padding:7px 9px;border-radius:6px;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.32);font-size:0.74rem;margin-top:6px;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;color:#fecaca;font-weight:600;">' +
              '<span>' + escapeHtml(inc.host) + ' / ' + escapeHtml(inc.script) + ' ' + incBadge + '</span>' +
              '<span style="color:#fca5a5;font-family:var(--font-mono,monospace);">started ' + escapeHtml(inc.startedAt || '--') + '</span>' +
            '</div>' +
            '<div style="color:#e2e8f0;margin-top:3px;font-size:0.71rem;">' + escapeHtml(inc.detail || '') + '</div>' +
          '</div>';
      }
    }

    var tasksHtml = '';
    if (failedTasks.length === 0) {
      tasksHtml = '<div style="font-size:0.76rem;color:#6ee7b7;padding:6px 8px;border-radius:6px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.2);">All ' + Number(d.tasksScanned || 0) + ' monitored homelab tasks succeeded in the last 24h.</div>';
    } else {
      for (var t = 0; t < failedTasks.length; t++) {
        var tk = failedTasks[t];
        tasksHtml +=
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:6px;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.28);font-size:0.75rem;">' +
          '<span style="color:#fecaca;font-weight:600;">' + escapeHtml(tk.host) + ' / ' + escapeHtml(tk.taskName) + '</span>' +
          '<span style="color:#fca5a5;font-family:var(--font-mono,monospace);">exit ' + escapeHtml(tk.exitCode) + ' &bull; ' + escapeHtml(tk.lastRun) + '</span>' +
          '</div>';
      }
    }

    var logsHtml = '';
    if (logErrors.length === 0) {
      logsHtml = '<div style="font-size:0.76rem;color:#6ee7b7;padding:6px 8px;border-radius:6px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.2);">0 real errors across ' + safeNum(d.logsScanned, 0) + ' operational logs (24h).</div>';
    } else {
      var shownLogs = logErrors.slice(0, 6);
      for (var l = 0; l < shownLogs.length; l++) {
        var le = shownLogs[l];
        var recBadge = le.recovered
          ? ' <span style="font-size:0.64rem;padding:1px 6px;border-radius:999px;background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.35);color:#6ee7b7;margin-left:6px;">Self-Recovered</span>'
          : ' <span style="font-size:0.64rem;padding:1px 6px;border-radius:999px;background:rgba(239,68,68,0.16);border:1px solid rgba(239,68,68,0.38);color:#fca5a5;margin-left:6px;">Active Blocker</span>';
        logsHtml +=
          '<div style="padding:6px 8px;border-radius:6px;background:rgba(15,23,42,0.65);border:1px solid ' + (le.recovered ? 'rgba(148,163,184,0.22)' : 'rgba(245,158,11,0.32)') + ';font-size:0.74rem;">' +
          '<div style="display:flex;justify-content:space-between;gap:8px;color:' + (le.recovered ? '#cbd5e1' : '#fcd34d') + ';font-weight:600;align-items:center;">' +
            '<span>' + escapeHtml(le.host) + ' / ' + escapeHtml(le.log) + recBadge + '</span>' +
            '<span>&times;' + safeNum(le.count, 1) + (le.lastAt ? ' &bull; ' + escapeHtml(le.lastAt) : '') + '</span>' +
          '</div>' +
          '<div style="color:#cbd5e1;margin-top:3px;font-family:var(--font-mono,monospace);font-size:0.7rem;word-break:break-word;">' + escapeHtml(le.sample || '') + '</div>' +
          (le.hint ? '<div style="color:#7dd3fc;margin-top:3px;font-size:0.69rem;">Fix hint: ' + escapeHtml(le.hint) + '</div>' : '') +
          '</div>';
      }
    }

    // Group DR checks cleanly by category
    var cats = { sqlite: { ok: 0, tot: 0 }, backup: { ok: 0, tot: 0 }, tls: { ok: 0, tot: 0 }, sso: { ok: 0, tot: 0 } };
    var drAlerts = [];
    for (var c = 0; c < drChecks.length; c++) {
      var ck = drChecks[c];
      var cat = String(ck.category || '').toLowerCase();
      if (cats[cat]) {
        if (ck.status !== 'missing') cats[cat].tot++;
        if (ck.status === 'pass') cats[cat].ok++;
      }
      if (ck.status === 'warn' || ck.status === 'fail') {
        drAlerts.push(ck);
      }
    }

    var drAlertHtml = '';
    for (var a = 0; a < drAlerts.length; a++) {
      var al = drAlerts[a];
      drAlertHtml +=
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 8px;border-radius:6px;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.28);font-size:0.73rem;margin-top:6px;">' +
        '<span style="color:#fde68a;font-weight:600;">' + escapeHtml(al.name) + '</span>' +
        '<span style="color:#cbd5e1;">' + escapeHtml(al.detail || al.status) + '</span>' +
        '</div>';
    }

    root.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">' +
        '<div>' +
          '<h3 style="margin:0;font-size:1.05rem;color:#f8fafc;">24h Real-Error Health Digest &amp; Automated DR Drill</h3>' +
          '<div style="font-size:0.76rem;color:#94a3b8;margin-top:2px;">Noise-filtered Desktop &amp; NUC audit &bull; ' + safeNum(d.tasksScanned, 0) + ' tasks &bull; ' + safeNum(d.logsScanned, 0) + ' logs' + (d.logStorageMB != null && isFinite(Number(d.logStorageMB)) ? (' (' + Number(d.logStorageMB).toFixed(1) + ' MB capped)') : '') + ' &bull; Updated ' + escapeHtml(fmtRel(d.generatedAt)) + '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
          statusPill(overallStatus, overallLabel) +
          statusPill(drStatus, 'DR: ' + safeNum(d.drPass, 0) + ' Pass / ' + safeNum(d.drWarn, 0) + ' Warn / ' + safeNum(d.drFail, 0) + ' Fail') +
          '<button type="button" class="btn btn-secondary" id="btn-refresh-health-digest" style="font-size:0.74rem;padding:4px 10px;">Refresh</button>' +
        '</div>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px;margin-bottom:14px;">' +
        '<div style="background:rgba(15,23,42,0.65);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:10px 12px;">' +
          '<div style="font-size:0.68rem;color:#94a3b8;text-transform:uppercase;">SQLite Integrity</div>' +
          '<div style="font-size:1.05rem;font-weight:700;color:#6ee7b7;margin-top:3px;">' + cats.sqlite.ok + '/' + cats.sqlite.tot + ' OK</div>' +
          '<div style="font-size:0.69rem;color:#64748b;">PRAGMA quick_check</div>' +
        '</div>' +
        '<div style="background:rgba(15,23,42,0.65);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:10px 12px;">' +
          '<div style="font-size:0.68rem;color:#94a3b8;text-transform:uppercase;">Backup Archives</div>' +
          '<div style="font-size:1.05rem;font-weight:700;color:' + (cats.backup.ok === cats.backup.tot ? '#6ee7b7' : '#fcd34d') + ';margin-top:3px;">' + cats.backup.ok + '/' + cats.backup.tot + ' Fresh</div>' +
          '<div style="font-size:0.69rem;color:#64748b;">ZIP &amp; Vault Verified</div>' +
        '</div>' +
        '<div style="background:rgba(15,23,42,0.65);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:10px 12px;">' +
          '<div style="font-size:0.68rem;color:#94a3b8;text-transform:uppercase;">TLS Certificates</div>' +
          '<div style="font-size:1.05rem;font-weight:700;color:#38bdf8;margin-top:3px;">' + cats.tls.ok + '/' + cats.tls.tot + ' Valid</div>' +
          '<div style="font-size:0.69rem;color:#64748b;">Live SslStream Probe</div>' +
        '</div>' +
        '<div style="background:rgba(15,23,42,0.65);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:10px 12px;">' +
          '<div style="font-size:0.68rem;color:#94a3b8;text-transform:uppercase;">CF Access SSO</div>' +
          '<div style="font-size:1.05rem;font-weight:700;color:#a78bfa;margin-top:3px;">' + cats.sso.ok + '/' + cats.sso.tot + ' Gated</div>' +
          '<div style="font-size:0.69rem;color:#64748b;">Zero-Trust Verified</div>' +
        '</div>' +
      '</div>' +
      drAlertHtml +
      (incompleteHtml ? ('<div style="margin-top:12px;"><div style="font-size:0.76rem;font-weight:700;color:#fca5a5;">Incomplete / Hung Scripts Detected (24h: ' + incompleteRuns.length + ')</div>' + incompleteHtml + '</div>') : '') +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:14px;margin-top:14px;">' +
        '<div>' +
          '<div style="font-size:0.76rem;font-weight:700;color:#cbd5e1;margin-bottom:6px;">Scheduled Tasks (24h Failures: ' + failedTasks.length + ')</div>' +
          '<div style="display:flex;flex-direction:column;gap:6px;">' + tasksHtml + '</div>' +
        '</div>' +
        '<div>' +
          '<div style="font-size:0.76rem;font-weight:700;color:#cbd5e1;margin-bottom:6px;">Operational Log Errors (24h Distinct: ' + logErrors.length + ')</div>' +
          '<div style="display:flex;flex-direction:column;gap:6px;">' + logsHtml + '</div>' +
        '</div>' +
      '</div>';

    var btn = document.getElementById('btn-refresh-health-digest');
    if (btn) btn.addEventListener('click', function () { loadAndRender(); });
  }

  function renderOffline(errText) {
    var root = document.getElementById(CONTAINER_ID);
    if (!root) return;
    root.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
        '<div>' +
          '<h3 style="margin:0;font-size:1rem;color:#f8fafc;">24h Real-Error Health Digest &amp; Automated DR Drill</h3>' +
          '<div style="font-size:0.78rem;color:#94a3b8;margin-top:4px;">Health digest telemetry unreachable (' + escapeHtml(errText) + ').</div>' +
        '</div>' +
        '<button type="button" class="btn btn-secondary" id="btn-retry-health-digest" style="font-size:0.75rem;padding:5px 12px;">Retry</button>' +
      '</div>';
    var btn = document.getElementById('btn-retry-health-digest');
    if (btn) btn.addEventListener('click', function () { loadAndRender(); });
  }

  function safeNum(v, fallback) {
    var n = Number(v);
    return isFinite(n) ? n : (fallback != null ? fallback : 0);
  }

  var fetching = false;
  async function loadAndRender() {
    if (fetching) return;
    fetching = true;
    try {
      var res = await fetchHealthDigest();
      if (res.ok) {
        renderDigest(res.data);
      } else {
        renderOffline(res.error);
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
