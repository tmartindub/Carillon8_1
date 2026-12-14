'use strict';
// Replace the former offline launch page on the next navigation without clearing local schedules.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  if (event.request.mode === 'navigate' && event.request.url.startsWith(self.registration.scope)) {
    event.respondWith(Response.redirect('https://carillon-web.github.io/', 302));
  }
});
