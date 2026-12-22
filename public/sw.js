// Offline shell: pages are network-first (always fresh when online), built assets cache-first
// (their names contain a content hash). Supabase and other cross-origin requests are never cached.
// ponytail: hashed assets from older deploys stay in the cache; prune by the shell's asset list if it ever grows large.
const CACHE = 'la-v2';

// A first visit loads the JS and CSS before a worker controls the tab.
// Cache that shell at install too, so the very next launch can be offline.
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch('./', { cache: 'reload' });
    if (!page.ok) throw Error('Could not cache the application');
    const html = await page.clone().text();
    const assets = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+\.(?:js|css))"/g)].map(m => m[1]);
    await cache.addAll(assets);
    await cache.put('./', page);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => /^la-v\d+$/.test(k) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('./', copy)); }
        return res;
      }).catch(() => caches.match('./')),
    );
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })),
  );
});
