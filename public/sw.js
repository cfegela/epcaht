/* App-shell cache so the crawl keeps working in World Showcase dead zones.
   Network-first for the shell (updates land immediately when online), cache fallback when offline.
   /api/* is never cached here except photos, which are immutable. */
const SHELL = "epcaht-shell-v4", PHOTOS = "epcaht-photos-v1";
const ASSETS = ["/", "/index.html", "/app.css", "/dom.js", "/crawl.js", "/map.js", "/photo.js", "/recap.js", "/share.js", "/setup.js",
  "/data/venues.json", "/vendor/qrcode.js", "/logo-400.jpg", "/favicon-192.png", "/manifest.webmanifest"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== PHOTOS).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;

  if (url.pathname.startsWith("/api/photos/")) {
    e.respondWith(caches.open(PHOTOS).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (url.pathname.startsWith("/api/")) return;

  // SPA routes (/new, /c/CODE) all resolve to the same index.html.
  const isPage = req.mode === "navigate";
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) caches.open(SHELL).then((c) => c.put(isPage ? "/index.html" : req, res.clone()));
    return res;
  }).catch(async () => (await caches.match(isPage ? "/index.html" : req)) || Response.error()));
});
