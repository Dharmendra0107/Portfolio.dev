/* ==========================================================================
   DK Portfolio Service Worker
   Production caching with safe updates, offline fallback, and strict auth/API exclusions
   ========================================================================== */

const CACHE_VERSION = 'dk-portfolio-v1.0.0';
const CORE_CACHE = `${CACHE_VERSION}-core`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const CORE_ASSETS = [
  './',
  './index.html',
  './project.html',
  './showcase.html',
  './offline.html',
  './manifest.webmanifest',
  './pwa-install.js',
  './images/dklogo.png',
  './images/icons/icon-192.png',
  './images/icons/icon-512.png',
  './images/icons/apple-touch-icon.png'
];

// Never cache private, auth, admin, payment, analytics, or mutating traffic
const SENSITIVE_PATH_RE = /\/(admin|login|signin|logout|auth|oauth|callback|account|checkout|payment|billing|webhook|api)\b/i;
const SENSITIVE_QUERY_RE = /(?:^|[?&])(token|code|state|session|auth|key|signature|secret)=/i;
const BYPASS_ORIGINS = [
  'www.googletagmanager.com',
  'www.google-analytics.com',
  'analytics.google.com',
  'api.github.com',
  'api.emailjs.com'
];

const STATIC_CDN_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
]);

function shouldBypass(request, url) {
  if (request.method !== 'GET') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (request.headers.has('range') || request.headers.has('authorization')) return true;
  if (BYPASS_ORIGINS.indexOf(url.hostname) !== -1) return true;
  if (SENSITIVE_PATH_RE.test(url.pathname) || SENSITIVE_QUERY_RE.test(url.search)) return true;
  return false;
}

function isCacheableSameOrigin(response) {
  if (!response || !response.ok || response.status !== 200) return false;
  if (response.type !== 'basic') return false;
  if (response.headers.has('set-cookie')) return false;
  var cc = (response.headers.get('cache-control') || '').toLowerCase();
  if (cc.indexOf('no-store') !== -1 || cc.indexOf('private') !== -1) return false;
  return true;
}

function isCacheableCdnResponse(response) {
  if (!response) return false;
  if (response.type === 'opaque') return true;
  return response.ok && response.status === 200 && response.type === 'cors';
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CORE_CACHE).then(function (cache) {
      return Promise.all(
        CORE_ASSETS.map(function (asset) {
          return cache.add(new Request(asset, { cache: 'reload' })).catch(function () {
            // Skip failed optional asset without aborting install
          });
        })
      );
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key !== CORE_CACHE && key !== RUNTIME_CACHE) {
            return caches.delete(key);
          }
          return undefined;
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  var url = new URL(request.url);

  if (shouldBypass(request, url)) return;

  var isNavigation = request.mode === 'navigate' ||
    (request.headers.get('accept') || '').indexOf('text/html') !== -1;

  // 1. HTML navigations (same-origin): Network-first with cached fallback -> offline.html
  if (isNavigation && url.origin === self.location.origin) {
    event.respondWith(
      fetch(request).then(function (networkRes) {
        if (isCacheableSameOrigin(networkRes)) {
          var copy = networkRes.clone();
          caches.open(CORE_CACHE).then(function (cache) {
            cache.put(request, copy);
          });
        }
        return networkRes;
      }).catch(function () {
        return caches.match(request, { ignoreSearch: true }).then(function (cached) {
          return cached || caches.match('./offline.html') || Response.error();
        });
      })
    );
    return;
  }

  // 2. Same-origin static assets (CSS, JS, manifest, icons, images) — Stale-While-Revalidate
  if (url.origin === self.location.origin) {
    if (/\.(mp3|mp4|webm|pdf|vcf)$/i.test(url.pathname)) return;
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(function (cache) {
        return caches.match(request).then(function (cached) {
          var netFetch = fetch(request).then(function (networkRes) {
            if (isCacheableSameOrigin(networkRes)) {
              cache.put(request, networkRes.clone());
            }
            return networkRes;
          }).catch(function () {
            return cached || Response.error();
          });
          return cached || netFetch;
        });
      })
    );
    return;
  }

  // 3. Whitelisted static CDN libraries & fonts — Cache-first with background refresh
  if (STATIC_CDN_HOSTS.has(url.hostname)) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(function (cache) {
        return caches.match(request).then(function (cached) {
          var netFetch = fetch(request).then(function (networkRes) {
            if (isCacheableCdnResponse(networkRes)) {
              cache.put(request, networkRes.clone());
            }
            return networkRes;
          }).catch(function () {
            return cached || Response.error();
          });
          return cached || netFetch;
        });
      })
    );
  }
});
