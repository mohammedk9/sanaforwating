/**
 * Web Push «طلبك جاهز» — حقيقي (حتى بعد إغلاق الصفحة)
 *
 * 1) العميل يشترك عبر PushManager بمفتاح VAPID العام (VITE_VAPID_PUBLIC_KEY).
 * 2) الاشتراك يُحفظ في push_subscriptions مربوط برقم الطلب (أو كل رقم).
 * 3) عند تغيير الحالة إلى ready:
 *    - إذا كان pg_net مفعّلاً: الـ Trigger يرسل HTTP إلى Edge Function `push`
 *    - وإلا: Supabase Webhook (orders/external_orders UPDATE) ينادي نفس الدالة.
 *    - Edge Function `push` تقرأ الاشتراكات وترسل push فعلياً.
 *
 * إن لم تُضبط VAPID: يبقى إشعار Local (Toast + رنين + تغيّر ألوان + polling).
 */
import { ensureSession, supabase } from './supabase.ts';

const VAPID_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim() ?? '';
const LS_KEY = 'sana.push.order';
const LS_SUB = 'sana.push.subscribed'; // علامة أن هذا الجهاز مشترك (لمنع طلب إذن متكرر)

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  orderNumber?: string;
  tag?: string;
  icon?: string;
}

export interface PushStatus {
  supported: boolean;      // هل تحصل على Web Push؟ (متصفح حديث + VAPID مضبوط)
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;     // هل هذا الجهاز مشترك للمحادثة الحالية؟
  how: 'vapid' | 'local';  // إن لم يكن VAPID: إشعارات محلية فقط
}

const base64ToUint8 = (b64: string): Uint8Array<ArrayBuffer> => {
  const padding = '='.repeat((4 - (b64.length % 4)) % 4);
  const base64 = (b64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw.split('').map((c) => c.charCodeAt(0)));
};

export function getVapidKey(): string {
  return VAPID_KEY;
}

export function loadSavedOrder(): { number: string; phone: string; status: string } | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export function saveOrder(number: string, phone: string, status = 'preparing'): void {
  try { localStorage.setItem(LS_KEY, JSON.stringify({ number, phone, status })); } catch { /* ignore */ }
}

export function clearSavedOrder(): void {
  try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('./sw.js', { scope: './' });
  } catch { return null; }
}

export function canSubscribe(): boolean {
  return 'PushManager' in window && 'Notification' in window && Boolean(VAPID_KEY);
}

/** الحالة الحالية لإشعارات الجاهزية لهذا الجهاز. */
export function pushStatus(): PushStatus {
  if (!('PushManager' in window) || !('Notification' in window)) {
    return { supported: false, permission: 'unsupported', subscribed: false, how: 'local' };
  }
  const subscribed = (() => { try { return localStorage.getItem(LS_SUB) === '1'; } catch { return false; } })();
  return {
    supported: canSubscribe(),
    permission: Notification.permission,
    subscribed,
    how: canSubscribe() ? 'vapid' : 'local',
  };
}

/** علامة «مشترك» محلية (لا حاجة ليتكرر طلب الإذن). */
export function markSubscribed(): void {
  try { localStorage.setItem(LS_SUB, '1'); } catch { /* ignore */ }
}

/** مسح علامة الاشتراك المحلية (اشتراك قديم/ملغي/بمفتاح مختلف). */
export function clearSubscribedFlag(): void {
  try { localStorage.removeItem(LS_SUB); } catch { /* ignore */ }
}

/**
 * تحقق فعلي (غير العلامة المحلية): هل يوجد اشتراك متصفح حالي؟
 * وبمفتاح VAPID الحالي نفسه؟ — بعد التدوير يبقى الاشتراك القديم موجودًا
 * في المتصفح لكن بمفتاح مختلف، فترفضه خدمة الإشعارات (403).
 */
export async function hasCurrentSubscription(): Promise<boolean> {
  if (!canSubscribe() || Notification.permission !== 'granted') return false;
  try {
    const sw = (await registerServiceWorker()) ?? (await navigator.serviceWorker.ready);
    if (!sw) return false;
    const sub = await sw.pushManager.getSubscription();
    if (!sub) return false;
    const current = sub.options?.applicationServerKey;
    const wanted = base64ToUint8(VAPID_KEY);
    return (
      current instanceof ArrayBuffer &&
      current.byteLength === wanted.byteLength &&
      current.byteLength > 0 &&
      new Uint8Array(current).every((byte, i) => byte === wanted[i])
    );
  } catch { return false; }
}

