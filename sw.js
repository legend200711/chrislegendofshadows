/* Service worker — Chris Legend of Shadows
 * - HTML, JS, CSS:   network-first (always fresh after a deploy), cached copy when offline
 * - Images, fonts:   cache-first with background refresh
 * - Cross-origin APIs (Firebase, R2 audio, worker, embeds): never intercepted — audio range
 *   requests and realtime connections go straight to the network.
 * Bump VERSION on each deploy that changes the precache list. */
const VERSION = "legends-v9";
const PRECACHE = [
  "./", "index.html", "about.html", "music.html", "music-player.html", "gallery.html", "chat.html",
  "profile.html", "login.html", "404.html", "manifest.json",
  "assets/css/site.css",
  "assets/js/app.js", "assets/js/util.js", "assets/js/fx.js", "assets/js/config.js",
  "assets/js/firebase.js", "assets/js/auth.js", "assets/js/library.js", "assets/js/userlib.js",
  "assets/js/player.js", "assets/js/tracks-ui.js", "assets/js/comments.js", "assets/js/media.js",
  "assets/js/pages/home.js", "assets/js/pages/about.js", "assets/js/pages/music.js", "assets/js/pages/player.js",
  "assets/js/pages/gallery.js", "assets/js/pages/chat.js", "assets/js/pages/profile.js", "assets/js/pages/login.js",
  "assets/img/wolf-600.webp", "assets/icons/icon-192.png", "assets/icons/icon-32.png",
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(VERSION).then(c => c.addAll(PRECACHE)).catch(err => console.warn("precache", err)));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

/* The page asks the waiting worker to activate when the visitor clicks "Update". */
self.addEventListener("message", e => { if (e.data === "skipWaiting") self.skipWaiting(); });

const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !FONT_HOSTS.includes(url.hostname)) return; // Firebase, R2, worker, embeds, tawk
  if (req.headers.has("range")) return; // media range requests
  if (sameOrigin && url.pathname.endsWith("/sw.js")) return;

  const isDoc = req.mode === "navigate" || req.destination === "document";
  // pages fetched by the in-page router ("/", "about.html", "founde/") count as code too
  const isCode = sameOrigin && (/\.(js|css|json|html)$/.test(url.pathname) || url.pathname.endsWith("/"));

  if (isDoc || isCode) {
    event.respondWith((async () => {
      try {
        // "no-cache" = always check with the server (cheap 304 when unchanged), so a deploy is picked up
        // at once instead of reusing a browser-cached copy for up to 10 minutes (GitHub Pages max-age).
        let res;
        if (req.mode === "navigate") {
          res = await fetch(req.url, { cache: "no-cache", credentials: "same-origin" });
          if (res.redirected) return Response.redirect(res.url, 302); // e.g. /founde → /founde/
        } else res = await fetch(new Request(req, { cache: "no-cache" }));
        if (res.ok && res.type === "basic") { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
        return res;
      } catch {
        const cached = await caches.match(req, { ignoreSearch: isDoc });
        if (cached) return cached;
        if (isDoc) return (await caches.match("index.html")) || Response.error();
        return Response.error();
      }
    })());
    return;
  }

  // images / fonts: cache-first, refresh in background
  event.respondWith((async () => {
    const cached = await caches.match(req);
    const network = fetch(req).then(res => {
      if (res.ok && (res.type === "basic" || res.type === "cors")) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => null);
    return cached || (await network) || Response.error();
  })());
});
