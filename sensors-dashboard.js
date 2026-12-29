/* ==========================================================================
 * Digital Resolve Homelab Sensor Dashboard (sensors-dashboard.js)
 * Isolated standalone module for sensors.html — zero app.js / styles.css impact.
 * Consumes NUC Homelab Sensor Engine (https://sensors-lan.digitalresolve.ca
 * or LAN :8097) which automatically merges live PRTG sensors when activated.
 * ========================================================================== */
(function () {
  'use strict';

  var CACHE_KEY = 'dr_sensors_cache_v1';
  var REFRESH_MS = 15000;

  var state = {
    apiBase: null,
    online: false,
    autoRefresh: true,
    data: null,
    groupFilter: 'all',
    sourceFilter: 'all',
    query: '',
    sort: 'status',
    timerId: null
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getCandidates() {
    var list = ['https://sensors-lan.digitalresolve.ca'];
    if (window.location && window.location.protocol === 'http:') {
      list.push('http://192.168.2.35:8097');
    }
    return list;
  }

  function fetchWithTimeout(url, opts, ms) {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, ms || 4500) : null;
    var reqOpts = Object.assign({}, opts || {});
    if (ctrl) reqOpts.signal = ctrl.signal;
    return fetch(url, reqOpts).finally(function () {
      if (tid) clearTimeout(tid);
    });
  }

  function loadCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_e) {
      return null;
    }
  }

  function saveCache(payload) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
    } catch (_e) {}
  }

  async function discoverApi() {
    var list = getCandidates();
    for (var i = 0; i < list.length; i++) {
      try {
        var r = await fetchWithTimeout(list[i] + '/health', { cache: 'no-store' }, 3500);
        if (r.ok) {
          var j = await r.json().catch(function () { return null; });
          if (j && j.status === 'ok') {
            state.apiBase = list[i];
            state.online = true;
            return true;
          }
        }
      } catch (_e) {}
    }
    state.online = false;
    return false;
  }

  function buildSparklineSvg(points, status) {
    var arr = Array.isArray(points) ? points.filter(function (v) { return typeof v === 'number' && !isNaN(v); }) : [];
    var stroke = status === 'down' ? '#f87171' : (status === 'warn' ? '#fbbf24' : (status === 'paused' ? '#64748b' : '#34d399'));
    if (arr.length < 2) {
      var flatY = 11;
      return '<svg class="sns-spark" viewBox="0 0 88 22" width="88" height="22" aria-hidden="true">' +
        '<line x1="2" y1="' + flatY + '" x2="86" y2="' + flatY + '" stroke="' + stroke + '" stroke-width="1.8" stroke-dasharray="3 2" opacity="0.7" />' +
        '</svg>';
    }
    var min = Math.min.apply(null, arr);
    var max = Math.max.apply(null, arr);
    var span = (max - min) || 1;
    var w = 88, h = 22, pad = 3;
    var coords = arr.map(function (v, idx) {
      var x = pad + (idx / (arr.length - 1)) * (w - pad * 2);
      var y = h - pad - ((v - min) / span) * (h - pad * 2);
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    var last = arr[arr.length - 1];
    var lx = (w - pad).toFixed(1);
    var ly = (h - pad - ((last - min) / span) * (h - pad * 2)).toFixed(1);
    return '<svg class="sns-spark" viewBox="0 0 88 22" width="88" height="22" aria-hidden="true">' +
      '<polyline fill="none" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" points="' + coords + '" />' +
      '<circle cx="' + lx + '" cy="' + ly + '" r="2.2" fill="' + stroke + '" />' +
      '</svg>';
  }

  function statusRank(st) {
    if (st === 'down') return 0;
    if (st === 'warn') return 1;
    if (st === 'paused') return 2;
    return 3;
  }

  function statusLabel(st) {
    if (st === 'down') return 'DOWN';
    if (st === 'warn') return 'WARN';
    if (st === 'paused') return 'PAUSED';
    return 'UP';
  }

  function renderKpisAndBanner() {
    var d = state.data;
    if (!d) return;
    var c = d.counts || { up: 0, warn: 0, down: 0, paused: 0, total: 0, nativeCount: 0, prtgCount: 0 };
    var prtg = d.prtg || { connected: false, staged: false, sensorCount: 0, freewareCap: 100 };

    var el = function (id) { return document.getElementById(id); };
    if (el('sns-kpi-up')) el('sns-kpi-up').textContent = String(c.up);
    if (el('sns-kpi-up-sub')) el('sns-kpi-up-sub').textContent = 'of ' + c.total + ' monitored sensors';
    if (el('sns-kpi-warn')) el('sns-kpi-warn').textContent = String(c.warn);
    if (el('sns-kpi-down')) el('sns-kpi-down').textContent = String(c.down);
    if (el('sns-kpi-lat')) el('sns-kpi-lat').textContent = Number(d.avgLatencyMs || 0).toFixed(1) + ' ms';
    if (el('sns-kpi-lat-sub')) el('sns-kpi-lat-sub').textContent = (d.pollIntervalSec || 30) + 's sweep • ' + (state.online ? 'Live' : 'Cached');

    var pill = el('sns-status-pill');
    if (pill) {
      if (state.online) {
        pill.textContent = 'Live • ' + state.apiBase.replace(/^https?:\/\//, '');
        pill.className = 'item-tag online';
      } else {
        pill.textContent = 'Offline Cache • Connect LAN/Tailscale';
        pill.className = 'item-tag';
      }
    }

    var syncEl = el('sns-last-sync');
    if (syncEl && d.generatedAt) {
      try {
        syncEl.textContent = 'Updated ' + new Date(d.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      } catch (_e) {
        syncEl.textContent = 'Updated ' + d.generatedAt;
      }
    }

    var banner = el('sns-prtg-banner');
    var bannerDot = el('sns-prtg-dot');
    var bannerTitle = el('sns-prtg-title');
    var bannerSub = el('sns-prtg-sub');
    var bannerTag = el('sns-prtg-tag');
    var prtgBtn = el('sns-btn-prtg-ui');
    if (prtgBtn) {
      prtgBtn.style.display = prtg.connected ? 'inline-flex' : 'none';
      if (prtg.connected) {
        prtgBtn.style.borderColor = 'rgba(16, 185, 129, 0.5)';
        prtgBtn.style.color = '#6ee7b7';
      }
    }
    if (banner && bannerTitle && bannerSub && bannerTag) {
      if (prtg.connected) {
        banner.style.borderColor = 'rgba(16, 185, 129, 0.4)';
        if (bannerDot) { bannerDot.style.background = '#10b981'; bannerDot.style.boxShadow = '0 0 8px #10b981'; }
        bannerTitle.textContent = 'PRTG Network Monitor Connected • Side-by-Side Live Merge';
        bannerSub.textContent = 'Showing ' + c.nativeCount + ' native sensors + ' + prtg.sensorCount + ' PRTG sensors (' + prtg.sensorCount + ' / ' + (prtg.freewareCap || 100) + ' Freeware cap).';
        bannerTag.textContent = 'PRTG Live (' + prtg.sensorCount + '/100)';
        bannerTag.className = 'item-tag online';
      } else {
        banner.style.borderColor = 'rgba(56, 189, 248, 0.35)';
        if (bannerDot) { bannerDot.style.background = '#38bdf8'; bannerDot.style.boxShadow = '0 0 8px #38bdf8'; }
        bannerTitle.textContent = 'Native Sensor Engine Active (' + c.nativeCount + ' Live Sensors) • PRTG 26.4 Staged on NUC';
        bannerSub.textContent = 'Run Install-PRTGWithKey.ps1 on NUC with your free Paessler Trial/Freeware key to merge PRTG sensors side-by-side here automatically.';
        bannerTag.textContent = prtg.staged ? 'PRTG Ready' : 'Native Mode';
        bannerTag.className = 'item-tag';
      }
    }
  }

  function renderFilterPills() {
    var host = document.getElementById('sns-filter-pills');
    if (!host || !state.data) return;
    var groups = Array.isArray(state.data.groups) ? state.data.groups : [];
    var items = [
      { key: 'all', label: 'All Sensors' },
      { key: 'issues', label: 'Issues Only' }
    ].concat(groups.map(function (g) { return { key: g, label: g }; }));

    host.innerHTML = items.map(function (it) {
      var active = state.groupFilter === it.key;
      return '<button type="button" class="sns-pill' + (active ? ' active' : '') + '" data-sns-group="' + esc(it.key) + '" aria-pressed="' + active + '">' + esc(it.label) + '</button>';
    }).join('');

    host.querySelectorAll('[data-sns-group]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.groupFilter = btn.getAttribute('data-sns-group') || 'all';
        renderFilterPills();
        renderDevices();
      });
    });
  }

  function getFilteredSensors() {
    if (!state.data || !Array.isArray(state.data.sensors)) return [];
    var q = state.query.trim().toLowerCase();
    var rows = state.data.sensors.filter(function (s) {
      if (state.groupFilter === 'issues' && s.status !== 'down' && s.status !== 'warn') return false;
      if (state.groupFilter !== 'all' && state.groupFilter !== 'issues' && s.group !== state.groupFilter) return false;
      if (state.sourceFilter === 'prtg' && s.source !== 'prtg') return false;
      if (state.sourceFilter === 'native' && s.source === 'prtg') return false;
      if (q) {
        var hay = ((s.name || '') + ' ' + (s.device || '') + ' ' + (s.group || '') + ' ' + (s.host || '') + ' ' + (s.message || '') + ' ' + (s.source || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    rows.sort(function (a, b) {
      if (state.sort === 'status') {
        return statusRank(a.status) - statusRank(b.status) || String(a.device).localeCompare(String(b.device)) || String(a.name).localeCompare(String(b.name));
      }
      if (state.sort === 'latency') {
        return (Number(b.latencyMs || -1) - Number(a.latencyMs || -1)) || String(a.name).localeCompare(String(b.name));
      }
      if (state.sort === 'name') {
        return String(a.name).localeCompare(String(b.name));
      }
      return String(a.group).localeCompare(String(b.group)) || String(a.device).localeCompare(String(b.device)) || String(a.name).localeCompare(String(b.name));
    });
    return rows;
  }

  function renderDevices() {
    var grid = document.getElementById('sns-devices-grid');
    var countEl = document.getElementById('sns-visible-count');
    if (!grid) return;

    var rows = getFilteredSensors();
    if (countEl) countEl.textContent = rows.length + ' sensors';

    if (!rows.length) {
      grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:34px;color:#94a3b8;font-size:0.86rem;">No sensors match the current filter.</div>';
      return;
    }

    var byDevice = {};
    var devOrder = [];
    rows.forEach(function (s) {
      var key = s.group + '||' + s.device;
      if (!byDevice[key]) {
        byDevice[key] = { group: s.group, device: s.device, host: s.host, source: s.source, sensors: [] };
        devOrder.push(key);
      }
      byDevice[key].sensors.push(s);
    });

    grid.innerHTML = devOrder.map(function (key) {
      var bucket = byDevice[key];
      var downCnt = bucket.sensors.filter(function (x) { return x.status === 'down'; }).length;
      var warnCnt = bucket.sensors.filter(function (x) { return x.status === 'warn'; }).length;
      var cardBorder = downCnt > 0 ? 'rgba(239,68,68,0.48)' : (warnCnt > 0 ? 'rgba(245,158,11,0.42)' : 'rgba(56,189,248,0.22)');
      var srcTag = bucket.source === 'prtg'
        ? '<span class="sns-src-pill prtg">PRTG</span>'
        : '<span class="sns-src-pill">NATIVE</span>';

      var sensorHtml = bucket.sensors.map(function (s) {
        var uptimeTxt = (typeof s.uptime24h === 'number') ? (s.uptime24h.toFixed(1) + '%') : '--';
        return '<div class="sns-sensor-row">' +
          '<div class="sns-s-left">' +
            '<span class="sns-dot sns-st-' + esc(s.status) + '"></span>' +
            '<div class="sns-s-meta">' +
              '<div class="sns-s-name">' + esc(s.name) + '</div>' +
              '<div class="sns-s-msg">' + esc(s.message || '') + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="sns-s-right">' +
            buildSparklineSvg(s.sparkline, s.status) +
            '<div class="sns-s-valwrap">' +
              '<span class="sns-s-val mono">' + esc(s.value || '--') + '</span>' +
              '<span class="sns-s-up mono">24h: ' + esc(uptimeTxt) + ' &bull; ' + statusLabel(s.status) + '</span>' +
            '</div>' +
          '</div>' +
        '</div>';
      }).join('');

      return '<section class="sns-dev-card" style="border-color:' + cardBorder + ';">' +
        '<div class="sns-dev-head">' +
          '<div>' +
            '<div class="sns-dev-group">' + esc(bucket.group) + '</div>' +
            '<h3 class="sns-dev-title">' + esc(bucket.device) + ' <span class="sns-dev-host mono">' + esc(bucket.host) + '</span></h3>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">' +
            srcTag +
            '<span class="sns-dev-cnt mono">' + bucket.sensors.length + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="sns-sensor-list">' + sensorHtml + '</div>' +
      '</section>';
    }).join('');
  }

  async function loadSensors(forceDiscover) {
    if (forceDiscover || !state.online) {
      await discoverApi();
    }
    if (state.online && state.apiBase) {
      try {
        var r = await fetchWithTimeout(state.apiBase + '/api/sensors', { cache: 'no-store' }, 5500);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var json = await r.json();
        if (json && Array.isArray(json.sensors)) {
          state.data = json;
          saveCache(json);
        }
      } catch (_e) {
        state.online = false;
      }
    }
    if (!state.online && !state.data) {
      var cached = loadCache();
      if (cached && Array.isArray(cached.sensors)) {
        state.data = cached;
      }
    }
    renderKpisAndBanner();
    renderFilterPills();
    renderDevices();
  }

  function bindControls() {
    var search = document.getElementById('sns-search-input');
    if (search) {
      search.addEventListener('input', function () {
        state.query = search.value || '';
        renderDevices();
      });
    }
    var source = document.getElementById('sns-source-select');
    if (source) {
      source.addEventListener('change', function () {
        state.sourceFilter = source.value || 'all';
        renderDevices();
      });
    }
    var sort = document.getElementById('sns-sort-select');
    if (sort) {
      sort.addEventListener('change', function () {
        state.sort = sort.value || 'status';
        renderDevices();
      });
    }
    var btnRef = document.getElementById('sns-btn-refresh');
    if (btnRef) {
      btnRef.addEventListener('click', function () {
        loadSensors(true);
      });
    }
    var btnAuto = document.getElementById('sns-btn-auto');
    if (btnAuto) {
      btnAuto.addEventListener('click', function () {
        state.autoRefresh = !state.autoRefresh;
        btnAuto.textContent = state.autoRefresh ? 'Auto: 15s' : 'Auto: Paused';
        btnAuto.setAttribute('aria-pressed', String(state.autoRefresh));
      });
    }
  }

  function initSensorsDashboard() {
    if (!document.getElementById('sns-devices-grid')) return;
    bindControls();
    loadSensors(true);
    state.timerId = setInterval(function () {
      if (state.autoRefresh && !document.hidden) loadSensors(false);
    }, REFRESH_MS);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSensorsDashboard);
  } else {
    initSensorsDashboard();
  }
})();
