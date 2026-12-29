importScripts('./survey-outbox-core.js?v=1');

const CACHE_NAME = 'sunwise-shell-v207';
const APP_FILES = ['./', './index.html', './landing.html', './landing.js?v=8', './shared/sample-project.js?v=1', './styles.css?v=144', './journal-public-photos.css?v=1', './payment-match.css?v=1', './startup.js?v=2', './dashboard-greeting.js', './shared/sizing.js?v=5', './shared/utils.js?v=2', './shared/today-queue.js?v=1', './sizing-core.js?v=4', './catalog-specs.js?v=4', './shared/catalog-validation.js?v=4', './quote-review.js?v=10', './action-feedback.css?v=1', './action-feedback.js?v=1', './app.js?v=163', './payment-match.js?v=2', './workspace-today.js?v=19', './workspace-portfolio.js?v=2', './account-settings.js?v=18', './catalog-restore.js', './supplier-reader.js?v=1', './shared/supplier-csv.js?v=1', './workspace-features.js?v=30', './survey-engineering.js?v=7', './survey-outbox-core.js?v=1', './survey-outbox.js?v=4', './peak-sun-hours.json', './manifest.webmanifest', './sunwise-icon.svg', './robots.txt'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener('sync', event => {
  if (event.tag !== 'sunwise-survey-outbox') return;
  event.waitUntil((async () => {
    const response = await fetch('/api/me', { cache: 'no-store', credentials: 'include' });
    if (!response.ok) throw new Error('Sign in before syncing offline surveys.');
    const data = await response.json();
    const installerId = data.installer?.id;
    if (!installerId) throw new Error('The signed-in installer account is unavailable.');
    await self.SunwiseSurveyOutboxCore.flush(installerId);
  })());
});

self.addEventListener('fetch', event => {
  const requestUrl = new URL(event.request.url);
  if (event.request.method !== 'GET' || requestUrl.origin !== self.location.origin || requestUrl.pathname.startsWith('/api/')) return;
  if (requestUrl.pathname === '/platform-metrics.html') {
    event.respondWith(fetch(event.request, { cache: 'no-store' }));
    return;
  }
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
