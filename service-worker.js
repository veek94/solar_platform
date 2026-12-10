const CACHE_NAME = 'sunwise-shell-v119';
const APP_FILES = ['./', './index.html', './landing.html', './landing.js', './styles.css?v=110', './startup.js', './dashboard-greeting.js', './shared/sizing.js?v=1', './sizing-core.js?v=4', './catalog-specs.js?v=1', './quote-review.js?v=1', './app.js?v=110', './account-settings.js?v=8', './catalog-restore.js', './workspace-features.js?v=8', './survey-engineering.js?v=2', './agent-survey-review.js?v=2', './peak-sun-hours.json', './manifest.webmanifest', './sunwise-icon.svg', './robots.txt'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const requestUrl = new URL(event.request.url);
  if (event.request.method !== 'GET' || requestUrl.origin !== self.location.origin || requestUrl.pathname.startsWith('/api/')) return;
  if (requestUrl.pathname.startsWith('/customer/')) {
    event.respondWith(fetch(event.request));
    return;
  }
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).then(response => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
      return response;
    }).catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html'))));
    return;
  }
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
    if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(event.request, response.clone()));
    return response;
  })));
});
