// Only same-origin GETs are touched, so API, booking and pricing calls always go to the network.
const VERSION = 'cato-v3';
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;
const MAX_PAGES = 30;

const OFFLINE_HTML =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Offline · CatoDrive</title>' +
  '<style>html{background:#12100e;color:#f4f1ea;font-family:system-ui,sans-serif;height:100%}' +
  'body{height:100%;margin:0;display:grid;place-items:center;text-align:center;padding:24px}' +
  '.b{max-width:22rem}h1{font-size:1.4rem;margin:.5rem 0}p{opacity:.7;line-height:1.5}' +
  'button{margin-top:1.25rem;background:#1f8f8a;color:#fff;border:0;border-radius:12px;padding:12px 22px;font-weight:700;font-size:1rem}</style>' +
  '<div class="b"><h1>You’re offline</h1><p>CatoDrive needs a connection to show live cars and prices. ' +
  'Check your network and try again.</p><button onclick="location.reload()">Retry</button></div>';

function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/logos/') ||
    url.pathname.startsWith('/sections/') ||
    url.pathname.startsWith('/newsections/') ||
    url.pathname.startsWith('/categories/') ||
    /\.(?:js|css|woff2?|png|jpg|jpeg|webp|avif|svg|ico)$/.test(url.pathname)
  );
}

// Saving a copy is best effort: a full or broken cache must never cost the guest the page.
async function rememberPage(request, response) {
  try {
    const cache = await caches.open(PAGE_CACHE);
    await cache.put(request, response);
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_PAGES)).map((k) => cache.delete(k)));
  } catch {}
}

async function fromCache(request) {
  try {
    return await caches.match(request);
  } catch {
    return undefined;
  }
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        let fresh;
        try {
          fresh = await fetch(request);
        } catch {
          // One retry before calling it offline: a single dropped request is not an outage.
          try {
            fresh = await fetch(request);
          } catch {
            return (
              (await fromCache(request)) ||
              new Response(OFFLINE_HTML, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
            );
          }
        }
        if (fresh.ok && fresh.type === 'basic') event.waitUntil(rememberPage(request, fresh.clone()));
        return fresh;
      })(),
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      (async () => {
        const cached = await fromCache(request);
        const network = fetch(request)
          .then((res) => {
            // Clone before returning: the browser starts reading the body straight away.
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(STATIC_CACHE).then((c) => c.put(request, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() => cached || Response.error());
        return cached || network;
      })(),
    );
  }
});
