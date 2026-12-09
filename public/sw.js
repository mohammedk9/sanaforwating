/* SANA — Service Worker: Offline shell (network-first للصفحة) + Web Push */
const CACHE = 'sana-v32';
const SHELL = [
  './',
  './index.html',
  './menu',
  './menu.html',
  './manifest.webmanifest',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/sana-logo.svg',
  './assets/sana-icon.svg',
  './assets/whatsappicon.svg',
  './assets/tiktokicon.svg',
  './assets/instigramicon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/rest/') || url.pathname.includes('/auth/') || url.pathname.includes('/functions/')) return;

  const isDocument = request.mode === 'navigate' || request.destination === 'document';

  // الوثائق (رئيسية/منيو): الكاش أولا لانتقال فوري + تحديث في الخلفية،
  // وتُحفظ كل صفحة تحت رابطها الفعلي (لا تحت مفتاح الرئيسية)
  if (isDocument) {
    event.respondWith(
      caches.match(request, { ignoreSearch: true }).then((cached) => {
        const network = fetch(request)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              // احفظ تحت الرابط النهائي بعد أي إعادة توجيه من الخادم (308 pretty URLs)
              const finalUrl = res.url || request.url;
              caches.open(CACHE).then((c) => c.put(finalUrl, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
    return;
  }

  // الأصول (js/css/صور): الكاش أولا مع تحديث في الخلفية
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'SANA', body: event.data ? event.data.text() : 'طلبك جاهز!' };
  }

  const title = data.title ?? 'SANA';
  const options = {
    body: data.body ?? 'طلبك جاهز!',
    icon: data.icon ?? './assets/icon-192.png',
    badge: './assets/icon-192.png',
    image: data.image ?? './assets/icon-512.png',
    dir: 'rtl',
    lang: 'ar',
    tag: data.tag ?? data.orderNumber ?? 'sana-order-ready',
    data: { url: data.url ?? './', orderNumber: data.orderNumber, status: data.status },
    // يبقى الإشعار ظاهراً على شاشة القفل حتى يتفاعل معه العميل (بأندرويد)
    requireInteraction: true,
    // renotify: اهتزاز/صوت جديد حتى لو حلّ الإشعار محل إشعار سابق بنفس tag
    renotify: true,
    silent: false,
    vibrate: [300, 150, 300, 150, 600],
    timestamp: Date.now(),
    actions: [{ action: 'open', title: 'فتح الطلب' }],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // اهتزاز تأكيدي عند فتح الإشعار (على أجهزة تدعمه)
  try { navigator.vibrate?.([120, 60, 120]); } catch (_) { /* ignore */ }
  const url = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeControlledClients: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
