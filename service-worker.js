const SHELL_CACHE_NAME = "elp-pwa-shell-v25";
// Bump this only when the dictionary assets themselves change.
const DATA_CACHE_NAME = "elp-pwa-data-v1";
const LEGACY_CACHE_PREFIX = "elp-pwa-v";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./pwa.js",
  "./manifest.webmanifest",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png"
];

function isDataRequest(request) {
  const url = new URL(request.url);
  return url.origin === self.location.origin && url.pathname.includes("/data/");
}

async function migrateLegacyDataCache(cacheName, dataCache) {
  const legacyCache = await caches.open(cacheName);
  const requests = await legacyCache.keys();
  for (const request of requests) {
    if (!isDataRequest(request)) {
      await legacyCache.delete(request);
      continue;
    }
    try {
      if (!(await dataCache.match(request))) {
        const response = await legacyCache.match(request);
        if (response) await dataCache.put(request, response.clone());
      }
      await legacyCache.delete(request);
    } catch {
      // Keep any item that could not be moved so it remains available offline.
    }
  }
  return (await legacyCache.keys()).some(isDataRequest);
}

self.addEventListener("install", event => {
  event.waitUntil(caches.open(SHELL_CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const initialKeys = await caches.keys();
    const legacyKeys = initialKeys.filter(key => key.startsWith(LEGACY_CACHE_PREFIX));
    const dataCache = await caches.open(DATA_CACHE_NAME);
    const legacyKeysToKeep = new Set();
    for (const key of legacyKeys) {
      try {
        if (await migrateLegacyDataCache(key, dataCache)) legacyKeysToKeep.add(key);
      } catch {
        legacyKeysToKeep.add(key);
      }
    }
    const obsoleteKeys = (await caches.keys()).filter(key => {
      const isAppCache = key.startsWith("elp-pwa-v") || key.startsWith("elp-pwa-shell-v") || key.startsWith("elp-pwa-data-v");
      return isAppCache && key !== SHELL_CACHE_NAME && key !== DATA_CACHE_NAME && !legacyKeysToKeep.has(key);
    });
    await Promise.all(obsoleteKeys.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;

  if (isDataRequest(event.request)) {
    event.respondWith((async () => {
      const dataCache = await caches.open(DATA_CACHE_NAME);
      const cached = await dataCache.match(event.request);
      if (cached) return cached;
      const legacyCacheResponse = await caches.match(event.request);
      if (legacyCacheResponse) return legacyCacheResponse;
      try {
        const response = await fetch(event.request);
        if (response.ok) await dataCache.put(event.request, response.clone());
        return response;
      } catch {
        return new Response("Offline", { status: 503, statusText: "Offline" });
      }
    })());
    return;
  }

  event.respondWith(fetch(event.request).then(response => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(SHELL_CACHE_NAME).then(cache => cache.put(event.request, copy));
    }
    return response;
  }).catch(async () => {
    const cached = await caches.match(event.request);
    if (cached) return cached;
    if (event.request.mode === "navigate") return caches.match("./index.html");
    return new Response("Offline", { status: 503, statusText: "Offline" });
  }));
});
