/* ==========================================================================
 * Digital Resolve VaultKeep — Bookmark & Read-It-Later Vault (vault.js)
 * Isolated standalone module — zero app.js / styles.css interference.
 * Connects to NUC VaultKeep API (https://vault-lan.digitalresolve.ca or
 * direct LAN :8098) with localStorage offline read-cache fallback.
 * ========================================================================== */
(function () {
  'use strict';

  var CACHE_KEY = 'dr_vault_cache_v1';
  var CUSTOM_API_KEY = 'dr_vault_api_base_v1';

  var state = {
    apiBase: null,
    online: false,
    items: [],
    tags: [],
    activeTag: '',
    onlyFav: false,
    query: ''
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getCandidateBases() {
    var bases = [];
    try {
      var custom = (localStorage.getItem(CUSTOM_API_KEY) || '').trim().replace(/\/$/, '');
      if (custom) bases.push(custom);
    } catch (_e) {}
    bases.push('https://vault-lan.digitalresolve.ca');
    if (window.location && window.location.protocol === 'http:') {
      bases.push('http://192.168.2.35:8098');
    }
    return bases;
  }

  function saveCache(items, tags) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({
        savedAt: new Date().toISOString(),
        items: items || [],
        tags: tags || []
      }));
    } catch (_e) {}
  }

  function loadCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_e) {
      return null;
    }
  }

  function fetchWithTimeout(url, opts, ms) {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var tid = ctrl ? setTimeout(function () { ctrl.abort(); }, ms || 5000) : null;
    var reqOpts = Object.assign({}, opts || {});
    if (ctrl) reqOpts.signal = ctrl.signal;
    return fetch(url, reqOpts).finally(function () {
      if (tid) clearTimeout(tid);
    });
  }

  async function discoverApi() {
    var bases = getCandidateBases();
    for (var i = 0; i < bases.length; i++) {
      try {
        var r = await fetchWithTimeout(bases[i] + '/health', { cache: 'no-store' }, 3500);
        if (r.ok) {
          var j = await r.json().catch(function () { return null; });
          if (j && j.status === 'ok') {
            state.apiBase = bases[i];
            state.online = true;
            return true;
          }
        }
      } catch (_err) {}
    }
    state.online = false;
    return false;
  }

  function updateStatusUI() {
    var pill = document.getElementById('vk-status-pill');
    var kpiTotal = document.getElementById('vk-kpi-total');
    var kpiFav = document.getElementById('vk-kpi-fav');
    var kpiTags = document.getElementById('vk-kpi-tags');
    var kpiMode = document.getElementById('vk-kpi-mode');
    var kpiModeSub = document.getElementById('vk-kpi-mode-sub');
    var addBtn = document.getElementById('vk-add-btn');

    if (pill) {
      if (state.online) {
        pill.textContent = 'Live • ' + state.apiBase.replace(/^https?:\/\//, '');
        pill.className = 'item-tag online';
      } else {
        pill.textContent = 'Offline Cache • Connect LAN/Tailscale';
        pill.className = 'item-tag';
      }
    }
    if (kpiTotal) kpiTotal.textContent = String(state.items.length);
    if (kpiFav) kpiFav.textContent = String(state.items.filter(function (x) { return x.favorite; }).length);
    if (kpiTags) kpiTags.textContent = String(state.tags.length);
    if (kpiMode) kpiMode.textContent = state.online ? 'SQLite FTS5' : 'Cached';
    if (kpiModeSub) {
      kpiModeSub.textContent = state.online
        ? 'Connected to NUC VaultKeep (:8098)'
        : 'Read-only local cache (LAN/Tailscale needed to write)';
    }
    if (addBtn) addBtn.disabled = !state.online;
  }

  function renderTags() {
    var bar = document.getElementById('vk-tag-bar');
    if (!bar) return;
    var html = '<button type="button" class="vk-tag ' + (state.activeTag === '' ? 'active' : '') + '" data-vk-tag="">#all</button>';
    html += state.tags.map(function (t) {
      return '<button type="button" class="vk-tag ' + (state.activeTag === t ? 'active' : '') + '" data-vk-tag="' + esc(t) + '">#' + esc(t) + '</button>';
    }).join('');
    bar.innerHTML = html;
    bar.querySelectorAll('[data-vk-tag]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.activeTag = btn.getAttribute('data-vk-tag') || '';
        loadBookmarks();
      });
    });
  }

  function renderGrid() {
    var grid = document.getElementById('vk-grid');
    if (!grid) return;
    var list = state.items;
    if (!state.online) {
      // Client-side filter when offline
      var q = state.query.trim().toLowerCase();
      list = list.filter(function (b) {
        if (state.onlyFav && !b.favorite) return false;
        if (state.activeTag && (b.tags || '').toLowerCase().split(',').indexOf(state.activeTag) === -1) return false;
        if (q) {
          var hay = ((b.title || '') + ' ' + (b.summary || '') + ' ' + (b.tags || '') + ' ' + (b.url || '')).toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      });
    }

    if (!list.length) {
      grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:34px;color:#94a3b8;font-size:0.86rem;">No bookmarks match the current filter.</div>';
      return;
    }

    grid.innerHTML = list.map(function (b) {
      var host = '';
      try { host = new URL(b.url).hostname.replace(/^www\./, ''); } catch (_e) {}
      var tagHtml = (b.tags || '').split(',').filter(Boolean).map(function (t) {
        return '<button type="button" class="vk-tag-mini" data-vk-card-tag="' + esc(t.trim()) + '">#' + esc(t.trim()) + '</button>';
      }).join('');
      return '<article class="vk-bm-card">' +
        '<div>' +
          '<div class="vk-bm-host">' + esc(host) + ' &bull; ' + esc((b.created_at || '').slice(0, 10)) + '</div>' +
          '<a class="vk-bm-title" href="' + esc(b.url) + '" target="_blank" rel="noopener noreferrer">' + esc(b.title) + '</a>' +
          '<p class="vk-bm-sum">' + esc(b.summary || 'Archived bookmark') + '</p>' +
          '<div class="vk-bm-tags">' + tagHtml + '</div>' +
        '</div>' +
        '<div class="vk-bm-actions">' +
          '<button type="button" class="btn btn-secondary vk-act-btn" data-vk-snap="' + b.id + '">Read Snapshot</button>' +
          '<div style="display:flex;gap:6px;">' +
            '<button type="button" class="btn btn-secondary vk-act-btn" data-vk-fav="' + b.id + '" data-vk-fav-next="' + (b.favorite ? '0' : '1') + '" title="Toggle Favorite">' + (b.favorite ? '&#9733;' : '&#9734;') + '</button>' +
            '<button type="button" class="btn btn-secondary vk-act-btn vk-del-btn" data-vk-del="' + b.id + '" title="Delete Bookmark">Del</button>' +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('');

    grid.querySelectorAll('[data-vk-card-tag]').forEach(function (el) {
      el.addEventListener('click', function () {
        state.activeTag = el.getAttribute('data-vk-card-tag') || '';
        loadBookmarks();
      });
    });
    grid.querySelectorAll('[data-vk-snap]').forEach(function (el) {
      el.addEventListener('click', function () { openSnapshotModal(el.getAttribute('data-vk-snap')); });
    });
    grid.querySelectorAll('[data-vk-fav]').forEach(function (el) {
      el.addEventListener('click', function () {
        toggleFav(el.getAttribute('data-vk-fav'), el.getAttribute('data-vk-fav-next') === '1');
      });
    });
    grid.querySelectorAll('[data-vk-del]').forEach(function (el) {
      el.addEventListener('click', function () { deleteBookmark(el.getAttribute('data-vk-del')); });
    });
  }

  async function loadBookmarks() {
    if (!state.online) {
      await discoverApi();
    }
    if (state.online && state.apiBase) {
      try {
        var p = new URLSearchParams();
        if (state.query.trim()) p.set('q', state.query.trim());
        if (state.activeTag) p.set('tag', state.activeTag);
        if (state.onlyFav) p.set('fav', '1');
        var r = await fetchWithTimeout(state.apiBase + '/api/bookmarks?' + p.toString(), { cache: 'no-store' }, 6000);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var d = await r.json();
        state.items = d.items || [];
        state.tags = d.tags || [];
        if (!state.query.trim() && !state.activeTag && !state.onlyFav) {
          saveCache(state.items, state.tags);
        }
      } catch (_err) {
        state.online = false;
      }
    }
    if (!state.online) {
      var cached = loadCache();
      if (cached) {
        state.items = cached.items || [];
        state.tags = cached.tags || [];
      }
    }
    updateStatusUI();
    renderTags();
    renderGrid();
  }

  async function openSnapshotModal(id) {
    var ov = document.getElementById('vk-snap-overlay');
    var titleEl = document.getElementById('vk-snap-title');
    var urlEl = document.getElementById('vk-snap-url');
    var bodyEl = document.getElementById('vk-snap-body');
    if (!ov) return;
    titleEl.textContent = 'Loading archived snapshot...';
    urlEl.href = '#';
    bodyEl.textContent = '';
    ov.style.display = 'flex';

    if (!state.online || !state.apiBase) {
      var local = state.items.find(function (x) { return String(x.id) === String(id); });
      titleEl.textContent = local ? local.title : 'Offline';
      bodyEl.textContent = (local && local.summary) || 'Connect to LAN/Tailscale to load full archived page text.';
      return;
    }
    try {
      var r = await fetchWithTimeout(state.apiBase + '/api/bookmarks/' + encodeURIComponent(id), {}, 6000);
      var b = await r.json();
      titleEl.textContent = b.title || 'Snapshot';
      urlEl.href = b.url || '#';
      bodyEl.textContent = b.snapshot || b.summary || 'No snapshot text archived.';
    } catch (e) {
      bodyEl.textContent = 'Failed to fetch snapshot: ' + e.message;
    }
  }

  async function toggleFav(id, nextVal) {
    if (!state.online || !state.apiBase) return;
    await fetchWithTimeout(state.apiBase + '/api/bookmarks/' + encodeURIComponent(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ favorite: nextVal ? 1 : 0 })
    }, 5000);
    loadBookmarks();
  }

  async function deleteBookmark(id) {
    if (!state.online || !state.apiBase) return;
    await fetchWithTimeout(state.apiBase + '/api/bookmarks/' + encodeURIComponent(id), {
      method: 'DELETE'
    }, 5000);
    loadBookmarks();
  }

  function bindEvents() {
    var form = document.getElementById('vk-add-form');
    if (form) {
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (!state.online || !state.apiBase) return;
        var uIn = document.getElementById('vk-url-input');
        var tIn = document.getElementById('vk-tags-input');
        var btn = document.getElementById('vk-add-btn');
        var url = (uIn.value || '').trim();
        if (!url) return;
        btn.disabled = true;
        btn.textContent = 'Archiving Snapshot...';
        try {
          var r = await fetchWithTimeout(state.apiBase + '/api/bookmarks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: url, tags: (tIn.value || '').trim() })
          }, 12000);
          if (r.ok) {
            uIn.value = '';
            tIn.value = '';
            if (typeof window.showToast === 'function') {
              window.showToast('success', 'Saved to VaultKeep', 'Snapshot archived & auto-tagged.');
            }
          }
        } catch (_err) {}
        btn.disabled = false;
        btn.textContent = '+ Save & Snapshot';
        loadBookmarks();
      });
    }

    var searchEl = document.getElementById('vk-search-input');
    var debounceTid = null;
    if (searchEl) {
      searchEl.addEventListener('input', function () {
        state.query = searchEl.value || '';
        clearTimeout(debounceTid);
        debounceTid = setTimeout(loadBookmarks, 180);
      });
    }

    var btnAll = document.getElementById('vk-btn-all');
    var btnFav = document.getElementById('vk-btn-fav');
    var btnRef = document.getElementById('vk-btn-refresh');
    if (btnAll) btnAll.addEventListener('click', function () {
      state.onlyFav = false; state.activeTag = '';
      if (btnFav) btnFav.classList.remove('active');
      loadBookmarks();
    });
    if (btnFav) btnFav.addEventListener('click', function () {
      state.onlyFav = !state.onlyFav;
      btnFav.classList.toggle('active', state.onlyFav);
      loadBookmarks();
    });
    if (btnRef) btnRef.addEventListener('click', function () {
      state.online = false;
      loadBookmarks();
    });

    var ov = document.getElementById('vk-snap-overlay');
    var closeBtn = document.getElementById('vk-snap-close');
    if (closeBtn && ov) closeBtn.addEventListener('click', function () { ov.style.display = 'none'; });
    if (ov) ov.addEventListener('click', function (e) { if (e.target === ov) ov.style.display = 'none'; });
  }

  function initVault() {
    if (!document.getElementById('vk-grid')) return;
    bindEvents();
    loadBookmarks();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initVault);
  } else {
    initVault();
  }
})();
