const SHELL_CACHE = "tenvik-shell-v1";
const STATIC_CACHE = "tenvik-static-v1";

const SHELL_ASSETS = [
  "/offline.html",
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
  // persist subscriber or operator data on shared devices. The offline page
  // is the only navigation fallback for ordinary page navigation.
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/auth/")
  ) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const offline = await caches.match("/offline.html");
        return offline || new Response(
          "Tenvik is offline. Check your connection and try again.",
          { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } },
        );
      }),
    );
    return;
  }

  if (url.pathname.startsWith("/_next/image")) return;

  // Only cache Next.js fingerprinted build assets. Arbitrary same-origin
  // image URLs may be user uploads, so they are deliberately not cached.
  const isImmutableAsset = url.pathname.startsWith("/_next/static/");
  if (!isImmutableAsset) return;

  event.respondWith(
    caches.open(STATIC_CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;

      const response = await fetch(request);
      if (response.ok && response.type === "basic") {
        await cache.put(request, response.clone());
      }
      return response;
    }),
  );
});
