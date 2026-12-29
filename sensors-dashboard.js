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

  function fmtTB(gb) {
    var v = Number(gb || 0);
    return (v >= 1000) ? ((v / 1024).toFixed(2) + ' TB') : (v.toFixed(1) + ' GB');
  }

  function storageBarColor(pct) {
    if (pct < 15) return '#ef4444';
    if (pct < 30) return '#f59e0b';
    return '#10b981';
  }

  function fmtSpeed(kbs) {
    var v = Number(kbs || 0);
    return (v >= 1024) ? ((v / 1024).toFixed(2) + ' MB/s') : (v.toFixed(1) + ' KB/s');
  }

  function renderQbitPanel() {
    var panel = document.getElementById('sns-qbit-panel');
    if (!panel) return;
    var q = state.data && state.data.qbitSummary;
    if (!q) {
      panel.style.display = 'none';
      return;
    }
    panel.style.display = 'block';

    var online = !!q.online;
    var active = Number(q.activeDownloads || 0);
    var target = Number(q.targetActive || 4);
    var stalled = Number(q.stalledDownloads || 0);
    var dlKBs = Number(q.dlSpeedKBs || 0);
    var ulKBs = Number(q.ulSpeedKBs || 0);
    var total = Number(q.totalTorrents || 0);

    var isHealthy = online && active >= target && stalled === 0;
    var badgeCls = !online ? 'down' : (isHealthy ? 'ok' : 'warn');
    var badgeTxt = !online ? 'OFFLINE' : (isHealthy ? 'HEALTHY' : 'FLAG');
    panel.className = 'sns-qbit-panel' + (!online ? ' is-down' : (!isHealthy ? ' is-warn' : ''));

    var segTotal = Math.max(target, Math.min(8, active));
    var segOnCls = !online ? 'on-down' : (active >= target ? 'on-ok' : (active > 0 ? 'on-warn' : 'on-down'));
    var segsHtml = '';
    for (var i = 0; i < segTotal; i++) {
      segsHtml += '<div class="sns-qb-seg' + (i < active ? (' ' + segOnCls) : '') + '"></div>';
    }
    var activeColor = !online ? '#f87171' : (active >= target ? '#34d399' : '#fbbf24');

    var dlMBs = dlKBs / 1024;
    var dlPct = Math.max(0, Math.min(100, (dlMBs / 20) * 100));
    var stallCls = (!online || stalled > 0) ? 'bad' : 'ok';
    var stallTxt = !online ? 'Offline' : (stalled + ' Stalled');

    var vips = Array.isArray(q.vipActive) ? q.vipActive : [];
    var vipHtml = '';
    if (!online) {
      vipHtml = '<div class="sns-qb-sub" style="color:#f87171;">qBittorrent API unreachable (:8081)</div>';
    } else if (!vips.length) {
      vipHtml = '<div class="sns-qb-sub" style="color:#34d399;font-weight:600;">All VIP downloads complete</div>';
    } else {
      vipHtml = '<div class="sns-qb-vip-list">' + vips.map(function (v) {
        var pct = Math.max(0, Math.min(100, Number(v.progress || 0)));
        var st = String(v.state || '');
        var isStalled = /stalled|queued/i.test(st);
        return '<div class="sns-qb-vip-item">' +
          '<div class="sns-qb-vip-top">' +
            '<span class="sns-qb-vip-name" title="' + esc(v.name) + '">' + esc(v.name) + '</span>' +
            '<span class="sns-qb-vip-state mono' + (isStalled ? ' stalled' : '') + '">' + esc(st || 'DL') + '</span>' +
          '</div>' +
          '<div class="sns-qb-vip-bar"><div class="sns-qb-vip-fill" style="width:' + Math.max(2, pct).toFixed(1) + '%"></div></div>' +
          '<div class="sns-qb-vip-meta mono"><span>' + pct.toFixed(1) + '%</span><span>' + esc(fmtSpeed(v.dlKBs)) + '</span></div>' +
        '</div>';
      }).join('') + '</div>';
    }

    panel.innerHTML =
      '<div class="sns-qb-head">' +
        '<div class="sns-qb-title-wrap">' +
          '<h2 class="sns-qb-title">BitTorrent Swarm &amp; VIP Downloads</h2>' +
          '<span class="sns-qb-badge mono ' + badgeCls + '">' + badgeTxt + '</span>' +
          '<span class="sns-qb-alert mono">' + esc(q.alertMsg || '') + '</span>' +
        '</div>' +
        '<div class="sns-qb-actions">' +
          '<a href="https://torrents-lan.digitalresolve.ca/" target="_blank" rel="noopener noreferrer" class="btn btn-secondary" style="font-size:0.74rem;padding:4px 10px;">Open qBittorrent &nearr;</a>' +
        '</div>' +
      '</div>' +
      '<div class="sns-qb-grid">' +
        '<div class="sns-qb-card">' +
          '<div class="sns-qb-kicker"><span>Active Downloads Target</span><span class="mono">' + esc(total) + ' total</span></div>' +
          '<div class="sns-qb-big mono" style="color:' + activeColor + '">' + esc(active) + ' / ' + esc(target) + ' min</div>' +
          '<div class="sns-qb-segs" aria-label="Active downloads gauge">' + segsHtml + '</div>' +
          '<div class="sns-qb-sub">Minimum 4 concurrent active downloads enforced (forcedDL / downloading / metaDL)</div>' +
        '</div>' +
        '<div class="sns-qb-card">' +
          '<div class="sns-qb-kicker"><span>Stalled &amp; Swarm Speed</span><span class="mono">Cap 20 MB/s</span></div>' +
          '<div class="sns-qb-stall-row">' +
            '<span class="sns-qb-stall-pill mono ' + stallCls + '">' + esc(stallTxt) + '</span>' +
            '<span class="mono" style="font-size:1.05rem;font-weight:800;color:#38bdf8;">' + esc(dlMBs.toFixed(2)) + ' MB/s</span>' +
          '</div>' +
          '<div class="sns-qb-spd-track"><div class="sns-qb-spd-fill" style="width:' + dlPct.toFixed(1) + '%"></div></div>' +
          '<div class="sns-qb-sub mono">DL: ' + esc(fmtSpeed(dlKBs)) + ' &bull; UL: ' + esc(fmtSpeed(ulKBs)) + '</div>' +
        '</div>' +
        '<div class="sns-qb-card">' +
          '<div class="sns-qb-kicker"><span>VIP: tabby noname</span><span class="mono">' + esc(vips.length) + ' active</span></div>' +
          vipHtml +
        '</div>' +
      '</div>';
  }

  function renderStoragePanel() {
    var panel = document.getElementById('sns-storage-panel');
    if (!panel) return;
    var ss = state.data && state.data.storageSummary;
    if (!ss || !ss.overall || !Array.isArray(ss.nodes)) {
      panel.style.display = 'none';
      return;
    }
    panel.style.display = 'block';
    var ov = ss.overall;
    var freePct = Number(ov.freePct || 0);
    var r = 52;
    var circ = 2 * Math.PI * r;
    var dash = (Math.max(0, Math.min(100, freePct)) / 100) * circ;
    var ringColor = storageBarColor(freePct);
    var nodeColors = { nuc: '#38bdf8', desktop: '#10b981', qnap: '#f59e0b' };

    var pillsHtml = ss.nodes.map(function (n) {
      var col = nodeColors[n.id] || '#38bdf8';
      var shortLbl = n.id === 'nuc' ? 'NUC' : (n.id === 'desktop' ? 'Desktop' : 'QNAP');
      return '<span class="sns-sp-pill mono"><span class="sns-sp-dot" style="background:' + col + '"></span>' +
        esc(shortLbl) + ': ' + esc(fmtTB(n.freeGB)) + '</span>';
    }).join('');

    var donutCard =
      '<div class="sns-sp-card">' +
        '<div class="sns-sp-donut-wrap">' +
          '<svg viewBox="0 0 132 132" width="124" height="124" style="flex-shrink:0" aria-label="Overall Free Storage Ring">' +
            '<circle cx="66" cy="66" r="' + r + '" fill="none" stroke="rgba(255,255,255,0.09)" stroke-width="13" />' +
            '<circle cx="66" cy="66" r="' + r + '" fill="none" stroke="' + ringColor + '" stroke-width="13" stroke-linecap="round" ' +
              'stroke-dasharray="' + dash.toFixed(1) + ' ' + circ.toFixed(1) + '" transform="rotate(-90 66 66)" />' +
            '<text x="66" y="63" text-anchor="middle" fill="#f8fafc" font-size="21" font-weight="800" class="mono">' + freePct.toFixed(1) + '%</text>' +
            '<text x="66" y="81" text-anchor="middle" fill="#94a3b8" font-size="10" font-weight="700">FREE</text>' +
          '</svg>' +
          '<div class="sns-sp-donut-meta">' +
            '<div style="font-size:0.7rem;text-transform:uppercase;letter-spacing:0.55px;color:#94a3b8;font-weight:700;">Overall Free Storage</div>' +
            '<div class="sns-sp-big-tb mono">' + esc((Number(ov.freeGB || 0) / 1024).toFixed(2)) + ' TB Free</div>' +
            '<div class="sns-sp-big-sub mono">of ' + esc((Number(ov.totalGB || 0) / 1024).toFixed(2)) + ' TB Total (' + esc((Number(ov.usedGB || 0) / 1024).toFixed(2)) + ' TB Used)</div>' +
            '<div class="sns-sp-pills">' + pillsHtml + '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var nodesHtml = ss.nodes.map(function (n) {
      var sleepTag = (n.id === 'desktop' && n.online === false) ? '<span class="sns-sp-badge">Asleep (Cached)</span>' : '';
      var drvsHtml = (n.drives || []).map(function (drv) {
        var fp = Number(drv.freePct || 0);
        var fc = storageBarColor(fp);
        return '<div class="sns-sp-drv">' +
          '<div class="sns-sp-drv-top">' +
            '<span class="sns-sp-drv-lbl">' + esc(drv.label) + '</span>' +
            '<span class="mono" style="color:' + fc + '">' + esc(Number(drv.freeGB || 0).toFixed(1)) + ' / ' + esc(Number(drv.totalGB || 0).toFixed(0)) + ' GB (' + fp.toFixed(1) + '%)</span>' +
          '</div>' +
          '<div class="sns-sp-track"><div class="sns-sp-fill" style="width:' + Math.max(2, Math.min(100, fp)).toFixed(1) + '%;background:' + fc + '"></div></div>' +
        '</div>';
      }).join('');
      return '<div class="sns-sp-node">' +
        '<div class="sns-sp-node-hdr"><span>' + esc(n.name) + ' ' + sleepTag + '</span><span class="mono" style="color:#7dd3fc">' + esc(fmtTB(n.freeGB)) + ' free (' + Number(n.freePct || 0).toFixed(1) + '%)</span></div>' +
        drvsHtml +
      '</div>';
    }).join('');

    var hist = Array.isArray(ss.history) ? ss.history : [];
    var histHtml = '';
    if (hist.length >= 2) {
      var vals = hist.map(function (h) { return Number(h.totalFreeGB || 0) / 1024; });
      var mn = Math.min.apply(null, vals);
      var mx = Math.max.apply(null, vals);
      var span = (mx - mn) || 0.5;
      var w = 720, h = 92, padX = 22, padY = 14;
      var coords = vals.map(function (v, idx) {
        var x = padX + (idx / (vals.length - 1)) * (w - padX * 2);
        var y = h - padY - ((v - mn) / span) * (h - padY * 2);
        return x.toFixed(1) + ',' + y.toFixed(1);
      }).join(' ');
      var areaPts = padX + ',' + (h - padY) + ' ' + coords + ' ' + (w - padX) + ',' + (h - padY);
      var dots = vals.map(function (v, idx) {
        var x = padX + (idx / (vals.length - 1)) * (w - padX * 2);
        var y = h - padY - ((v - mn) / span) * (h - padY * 2);
        return '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3" fill="#38bdf8" />';
      }).join('');
      histHtml = '<div class="sns-sp-hist">' +
        '<div class="sns-sp-hist-hdr"><strong style="color:#f8fafc">30-Day Free Storage Trend (TB)</strong><span class="mono">' + esc(hist[0].day) + ' &rarr; ' + esc(hist[hist.length - 1].day) + ' (' + hist.length + 'd) &bull; Min ' + mn.toFixed(2) + ' TB / Max ' + mx.toFixed(2) + ' TB</span></div>' +
        '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" height="92" preserveAspectRatio="none" aria-label="Free Storage Trend">' +
          '<polygon points="' + areaPts + '" fill="rgba(56,189,248,0.16)" />' +
          '<polyline fill="none" stroke="#38bdf8" stroke-width="2.2" points="' + coords + '" />' +
          dots +
        '</svg>' +
      '</div>';
    } else {
      var totF = Number(ov.freeGB || 0) || 1;
      var segs = ss.nodes.map(function (n) {
        var pct = Math.max(0, Number(n.freeGB || 0) / totF * 100);
        var col = nodeColors[n.id] || '#38bdf8';
        return '<div style="width:' + pct.toFixed(1) + '%;background:' + col + '" title="' + esc(n.name + ': ' + Number(n.freeGB || 0).toFixed(1) + ' GB') + '"></div>';
      }).join('');
      var leg = ss.nodes.map(function (n) {
        var pct = Number(n.freeGB || 0) / totF * 100;
        var col = nodeColors[n.id] || '#38bdf8';
        return '<span class="mono" style="display:inline-flex;align-items:center;gap:5px"><span class="sns-sp-dot" style="background:' + col + '"></span>' +
          esc(n.name) + ': ' + Number(n.freeGB || 0).toFixed(1) + ' GB (' + pct.toFixed(1) + '%)</span>';
      }).join('');
      var dy = (hist[0] && hist[0].day) ? hist[0].day : 'today';
      histHtml = '<div class="sns-sp-hist">' +
        '<div class="sns-sp-hist-hdr"><strong style="color:#f8fafc">Free Storage Share by Node</strong><span class="mono">Tracking daily 30-day trend (Day 1 recorded &bull; ' + esc(dy) + ')</span></div>' +
        '<div class="sns-sp-comp-bar">' + segs + '</div>' +
        '<div class="sns-sp-comp-leg">' + leg + '</div>' +
      '</div>';
    }

    panel.innerHTML =
      '<div class="sns-sp-head">' +
        '<h2 class="sns-sp-title">Homelab Storage Capacity &amp; Free Space</h2>' +
        '<span class="sns-sp-sub mono">NUC + Desktop + QNAP RAID5 &bull; Green &ge;30% | Amber 15-29% | Red &lt;15%</span>' +
      '</div>' +
      '<div class="sns-sp-grid">' +
        donutCard +
        '<div class="sns-sp-card"><div class="sns-sp-nodes">' + nodesHtml + '</div></div>' +
      '</div>' +
      histHtml;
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
    renderQbitPanel();
    renderStoragePanel();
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

    var wbClockTimer = null;
    var wbEnteredFullscreen = false;

    function updateWallboardClock() {
      var clk = document.getElementById('sns-wallboard-clock');
      if (!clk) return;
      try {
        clk.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      } catch (_e) {
        clk.textContent = new Date().toTimeString().slice(0, 8);
      }
    }

    function setWallboardMode(active) {
      if (active) {
        document.body.classList.add('sns-wallboard');
        updateWallboardClock();
        if (!wbClockTimer) {
          wbClockTimer = setInterval(updateWallboardClock, 1000);
        }
        try {
          if (document.documentElement && document.documentElement.requestFullscreen && !document.fullscreenElement) {
            var p = document.documentElement.requestFullscreen();
            if (p && typeof p.then === 'function') {
              p.then(function () { wbEnteredFullscreen = true; }).catch(function () { wbEnteredFullscreen = false; });
            }
          }
        } catch (_e) {
          wbEnteredFullscreen = false;
        }
      } else {
        document.body.classList.remove('sns-wallboard');
        wbEnteredFullscreen = false;
        if (wbClockTimer) {
          clearInterval(wbClockTimer);
          wbClockTimer = null;
        }
        try {
          if (document.fullscreenElement && document.exitFullscreen) {
            var ep = document.exitFullscreen();
            if (ep && typeof ep.catch === 'function') ep.catch(function () {});
          }
        } catch (_e2) {}
      }
    }

    var btnWallboard = document.getElementById('sns-btn-wallboard');
    if (btnWallboard) {
      btnWallboard.addEventListener('click', function () {
        setWallboardMode(!document.body.classList.contains('sns-wallboard'));
      });
    }
    var btnExitWallboard = document.getElementById('sns-btn-exit-wallboard');
    if (btnExitWallboard) {
      btnExitWallboard.addEventListener('click', function () {
        setWallboardMode(false);
      });
    }
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && document.body.classList.contains('sns-wallboard')) {
        setWallboardMode(false);
      }
    });
    document.addEventListener('fullscreenchange', function () {
      if (document.fullscreenElement) {
        wbEnteredFullscreen = true;
      } else if (wbEnteredFullscreen && document.body.classList.contains('sns-wallboard')) {
        setWallboardMode(false);
      }
    });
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
