// Yalnız uygulama kabuğunu saklar; veriler her zaman canlı gelir, anahtarlı istekler saklanmaz.
const KABUK = 'kovan-kabuk-1';
const DOSYALAR = ['/', '/app.js', '/manifest.webmanifest', '/ikon.svg'];
self.addEventListener('install', (olay) => { olay.waitUntil(caches.open(KABUK).then((depo) => depo.addAll(DOSYALAR))); self.skipWaiting(); });
self.addEventListener('activate', (olay) => { olay.waitUntil(caches.keys().then((adlar) => Promise.all(adlar.filter((ad) => ad !== KABUK).map((ad) => caches.delete(ad))))); });
self.addEventListener('fetch', (olay) => {
  const url = new URL(olay.request.url);
  if (olay.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  olay.respondWith(fetch(olay.request).catch(() => caches.match(olay.request)));
});
