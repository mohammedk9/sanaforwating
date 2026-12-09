# ربط نقطة البيع (APK) مع SANA — Supabase POS Bridge (0016)

> الهدف: برنامج APK محلي (بعيد عن هذا المشروع) فيه خيار «إعدادات Supabase»
> (الرابط + المفتاح العام) وتسجيل دخول بحساب الموظف نفسه المسجّل في SANA،
> فيستلم طلبات العميل من Supabase ويطبعها كفواتير.
>
> العميل يطلب من `menu.html` ← يُحفظ في Supabase (`external_orders` + بنودها)
> ← الـAPK يسحب الطلبات الجديدة ويطبعها ← يعلّمها «مطبوعة» برقم فاتورته
> ← تظهر نفس المعلومة في لوحة إدارة SANA (تبويب «الطلبات الخارجية»).

---

## 1) التفعيل (مرة واحدة)

1. في Supabase ← SQL Editor شغّل الملف كاملاً:
   `supabase/migrations/0016_pos_bridge.sql`
   (يتطلب وجود 0009 + جدول `offers` من 0015).
2. تأكد أن حساب الموظف الذي سيدخل به الـAPK موجود في جدول `staff_members`
   (نفس شروط لوحة الإدارة — بدونها ترفض الدوال كل شيء).
3. في الـAPK ← الإعدادات ضع:
   - **SUPABASE_URL**: نفس قيمة `VITE_SUPABASE_URL` (مثال: `https://xxxx.supabase.co`)
   - **SUPABASE_ANON_KEY**: نفس قيمة `VITE_SUPABASE_PUBLISHABLE_KEY`
     (المفتاح العام `sb_publishable_...` — آمن للعرض، الحماية على الخادم)
   - ثم **تسجيل الدخول بالبريد وكلمة المرور لحساب الموظف نفسه**.

## 2) واجهة الـAPK (RPC) — كلها تتطلب جلسة موظف

| الدالة | الغرض | المدخلات |
|---|---|---|
| `pos_list_orders(p_status, p_search, p_limit, p_unprinted_only)` | سحب الطلبات (مع البنود والأسعار وحالة الطباعة) | الجدد فقط: `p_unprinted_only=true` |
| `pos_list_offers()` | العروض وأسعارها (لمطابقة أسعار بنود العروض عند الطباعة) | — |
| `pos_mark_printed(p_number, p_invoice_number)` | تعليم «طُبع» بعد الطباعة الناجحة (ذريّاً، مرة واحدة) | رقم طلب SANA + رقم فاتورة الـAPK (اختياري) |
| `admin_list_external_orders(...)` | نفس قائمة اللوحة (احتياطية/للقراءة التاريخية) | — |
| `admin_set_external_status(p_number, p_status)` | تحديث حالة الطلب (preparing/ready/delivered/cancelled) | — |

### شكل الطلب المرجَع من `pos_list_orders` (JSON)

```jsonc
{
  "id": "uuid",
  "number": "247",                 // رقم طلب SANA (3 أرقام 100–999، يتكرر يومياً — انظر 0027)
  "customerName": "سارة",
  "phone": "0501234567",
  "itemName": "لاتيه",             // المنتج الأول (للتوافق)
  "quantity": 2,
  "deliveryType": "delivery",     // أو "pickup"
  "address": "حي النرجس، شارع ١٢",
  "lat": 24.7, "lng": 46.8, "mapsUrl": "https://...",
  "notes": "بدون سكر",
  "status": "preparing",          // preparing | ready | delivered | cancelled
  "subtotal": 27.83,              // قبل الضريبة
  "taxRate": 0.15,
  "taxAmount": 4.17,              // الضريبة المضمّنة (لا تُضاف على الإجمالي)
  "totalAmount": 32.00,           // الإجمالي الذي رآه العميل (شامل الضريبة)
  "printedAt": null,              // null = لم يُطبع بعد
  "printInvoiceNumber": "",
  "createdAt": "2026-…", "updatedAt": "2026-…",
  "items": [
    { "name": "لاتيه", "quantity": 2, "unitPrice": 16.00,
      "itemKind": "menu",          // menu | offer | custom
      "itemRefId": "<uuid أو ''>", // معرّف المنيو/العرض إن وُجد
      "allergens": [], "imageUrl": "" }
  ],
  "itemsCount": 3
}
```

