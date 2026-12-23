// TASVIA Academy service worker
// HTML is network-first so production fixes are not hidden behind stale cache.
// Firebase/Auth/API traffic is never cached.
const CACHE = "tasvia-v131-chess-course-parent-refresh-2026"
const STATIC_SHELL = [
  "/",
  "/index.html",
  "/staff-login.html",
  "/parent.html",
  "/firebase-config.js",
  "/manifest.json",
  "/logo.png",
  "/icon-192.png",
  "/icon-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(STATIC_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isHtml =
    request.mode === "navigate" ||
    request.destination === "document";

  const isStaticAsset =
    /\.(?:css|js|json|png|jpg|jpeg|webp|svg|ico|woff2?)$/i.test(url.pathname);

  if (isHtml) {
    /* Parent pages must never depend on a stale service-worker HTML shell.
       Existing parent links use #STUDENTCODE, so the page itself must always
       reach the current network version when online. */
    const isParentPage = /(?:^|\/)parent(?:\/index\.html|\.html)?(?:\/.*)?$/i.test(url.pathname);
    if(isParentPage){
      event.respondWith(fetch(new Request(request,{cache:"no-store"})));
      return;
    }
    event.respondWith(
      fetch(new Request(request, {cache:"no-store"}))
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then(
            cached => cached || caches.match("/index.html")
          )
        )
    );
    return;
  }

  if (isStaticAsset) {
    const isCode = /\.(?:js|json)$/i.test(url.pathname);
    if (isCode) {
      // Always prefer fresh application code/config. Fall back to cache only offline.
      event.respondWith(
        fetch(new Request(request, {cache:"no-store"}))
          .then(response => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then(cache => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => caches.match(request))
      );
    } else {
      event.respondWith(
        caches.match(request).then(cached =>
          cached ||
          fetch(request).then(response => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then(cache => cache.put(request, copy));
            }
            return response;
          })
        )
      );
    }
  }
});


// Web Push background delivery for installed TASVIA Parent Portal apps.
self.addEventListener("push", function (event) {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; }
  catch (_) { payload = { body: event.data ? event.data.text() : "" }; }
  const title = "TASVIA ACADEMY";
  const options = {
    body: "You have a new message from TASVIA Academy.",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: "tasvia-parent-update",
    renotify: true,
    data: {
      url: payload.url || "/parent.html",
      section: payload.section || "updates"
    }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  const target = new URL(
    event.notification.data && event.notification.data.url || "/parent.html",
    self.location.origin
  );
  if (target.origin !== self.location.origin) return;
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    for (const client of list) {
      if (new URL(client.url).origin === self.location.origin) {
        if ("navigate" in client) client.navigate(target.href);
        return client.focus();
      }
    }
    return clients.openWindow(target.href);
  }));
});
