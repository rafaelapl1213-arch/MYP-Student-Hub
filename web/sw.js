// MYP Student Hub service worker: offline app shell + Web Push reminders.
// Update safety (2.2.1): a new version installs in the background and WAITS. It only takes over when the student
// taps "Reload to update" (or on the very first install), so a page never runs old code against new files or a
// new schema, and every open tab reloads together.
const CACHE = 'myp-shell-__BUILD_ID__';
self.addEventListener('install', (e) => {
  // Precache the whole app (list generated at build time) so it starts offline after the first visit.
  // If anything fails to download, the install fails and the current version keeps running unchanged.
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    let files = [];
    try { files = (await (await fetch('./precache.json', { cache: 'no-store' })).json()).files; } catch { /* dev / missing list */ }
    await c.addAll(['./', './index.html', ...files.map((f) => './' + f)].map((u) => new Request(u, { cache: 'reload' })));
    if (!self.registration.active) await self.skipWaiting(); // first install: nothing to replace
  })());
});
self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // never cache API/auth traffic
  if (e.request.mode === 'navigate') {
    // Network first for the page so updates arrive; cached copy when offline.
    e.respondWith(fetch(e.request).then((r) => (caches.open(CACHE).then((c) => c.put('./index.html', r.clone())), r)).catch(() => caches.match('./index.html')));
    return;
  }
  if (/\/(assets|sounds|ocr)\//.test(url.pathname) || /\.(png|wasm|woff2|webmanifest)$/.test(url.pathname)) {
    // Hashed/static files: cache first.
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => (r.ok && caches.open(CACHE).then((c) => c.put(e.request, r.clone())), r))));
  }
});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: 'MYP Student Hub', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'MYP Student Hub', { body: d.body || '', icon: './icon-192.png', badge: './icon-192.png', tag: d.tag, data: { url: d.url || './' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if ('focus' in c) return c.navigate ? c.navigate(target).then((w) => w && w.focus()) : c.focus();
    return self.clients.openWindow(target);
  }));
});
