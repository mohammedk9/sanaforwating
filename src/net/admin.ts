/**
 * واجهة الإدارة — Supabase فعلياً (بعد تشغيل migrations/0004_admin.sql).
 * الموظف يسجّل دخوله، ثم تتحقق require_staff على الخادم قبل أي إجراء.
 * إن لم تُشغَّل الهجرة بعد تظهر رسالة واضحة بدل الفشل الغامض.
 */
import { hasSupabase } from '../env.ts';
import { ensureSession, supabase } from '../net/supabase.ts';

export interface AdminQuestion {
  id: string;
  prompt: string;
  choices: string[];
  correctIndex: number;
  explanation: string;
  mode: string;
  category: string;
  difficulty: string;
  active: boolean;
}

export type OrderStatus = 'preparing' | 'ready' | 'cancelled' | 'delivered';

export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase().rpc(name, args);
  if (error) {
    const msg = error.message ?? '';
    if (msg.includes('not-staff') || msg.includes('P0001')) throw new Error('ليس لديك صلاحية موظف. أضِف حسابك إلى جدول staff_members.');
    if (msg.includes('Could not find the function')) throw new Error('لم تُشغَّل هجرة 0004 بعد (الدوّال غير موجودة).');
    throw new Error(msg || 'تعذّر تنفيذ العملية.');
  }
  return data;
}

async function assertStaff(): Promise<void> {
  await ensureSession();
  await rpc('admin_list_questions', {});
}

export async function isStaff(): Promise<boolean> {
  try {
    await assertStaff();
    return true;
  } catch {
    return false;
  }
}

/** نتيجة جلب حالة طلب: وُجد / لم يوجد / خطأ شبكة — حتى لا يبدو الفشل «غير موجود». */
export type OrderLookup =
  | { kind: 'found'; status: OrderStatus }
  | { kind: 'not-found' }
  | { kind: 'error' };

/** حالة طلب للعميل (تُستدعى من صفحة الانتظار). */
export async function fetchOrderStatus(number: string): Promise<OrderLookup> {
  if (!hasSupabase()) return { kind: 'error' };
  try {
    await ensureSession();
    const data = (await rpc('get_order_status', { p_number: number.trim() })) as {
      ok?: boolean;
      status?: OrderStatus;
    };
    return data?.ok && data.status ? { kind: 'found', status: data.status } : { kind: 'not-found' };
  } catch {
    return { kind: 'error' };
  }
}

/** الأدمن: رفع/تغيير حالة طلب. */
export async function setOrderStatus(number: string, status: OrderStatus): Promise<void> {
  const data = (await rpc('admin_upsert_order', { p_number: number, p_status: status })) as {
    ok?: boolean;
    reason?: string;
  };
  if (!data?.ok) throw new Error(adminReason(data?.reason));
}

/** هل الخطأ يعني أن دالة الـRPC غير موجودة بعد (هجرة 0030 لم تُشغَّل)؟ */
function isMissingFunctionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return msg.includes('Could not find the function') || msg.includes('لم تُشغَّل هجرة');
}

/**
 * الأدمن: تغيير حالة طلب داخلي بمعرّفه الدقيق (0030) — يستهدف الصف نفسه لا الرقم
 * المتكرر. احتياط: إن غاب المعرّف (قائمة قديمة) أو لم تُشغَّل 0030 بعد، يعود
 * للدالة القديمة بالرقم حتى لا تتعطل الأزرار أبداً.
 */
export async function setInternalStatusById(id: string, number: string, status: OrderStatus): Promise<void> {
  if (!id) return setOrderStatus(number, status);
  try {
    const data = (await rpc('admin_set_internal_status_by_id', { p_id: id, p_status: status })) as {
      ok?: boolean;
      reason?: string;
      id?: string;
      status?: string;
    };
    if (!data?.ok || (data.id !== undefined && String(data.id) !== id) || (data.status !== undefined && data.status !== status)) {
      throw new Error(adminReason(data?.ok ? 'status-mismatch' : data?.reason));
    }
  } catch (error) {
    if (isMissingFunctionError(error)) return setOrderStatus(number, status);
    throw error;
  }
}

