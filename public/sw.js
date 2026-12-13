const CACHE = "company-expenses-v1";
const SHELL = ["/", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(request).catch(async () => {
      const cached = await caches.match(request);
      if (cached) return cached;

      // Never replace a failed page navigation (for example /invoice-builder)
      // with the cached dashboard. That makes a broken route look like a redirect.
      if (request.mode === "navigate") {
        return new Response("این صفحه در حالت آفلاین در دسترس نیست. اتصال را بررسی و دوباره تلاش کنید.", {
          status: 503,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }

      return Response.error();
    }),
  );
});
