/*
 * AlphaPowerZone service worker: lets the site install as an app and load faster on repeat visits.
 *
 * - Pages: always from the network (so prices, stock and new releases are never stale);
 *   if the phone is offline, show /offline.html.
 * - /assets/* (built JS/CSS, file names change on every release): cached after first use.
 * - Product photos (Cloudinary) and /images, /icons: served from cache, refreshed in the background.
 * - API calls, payments and anything that is not a GET are never touched.
 *
 * Emergency off switch: replace this file with one that only calls self.registration.unregister().
 */
const VERSION = 'apz-v1';
const SHELL = `${VERSION}-shell`;
const ASSETS = `${VERSION}-assets`;
const IMAGES = `${VERSION}-images`;
const MAX_ASSETS = 80;
const MAX_IMAGES = 150;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((c) => c.addAll(['/offline.html', '/images/apz_logo_sm.png', '/icons/icon-192.png'])).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const trim = async (name, max) => {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
};

const cacheFirst = async (request, name, max) => {
  const cache = await caches.open(name);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) {
    cache.put(request, res.clone());
    trim(name, max);
  }
  return res;
};

const staleWhileRevalidate = async (event, name, max) => {
  const cache = await caches.open(name);
  const hit = await cache.match(event.request);
  const refresh = fetch(event.request)
    .then((res) => {
      // Opaque (no-CORS) image responses are fine to cache for <img> use.
      if (res.ok || res.type === 'opaque') {
        cache.put(event.request, res.clone());
        trim(name, max);
      }
      return res;
    })
    .catch(() => hit);
  if (hit) {
    event.waitUntil(refresh);
    return hit;
  }
  return refresh;
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
    return;
  }

  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith('/api/')) return;
    if (url.pathname.startsWith('/assets/')) {
      event.respondWith(cacheFirst(request, ASSETS, MAX_ASSETS));
      return;
    }
    if (url.pathname.startsWith('/images/') || url.pathname.startsWith('/icons/')) {
      event.respondWith(staleWhileRevalidate(event, IMAGES, MAX_IMAGES));
    }
    return;
  }

  if (url.hostname === 'res.cloudinary.com' && request.destination === 'image') {
    event.respondWith(staleWhileRevalidate(event, IMAGES, MAX_IMAGES));
  }
});
