
const CACHE_NAME = 'easyenglish-v24';
const APP_BASE = new URL(".", self.location.href);
const STATIC_ASSETS = [
  "",
  "index.html",
  "manifest.json",
  "icons/icon-72x72.png",
  "icons/icon-192x192.png",
  "icons/icon-512x512.png",
  "icons/maskable-icon-512x512.png",
  "screenshots/mobile-home.png",
  "screenshots/desktop-home.png",
  "privacy-shield.js",
  "privacy-shield.css",
  "handwriting-lab.html",
  "handwriting-lab.css",
  "handwriting-lab.js",
  "handwriting-lab-worker.js",
  "handwriting-lab-preprocess.js"
].map(path => new URL(path, APP_BASE).toString());

// 1. Install - Immediate Control
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('[Service Worker] Establishing Ultra Cache');
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

// 2. Activate - Cache Purge
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) return caches.delete(key);
        })
      );
    })
  );
  self.clients.claim();
});

// 3. Fetch - High-Performance Strategy
// --- ENHANCED FETCH STRATEGY ---
self.addEventListener('fetch', (event) => {
  // Cache only same-origin page assets, never API or third-party responses.
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin || requestUrl.pathname.startsWith(new URL("api/", APP_BASE).pathname)) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);

      try {
        // 1. Try to get a fresh version from the network
        const networkResponse = await fetch(event.request);
        
        // 2. If it's a successful response, save a copy in the cache for next time
        if (networkResponse.status === 200 && networkResponse.type !== 'opaque') {
          try {
            await cache.put(event.request, networkResponse.clone());
          } catch (cacheError) {
            console.warn('[Service Worker] Could not update cache:', cacheError);
          }
        }

        return networkResponse;
      } catch (error) {
        // 3. NETWORK FAILED: Try to serve from cache
        const cachedResponse = await cache.match(event.request);
        if (cachedResponse) return cachedResponse;

        // 4. OFFLINE FALLBACK: If both fail and user is navigating, show the app
        if (event.request.mode === 'navigate') {
          const fallback = await cache.match(new URL('index.html', APP_BASE).toString());
          if (fallback) return fallback;
          return new Response('EasyEnglish is not available offline yet. Connect to the internet and reload once.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
          });
        }
      }
    })()
  );
});
// 5. Push Notification Listener
self.addEventListener('push', (event) => {
  const data = event.data ? event.data.text() : 'New translation ready!';
  event.waitUntil(
    self.registration.showNotification('EasyEnglish AI', {
      body: data,
      icon: new URL('icons/icon-192x192.png', APP_BASE).toString(),
      badge: new URL('icons/icon-72x72.png', APP_BASE).toString()
    })
  );
});

// Open or focus EasyEnglish when the user selects a notification.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const appWindow = windows.find(client => client.url.startsWith(APP_BASE.origin + APP_BASE.pathname));
    if (appWindow) return appWindow.focus();
    return self.clients.openWindow(new URL('index.html', APP_BASE).toString());
  })());
});
