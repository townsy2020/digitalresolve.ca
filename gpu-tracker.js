/* ==========================================================================
 * Digital Resolve GPU & High-VRAM Price Tracker (gpu-tracker.js)
 * Isolated standalone module — zero app.js / styles.css interference.
 * Reads gpu-deals.json (auto-exported by Track-UpgradePrices.ps1) and
 * renders KPIs, $/GB VRAM value bar chart, interactive filter/sort table,
 * secondary-market high-VRAM benchmarks, and the 32GB VRAM build blueprint.
 * ========================================================================== */
(function () {
  'use strict';

  var state = {
    data: null,
    filter: 'gpu_all',
    sort: 'valueScore',
    query: '',
    maxPerGbAlert: 65
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtCad(n) {
    if (n == null || isNaN(Number(n))) return '--';
    return '$' + Number(n).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtPerGb(n) {
    if (n == null || isNaN(Number(n))) return '--';
    return '$' + Number(n).toFixed(2) + '/GB';
  }

  function perGbTierClass(val) {
    if (val == null || isNaN(Number(val))) return 'gpu-tier-muted';
    if (val <= state.maxPerGbAlert) return 'gpu-tier-good';
    if (val <= 80) return 'gpu-tier-warn';
    return 'gpu-tier-high';
  }

  function isGpuOrAi(item) {
    return item && (item.category === 'GPU_16GB' || item.category === 'GPU_24GB' || item.category === 'AI_BOX');
  }

  function getFilteredItems() {
    if (!state.data || !Array.isArray(state.data.items)) return [];
    var q = state.query.trim().toLowerCase();
    var out = state.data.items.filter(function (it) {
      if (state.filter === 'gpu_all' && !isGpuOrAi(it)) return false;
      if (state.filter === 'gpu_16' && it.category !== 'GPU_16GB') return false;
      if (state.filter === 'ai_24' && !(it.category === 'GPU_24GB' || it.category === 'AI_BOX' || Number(it.vramGb) >= 24)) return false;
      if (state.filter === 'open_box' && !(isGpuOrAi(it) && it.openBox)) return false;
      if (state.filter === 'under_target' && !(isGpuOrAi(it) && it.dollarsPerGb != null && it.dollarsPerGb <= state.maxPerGbAlert)) return false;
      if (state.filter === 'hardware_all') {
        // Show all categories (GPU, AI_BOX, CPU, RAM, SSD)
      }
      if (q) {
        var hay = ((it.title || '') + ' ' + (it.chipset || '') + ' ' + (it.retailer || '') + ' ' + (it.category || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    out.sort(function (a, b) {
      var av, bv;
      if (state.sort === 'valueScore') {
        av = a.valueScore != null ? a.valueScore : 999999;
        bv = b.valueScore != null ? b.valueScore : 999999;
        return av - bv || (a.priceCad - b.priceCad);
      }
      if (state.sort === 'dollarsPerGb') {
        av = a.dollarsPerGb != null ? a.dollarsPerGb : 999999;
        bv = b.dollarsPerGb != null ? b.dollarsPerGb : 999999;
        return av - bv || (a.priceCad - b.priceCad);
      }
      if (state.sort === 'priceAsc') {
        return (a.priceCad || 0) - (b.priceCad || 0);
      }
      if (state.sort === 'vramDesc') {
        return (b.vramGb || 0) - (a.vramGb || 0) || (a.priceCad - b.priceCad);
      }
      if (state.sort === 'dropDesc') {
        var ad = (a.lowestCad && a.priceCad) ? (a.priceCad - a.lowestCad) : 0;
        var bd = (b.lowestCad && b.priceCad) ? (b.priceCad - b.lowestCad) : 0;
        return ad - bd || ((a.valueScore || 9999) - (b.valueScore || 9999));
      }
      return 0;
    });
    return out;
  }

  function renderKpis() {
    var items = (state.data && state.data.items) || [];
    var gpusOnly = items.filter(function (i) { return i.category === 'GPU_16GB' || i.category === 'GPU_24GB'; });
    var gpuAndAi = items.filter(isGpuOrAi);

    var bestGpuPerGb = gpusOnly.slice().sort(function (a, b) {
      return (a.dollarsPerGb || 9999) - (b.dollarsPerGb || 9999);
    })[0];
    var bestValue = gpuAndAi.slice().sort(function (a, b) {
      return (a.valueScore || 9999) - (b.valueScore || 9999);
    })[0];
    var underTargetCount = gpuAndAi.filter(function (i) {
      return i.dollarsPerGb != null && i.dollarsPerGb <= state.maxPerGbAlert;
    }).length;

    var el = function (id) { return document.getElementById(id); };
    if (el('gpu-kpi-best-pergb') && bestGpuPerGb) {
      el('gpu-kpi-best-pergb').textContent = fmtPerGb(bestGpuPerGb.dollarsPerGb);
      el('gpu-kpi-best-pergb-sub').textContent = bestGpuPerGb.chipset + ' (' + fmtCad(bestGpuPerGb.priceCad) + ' • ' + bestGpuPerGb.vramGb + 'GB)';
    }
    if (el('gpu-kpi-best-val') && bestValue) {
      el('gpu-kpi-best-val').textContent = Number(bestValue.valueScore).toFixed(1);
      el('gpu-kpi-best-val-sub').textContent = bestValue.chipset + ' (' + fmtPerGb(bestValue.dollarsPerGb) + ' @ ' + fmtCad(bestValue.priceCad) + ')';
    }
    if (el('gpu-kpi-tracked')) {
      el('gpu-kpi-tracked').textContent = gpuAndAi.length + ' GPUs/AI';
      el('gpu-kpi-tracked-sub').textContent = underTargetCount + ' under $' + state.maxPerGbAlert + '/GB alert • ' + items.length + ' total tracked';
    }
    if (el('gpu-last-sync') && state.data && state.data.generatedAt) {
      try {
        var dt = new Date(state.data.generatedAt);
        el('gpu-last-sync').textContent = 'Synced ' + dt.toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      } catch (_e) {
        el('gpu-last-sync').textContent = 'Synced ' + state.data.generatedAt;
      }
    }
  }

  function renderValueBars() {
    var host = document.getElementById('gpu-value-bars');
    if (!host || !state.data) return;
    var top = state.data.items
      .filter(function (i) { return isGpuOrAi(i) && i.dollarsPerGb != null; })
      .sort(function (a, b) { return a.dollarsPerGb - b.dollarsPerGb; })
      .slice(0, 10);

    var maxVal = Math.max(95, top.reduce(function (m, x) { return Math.max(m, x.dollarsPerGb || 0); }, 0));
    var targetPct = Math.min(100, (state.maxPerGbAlert / maxVal) * 100);

    host.innerHTML = top.map(function (it, idx) {
      var pct = Math.min(100, (it.dollarsPerGb / maxVal) * 100);
      var barColor = it.dollarsPerGb <= state.maxPerGbAlert
        ? 'linear-gradient(90deg, #10b981, #38bdf8)'
        : (it.dollarsPerGb <= 80 ? 'linear-gradient(90deg, #f59e0b, #fb923c)' : 'linear-gradient(90deg, #ef4444, #f472b6)');
      var shortName = it.title.length > 52 ? it.title.slice(0, 49) + '...' : it.title;
      return '<div class="gpu-bar-row">' +
        '<div class="gpu-bar-head">' +
          '<span class="gpu-bar-label"><span class="gpu-rank-mini">#' + (idx + 1) + '</span> ' + esc(shortName) + '</span>' +
          '<span class="gpu-bar-nums mono"><strong>' + fmtPerGb(it.dollarsPerGb) + '</strong> <span style="color:#64748b;">(' + fmtCad(it.priceCad) + ' • ' + it.vramGb + 'GB)</span></span>' +
        '</div>' +
        '<div class="gpu-bar-track">' +
          '<div class="gpu-bar-fill" style="width:' + pct.toFixed(1) + '%;background:' + barColor + ';"></div>' +
          '<div class="gpu-bar-target-line" style="left:' + targetPct.toFixed(1) + '%;" title="ntfy Alert Threshold: $' + state.maxPerGbAlert + '/GB VRAM"></div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderTable() {
    var tbody = document.getElementById('gpu-table-body');
    var countEl = document.getElementById('gpu-visible-count');
    if (!tbody) return;
    var rows = getFilteredItems();
    if (countEl) countEl.textContent = rows.length + ' listings';

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:28px;color:#94a3b8;">No tracked listings match the current filter.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map(function (it, idx) {
      var badges = '<span class="gpu-chip-pill">' + esc(it.chipset) + '</span>';
      if (it.openBox) badges += ' <span class="gpu-ob-pill">Open Box</span>';
      if (it.dollarsPerGb != null && it.dollarsPerGb <= state.maxPerGbAlert) {
        badges += ' <span class="gpu-alert-pill">&le; $' + state.maxPerGbAlert + '/GB</span>';
      }
      var vramText = it.vramGb > 0 ? (it.vramGb + ' GB') : '--';
      var scoreText = it.valueScore != null ? Number(it.valueScore).toFixed(1) : '--';
      var lowNote = (it.lowestCad && it.lowestCad < it.priceCad)
        ? '<div class="gpu-low-sub">Low: ' + fmtCad(it.lowestCad) + '</div>'
        : '<div class="gpu-low-sub" style="color:#34d399;">At tracked low</div>';

      return '<tr>' +
        '<td class="mono" style="color:#64748b;font-weight:700;">#' + (idx + 1) + '</td>' +
        '<td>' +
          '<div class="gpu-title-main">' + esc(it.title) + '</div>' +
          '<div class="gpu-title-meta">' + badges + ' <span class="gpu-ret-label">' + esc(it.retailer) + '</span></div>' +
        '</td>' +
        '<td class="mono" style="font-weight:700;color:#cbd5e1;">' + vramText + '</td>' +
        '<td class="mono" style="font-weight:800;color:#f8fafc;">' + fmtCad(it.priceCad) + lowNote + '</td>' +
        '<td class="mono"><span class="gpu-pergb-badge ' + perGbTierClass(it.dollarsPerGb) + '">' + fmtPerGb(it.dollarsPerGb) + '</span></td>' +
        '<td class="mono" style="color:#94a3b8;font-weight:700;">' + scoreText + '</td>' +
        '<td style="text-align:right;">' +
          '<a href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer" class="btn btn-secondary gpu-link-btn">View &nearr;</a>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  function renderSecondaryBenchmarks() {
    var host = document.getElementById('gpu-secondary-body');
    if (!host || !state.data || !Array.isArray(state.data.secondaryBenchmarks)) return;
    host.innerHTML = state.data.secondaryBenchmarks.map(function (b) {
      return '<tr>' +
        '<td style="font-weight:700;color:#f8fafc;">' + esc(b.model) + '</td>' +
        '<td class="mono" style="color:#38bdf8;font-weight:700;">' + esc(b.vramGb) + ' GB <span style="color:#64748b;font-weight:400;">(' + esc(b.memType) + ')</span></td>' +
        '<td class="mono" style="color:#f8fafc;font-weight:700;">$' + Number(b.lowCad).toLocaleString() + ' – $' + Number(b.highCad).toLocaleString() + '</td>' +
        '<td class="mono"><span class="gpu-pergb-badge gpu-tier-good">' + esc(b.perGbRange) + '</span></td>' +
        '<td style="color:#cbd5e1;font-size:0.78rem;">' + esc(b.source) + '</td>' +
        '<td style="color:#94a3b8;font-size:0.76rem;">' + esc(b.notes) + '</td>' +
      '</tr>';
    }).join('');
  }

  function renderAll() {
    renderKpis();
    renderValueBars();
    renderTable();
    renderSecondaryBenchmarks();
  }

  function bindControls() {
    var filterBtns = document.querySelectorAll('[data-gpu-filter]');
    filterBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filter = btn.getAttribute('data-gpu-filter') || 'gpu_all';
        filterBtns.forEach(function (b) {
          var active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        renderTable();
      });
    });

    var sortSel = document.getElementById('gpu-sort-select');
    if (sortSel) {
      sortSel.addEventListener('change', function () {
        state.sort = sortSel.value || 'valueScore';
        renderTable();
      });
    }

    var searchInp = document.getElementById('gpu-search-input');
    if (searchInp) {
      searchInp.addEventListener('input', function () {
        state.query = searchInp.value || '';
        renderTable();
      });
    }

    var refreshBtn = document.getElementById('gpu-btn-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        loadGpuData(true);
      });
    }

    var scrapeBtn = document.getElementById('gpu-btn-scrape');
    if (scrapeBtn) {
      scrapeBtn.addEventListener('click', function () {
        triggerGpuPriceScrape();
      });
    }
  }

  function getGpuApiEndpoints(suffix) {
    var apiPath = suffix || '/api/gpu-deals';
    var proto = (window.location && window.location.protocol) || '';
    var isHttps = proto === 'https:';
    if (isHttps) {
      return [
        'https://wake-lan.digitalresolve.ca' + apiPath,
        'https://wake.digitalresolve.ca' + apiPath
      ];
    }
    return [
      'http://192.168.2.35:8082' + apiPath,
      'https://wake-lan.digitalresolve.ca' + apiPath,
      'https://wake.digitalresolve.ca' + apiPath
    ];
  }

  var scrapeInFlight = false;
  function triggerGpuPriceScrape() {
    if (scrapeInFlight) return;
    var statusEl = document.getElementById('gpu-last-sync');
    var scrapeBtn = document.getElementById('gpu-btn-scrape');
    scrapeInFlight = true;
    if (scrapeBtn) scrapeBtn.disabled = true;
    if (statusEl) statusEl.textContent = 'Scraping Canada Computers...';

    var urls = getGpuApiEndpoints('/api/gpu-deals/refresh');
    var idx = 0;
    var sawAuthErr = false;

    function postNext() {
      if (idx >= urls.length) {
        return Promise.reject(new Error(sawAuthErr ? 'AUTH_REQUIRED' : 'Live GPU scrape endpoint unreachable'));
      }
      var url = urls[idx++];
      var useCreds = /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url);
      var headers = (typeof window.getAdminAuthHeaders === 'function')
        ? window.getAdminAuthHeaders({ 'Content-Type': 'application/json' })
        : { 'Content-Type': 'application/json' };
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, 7000) : null;
      var opts = {
        method: 'POST',
        cache: 'no-store',
        credentials: useCreds ? 'include' : 'omit',
        headers: headers,
        body: '{}'
      };
      if (ctrl) opts.signal = ctrl.signal;

      return fetch(url, opts)
        .then(function (r) {
          if (tid) clearTimeout(tid);
          var ct = (r.headers.get('content-type') || '').toLowerCase();
          if (r.status === 401 || r.status === 403 || (ct && ct.indexOf('json') === -1)) {
            sawAuthErr = true;
            return postNext();
          }
          return r.json().catch(function () { return null; }).then(function (payload) {
            if (!r.ok || !payload || payload.ok === false) {
              var errMsg = (payload && (payload.error || payload.message)) || ('HTTP ' + r.status);
              throw new Error(errMsg);
            }
            return payload;
          });
        })
        .catch(function (err) {
          if (tid) clearTimeout(tid);
          if (err && (err.name === 'TypeError' || err.name === 'AbortError')) {
            return postNext();
          }
          throw err;
        });
    }

    postNext()
      .then(function (res) {
        if (statusEl) {
          statusEl.textContent = (res && res.alreadyRunning)
            ? 'Scrape already running — refreshing in 15s...'
            : 'Scrape started — refreshing in 15s...';
        }
        setTimeout(function () {
          scrapeInFlight = false;
          if (scrapeBtn) scrapeBtn.disabled = false;
          loadGpuData(true);
        }, 15000);
      })
      .catch(function (err) {
        scrapeInFlight = false;
        if (scrapeBtn) scrapeBtn.disabled = false;
        if (statusEl) {
          statusEl.textContent = (err && err.message === 'AUTH_REQUIRED')
            ? 'Auth required — Sign in with M365'
            : ((err && err.message) ? err.message : 'Scrape failed');
        }
      });
  }

  function fetchJsonWithTimeout(url, timeoutMs, useCredentials) {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
    var opts = {
      method: 'GET',
      cache: 'no-store',
      credentials: useCredentials ? 'include' : 'omit'
    };
    if (ctrl) opts.signal = ctrl.signal;
    return fetch(url, opts)
      .then(function (r) {
        if (tid) clearTimeout(tid);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var ct = (r.headers.get('content-type') || '').toLowerCase();
        if (ct && ct.indexOf('json') === -1) {
          throw new Error('SSO Auth Required');
        }
        return r.json();
      })
      .catch(function (err) {
        if (tid) clearTimeout(tid);
        throw err;
      });
  }

  function fetchLiveGpuData() {
    var urls = getGpuApiEndpoints();
    var idx = 0;
    function next() {
      if (idx >= urls.length) {
        return Promise.reject(new Error('Live GPU API unreachable'));
      }
      var url = urls[idx++];
      var useCreds = /^https:\/\/wake\.digitalresolve\.ca(\/|$)/i.test(url);
      return fetchJsonWithTimeout(url, 3500, useCreds)
        .then(function (json) {
          if (!json || !Array.isArray(json.items)) {
            throw new Error('Invalid GPU deals payload');
          }
          return { json: json, isLive: true };
        })
        .catch(function () {
          return next();
        });
    }
    return next();
  }

  function applyGpuData(json, isLive) {
    state.data = json;
    if (json && json.alertRule && json.alertRule.maxDollarsPerGb) {
      state.maxPerGbAlert = Number(json.alertRule.maxDollarsPerGb);
    }
    renderAll();
    var statusEl = document.getElementById('gpu-last-sync');
    if (statusEl && state.data && state.data.generatedAt) {
      try {
        var dt = new Date(state.data.generatedAt);
        var ts = dt.toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        statusEl.textContent = (isLive ? 'Live ' : 'Synced ') + ts + ' • ' + state.data.items.length + ' items';
      } catch (_e) {
        statusEl.textContent = (isLive ? 'Live ' : 'Synced ') + state.data.generatedAt;
      }
    }
  }

  function loadGpuData(manual) {
    var statusEl = document.getElementById('gpu-last-sync');
    var embedded = window.__GPU_DEALS_DATA__ || window.__DR_GPU_DEALS__;
    // Instant 0ms render from embedded gpu-deals-data.js (also works on file:// where fetch is blocked)
    if (!state.data && embedded && Array.isArray(embedded.items)) {
      applyGpuData(embedded, false);
    }
    if (window.location && window.location.protocol === 'file:') {
      if (statusEl && state.data) statusEl.textContent = 'Local Snapshot • ' + state.data.items.length + ' items';
      return;
    }
    if (manual && statusEl) statusEl.textContent = 'Refreshing...';
    fetchLiveGpuData()
      .catch(function () {
        return fetchJsonWithTimeout('gpu-deals.json?t=' + Date.now(), 3500, false).then(function (json) {
          if (!json || !Array.isArray(json.items)) throw new Error('Invalid static gpu-deals.json');
          return { json: json, isLive: false };
        });
      })
      .then(function (res) {
        applyGpuData(res.json, res.isLive);
      })
      .catch(function (err) {
        var fallback = window.__GPU_DEALS_DATA__ || window.__DR_GPU_DEALS__;
        if (!state.data && fallback && Array.isArray(fallback.items)) {
          applyGpuData(fallback, false);
        }
        if (state.data) {
          if (statusEl) statusEl.textContent = 'Embedded Snapshot • ' + state.data.items.length + ' items';
          return;
        }
        var tbody = document.getElementById('gpu-table-body');
        if (tbody) {
          tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:24px;color:#f87171;">Failed to load gpu-deals.json (' + esc(err.message) + ')</td></tr>';
        }
      });
  }

  function initGpuTracker() {
    if (!document.getElementById('gpu-table-body')) return;
    bindControls();
    loadGpuData(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initGpuTracker);
  } else {
    initGpuTracker();
  }
})();
