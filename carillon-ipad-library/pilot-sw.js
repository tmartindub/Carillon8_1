'use strict';
var base = self.registration.scope;
var prefix = 'carillon-library:' + base + ':';
var name = prefix + '1';
var page = new URL('index.html', base).href;
var chime = new URL('test-chime.mp3', base).href;
var manifest = new URL('manifest.webmanifest', base).href;
var script = new URL('pilot.js', base).href;
var css = new URL('pilot.css', base).href;
self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(name).then(function (cache) { return cache.addAll([page, chime, manifest, script, css]); }));
});
self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (key) { return key.indexOf(prefix) === 0 && key !== name; }).map(function (key) { return caches.delete(key); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('message', function (event) {
  if (event.data !== 'check' || !event.ports[0]) return;
  event.waitUntil(caches.open(name).then(function (cache) {
    return Promise.all([cache.match(page), cache.match(chime), cache.match(script), cache.match(css)]);
  }).then(function (assets) { event.ports[0].postMessage({ready: assets.every(function (item) { return !!item; })}); }));
});
self.addEventListener('fetch', function (event) {
  var req = event.request, url = req.url;
  if (req.method !== 'GET') return;
  var atHome = req.mode === 'navigate' && (url.split('?')[0] === base || url.split('?')[0] === page);
  if (!atHome && url !== chime && url !== manifest && url !== script && url !== css) return;
  event.respondWith(caches.open(name).then(function (cache) {
    return cache.match(atHome ? page : url);
  }).then(function (res) {
    if (!res) return fetch(req);
    var range = req.headers.get('Range');
    if (url !== chime || !range) return res;
    return res.arrayBuffer().then(function (bytes) {
      var match = /^bytes=(\d*)-(\d*)$/.exec(range), last = bytes.byteLength - 1, start, end;
      if (match && match[1]) {
        start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), last) : last;
      } else if (match && match[2]) {
        start = Math.max(0, bytes.byteLength - Number(match[2])); end = last;
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start > last)
        return new Response(null, {status:416,headers:{'Content-Range':'bytes */' + bytes.byteLength}});
      return new Response(bytes.slice(start,end + 1), {status:206,headers:{
        'Content-Type':'audio/mpeg','Accept-Ranges':'bytes',
        'Content-Range':'bytes ' + start + '-' + end + '/' + bytes.byteLength,
        'Content-Length':String(end - start + 1)
      }});
    });
  }));
});