> **الأسعار**: `unitPrice` لقطة وقت الطلب من المنيو/العروض. للبنود «custom»
> (لم تعد موجودة وقت الإتمام) السعر 0 — اطبعها بملاحظة «سعر غير متوفر».
> الأسعار **شاملة الضريبة**: `totalAmount = subtotal + taxAmount`،
> فلا تضف الضريبة مرة أخرى على الإجمالي.

## 3) تدفق الـAPK المقترح

```
تسجيل دخول (بريد/كلمة مرور الموظف)
   │
   ├─ اشتراك Realtime على external_orders (INSERT) ──إشارة──▶ اسحب pos_list_orders(unprinted)
   └─ + استعلام دوري احتياطي كل 20–30 ثانية (نفس الدالة)
        │
        ▼  لكل طلب جديد (printedAt = null):
   اطبع الفاتورة (number + items بأسعارها + subtotal/taxAmount/totalAmount)
        │
        ▼  بعد نجاح الطباعة فقط:
   pos_mark_printed(number, رقم_فاتورة_الـAPK)
        │
        ▼  عند التجهيز/التسليم (اختياري):
   admin_set_external_status(number, 'ready' | 'delivered')
```

**منع التكرار**: `pos_mark_printed` ذرّي (UPDATE … WHERE printed_at IS NULL).
إن حاول جهازان طباعة نفس الطلب يفوز الأول ويرجع للثاني
`{ok:false, reason:"already-printed"}` — عندها توقف الطباعة.

## 4) مثال REST (نفس أسلوب `menu.html` الحالي)

```http
POST {SUPABASE_URL}/rest/v1/rpc/pos_list_orders
apikey: {SUPABASE_ANON_KEY}
Authorization: Bearer {جلسة_الموظف}      ← JWT الموظف بعد signIn، لا المفتاح العام وحده
Content-Type: application/json

{"p_status": null, "p_search": null, "p_limit": 50, "p_unprinted_only": true}
```

```http
POST {SUPABASE_URL}/rest/v1/rpc/pos_mark_printed
apikey: {SUPABASE_ANON_KEY}
Authorization: Bearer {جلسة_الموظف}
Content-Type: application/json

{"p_number": "247", "p_invoice_number": "INV-10482"}
```

> بدون جلسة موظف صالحة ترد الدوال بخطأ `not-staff`.
> في SDKs (supabase-js / supabase-flutter / supabase-kt) سجّل الدخول أولاً
> ثم استدعِ الدوال من العميل نفسه — سيُرفق الـJWT تلقائياً.

## 5) Realtime (اختياري — مع استعلام دوري يكفي)

بعد 0016 الجداول `external_orders` و`external_order_items` في نشر
`supabase_realtime`، مع سياسة SELECT للموظف فقط (staff عبر `staff_members`).
الـAPK يشترك على `postgres_changes INSERT` في `external_orders` لحساب الموظف،
وعند أي حدث يعيد سحب `pos_list_orders(p_unprinted_only=true)` (لا تعتمد على
حمولة الحدث وحدها). أبقِ الاستعلام الدوري كشبكة أمان عند انقطاع الاتصال.

## 6) ملاحظات مهمة

- **الطلبات القديمة** (قبل 0016) أسعارها 0 — تظهر في اللوحة بلا سطر إجمالي.
  لا تُستنتج أسعارها بأثر رجعي.
- **دفع/تحصيل**: لا يوجد دفع إلكتروني في SANA حالياً؛ الطلب «استلام/توصيل عند
  الاستلام». إن أضفت دفعاً لاحقاً أضِف عمود حالة دفع قبل أي تغيير هنا.
- **نسبة الضريبة** ثابتة 15% داخل `create_external_order` (v_tax_rate).
  عدّلها في الدالة إن تغيّرت القاعدة/بلدك — الطلبات القديمة تحتفظ بنسبة وقتها.
- **الموظف الافتراضي في اللوحة**: تبويب «الطلبات» (الداخلية/الفواتير) ≠
  «الطلبات الخارجية» (طلبات العميل من المنيو). الـAPK يقرأ الخارجية فقط.

