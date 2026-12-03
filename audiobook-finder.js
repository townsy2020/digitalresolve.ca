(function () {
  const API_STORAGE_KEY = 'dr_abf_api_base';
  let resolvedApiBase = null;
  const getApiBase = () => {
    if (resolvedApiBase) return resolvedApiBase;
    const saved = localStorage.getItem(API_STORAGE_KEY);
    if (saved) return saved.replace(/\/+$/, '');
    const host = window.location.hostname;
    if (host === '127.0.0.1' || host === 'localhost' || window.location.protocol === 'file:') {
      return 'http://127.0.0.1:8095';
    }
    return 'https://wake.digitalresolve.ca/api/audiobook-finder';
  };

  async function apiFetch(path, opts = {}) {
    const primary = getApiBase();
    const isJsonResp = (r) => r && r.ok && (r.headers.get('content-type') || '').includes('application/json');
    const primaryOpts = primary.includes('digitalresolve.ca') ? { ...opts, credentials: 'include' } : opts;
    try {
      const res = await fetch(`${primary}${path}`, primaryOpts);
      if (isJsonResp(res)) return res;
      if (primary !== 'http://127.0.0.1:8095') {
        const localRes = await fetch(`http://127.0.0.1:8095${path}`, opts);
        if (isJsonResp(localRes)) { resolvedApiBase = 'http://127.0.0.1:8095'; return localRes; }
      }
      return res;
    } catch (e) {
      if (primary !== 'http://127.0.0.1:8095') {
        const localRes = await fetch(`http://127.0.0.1:8095${path}`, opts);
        if (isJsonResp(localRes)) { resolvedApiBase = 'http://127.0.0.1:8095'; return localRes; }
      }
      throw e;
    }
  }

  const state = { library: [], recommendations: [], saved: [] };

  const esc = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const povBadge = (pct) => (pct >= 72 ? 'pov-high' : pct >= 50 ? 'pov-med' : 'pov-low');
  const fmtDur = (m) => (!m ? '' : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);

  function renderPills(status) {
    const el = document.getElementById('abfSourcePills');
    if (!el || !status) return;
    const abs = status.audiobookshelf || {};
    const aud = status.audible || {};
    const loc = status.local || {};
    el.innerHTML = `
      <span class="abf-pill ${abs.count > 0 ? 'ok' : ''}">Audiobookshelf: ${abs.count || 0}</span>
      <span class="abf-pill ${aud.count > 0 ? 'ok' : ''}">Audible: ${aud.count || 0}</span>
      <span class="abf-pill ${loc.count > 0 ? 'ok' : ''}">Local: ${loc.count || 0}</span>
    `;
  }

  function renderTaste(profile) {
    if (!profile) return;
    document.getElementById('abfStats').innerHTML =
      `Books: <strong style="color:#f8fafc;">${profile.total_books}</strong> &bull; ` +
      `Finished: <strong style="color:#f8fafc;">${profile.finished_books}</strong> &bull; ` +
      `DNF Penalized: <strong style="color:#f8fafc;">${profile.dnf_books || 0}</strong> &bull; ` +
      `1st-Person in Library: <strong style="color:#f8fafc;">${profile.first_person_ratio_pct}%</strong> &bull; ` +
      `Avg Length: <strong style="color:#f8fafc;">${fmtDur(profile.avg_duration_min)}</strong>`;

    const bind = (id, items) => {
      const box = document.getElementById(id);
      if (!items || !items.length) {
        box.innerHTML = '<span class="abf-meta">No data yet</span>';
        return;
      }
      box.innerHTML = items
        .slice(0, 8)
        .map((i) => `<button type="button" class="abf-chip" data-q="${esc(i.name)}">${esc(i.name)}</button>`)
        .join('');
      box.querySelectorAll('.abf-chip').forEach((b) => {
        b.addEventListener('click', () => {
          document.getElementById('abfMood').value = b.dataset.q;
          loadRecommendations();
        });
      });
    };

    bind('abfGenres', profile.top_genres);
    bind('abfNarrators', profile.top_narrators);
    bind('abfAuthors', profile.top_authors);
  }

  function renderRecs(recs) {
    document.getElementById('abfRecCount').textContent = recs.length;
    const grid = document.getElementById('abfRecGrid');
    if (!recs.length) {
      grid.innerHTML = '<div class="abf-meta">No matches found. Try unchecking Strict 1st-Person POV or changing your search mood.</div>';
      return;
    }

    grid.innerHTML = recs
      .map((b) => {
        const pov = b.pov || { percent: 0, label: 'Unknown' };
        const authors = (b.authors || []).join(', ') || 'Unknown Author';
        const narrs = (b.narrators || []).join(', ');
        const meta = [
          authors,
          narrs ? `Narrated by ${narrs}` : '',
          fmtDur(b.duration_min),
          b.rating ? `Audible ${b.rating}★` : '',
          b.goodreads_rating ? `Goodreads ${b.goodreads_rating}★` : '',
        ]
          .filter(Boolean)
          .join(' • ');
        const sameTab = document.getElementById('abfSameTabLinks')?.checked;
        const linkTarget = sameTab ? '' : 'target="_blank" rel="noopener noreferrer"';
        return `
          <article class="abf-book">
            <div class="abf-book-top">
              ${b.cover_url ? `<img class="abf-cover" src="${esc(b.cover_url)}" alt="" loading="lazy" />` : '<div class="abf-cover"></div>'}
              <div>
                <h3>${esc(b.title)}</h3>
                <div class="abf-meta">${esc(meta)}</div>
              </div>
            </div>
            <div class="abf-badges">
              <span class="abf-badge match">${b.match_score}% Match</span>
              <span class="abf-badge ${povBadge(pov.percent)}">${pov.percent}% 1st-Person (${esc(pov.label)})</span>
              ${b.series_badge ? `<span class="abf-badge pov-low">${esc(b.series_badge)}</span>` : ''}
              ${b.box_set_badge ? `<span class="abf-badge pov-med">${esc(b.box_set_badge)}</span>` : ''}
              ${b.download_ready ? '<span class="abf-badge pov-high">ABB Download Ready ✓</span>' : ''}
            </div>
            <div class="abf-quote-slot abf-meta" style="font-style:italic;color:#cbd5e1;${b.opening_quote ? '' : 'display:none;'}">${b.opening_quote ? `"${esc(b.opening_quote)}"` : ''}</div>
            ${b.sample_url ? `<audio controls preload="none" src="${esc(b.sample_url)}" style="width:100%;height:32px;"></audio>` : ''}
            <div class="abf-summary">${esc(b.summary || 'No description available.')}</div>
            <ul class="abf-reasons">${(b.match_reasons || []).slice(0, 3).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
            <div class="abf-actions">
              ${b.audible_url ? `<a class="btn btn-secondary abf-ext-link" href="${esc(b.audible_url)}" ${linkTarget}>Audible</a>` : ''}
              ${b.goodreads_url ? `<a class="btn btn-secondary abf-ext-link" href="${esc(b.goodreads_url)}" ${linkTarget}>Goodreads</a>` : ''}
              ${b.reddit_url ? `<a class="btn btn-secondary abf-ext-link" href="${esc(b.reddit_url)}" ${linkTarget}>Reddit</a>` : ''}
              ${b.facebook_url ? `<a class="btn btn-secondary abf-ext-link" href="${esc(b.facebook_url)}" ${linkTarget}>Facebook</a>` : ''}
              <button type="button" class="btn btn-secondary abf-prowlarr" data-title="${esc(b.title)}">Prowlarr</button>
              <button type="button" class="btn btn-primary abf-abb" data-title="${esc(b.title)}" data-author="${esc((b.authors || [])[0] || '')}">1-Click ABB</button>
              ${b.sample_url ? `<button type="button" class="btn btn-secondary abf-preview-play">▶ Preview Voice</button>` : ''}
              <button type="button" class="btn btn-secondary abf-audio-pov" data-title="${esc(b.title)}" data-author="${esc((b.authors || [])[0] || '')}" data-asin="${esc(b.asin || '')}" data-sample="${esc(b.sample_url || '')}">Verify Audio POV</button>
              <button type="button" class="btn btn-secondary abf-voice-fp" data-narrator="${esc((b.narrators || [])[0] || '')}" data-title="${esc(b.title)}" data-author="${esc((b.authors || [])[0] || '')}" data-asin="${esc(b.asin || '')}" data-sample="${esc(b.sample_url || '')}">Voice Match</button>
              ${(b.narrators || [])[0] ? `<button type="button" class="btn btn-secondary abf-narrator-more" data-narrator="${esc((b.narrators || [])[0])}">More by Narrator</button><button type="button" class="btn btn-secondary abf-narrator-mute" data-narrator="${esc((b.narrators || [])[0])}">Mute Narrator</button>` : ''}
              <button type="button" class="btn btn-secondary abf-more" data-seed="${esc(`${(b.authors || [])[0] || ''} ${(b.narrators || [])[0] || ''} ${(b.genres || [])[0] || ''}`.trim())}">More Like This</button>
              <button type="button" class="btn btn-secondary abf-save" data-key="${esc(b.fb_key)}">${b.feedback === 'saved' ? 'Saved ✓' : 'Save'}</button>
              <button type="button" class="btn btn-secondary abf-like" data-key="${esc(b.fb_key)}">${b.feedback === 'liked' ? 'Liked ★' : 'Like'}</button>
              <button type="button" class="btn btn-secondary abf-dismiss" data-key="${esc(b.fb_key)}">Dismiss</button>
            </div>
            <div class="abf-prowlarr-results abf-meta" style="display:none;padding-top:6px;"></div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('.abf-voice-fp').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const box = btn.closest('.abf-book')?.querySelector('.abf-prowlarr-results');
        btn.disabled = true;
        btn.textContent = 'Analyzing...';
        try {
          const res = await apiFetch('/api/voice-fingerprint/compare', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              narrator: btn.dataset.narrator || '',
              title: btn.dataset.title,
              author: btn.dataset.author || '',
              asin: btn.dataset.asin || '',
              sample_url: btn.dataset.sample || '',
            }),
          });
          const data = await res.json();
          if (data.ok) {
            btn.textContent = `Voice: ${data.similarity_pct}% Match`;
            if (box) {
              box.style.display = 'block';
              box.innerHTML = `<div><strong>Voice Fingerprint:</strong> ${esc(data.narrator)} &bull; ${data.wpm} WPM &bull; ${data.similarity_pct}% cadence similarity</div>`;
            }
          } else {
            btn.textContent = 'No Sample';
            btn.disabled = false;
          }
        } catch (e) {
          btn.textContent = 'Voice Match';
          btn.disabled = false;
        }
      });
    });

    grid.querySelectorAll('.abf-audio-pov').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const box = btn.closest('.abf-book')?.querySelector('.abf-prowlarr-results');
        btn.disabled = true;
        btn.textContent = 'Listening...';
        try {
          const res = await apiFetch('/api/audio-pov/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: btn.dataset.title,
              author: btn.dataset.author || '',
              asin: btn.dataset.asin || '',
              sample_url: btn.dataset.sample || '',
            }),
          });
          const data = await res.json();
          if (data.ok) {
            btn.textContent = data.confirmed_first_person ? 'Audio: 1st-Person ✓' : 'Audio: 3rd/Other';
            if (box) {
              box.style.display = 'block';
              box.innerHTML = `<div><strong>Whisper Transcript:</strong> "${esc(data.transcript_snippet)}"</div>`;
            }
          } else {
            btn.textContent = 'No Sample';
            if (box) { box.style.display = 'block'; box.textContent = data.error || 'No audio sample available.'; }
            btn.disabled = false;
          }
        } catch (e) {
          btn.textContent = 'Verify Audio POV';
          btn.disabled = false;
        }
      });
    });

    grid.querySelectorAll('.abf-abb').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Grabbing...';
        try {
          const res = await apiFetch('/api/audiobay/download', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: btn.dataset.title, author: btn.dataset.author || '' }),
          });
          const data = await res.json();
          if (data.ok) {
            btn.textContent = 'Queued ✓';
            btn.title = `${data.source}: ${data.matched_title}`;
            if (typeof refreshDownloadBar === 'function') refreshDownloadBar(true);
          } else {
            btn.textContent = 'Not Found';
            btn.title = data.error || 'Failed';
            btn.disabled = false;
          }
        } catch (e) {
          btn.textContent = orig;
          btn.disabled = false;
        }
      });
    });

    grid.querySelectorAll('.abf-preview-play').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = btn.closest('.abf-book');
        const audio = card?.querySelector('audio');
        if (audio) {
          if (audio.paused) {
            audio.play().catch(() => {});
            btn.textContent = '⏸ Pause Preview';
          } else {
            audio.pause();
            btn.textContent = '▶ Preview Voice';
          }
        }
        const povBtn = card?.querySelector('.abf-audio-pov');
        if (povBtn && !povBtn.disabled && povBtn.textContent === 'Verify Audio POV') {
          povBtn.click();
        }
      });
    });

    grid.querySelectorAll('.abf-narrator-more').forEach((btn) => {
      btn.addEventListener('click', () => {
        const narr = btn.dataset.narrator || '';
        if (narr) {
          document.getElementById('abfMood').value = narr;
          loadRecommendations();
        }
      });
    });

    grid.querySelectorAll('.abf-narrator-mute').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const narr = btn.dataset.narrator || '';
        if (!narr) return;
        btn.disabled = true;
        try {
          await apiFetch('/api/narrator/mute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ narrator: narr, action: 'mute' }),
          });
          document.querySelectorAll('.abf-narrator-mute').forEach((other) => {
            if ((other.dataset.narrator || '').toLowerCase() === narr.toLowerCase()) {
              other.closest('.abf-book')?.remove();
            }
          });
          showTopBanner(`Muted narrator: ${narr} (hidden from future recommendations).`);
        } catch (e) {
          btn.disabled = false;
        }
      });
    });

    grid.querySelectorAll('.abf-more').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.seed) {
          document.getElementById('abfMood').value = btn.dataset.seed;
          loadRecommendations();
        }
      });
    });

    grid.querySelectorAll('.abf-save').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiFetch('/api/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: btn.dataset.key, status: 'saved' }),
        });
        btn.textContent = 'Saved ✓';
        const book = state.recommendations.find((r) => r.fb_key === btn.dataset.key);
        if (book && !state.saved.some((s) => s.fb_key === book.fb_key)) {
          state.saved.push({ ...book, feedback: 'saved' });
          renderSaved();
        }
      });
    });

    grid.querySelectorAll('.abf-like').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.textContent = 'Liked ★';
        try {
          await apiFetch('/api/feedback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: btn.dataset.key, status: 'liked' }),
          });
        } catch (e) {}
      });
    });

    grid.querySelectorAll('.abf-prowlarr').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const box = btn.closest('.abf-book')?.querySelector('.abf-prowlarr-results');
        if (!box) return;
        box.style.display = 'block';
        box.textContent = 'Searching Prowlarr...';
        try {
          const res = await apiFetch(`/api/prowlarr/search?query=${encodeURIComponent(btn.dataset.title)}`);
          const data = await res.json();
          if (!data.ok) { box.textContent = data.error || 'Prowlarr search failed.'; return; }
          if (!data.results?.length) { box.textContent = 'No audiobook releases found in Prowlarr.'; return; }
          box.innerHTML = data.results.slice(0, 4).map((r) =>
            `<div style="margin-top:4px;">• ${esc(r.title)} (${r.size_mb} MB, ${r.seeders} seeders, ${esc(r.indexer)}) ${r.download_url ? `<a href="${esc(r.download_url)}" target="_blank" rel="noopener" style="color:#38bdf8;">Get</a>` : ''}</div>`
          ).join('');
        } catch (e) {
          box.textContent = 'Could not reach Prowlarr via backend.';
        }
      });
    });

    grid.querySelectorAll('.abf-dismiss').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.closest('.abf-book')?.remove();
        try {
          await apiFetch('/api/feedback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: btn.dataset.key, status: 'dismissed' }),
          });
        } catch (e) {}
      });
    });
  }

  function renderSaved() {
    document.getElementById('abfSavedCount').textContent = state.saved.length;
    const grid = document.getElementById('abfSavedGrid');
    if (!grid) return;
    if (!state.saved.length) {
      grid.innerHTML = '<div class="abf-meta">No saved audiobooks yet. Click Save on any recommendation to bookmark it here.</div>';
      return;
    }
    grid.innerHTML = state.saved.map((b) => `
      <article class="abf-book">
        <div class="abf-book-top">
          ${b.cover_url ? `<img class="abf-cover" src="${esc(b.cover_url)}" alt="" loading="lazy" />` : '<div class="abf-cover"></div>'}
          <div>
            <h3>${esc(b.title)}</h3>
            <div class="abf-meta">${esc((b.authors || []).join(', '))}${b.narrators?.length ? ` • ${esc(b.narrators.join(', '))}` : ''}</div>
          </div>
        </div>
        <div class="abf-actions">
          ${b.audible_url ? `<a class="btn btn-secondary" href="${esc(b.audible_url)}" target="_blank" rel="noopener">Audible</a>` : ''}
          ${b.goodreads_url ? `<a class="btn btn-secondary" href="${esc(b.goodreads_url)}" target="_blank" rel="noopener">Goodreads</a>` : ''}
          <button type="button" class="btn btn-secondary abf-prowlarr-saved" data-title="${esc(b.title)}">Prowlarr</button>
          <button type="button" class="btn btn-secondary abf-unsave" data-key="${esc(b.fb_key)}">Remove</button>
        </div>
        <div class="abf-prowlarr-results abf-meta" style="display:none;padding-top:6px;"></div>
      </article>
    `).join('');
    grid.querySelectorAll('.abf-unsave').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiFetch('/api/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: btn.dataset.key, status: 'clear' }),
        });
        state.saved = state.saved.filter((s) => s.fb_key !== btn.dataset.key);
        renderSaved();
      });
    });
  }

  function renderLibrary(books, filter = '') {
    const q = filter.trim().toLowerCase();
    const list = q
      ? books.filter((b) => `${b.title} ${(b.authors || []).join(' ')} ${(b.narrators || []).join(' ')} ${(b.pov || {}).label || ''}`.toLowerCase().includes(q))
      : books;
    document.getElementById('abfLibCount').textContent = books.length;
    document.getElementById('abfLibGrid').innerHTML = list
      .slice(0, 150)
      .map((b) => {
        const pov = b.pov || { percent: 0 };
        return `
          <div class="abf-book">
            <h3>${esc(b.title)}</h3>
            <div class="abf-meta">${esc((b.authors || []).join(', '))}${b.narrators?.length ? ` • ${esc(b.narrators.join(', '))}` : ''}</div>
            <div class="abf-badges">
              <span class="abf-badge ${povBadge(pov.percent)}">${pov.percent}% 1st-Person</span>
              <span class="abf-badge pov-low">${esc((b.sources || [b.source]).join(', '))}</span>
            </div>
            <div class="abf-actions">
              <button type="button" class="btn btn-secondary abf-lib-similar" data-seed="${esc(`${(b.authors || [])[0] || ''} ${(b.genres || [])[0] || ''}`.trim() || b.title)}">Find Similar 1st-Person</button>
            </div>
          </div>
        `;
      })
      .join('');

    document.getElementById('abfLibGrid').querySelectorAll('.abf-lib-similar').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.seed) {
          document.getElementById('abfMood').value = btn.dataset.seed;
          document.querySelector('.abf-tab[data-tab="recs"]')?.click();
          loadRecommendations();
        }
      });
    });
  }

  async function loadLibrary() {
    try {
      const res = await apiFetch('/api/library');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.library = data.books || [];
      renderPills(data.status);
      renderTaste(data.profile);
      renderLibrary(state.library, document.getElementById('abfLibFilter').value);
    } catch (err) {
      document.getElementById('abfStatus').textContent =
        `Audiobook Finder backend unreachable at ${getApiBase()}. Ensure AudiobookFinder-Service is running on your PC.`;
    }
  }

  let activeSearchSeq = 0;
  async function loadRecommendations() {
    const seq = ++activeSearchSeq;
    const mood = document.getElementById('abfMood').value;
    const strict = document.getElementById('abfStrictPov').checked;
    const adultOnly = document.getElementById('abfAdultOnly')?.checked ?? true;
    const seriesOnly = document.getElementById('abfSeriesOnly')?.checked ?? true;
    const maleNarratorOnly = document.getElementById('abfMaleNarratorOnly')?.checked ?? true;
    const downloadOnly = document.getElementById('abfDownloadOnly')?.checked ?? false;
    const hiddenGems = document.getElementById('abfHiddenGems')?.checked ?? false;
    const seriesFilter = seriesOnly ? 'entry_or_next' : 'all';
    const excludeTropes = Array.from(document.querySelectorAll('.abf-excl:checked')).map((el) => el.value).join(',');
    const status = document.getElementById('abfStatus');
    status.textContent = 'Chunk 1/2: Loading fast Audible matches...';
    const baseParams = {
      mood,
      strict_pov: strict,
      adult_only: adultOnly,
      series_only: seriesOnly,
      male_narrator_only: maleNarratorOnly,
      verified_download_only: downloadOnly,
      hidden_gems: hiddenGems,
      series_filter: seriesFilter,
      exclude_tropes: excludeTropes,
    };

    try {
      // Chunk 1: Fast initial batch (~1-2s)
      const fastParams = new URLSearchParams({ ...baseParams, fast: 'true', limit: '12' });
      const fastRes = await apiFetch(`/api/recommendations?${fastParams.toString()}`);
      if (seq !== activeSearchSeq) return;
      if (fastRes.ok) {
        const fastData = await fastRes.json();
        if (seq !== activeSearchSeq) return;
        state.recommendations = fastData.recommendations || [];
        state.saved = state.recommendations.filter((r) => r.feedback === 'saved');
        renderSaved();
        renderPills(fastData.source_status);
        renderTaste(fastData.profile);
        if (state.recommendations.length > 0) {
          renderRecs(state.recommendations);
        }
        status.textContent = `Chunk 1 loaded (${state.recommendations.length} shown). Chunk 2/2: Cross-referencing Apple Books, OpenLibrary, Google Books, LibriVox & Goodreads...`;
      }

      // Chunk 2: Full multi-source enrichment
      const fullParams = new URLSearchParams({ ...baseParams, fast: 'false', limit: '24' });
      const res = await apiFetch(`/api/recommendations?${fullParams.toString()}`);
      if (seq !== activeSearchSeq) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (seq !== activeSearchSeq) return;
      state.recommendations = data.recommendations || [];
      state.saved = state.recommendations.filter((r) => r.feedback === 'saved');
      renderSaved();
      renderPills(data.source_status);
      renderTaste(data.profile);
      status.textContent = `Evaluated ${data.total_candidates || 0} unseen titles across all sources: ${(data.queries_used || []).join(' | ')}`;
      renderRecs(state.recommendations);
      runBackgroundAudioPovCheck(state.recommendations);
    } catch (err) {
      if (seq === activeSearchSeq) {
        status.textContent = `Could not reach backend at ${getApiBase()}.`;
      }
    }
  }

  document.querySelectorAll('.abf-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.abf-tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const target = tab.dataset.tab;
      document.getElementById('abfRecsTab').classList.toggle('abf-panel-hidden', target !== 'recs');
      document.getElementById('abfSavedTab').classList.toggle('abf-panel-hidden', target !== 'saved');
      document.getElementById('abfGapsTab').classList.toggle('abf-panel-hidden', target !== 'gaps');
      document.getElementById('abfRadarTab').classList.toggle('abf-panel-hidden', target !== 'radar');
      document.getElementById('abfNewTab').classList.toggle('abf-panel-hidden', target !== 'new');
      document.getElementById('abfLibTab').classList.toggle('abf-panel-hidden', target !== 'library');
      if (target === 'new' && !document.getElementById('abfNewGrid')?.children.length) {
        loadNewReleases();
      }
    });
  });

  async function runBackgroundAudioPovCheck(recs) {
    const candidates = (recs || []).filter((r) => r.sample_url || r.asin).slice(0, 4);
    if (!candidates.length) return;
    try {
      const res = await apiFetch('/api/audio-pov/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: candidates.map((c) => ({
            title: c.title,
            author: (c.authors || [])[0] || '',
            asin: c.asin || '',
            sample_url: c.sample_url || '',
          })),
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      (data.results || []).forEach((r) => {
        if (!r.ok) return;
        document.querySelectorAll('.abf-audio-pov').forEach((btn) => {
          if (btn.dataset.title === r.title) {
            btn.textContent = r.confirmed_first_person ? 'Audio: 1st-Person ✓' : 'Audio: 3rd/Other';
            const card = btn.closest('.abf-book');
            const badges = card?.querySelector('.abf-badges');
            if (r.confirmed_first_person && badges && !badges.querySelector('.abf-audio-verified-badge')) {
              const sp = document.createElement('span');
              sp.className = 'abf-badge pov-high abf-audio-verified-badge';
              sp.textContent = 'Audio-Verified 1st-Person ✓';
              badges.appendChild(sp);
            }
            const qSlot = card?.querySelector('.abf-quote-slot');
            if (qSlot && r.transcript_snippet && !qSlot.textContent.trim()) {
              qSlot.style.display = 'block';
              qSlot.textContent = `"${r.transcript_snippet}"`;
            }
          }
        });
      });
    } catch (e) {}
  }

  let _dlTimer = null;
  async function refreshDownloadBar(forceShow) {
    const bar = document.getElementById('abfDownloadBar');
    if (!bar) return;
    try {
      const res = await apiFetch('/api/qbit/progress');
      if (!res.ok) return;
      const data = await res.json();
      if (!data.ok) return;
      const active = data.active || [];
      if (active.length > 0) {
        bar.style.display = 'block';
        bar.innerHTML = active.map((t) => {
          const eta = t.eta_sec > 0 && t.eta_sec < 86400 ? `${Math.ceil(t.eta_sec / 60)}m left` : '';
          const isStalled = t.state === 'stalledDL' || t.dlspeed_kbps === 0;
          return `<div style="margin-bottom:6px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:0.82rem;flex-wrap:wrap;">
              <strong>⬇ ${esc(t.name)}</strong>
              <span style="display:flex;align-items:center;gap:8px;">
                <span>${t.progress_pct}% • ${t.dlspeed_kbps} KB/s ${eta ? '• ' + eta : ''}</span>
                ${isStalled ? `<button type="button" class="btn btn-secondary abf-swap-stalled" data-hash="${esc(t.hash || '')}" data-name="${esc(t.name || '')}" style="padding:2px 8px;font-size:0.72rem;">Swap Stalled</button>` : ''}
              </span>
            </div>
            <div style="height:6px;background:rgba(15,23,42,0.7);border-radius:4px;overflow:hidden;margin-top:4px;">
              <div style="height:100%;width:${Math.min(100, t.progress_pct)}%;background:#10b981;"></div>
            </div>
          </div>`;
        }).join('');
        bar.querySelectorAll('.abf-swap-stalled').forEach((sbtn) => {
          sbtn.addEventListener('click', async () => {
            sbtn.disabled = true;
            sbtn.textContent = 'Swapping...';
            try {
              const sres = await apiFetch('/api/qbit/swap-stalled', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hash: sbtn.dataset.hash || '', name: sbtn.dataset.name || '' }),
              });
              const sdata = await sres.json();
              showTopBanner(sdata.ok ? `Swapped stalled torrent -> ${sdata.replacement} (${sdata.source})` : (sdata.error || 'No seeded alt found.'));
              refreshDownloadBar(false);
            } catch (e) {
              sbtn.disabled = false;
              sbtn.textContent = 'Swap Stalled';
            }
          });
        });
        if (!_dlTimer) {
          _dlTimer = setInterval(() => refreshDownloadBar(false), 8000);
        }
      } else {
        if (_dlTimer) { clearInterval(_dlTimer); _dlTimer = null; }
        if (forceShow || (bar.style.display === 'block' && data.completed_count > 0)) {
          bar.style.display = 'block';
          bar.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <span>✓ <strong>${data.completed_count}</strong> audiobook(s) ready in Audiobookshelf.</span>
            <a href="https://audiobooks.digitalresolve.ca" target="_blank" rel="noopener noreferrer" class="btn btn-primary" style="padding:4px 12px;font-size:0.78rem;">▶ Listen in Audiobookshelf</a>
          </div>`;
        }
      }
    } catch (e) {}
  }

  function showTopBanner(msg) {
    const banner = document.getElementById('abfTopBanner');
    if (banner) {
      banner.style.display = 'block';
      banner.textContent = msg;
    }
    const status = document.getElementById('abfStatus');
    if (status) status.textContent = msg;
  }

  async function runTopAction(btnId, runningLabel, doneLabel, url, method, formatMsg) {
    const btn = document.getElementById(btnId);
    const orig = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = runningLabel; }
    showTopBanner(`${orig}: running...`);
    try {
      const res = await apiFetch(url, { method });
      const data = await res.json();
      showTopBanner(formatMsg(data));
      if (btn) btn.textContent = doneLabel;
    } catch (e) {
      showTopBanner(`${orig} failed: ${e.message || 'Backend unreachable'}`);
      if (btn) btn.textContent = orig;
    } finally {
      if (btn) setTimeout(() => { btn.disabled = false; btn.textContent = orig; }, 2500);
    }
  }

  document.getElementById('abfBtnAutopilot')?.addEventListener('click', () =>
    runTopAction('abfBtnAutopilot', 'Checking...', 'Checked ✓', '/api/concierge/autopilot', 'POST', (data) => {
      const qCount = (data.queued_now || []).length;
      const cCount = (data.ready_next_books || []).length;
      return qCount > 0
        ? `Series Auto-Pilot queued ${qCount} next book(s) into qBittorrent and sent ntfy alert.`
        : `Series Auto-Pilot checked your library (${cCount} upcoming series book(s) found, 0 newly queued).`;
    })
  );

  document.getElementById('abfBtnSundayCrate')?.addEventListener('click', () =>
    runTopAction('abfBtnSundayCrate', 'Building...', 'Saved ✓', '/api/concierge/sunday-crate', 'POST', (data) => {
      const picks = data.picks || [];
      if (picks.length) {
        picks.forEach((p) => { if (!state.saved.some((s) => s.fb_key === p.fb_key)) state.saved.push(p); });
        renderSaved();
      }
      return `Sunday Crate saved ${picks.length} picks to Wishlist${data.ntfy_sent ? ' and sent ntfy digest!' : '.'}`;
    })
  );

  document.getElementById('abfBtnSyncAbs')?.addEventListener('click', () =>
    runTopAction('abfBtnSyncAbs', 'Syncing...', 'Synced ✓', '/api/concierge/sync-abs', 'POST', (data) =>
      data.ok ? `Synced ${data.books_synced} books to Audiobookshelf collection "${data.collection}".` : (data.error || 'Audiobookshelf collection sync failed.')
    )
  );

  document.getElementById('abfBtnScanGaps')?.addEventListener('click', async () => {
    const gStatus = document.getElementById('abfGapsStatus');
    const gGrid = document.getElementById('abfGapsGrid');
    gStatus.textContent = 'Scanning owned series for missing installments...';
    try {
      const res = await apiFetch('/api/concierge/gaps');
      const data = await res.json();
      const gaps = data.gaps || [];
      document.getElementById('abfGapsCount').textContent = gaps.length;
      gStatus.textContent = `Scanned ${data.series_scanned || 0} series; found ${gaps.length} missing book(s).`;
      if (!gaps.length) {
        gGrid.innerHTML = '<div class="abf-meta">No missing series installments detected.</div>';
        return;
      }
      gGrid.innerHTML = gaps.map((g) => `
        <article class="abf-book">
          <h3>${esc(g.title)}</h3>
          <div class="abf-meta">${esc(g.series)} #${g.missing_seq} &bull; ${esc(g.author)} (${g.gap_type === 'internal' ? 'Missing in middle' : 'Next unread'})</div>
          <div class="abf-actions">
            <button type="button" class="btn btn-primary abf-gap-dl" data-title="${esc(g.title)}" data-author="${esc(g.author)}">1-Click Fill Gap</button>
          </div>
        </article>
      `).join('');
      gGrid.querySelectorAll('.abf-gap-dl').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = 'Grabbing...';
          try {
            const r = await apiFetch('/api/audiobay/download', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ title: btn.dataset.title, author: btn.dataset.author || '' }),
            });
            const d = await r.json();
            btn.textContent = d.ok ? 'Queued ✓' : 'Not Found';
            if (!d.ok) btn.disabled = false;
          } catch (e) {
            btn.textContent = '1-Click Fill Gap';
            btn.disabled = false;
          }
        });
      });
    } catch (e) {
      gStatus.textContent = 'Series gap scan failed.';
    }
  });

  document.getElementById('abfBtnSmartQueues')?.addEventListener('click', () =>
    runTopAction('abfBtnSmartQueues', 'Syncing...', 'Synced ✓', '/api/concierge/smart-queues', 'POST', (data) =>
      data.ok ? `Smart Queues synced: ${Object.entries(data.queues || {}).map(([k, v]) => `${k} (${v})`).join(' | ')}` : (data.error || 'Smart Queues sync failed.')
    )
  );

  document.getElementById('abfBtnIngest')?.addEventListener('click', () =>
    runTopAction('abfBtnIngest', 'Scanning...', 'Scanned ✓', '/api/ingestion/process?dry_run=false', 'POST', (data) =>
      data.ok ? `Ingestion check: ${data.completed_count} completed torrent(s) in qBit; Audiobookshelf scan triggered.` : (data.error || 'Ingestion check failed.')
    )
  );

  document.getElementById('abfBtnLoadRadar')?.addEventListener('click', async () => {
    const rStatus = document.getElementById('abfRadarStatus');
    const rGrid = document.getElementById('abfRadarGrid');
    rStatus.textContent = 'Checking Audible for upcoming & newly released sequels...';
    try {
      const res = await apiFetch('/api/radar');
      const data = await res.json();
      const items = data.radar || [];
      document.getElementById('abfRadarCount').textContent = items.length;
      rStatus.textContent = `Checked ${data.series_checked || 0} active series; found ${items.length} upcoming/recent release(s).`;
      if (!items.length) {
        rGrid.innerHTML = '<div class="abf-meta">No upcoming or recently released sequels found.</div>';
        return;
      }
      rGrid.innerHTML = items.map((it) => `
        <article class="abf-book">
          <div class="abf-book-top">
            ${it.cover_url ? `<img class="abf-cover" src="${esc(it.cover_url)}" alt="" loading="lazy" />` : '<div class="abf-cover"></div>'}
            <div>
              <h3>${esc(it.title)}</h3>
              <div class="abf-meta">${esc(it.series)} #${it.next_seq} &bull; ${esc(it.release_date)} (${esc(it.status)})</div>
            </div>
          </div>
          <div class="abf-actions">
            ${it.audible_url ? `<a class="btn btn-secondary" href="${esc(it.audible_url)}" target="_blank" rel="noopener">Audible</a>` : ''}
            ${it.days_until <= 0 ? `<button type="button" class="btn btn-primary abf-radar-dl" data-title="${esc(it.title)}" data-author="${esc((it.authors || [])[0] || '')}">1-Click ABB</button>` : ''}
          </div>
        </article>
      `).join('');
    } catch (e) {
      rStatus.textContent = 'Release Radar check failed.';
    }
  });

  document.getElementById('abfSameTabLinks')?.addEventListener('change', () => {
    const sameTab = document.getElementById('abfSameTabLinks').checked;
    document.querySelectorAll('.abf-ext-link').forEach((a) => {
      if (sameTab) {
        a.removeAttribute('target');
        a.removeAttribute('rel');
      } else {
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
      }
    });
  });

  document.getElementById('abfBtnAutoLoop')?.addEventListener('click', () =>
    runTopAction('abfBtnAutoLoop', 'Running...', 'Done ✓', '/api/concierge/autoloop', 'POST', (data) => {
      const q = (data.autopilot?.queued_now || []).length;
      const comp = data.ingestion?.completed_count || 0;
      return `Auto-Loop complete: queued ${q} next book(s), ${comp} completed in qBit, Smart Queues synced.`;
    })
  );

  document.getElementById('abfBtnDiscover').addEventListener('click', loadRecommendations);
  document.getElementById('abfMood').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadRecommendations(); });
  document.getElementById('abfLibFilter').addEventListener('input', (e) => renderLibrary(state.library, e.target.value));

  document.getElementById('abfBtnScanPov')?.addEventListener('click', async () => {
    const msg = document.getElementById('abfScanMsg');
    msg.textContent = 'Scanning next 25 library books against Goodreads POV shelves...';
    try {
      const res = await apiFetch('/api/library/scan-pov?batch_size=25', { method: 'POST' });
      const data = await res.json();
      msg.textContent = `Scanned ${data.scanned_now} books (${data.newly_confirmed} confirmed 1st-person). Total cached: ${data.total_cached}, remaining: ${data.remaining}.`;
      await loadLibrary();
    } catch (e) {
      msg.textContent = 'Library POV scan failed.';
    }
  });

  const modal = document.getElementById('abfModal');
  document.getElementById('abfBtnSettings')?.addEventListener('click', () => {
    const apiInput = document.getElementById('abfApiBase');
    if (apiInput) apiInput.value = getApiBase();
    if (modal && typeof modal.showModal === 'function') {
      if (!modal.open) modal.showModal();
    } else if (modal) {
      modal.setAttribute('open', '');
    }
  });
  document.getElementById('abfBtnCloseModal')?.addEventListener('click', () => {
    if (modal && typeof modal.close === 'function') modal.close();
    else if (modal) modal.removeAttribute('open');
  });

  document.getElementById('abfBtnImportAudible').addEventListener('click', async () => {
    const fileInput = document.getElementById('abfAudibleFile');
    const msg = document.getElementById('abfAudibleMsg');
    if (!fileInput.files.length) { msg.textContent = 'Select a CSV or JSON file first.'; return; }
    const fd = new FormData();
    fd.append('file', fileInput.files[0]);
    try {
      const res = await apiFetch('/api/audible/import', { method: 'POST', body: fd });
      const data = await res.json();
      msg.textContent = res.ok ? `Imported ${data.imported} Audible books.` : (data.detail || 'Import failed.');
      if (res.ok) { await loadLibrary(); await loadRecommendations(); }
    } catch (e) {
      msg.textContent = `Import error: ${e.message}`;
    }
  });

  document.getElementById('abfBtnSyncAudible').addEventListener('click', async () => {
    const msg = document.getElementById('abfAudibleMsg');
    msg.textContent = 'Syncing Audible account...';
    try {
      const res = await apiFetch('/api/audible/sync', { method: 'POST' });
      const data = await res.json();
      msg.textContent = res.ok ? `Synced ${data.synced} Audible books.` : (data.detail || data.message || 'Sync failed.');
      if (res.ok) { await loadLibrary(); await loadRecommendations(); }
    } catch (e) {
      msg.textContent = `Sync error: ${e.message}`;
    }
  });

  document.getElementById('abfBtnImportComm').addEventListener('click', async () => {
    const msg = document.getElementById('abfCommMsg');
    try {
      const res = await apiFetch('/api/community/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: document.getElementById('abfCommText').value,
          platform: document.getElementById('abfCommPlatform').value,
        }),
      });
      const data = await res.json();
      msg.textContent = res.ok ? `Added ${data.added} mentions (${data.total} total).` : (data.detail || 'Failed.');
      if (res.ok) { document.getElementById('abfCommText').value = ''; await loadRecommendations(); }
    } catch (e) {
      msg.textContent = `Import error: ${e.message}`;
    }
  });

  document.getElementById('abfBtnSaveApi').addEventListener('click', async () => {
    const val = document.getElementById('abfApiBase').value.trim();
    if (val) localStorage.setItem(API_STORAGE_KEY, val);
    modal.close();
    await loadLibrary();
    await loadRecommendations();
  });

  document.getElementById('abfBtnPullReddit')?.addEventListener('click', async () => {
    const btn = document.getElementById('abfBtnPullReddit');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Scanning Reddit...';
    try {
      const res = await apiFetch('/api/discovery/reddit', { method: 'POST' });
      const data = await res.json();
      showTopBanner(`Reddit Harvester: checked ${data.threads_checked || 0} threads, added ${data.added || 0} new 1st-person mentions.`);
      await loadRecommendations();
    } catch (e) {
      showTopBanner(`Reddit harvest failed: ${e.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  async function loadNewReleases() {
    const status = document.getElementById('abfNewStatus');
    const grid = document.getElementById('abfNewGrid');
    if (status) status.textContent = 'Fetching Audible 1st-person releases...';
    try {
      const res = await apiFetch('/api/discovery/new-releases');
      const data = await res.json();
      const items = data.releases || [];
      document.getElementById('abfNewCount').textContent = items.length;
      if (status) status.textContent = `Found ${items.length} recent 1st-person titles.`;
      if (!grid) return;
      grid.innerHTML = items.map((b) => `
        <article class="abf-book">
          <div class="abf-book-top">
            ${b.cover_url ? `<img class="abf-cover" src="${esc(b.cover_url)}" alt="" loading="lazy" />` : '<div class="abf-cover"></div>'}
            <div>
              <h3>${esc(b.title)}</h3>
              <div class="abf-meta">${esc((b.authors || []).join(', '))}${b.narrators?.length ? ` • Narrated by ${esc(b.narrators.join(', '))}` : ''}</div>
            </div>
          </div>
          <div class="abf-badges">
            <span class="abf-badge ${povBadge((b.pov || {}).percent || 0)}">${(b.pov || {}).percent || 0}% 1st-Person</span>
          </div>
          ${b.sample_url ? `<audio controls preload="none" src="${esc(b.sample_url)}" style="width:100%;height:32px;"></audio>` : ''}
          <div class="abf-actions">
            <button type="button" class="btn btn-primary abf-new-abb" data-title="${esc(b.title)}" data-author="${esc((b.authors || [])[0] || '')}">1-Click ABB</button>
          </div>
        </article>
      `).join('');
      grid.querySelectorAll('.abf-new-abb').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true; btn.textContent = 'Grabbing...';
          try {
            const r = await apiFetch('/api/audiobay/download', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: btn.dataset.title, author: btn.dataset.author || '' }) });
            const d = await r.json();
            btn.textContent = d.ok ? 'Queued ✓' : 'Not Found';
            if (d.ok) refreshDownloadBar(true); else btn.disabled = false;
          } catch (e) { btn.disabled = false; btn.textContent = '1-Click ABB'; }
        });
      });
    } catch (e) {
      if (status) status.textContent = `Failed to load new releases: ${e.message}`;
    }
  }
  document.getElementById('abfBtnLoadNew')?.addEventListener('click', loadNewReleases);

  document.getElementById('abfBtnPullGoodreads')?.addEventListener('click', async () => {
    const btn = document.getElementById('abfBtnPullGoodreads');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Scanning Goodreads...';
    try {
      const res = await apiFetch('/api/discovery/goodreads', { method: 'POST' });
      const data = await res.json();
      showTopBanner(`Goodreads Harvester: checked ${data.pages_checked || 0} lists, added ${data.added || 0} new 1st-person titles.`);
      await loadRecommendations();
    } catch (e) {
      showTopBanner(`Goodreads harvest failed: ${e.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  loadLibrary();
  loadRecommendations();
  refreshDownloadBar(false);
})();
