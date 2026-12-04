/* Manifest version: AOCfzv3h */
self.importScripts("./service-worker-assets.js");
const base = new URL(self.registration.scope);
const prefix = "carillon-probe:" + base.pathname + ":";
const cacheName = prefix + self.assetsManifest.version;
const index = new URL("index.html", base).href;
const chime = new URL("test-chime.mp3", base).href;
const resources = self.assetsManifest.assets.filter(({url}) =>
    !/(^|\/)service-worker\.js$/.test(url) &&
    !/\.(pdb|br|gz)$/.test(url));
const byUrl = new Set(resources.map(({url}) => new URL(url, base).href));

self.addEventListener("install", event => event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(resources.map(({url, hash}) =>
        new Request(new URL(url, base), {integrity: hash, cache: "reload"})));
    // Do not force a waiting update over a running controller.
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
    for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
    await self.clients.claim();
})()));

self.addEventListener("message", event => {
    if (event.data !== "check-cache" || !event.ports[0]) return;
    event.waitUntil((async () => {
        const cache = await caches.open(cacheName);
        const ready = !!await cache.match(index) && !!await cache.match(chime);
        event.ports[0].postMessage({ready});
    })());
});

self.addEventListener("fetch", event => {
    const request = event.request;
    if (request.method !== "GET" || !request.url.startsWith(base.href)) return;
    const homepage = request.mode === "navigate" &&
        [base.href, index].includes(request.url.split("?")[0]);
    if (!homepage && !byUrl.has(request.url)) return;
    event.respondWith((async () => {
        const cache = await caches.open(cacheName);
        const response = await cache.match(homepage ? index : request.url);
        if (!response) return fetch(request);
        const range = request.headers.get("Range");
        if (request.url !== chime || !range) return response;
        const bytes = await response.arrayBuffer();
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        const last = bytes.byteLength - 1;
        let start, end;
        if (match?.[1]) {
            start = Number(match[1]);
            end = match[2] ? Math.min(Number(match[2]), last) : last;
        } else if (match?.[2]) {
            start = Math.max(0, bytes.byteLength - Number(match[2]));
            end = last;
        }
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start > last)
            return new Response(null, {status: 416, headers: {"Content-Range": "bytes */" + bytes.byteLength}});
        return new Response(bytes.slice(start, end + 1), {status: 206, headers: {
            "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${start}-${end}/${bytes.byteLength}`,
            "Content-Length": String(end - start + 1)
        }});
    })());
});
