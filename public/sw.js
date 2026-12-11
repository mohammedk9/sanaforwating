/* SANA — Service Worker: Offline shell (network-first للصفحة) + Web Push */
const CACHE = 'sana-v45';
const SHELL = [
  './',
  './index.html',
  './menu',
  './menu.html',
  './manifest.webmanifest',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/notify/icon-192.png',
  './assets/notify/badge-96.png',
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

/* ---------- البيجر (شاشة القفل) — مدمج من pager-notification ----------
   الخادم يرسل: { orderNo, stage, title?, body?, lang?, url? }
   stage: received | preparing | ready | delivered | cancelled
   lang يُستنتج من لغة الجهاز إن لم يُرسل الخادم lang. */

// اهتزاز طويل متكرر كبيجر المطعم الحقيقي
const PAGER_VIBRATION = [400, 150, 400, 150, 400, 150, 800];
const ACTION_VIEW = 'view-order';
const ACTION_ON_MY_WAY = 'on-my-way';

const PAGER_TEXT = {
  ar: {
    order: 'رقم الطلب',
    onMyWay: 'في طريقي للاستلام',
    view: 'عرض الطلب',
    received: { title: 'تم الاستلام', body: 'وصل طلبك بنجاح' },
    preparing: { title: 'قيد التحضير', body: 'يعمل الفريق على طلبك' },
    ready: { title: 'طلبك جاهز!', body: 'توجه إلى نقطة الاستلام، نتمنى لك تجربة سعيدة.' },
    delivered: { title: 'تم التسليم', body: 'طلبك سُلّم — بالعافية عليك.' },
    cancelled: { title: 'طلبك ملغي', body: 'تواصل مع الفريق.' },
  },
  en: {
    order: 'Order No.',
    onMyWay: 'On my way',
    view: 'View order',
    received: { title: 'Received', body: 'Your order arrived successfully' },
    preparing: { title: 'Preparing', body: 'The team is working on your order' },
    ready: { title: 'Your order is ready!', body: 'Head to the pickup point and enjoy your coffee.' },
    delivered: { title: 'Delivered', body: 'Your order was delivered — enjoy.' },
    cancelled: { title: 'Order cancelled', body: 'Please contact the team.' },
  },
};

function pagerLang(forced) {
  if (forced === 'ar' || forced === 'en') return forced;
  const tag = (navigator && navigator.language) || 'ar';
  return String(tag).toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

function toArabicDigits(s) {
  return String(s).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
}

function buildPagerNotification(data) {
  const stage = data.stage || data.status || 'ready';
  const lang = pagerLang(data.lang);
  const t = PAGER_TEXT[lang];
  const copy = t[stage] || t.ready;
  const orderNo = data.orderNo ?? data.orderNumber ?? '';
  const displayNo = lang === 'ar' ? toArabicDigits(orderNo) : String(orderNo);
  const isReady = stage === 'ready';
  const title = data.title || copy.title;
  const body = data.body || `${t.order} ${displayNo}\n${copy.body}`;

  const options = {
    body,
    lang,
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    // أيقونات البيجر المولّدة (سكربت scripts/gen-icons.mjs) — نسبية للاسرع
    icon: './assets/notify/icon-192.png',
    badge: './assets/notify/badge-96.png',
    image: './assets/icon-512.png',
    // نفس tag = التحديث يحل محل القديم بدل التكدّس على شاشة القفل
    tag: `sana-order-${orderNo || 'ready'}`,
    timestamp: Date.now(),
    data: { url: data.url ?? './', orderNumber: orderNo, status: stage },
    // فقط «جاهز» يتصرف كبيجر: يبقى ظاهراً + صوت + اهتزاز طويل + زرّان
    silent: !isReady,
    requireInteraction: isReady,
    renotify: isReady,
    ...(isReady && {
      vibrate: PAGER_VIBRATION,
      actions: [
        { action: ACTION_ON_MY_WAY, title: t.onMyWay },
        { action: ACTION_VIEW, title: t.view },
      ],
    }),
  };
  return { title, options };
}

self.addEventListener('push', (event) => {
  // iOS يتطلب إظهار إشعار عند كل push — لا نتخطى showNotification أبداً
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const hasStage = data && (data.stage || data.status);
  const orderNo = data && (data.orderNo ?? data.orderNumber);
  if (data && hasStage && orderNo != null && orderNo !== '') {
    const built = buildPagerNotification(data);
    event.waitUntil(self.registration.showNotification(built.title, built.options));
    return;
  }
  // احتياطي: push قديم الشكل { title, body }
  const title = (data && data.title) || 'SANA';
  const options = {
    body: (data && data.body) || 'طلبك جاهز!',
    icon: './assets/notify/icon-192.png',
    badge: './assets/notify/badge-96.png',
    dir: 'rtl',
    lang: 'ar',
    tag: 'sana-order-ready',
    data: { url: './' },
    vibrate: PAGER_VIBRATION,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // زر «في طريقي للاستلام» يُغلق الإشعار فقط (بلا فتح) — تأكيد اهتزازي خفيف
  if (event.action === ACTION_ON_MY_WAY) {
    try { navigator.vibrate?.([120, 60, 120]); } catch (_) { /* ignore */ }
    return;
  }
  // اهتزاز تأكيدي عند فتح الإشعار (على أجهزة تدعمه)
  try { navigator.vibrate?.([120, 60, 120]); } catch (_) { /* ignore */ }
  const rawUrl = (event.notification.data && event.notification.data.url) || './';
  const target = new URL(rawUrl, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => {
        try { return new URL(w.url).origin === self.location.origin; } catch (_) { return false; }
      });
      if (open) {
        try { await open.focus(); } catch (_) { /* ignore */ }
        try { await open.navigate(target); } catch (_) { /* ignore */ }
      } else {
        await self.clients.openWindow(target);
      }
    })()
  );
});
