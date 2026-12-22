/*
 * Douala Diorama Maps — Service Worker (Évolution 15)
 *
 * Stratégies par type de requête :
 *  - navigations        : network-first, fallback app-shell ('/')
 *  - assets hashés      : cache-first (immuables)
 *  - data JSON (IR 3 Mo): stale-while-revalidate (quartier dispo hors-ligne)
 *  - /api/*             : jamais mis en cache (données personnelles)
 *  - Google Fonts       : cache-first 24 h
 */

const VERSION = 'ddm-v2';
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;
const DATA_CACHE = `${VERSION}-data`;
const FONT_CACHE = `${VERSION}-fonts`;

const SHELL_URLS = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  // Purge des caches des versions précédentes.
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => !k.startsWith(VERSION))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isHashedAsset(url) {
  // Vite émet /assets/<nom>-<hash>.<ext>
  return (
    url.pathname.startsWith('/assets/') &&
    /\-[A-Za-z0-9_-]{8,}\.(js|css|woff2?|png|svg|jpg)$/.test(url.pathname)
  );
}

function isDataJson(url) {
  return url.pathname.endsWith('.json') && url.pathname.includes('douala');
}

function isFont(url) {
  return url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
}

async function networkFirstNavigation(event) {
  try {
    const fresh = await fetch(event.request);
    return fresh;
  } catch (err) {
    const cache = await caches.open(SHELL_CACHE);
    const cached = (await cache.match('/')) || (await caches.match('/'));
    return (
      cached ||
      new Response('<h1>Hors-ligne</h1><p>Douala Diorama Maps se recharge dès le retour du réseau.</p>', {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
        status: 200,
      })
    );
  }
}

async function cacheFirst(event, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(event.request);
  if (cached) return cached;
  const fresh = await fetch(event.request);
  if (fresh.ok) cache.put(event.request, fresh.clone());
  return fresh;
}

async function staleWhileRevalidate(event, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(event.request);
  const network = fetch(event.request)
    .then((res) => {
      if (res.ok) cache.put(event.request, res.clone());
      return res;
    })
    .catch(() => null);
  return cached || (await network) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Jamais de cache pour l'API (sessions, données personnelles).
  if (url.pathname.startsWith('/api/')) return;

  // Navigations : network-first.
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(event));
    return;
  }

  // Google Fonts : cache-first.
  if (isFont(url)) {
    event.respondWith(cacheFirst(event, FONT_CACHE));
    return;
  }

  // Assets hashés : cache-first (immuables).
  if (isHashedAsset(url)) {
    event.respondWith(cacheFirst(event, ASSET_CACHE));
    return;
  }

  // Data JSON (IR v2, overlay) : stale-while-revalidate.
  if (isDataJson(url) || (url.pathname.startsWith('/assets/') && url.pathname.endsWith('.js'))) {
    // Les chunks JS des données sont hashés mais volumineux : SWR aussi,
    // le quartier reste consultable hors-ligne et se rafraîchit en fond.
    event.respondWith(staleWhileRevalidate(event, DATA_CACHE));
    return;
  }
});

/*
 * Amélioration 4 — Background Sync : au retour du réseau (y compris si
 * l'onglet était en sommeil), on réveille les clients pour rejouer la
 * file d'actions IndexedDB (avis, favoris). Le rejeu lui-même vit dans
 * la page (src/services/offlineQueue.ts) pour réutiliser la session et
 * les gestionnaires de conflits.
 */
self.addEventListener('sync', (event) => {
  if (event.tag === 'ddm-flush-queue') {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: 'DDM_FLUSH_QUEUE' });
        }
      })
    );
  }
});
