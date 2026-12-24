// Keeps Wander working where there is no signal: everything it has loaded once stays on the phone.
// Raise this number when a file under /figure, /ort or /icon changes without changing its name.
const CACHE = "wander-2";
// The vision models are kept by the app itself, in their own cache.
const SHELL = ["/", "/app", "/app/walk", "/app/record", "/app/look", "/app/route", "/app/map", "/app/home", "/app/account", "/app/explore", "/practice.wander", "/practice-house.wander", "/figure/walker.glb"];
const FOREVER = /^\/(_next\/static|figure|ort|icon)/;

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => keepPage(c, u)))));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("wander-") && k !== CACHE && !k.startsWith("wander-models")).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Saves a page and all the code it could ask for, so screens not opened yet also work offline. */
async function keepPage(cache, url) {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) return;
  await cache.put(url, res.clone());
  if ((res.headers.get("content-type") || "").includes("text/html")) await keepParts(cache, await res.text());
}

const seen = new Set();
/** Scripts name the scripts they load later, so follow those names too. */
async function keepParts(cache, text) {
  const parts = (text.match(/static\/(?:[\w-]+\/)*(?:chunks|media)\/[^"'\\\s)?]+\.(?:js|css|woff2)/g) || []).map((p) => "/_next/" + p).filter((p) => !seen.has(p) && seen.add(p));
  await Promise.allSettled(
    parts.map(async (p) => {
      let res = await cache.match(p);
      if (!res) {
        res = await fetch(p);
        if (!res.ok) return;
        await cache.put(p, res.clone());
      }
      if (!p.endsWith(".woff2")) await keepParts(cache, await res.text());
    }),
  );
}

self.addEventListener("fetch", (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/models/") || url.pathname.startsWith("/api/")) return;
  if (FOREVER.test(url.pathname)) {
    e.respondWith(
      caches.match(request, { ignoreSearch: true }).then(
        (hit) =>
          // A saved copy remembers the address it came from. Workers read settings from their address, so give them a copy without one.
          (hit && request.destination === "worker" ? new Response(hit.body, { status: hit.status, headers: hit.headers }) : hit) ||
          fetch(request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              e.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)));
            }
            return res;
          }),
      ),
    );
    return;
  }
  // Pages: the newest when online, the saved one when not.
  e.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok && (request.mode === "navigate" || url.pathname.endsWith(".wander"))) {
          const copy = res.clone();
          e.waitUntil(caches.open(CACHE).then((c) => c.put(url.pathname, copy)));
        }
        return res;
      })
      .catch(async () => (await caches.match(url.pathname)) || Response.error()),
  );
});
