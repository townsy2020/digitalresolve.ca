/* ==========================================================================
 * Digital Resolve Global Ctrl+K / Cmd+K Command Palette & PWA Registration
 * Isolated standalone module — zero styles.css specificity interference.
 * ========================================================================== */
(function () {
  'use strict';

  var RECENT_KEY = 'dr_cmd_recent_v1';
  var isOpen = false;
  var selectedIdx = 0;
  var filteredItems = [];
  var lastFocusedEl = null;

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

  async function postGatewayAction(endpoint, bodyObj, fallbackMsg) {
    var bases = getApiBases();
    var headers = { 'Content-Type': 'application/json' };
    if (typeof window.getAdminAuthHeaders === 'function') {
      try {
        var authH = window.getAdminAuthHeaders();
        if (authH && typeof authH === 'object') {
          Object.keys(authH).forEach(function (k) { headers[k] = authH[k]; });
        }
      } catch (_e) {}
    }
    var msg = fallbackMsg || 'Action failed (SSO or LAN required).';
    var ok = false;
    for (var i = 0; i < bases.length; i++) {
      var url = bases[i] + endpoint;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, 6000) : null;
      try {
        var opts = { method: 'POST', headers: headers, body: JSON.stringify(bodyObj || {}) };
        if (ctrl) opts.signal = ctrl.signal;
        if (/^https:\/\//i.test(url)) opts.credentials = 'include';
        var res = await fetch(url, opts);
        if (tid) clearTimeout(tid);
        var j = await res.json().catch(function () { return null; });
        if (res.ok && j && j.status === 'success') {
          ok = true;
          msg = j.message || 'Triggered successfully.';
          break;
        } else if (j && j.message) {
          msg = j.message;
        }
      } catch (_err) {
        if (tid) clearTimeout(tid);
      }
    }
    if (typeof window.showToast === 'function') {
      window.showToast(ok ? 'success' : 'error', msg, '');
    }
    return ok;
  }

  function navTo(href) {
    window.location.href = href;
  }

  var COMMANDS = [
    // Navigation
    { id: 'nav-home', group: 'Navigate', title: 'Overview & Cluster Home', sub: 'Main telemetry, health radar, quick launch & 24h health digest', keywords: 'home index dashboard overview radar', run: function () { navTo('index.html'); } },
    { id: 'nav-health', group: 'Navigate', title: '24h Real-Error Health & DR Drill', sub: 'Jump directly to noise-filtered error digest and SQLite/TLS/SSO DR status', keywords: 'errors blockers health digest dr backup sqlite tls sso', run: function () { navTo('index.html#homelab-health-digest-card'); } },
    { id: 'nav-storage', group: 'Navigate', title: 'Storage Flow & 4-Tier Pipeline', sub: 'NVMe -> Warm SMR -> Cold iSCSI -> Cloud backup visualization', keywords: 'storage disk drive nvme qnap backup tier', run: function () { navTo('storage.html'); } },
    { id: 'nav-intel', group: 'Navigate', title: 'Storage Intelligence & Space Reclaimer', sub: 'NUC E: audit, broken symlinks, duplicates & bloated codec savings', keywords: 'reclaim symlink duplicate orphan codec e drive space', run: function () { navTo('storage.html#storage-intelligence-panel'); } },
    { id: 'nav-penny', group: 'Navigate', title: "Penny's Cat Hub & Feeder", sub: 'Live feeder camera, snack dispenser & AI activity timeline', keywords: 'penny cat cam feeder treat snack timeline', run: function () { navTo('penny.html'); } },
    { id: 'nav-penny-tl', group: 'Navigate', title: "Penny's AI Activity & Meal Timeline", sub: '24h circadian heatmap, 7-day visits & >18h wellness guard', keywords: 'penny heatmap motion wellness timeline meal', run: function () { navTo('penny.html#penny-timeline-card'); } },
    { id: 'nav-media', group: 'Navigate', title: 'Media Automation & Next Episode', sub: 'Jellyfin, StreamHub, Radarr/Sonarr & Missing Next Episode downloader', keywords: 'media jellyfin streamhub tv movie episode sonarr radarr', run: function () { navTo('media.html'); } },
    { id: 'nav-abf', group: 'Navigate', title: 'Audiobook Finder & Sunday Crate', sub: 'Audiobookshelf recommendations, Audible enrichment & ABB search', keywords: 'audiobook audible abs finder crate books', run: function () { navTo('audiobook-finder.html'); } },
    { id: 'nav-uptime', group: 'Navigate', title: 'Uptime, 90-Day SLA & Bell ISP', sub: 'Latency sparklines, packet loss, Bell speedtest & 24h error digest', keywords: 'uptime sla isp bell speedtest latency ping', run: function () { navTo('uptime.html'); } },
    { id: 'nav-services', group: 'Navigate', title: 'Services & Port Heartbeats', sub: 'Live microservice probes & protected service launcher', keywords: 'services ports probes apps heartbeats', run: function () { navTo('services.html'); } },
    { id: 'nav-fleet', group: 'Navigate', title: 'Fleet Nodes, Thermals & Power', sub: 'Desktop & NUC CPU/RAM/GPU vitals, schematic & power controls', keywords: 'fleet nodes nuc desktop cpu ram gpu power wol', run: function () { navTo('fleet.html'); } },
    { id: 'nav-ops', group: 'Navigate', title: 'Ops Deck, AGY Console & Chaos Lab', sub: 'Embedded Antigravity console, logs & disaster fault simulation', keywords: 'ops agy console chaos logs terminal', run: function () { navTo('ops.html'); } },
    { id: 'nav-gpus', group: 'Navigate', title: 'GPU & High-VRAM Price Tracker', sub: 'Live Canadian $/GB VRAM rankings, open-box deals & 32GB AI build blueprint', keywords: 'gpu vram price deals rtx rx p100 mi50 32gb ai tracker', run: function () { navTo('gpus.html'); } },
    { id: 'nav-vault', group: 'Navigate', title: 'VaultKeep Bookmark & Snapshot Vault', sub: 'SQLite FTS5 read-it-later archive, auto-tagging & full-page snapshots (NUC :8098)', keywords: 'vault karakeep bookmark read later snapshot archive search links', run: function () { navTo('vault.html'); } },
    { id: 'nav-sensors', group: 'Navigate', title: 'Homelab Sensor Dashboard (PRTG / Live)', sub: '31 live ping/HTTP/TCP/disk/CPU sensors, 24h sparklines & PRTG merge bridge', keywords: 'prtg sensors monitor health ping http disk cpu alerts sparkline', run: function () { navTo('sensors.html'); } },

    // Live Actions
    { id: 'act-heal', group: 'Actions', title: 'Run NUC Symlink Self-Heal Scan', sub: 'Triggers Homelab-Storage-Intelligence (-HealSymlinks) on NUC', keywords: 'heal repair symlink storage scan', run: function () { postGatewayAction('/api/storage/heal-symlinks', {}, 'Unable to trigger symlink self-heal.'); } },
    { id: 'act-digest', group: 'Actions', title: 'Refresh 24h Error Health Digest Now', sub: 'Triggers Homelab-Health-Digest-Sync on Desktop', keywords: 'refresh error digest blocker scan ntfy', run: function () { postGatewayAction('/api/storage-flow/trigger', { action: 'run-health-digest' }, 'Unable to trigger health digest refresh.'); } },
    { id: 'act-dr', group: 'Actions', title: 'Run Automated DR Integrity Drill', sub: 'Runs SQLite PRAGMA, backup ZIP, TLS & CF Access SSO checks', keywords: 'dr backup verify sqlite tls sso drill', run: function () { postGatewayAction('/api/storage-flow/trigger', { action: 'run-dr-verifier' }, 'Unable to trigger DR verifier.'); } },
    { id: 'act-maint', group: 'Actions', title: 'Open Maintenance Window Shield', sub: 'Pause torrents & exempt reboots from 90-day SLA penalties', keywords: 'maintenance window pause torrents sla update', run: function () { if (typeof window.openMaintenanceModal === 'function') window.openMaintenanceModal(); else navTo('ops.html'); } },
    { id: 'act-magnet', group: 'Actions', title: 'Quick-Drop Magnet / Torrent', sub: 'Open magnet modal to queue a torrent directly to NUC qBittorrent', keywords: 'magnet torrent download qbit add', run: function () { if (typeof window.openMagnetModal === 'function') window.openMagnetModal(); else navTo('media.html'); } },
    { id: 'act-speedtest', group: 'Actions', title: 'Run Live Bell ISP Speedtest', sub: 'Triggers live bandwidth & latency benchmark on Bell Fiber', keywords: 'speedtest bell fiber bandwidth isp', run: function () { if (typeof window.triggerSpeedtest === 'function') window.triggerSpeedtest(); else navTo('uptime.html'); } },
    { id: 'act-wol', group: 'Actions', title: 'Wake Desktop (Wake-on-LAN)', sub: 'Send magic WoL packet to wake Desktop workstation', keywords: 'wake wol desktop boot power', run: function () { if (typeof window.sendWol === 'function') window.sendWol(); else navTo('fleet.html'); } },
    { id: 'act-treat', group: 'Actions', title: 'Dispense Penny 15g Snack', sub: 'Trigger IoT cat feeder 15g treat portion', keywords: 'penny treat snack dispense cat food', run: function () { if (typeof window.triggerCatTreat === 'function') window.triggerCatTreat('15g Snack'); else navTo('penny.html'); } },
    { id: 'act-cam', group: 'Actions', title: 'Open Live Feeder Cam (WebRTC)', sub: 'Launch direct low-latency go2rtc stream in new tab', keywords: 'camera webrtc live feed cat go2rtc', run: function () { window.open('https://cam.digitalresolve.ca/webrtc.html?src=pennys_feeder', '_blank', 'noopener,noreferrer'); } },
    { id: 'act-layout', group: 'Actions', title: 'Toggle Mobile / Desktop Layout', sub: 'Switch responsive layout mode (S26 Ultra / Desktop)', keywords: 'mobile desktop layout s26 responsive toggle', run: function () { if (typeof window.toggleLayoutMode === 'function') window.toggleLayoutMode(); } },
    { id: 'act-changelog', group: 'Actions', title: 'View Release Changelog (v3.0.0)', sub: 'Inspect version history and recent platform upgrades', keywords: 'changelog version release notes history v3', run: function () { if (typeof window.openChangelogModal === 'function') window.openChangelogModal(); } }
  ];

  function getRecentIds() {
    try {
      var raw = localStorage.getItem(RECENT_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
      return [];
    }
  }

  function recordRecent(id) {
    try {
      var arr = getRecentIds().filter(function (x) { return x !== id; });
      arr.unshift(id);
      localStorage.setItem(RECENT_KEY, JSON.stringify(arr.slice(0, 5)));
    } catch (_e) {}
  }

  function scoreCommand(cmd, query) {
    if (!query) return 1;
    var q = query.toLowerCase().trim();
    var hay = (cmd.title + ' ' + cmd.sub + ' ' + cmd.keywords + ' ' + cmd.group).toLowerCase();
    if (cmd.title.toLowerCase().indexOf(q) === 0) return 100;
    if (cmd.title.toLowerCase().indexOf(q) !== -1) return 80;
    if (hay.indexOf(q) !== -1) return 60;
    // Multi-word AND match
    var parts = q.split(/\s+/).filter(Boolean);
    if (parts.length > 1) {
      var allHit = true;
      for (var i = 0; i < parts.length; i++) {
        if (hay.indexOf(parts[i]) === -1) { allHit = false; break; }
      }
      if (allHit) return 50;
    }
    return 0;
  }

  function injectStyles() {
    if (document.getElementById('dr-cmd-palette-styles')) return;
    var css = [
      '#dr-cmd-fab{position:fixed;right:18px;bottom:calc(18px + env(safe-area-inset-bottom,0px));z-index:9990;display:inline-flex;align-items:center;gap:7px;padding:9px 14px;border-radius:999px;background:rgba(15,23,42,0.92);color:#e2e8f0;border:1px solid rgba(56,189,248,0.45);box-shadow:0 8px 24px rgba(2,6,23,0.65);backdrop-filter:blur(10px);cursor:pointer;font-size:0.78rem;font-weight:700;font-family:inherit;transition:transform 0.15s ease,border-color 0.15s ease;}',
      '#dr-cmd-fab:hover{transform:translateY(-1px);border-color:#38bdf8;color:#fff;}',
      '#dr-cmd-fab kbd{background:rgba(56,189,248,0.16);border:1px solid rgba(56,189,248,0.35);border-radius:5px;padding:1px 6px;font-size:0.68rem;color:#7dd3fc;font-family:var(--font-mono,monospace);}',
      '#dr-cmd-overlay{position:fixed;inset:0;z-index:10050;background:rgba(2,6,23,0.74);backdrop-filter:blur(6px);display:none;align-items:flex-start;justify-content:center;padding:min(11vh,88px) 14px 20px;box-sizing:border-box;}',
      '#dr-cmd-overlay.open{display:flex;}',
      '#dr-cmd-dialog{width:100%;max-width:600px;background:#0f172a;border:1px solid rgba(56,189,248,0.38);border-radius:14px;box-shadow:0 24px 64px rgba(0,0,0,0.75);overflow:hidden;display:flex;flex-direction:column;max-height:76vh;}',
      '#dr-cmd-head{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,0.08);background:rgba(2,6,23,0.55);}',
      '#dr-cmd-input{flex:1;background:transparent;border:none;outline:none;color:#f8fafc;font-size:0.95rem;font-family:inherit;min-width:0;}',
      '#dr-cmd-input::placeholder{color:#64748b;}',
      '#dr-cmd-esc{background:rgba(148,163,184,0.14);border:1px solid rgba(148,163,184,0.28);border-radius:6px;padding:3px 7px;color:#cbd5e1;font-size:0.68rem;cursor:pointer;}',
      '#dr-cmd-list{overflow-y:auto;padding:8px;display:flex;flex-direction:column;gap:4px;}',
      '.dr-cmd-group{font-size:0.66rem;text-transform:uppercase;letter-spacing:0.08em;color:#64748b;font-weight:700;padding:6px 10px 2px;}',
      '.dr-cmd-item{width:100%;text-align:left;background:transparent;border:1px solid transparent;border-radius:8px;padding:9px 11px;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;color:#e2e8f0;font-family:inherit;}',
      '.dr-cmd-item:hover,.dr-cmd-item.active{background:rgba(56,189,248,0.14);border-color:rgba(56,189,248,0.35);}',
      '.dr-cmd-title{font-size:0.86rem;font-weight:600;color:#f8fafc;}',
      '.dr-cmd-sub{font-size:0.73rem;color:#94a3b8;margin-top:2px;}',
      '.dr-cmd-tag{font-size:0.66rem;padding:2px 7px;border-radius:999px;background:rgba(148,163,184,0.12);color:#94a3b8;flex-shrink:0;}',
      '#dr-cmd-foot{display:flex;align-items:center;justify-content:space-between;padding:8px 14px;border-top:1px solid rgba(255,255,255,0.06);background:rgba(2,6,23,0.5);font-size:0.7rem;color:#64748b;}',
      '@media (max-width: 640px){#dr-cmd-fab{right:12px;bottom:calc(14px + env(safe-area-inset-bottom,0px));padding:8px 12px;}#dr-cmd-dialog{max-height:82vh;}}'
    ].join('\n');
    var style = document.createElement('style');
    style.id = 'dr-cmd-palette-styles';
    style.textContent = css;
    document.head.appendChild(style);
  }

  function buildDom() {
    if (document.getElementById('dr-cmd-overlay')) return;

    var fab = document.createElement('button');
    fab.type = 'button';
    fab.id = 'dr-cmd-fab';
    fab.setAttribute('aria-label', 'Open Command Palette (Ctrl+K)');
    fab.innerHTML = '<span>Quick Jump</span><kbd>Ctrl+K</kbd>';
    fab.addEventListener('click', openPalette);
    document.body.appendChild(fab);

    var overlay = document.createElement('div');
    overlay.id = 'dr-cmd-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Command Palette');
    overlay.innerHTML =
      '<div id="dr-cmd-dialog">' +
        '<div id="dr-cmd-head">' +
          '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>' +
          '<input id="dr-cmd-input" type="text" autocomplete="off" spellcheck="false" placeholder="Jump to page or run homelab action (e.g. heal, penny, dr, speedtest)...">' +
          '<button type="button" id="dr-cmd-esc">ESC</button>' +
        '</div>' +
        '<div id="dr-cmd-list" role="listbox"></div>' +
        '<div id="dr-cmd-foot">' +
          '<span>&uarr;&darr; navigate &bull; Enter run &bull; Esc close</span>' +
          '<span>Digital Resolve Command Palette</span>' +
        '</div>' +
      '</div>';

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closePalette();
    });
    document.body.appendChild(overlay);

    var escBtn = document.getElementById('dr-cmd-esc');
    if (escBtn) escBtn.addEventListener('click', closePalette);

    var input = document.getElementById('dr-cmd-input');
    if (input) {
      input.addEventListener('input', function () {
        selectedIdx = 0;
        renderList(input.value);
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (filteredItems.length > 0) {
            selectedIdx = (selectedIdx + 1) % filteredItems.length;
            updateActiveHighlight();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (filteredItems.length > 0) {
            selectedIdx = (selectedIdx - 1 + filteredItems.length) % filteredItems.length;
            updateActiveHighlight();
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (filteredItems[selectedIdx]) {
            executeCommand(filteredItems[selectedIdx]);
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closePalette();
        }
      });
    }
  }

  function updateActiveHighlight() {
    var list = document.getElementById('dr-cmd-list');
    if (!list) return;
    var btns = list.querySelectorAll('.dr-cmd-item');
    for (var i = 0; i < btns.length; i++) {
      if (i === selectedIdx) {
        btns[i].classList.add('active');
        try { btns[i].scrollIntoView({ block: 'nearest' }); } catch (_e) {}
      } else {
        btns[i].classList.remove('active');
      }
    }
  }

  function executeCommand(cmd) {
    recordRecent(cmd.id);
    closePalette();
    try {
      cmd.run();
    } catch (_e) {}
  }

  function renderList(query) {
    var list = document.getElementById('dr-cmd-list');
    if (!list) return;
    var q = (query || '').trim();
    var recentIds = getRecentIds();

    var scored = [];
    for (var i = 0; i < COMMANDS.length; i++) {
      var c = COMMANDS[i];
      var sc = scoreCommand(c, q);
      if (sc > 0) {
        var isRecent = !q && recentIds.indexOf(c.id) !== -1;
        scored.push({
          cmd: c,
          score: sc + (isRecent ? 200 - recentIds.indexOf(c.id) : 0),
          groupLabel: isRecent ? 'Recent' : c.group
        });
      }
    }
    scored.sort(function (a, b) { return b.score - a.score; });

    filteredItems = scored.map(function (s) { return s.cmd; });
    if (selectedIdx >= filteredItems.length) selectedIdx = 0;

    if (scored.length === 0) {
      list.innerHTML = '<div style="padding:20px;text-align:center;color:#94a3b8;font-size:0.84rem;">No matching pages or homelab actions for "' + escapeHtml(q) + '".</div>';
      return;
    }

    var html = '';
    var lastGrp = '';
    for (var j = 0; j < scored.length; j++) {
      var item = scored[j];
      if (item.groupLabel !== lastGrp) {
        html += '<div class="dr-cmd-group">' + escapeHtml(item.groupLabel) + '</div>';
        lastGrp = item.groupLabel;
      }
      var activeCls = j === selectedIdx ? ' active' : '';
      html +=
        '<button type="button" class="dr-cmd-item' + activeCls + '" data-cmd-idx="' + j + '" role="option">' +
          '<div style="min-width:0;">' +
            '<div class="dr-cmd-title">' + escapeHtml(item.cmd.title) + '</div>' +
            '<div class="dr-cmd-sub">' + escapeHtml(item.cmd.sub) + '</div>' +
          '</div>' +
          '<span class="dr-cmd-tag">' + escapeHtml(item.cmd.group) + '</span>' +
        '</button>';
    }
    list.innerHTML = html;

    var btns = list.querySelectorAll('.dr-cmd-item');
    for (var b = 0; b < btns.length; b++) {
      (function (idx) {
        btns[idx].addEventListener('click', function () {
          if (filteredItems[idx]) executeCommand(filteredItems[idx]);
        });
      })(b);
    }
  }

  function openPalette() {
    injectStyles();
    buildDom();
    var overlay = document.getElementById('dr-cmd-overlay');
    var input = document.getElementById('dr-cmd-input');
    if (!overlay) return;
    lastFocusedEl = document.activeElement;
    isOpen = true;
    selectedIdx = 0;
    overlay.classList.add('open');
    if (input) {
      input.value = '';
      renderList('');
      setTimeout(function () { input.focus(); }, 20);
    }
  }

  function closePalette() {
    var overlay = document.getElementById('dr-cmd-overlay');
    if (!overlay) return;
    isOpen = false;
    overlay.classList.remove('open');
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      try { lastFocusedEl.focus(); } catch (_e) {}
    }
  }

  function registerPwaServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    var proto = window.location && window.location.protocol;
    var host = (window.location && window.location.hostname) || '';
    if (proto !== 'https:' && host !== 'localhost' && host !== '127.0.0.1') return;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }

  function init() {
    injectStyles();
    buildDom();
    registerPwaServiceWorker();

    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
        e.preventDefault();
        if (isOpen) closePalette(); else openPalette();
      } else if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        closePalette();
      }
    });
  }

  window.openCommandPalette = openPalette;
  window.closeCommandPalette = closePalette;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
