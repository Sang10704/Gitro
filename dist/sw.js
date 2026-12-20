const ASSET_CACHE = 'bida3d-assets-v3';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== ASSET_CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

const HEAVY_EXT = /\.(dae|obj|mtl|glb|gltf|fbx|png|jpg|jpeg|webp|mp3)$/i;

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws' || url.pathname.startsWith('/ws/')) {
    return;
  }

  // 1. Content-hashed Vite JS/CSS chunks (/_immutable/*): safe Cache-First
  if (url.pathname.startsWith('/_immutable/')) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          cache.put(req, fresh.clone()).catch(() => {});
        }
        return fresh;
      })
    );
    return;
  }

  // 2. Unhashed 3D models, textures & MP3 emotes (/assets/*): Stale-While-Revalidate
  // Skip Range requests (HTML5 <audio> streaming/looping) so partial 206 responses never break caching or playback.
  if (req.headers.has('range')) return;

  if (url.pathname.startsWith('/assets/') && HEAVY_EXT.test(url.pathname)) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const networkFetch = fetch(req)
          .then((fresh) => {
            if (fresh && fresh.status === 200) {
              cache.put(req, fresh.clone()).catch(() => {});
            }
            return fresh;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});
