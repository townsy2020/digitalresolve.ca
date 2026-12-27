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
        return caches.match(event.request);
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
