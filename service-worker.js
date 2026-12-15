const SHELL_CACHE_NAME = "elp-pwa-shell-v65";
// Bump when the application shell or worker behavior changes.
const DATA_CACHE_NAME = "elp-pwa-data-v1";
const LEGACY_CACHE_PREFIX = "elp-pwa-v";
const APP_SHELL = [
  "./",
  "./index.html",
  "./star-map.html",
  "./three-preview.html",
  "./src/three-preview.mjs",
  "./vendor/three/three.module.js",
  "./vendor/three/three.core.js",
  "./vendor/three/addons/controls/OrbitControls.js",
  "./styles/star-network.css",
  "./src/star-network.mjs",
  "./src/star-universe.mjs",
  "./src/star-universe-layout.mjs",
  "./src/star-network-layout.mjs",
  "./src/star-vocabulary.mjs",
  "./styles/styles.css",
  "./src/app.js",
  "./src/star-map.mjs",
  "./src/star-map-store.mjs",
  "./src/star-link-ui.mjs",
  "./src/search.mjs",
  "./src/data-worker.mjs",
  "./src/data-client.mjs",
  "./src/learning-store.mjs",
  "./src/private-words.mjs",
  "./src/private-library-ui.mjs",
  "./src/timeline-ui.mjs",
  "./src/datetime-dialog.mjs",
  "./src/spelling-ui.mjs",
  "./src/backup-ui.mjs",
  "./src/vocabulary.mjs",
  "./src/learning-records.mjs",
  "./src/learning-queue.mjs",
  "./src/backup-merge.mjs",
  "./src/backup-format.mjs",
  "./src/star-map-merge.mjs",
  "./src/private-word-merge.mjs",
  "./src/backup-merge-ui.mjs",
  "./src/unified-restore.mjs",
  "./src/spelling.mjs",
  "./src/srs.mjs",
  "./src/speech.mjs",
  "./src/star-card-links.mjs",
  "./src/learning-session.mjs",
  "./src/pwa.js",
  "./manifest.webmanifest",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png"
];

function isDataRequest(request) {
  const url = new URL(request.url);
  return url.origin === self.location.origin && url.pathname.includes("/data/");
}

function isShellRequest(request) {
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (request.mode === "navigate") return true;
  return APP_SHELL.some(file => new URL(file, self.location.href).pathname === url.pathname);
}

function navigationResponse(response) {
  // A redirected cached response cannot be returned directly for navigation.
  return response.redirected ? new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers }) : response;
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
    // Claim clients before moving old data caches so a cache migration cannot
    // hold the first page on the previous worker.
    await self.clients.claim();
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

  if (isShellRequest(event.request)) {
    const shellCachePromise = caches.open(SHELL_CACHE_NAME);
    const refreshPromise = fetch(event.request).then(async response => {
      if (response.ok) await (await shellCachePromise).put(event.request, response.clone());
      return response;
    });
    event.waitUntil(refreshPromise.catch(() => {}));
    event.respondWith((async () => {
      const shellCache = await shellCachePromise;
      const cached = await shellCache.match(event.request);
      if (cached) return event.request.mode === "navigate" ? navigationResponse(cached) : cached;
      if (event.request.mode === "navigate") {
        const path = new URL(event.request.url).pathname;
        const page = ["./star-map.html", "./three-preview.html"].find(file => {
          const pathname = new URL(file, self.location.href).pathname;
          return path === pathname || path === pathname.replace(/\.html$/, "");
        }) || "./index.html";
        const navigation = await shellCache.match(page);
        if (navigation) return navigationResponse(navigation);
      }
      try {
        const response = await refreshPromise;
        return event.request.mode === "navigate" ? navigationResponse(response) : response;
      } catch { return new Response("Offline resource unavailable", { status: 503, statusText: "Offline" }); }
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
