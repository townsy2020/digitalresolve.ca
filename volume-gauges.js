/* ==========================================================================
 * DigitalResolve - PRTG-Style Radial Free-Space Gauge Grid (volume-gauges.js)
 * Isolated standalone module for storage.html & sensors.html.
 * Zero dependencies on app.js. Consumes /api/sensors with LAN + WAN fallback.
 * ========================================================================== */
(function () {
  'use strict';

  var CONTAINER_ID = 'prtg-volume-gauges-card';
  var STYLE_ID = 'prtg-volume-gauges-styles';
  var CACHE_KEY = 'dr_volume_gauges_cache_v1';
  var REFRESH_MS = 30000;
  var FETCH_TIMEOUT_MS = 4500;

  var ARC_CX = 90;
  var ARC_CY = 84;
  var ARC_R = 62;
  var ARC_SWEEP_DEG = 250;
  var ARC_LEN = 2 * Math.PI * ARC_R * (ARC_SWEEP_DEG / 360);
  // 250 deg symmetric around top (-90 deg): from 145 deg to 35 deg clockwise
  var ARC_PATH_D = 'M 39.21 119.56 A 62 62 0 1 1 140.79 119.56';

  var VOLUME_SPECS = [
    { id: 'nuc_disk_c', prtgId: 1004, title: 'NUC C: (OS / NVMe)', host: 'NUC', hostTone: 'sky', nodeId: 'nuc', drivePrefix: 'C:' },
    { id: 'nuc_disk_d', prtgId: 1004, title: 'NUC D: (Torrents NVMe)', host: 'NUC', hostTone: 'sky', nodeId: 'nuc', drivePrefix: 'D:' },
    { id: 'nuc_disk_e', prtgId: 1004, title: 'NUC E: (Media & Backup)', host: 'NUC', hostTone: 'sky', nodeId: 'nuc', drivePrefix: 'E:' },
    { id: 'prtg_2126', prtgId: 2126, title: 'QNAP RAID5 Pool (Shares)', host: 'QNAP NAS', hostTone: 'amber', nodeId: 'qnap', drivePrefix: 'RAID5' },
    { id: 'desk_disk_c', prtgId: 2125, title: 'Desktop C: (OS NVMe)', host: 'Desktop', hostTone: 'emerald', nodeId: 'desktop', drivePrefix: 'C:', fallbackTotalGB: 464.8 },
    { id: 'desk_disk_d', prtgId: 2125, title: 'Desktop D: (6 TB Data)', host: 'Desktop', hostTone: 'emerald', nodeId: 'desktop', drivePrefix: 'D:', fallbackTotalGB: 5588.9 },
    { id: 'desk_disk_e', prtgId: 2125, title: 'Desktop E: (Backups)', host: 'Desktop', hostTone: 'emerald', nodeId: 'desktop', drivePrefix: 'E:', fallbackTotalGB: 2048.0 },
    { id: 'desk_disk_f', prtgId: 2125, title: 'Desktop F: (AI NVMe)', host: 'Desktop', hostTone: 'emerald', nodeId: 'desktop', drivePrefix: 'F:', fallbackTotalGB: 465.7 }
  ];

  var state = {
    data: null,
    sourceUrl: '',
    lastGoodUrl: '',
    online: false,
    ssoRequired: false,
    loading: false,
    error: '',
    lastUpdated: '',
    timerId: null
  };

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isNum(n) {
    return typeof n === 'number' && Number.isFinite(n);
  }

  function getSensorEndpoints() {
    var proto = (typeof window !== 'undefined' && window.location && window.location.protocol) || '';
    var list = (proto === 'https:')
      ? [
          'https://wake-lan.digitalresolve.ca/api/sensors',
          'https://sensors-lan.digitalresolve.ca/api/sensors',
          'https://wake.digitalresolve.ca/api/sensors'
        ]
      : [
          'http://192.168.2.35:8097/api/sensors',
          'https://wake-lan.digitalresolve.ca/api/sensors',
          'https://sensors-lan.digitalresolve.ca/api/sensors',
          'https://wake.digitalresolve.ca/api/sensors'
        ];
    if (state.lastGoodUrl) {
      var idx = list.indexOf(state.lastGoodUrl);
      if (idx > 0) {
        list.splice(idx, 1);
        list.unshift(state.lastGoodUrl);
      }
    }
    return list;
  }

  function getCredentialsMode(url) {
    return /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url) ? 'include' : 'omit';
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '#' + CONTAINER_ID + ' {',
      '  background: linear-gradient(145deg, rgba(15, 23, 42, 0.88), rgba(2, 6, 23, 0.94));',
      '  border: 1px solid rgba(56, 189, 248, 0.28);',
      '  border-radius: 12px;',
      '  padding: 18px 20px;',
      '  margin: 0 0 22px 0;',
      '  box-sizing: border-box;',
      '  max-width: 100%;',
      '  overflow: hidden;',
      '  backdrop-filter: blur(10px);',
      '}',
      '.prtg-vg-header {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 12px;',
      '  flex-wrap: wrap;',
      '  padding-bottom: 14px;',
      '  margin-bottom: 16px;',
      '  border-bottom: 1px solid rgba(255, 255, 255, 0.08);',
      '}',
      '.prtg-vg-title-wrap { min-width: 0; }',
      '.prtg-vg-title {',
      '  margin: 0;',
      '  font-size: 1.02rem;',
      '  font-weight: 800;',
      '  color: #f8fafc;',
      '  letter-spacing: -0.01em;',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 8px;',
      '  flex-wrap: wrap;',
      '}',
      '.prtg-vg-sub {',
      '  margin-top: 3px;',
      '  font-size: 0.74rem;',
      '  color: #94a3b8;',
      '}',
      '.prtg-vg-actions {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 8px;',
      '  flex-wrap: wrap;',
      '}',
      '.prtg-vg-pool-pill {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 6px;',
      '  padding: 4px 10px;',
      '  border-radius: 9999px;',
      '  font-size: 0.74rem;',
      '  font-weight: 700;',
      '  background: rgba(16, 185, 129, 0.14);',
      '  border: 1px solid rgba(16, 185, 129, 0.38);',
      '  color: #6ee7b7;',
      '  white-space: nowrap;',
      '}',
      '.prtg-vg-updated-pill {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 6px;',
      '  padding: 4px 10px;',
      '  border-radius: 9999px;',
      '  font-size: 0.72rem;',
      '  font-weight: 600;',
      '  background: rgba(15, 23, 42, 0.85);',
      '  border: 1px solid rgba(148, 163, 184, 0.25);',
      '  color: #cbd5e1;',
      '  white-space: nowrap;',
      '}',
      '.prtg-vg-status-dot {',
      '  width: 7px;',
      '  height: 7px;',
      '  border-radius: 50%;',
      '  flex-shrink: 0;',
      '}',
      '.prtg-vg-grid {',
      '  display: grid;',
      '  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));',
      '  gap: 14px;',
      '}',
      '.prtg-vg-card {',
      '  background: rgba(2, 6, 23, 0.76);',
      '  border: 1px solid rgba(255, 255, 255, 0.08);',
      '  border-radius: 10px;',
      '  padding: 14px 12px 13px;',
      '  display: flex;',
      '  flex-direction: column;',
      '  align-items: center;',
      '  text-align: center;',
      '  min-width: 0;',
      '  box-sizing: border-box;',
      '  text-decoration: none;',
      '  color: inherit;',
      '  cursor: pointer;',
      '  transition: border-color 0.18s ease, transform 0.18s ease;',
      '}',
      '.prtg-vg-card:hover {',
      '  border-color: rgba(56, 189, 248, 0.42);',
      '  transform: translateY(-1px);',
      '}',
      '.prtg-vg-card:focus-visible {',
      '  outline: 2px solid #38bdf8;',
      '  outline-offset: 2px;',
      '}',
      '.prtg-vg-prtg-link {',
      '  font-size: 0.65rem;',
      '  font-weight: 700;',
      '  color: #7dd3fc;',
      '  opacity: 0.85;',
      '  margin-top: 6px;',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 3px;',
      '  max-width: 100%;',
      '  transition: color 0.18s ease, opacity 0.18s ease;',
      '}',
      '.prtg-vg-card:hover .prtg-vg-prtg-link {',
      '  color: #bae6fd;',
      '  opacity: 1;',
      '}',
      '.prtg-vg-card.tone-green { border-top: 2px solid rgba(16, 185, 129, 0.65); }',
      '.prtg-vg-card.tone-amber { border-top: 2px solid rgba(245, 158, 11, 0.75); }',
      '.prtg-vg-card.tone-red { border-top: 2px solid rgba(239, 68, 68, 0.85); }',
      '.prtg-vg-card.tone-muted { border-top: 2px solid rgba(100, 116, 139, 0.5); }',
      '.prtg-vg-svg {',
      '  width: 100%;',
      '  max-width: 180px;',
      '  height: auto;',
      '  display: block;',
      '  overflow: visible;',
      '}',
      '.prtg-vg-name {',
      '  margin-top: 2px;',
      '  font-size: 0.86rem;',
      '  font-weight: 800;',
      '  color: #f8fafc;',
      '  line-height: 1.25;',
      '  word-break: break-word;',
      '}',
      '.prtg-vg-pills {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: center;',
      '  gap: 6px;',
      '  flex-wrap: wrap;',
      '  margin-top: 6px;',
      '}',
      '.prtg-vg-host {',
      '  font-size: 0.66rem;',
      '  font-weight: 700;',
      '  text-transform: uppercase;',
      '  letter-spacing: 0.04em;',
      '  padding: 2px 8px;',
      '  border-radius: 9999px;',
      '}',
      '.prtg-vg-host-sky { background: rgba(56, 189, 248, 0.14); border: 1px solid rgba(56, 189, 248, 0.34); color: #7dd3fc; }',
      '.prtg-vg-host-amber { background: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.36); color: #fcd34d; }',
      '.prtg-vg-host-emerald { background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(16, 185, 129, 0.36); color: #6ee7b7; }',
      '.prtg-vg-state-pill {',
      '  font-size: 0.65rem;',
      '  font-weight: 700;',
      '  padding: 2px 7px;',
      '  border-radius: 9999px;',
      '  background: rgba(100, 116, 139, 0.2);',
      '  border: 1px solid rgba(148, 163, 184, 0.28);',
      '  color: #cbd5e1;',
      '}',
      '.prtg-vg-cap {',
      '  margin-top: 7px;',
      '  font-size: 0.77rem;',
      '  font-weight: 700;',
      '  color: #e2e8f0;',
      '}',
      '.prtg-vg-detail {',
      '  margin-top: 3px;',
      '  font-size: 0.69rem;',
      '  color: #94a3b8;',
      '  max-width: 100%;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '  white-space: nowrap;',
      '}',
      '.prtg-vg-banner {',
      '  margin-bottom: 12px;',
      '  padding: 10px 12px;',
      '  border-radius: 8px;',
      '  font-size: 0.76rem;',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 10px;',
      '  flex-wrap: wrap;',
      '}',
      '.prtg-vg-banner.warn { background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.34); color: #fde68a; }',
      '.prtg-vg-banner.offline { background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.32); color: #fca5a5; }',
      '@media (min-width: 1100px) {',
      '  .prtg-vg-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }',
      '}',
      '@media (max-width: 640px) {',
      '  #' + CONTAINER_ID + ' { padding: 14px 12px; }',
      '  .prtg-vg-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }',
      '  .prtg-vg-card { padding: 11px 9px 10px; }',
      '}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function loadCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      return (parsed && Array.isArray(parsed.sensors)) ? parsed : null;
    } catch (_e) {
      return null;
    }
  }

  function saveCache(payload) {
    try {
      if (payload && Array.isArray(payload.sensors)) {
        localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
      }
    } catch (_e) {}
  }

  function fmtSize(gb) {
    if (!isNum(gb) || gb < 0) return '--';
    if (gb >= 1000) return (gb / 1000).toFixed(2) + ' TB';
    if (Math.abs(gb - Math.round(gb)) < 0.05) return Math.round(gb) + ' GB';
    return gb.toFixed(1) + ' GB';
  }

  function fmtPctLabel(pct) {
    if (!isNum(pct)) return '--';
    var clamped = Math.max(0, Math.min(100, pct));
    if (clamped >= 10 && Math.abs(clamped - Math.round(clamped)) < 0.05) {
      return Math.round(clamped) + '%';
    }
    return clamped.toFixed(1) + '%';
  }

  function getGaugeColor(pct) {
    if (!isNum(pct)) {
      return { stroke: '#64748b', glow: 'rgba(100,116,139,0.25)', tone: 'tone-muted', text: '#94a3b8' };
    }
    if (pct >= 30) {
      return { stroke: '#10b981', glow: 'rgba(16,185,129,0.45)', tone: 'tone-green', text: '#34d399' };
    }
    if (pct >= 12) {
      return { stroke: '#f59e0b', glow: 'rgba(245,158,11,0.45)', tone: 'tone-amber', text: '#fbbf24' };
    }
    return { stroke: '#ef4444', glow: 'rgba(239,68,68,0.5)', tone: 'tone-red', text: '#f87171' };
  }

  function findSummaryDrive(data, spec) {
    var nodes = data && data.storageSummary && Array.isArray(data.storageSummary.nodes)
      ? data.storageSummary.nodes
      : [];
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (!node || node.id !== spec.nodeId || !Array.isArray(node.drives)) continue;
      for (var j = 0; j < node.drives.length; j++) {
        var drv = node.drives[j];
        if (drv && typeof drv.label === 'string' && drv.label.indexOf(spec.drivePrefix) === 0) {
          return drv;
        }
      }
    }
    return null;
  }

  function parseVolume(spec, sensor, data) {
    var summaryDrv = findSummaryDrive(data, spec);
    var freeGB = null;
    var totalGB = null;
    var freePct = null;
    var isAsleep = false;
    var detailNote = '';

    if (spec.id === 'prtg_2126') {
      var valStr = String((sensor && sensor.value) || '').replace(/,/g, '');
      var msgStr = String((sensor && sensor.message) || '').replace(/,/g, '');

      var valTb = valStr.match(/(\d+(?:\.\d+)?)\s*TB/i);
      var valGb = valStr.match(/(\d+(?:\.\d+)?)\s*GB?/i);
      if (valTb) freeGB = parseFloat(valTb[1]) * 1000;
      else if (valGb) freeGB = parseFloat(valGb[1]);

      var ratioMatch = msgStr.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*G(?:B)?/i);
      if (ratioMatch) {
        totalGB = parseFloat(ratioMatch[2]);
      }
      var pctFreeMatch = msgStr.match(/(\d+(?:\.\d+)?)\s*%\s*free/i);
      if (pctFreeMatch) {
        freePct = parseFloat(pctFreeMatch[1]);
      }
      if (freeGB === null) {
        var msgFreeMatch = msgStr.match(/(\d+(?:\.\d+)?)\s*G(?:B)?\s*\/\s*\d+(?:\.\d+)?\s*%\s*free/i);
        if (msgFreeMatch) freeGB = parseFloat(msgFreeMatch[1]);
      }
      if (summaryDrv) {
        if (freeGB === null && isNum(summaryDrv.freeGB)) freeGB = summaryDrv.freeGB;
        if (totalGB === null && isNum(summaryDrv.totalGB)) totalGB = summaryDrv.totalGB;
        if (freePct === null && isNum(summaryDrv.freePct)) freePct = summaryDrv.freePct;
      }
      if (isNum(freeGB) && isNum(totalGB) && totalGB > 0 && freePct === null) {
        freePct = (freeGB / totalGB) * 100;
      }
      var tempMatch = msgStr.match(/MaxHDD\s+(\d+C)/i);
      detailNote = tempMatch ? ('RAID5 • MaxHDD ' + tempMatch[1]) : 'RAID5 Pool (Drives 1-6)';
    } else {
      var sVal = String((sensor && sensor.value) || '').replace(/,/g, '');
      var sMsg = String((sensor && sensor.message) || '').replace(/,/g, '');
      isAsleep = Boolean(
        sensor && (
          sensor.status === 'paused' ||
          /asleep/i.test(sVal) ||
          /asleep/i.test(sMsg)
        )
      );

      if (sensor && isNum(sensor.valueNum)) {
        freeGB = sensor.valueNum;
      } else {
        var mValTb = sVal.match(/(\d+(?:\.\d+)?)\s*TB/i);
        var mValGb = sVal.match(/(\d+(?:\.\d+)?)\s*GB?/i);
        if (mValTb) freeGB = parseFloat(mValTb[1]) * 1000;
        else if (mValGb) freeGB = parseFloat(mValGb[1]);
      }

      if (freeGB === null && sensor && Array.isArray(sensor.sparkline)) {
        for (var k = sensor.sparkline.length - 1; k >= 0; k--) {
          if (isNum(sensor.sparkline[k]) && sensor.sparkline[k] >= 0) {
            freeGB = sensor.sparkline[k];
            break;
          }
        }
      }

      var msgRatio = sMsg.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*GB/i);
      if (msgRatio) {
        totalGB = parseFloat(msgRatio[2]);
      }

      var valPctMatch = sVal.match(/\((\d+(?:\.\d+)?)%\)/);
      if (valPctMatch) {
        freePct = parseFloat(valPctMatch[1]);
      }

      if (summaryDrv) {
        if (freeGB === null && isNum(summaryDrv.freeGB)) freeGB = summaryDrv.freeGB;
        if (totalGB === null && isNum(summaryDrv.totalGB) && summaryDrv.totalGB > 0) totalGB = summaryDrv.totalGB;
        if (freePct === null && isNum(summaryDrv.freePct)) freePct = summaryDrv.freePct;
      }

      if (totalGB === null && isNum(spec.fallbackTotalGB)) {
        totalGB = spec.fallbackTotalGB;
      }

      if (freePct === null && isNum(freeGB) && isNum(totalGB) && totalGB > 0) {
        freePct = (freeGB / totalGB) * 100;
      }

      if (isAsleep) {
        detailNote = 'Desktop asleep (last cached)';
      } else {
        var etaMatch = sMsg.match(/\((~[^)]+)\)/);
        detailNote = etaMatch ? ('Burn ETA: ' + etaMatch[1]) : (sMsg || 'Live SMART / WMI');
      }
    }

    return {
      spec: spec,
      freeGB: isNum(freeGB) ? freeGB : null,
      totalGB: isNum(totalGB) ? totalGB : null,
      freePct: isNum(freePct) ? Math.max(0, Math.min(100, freePct)) : null,
      isAsleep: isAsleep,
      detailNote: detailNote
    };
  }

  function buildGaugeCard(vol) {
    var spec = vol.spec;
    var palette = getGaugeColor(vol.freePct);
    var pct = isNum(vol.freePct) ? vol.freePct : 0;
    var filledLen = (pct / 100) * ARC_LEN;
    var dashAttr = filledLen.toFixed(2) + ' ' + (ARC_LEN + 20).toFixed(2);
    var pctLabel = fmtPctLabel(vol.freePct);

    var capText = (isNum(vol.freeGB) && isNum(vol.totalGB))
      ? (fmtSize(vol.freeGB) + ' free / ' + fmtSize(vol.totalGB))
      : (isNum(vol.freeGB) ? (fmtSize(vol.freeGB) + ' free') : 'Telemetry unavailable');

    var hostCls = 'prtg-vg-host prtg-vg-host-' + spec.hostTone;
    var statePill = vol.isAsleep
      ? '<span class="prtg-vg-state-pill">Asleep &bull; Cached</span>'
      : '';

    var arcOpacity = (isNum(vol.freePct) && vol.freePct > 0.2) ? '1' : '0';
    var prtgUrl = 'https://prtg-lan.digitalresolve.ca/sensor.htm?id=' + encodeURIComponent(spec.prtgId) + '&tabid=1';
    var cardTitle = 'Open PRTG Sensor #' + spec.prtgId + ' for ' + spec.title;
    var cardAria = spec.title + ': ' + pctLabel + ' free — Open PRTG Sensor #' + spec.prtgId;

    return (
      '<a class="prtg-vg-card ' + palette.tone + '" href="' + esc(prtgUrl) + '" target="_blank" rel="noopener noreferrer" data-volume-id="' + esc(spec.id) + '" data-prtg-id="' + esc(spec.prtgId) + '" title="' + esc(cardTitle) + '" aria-label="' + esc(cardAria) + '">' +
        '<svg class="prtg-vg-svg" viewBox="0 0 180 145" role="img" aria-label="' + esc(spec.title + ': ' + pctLabel + ' free') + '">' +
          '<path d="' + ARC_PATH_D + '" fill="none" stroke="rgba(148, 163, 184, 0.16)" stroke-width="14" stroke-linecap="round" />' +
          '<path d="' + ARC_PATH_D + '" fill="none" stroke="' + palette.stroke + '" stroke-width="14" stroke-linecap="round" ' +
            'stroke-dasharray="' + dashAttr + '" opacity="' + arcOpacity + '" ' +
            'style="filter: drop-shadow(0 0 6px ' + palette.glow + ');" />' +
          '<text x="' + ARC_CX + '" y="84" text-anchor="middle" fill="#f8fafc" font-size="27" font-weight="800" class="mono">' + esc(pctLabel) + '</text>' +
          '<text x="' + ARC_CX + '" y="103" text-anchor="middle" fill="' + palette.text + '" font-size="10.5" font-weight="700" letter-spacing="1.5">FREE</text>' +
        '</svg>' +
        '<div class="prtg-vg-name">' + esc(spec.title) + '</div>' +
        '<div class="prtg-vg-pills">' +
          '<span class="' + hostCls + '">' + esc(spec.host) + '</span>' +
          statePill +
        '</div>' +
        '<div class="prtg-vg-cap mono">' + esc(capText) + '</div>' +
        '<div class="prtg-vg-detail" title="' + esc(vol.detailNote) + '">' + esc(vol.detailNote) + '</div>' +
        '<div class="prtg-vg-prtg-link mono">PRTG #' + esc(spec.prtgId) + ' &nearr;</div>' +
      '</a>'
    );
  }

  function formatUpdatedTime(iso) {
    if (!iso) return state.lastUpdated || 'Just now';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (_e) {
      return String(iso);
    }
  }

  function render() {
    var root = document.getElementById(CONTAINER_ID);
    if (!root) return;

    var data = state.data;
    var sensors = (data && Array.isArray(data.sensors)) ? data.sensors : [];
    var byId = {};
    for (var i = 0; i < sensors.length; i++) {
      if (sensors[i] && sensors[i].id) {
        byId[sensors[i].id] = sensors[i];
      }
    }

    var volumes = VOLUME_SPECS.map(function (spec) {
      return parseVolume(spec, byId[spec.id] || null, data);
    });

    var totalFreeGB = 0;
    var hasAnyFree = false;
    for (var j = 0; j < volumes.length; j++) {
      if (isNum(volumes[j].freeGB)) {
        totalFreeGB += volumes[j].freeGB;
        hasAnyFree = true;
      }
    }

    var poolText = hasAnyFree ? ('Total Pool Free: ' + fmtSize(totalFreeGB)) : 'Total Pool Free: --';
    var updatedLabel = data && data.generatedAt
      ? ('Updated ' + formatUpdatedTime(data.generatedAt))
      : (state.loading ? 'Syncing...' : 'Offline');

    var dotColor = state.online ? '#10b981' : (data ? '#f59e0b' : '#ef4444');
    var bannerHtml = '';
    if (!state.online && state.ssoRequired) {
      bannerHtml = '<div class="prtg-vg-banner warn">' +
        '<span>Cloudflare Access SSO session required for live WAN sensor telemetry' + (data ? ' (showing cached snapshot).' : '.') + '</span>' +
        '<button type="button" id="prtg-vg-sso-btn" class="btn btn-secondary" style="font-size:0.72rem;padding:4px 10px;">Sign In (M365 SSO)</button>' +
      '</div>';
    } else if (!state.online && !data && !state.loading) {
      bannerHtml = '<div class="prtg-vg-banner offline">' +
        '<span>Sensor engine unreachable (' + esc(state.error || 'LAN/Tailscale or WAN SSO offline') + '). Volume gauges will hydrate automatically once connected.</span>' +
      '</div>';
    } else if (!state.online && data) {
      bannerHtml = '<div class="prtg-vg-banner warn">' +
        '<span>Live sensor bridge offline — displaying last cached telemetry snapshot.</span>' +
      '</div>';
    }

    var cardsHtml = volumes.map(buildGaugeCard).join('');

    root.innerHTML =
      '<div class="prtg-vg-header">' +
        '<div class="prtg-vg-title-wrap">' +
          '<h2 class="prtg-vg-title">' +
            '<span>PRTG-Style Radial Free-Space Gauges</span>' +
          '</h2>' +
          '<div class="prtg-vg-sub">All 8 NUC, QNAP RAID5 &amp; Desktop volumes &bull; Emerald &ge;30% | Amber 12&ndash;29% | Red &lt;12% free</div>' +
        '</div>' +
        '<div class="prtg-vg-actions">' +
          '<span class="prtg-vg-pool-pill mono" id="prtg-vg-pool-free">' + esc(poolText) + '</span>' +
          '<span class="prtg-vg-updated-pill mono" id="prtg-vg-updated">' +
            '<span class="prtg-vg-status-dot" style="background:' + dotColor + ';box-shadow:0 0 8px ' + dotColor + ';"></span>' +
            '<span>' + esc(updatedLabel) + '</span>' +
          '</span>' +
          '<button type="button" class="btn btn-secondary" id="prtg-vg-refresh-btn" style="font-size:0.74rem;padding:5px 11px;">' + (state.loading ? 'Refreshing...' : 'Refresh') + '</button>' +
        '</div>' +
      '</div>' +
      bannerHtml +
      '<div class="prtg-vg-grid" id="prtg-vg-grid">' + cardsHtml + '</div>';

    var btn = document.getElementById('prtg-vg-refresh-btn');
    if (btn) {
      btn.addEventListener('click', function () {
        refresh();
      });
    }
    var ssoBtn = document.getElementById('prtg-vg-sso-btn');
    if (ssoBtn) {
      ssoBtn.addEventListener('click', function () {
        if (typeof window.unlockSSO === 'function') {
          window.unlockSSO();
        } else {
          window.location.href = 'https://wake.digitalresolve.ca/api/sso/login?return=' + encodeURIComponent(window.location.href);
        }
      });
    }
  }

  async function fetchSensorsWithFallback() {
    var urls = getSensorEndpoints();
    var isHttps = (typeof window !== 'undefined' && window.location && window.location.protocol === 'https:');
    var sawSso = false;
    var lastErr = 'Unavailable';

    for (var i = 0; i < urls.length; i++) {
      var url = urls[i];
      var isWanWake = /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url);
      var timeoutMs = isWanWake ? 6500 : 2500;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
      try {
        var opts = {
          method: 'GET',
          cache: 'no-store',
          credentials: getCredentialsMode(url)
        };
        if (ctrl) opts.signal = ctrl.signal;
        var res = await fetch(url, opts);
        if (tid) clearTimeout(tid);
        if (res.status === 401 || res.status === 403) {
          sawSso = true;
          lastErr = 'HTTP ' + res.status;
          continue;
        }
        if (!res.ok) {
          lastErr = 'HTTP ' + res.status;
          continue;
        }
        var ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.indexOf('application/json') === -1) {
          sawSso = true;
          lastErr = 'SSO Auth Required';
          continue;
        }
        var json = await res.json();
        if (json && Array.isArray(json.sensors) && json.sensors.length > 0) {
          return { ok: true, data: json, url: url };
        }
        lastErr = 'Empty sensor payload';
      } catch (err) {
        if (tid) clearTimeout(tid);
        if (isWanWake && isHttps && err && err.name === 'TypeError') {
          var ssoMissing = false;
          if (typeof window.isSSOAuthenticated === 'function' && !window.isSSOAuthenticated()) {
            ssoMissing = true;
          } else if (typeof window.syncCloudflareAccessSession === 'function') {
            try {
              var okSso = await window.syncCloudflareAccessSession(false);
              if (!okSso) ssoMissing = true;
            } catch (_eSso) {
              ssoMissing = true;
            }
          }
          if (ssoMissing) {
            sawSso = true;
            lastErr = 'SSO Auth Required';
            continue;
          }
        }
        lastErr = (err && err.message) ? err.message : 'Network error';
      }
    }
    return { ok: false, ssoRequired: sawSso, error: lastErr };
  }

  async function refresh() {
    if (state.loading) return;
    state.loading = true;
    render();

    var result = await fetchSensorsWithFallback();
    state.loading = false;
    if (result.ok) {
      state.data = result.data;
      state.sourceUrl = result.url;
      state.lastGoodUrl = result.url;
      state.online = true;
      state.ssoRequired = false;
      state.error = '';
      state.lastUpdated = formatUpdatedTime(result.data.generatedAt);
      saveCache(result.data);
    } else {
      state.online = false;
      state.ssoRequired = !!result.ssoRequired;
      state.error = result.error || 'Unavailable';
      if (!state.data) {
        state.data = loadCache();
      }
    }
    render();
  }

  function init() {
    if (!document.getElementById(CONTAINER_ID)) return;
    injectStyles();
    var cached = loadCache();
    if (cached) {
      state.data = cached;
    }
    render();
    refresh();
    if (!state.timerId) {
      state.timerId = setInterval(function () {
        if (!document.hidden) refresh();
      }, REFRESH_MS);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
