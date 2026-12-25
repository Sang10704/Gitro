const ASSET_CACHE = 'bida3d-assets-v8';
const IMMUTABLE_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const ASSET_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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

function cacheAgeMs(response) {
  const stamped = Number(response.headers.get('x-sw-cached-at') || 0);
  if (Number.isFinite(stamped) && stamped > 0) return Date.now() - stamped;
  const dateHeader = Date.parse(response.headers.get('date') || '');
  if (Number.isFinite(dateHeader)) return Date.now() - dateHeader;
  return Infinity;
}

async function putWithStamp(cache, request, response) {
  try {
    const headers = new Headers(response.headers);
    headers.set('x-sw-cached-at', String(Date.now()));
    const stampedResponse = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
    await cache.put(request, stampedResponse);
  } catch {
    // Best-effort cache write; storage quota/private modes can reject.
  }
}

async function cacheFirst(request, ttlMs) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached && cacheAgeMs(cached) < ttlMs) return cached;

  const networkFetch = fetch(request)
    .then((fresh) => {
      if (fresh && fresh.ok) {
        void putWithStamp(cache, request, fresh.clone());
      }
      return fresh;
    })
    .catch((err) => {
      if (cached) return cached;
      throw err;
    });

  // Stale entries are still served immediately while the bounded background
  // refresh above updates the cache for the next navigation.
  return cached || networkFetch;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws' || url.pathname.startsWith('/ws/')) {
    return;
  }

  // 1. Content-hashed Vite JS/CSS chunks (/_immutable/*): versioned Cache-First.
  if (url.pathname.startsWith('/_immutable/')) {
    event.respondWith(cacheFirst(req, IMMUTABLE_TTL_MS));
    return;
  }

  // 2. Unhashed 3D models, textures & MP3 emotes (/assets/*): Cache-First with TTL.
  // Skip Range requests (HTML5 <audio> streaming/looping) so partial 206 responses never break caching or playback.
  if (req.headers.has('range')) return;

  if (url.pathname.startsWith('/assets/') && HEAVY_EXT.test(url.pathname)) {
    event.respondWith(cacheFirst(req, ASSET_TTL_MS));
  }
});
