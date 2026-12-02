const SHELL_CACHE = "tenvik-shell-v1";
const STATIC_CACHE = "tenvik-static-v1";
const MAX_STATIC_ASSETS = 80;

async function trimStaticCache(cache) {
  const requests = await cache.keys();
  const overflow = requests.length - MAX_STATIC_ASSETS;
  if (overflow > 0) {
    // Cache.keys() preserves insertion order; evict the oldest build assets
    // first so the cache remains bounded on long-lived devices.
    await Promise.all(requests.slice(0, overflow).map((request) => cache.delete(request)));
  }
}

const SHELL_ASSETS = [
  "/offline.html",
  "/offline.js",
  "/site.webmanifest",
  "/favicon.ico",
  "/apple-touch-icon.png",
  "/android-chrome-192x192.png",
  "/android-chrome-512x512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith("tenvik-") && ![SHELL_CACHE, STATIC_CACHE].includes(key))
          .map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept API or authentication routes. In particular, do not
  // persist subscriber or operator data on shared devices.
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/auth/")
  ) {
    return;
  }

  // Serve only the explicit, public app-shell allowlist from its precache.
  // These files contain no tenant, subscriber, or operator data.
  if (SHELL_ASSETS.includes(url.pathname)) {
    event.respondWith((async () => {
      try {
        const cache = await caches.open(SHELL_CACHE);
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
      } catch {
        // A cache failure must not prevent an online request from succeeding.
      }
      return fetch(request);
    })());
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        try {
          const cache = await caches.open(SHELL_CACHE);
          const offline = await cache.match("/offline.html");
          if (offline) return offline;
        } catch {
          // Fall through to the plain-text response if browser storage fails.
        }
        return new Response(
          "Tenvik is offline. Check your connection and try again.",
          { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } },
        );
      }
    })());
    return;
  }

  if (url.pathname.startsWith("/_next/image")) return;

  // Only cache Next.js fingerprinted build assets. Arbitrary same-origin
  // image URLs may be user uploads, so they are deliberately not cached.
  const isImmutableAsset = url.pathname.startsWith("/_next/static/");
  if (!isImmutableAsset) return;

  event.respondWith((async () => {
    let cache;
    try {
      cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
    } catch {
      // Cache reads are an optimization; continue with the network.
    }

    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      try {
        cache = cache || await caches.open(STATIC_CACHE);
        await cache.put(request, response.clone());
        await trimStaticCache(cache);
      } catch {
        // A full or unavailable cache must not break a successful asset load.
      }
    }
    return response;
  })());
});
