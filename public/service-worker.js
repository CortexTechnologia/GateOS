const CACHE_NAME = 'gateos-v5';
const ASSETS_TO_CACHE = [
  '/login.html',
  '/style.css',
  '/app.js',
  '/manifest.json',
  '/images/gateos-logo.jpg'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // API calls always go to network
  if (url.pathname.startsWith('/auth') ||
      url.pathname.startsWith('/devices') ||
      url.pathname.startsWith('/condominio') ||
      url.pathname.startsWith('/financeiro') ||
      url.pathname.startsWith('/cortex-api') ||
      url.pathname.startsWith('/ota')) {
    return;
  }

  // Network-first for HTML/JS/CSS so updates propagate immediately
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
