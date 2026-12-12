// ================================================================
//  Supabase Edge Function — Web Push «طلبك جاهز»
//  الاسم: push   ·   ملف: supabase/functions/push/index.ts
//  التشغيل: Deno (في Supabase Edge Functions) — NOT Node / NOT Vite
//  VS Code: هذا الملف خارج tsconfig.json للمشروع (include: src/tests/vite.config فقط)
//           الأخطاء الحمراء هنا لا تعني أن الكود مكسور — هي حدود المحرّر فقط.
//
//  متغيرات Secrets في Supabase Dashboard ← Edge Functions ← push ← Settings:
//    VAPID_PUBLIC_KEY            (من .env: VITE_VAPID_PUBLIC_KEY)
//    VAPID_PRIVATE_KEY           (ولّده بنفس الطريقة — لا يُعرض في الواجهة أبداً)
//    SUPABASE_URL
//    SUPABASE_SERVICE_ROLE_KEY
//
//  إصلاحات 0028 (البيجر لم يكن يصل بعد إطفاء الشاشة):
//  1) قراءة الاشتراكات: PostgREST يرجع مصفوفة مباشرة — التفكيك { data }
//     كان يرجع undefined دائماً فتُرسل الدالة sent:0 ولا ترسل شيئاً.
//  2) مكتبة web-push محلية (_shared/webPush.ts) بدل CDN skypack الميت.
//  3) تسجيل كل خطأ إرسال (كان يُبتلع بصمت) + إعادة sent/total/errors.
// ================================================================

// مكتبة Web Push محلية (توليد VAPID JWT + تشفير RFC 8291) — لا CDN خارجي.
import { sendWebPush as sendWebPushLocal } from '../_shared/webPush.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

type SubscriptionRow = {
  endpoint: string;
  p256dh: string;
  auth: string;
  phone?: string | null;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });

async function sb<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`sb ${res.status}: ${await res.text()}`);
  return (await res.json()) as T;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST,OPTIONS',
        'Access-Control-Allow-Headers': 'authorization,content-type,apikey',
      },
    });
  }

  if (!SUPABASE_URL || !SERVICE_KEY) return json({ ok: false, error: 'missing-server-env' }, 500);

  const rawBody = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  // body قد يكون: { orderNumber } (من القلب/الاختبار) أو كامل Webhook: { record, old_record, type }
  const record = (rawBody.record ?? {}) as Record<string, unknown>;
  const oldRecord = (rawBody.old_record ?? {}) as Record<string, unknown>;
  const orderNumber = String(rawBody.orderNumber ?? record.number ?? '').trim();
  if (!orderNumber) return json({ ok: false, error: 'missing-orderNumber' }, 400);
  // الجوال (اختياري): مع أرقام 100–999 المعاد استخدامها يومياً، المطابقة
  // بالرقم وحده قد تُشعر عميلاً آخر حمل الرقم نفسه في يوم سابق.
  const phone = String(rawBody.phone ?? record.phone ?? '').trim();
  // نداء مباشر من قاعدة البيانات (pg_net): الحالة تأتي في جسم الطلب نفسه لا داخل record
  const status = String(record.status ?? rawBody.status ?? '').trim().toLowerCase();
  const oldStatus = String(oldRecord.status ?? rawBody.oldStatus ?? '').trim().toLowerCase();

  // نصوص الإشعار حسب الحالة (نفس نصوص الواجهة المحلية)
  const COPY: Record<string, { title: string; body: string }> = {
    ready: { title: 'طلبك جاهز!', body: `طلبك #${orderNumber} أصبح جاهزاً للاستلام.` },
    delivered: { title: 'تم التسليم', body: `طلبك #${orderNumber} سُلّم — بالعافية عليك.` },
    cancelled: { title: 'طلبك ملغي', body: `طلبك #${orderNumber} أُلغي — تواصل مع الفريق.` },
  };
  // مع Webhook: أرسل فقط عند تغيّر فعلي نحو حالة نهائية/جاهزية.
  // بدون record (نداء مباشر): الحالة ready افتراضياً (توافق خلفي).
  const target = status || oldStatus ? status : 'ready';
  if (!COPY[target] || (oldStatus && oldStatus === target)) {
    return json({ ok: true, skipped: true, status: target || null });
  }
  const copy = COPY[target];

  // ⚠️ شكل الصف: PostgREST يرجع مصفوفة JSON مباشرة (لا كائن {data})، وكل صف
  // مسطّح: { endpoint, p256dh, auth, phone } — لا توجد خاصية keys متداخلة.
  // (الخلط بينهما كان يسبب "Cannot read properties of undefined (reading 'p256dh')").
  const subRows = await sb<SubscriptionRow[]>(
    `push_subscriptions?select=endpoint,p256dh,auth,phone&order_number=eq.${encodeURIComponent(orderNumber)}`,
  );
  const rows = Array.isArray(subRows) ? subRows : [];
  // تصفية إضافية بالجوال عند توفّره (اشتراكات بلا جوال تبقى كما هي — توافق خلفي)
  const subs = rows.filter(
    (s) => s && s.endpoint && s.p256dh && s.auth && (!phone || !s.phone || s.phone === phone),
  );

  const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
  const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
  if (!vapidPublic || !vapidPrivate) return json({ ok: false, error: 'missing-vapid' }, 500);

  // حمولة البيجر (شاشة القفل): الـSW يبني العنوان/النصوص/الأزرار من stage+orderNo.
  // نُبقي title/body/status/orderNumber أيضاً لتوافق أي SW قديم قبل التحديث.
  const payload = JSON.stringify({
    title: copy.title,
    body: copy.body,
    url: '/',
    orderNo: orderNumber,
    orderNumber,
    stage: target,
    status: target,
    tag: `sana-order-${orderNumber}`,
  });

  const subject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:cafe@sana.sa';
  let sent = 0;
  const errors: string[] = [];
  for (const s of subs) {
    try {
      const res = await sendWebPushLocal(
        s, payload, vapidPublic, vapidPrivate, subject,
      );
      if (res.ok) { sent++; continue; }
      errors.push(`push ${res.status}: ${res.body.slice(0, 200)}`);
      console.error('[push] send failed', orderNumber, res.status, res.body.slice(0, 200));
      // اشتراك منتهٍ/ملغي (404/410): احذفه حتى لا يتراكم
      if (res.status === 404 || res.status === 410) {
        await sb(`push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: 'DELETE' }).catch(() => null);
      }
    } catch (err) {
      // خطأ عابر/برمجي — يُسجَّل بدل الابتلاع الصامت ويُبقى الاشتراك
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`exception: ${msg.slice(0, 200)}`);
      console.error('[push] send failed', orderNumber, msg);
    }
  }

  return json({ ok: true, sent, total: subs.length, errors });
});

// الإرسال الفعلي + توقيع VAPID + تشفير RFC 8291 في _shared/webPush.ts (محلي، بلا CDN).

