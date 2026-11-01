const CACHE = "amperaa-v3";
self.addEventListener("install", (e) => { self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(self.clients.claim()); });
// Network-first for pages and API; cache static assets for offline-friendly repeat visits.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/media/file/")) return;
  const isAsset = /\.(js|css|woff2?|png|webp|jpg|svg)$/.test(url.pathname) || url.pathname.startsWith("/api/media/file/");
  if (isAsset) {
    e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(req)) || fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; })));
  } else if (req.mode === "navigate") {
    e.respondWith(fetch(req).catch(() => caches.match("/")));
  }
});
