// ================================================================
//  Supabase Edge Function — حفظ اشتراك Web Push (البيجر)
//  الاسم: push-subscribe · التشغيل: Deno (خارج tsconfig المشروع)
//  يستدعيها العميل (src/net/push.ts) بعد subscribeToOrder، والبديل
//  عند غيابها هو الإدراج المباشر في جدول push_subscriptions (0006).
// ================================================================

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });

type SubShape = {
  endpoint?: string;
  keys?: { p256dh?: string; auth?: string };
};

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

  const body = (await req.json().catch(() => ({}))) as {
    subscription?: SubShape;
    orderNumber?: unknown;
    phone?: unknown;
  };
  const sub = body.subscription ?? {};
  const orderNumber = String(body.orderNumber ?? '').trim();
  const phone = body.phone ? String(body.phone).trim() : null;
  if (!sub.endpoint || !sub.keys?.p256dh || !sub.keys?.auth || !orderNumber) {
    return json({ ok: false, error: 'invalid-subscription' }, 400);
  }

  // upsert على endpoint الفريد: إعادة الاشتراك بنفس الجهاز تُحدّث الرقم بدل التكرار
  const res = await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?on_conflict=endpoint`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({
      order_number: orderNumber,
      phone,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      user_agent: req.headers.get('user-agent') ?? null,
    }),
  });
  if (!res.ok) return json({ ok: false, error: `sb ${res.status}: ${await res.text()}` }, 502);
  return json({ ok: true });
});
