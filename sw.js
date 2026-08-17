// Service Worker – VoltHacking PWA
const CACHE_NAME = 'volthacking-v1';
const ASSETS = ['./', './index.html', './styles.css', './app.js', './ble-driver.js', './protocol.js', './manifest.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_NAME).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
  ));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  // Network-first for BLE API calls, cache-first for static assets
  e.respondWith(
    fetch(e.request).catch(() => caches.match(e.request))
  );
});
