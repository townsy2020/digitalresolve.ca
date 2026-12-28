/* ==========================================================================
 * Digital Resolve Penny Vision NVR Widget (penny-vision.js)
 * Isolated standalone module for penny.html — zero app.js / styles.css impact.
 * Connects to NUC Penny-Vision-NVR (https://penny-ai-lan.digitalresolve.ca
 * or LAN :5000) to render live YOLOv8n ONNX annotated feeder frames and
 * recent cat/person AI detection events.
 * ========================================================================== */
(function () {
  'use strict';

  var apiBase = null;
  var liveEnabled = true;
  var timerId = null;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getCandidates() {
    var list = ['https://penny-ai-lan.digitalresolve.ca'];
    if (window.location && window.location.protocol === 'http:') {
      list.push('http://192.168.2.35:5000');
    }
    return list;
  }

  async function discover() {
    var list = getCandidates();
    for (var i = 0; i < list.length; i++) {
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, 3500) : null;
      try {
        var r = await fetch(list[i] + '/health', { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
        if (tid) clearTimeout(tid);
        if (r.ok) {
          var j = await r.json().catch(function () { return null; });
          if (j && j.status === 'ok') {
            apiBase = list[i];
            return true;
          }
        }
      } catch (_e) {
        if (tid) clearTimeout(tid);
      }
    }
    return false;
  }

  async function pollOnce() {
    var badge = document.getElementById('pv-status-badge');
    var img = document.getElementById('pv-live-img');
    var placeholder = document.getElementById('pv-placeholder');
    var meta = document.getElementById('pv-meta-bar');
    var evHost = document.getElementById('pv-events-list');

    if (!apiBase) {
      var ok = await discover();
      if (!ok) {
        if (badge) {
          badge.textContent = 'LAN / Tailscale Required (:5000)';
          badge.className = 'item-tag';
        }
        if (placeholder) placeholder.style.display = 'flex';
        if (img) img.style.display = 'none';
        if (evHost) evHost.innerHTML = '<div style="color:#94a3b8;font-size:0.8rem;padding:12px 0;">Connect to Home LAN or Tailscale to view live YOLOv8n NVR snapshots &amp; events.</div>';
        return;
      }
    }

    try {
      var stRes = await fetch(apiBase + '/api/status', { cache: 'no-store' });
      var st = await stRes.json();
      var dets = Array.isArray(st.last_detections) ? st.last_detections : [];
      var detLabels = dets.length
        ? dets.map(function (d) { return d.label + ' ' + Math.round((d.conf || 0) * 100) + '%'; }).join(', ')
        : 'No objects in frame';

      if (badge) {
        badge.textContent = 'YOLOv8n Live • ' + (st.last_infer_ms || 0) + 'ms • ' + (st.frames_processed || 0) + ' frames';
        badge.className = 'item-tag online';
      }
      if (meta) {
        meta.textContent = 'Detections: ' + detLabels + (st.last_frame_ts ? (' • ' + st.last_frame_ts.slice(11, 19) + ' UTC') : '');
      }
      if (img && liveEnabled && st.frames_processed > 0) {
        img.src = apiBase + '/api/latest.jpg?t=' + Date.now();
        img.style.display = 'block';
        if (placeholder) placeholder.style.display = 'none';
      }

      var evRes = await fetch(apiBase + '/api/events', { cache: 'no-store' });
      var evData = await evRes.json();
      var evs = (evData && Array.isArray(evData.events)) ? evData.events : [];
      if (evHost) {
        if (!evs.length) {
          evHost.innerHTML = '<div style="color:#94a3b8;font-size:0.8rem;padding:12px 0;">Watching feeder stream (read-only RTSP :8554). Cat &amp; person events with annotated snapshots will appear here automatically.</div>';
        } else {
          evHost.innerHTML = evs.slice(0, 10).map(function (e) {
            var snapUrl = apiBase + '/snapshots/' + encodeURIComponent(e.snapshot_file);
            var col = e.label === 'cat' ? '#f472b6' : '#38bdf8';
            return '<a href="' + esc(snapUrl) + '" target="_blank" rel="noopener noreferrer" style="display:flex;gap:10px;align-items:center;padding:8px;border-radius:8px;background:rgba(2,6,23,0.68);border:1px solid rgba(255,255,255,0.07);text-decoration:none;margin-bottom:8px;">' +
              '<img src="' + esc(snapUrl) + '" alt="' + esc(e.label) + '" style="width:86px;height:52px;object-fit:cover;border-radius:6px;flex-shrink:0;">' +
              '<div style="min-width:0;">' +
                '<div style="font-weight:800;font-size:0.82rem;color:' + col + ';">' + esc(String(e.label || '').toUpperCase()) + ' &bull; ' + Math.round((e.confidence || 0) * 100) + '%</div>' +
                '<div class="mono" style="font-size:0.71rem;color:#94a3b8;margin-top:2px;">' + esc((e.ts || '').replace('T', ' ').replace('Z', ' UTC')) + '</div>' +
              '</div>' +
            '</a>';
          }).join('');
        }
      }
    } catch (_err) {
      apiBase = null;
    }
  }

  function initPennyVision() {
    if (!document.getElementById('penny-vision-nvr-card')) return;
    var btnToggle = document.getElementById('pv-btn-toggle');
    if (btnToggle) {
      btnToggle.addEventListener('click', function () {
        liveEnabled = !liveEnabled;
        btnToggle.textContent = liveEnabled ? 'Pause Live AI' : 'Resume Live AI';
        if (liveEnabled) pollOnce();
      });
    }
    var btnRefresh = document.getElementById('pv-btn-refresh');
    if (btnRefresh) {
      btnRefresh.addEventListener('click', function () {
        apiBase = null;
        pollOnce();
      });
    }
    pollOnce();
    timerId = setInterval(function () {
      if (liveEnabled && !document.hidden) pollOnce();
    }, 4500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPennyVision);
  } else {
    initPennyVision();
  }
})();