export async function subscribeToOrder(orderNumber: string, phone: string): Promise<boolean> {
  if (!canSubscribe()) return false;
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') { clearSubscribedFlag(); return false; }

    const sw = (await registerServiceWorker()) ?? (await navigator.serviceWorker.ready);
    if (!sw) return false;

    let sub = await sw.pushManager.getSubscription();
    // تدوير مفاتيح VAPID: إن كان الاشتراك الحالي بمفتاح مختلف (قديم) ألغِه
    // أولاً — وإلا رفض المتصفح الاشتراك الجديد برسالة مفتاح مختلف
    if (sub) {
      const current = sub.options?.applicationServerKey;
      const wanted = base64ToUint8(VAPID_KEY);
      const same =
        current instanceof ArrayBuffer &&
        current.byteLength === wanted.byteLength &&
        current.byteLength > 0 &&
        new Uint8Array(current).every((byte, i) => byte === wanted[i]);
      if (!same) {
        try { await sub.unsubscribe(); } catch { /* ignore */ }
        sub = null;
      }
    }
    if (!sub) {
      sub = await sw.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64ToUint8(VAPID_KEY),
      });
    }

    const ok = await saveSubscription(sub.toJSON(), orderNumber, phone);
    // لا تُبقِ علامة «مفعّل» كاذبة إن فشل الحفظ على الخادم — الزر سيعيد المحاولة
    if (ok) markSubscribed(); else clearSubscribedFlag();
    return ok;
  } catch { clearSubscribedFlag(); return false; }
}

async function saveSubscription(subscription: object, orderNumber: string, phone: string): Promise<boolean> {
  // محاولة عبر Edge Function (push-subscribe) ثم عبر الجدول مباشرة كبديل أصلي
  try {
    await ensureSession();
    const { error } = await supabase().functions.invoke('push-subscribe', {
      body: { subscription, orderNumber, phone },
    });
    if (!error) return true;
  } catch { /* ignore — جرب الجدول */ }
  try {
    await ensureSession();
    const s = subscription as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    if (!s.endpoint || !s.keys?.p256dh || !s.keys?.auth) return false;
    // upsert على endpoint الفريد: نفس الجهاز يعيد الاشتراك برقم طلب جديد
    // دون تعارض (insert كان يرفض التكرار فيسقط الاشتراك كلياً)
    const { error } = await supabase().from('push_subscriptions').upsert(
      {
        order_number: orderNumber,
        phone: phone || null,
        endpoint: s.endpoint,
        p256dh: s.keys.p256dh,
        auth: s.keys.auth,
      },
      { onConflict: 'endpoint' },
    );
    return !error;
  } catch { return false; }
}

/**
 * ربط الاشتراك الحالي برقم الطلب الجديد — دون طلب إذن جديد: إن وُجد اشتراك
 * متصفح سليم بالمفتاح الحالي، أعِد حفظه مربوطًا برقم الطلب والجوال الحاليين
 * (نفس الجهاز قد يطلب برقم جديد) وحدّث العلامة المحلية؛ وإلا امسح العلامة
 * واترك الزر ظاهرًا ليضغطه العميل (طلب الإذن يشترط إيماءة ضغطة حقيقية).
 */
export async function ensureSubscribed(orderNumber: string, phone: string): Promise<boolean> {
  if (!orderNumber || !(await hasCurrentSubscription())) {
    clearSubscribedFlag();
    return false;
  }
  const sw = await navigator.serviceWorker.ready;
  const sub = await sw.pushManager.getSubscription();
  const ok = sub ? await saveSubscription(sub.toJSON(), orderNumber, phone) : false;
  if (ok) markSubscribed(); else clearSubscribedFlag();
  return ok;
}

export function showLocalNotification(payload: PushPayload): void {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.ready.then((sw) =>
      sw.showNotification(payload.title, {
        body: payload.body,
        icon: payload.icon ?? './assets/notify/icon-192.png',
        badge: './assets/notify/badge-96.png',
        dir: 'rtl',
        lang: 'ar',
        tag: payload.tag ?? payload.orderNumber ?? 'sana-order-ready',
        data: { url: payload.url ?? './', orderNumber: payload.orderNumber },
        requireInteraction: false,
        vibrate: [200, 100, 200],
      } as NotificationOptions),
    );
    return;
  }

  try {
    new Notification(payload.title, { body: payload.body, icon: payload.icon ?? './assets/icon-192.png' });
  } catch { /* ignore */ }
}

let audioCtx: AudioContext | null = null;
export function playReadySound(): void {
  try {
    audioCtx ??= new AudioContext();
    const ctx = audioCtx;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.12, ctx.currentTime + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.4);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.12);
      osc.stop(ctx.currentTime + i * 0.12 + 0.4);
    });
  } catch { /* ignore */ }
}
