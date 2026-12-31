/* ==========================================================================
 * Digital Resolve PWA Service Worker (v3.0.0)
 * - Stale-while-revalidate for static shell assets (CSS, icons, manifest)
 * - STRICT network-only bypass for all /api/*, telemetry, Cloudflare Access
 *   (/cdn-cgi/*), WebRTC/camera routes, and cross-origin hosts so SSO and
 *   live telemetry are NEVER stale or broken.
 * ========================================================================== */
'use strict';

const CACHE_NAME = 'dr-shell-v3.0.0';
const STATIC_ASSETS = [
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(STATIC_ASSETS).catch(function () {});
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) { return k !== CACHE_NAME; }).map(function (k) { return caches.delete(k); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isBypassedRequest(url) {
  if (url.origin !== self.location.origin) return true;
  var p = url.pathname.toLowerCase();
  if (p.indexOf('/api/') === 0) return true;
  if (p.indexOf('/cdn-cgi/') === 0) return true;
  if (p === '/status' || p === '/stats' || p === '/ping' || p === '/health' || p === '/logs') return true;
  if (p === '/webrtc.html' || p === '/ai.html') return true;
  return false;
}

function isStaticCacheable(url) {
  var p = url.pathname.toLowerCase();
  return /\.(css|png|jpg|jpeg|svg|webp|woff2?|webmanifest)$/.test(p);
}

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;
  var url;
  try {
    url = new URL(event.request.url);
  } catch (_e) {
    return;
  }

  // Strictly bypass APIs, Cloudflare Access, camera pages, and cross-origin calls
  if (isBypassedRequest(url)) return;

  // HTML navigations: always network-first (preserves CF Access SSO & fresh deploys)
  if (event.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname === '/') {
    event.respondWith(
      fetch(event.request).catch(function () {
        return caches.match(event.request).then(function (cached) {
          if (cached) return cached;
          return caches.match('/index.html').then(function (indexCached) {
            if (indexCached) return indexCached;
            return new Response(
              '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Digital Resolve — Offline</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0f17;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;padding:24px;text-align:center}.card{max-width:420px;padding:28px;border:1px solid rgba(56,189,248,.25);border-radius:14px;background:#111827}h1{margin:0 0 10px;font-size:1.25rem;color:#38bdf8}p{margin:0 0 18px;color:#94a3b8;line-height:1.5;font-size:.95rem}button{background:#38bdf8;color:#0b0f17;border:0;border-radius:8px;padding:10px 18px;font-weight:600;cursor:pointer}</style></head><body><div class="card"><h1>Digital Resolve — Offline</h1><p>Unable to reach digitalresolve.ca or load a cached copy of this page. Check your connection and retry.</p><button onclick="location.reload()">Retry</button></div></body></html>',
              {
                status: 503,
                statusText: 'Service Unavailable',
                headers: { 'Content-Type': 'text/html; charset=utf-8' }
              }
            );
          });
        });
      })
    );
    return;
  }

  // Static shell assets (CSS, icons, manifest): stale-while-revalidate
  if (isStaticCacheable(url)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(function (cache) {
        return cache.match(event.request).then(function (cached) {
          var netFetch = fetch(event.request).then(function (resp) {
            if (resp && resp.status === 200 && resp.type === 'basic') {
              cache.put(event.request, resp.clone());
            }
            return resp;
          }).catch(function () {
            return cached;
          });
          return cached || netFetch;
        });
      })
    );
  }
});
