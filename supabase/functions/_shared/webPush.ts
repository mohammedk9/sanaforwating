// ================================================================
//  Web Push محلي — بديل مكتبة web-push بلا أي CDN/تبعية خارجية
//  Supabase Edge Functions (Deno) — يعتمد WebCrypto فقط.
//
//  لماذا محلي؟ الاستيراد السابق من cdn.skypack.dev مات (404)، فكان
//  الإرسال ينهار قبل أي رسالة. هذه المكتبة تنفّذ:
//  1) توقيع VAPID JWT ‏(ES256) — aud من رابط الـ endpoint نفسه.
//  2) تشفير الحمولة RFC 8291 ‏(ECDH + HKDF) وحاوية RFC 8188 ‏(aes128gcm).
//  ثم POST للـ endpoint بنفس ترويسات مكتبة web-push الأصلية.
//
//  يُستدعى من functions/push/index.ts فقط.
// ================================================================

export type PushRow = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

const encoder = new TextEncoder();

// TypeScript الحديث يميّز بين Uint8Array<ArrayBufferLike> و Uint8Array<ArrayBuffer>؛
// WebCrypto و fetch body يشترطان ArrayBuffer تحديدًا، لذا نوحّد النوع هنا.
type Bytes = Uint8Array<ArrayBuffer>;

function base64UrlDecode(input: string): Bytes {
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function base64UrlEncode(data: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < data.length; i++) bin += String.fromCharCode(data[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concatBytes(...parts: Uint8Array[]): Bytes {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

async function hkdf(ikm: Bytes, salt: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

async function aesGcmEncrypt(keyBytes: Bytes, iv: Bytes, data: Bytes): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
  return new Uint8Array(ct);
}

function jwkToRaw(x: string, y: string): Bytes {
  const out = new Uint8Array(65);
  out[0] = 4;
  out.set(base64UrlDecode(x), 1);
  out.set(base64UrlDecode(y), 33);
  return out;
}

async function importVapidPrivateKeys(
  privateKeyB64Url: string,
  publicKeyB64Url: string,
): Promise<{
  jwk: JsonWebKey;
  rawPublic: Bytes;
}> {
  const d = base64UrlDecode(privateKeyB64Url);
  if (d.length !== 32) throw new Error('VAPID private key must decode to 32 bytes');
  const rawPublic = base64UrlDecode(publicKeyB64Url);
  if (rawPublic.length !== 65 || rawPublic[0] !== 4) {
    throw new Error('VAPID public key must decode to an uncompressed P-256 point (65 bytes)');
  }
  // المفتاح العام من السيرفر نفسه (k= في الترويسة) — الإحداثيات (x, y) منه مباشرة،
  // والخاص d من السر — WebCrypto يتحقق من تطابقهما عند الاستيراد في ECDSA.
  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: base64UrlEncode(rawPublic.subarray(1, 33)),
    y: base64UrlEncode(rawPublic.subarray(33, 65)),
    d: base64UrlEncode(d),
  };
  await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return { jwk, rawPublic };
}

async function signVapidJwt(
  aud: string,
  subject: string,
  privateJwk: JsonWebKey,
  publicRaw: Bytes,
): Promise<string> {
  const header = { typ: 'JWT', alg: 'ES256' };
  const now = Math.floor(Date.now() / 1000);
  const claims = { aud, exp: now + 12 * 60 * 60, sub: subject };
  const signingInput = `${base64UrlEncode(encoder.encode(JSON.stringify(header)))}.${base64UrlEncode(encoder.encode(JSON.stringify(claims)))}`;
  const key = await crypto.subtle.importKey('jwk', privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(signingInput));
  const sig = new Uint8Array(sigBuf); // r||s (64 بايت) بصيغة JOSE مباشرة
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

async function encryptPayload(
  plaintext: Bytes,
  clientPublicRaw: Bytes,
  clientAuth: Bytes,
): Promise<Bytes> {
  // زوج مفاتيح مؤقت للخادم (ECDH)
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ephPubJwk = await crypto.subtle.exportKey('jwk', eph.publicKey);
  const ephPubRaw = jwkToRaw(ephPubJwk.x ?? '', ephPubJwk.y ?? '');

  const pubKey = await crypto.subtle.importKey('raw', clientPublicRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: pubKey }, eph.privateKey, 256);
  const sharedSecret = new Uint8Array(secret);

  // RFC 8291: خطوة HKDF واحدة — الملح = auth_secret، والسياق =
  // "WebPush: info" + بايت صفر + مفتاح العميل العام + مفتاح الخادم المؤقت العام.
  // (النسخة السابقة كانت تخطئ في النص (بدون نقطتين) وتضيف خطوة استخراج زائدة.)
  const keyInfo = concatBytes(
    encoder.encode('WebPush: info'),
    new Uint8Array([0]),
    clientPublicRaw,
    ephPubRaw,
  );
  const ikm = await hkdf(sharedSecret, clientAuth, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  // RFC 8188: كل نص سياق ينتهي ببايت صفر فعلي
  const cek = await hkdf(ikm, salt, concatBytes(encoder.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])), 16);
  const nonce = await hkdf(ikm, salt, concatBytes(encoder.encode('Content-Encoding: nonce'), new Uint8Array([0])), 12);

  // RFC 8188: البيانات + 0x02 (آخر مقطع) تُشفَّر بـ AES-128-GCM
  const record = concatBytes(plaintext, new Uint8Array([2]));
  const ciphertext = await aesGcmEncrypt(cek, nonce, record);

  // حاوية aes128gcm: salt(16) | rs=4096 (4 بايت BE) | idlen=65 | مفتاح الخادم العام | النص المشفر
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  return concatBytes(salt, rs, new Uint8Array([65]), ephPubRaw, ciphertext);
}

export type PushSubscriptionInput =
  | PushRow
  | { endpoint: string; keys: { p256dh: string; auth: string } };

function normalizeSubscription(sub: PushSubscriptionInput): PushRow {
  const keys: { p256dh?: string; auth?: string } =
    'keys' in sub && sub.keys ? sub.keys : (sub as PushRow);
  const endpoint = sub.endpoint;
  const p256dh = keys.p256dh;
  const auth = keys.auth;
  if (!endpoint || !p256dh || !auth) {
    throw new Error('invalid subscription row: endpoint/p256dh/auth missing');
  }
  return { endpoint, p256dh, auth };
}

export async function sendWebPush(
  subInput: PushSubscriptionInput,
  payload: string,
  vapidPublic: string,
  vapidPrivate: string,
  subject: string,
  topic?: string,
): Promise<{ ok: boolean; status: number; body: string }> {
  const sub = normalizeSubscription(subInput);
  const endpoint = new URL(sub.endpoint);
  const aud = endpoint.origin;
  const clientPublicRaw = base64UrlDecode(sub.p256dh);
  const clientAuth = base64UrlDecode(sub.auth);

  const { jwk, rawPublic } = await importVapidPrivateKeys(vapidPrivate, vapidPublic);
  const jwt = await signVapidJwt(aud, subject, jwk, rawPublic);
  const body = await encryptPayload(encoder.encode(payload), clientPublicRaw, clientAuth);

  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${base64UrlEncode(rawPublic)}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '3600',
      Urgency: 'high',
      // Topic: الإشعار الأحدث بنفس الطلب يحل محل الأقدم على شاشة القفل
      ...(topic ? { Topic: topic.replace(/[^A-Za-z0-9\-_]/g, '').slice(0, 32) } : {}),
    },
    body,
  });
  const text = res.ok ? '' : await res.text().catch(() => '');
  return { ok: res.ok, status: res.status, body: text };
}


