/* ==========================================================================
 * NUC Storage Intelligence, Symlink Self-Healer & Space Reclaimer (Isolated)
 * Consumes /api/storage/intelligence & POST /api/storage/heal-symlinks
 * ========================================================================== */
(function () {
  'use strict';

  var CONTAINER_ID = 'storage-intelligence-panel';
  var BODY_ID = 'storage-intelligence-body';
  var HEVC_CARD_ID = 'hevc-qsv-reclaim-card';
  var BM_CARD_ID = 'baremetal-backup-card';
  var REFRESH_MS = 120000;
  var HEVC_REFRESH_MS = 30000;
  var pollTimer = null;
  var hevcTimer = null;
  var hevcSubmitting = false;
  var bmSubmitting = { drain: false, backup: false };

  function getIntelRoot() {
    return document.getElementById(BODY_ID) || document.getElementById(CONTAINER_ID);
  }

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
    var mins = Math.round((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return mins + 'm ago';
    var hrs = Math.floor(mins / 60);
    if (hrs < 48) return hrs + 'h ' + (mins % 60) + 'm ago';
    return Math.floor(hrs / 24) + 'd ago';
  }

  function getApiBases() {
    var proto = (typeof window !== 'undefined' && window.location && window.location.protocol) || '';
    var isHttps = proto === 'https:';
    var bases = isHttps
      ? ['https://wake-lan.digitalresolve.ca', 'https://wake.digitalresolve.ca']
      : ['http://192.168.2.35:8082', 'https://wake-lan.digitalresolve.ca', 'https://wake.digitalresolve.ca'];
    if (typeof window !== 'undefined' && typeof window.API_BASE === 'string' && window.API_BASE) {
      var b = window.API_BASE.replace(/\/$/, '');
      if (bases.indexOf(b) === -1) bases.unshift(b);
    }
    return bases;
  }

  function getCredentialsMode(url) {
    return /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url) ? 'include' : 'omit';
  }

  function getSensorEndpoints() {
    var proto = (typeof window !== 'undefined' && window.location && window.location.protocol) || '';
    var isHttps = proto === 'https:';
    return isHttps
      ? ['https://wake-lan.digitalresolve.ca/api/sensors', 'https://sensors-lan.digitalresolve.ca/api/sensors', 'https://wake.digitalresolve.ca/api/sensors']
      : ['https://wake-lan.digitalresolve.ca/api/sensors', 'https://sensors-lan.digitalresolve.ca/api/sensors', 'http://192.168.2.35:8097/api/sensors', 'https://wake.digitalresolve.ca/api/sensors'];
  }

  function getSensorCredentialsMode(url) {
    return /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url) ? 'include' : 'omit';
  }

  async function fetchStorageSensors() {
    var urls = getSensorEndpoints();
    var lastErr = null;
    for (var i = 0; i < urls.length; i++) {
      var url = urls[i];
      var isWanWake = /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url);
      var timeoutMs = isWanWake ? 6000 : 2500;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
      try {
        var opts = { method: 'GET', cache: 'no-store', credentials: getSensorCredentialsMode(url) };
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
        var list = data && Array.isArray(data.sensors) ? data.sensors : null;
        if (list) {
          var hevcSensor = null;
          var bmSensor = null;
          for (var si = 0; si < list.length; si++) {
            var item = list[si];
            if (!item) continue;
            if (item.id === 'homelab_hevc_reclaim') hevcSensor = item;
            else if (item.id === 'homelab_baremetal_backup') bmSensor = item;
          }
          if (hevcSensor || bmSensor) {
            return { ok: true, hevc: hevcSensor, baremetal: bmSensor, url: url };
          }
          lastErr = 'Sensor not found';
        } else {
          lastErr = 'Invalid sensors payload';
        }
      } catch (err) {
        if (tid) clearTimeout(tid);
        lastErr = err && err.message ? err.message : 'Network error';
      }
    }
    return { ok: false, error: lastErr || 'Unavailable' };
  }

  function parseHevcMessage(msg) {
    var raw = String(msg || '');
    var filesMatch = raw.match(/(\d+)\s+files?\s+converted/i);
    var filesConverted = filesMatch ? Number(filesMatch[1]) : null;
    var transMatch = raw.match(/Transcoding:\s*([^•|\r\n]+)/i);
    var currentFile = transMatch ? transMatch[1].trim() : '';
    if (/^(none|idle|n\/a|--)$/i.test(currentFile)) currentFile = '';
    var runMatch = raw.match(/Last\s*run:\s*([^•|\r\n]+)/i);
    var lastRun = runMatch ? runMatch[1].trim() : '';
    return {
      filesConverted: filesConverted,
      currentFile: currentFile,
      lastRun: lastRun
    };
  }

  function renderHevcSparkline(sparkEl, sensor) {
    if (!sparkEl) return;
    if (!sensor) {
      sparkEl.innerHTML = '';
      sparkEl.style.display = 'none';
      return;
    }

    var totalSavedGB = 0;
    if (typeof sensor.totalSavedGB === 'number' && !isNaN(sensor.totalSavedGB)) {
      totalSavedGB = sensor.totalSavedGB;
    } else if (typeof sensor.valueNum === 'number' && !isNaN(sensor.valueNum)) {
      totalSavedGB = sensor.valueNum;
    } else {
      var parsedVal = parseFloat(String(sensor.value || '').replace(/[^0-9.-]/g, ''));
      if (!isNaN(parsedVal)) totalSavedGB = parsedVal;
    }
    totalSavedGB = Math.max(0, totalSavedGB);

    var rawConvs = Array.isArray(sensor.recentConversions) ? sensor.recentConversions : [];
    // Recent conversions arrive newest-first; reverse first so ties keep chronological order.
    var ordered = rawConvs.slice().reverse().sort(function (a, b) {
      var ta = Date.parse(String((a && a.timestamp) || '').replace(' ', 'T'));
      var tb = Date.parse(String((b && b.timestamp) || '').replace(' ', 'T'));
      if (!isNaN(ta) && !isNaN(tb) && ta !== tb) return ta - tb;
      return String((a && a.timestamp) || '').localeCompare(String((b && b.timestamp) || ''));
    });

    sparkEl.style.display = 'block';

    if (ordered.length < 2) {
      sparkEl.innerHTML =
        '<div style="background:rgba(2,6,23,0.45);border:1px solid rgba(255,255,255,0.06);border-radius:8px;padding:8px 10px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 10px;">' +
          '<span style="font-size:0.67rem;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.04em;">Cumulative Reclaim History</span>' +
          '<span style="font-size:0.71rem;color:#64748b;">Baseline: <span class="mono" style="color:#7dd3fc;font-weight:600;">' + totalSavedGB.toFixed(2) + ' GB</span> reclaimed — trend line appears after 2+ logged conversions.</span>' +
        '</div>';
      return;
    }

    var sumRecent = 0;
    for (var si = 0; si < ordered.length; si++) {
      sumRecent += Math.max(0, Number((ordered[si] && ordered[si].savedGB) || 0));
    }
    var anchorTotal = totalSavedGB > 0 ? totalSavedGB : sumRecent;
    var points = [];
    var running = anchorTotal;
    for (var ri = ordered.length - 1; ri >= 0; ri--) {
      var conv = ordered[ri] || {};
      var stepSaved = Math.max(0, Number(conv.savedGB) || 0);
      points.unshift({
        cumGB: Math.max(0, running),
        savedGB: stepSaved,
        name: String(conv.name || 'video'),
        timestamp: String(conv.timestamp || '')
      });
      running = Math.max(0, running - stepSaved);
    }

    var minVal = points[0].cumGB;
    var maxVal = points[points.length - 1].cumGB;
    for (var pi = 0; pi < points.length; pi++) {
      if (points[pi].cumGB < minVal) minVal = points[pi].cumGB;
      if (points[pi].cumGB > maxVal) maxVal = points[pi].cumGB;
    }
    var yBase = Math.max(0, minVal * 0.85);
    var ySpan = Math.max(0.5, maxVal - yBase);

    var svgW = 1000;
    var svgH = 100;
    var padXPct = 1.5;
    var padTopPct = 14;
    var padBotPct = 14;
    var plotWPct = 100 - padXPct * 2;
    var plotHPct = 100 - padTopPct - padBotPct;

    var coords = [];
    for (var ci = 0; ci < points.length; ci++) {
      var xPct = points.length === 1 ? 50 : (padXPct + (ci / (points.length - 1)) * plotWPct);
      var normY = (points[ci].cumGB - yBase) / ySpan;
      var yPct = padTopPct + (1 - Math.max(0, Math.min(1, normY))) * plotHPct;
      coords.push({
        xPct: Number(xPct.toFixed(2)),
        yPct: Number(yPct.toFixed(2)),
        xSvg: Number((xPct * 10).toFixed(1)),
        ySvg: Number(yPct.toFixed(1)),
        pt: points[ci]
      });
    }

    var polyPts = coords.map(function (c) { return c.xSvg + ',' + c.ySvg; }).join(' ');
    var baseYSvg = 100 - padBotPct + 4;
    var areaPts = coords[0].xSvg + ',' + baseYSvg + ' ' + polyPts + ' ' + coords[coords.length - 1].xSvg + ',' + baseYSvg;

    var dotsHtml = '';
    for (var di = 0; di < coords.length; di++) {
      var cd = coords[di];
      var isLast = di === coords.length - 1;
      var tip = cd.pt.name + ' (+' + cd.pt.savedGB.toFixed(2) + ' GB \u2192 ' + cd.pt.cumGB.toFixed(2) + ' GB)' + (cd.pt.timestamp ? ' • ' + cd.pt.timestamp : '');
      if (isLast) {
        dotsHtml += '<span title="' + escapeHtml(tip) + '" style="position:absolute;left:' + cd.xPct + '%;top:' + cd.yPct + '%;transform:translate(-50%,-50%);width:7px;height:7px;border-radius:50%;background:#6ee7b7;border:1.5px solid #0f172a;box-shadow:0 0 0 4px rgba(110,231,183,0.22);box-sizing:content-box;pointer-events:auto;"></span>';
      } else {
        dotsHtml += '<span title="' + escapeHtml(tip) + '" style="position:absolute;left:' + cd.xPct + '%;top:' + cd.yPct + '%;transform:translate(-50%,-50%);width:5px;height:5px;border-radius:50%;background:#38bdf8;border:1.5px solid #0f172a;box-sizing:content-box;pointer-events:auto;"></span>';
      }
    }

    var fmtShortTs = function (ts, fallback) {
      var s = String(ts || '').trim();
      var m = s.match(/^\d{4}-(\d{2}-\d{2})\s+(\d{2}:\d{2})/);
      return m ? (m[1] + ' ' + m[2]) : (s ? s.slice(0, 16) : fallback);
    };
    var startLabel = points[0].cumGB.toFixed(2) + ' GB';
    var endLabel = anchorTotal.toFixed(2) + ' GB';
    var startTs = fmtShortTs(points[0].timestamp, 'Start');
    var endTs = fmtShortTs(points[points.length - 1].timestamp, 'Now');

    sparkEl.innerHTML =
      '<div style="background:rgba(2,6,23,0.45);border:1px solid rgba(255,255,255,0.06);border-radius:8px;padding:9px 11px;min-width:0;max-width:100%;overflow:hidden;">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 10px;margin-bottom:5px;">' +
          '<span style="font-size:0.67rem;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.04em;">Cumulative Reclaim History</span>' +
          '<span class="mono" style="font-size:0.69rem;font-weight:600;color:#7dd3fc;">' + escapeHtml(startLabel) + ' &rarr; <span style="color:#6ee7b7;font-weight:700;">' + escapeHtml(endLabel) + '</span></span>' +
        '</div>' +
        '<div style="position:relative;width:100%;height:64px;">' +
          '<svg viewBox="0 0 ' + svgW + ' ' + svgH + '" preserveAspectRatio="none" role="img" aria-label="Cumulative HEVC GB reclaimed sparkline from ' + escapeHtml(startLabel) + ' to ' + escapeHtml(endLabel) + '" style="width:100%;height:100%;display:block;overflow:visible;">' +
            '<defs>' +
              '<linearGradient id="hevc-reclaim-spark-grad" x1="0" y1="0" x2="0" y2="1">' +
                '<stop offset="0%" stop-color="#38bdf8" stop-opacity="0.32"></stop>' +
                '<stop offset="100%" stop-color="#38bdf8" stop-opacity="0.01"></stop>' +
              '</linearGradient>' +
            '</defs>' +
            '<line x1="15" y1="' + baseYSvg + '" x2="985" y2="' + baseYSvg + '" stroke="rgba(148,163,184,0.14)" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"></line>' +
            '<polygon points="' + areaPts + '" fill="url(#hevc-reclaim-spark-grad)"></polygon>' +
            '<polyline points="' + polyPts + '" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"></polyline>' +
          '</svg>' +
          dotsHtml +
        '</div>' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;font-size:0.65rem;color:#64748b;min-width:0;">' +
          '<span class="mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Start: ' + escapeHtml(startLabel) + ' (' + escapeHtml(startTs) + ')</span>' +
          '<span class="mono" style="color:#94a3b8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;">Total: ' + escapeHtml(endLabel) + ' (' + escapeHtml(endTs) + ')</span>' +
        '</div>' +
      '</div>';
  }

  function renderHevcReclaim(sensor, errText) {
    var card = document.getElementById(HEVC_CARD_ID);
    if (!card) return;
    var badgeEl = document.getElementById('hevc-reclaim-status-badge');
    var gbEl = document.getElementById('hevc-reclaim-gb');
    var filesEl = document.getElementById('hevc-reclaim-files');
    var curEl = document.getElementById('hevc-reclaim-current');
    var runEl = document.getElementById('hevc-reclaim-lastrun');
    var sparkEl = document.getElementById('hevc-reclaim-sparkline');
    var migEl = document.getElementById('hevc-codec-migration');
    var candCountEl = document.getElementById('hevc-candidates-count');
    var candBodyEl = document.getElementById('hevc-candidates-body');
    var recentEl = document.getElementById('hevc-reclaim-recent');
    var runBtn = document.getElementById('btn-hevc-reclaim-run');
    if (!badgeEl || !gbEl || !filesEl || !curEl || !runEl) return;

    if (!sensor) {
      badgeEl.textContent = 'Unavailable';
      badgeEl.style.background = 'rgba(245, 158, 11, 0.14)';
      badgeEl.style.borderColor = 'rgba(245, 158, 11, 0.35)';
      badgeEl.style.color = '#fbbf24';
      gbEl.textContent = '--';
      filesEl.textContent = '--';
      curEl.textContent = errText ? ('Sensor offline (' + errText + ')') : 'Sensor offline';
      curEl.title = curEl.textContent;
      curEl.style.color = '#94a3b8';
      runEl.textContent = '--';
      renderHevcSparkline(sparkEl, null);
      if (migEl) {
        migEl.innerHTML = '';
        migEl.style.display = 'none';
      }
      if (candCountEl) candCountEl.textContent = '';
      if (candBodyEl) {
        candBodyEl.innerHTML = '<div style="font-size:0.72rem;color:#64748b;">Reclaim candidates unavailable while sensor is offline.</div>';
      }
      if (recentEl) {
        recentEl.innerHTML = '<div style="font-size:0.72rem;color:#64748b;">Recent conversions unavailable while sensor is offline.</div>';
      }
      if (runBtn && !hevcSubmitting) {
        runBtn.textContent = 'Run HEVC Reclaim Now';
      }
      return;
    }

    var parsed = parseHevcMessage(sensor.message);
    var gbText = '--';
    if (typeof sensor.value === 'string' && /\d/.test(sensor.value)) {
      gbText = sensor.value.trim();
    } else if (typeof sensor.valueNum === 'number' && !isNaN(sensor.valueNum)) {
      gbText = sensor.valueNum.toFixed(2) + ' ' + (sensor.unit || 'GB');
    }

    var isActive = Boolean(parsed.currentFile);
    if (isActive) {
      badgeEl.innerHTML = '<span style="width:6px;height:6px;border-radius:50%;background:#38bdf8;box-shadow:0 0 6px #38bdf8;display:inline-block;"></span>Active Transcoding';
      badgeEl.style.background = 'rgba(56, 189, 248, 0.16)';
      badgeEl.style.borderColor = 'rgba(56, 189, 248, 0.42)';
      badgeEl.style.color = '#38bdf8';
    } else {
      badgeEl.innerHTML = '<span style="width:6px;height:6px;border-radius:50%;background:#34d399;box-shadow:0 0 6px #34d399;display:inline-block;"></span>Ready';
      badgeEl.style.background = 'rgba(16, 185, 129, 0.15)';
      badgeEl.style.borderColor = 'rgba(16, 185, 129, 0.36)';
      badgeEl.style.color = '#6ee7b7';
    }

    if (runBtn && !hevcSubmitting) {
      runBtn.textContent = isActive ? 'Transcoding Active' : 'Run HEVC Reclaim Now';
    }

    gbEl.textContent = gbText;
    gbEl.style.color = isActive ? '#38bdf8' : '#6ee7b7';

    if (parsed.filesConverted !== null && !isNaN(parsed.filesConverted)) {
      filesEl.textContent = parsed.filesConverted.toLocaleString() + (parsed.filesConverted === 1 ? ' file' : ' files');
    } else {
      filesEl.textContent = '0 files';
    }

    if (isActive) {
      curEl.textContent = parsed.currentFile;
      curEl.title = parsed.currentFile;
      curEl.style.color = '#38bdf8';
    } else {
      curEl.textContent = 'Idle (Queue clear)';
      curEl.title = 'No active transcode in progress';
      curEl.style.color = '#94a3b8';
    }

    runEl.textContent = parsed.lastRun || '--';

    renderHevcSparkline(sparkEl, sensor);

    if (migEl) {
      var cm = (sensor && sensor.codecMix && Number(sensor.codecMix.totalGB) > 0) ? sensor.codecMix : null;
      if (!cm) {
        migEl.innerHTML = '';
        migEl.style.display = 'none';
      } else {
        var cmTotalGB = Number(cm.totalGB) || 0;
        var cmHevcGB = Number(cm.hevcGB) || 0;
        var cmH264GB = Number(cm.h264GB) || 0;
        var cmOtherGB = Number(cm.otherGB) || 0;
        var cmHevcPct = (typeof cm.hevcPct === 'number') ? cm.hevcPct : (cmTotalGB > 0 ? (cmHevcGB / cmTotalGB) * 100 : 0);
        var cmH264Pct = (typeof cm.h264Pct === 'number') ? cm.h264Pct : (cmTotalGB > 0 ? (cmH264GB / cmTotalGB) * 100 : 0);
        var cmOtherPct = (typeof cm.otherPct === 'number') ? cm.otherPct : Math.max(0, 100 - cmHevcPct - cmH264Pct);
        var wHevc = Math.max(0, Math.min(100, cmHevcPct));
        var wH264 = Math.max(0, Math.min(100 - wHevc, cmH264Pct));
        var wOther = Math.max(0, Math.min(100 - wHevc - wH264, cmOtherPct));
        var fmtGb = function (v) {
          var n = Number(v) || 0;
          return (n > 0 && n < 10) ? n.toFixed(1) : Math.round(n).toLocaleString();
        };
        var estSaveTxt = Number(cm.estimatedSaveGB || 0).toFixed(1);
        var reclCountTxt = (Number(cm.reclaimableCount) || 0).toLocaleString();
        migEl.style.display = 'block';
        migEl.innerHTML =
          '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 10px;margin-bottom:7px;min-width:0;">' +
            '<span style="font-size:0.67rem;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.04em;">LIBRARY CODEC MIGRATION</span>' +
            '<span class="mono" style="font-size:0.69rem;font-weight:600;padding:2px 8px;border-radius:9999px;background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.28);color:#7dd3fc;max-width:100%;white-space:normal;word-break:break-word;">~' + estSaveTxt + ' GB reclaimable (' + reclCountTxt + ' H.264 &gt;2 GB)</span>' +
          '</div>' +
          '<div style="display:flex;width:100%;height:8px;border-radius:9999px;overflow:hidden;background:rgba(2,6,23,0.65);border:1px solid rgba(255,255,255,0.06);">' +
            '<div style="width:' + wHevc.toFixed(1) + '%;background:#10b981;height:100%;transition:width 0.35s ease;" title="HEVC ' + cmHevcPct.toFixed(1) + '%"></div>' +
            '<div style="width:' + wH264.toFixed(1) + '%;background:#38bdf8;height:100%;transition:width 0.35s ease;" title="H.264 ' + cmH264Pct.toFixed(1) + '%"></div>' +
            '<div style="width:' + wOther.toFixed(1) + '%;background:#64748b;height:100%;transition:width 0.35s ease;" title="Other ' + cmOtherPct.toFixed(1) + '%"></div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px 14px;margin-top:7px;font-size:0.71rem;color:#cbd5e1;min-width:0;">' +
            '<span style="display:inline-flex;align-items:center;gap:5px;min-width:0;"><span style="width:7px;height:7px;border-radius:50%;background:#10b981;flex-shrink:0;"></span><span class="mono">HEVC ' + cmHevcPct.toFixed(1) + '% (' + fmtGb(cmHevcGB) + ' GB / ' + (Number(cm.hevcCount) || 0).toLocaleString() + ')</span></span>' +
            '<span style="display:inline-flex;align-items:center;gap:5px;min-width:0;"><span style="width:7px;height:7px;border-radius:50%;background:#38bdf8;flex-shrink:0;"></span><span class="mono">H.264 ' + cmH264Pct.toFixed(1) + '% (' + fmtGb(cmH264GB) + ' GB / ' + (Number(cm.h264Count) || 0).toLocaleString() + ')</span></span>' +
            '<span style="display:inline-flex;align-items:center;gap:5px;min-width:0;"><span style="width:7px;height:7px;border-radius:50%;background:#64748b;flex-shrink:0;"></span><span class="mono">Other ' + cmOtherPct.toFixed(1) + '% (' + fmtGb(cmOtherGB) + ' GB / ' + (Number(cm.otherCount) || 0).toLocaleString() + ')</span></span>' +
          '</div>';
      }
    }

    if (candBodyEl) {
      var candidates = (sensor.codecMix && Array.isArray(sensor.codecMix.topCandidates)) ? sensor.codecMix.topCandidates : [];
      if (candCountEl) candCountEl.textContent = '(' + candidates.length + ')';
      if (candidates.length === 0) {
        candBodyEl.innerHTML = '<div style="font-size:0.72rem;color:#94a3b8;">No large H.264/Remux reclaim candidates detected.</div>';
      } else {
        var candRows = '';
        for (var ci = 0; ci < candidates.length; ci++) {
          var cand = candidates[ci] || {};
          var cName = String(cand.name || 'Unknown');
          var cCodec = String(cand.codec || '--');
          var cSize = Number(cand.sizeGB || 0).toFixed(1);
          var cSave = Number(cand.estSaveGB || 0).toFixed(1);
          candRows +=
            '<tr style="border-top:1px solid rgba(255,255,255,0.05);">' +
              '<td style="padding:6px 8px;color:#e2e8f0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + escapeHtml(cName) + '">' + escapeHtml(cName) + '</td>' +
              '<td style="padding:6px 6px;"><span class="mono" style="font-size:0.66rem;padding:1px 6px;border-radius:9999px;background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.28);color:#7dd3fc;">' + escapeHtml(cCodec) + '</span></td>' +
              '<td class="mono" style="padding:6px 6px;text-align:right;color:#cbd5e1;white-space:nowrap;">' + cSize + ' GB</td>' +
              '<td class="mono" style="padding:6px 8px;text-align:right;color:#6ee7b7;font-weight:700;white-space:nowrap;">~' + cSave + ' GB</td>' +
            '</tr>';
        }
        candBodyEl.innerHTML =
          '<div style="overflow-x:auto;max-width:100%;border:1px solid rgba(255,255,255,0.06);border-radius:8px;background:rgba(2,6,23,0.42);">' +
            '<table style="width:100%;border-collapse:collapse;font-size:0.72rem;text-align:left;table-layout:fixed;">' +
              '<thead><tr style="background:rgba(15,23,42,0.85);color:#94a3b8;">' +
                '<th style="padding:6px 8px;">File</th>' +
                '<th style="padding:6px 6px;width:58px;">Codec</th>' +
                '<th style="padding:6px 6px;width:62px;text-align:right;">Size</th>' +
                '<th style="padding:6px 8px;width:70px;text-align:right;">Est. Save</th>' +
              '</tr></thead>' +
              '<tbody>' + candRows + '</tbody>' +
            '</table>' +
          '</div>';
      }
    }

    if (recentEl) {
      var recent = Array.isArray(sensor.recentConversions) ? sensor.recentConversions.slice(0, 5) : [];
      if (recent.length === 0) {
        recentEl.innerHTML = '<div style="font-size:0.72rem;color:#94a3b8;">Recent Conversions: No completed HEVC conversions logged yet.</div>';
      } else {
        var rowsHtml = '';
        for (var ri = 0; ri < recent.length; ri++) {
          var item = recent[ri] || {};
          var itemName = String(item.name || 'video');
          var origTxt = Number(item.origGB || 0).toFixed(2);
          var newTxt = Number(item.newGB || 0).toFixed(2);
          var savedTxt = Number(item.savedGB || 0).toFixed(2);
          var pctTxt = Number(item.savedPct || 0).toFixed(1);
          var tsTxt = item.timestamp ? (' • ' + String(item.timestamp)) : '';
          rowsHtml +=
            '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 10px;padding:6px 9px;border-radius:7px;background:rgba(2,6,23,0.42);border:1px solid rgba(255,255,255,0.05);min-width:0;max-width:100%;">' +
              '<span title="' + escapeHtml(itemName + tsTxt) + '" style="flex:1 1 180px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:0.74rem;font-weight:500;color:#e2e8f0;">' + escapeHtml(itemName) + '</span>' +
              '<span style="display:inline-flex;align-items:center;gap:7px;flex-shrink:0;max-width:100%;flex-wrap:wrap;">' +
                '<span class="mono" style="font-size:0.71rem;color:#94a3b8;white-space:nowrap;">' + origTxt + ' &rarr; ' + newTxt + ' GB</span>' +
                '<span class="mono" style="font-size:0.69rem;font-weight:700;padding:2px 7px;border-radius:9999px;background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.34);color:#6ee7b7;white-space:nowrap;">-' + savedTxt + ' GB (' + pctTxt + '%)</span>' +
              '</span>' +
            '</div>';
        }
        recentEl.innerHTML =
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">' +
            '<span style="font-size:0.67rem;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.04em;">Recent Conversions</span>' +
            '<span style="font-size:0.67rem;color:#64748b;">Last ' + recent.length + '</span>' +
          '</div>' +
          '<div style="display:flex;flex-direction:column;gap:5px;min-width:0;">' + rowsHtml + '</div>';
      }
    }
  }

  function renderBareMetalBackup(sensor, errText) {
    var card = document.getElementById(BM_CARD_ID);
    if (!card) return;
    var badgeEl = document.getElementById('bm-backup-status-badge');
    var imgEl = document.getElementById('bm-backup-image-gb');
    var hotEl = document.getElementById('bm-backup-hot-gb');
    var drainEl = document.getElementById('bm-backup-drain-badge');
    var runEl = document.getElementById('bm-backup-lastrun');
    var drainBtn = document.getElementById('btn-bm-hot-drain');
    var backupBtn = document.getElementById('btn-bm-run-backup');
    var nucPillEl = document.getElementById('bm-nuc-status-pill');
    var nucSumEl = document.getElementById('bm-nuc-summary');
    var nucSnapEl = document.getElementById('bm-nuc-snapshot');
    var dskPillEl = document.getElementById('bm-desktop-status-pill');
    var dskSumEl = document.getElementById('bm-desktop-summary');
    var dskSnapEl = document.getElementById('bm-desktop-snapshot');
    if (!badgeEl || !imgEl || !hotEl || !drainEl || !runEl) return;

    function styleHostPill(el, statusText, isPending) {
      if (!el) return;
      el.textContent = statusText;
      if (isPending) {
        el.style.background = 'rgba(148, 163, 184, 0.14)';
        el.style.borderColor = 'rgba(148, 163, 184, 0.3)';
        el.style.color = '#cbd5e1';
      } else if (/^(success|ok|healthy|protected)$/i.test(statusText)) {
        el.style.background = 'rgba(16, 185, 129, 0.14)';
        el.style.borderColor = 'rgba(16, 185, 129, 0.34)';
        el.style.color = '#6ee7b7';
      } else {
        el.style.background = 'rgba(245, 158, 11, 0.14)';
        el.style.borderColor = 'rgba(245, 158, 11, 0.34)';
        el.style.color = '#fbbf24';
      }
    }

    if (!sensor) {
      badgeEl.textContent = 'Unavailable';
      badgeEl.style.background = 'rgba(245, 158, 11, 0.14)';
      badgeEl.style.borderColor = 'rgba(245, 158, 11, 0.35)';
      badgeEl.style.color = '#fbbf24';
      imgEl.textContent = 'Offline';
      imgEl.style.color = '#94a3b8';
      hotEl.textContent = 'Offline';
      hotEl.style.color = '#94a3b8';
      drainEl.textContent = 'Unknown';
      drainEl.style.color = '#94a3b8';
      runEl.textContent = errText ? ('Sensor offline (' + errText + ')') : 'Sensor offline';
      runEl.style.color = '#94a3b8';
      styleHostPill(nucPillEl, 'Offline', false);
      if (nucSumEl) { nucSumEl.textContent = '--'; nucSumEl.style.color = '#94a3b8'; }
      if (nucSnapEl) { nucSnapEl.textContent = 'Snapshot: --'; nucSnapEl.title = ''; }
      styleHostPill(dskPillEl, 'Pending', true);
      if (dskSumEl) { dskSumEl.textContent = '--'; dskSumEl.style.color = '#94a3b8'; }
      if (dskSnapEl) { dskSnapEl.textContent = 'Snapshot: --'; dskSnapEl.title = ''; }
      if (drainBtn && !bmSubmitting.drain) {
        drainBtn.textContent = 'Drain Hot Tier';
        drainBtn.disabled = false;
      }
      if (backupBtn && !bmSubmitting.backup) {
        backupBtn.textContent = 'Run Backup';
        backupBtn.disabled = false;
      }
      return;
    }

    var isBackupActive = Boolean(sensor.backupActive);
    var isDrainActive = Boolean(sensor.drainActive);
    var isWarn = sensor.status === 'warn';
    var isDown = sensor.status === 'down';
    if (isBackupActive) {
      badgeEl.innerHTML = '<span class="pulse-dot" style="width:6px;height:6px;border-radius:50%;background:#38bdf8;box-shadow:0 0 6px #38bdf8;display:inline-block;"></span>Backup Active';
      badgeEl.style.background = 'rgba(56, 189, 248, 0.16)';
      badgeEl.style.borderColor = 'rgba(56, 189, 248, 0.42)';
      badgeEl.style.color = '#38bdf8';
    } else if (isDrainActive) {
      badgeEl.innerHTML = '<span class="pulse-dot" style="width:6px;height:6px;border-radius:50%;background:#38bdf8;box-shadow:0 0 6px #38bdf8;display:inline-block;"></span>Draining Hot Tier';
      badgeEl.style.background = 'rgba(14, 165, 233, 0.16)';
      badgeEl.style.borderColor = 'rgba(56, 189, 248, 0.42)';
      badgeEl.style.color = '#38bdf8';
    } else if (isDown) {
      badgeEl.innerHTML = '<span style="width:6px;height:6px;border-radius:50%;background:#f87171;box-shadow:0 0 6px #f87171;display:inline-block;"></span>Offline';
      badgeEl.style.background = 'rgba(239, 68, 68, 0.15)';
      badgeEl.style.borderColor = 'rgba(239, 68, 68, 0.38)';
      badgeEl.style.color = '#fca5a5';
    } else if (isWarn) {
      badgeEl.innerHTML = '<span style="width:6px;height:6px;border-radius:50%;background:#fbbf24;box-shadow:0 0 6px #fbbf24;display:inline-block;"></span>Attention';
      badgeEl.style.background = 'rgba(245, 158, 11, 0.15)';
      badgeEl.style.borderColor = 'rgba(245, 158, 11, 0.38)';
      badgeEl.style.color = '#fbbf24';
    } else {
      badgeEl.innerHTML = '<span style="width:6px;height:6px;border-radius:50%;background:#34d399;box-shadow:0 0 6px #34d399;display:inline-block;"></span>Protected';
      badgeEl.style.background = 'rgba(16, 185, 129, 0.15)';
      badgeEl.style.borderColor = 'rgba(16, 185, 129, 0.36)';
      badgeEl.style.color = '#6ee7b7';
    }

    if (backupBtn && !bmSubmitting.backup) {
      backupBtn.textContent = isBackupActive ? 'Backup Active' : 'Run Backup';
      backupBtn.disabled = isBackupActive;
    }
    if (drainBtn && !bmSubmitting.drain) {
      drainBtn.textContent = isDrainActive ? 'Draining...' : 'Drain Hot Tier';
      drainBtn.disabled = isDrainActive;
    }

    var imgGb = Number(sensor.imageGB != null ? sensor.imageGB : (sensor.valueNum != null ? sensor.valueNum : 0));
    imgEl.textContent = imgGb.toFixed(1) + ' GB';
    imgEl.style.color = imgGb > 0 ? '#6ee7b7' : '#fbbf24';
    imgEl.title = sensor.latestSnapshot ? ('Latest snapshot: ' + String(sensor.latestSnapshot)) : '';

    var hotGb = Number(sensor.hotTierGB || 0);
    var hotItems = Number(sensor.hotTierItems || 0);
    hotEl.textContent = hotGb.toFixed(1) + ' GB (' + hotItems.toLocaleString() + ' items)';
    hotEl.style.color = hotGb >= 350 ? '#fbbf24' : '#f1f5f9';

    var drainOn = Boolean(sensor.preBackupDrainEnabled);
    drainEl.innerHTML = drainOn
      ? '<span style="display:inline-flex;align-items:center;gap:5px;padding:1px 8px;border-radius:9999px;background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.34);color:#6ee7b7;font-size:0.74rem;">Enabled</span>'
      : '<span style="display:inline-flex;align-items:center;gap:5px;padding:1px 8px;border-radius:9999px;background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.34);color:#fbbf24;font-size:0.74rem;">Disabled</span>';

    var lastTs = sensor.lastBackupTs ? String(sensor.lastBackupTs) : '';
    var lastStatus = sensor.lastBackupStatus ? String(sensor.lastBackupStatus) : '';
    if (lastTs) {
      var rel = fmtRel(lastTs);
      runEl.textContent = lastStatus ? (rel + ' (' + lastStatus + ')') : rel;
      runEl.title = lastTs + (sensor.latestSnapshot ? (' • ' + String(sensor.latestSnapshot)) : '');
      runEl.style.color = lastStatus === 'success' ? '#cbd5e1' : '#fbbf24';
    } else {
      runEl.textContent = lastStatus ? ('No timestamp (' + lastStatus + ')') : 'Not recorded';
      runEl.title = '';
      runEl.style.color = '#94a3b8';
    }

    styleHostPill(nucPillEl, lastStatus || (imgGb > 0 ? 'Protected' : 'Pending'), !lastStatus && imgGb <= 0);
    if (nucSumEl) {
      var nucParts = [imgGb.toFixed(1) + ' GB'];
      if (lastTs) nucParts.push(fmtRel(lastTs));
      nucSumEl.textContent = nucParts.join(' • ');
      nucSumEl.style.color = imgGb > 0 ? '#6ee7b7' : '#fbbf24';
    }
    if (nucSnapEl) {
      var nucSnapTxt = sensor.latestSnapshot ? ('Snapshot: ' + String(sensor.latestSnapshot)) : 'Snapshot: --';
      nucSnapEl.textContent = nucSnapTxt;
      nucSnapEl.title = nucSnapTxt;
    }

    var dsk = (sensor.desktop && typeof sensor.desktop === 'object') ? sensor.desktop : null;
    if (!dsk) {
      styleHostPill(dskPillEl, 'Pending', true);
      if (dskSumEl) {
        dskSumEl.textContent = '--';
        dskSumEl.style.color = '#94a3b8';
      }
      if (dskSnapEl) {
        dskSnapEl.textContent = 'Snapshot: --';
        dskSnapEl.title = '';
      }
    } else {
      var dskStatus = dsk.lastBackupStatus ? String(dsk.lastBackupStatus) : 'Pending';
      var dskHasGb = dsk.imageGB != null && isFinite(Number(dsk.imageGB));
      var dskGb = dskHasGb ? Number(dsk.imageGB) : 0;
      var dskTs = dsk.lastBackupTs ? String(dsk.lastBackupTs) : '';
      styleHostPill(dskPillEl, dskStatus, dskStatus === 'Pending');
      if (dskSumEl) {
        var dskText = dskHasGb ? (dskGb.toFixed(1) + ' GB') : '--';
        if (dskTs) dskText += ' • ' + fmtRel(dskTs);
        dskSumEl.textContent = dskText;
        dskSumEl.style.color = dskHasGb && dskGb > 0 ? '#6ee7b7' : '#cbd5e1';
      }
      if (dskSnapEl) {
        var dskSnapTxt = dsk.latestSnapshot ? ('Snapshot: ' + String(dsk.latestSnapshot)) : 'Snapshot: --';
        dskSnapEl.textContent = dskSnapTxt;
        dskSnapEl.title = dskSnapTxt;
      }
    }
  }

  async function fetchIntel() {
    var bases = getApiBases();
    var lastErr = null;
    for (var i = 0; i < bases.length; i++) {
      var url = bases[i] + '/api/storage/intelligence';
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
        if (data && typeof data === 'object' && data.symlinkHealth) {
          return { ok: true, data: data, base: bases[i] };
        }
        lastErr = 'Invalid payload';
      } catch (err) {
        if (tid) clearTimeout(tid);
        lastErr = err && err.message ? err.message : 'Network error';
      }
    }
    return { ok: false, error: lastErr || 'Unavailable' };
  }

  async function triggerHealScan(btn) {
    if (!btn) return;
    btn.disabled = true;
    var origText = btn.textContent;
    btn.textContent = 'Starting Heal Scan...';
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
    var ok = false;
    var msg = 'Unable to trigger heal scan (SSO or LAN required).';
    for (var i = 0; i < bases.length; i++) {
      var url = bases[i] + '/api/storage/heal-symlinks';
      try {
        var opts = { method: 'POST', headers: headers, body: '{}', credentials: getCredentialsMode(url) };
        var res = await fetch(url, opts);
        var j = await res.json().catch(function () { return null; });
        if (res.ok && j && j.status === 'success') {
          ok = true;
          msg = j.message || 'Storage Intelligence & symlink self-heal triggered on NUC.';
          break;
        } else if (j && j.message) {
          msg = j.message;
        }
      } catch (_err) {}
    }
    if (typeof window.showToast === 'function') {
      window.showToast(ok ? 'success' : 'error', msg, '');
    }
    btn.textContent = ok ? 'Scan Running on NUC...' : origText;
    setTimeout(function () {
      btn.disabled = false;
      btn.textContent = origText;
    }, 6000);
  }

  async function triggerHevcReclaim(btn) {
    if (!btn || hevcSubmitting) return;
    hevcSubmitting = true;
    btn.disabled = true;
    var origText = btn.textContent;
    btn.textContent = 'Starting HEVC Reclaim...';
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
    var ok = false;
    var alreadyRunning = false;
    var msg = 'Unable to trigger HEVC QSV reclaimer (SSO or LAN required).';
    for (var i = 0; i < bases.length; i++) {
      var url = bases[i] + '/api/storage/hevc-reclaim';
      try {
        var opts = { method: 'POST', headers: headers, body: '{}', credentials: getCredentialsMode(url) };
        var res = await fetch(url, opts);
        var j = await res.json().catch(function () { return null; });
        if (res.ok && j && j.status === 'success') {
          ok = true;
          alreadyRunning = Boolean(j.alreadyRunning);
          msg = j.message || 'HEVC QSV background reclaimer started on NUC.';
          break;
        } else if (j && j.message) {
          msg = j.message;
        }
      } catch (_err) {}
    }
    if (typeof window.showToast === 'function') {
      window.showToast(ok ? 'success' : 'error', msg, '');
    }
    btn.textContent = ok ? (alreadyRunning ? 'Transcoding Active' : 'Reclaim Started...') : origText;
    setTimeout(function () {
      hevcSubmitting = false;
      btn.disabled = false;
      if (!ok) {
        btn.textContent = origText;
      }
      loadHevcReclaim();
    }, 3000);
  }

  async function triggerBareMetalAction(btn, cfg) {
    if (!btn || bmSubmitting[cfg.key]) return;
    if (cfg.confirmText && typeof window.confirm === 'function' && !window.confirm(cfg.confirmText)) {
      return;
    }
    bmSubmitting[cfg.key] = true;
    btn.disabled = true;
    var origText = btn.textContent;
    btn.textContent = cfg.busyText;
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
    var ok = false;
    var alreadyRunning = false;
    var authRequired = false;
    var msg = cfg.fallbackErrMsg;
    for (var i = 0; i < bases.length; i++) {
      var url = bases[i] + cfg.endpoint;
      try {
        var opts = { method: 'POST', headers: headers, body: '{}', credentials: getCredentialsMode(url) };
        var res = await fetch(url, opts);
        var j = await res.json().catch(function () { return null; });
        if (res.status === 401 || res.status === 403) {
          authRequired = true;
          msg = (j && j.message) || 'Admin sign-in or M365 SSO required (HTTP ' + res.status + ').';
          continue;
        }
        if (res.ok && j && j.status === 'success') {
          ok = true;
          alreadyRunning = Boolean(j.alreadyRunning);
          msg = j.message || (alreadyRunning ? cfg.alreadyRunningMsg : cfg.startedMsg);
          break;
        } else if (j && j.message) {
          msg = j.message;
        }
      } catch (_err) {}
    }
    if (typeof window.showToast === 'function') {
      if (ok) {
        window.showToast(alreadyRunning ? 'info' : 'success', msg, '');
      } else if (authRequired) {
        window.showToast('error', 'Admin Sign-In Required', msg);
      } else {
        window.showToast('error', msg, '');
      }
    }
    btn.textContent = ok ? (alreadyRunning ? cfg.alreadyRunningText : cfg.startedText) : origText;
    setTimeout(function () {
      bmSubmitting[cfg.key] = false;
      btn.disabled = false;
      btn.textContent = origText;
      loadStorageSensors();
      loadBackupLog();
    }, 3000);
  }

  async function fetchBackupLog() {
    var bases = getApiBases();
    var lastErr = null;
    for (var i = 0; i < bases.length; i++) {
      var url = bases[i] + '/api/storage/backup-log';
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
        if (data && data.ok && Array.isArray(data.lines)) {
          return { ok: true, data: data };
        }
        lastErr = (data && data.message) ? String(data.message) : 'Invalid payload';
      } catch (err) {
        if (tid) clearTimeout(tid);
        lastErr = err && err.message ? err.message : 'Network error';
      }
    }
    return { ok: false, error: lastErr || 'Unavailable' };
  }

  function renderBackupLog(payload, errText) {
    var bodyEl = document.getElementById('bm-activity-log-body');
    var countEl = document.getElementById('bm-activity-log-count');
    var updEl = document.getElementById('bm-activity-log-updated');
    if (!bodyEl) return;

    if (!payload) {
      if (countEl) countEl.textContent = '(offline)';
      if (updEl) updEl.textContent = '';
      bodyEl.innerHTML = '<div style="color:#94a3b8;">Recent activity log unavailable (' + escapeHtml(errText || 'Offline') + ').</div>';
      return;
    }

    var lines = Array.isArray(payload.lines) ? payload.lines : [];
    if (countEl) {
      countEl.textContent = '(' + lines.length + ' ' + (lines.length === 1 ? 'entry' : 'entries') + ')';
    }
    if (updEl) {
      updEl.textContent = payload.updatedAt ? ('• ' + fmtRel(payload.updatedAt)) : '';
    }

    if (lines.length === 0) {
      bodyEl.innerHTML = '<div style="color:#94a3b8;">No recent drain or backup log entries recorded yet.</div>';
      return;
    }

    var pillMap = {
      'drain': { label: 'Drain', bg: 'rgba(56,189,248,0.14)', border: 'rgba(56,189,248,0.34)', color: '#7dd3fc' },
      'hot-drain': { label: 'Hot-Drain', bg: 'rgba(245,158,11,0.14)', border: 'rgba(245,158,11,0.34)', color: '#fbbf24' },
      'backup': { label: 'Backup', bg: 'rgba(16,185,129,0.14)', border: 'rgba(16,185,129,0.34)', color: '#6ee7b7' }
    };

    var rowsHtml = '';
    for (var i = 0; i < lines.length; i++) {
      var item = lines[i] || {};
      var src = String(item.source || 'log').toLowerCase();
      var pill = pillMap[src] || { label: src, bg: 'rgba(148,163,184,0.14)', border: 'rgba(148,163,184,0.3)', color: '#cbd5e1' };
      var borderBottom = (i < lines.length - 1) ? 'border-bottom:1px solid rgba(255,255,255,0.05);' : '';
      rowsHtml +=
        '<div style="display:flex;align-items:flex-start;gap:7px;padding:4px 0;' + borderBottom + 'min-width:0;">' +
          '<span style="flex-shrink:0;font-size:0.63rem;font-weight:700;padding:1px 6px;border-radius:9999px;background:' + pill.bg + ';border:1px solid ' + pill.border + ';color:' + pill.color + ';line-height:1.35;">' + escapeHtml(pill.label) + '</span>' +
          '<span style="min-width:0;flex:1;color:#cbd5e1;word-break:break-word;overflow-wrap:anywhere;">' + escapeHtml(item.text || '') + '</span>' +
        '</div>';
    }
    bodyEl.innerHTML = rowsHtml;
  }

  var fetchingBackupLog = false;
  async function loadBackupLog() {
    if (!document.getElementById('bm-activity-log-body') || fetchingBackupLog) return;
    fetchingBackupLog = true;
    try {
      var res = await fetchBackupLog();
      if (res.ok) {
        renderBackupLog(res.data, '');
      } else {
        renderBackupLog(null, res.error);
      }
    } finally {
      fetchingBackupLog = false;
    }
  }

  function triggerHotDrain(btn) {
    return triggerBareMetalAction(btn, {
      key: 'drain',
      endpoint: '/api/storage/hot-drain',
      busyText: 'Starting Drain...',
      startedText: 'Drain Started...',
      alreadyRunningText: 'Drain Active',
      startedMsg: 'Hot-tier drain started on NUC.',
      alreadyRunningMsg: 'Hot-tier drain is already running on NUC.',
      fallbackErrMsg: 'Unable to trigger hot-tier drain (SSO or LAN required).'
    });
  }

  function triggerBareMetalBackup(btn) {
    return triggerBareMetalAction(btn, {
      key: 'backup',
      endpoint: '/api/storage/baremetal-backup',
      confirmText: 'Start a fresh NUC bare-metal backup (with pre-backup hot-tier drain)?',
      busyText: 'Starting Backup...',
      startedText: 'Backup Started...',
      alreadyRunningText: 'Backup Active',
      startedMsg: 'NUC bare-metal backup started.',
      alreadyRunningMsg: 'NUC bare-metal backup is already running.',
      fallbackErrMsg: 'Unable to trigger bare-metal backup (SSO or LAN required).'
    });
  }

  function renderIntel(d) {
    var root = getIntelRoot();
    if (!root) return;

    var sym = d.symlinkHealth || {};
    var dup = d.duplicates || {};
    var rec = d.reclaimCandidates || {};
    var orp = d.orphans || {};
    var cats = Array.isArray(d.categories) ? d.categories : [];
    var drives = Array.isArray(d.drives) ? d.drives : [];
    var topRec = Array.isArray(rec.items) ? rec.items.slice(0, 8) : [];
    var topDup = Array.isArray(dup.items) ? dup.items.slice(0, 6) : [];
    var brokenList = Array.isArray(sym.brokenSample) ? sym.brokenSample.slice(0, 8) : [];

    var eDrive = null;
    for (var di = 0; di < drives.length; di++) {
      if (String(drives[di].drive || '').toUpperCase().indexOf('E') === 0) {
        eDrive = drives[di];
        break;
      }
    }
    var ePct = eDrive ? Number(eDrive.usedPct || 0) : 0;
    var eFree = eDrive ? Number(eDrive.freeGB || 0) : 0;

    var catRowsHtml = '';
    for (var ci = 0; ci < cats.length; ci++) {
      var c = cats[ci];
      catRowsHtml +=
        '<div style="display:grid;grid-template-columns:110px 85px 85px 1fr;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;background:rgba(15,23,42,0.55);border:1px solid rgba(255,255,255,0.05);font-size:0.76rem;">' +
        '<span style="color:#f1f5f9;font-weight:600;">' + escapeHtml(c.name) + '</span>' +
        '<span style="color:#38bdf8;">' + Number(c.onEGB || 0).toFixed(1) + ' GB (E:)</span>' +
        '<span style="color:#94a3b8;">' + Number(c.logicalGB || 0).toFixed(0) + ' GB all</span>' +
        '<span style="color:#64748b;text-align:right;">' + Number(c.fileCount || 0).toLocaleString() + ' files</span>' +
        '</div>';
    }

    var recRowsHtml = '';
    if (topRec.length === 0) {
      recRowsHtml = '<tr><td colspan="5" style="padding:10px;color:#6ee7b7;text-align:center;">No oversized remux/H.264 bloat candidates detected.</td></tr>';
    } else {
      for (var ri = 0; ri < topRec.length; ri++) {
        var r = topRec[ri];
        recRowsHtml +=
          '<tr style="border-bottom:1px solid rgba(255,255,255,0.05);">' +
          '<td style="padding:6px 8px;color:#f1f5f9;font-weight:500;">' + escapeHtml(r.title) + '</td>' +
          '<td style="padding:6px 8px;color:#94a3b8;">' + escapeHtml((r.codec || '') + ' ' + (r.resolution || '')) + '</td>' +
          '<td style="padding:6px 8px;color:#cbd5e1;font-family:var(--font-mono,monospace);">' + Number(r.sizeGB || 0).toFixed(1) + ' GB</td>' +
          '<td style="padding:6px 8px;color:#6ee7b7;font-weight:700;font-family:var(--font-mono,monospace);">~' + Number(r.reclaimableGB || 0).toFixed(1) + ' GB</td>' +
          '<td style="padding:6px 8px;color:#38bdf8;">' + escapeHtml(r.tier || '--') + '</td>' +
          '</tr>';
      }
    }

    var dupHtml = '';
    if (topDup.length === 0) {
      dupHtml = '<div style="font-size:0.76rem;color:#6ee7b7;padding:8px;">No duplicate media groups detected.</div>';
    } else {
      for (var dpi = 0; dpi < topDup.length; dpi++) {
        var dp = topDup[dpi];
        dupHtml +=
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;background:rgba(15,23,42,0.55);border:1px solid rgba(255,255,255,0.05);font-size:0.75rem;">' +
          '<span style="color:#f1f5f9;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeHtml(dp.title) + (dp.episodeKey ? ' ' + escapeHtml(dp.episodeKey) : '') + ' (' + Number(dp.copies || 2) + '&times;)</span>' +
          '<span style="color:#fcd34d;flex-shrink:0;font-family:var(--font-mono,monospace);">-' + Number(dp.reclaimableGB || 0).toFixed(2) + ' GB</span>' +
          '</div>';
      }
    }

    var brokenHtml = '';
    if (Number(sym.broken || 0) === 0) {
      brokenHtml = '<div style="font-size:0.76rem;color:#6ee7b7;padding:8px;">All ' + Number(sym.total || 0).toLocaleString() + ' media symlinks are valid.</div>';
    } else {
      for (var bi = 0; bi < brokenList.length; bi++) {
        var bk = brokenList[bi];
        brokenHtml +=
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.22);font-size:0.73rem;">' +
          '<span style="color:#fecaca;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeHtml(bk.title || bk.link) + '</span>' +
          '<span style="color:#fca5a5;flex-shrink:0;">' + escapeHtml(bk.category || 'Media') + '</span>' +
          '</div>';
      }
      if (Number(sym.adultBrokenCount || 0) > 0) {
        brokenHtml += '<div style="font-size:0.71rem;color:#94a3b8;padding:4px 6px;">+ ' + Number(sym.adultBrokenCount) + ' redacted private-library broken links</div>';
      }
    }

    root.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">' +
        '<div>' +
          '<h2 class="storage-panel-title" style="margin:0;">Storage Intelligence, Symlink Self-Healer &amp; Space Reclaimer</h2>' +
          '<div style="font-size:0.76rem;color:#94a3b8;margin-top:2px;">Automated NUC E: capacity audit, duplicate &amp; codec reclaim analysis &bull; Updated ' + escapeHtml(fmtRel(d.generatedAt)) + ' (' + Number(d.scanDurationSec || 0).toFixed(1) + 's scan)</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
          '<button type="button" class="btn btn-secondary" id="btn-intel-refresh" style="font-size:0.76rem;padding:6px 12px;">Refresh Report</button>' +
          '<button type="button" class="btn btn-primary" id="btn-intel-heal" style="font-size:0.76rem;padding:6px 14px;">Run Symlink Self-Heal</button>' +
        '</div>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:16px;">' +
        '<div style="background:rgba(15,23,42,0.7);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:12px;">' +
          '<div style="font-size:0.69rem;color:#94a3b8;text-transform:uppercase;">NUC E: Cold iSCSI</div>' +
          '<div style="font-size:1.2rem;font-weight:700;color:' + (ePct >= 85 ? '#fbbf24' : '#6ee7b7') + ';margin-top:4px;">' + ePct.toFixed(1) + '% Used</div>' +
          '<div style="font-size:0.72rem;color:#94a3b8;">' + eFree.toFixed(1) + ' GB free headroom</div>' +
        '</div>' +
        '<div style="background:rgba(15,23,42,0.7);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:12px;">' +
          '<div style="font-size:0.69rem;color:#94a3b8;text-transform:uppercase;">Symlink Health</div>' +
          '<div style="font-size:1.2rem;font-weight:700;color:#6ee7b7;margin-top:4px;">' + Number(sym.healthPct || 0).toFixed(2) + '%</div>' +
          '<div style="font-size:0.72rem;color:#94a3b8;">' + Number(sym.valid || 0).toLocaleString() + '/' + Number(sym.total || 0).toLocaleString() + ' valid &bull; ' + Number(sym.broken || 0) + ' broken</div>' +
        '</div>' +
        '<div style="background:rgba(15,23,42,0.7);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:12px;">' +
          '<div style="font-size:0.69rem;color:#94a3b8;text-transform:uppercase;">Codec Reclaim Potential</div>' +
          '<div style="font-size:1.2rem;font-weight:700;color:#38bdf8;margin-top:4px;">' + Number(rec.estimatedReclaimableGB || 0).toFixed(1) + ' GB</div>' +
          '<div style="font-size:0.72rem;color:#94a3b8;">' + Number(rec.candidateCount || 0) + ' bloated items (' + Number(rec.onEReclaimableGB || 0).toFixed(1) + ' GB on E:)</div>' +
        '</div>' +
        '<div style="background:rgba(15,23,42,0.7);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:12px;">' +
          '<div style="font-size:0.69rem;color:#94a3b8;text-transform:uppercase;">Duplicates &amp; Orphans</div>' +
          '<div style="font-size:1.2rem;font-weight:700;color:#c084fc;margin-top:4px;">' + (Number(dup.reclaimableGB || 0) + Number(orp.totalGB || 0)).toFixed(1) + ' GB</div>' +
          '<div style="font-size:0.72rem;color:#94a3b8;">' + Number(dup.groupCount || 0) + ' dup groups &bull; ' + Number(orp.count || 0) + ' D: orphans</div>' +
        '</div>' +
      '</div>' +
      '<div style="margin-bottom:16px;">' +
        '<div style="font-size:0.78rem;font-weight:700;color:#cbd5e1;margin-bottom:6px;">Top Space Reclaim Candidates (Remux / High-Bitrate H.264 &rarr; H.265 Estimate)</div>' +
        '<div style="overflow-x:auto;border:1px solid rgba(255,255,255,0.07);border-radius:8px;">' +
          '<table style="width:100%;border-collapse:collapse;font-size:0.76rem;text-align:left;">' +
            '<thead><tr style="background:rgba(15,23,42,0.85);color:#94a3b8;border-bottom:1px solid rgba(255,255,255,0.08);">' +
              '<th style="padding:7px 8px;">Title</th><th style="padding:7px 8px;">Format</th><th style="padding:7px 8px;">Current</th><th style="padding:7px 8px;">Est. Savings</th><th style="padding:7px 8px;">Tier</th>' +
            '</tr></thead>' +
            '<tbody>' + recRowsHtml + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;">' +
        '<div>' +
          '<div style="font-size:0.78rem;font-weight:700;color:#cbd5e1;margin-bottom:6px;">Library Footprint Breakdown</div>' +
          '<div style="display:flex;flex-direction:column;gap:5px;">' + catRowsHtml + '</div>' +
        '</div>' +
        '<div>' +
          '<div style="font-size:0.78rem;font-weight:700;color:#cbd5e1;margin-bottom:6px;">Top Duplicate Media (' + Number(dup.groupCount || 0) + ' Groups)</div>' +
          '<div style="display:flex;flex-direction:column;gap:5px;">' + dupHtml + '</div>' +
        '</div>' +
        '<div>' +
          '<div style="font-size:0.78rem;font-weight:700;color:#cbd5e1;margin-bottom:6px;">Unrecoverable Broken Symlinks (' + Number(sym.broken || 0) + ')</div>' +
          '<div style="display:flex;flex-direction:column;gap:5px;">' + brokenHtml + '</div>' +
        '</div>' +
      '</div>';

    var refBtn = document.getElementById('btn-intel-refresh');
    if (refBtn) refBtn.addEventListener('click', function () { loadAndRender(); loadHevcReclaim(); });
    var healBtn = document.getElementById('btn-intel-heal');
    if (healBtn) healBtn.addEventListener('click', function () { triggerHealScan(healBtn); });
  }

  function renderOffline(errText) {
    var root = getIntelRoot();
    if (!root) return;
    root.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
        '<div>' +
          '<h2 class="storage-panel-title" style="margin:0;">Storage Intelligence &amp; Space Reclaimer</h2>' +
          '<div style="font-size:0.78rem;color:#94a3b8;margin-top:4px;">Storage intelligence telemetry unavailable (' + escapeHtml(errText) + ').</div>' +
        '</div>' +
        '<button type="button" class="btn btn-secondary" id="btn-intel-retry" style="font-size:0.76rem;padding:6px 12px;">Retry</button>' +
      '</div>';
    var btn = document.getElementById('btn-intel-retry');
    if (btn) btn.addEventListener('click', function () { loadAndRender(); loadHevcReclaim(); loadBackupLog(); });
  }

  var fetching = false;
  async function loadAndRender() {
    if (fetching) return;
    fetching = true;
    try {
      var res = await fetchIntel();
      if (res.ok) {
        renderIntel(res.data);
      } else {
        renderOffline(res.error);
      }
    } finally {
      fetching = false;
    }
  }

  var fetchingHevc = false;
  async function loadHevcReclaim() {
    if (fetchingHevc) return;
    fetchingHevc = true;
    try {
      var res = await fetchStorageSensors();
      if (res.ok) {
        renderHevcReclaim(res.hevc, res.hevc ? '' : 'Sensor not found');
        renderBareMetalBackup(res.baremetal, res.baremetal ? '' : 'Sensor not found');
      } else {
        renderHevcReclaim(null, res.error);
        renderBareMetalBackup(null, res.error);
      }
    } finally {
      fetchingHevc = false;
    }
  }

  function loadStorageSensors() {
    return loadHevcReclaim();
  }

  function init() {
    if (!getIntelRoot() && !document.getElementById(HEVC_CARD_ID) && !document.getElementById(BM_CARD_ID)) return;
    var hevcRunBtn = document.getElementById('btn-hevc-reclaim-run');
    if (hevcRunBtn) {
      hevcRunBtn.addEventListener('click', function () { triggerHevcReclaim(hevcRunBtn); });
    }
    var bmDrainBtn = document.getElementById('btn-bm-hot-drain');
    if (bmDrainBtn) {
      bmDrainBtn.addEventListener('click', function () { triggerHotDrain(bmDrainBtn); });
    }
    var bmBackupBtn = document.getElementById('btn-bm-run-backup');
    if (bmBackupBtn) {
      bmBackupBtn.addEventListener('click', function () { triggerBareMetalBackup(bmBackupBtn); });
    }
    var bmLogDrawer = document.getElementById('bm-activity-log-drawer');
    if (bmLogDrawer) {
      bmLogDrawer.addEventListener('toggle', function () {
        if (bmLogDrawer.open) loadBackupLog();
      });
    }
    loadAndRender();
    loadHevcReclaim();
    loadBackupLog();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(function () { loadAndRender(); loadBackupLog(); }, REFRESH_MS);
    if (hevcTimer) clearInterval(hevcTimer);
    hevcTimer = setInterval(loadHevcReclaim, HEVC_REFRESH_MS);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
        if (hevcTimer) { clearInterval(hevcTimer); hevcTimer = null; }
      } else {
        if (!pollTimer) {
          loadAndRender();
          loadBackupLog();
          pollTimer = setInterval(function () { loadAndRender(); loadBackupLog(); }, REFRESH_MS);
        }
        if (!hevcTimer) {
          loadHevcReclaim();
          hevcTimer = setInterval(loadHevcReclaim, HEVC_REFRESH_MS);
        }
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
