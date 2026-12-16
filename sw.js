// Offline support. Bump VERSION on every deploy.
const VERSION = 'v3-2026-12-16a';
const APP = `app-${VERSION}`;
const TILES = 'tiles-osm-v1';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/i18n.js', 'js/speech.js', 'js/geo.js', 'js/route.js',
  'data/content.js', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/fonts/NotoSansTelugu-400.woff2', 'vendor/fonts/NotoSansTelugu-700.woff2',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => (k.startsWith('app-') && k !== APP) || k === 'tiles-v1').map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trimTiles(max = 1500) {
  const c = await caches.open(TILES);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Map tiles: cache-first (works offline near the hill).
  if (url.hostname === 'tile.openstreetmap.org') {
    e.respondWith(
      caches.open(TILES).then(async c => {
        const hit = await c.match(req.url);
        if (hit) return hit;
        try {
          const res = await fetch(req);
          if (res.ok) { c.put(req.url, res.clone()); trimTiles(); }
          return res;
        } catch (err) {
          return new Response('', { status: 504 });
        }
      })
    );
    return;
  }

  // Own files: stale-while-revalidate, so fixes arrive on the next open.
  if (url.origin === self.location.origin) {
    e.respondWith(
      caches.open(APP).then(async c => {
        const hit = await c.match(req, { ignoreSearch: true });
        const net = fetch(req).then(res => {
          if (res.ok) c.put(req, res.clone());
          return res;
        }).catch(() => hit);
        return hit || net;
      })
    );
  }
});
