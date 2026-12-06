/**
 * Glimium — Service Worker (Offline-First + WebPush + intercepteur P2P)
 * @see docs/MASTER-BLUEPRINT.md §1
 */
const CACHE = 'glimium-shell-v0.1.34';
const P2P = 'agarta-p2p-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('glimium-shell-') && k !== CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.startsWith('/p2p/')) {
    event.respondWith(p2pFetch(req, url.pathname.slice(5)));
    return;
  }
  if (req.destination === 'image' || req.destination === 'document' || req.mode === 'navigate') {
    event.respondWith(cacheFirst(req));
  }
});

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const net = await fetch(req);
    if (net.ok) await cache.put(req, net.clone());
    return net;
  } catch {
    // Jamais une page vide : un 504 sans corps fait croire que le site est mort.
    return (
      hit ||
      new Response(
        '<!doctype html><meta charset=utf-8><title>Glimium</title><body style="margin:0;min-height:100dvh;display:grid;place-items:center;background:#0b1016;color:#eaf2f7;font:16px/1.4 system-ui">Glimium — hors ligne. Réessaie.</body>',
        { status: 504, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      )
    );
  }
}

async function p2pFetch(req, hash) {
  const cache = await caches.open(P2P);
  const hit = await cache.match(req);
  if (hit) return hit;
  const clients = await self.clients.matchAll({ type: 'window' });
  for (const c of clients) c.postMessage({ type: 'p2p-need', hash });
  try {
    const net = await fetch(req);
    if (net.ok) await cache.put(req, net.clone());
    return net;
  } catch {
    return new Response('', { status: 504, statusText: 'essaim' });
  }
}
