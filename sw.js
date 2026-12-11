// Network first, cache fallback: always the latest version when online, still opens offline.
// GitHub Pages lets browsers reuse files for 10 minutes (max-age=600). Right after a deploy that mixed
// a new index.html with an old engine.js and style.css, which broke the page. So every fetch here
// checks the server ("no-cache"): unchanged files come back as a cheap 304.
const CACHE = "jbg-roulette-v2";
const FILES = [
  "./",
  "index.html",
  "manifest.json",
  "assets/style.css",
  "assets/engine.js",
  "assets/favicon.ico",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // The URL, not the request: a navigation request can't take the cache option.
    fetch(e.request.url, { cache: "no-cache" })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(e.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
