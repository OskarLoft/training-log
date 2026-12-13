const prefix = "training-log-web-";
const cacheName = prefix + "v1";
const home = new URL("/", self.location.origin).href;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const response = await fetch(home, { cache: "reload" });
    if (!response.ok) throw new Error("Training Log could not be cached.");
    const html = await response.clone().text();
    const assets = [...html.matchAll(/(?:src|href)="(\/_expo\/[^"]+)"/g)].map(([, path]) => path);
    if (!assets.length) throw new Error("Training Log is missing its web bundle.");
    await cache.addAll(assets);
    await cache.put(home, response);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      try {
        const response = await fetch(request);
        if (!response.ok) return await cache.match(home) ?? response;
        const html = await response.clone().text();
        const scripts = [...html.matchAll(/src="(\/_expo\/[^"]+)"/g)].map(([, path]) => path);
        if (scripts.length) {
          try {
            const missing = [];
            for (const path of scripts) if (!(await cache.match(path))) missing.push(path);
            if (missing.length) await cache.addAll(missing);
            await cache.put(home, response.clone());
          } catch {
            // Retain the last complete offline version if an update is interrupted.
          }
        }
        return response;
      } catch {
        return await cache.match(home) ?? Response.error();
      }
    })());
  } else if (url.pathname.startsWith("/_expo/") || url.pathname.startsWith("/assets/")) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      const stored = await cache.match(request);
      if (stored) return stored;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })());
  }
});
