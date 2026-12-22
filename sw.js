// Hanya menyimpan tampilan. Data email tidak pernah disimpan di cache.
const FILES = ["/", "/style.css", "/app.js", "/config.js", "/icon-192.png", "/icon-512.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open("kirana-v1").then((c) => c.addAll(FILES))));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.origin === location.origin && e.request.method === "GET") e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