/** الأدمن: قائمة الأسئلة كاملة (تشمل الإجابة الصحيحة). */
export async function listQuestions(): Promise<AdminQuestion[]> {
  const data = (await rpc('admin_list_questions', {})) as AdminQuestion[];
  return Array.isArray(data) ? data : [];
}

/** الأدمن: إضافة سؤال جديد أو تعديل الموجود. */
export async function upsertQuestion(input: {
  id?: string | null;
  prompt: string;
  choices: string[];
  correctIndex: number;
  explanation: string;
  mode: string;
  category: string;
  difficulty: string;
  active: boolean;
}): Promise<void> {
  const data = (await rpc('admin_upsert_question', {
    p_id: input.id ?? null,
    p_prompt: input.prompt,
    p_choices: input.choices,
    p_correct_index: input.correctIndex,
    p_explanation: input.explanation,
    p_mode: input.mode,
    p_category: input.category || null,
    p_difficulty: input.difficulty,
    p_active: input.active,
  })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(adminReason(data?.reason));
}

/** الأدمن: حذف سؤال نهائياً. */
export async function deleteQuestion(id: string): Promise<void> {
  const data = (await rpc('admin_delete_question', { p_id: id })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(adminReason(data?.reason));
}

/** الأدمن: تفعيل/تعطيل سؤال بدون حذفه. */
export async function setQuestionActive(id: string, active: boolean): Promise<void> {
  const data = (await rpc('admin_set_question_active', { p_id: id, p_active: active })) as {
    ok?: boolean;
    reason?: string;
  };
  if (!data?.ok) throw new Error(adminReason(data?.reason));
}

function adminReason(reason?: string): string {
  switch (reason) {
    case 'invalid-number':
      return 'رقم الطلب يجب أن يكون من 1 إلى 6 أرقام.';
    case 'invalid-status':
      return 'حالة غير صالحة.';
    case 'invalid-prompt':
      return 'السؤال فارغ.';
    case 'invalid-choices':
      return 'أدخل 2–6 خيارات غير فارغة.';
    case 'invalid-correct-index':
      return 'الإجابة الصحيحة خارج نطاق الخيارات.';
    case 'invalid-mode':
      return 'النمط يجب أن يكون solo أو team أو any.';
    case 'invalid-difficulty':
      return 'الصعوبة يجب أن تكون easy أو medium أو hard.';
    case 'invalid-id':
      return 'رقم السؤال غير صالح.';
    case 'not-found':
      return 'السؤال غير موجود.';
    default:
      return 'تعذّر تنفيذ العملية.';
  }
}

/* ===== الطلبات الخارجية + المنيو ===== */
export interface MenuItem {
  id: string;
  name: string;
  imageUrl: string;
  allergens: string[];
  price: number;
  description: string;
  category?: string;
  active?: boolean;
  sortOrder?: number;
}

export interface ExternalOrderItem {
  name: string;
  quantity: number;
  allergens: string[];
  imageUrl: string;
  unitPrice: number;
  itemKind: 'menu' | 'offer' | 'custom';
  itemRefId: string;
}

/** طريقة الدفع: عند الاستلام (cod) أو الدفع الآن (pay_now — تحت الصيانة حالياً). */
export type PaymentMethod = 'cod' | 'pay_now';
/** حالة سداد الطلب من وجهة نظر الكاشير: مدفوع أم لا يزال بانتظار التحصيل. */
export type PaymentStatus = 'unpaid' | 'paid';

export interface ExternalOrder {
  id: string;
  number: string;
  items: ExternalOrderItem[];
  itemsCount?: number;
  customerName: string;
  phone: string;
  offerId?: string;
  itemName: string;
  quantity: number;
  deliveryType: 'delivery' | 'pickup' | 'car_pickup';
  /** طريقة الدفع (0029): 'cod' عند الاستلام افتراضياً، و'pay_now' للدفع الآن. */
  paymentMethod: PaymentMethod;
  /** حالة السداد (0029): 'unpaid' بانتظار التحصيل، و'paid' بعد الدفع الفعلي. */
  paymentStatus: PaymentStatus;
  address: string;
  lat: number | null;
  lng: number | null;
  mapsUrl: string;
  notes: string;
  status: 'preparing' | 'ready' | 'cancelled' | 'delivered';
  /** لقطة الأسعار وقت الطلب (0016): الأسعار شاملة الضريبة */
  subtotal: number; // قبل الضريبة = total / (1 + taxRate)
  taxRate: number; // مثلاً 0.15
  taxAmount: number; // الضريبة المضمّنة (لا تُضاف على الإجمالي)
  totalAmount: number; // الإجمالي الذي رآه العميل (شامل الضريبة)
  printedAt: string | null; // متى طُبع من نقطة البيع (APK)
  printInvoiceNumber: string;
  createdAt: string;
  updatedAt: string;
}

const extReason = (reason?: string): string => {
  const map: Record<string, string> = {
    'invalid-phone': 'رقم الجوال غير صحيح (05 + 8 أرقام).',
    'invalid-item': 'اختر منتجاً من المنيو.',
    'invalid-quantity': 'الكمّية بين 1 و 20.',
    'invalid-delivery-type': 'نوع التوصيل غير صالح.',
    'missing-address': 'للتوصيل اكتب العنوان أو اضغط «موقعي الحالي».',
    'invalid-name': 'اسم المنتج فارغ.',
    'invalid-image': 'رابط الصورة يجب أن يبدأ بـ https://',
    'invalid-price': 'السعر لا يمكن أن يكون سالباً.',
    'number-generation-failed': 'انشغلت أرقام الطلبات لهذا اليوم (100–999) — حاول بعد قليل.',
  };
  return map[reason ?? ''] ?? adminReason(reason);
};

export async function listMenu(): Promise<MenuItem[]> {
  if (!hasSupabase()) return [];
  try {
    await ensureSession();
    const data = (await rpc('list_menu', {})) as MenuItem[];
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function listAdminMenu(): Promise<MenuItem[]> {
  return (await rpc('admin_list_menu', {})) as MenuItem[];
}

/**
 * تصغير الصورة النقطية إلى عرض/ارتفاع أقصى 1024px ثم تحويلها إلى webp (جودة 0.85)
 * لتقليل حجم الرفع. صور SVG و GIF تُمرّ كما هي (SVG متجهي و GIF قد يكون متحركاً).
 * خارج المتصفح (typeof document === 'undefined') تُعاد الصورة الأصلية كما هي.
 */
export async function compressImageFile(file: File): Promise<File> {
  const type = file.type.toLowerCase();
  // SVG (متجهي) و GIF (قد يكون متحركاً) لا تُصغَّر.
  if (type === 'image/svg+xml' || type === 'image/gif') return file;
  if (typeof document === 'undefined') return file;

  const MAX = 1024;
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const scale = Math.min(1, MAX / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) { bitmap.close(); return file; }
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.85),
    );
    if (!blob) return file;

    const base = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'img';
    return new File([blob], `${base}.webp`, { type: 'image/webp' });
  } catch {
    return file;
  }
}

/**
 * رفع صورة منتج إلى Supabase Storage (bucket: menu-images) وإرجاع رابطها العام.
 * يجب أن يكون المستخدم موظفاً (سياسة الرفع تتحقق من is_staff على الخادم).
 * الصور النقطية تُصغَّر تلقائياً (webp 0.85) قبل الرفع؛ SVG و GIF تُرفع كما هي.
 */
export async function uploadMenuItemImage(file: File): Promise<string> {
  if (!hasSupabase()) throw new Error('رفع الصور غير متاح: إعدادات Supabase غير مكتملة.');
  await ensureSession();

  const db = supabase();
  // تحقق من النوع والحجم قبل الرفع (SVG مسموح الآن)
  const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];
  if (!allowed.includes(file.type)) throw new Error('صيغة غير مدعومة. استخدم PNG أو JPG أو WEBP أو GIF أو SVG.');
  if (file.size > 3 * 1024 * 1024) throw new Error('حجم الصورة يتجاوز 3 ميجابايت.');

  // تصغير الصور النقطية قبل الرفع لتوفير المساحة وتسريع التحميل.
  const uploadFile = await compressImageFile(file);

  // اسم فريد لتجنّب الكتابة فوق ملفات أخرى
  const ext = (uploadFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const path = `menu/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  const { error } = await db.storage.from('menu-images').upload(path, uploadFile, {
    cacheControl: '3600',
    upsert: false,
    contentType: uploadFile.type,
  });
  if (error) {
    const msg = error.message || '';
    if (msg.toLowerCase().includes('row-level') || msg.includes('policy') || msg.includes('denied'))
      throw new Error('لا تملك صلاحية رفع الصور. تأكد أنك موظف وأن هجرة 0012 منفّذة.');
    throw new Error('تعذّر رفع الصورة: ' + (msg || 'خطأ غير معروف.'));
  }

  const { data } = db.storage.from('menu-images').getPublicUrl(path);
  return data.publicUrl;
}


export async function upsertMenuItem(input: {
  id?: string | null;
  name: string;
  imageUrl: string;
  allergens: string[];
  price: number;
  description: string;
  category?: string;
  active: boolean;
  sortOrder: number;
}): Promise<void> {
  const data = (await rpc('admin_upsert_menu_item', {
    p_id: input.id ?? null,
    p_name: input.name,
    p_image_url: input.imageUrl || null,
    p_allergens: input.allergens,
    p_price: input.price,
    p_description: input.description || null,
    p_active: input.active,
    p_sort: input.sortOrder,
    p_category: input.category || null,
  })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(extReason(data?.reason));
}

export async function deleteMenuItem(id: string): Promise<void> {
  const data = (await rpc('admin_delete_menu_item', { p_id: id })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(extReason(data?.reason));
}

/* ===== العروض (0015) ===== */

export interface Offer {
  id: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  active?: boolean;
  sortOrder?: number;
}

/** قائمة العروض المفعّلة (للعميل). */
export async function listOffers(): Promise<Offer[]> {
  try {
    const data = (await rpc('list_offers', {})) as Array<Record<string, unknown>>;
    if (!Array.isArray(data)) return [];
    return data.map((row) => ({
      id: String(row.id ?? ''),
      name: String(row.name ?? ''),
      description: String(row.description ?? ''),
      price: Number(row.price ?? 0),
      imageUrl: String(row.imageUrl ?? ''),
      sortOrder: Number(row.sortOrder ?? 0),
    }));
  } catch {
    return [];
  }
}

/** (للموظف) قائمة كل العروض. */
export async function adminListOffers(): Promise<Offer[]> {
  const data = (await rpc('admin_list_offers', {})) as Array<Record<string, unknown>>;
  if (!Array.isArray(data)) return [];
  return data.map((row) => ({
    id: String(row.id ?? ''),
    name: String(row.name ?? ''),
    description: String(row.description ?? ''),
    price: Number(row.price ?? 0),
    imageUrl: String(row.imageUrl ?? ''),
    active: row.active !== false,
    sortOrder: Number(row.sortOrder ?? 0),
  }));
}

/** (للموظف) إضافة/تعديل عرض. */
export async function adminUpsertOffer(input: {
  id?: string | null;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  active: boolean;
  sortOrder: number;
}): Promise<void> {
  const data = (await rpc('admin_upsert_offer', {
    p_id: input.id ?? null,
    p_name: input.name,
    p_description: input.description || null,
    p_price: input.price,
    p_image_url: input.imageUrl || null,
    p_active: input.active,
    p_sort: input.sortOrder,
  })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(offerReason(data?.reason));
}

/** (للموظف) تفعيل/تعطيل عرض. */
export async function adminSetOfferActive(id: string, active: boolean): Promise<void> {
  const data = (await rpc('admin_set_offer_active', { p_id: id, p_active: active })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(offerReason(data?.reason));
}

/** (للموظف) حذف عرض. */
export async function adminDeleteOffer(id: string): Promise<void> {
  const data = (await rpc('admin_delete_offer', { p_id: id })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(offerReason(data?.reason));
}

function offerReason(reason?: string): string {
  switch (reason) {
    case 'invalid-name': return 'اسم العرض فارغ.';
    case 'invalid-price': return 'السعر لا يمكن أن يكون سالباً.';
    case 'invalid-id': return 'معرّف غير صالح.';
    case 'not-found': return 'العرض غير موجود.';
    case 'not-staff': return 'ليس لديك صلاحية موظف.';
    default: return 'تعذّر تنفيذ العملية.';
  }
}

export async function listExternalOrders(filter?: { status?: string; search?: string }): Promise<ExternalOrder[]> {
  const data = (await rpc('admin_list_external_orders', {
    p_status: filter?.status || null,
    p_search: filter?.search || null,
    p_limit: 200,
  })) as Array<Record<string, unknown>>;
  if (!Array.isArray(data)) return [];
  return data.map((row) => normalizeExternalOrder(row));
}

/** يحول صف قاعدة البيانات (introspection RPC) إلى ExternalOrder. */
export function normalizeExternalOrder(row: Record<string, unknown>): ExternalOrder {
  const items = Array.isArray(row.items) ? (row.items as Array<Record<string, unknown>>) : [];
  const kind = (k: unknown): ExternalOrderItem['itemKind'] =>
    k === 'menu' || k === 'offer' ? k : 'custom';
  return {
    id: String(row.id ?? ''),
    number: String(row.number ?? ''),
    customerName: String(row.customerName ?? ''),
    phone: String(row.phone ?? ''),
    offerId: row.offerId ? String(row.offerId) : '',
    itemName: String(row.itemName ?? ''),
    quantity: Number(row.quantity ?? 1),
    items: items.map((it) => ({
      name: String(it.name ?? ''),
      quantity: Number(it.quantity ?? 1),
      allergens: Array.isArray(it.allergens) ? it.allergens.map((a) => String(a)) : [],
      imageUrl: String(it.imageUrl ?? ''),
      unitPrice: Number(it.unitPrice ?? 0),
      itemKind: kind(it.itemKind),
      itemRefId: it.itemRefId ? String(it.itemRefId) : '',
    })),
    itemsCount: Number(row.itemsCount ?? items.reduce((sum, it) => sum + Number(it.quantity ?? 0), 0)),
    deliveryType: (row.deliveryType === 'pickup' || row.deliveryType === 'car_pickup' ? row.deliveryType : 'delivery') as 'delivery' | 'pickup' | 'car_pickup',
    paymentMethod: (row.paymentMethod === 'pay_now' ? 'pay_now' : 'cod') as PaymentMethod,
    paymentStatus: (row.paymentStatus === 'paid' ? 'paid' : 'unpaid') as PaymentStatus,
    address: String(row.address ?? ''),
    lat: row.lat === null || row.lat === undefined ? null : Number(row.lat),
    lng: row.lng === null || row.lng === undefined ? null : Number(row.lng),
    mapsUrl: String(row.mapsUrl ?? ''),
    notes: String(row.notes ?? ''),
    status: (row.status ?? 'preparing') as ExternalOrder['status'],
    subtotal: Number(row.subtotal ?? 0),
    taxRate: Number(row.taxRate ?? 0.15),
    taxAmount: Number(row.taxAmount ?? 0),
    totalAmount: Number(row.totalAmount ?? 0),
    printedAt: row.printedAt ? String(row.printedAt) : null,
    printInvoiceNumber: row.printInvoiceNumber ? String(row.printInvoiceNumber) : '',
    createdAt: String(row.createdAt ?? ''),
    updatedAt: String(row.updatedAt ?? ''),
  };
}

/* ===== جسر نقطة البيع APK ‏(0016) ===== */

/** (لـAPK/الموظف) تعليم الطلب «مطبوع» مع رقم فاتورة نقطة البيع — مرة واحدة فقط. */
export async function markOrderPrinted(number: string, invoiceNumber?: string): Promise<void> {
  const data = (await rpc('pos_mark_printed', {
    p_number: number,
    p_invoice_number: invoiceNumber || null,
  })) as { ok?: boolean; reason?: string };
  if (!data?.ok) {
    throw new Error(
      data?.reason === 'already-printed'
        ? 'تمت طباعة هذا الطلب مسبقاً.'
        : data?.reason === 'not-found'
          ? 'الطلب غير موجود.'
          : extReason(data?.reason),
    );
  }
}
export async function setExternalStatus(number: string, status: ExternalOrder['status']): Promise<void> {
  const data = (await rpc('admin_set_external_status', { p_number: number, p_status: status })) as {
    ok?: boolean;
    reason?: string;
  };
  if (!data?.ok) throw new Error(extReason(data?.reason));
}

/**
 * الأدمن: تغيير حالة طلب خارجي بمعرّفه الدقيق (0030) — يستهدف الصف نفسه لا
 * «أحدث طلب بنفس الرقم». احتياط: إن غاب المعرّف أو لم تُشغَّل 0030 بعد، يعود
 * للدالة القديمة بالرقم حتى لا تتعطل الأزرار أبداً.
 */
export async function setExternalStatusById(
  id: string,
  number: string,
  status: ExternalOrder['status'],
): Promise<void> {
  if (!id) return setExternalStatus(number, status);
  try {
    const data = (await rpc('admin_set_external_status_by_id', { p_id: id, p_status: status })) as {
      ok?: boolean;
      reason?: string;
      id?: string;
      status?: string;
    };
    if (!data?.ok || (data.id !== undefined && String(data.id) !== id) || (data.status !== undefined && data.status !== status)) {
      throw new Error(extReason(data?.ok ? 'status-mismatch' : data?.reason));
    }
  } catch (error) {
    if (isMissingFunctionError(error)) return setExternalStatus(number, status);
    throw error;
  }
}

export async function createExternalOrder(input: {
  customerName: string;
  phone: string;
  itemId: string | null;
  itemName: string;
  quantity: number;
  extraItems?: Array<{ id: string | null; name: string; quantity: number }>;
  deliveryType: 'delivery' | 'pickup' | 'car_pickup';
  address: string;
  lat: number | null;
  lng: number | null;
  mapsUrl: string;
  notes: string;
}): Promise<{ number: string; orderId: string }> {
  const data = (await rpc('create_external_order', {
    p_customer_name: input.customerName,
    p_phone: input.phone,
    p_item_id: input.itemId,
    p_item_name: input.itemName,
    p_quantity: input.quantity,
    p_extra_items: input.extraItems ?? [],
    p_delivery_type: input.deliveryType,
    p_address: input.address || null,
    p_lat: input.lat,
    p_lng: input.lng,
    p_maps_url: input.mapsUrl || null,
    p_notes: input.notes || null,
  })) as { ok?: boolean; reason?: string; number?: string; orderId?: string };
  if (!data?.ok || !data.number) throw new Error(extReason(data?.reason));
  return { number: data.number, orderId: data.orderId ?? '' };
}

export function extExtraItem(id: string | null, name: string, quantity: number): { id: string | null; name: string; quantity: number } {
  return { id: id || null, name, quantity: Math.min(Math.max(quantity, 1), 20) };
}

export async function getExternalOrderStatus(
  number: string,
  phone: string,
): Promise<OrderLookup> {
  if (!hasSupabase()) return { kind: 'error' };
  try {
    await ensureSession();
    const data = (await rpc('get_external_order', { p_number: number, p_phone: phone })) as {
      ok?: boolean;
      status?: ExternalOrder['status'];
    };
    return data?.ok && data.status ? { kind: 'found', status: data.status } : { kind: 'not-found' };
  } catch {
    return { kind: 'error' };
  }
}

/* ===== الطلبات الداخلية + السجل + الموظفون + الإحصاءات (0009) ===== */

export interface InternalOrder {
  /** معرّف الصف (0030): لتغيير الحالة على الصف نفسه لا الرقم المتكرر. */
  id: string;
  number: string;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AuditRow {
  entity: string;
  entityId: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  actorEmail: string | null;
  createdAt: string;
}

export interface StaffRow {
  userId: string;
  email: string | null;
  role: 'admin' | 'staff';
  createdAt: string;
}

export interface AdminStats {
  pending: number;
  ready: number;
  today: number;
  itemsToday: number;
  topItems: Array<{ name: string; qty: number }>;
}

/** قائمة الطلبات الداخلية (حالة الفاتورة). */
export async function listInternalOrders(filter?: { status?: string; search?: string }): Promise<InternalOrder[]> {
  const data = (await rpc('admin_list_orders', {
    p_status: filter?.status || null,
    p_search: filter?.search || null,
    p_limit: 200,
  })) as Array<Record<string, unknown>>;
  if (!Array.isArray(data)) return [];
  return data.map((row) => ({
    id: String(row.id ?? ''),
    number: String(row.number ?? ''),
    status: (row.status ?? 'preparing') as OrderStatus,
    createdAt: String(row.createdAt ?? ''),
    updatedAt: String(row.updatedAt ?? ''),
  }));
}

/** سجل تغير حالات الطلبات. */
export async function listAudit(limit = 100): Promise<AuditRow[]> {
  const data = (await rpc('admin_list_audit', { p_limit: limit })) as Array<Record<string, unknown>>;
  if (!Array.isArray(data)) return [];
  return data.map((row) => ({
    entity: String(row.entity ?? ''),
    entityId: String(row.entityId ?? ''),
    action: String(row.action ?? ''),
    fromStatus: row.fromStatus ? String(row.fromStatus) : null,
    toStatus: row.toStatus ? String(row.toStatus) : null,
    actorEmail: row.actorEmail ? String(row.actorEmail) : null,
    createdAt: String(row.createdAt ?? ''),
  }));
}

/** قائمة الموظفين (للمدير). */
export async function listStaff(): Promise<StaffRow[]> {
  const data = (await rpc('admin_list_staff', {})) as Array<Record<string, unknown>>;
  if (!Array.isArray(data)) return [];
  return data.map((row) => ({
    userId: String(row.userId ?? ''),
    email: row.email ? String(row.email) : null,
    role: (row.role === 'admin' ? 'admin' : 'staff') as 'admin' | 'staff',
    createdAt: String(row.createdAt ?? ''),
  }));
}

/** إضافة موظف بالبريد (يجب أن يكون مسجلا في Supabase). */
export async function addStaff(email: string): Promise<void> {
  const data = (await rpc('admin_add_staff', { p_email: email })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(staffReason(data?.reason));
}

/** إزالة موظف. */
export async function removeStaff(userId: string): Promise<void> {
  const data = (await rpc('admin_remove_staff', { p_user_id: userId })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(staffReason(data?.reason));
}

/** إحصاءات سريعة للوحة. */
export async function adminStats(): Promise<AdminStats> {
  const data = (await rpc('admin_stats', {})) as Record<string, unknown> | null;
  if (!data) return { pending: 0, ready: 0, today: 0, itemsToday: 0, topItems: [] };
  const top = Array.isArray(data.topItems) ? (data.topItems as Array<Record<string, unknown>>) : [];
  return {
    pending: Number(data.pending ?? 0),
    ready: Number(data.ready ?? 0),
    today: Number(data.today ?? 0),
    itemsToday: Number(data.itemsToday ?? 0),
    topItems: top.map((t) => ({ name: String(t.name ?? ''), qty: Number(t.qty ?? 0) })),
  };
}

/** تفعيل/تعطيل منتج (نفد المخزون). */
export async function setMenuActive(id: string, active: boolean): Promise<void> {
  const data = (await rpc('admin_set_menu_active', { p_id: id, p_active: active })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(extReason(data?.reason));
}

function staffReason(reason?: string): string {
  switch (reason) {
    case 'user-not-found':
      return 'لا يوجد حساب بهذا البريد في Supabase.';
    case 'last-admin':
      return 'لا يمكن إزالة آخر مدير في النظام.';
    case 'invalid-id':
      return 'معرف غير صالح.';
    case 'invalid-email':
      return 'أدخل بريدا صحيحا.';
    case 'not-admin':
      return 'هذه العملية للمدير فقط.';
    default:
      return 'تعذر تنفيذ العملية.';
  }
}
/* ===== مطالبات الولاء (0014) ===== */

export interface LoyaltyClaim {
  id: string;
  phone: string;
  invoice: string;
  branch: string;
  points: number;
  status: 'pending' | 'approved' | 'rejected';
  note: string;
  createdAt: string;
  reviewedAt: string | null;
}

/** (للموظف) قائمة مطالبات الولاء — الأحدث أولاً والمعلّقة في المقدمة. */
export async function listLoyaltyClaims(filter?: { status?: string; search?: string }): Promise<LoyaltyClaim[]> {
  const data = (await rpc('admin_list_loyalty_claims', {
    p_status: filter?.status || null,
    p_search: filter?.search || null,
    p_limit: 200,
  })) as Array<Record<string, unknown>>;
  if (!Array.isArray(data)) return [];
  return data.map((row) => ({
    id: String(row.id ?? ''),
    phone: String(row.phone ?? ''),
    invoice: String(row.invoice ?? ''),
    branch: String(row.branch ?? ''),
    points: Number(row.points ?? 0),
    status: (row.status === 'approved' ? 'approved' : row.status === 'rejected' ? 'rejected' : 'pending') as LoyaltyClaim['status'],
    note: String(row.note ?? ''),
    createdAt: String(row.createdAt ?? ''),
    reviewedAt: row.reviewedAt ? String(row.reviewedAt) : null,
  }));
}

/** (للموظف) اعتماد مطالبة بمنح نقاط أو رفضها. */
export async function reviewLoyaltyClaim(input: {
  id: string;
  approve: boolean;
  points?: number;
  note?: string;
}): Promise<void> {
  const data = (await rpc('admin_review_loyalty_claim', {
    p_id: input.id,
    p_approve: input.approve,
    p_points: input.points ?? 0,
    p_note: input.note ?? null,
  })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(loyaltyReason(data?.reason));
}

/** (للعميل) إرسال مطالبة ولاء — يرجع سبب الرفض أو null عند النجاح. */
export async function submitLoyaltyClaim(phone: string, invoice: string, branch?: string | null): Promise<string | null> {
  const data = (await rpc('submit_loyalty_claim', {
    p_phone: phone,
    p_invoice: invoice,
    p_branch: branch ?? null,
  })) as { ok?: boolean; reason?: string } | null;
  if (data?.ok) return null;
  return data?.reason ?? 'failed';
}

function loyaltyReason(reason?: string): string {
  switch (reason) {
    case 'not-found':
      return 'المطالبة غير موجودة.';
    case 'already-reviewed':
      return 'تمت مراجعة هذه المطالبة بالفعل.';
    case 'invalid-points':
      return 'قيمة النقاط غير صالحة.';
    case 'not-staff':
      return 'ليس لديك صلاحية موظف.';
    default:
      return 'تعذّر تنفيذ العملية.';
  }
}

/* ===== الجوائز الأسبوعية (0011) ===== */

export interface WeeklyPrize {
  place: number;
  title: string;
  note: string;
}

/** جوائز الأسبوع الحالي (ل أي مستخدم مسجّل). */
export async function listPublicPrizes(): Promise<WeeklyPrize[]> {
  if (!hasSupabase()) return [];
  try {
    const data = (await rpc('read_public_prizes', {})) as Array<Record<string, unknown>>;
    if (!Array.isArray(data)) return [];
    return data.map((row) => ({
      place: Number(row.place ?? 0),
      title: String(row.title ?? ''),
      note: String(row.note ?? ''),
    }));
  } catch {
    return [];
  }
}

/** (للمدير) عرض جوائز أسبوع معيّن. */
export async function adminListPrizes(week?: string): Promise<WeeklyPrize[]> {
  const data = (await rpc('admin_list_prizes', { p_week: week ?? null })) as {
    ok?: boolean;
    prizes?: Array<Record<string, unknown>>;
  };
  const rows = Array.isArray(data?.prizes) ? data!.prizes! : [];
  return rows.map((row) => ({
    place: Number(row.place ?? 0),
    title: String(row.title ?? ''),
    note: String(row.note ?? ''),
  }));
}

/** (للمدير) تعيين/تحديث جائزة مركز (1..3) لأسبوع. */
export async function adminSetPrize(input: {
  week: string;
  place: number;
  title: string;
  note?: string;
}): Promise<void> {
  const data = (await rpc('admin_set_prize', {
    p_week: input.week,
    p_place: input.place,
    p_title: input.title,
    p_note: input.note ?? null,
  })) as { ok?: boolean; reason?: string };
  if (!data?.ok) throw new Error(prizeReason(data?.reason));
}

/** (للمدير) حذف جائزة مركز. */
export async function adminDeletePrize(week: string, place: number): Promise<void> {
  const data = (await rpc('admin_delete_prize', { p_week: week, p_place: place })) as {
    ok?: boolean;
    reason?: string;
  };
  if (!data?.ok) throw new Error(prizeReason(data?.reason));
}

function prizeReason(reason?: string): string {
  switch (reason) {
    case 'invalid-place':
      return 'المركز يجب أن يكون 1 أو 2 أو 3.';
    case 'title-too-long':
      return 'نص الجائزة طويل جداً (120 حرفاً كحد أقصى).';
    case 'not-admin':
      return 'هذه العملية للمدير فقط.';
    case 'not-staff':
      return 'ليس لديك صلاحية موظف.';
    default:
      return 'تعذّر تنفيذ العملية.';
  }
}
