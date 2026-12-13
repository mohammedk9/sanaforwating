/**
 * شاشات إدارة الطلبات (0009):
 *  - الطلبات الحالية (orders) مع تغيير الحالة
 *  - الطلبات الخارجية مع عناصر السلة كاملة
 *  - بحث وفلترة بالحالة
 *  - سجل تغير الحالات
 *  - إدارة الموظفين (للمدير)
 *  - إحصاءات سريعة
 * كل البيانات تقرأ عبر RPC محمية على الخادم.
 */
import { $, toast, scrollToElement } from './dom.ts';
import { icon } from './icons.ts';
import {
  addStaff,
  adminDeleteOffer,
  adminListOffers,
  adminSetOfferActive,
  adminStats,
  adminUpsertOffer,
  listAudit,
  listExternalOrders,
  listInternalOrders,
  listLoyaltyClaims,
  listStaff,
  markOrderPrinted,
  removeStaff,
  reviewLoyaltyClaim,
  setExternalStatusById,
  setInternalStatusById,
  type AdminStats,
  type AuditRow,
  type ExternalOrder,
  type LoyaltyClaim,
  type Offer,
  type StaffRow,
} from '../net/admin.ts';

export type OrderishStatus = 'preparing' | 'ready' | 'cancelled' | 'delivered';

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** يعرض رسالة داخل عنصر .notice بالمعرّف المعطى. */
function notice(id: string, msg: string, kind: 'success' | 'error' = 'error'): void {
  const el = $(id);
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('show', msg.length > 0);
  el.classList.toggle('success', kind === 'success');
  el.classList.toggle('error', kind === 'error' && msg.length > 0);
}

const STATUSES: Array<{ key: OrderishStatus; label: string }> = [
  { key: 'preparing', label: 'قيد التحضير' },
  { key: 'ready', label: 'جاهز' },
  { key: 'delivered', label: 'تم التسليم' },
  { key: 'cancelled', label: 'ملغي' },
];

export function statusLabel(status: string): string {
  return STATUSES.find((s) => s.key === status)?.label ?? status;
}

const statusColor = (status: string): string =>
  status === 'ready'
    ? '#2a7191'
    : status === 'delivered'
      ? '#476b56'
      : status === 'cancelled'
        ? '#a65448'
        : '#a8794f';

const fmtDate = (iso: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ar-SA');
};

const maskPhone = (phone: string): string =>
  phone.length >= 6 ? phone.slice(0, 4) + '••••' + phone.slice(-2) : phone;

let showPhones = false;
try { showPhones = localStorage.getItem('sana.admin.showPhones') === '1'; } catch { showPhones = false; }

const phonesVisible = (): boolean => showPhones;

function phoneCell(phone: string): string {
  return `<span dir="ltr">${esc(phonesVisible() ? phone : maskPhone(phone))}</span>`;
}

function toolbar(opts: { status: string; search: string; placeholder: string }): string {
  const options = [
    { key: '', label: 'الكل' },
    ...STATUSES.map((s) => ({ key: s.key as string, label: s.label })),
  ]
    .map(
      (o) =>
        `<option value="${o.key}" ${opts.status === o.key ? 'selected' : ''}>${esc(o.label)}</option>`,
    )
    .join('');
  return `
    <div class="admin-toolbar">
      <input id="adminSearch" placeholder="${esc(opts.placeholder)}" value="${esc(opts.search)}">
      <select id="adminFilter">${options}</select>
      <button class="btn light" id="adminReload" type="button">تحديث</button>
      <button class="btn light" id="adminPhoneToggle" type="button">${phonesVisible() ? 'إخفاء الأرقام' : 'إظهار الأرقام'}</button>
    </div>`;
}

function bindToolbar(onChange: (status: string, search: string) => void): void {
  const search = $<HTMLInputElement>('#adminSearch');
  const filter = $<HTMLSelectElement>('#adminFilter');
  const reload = $<HTMLButtonElement>('#adminReload');
  const toggle = $<HTMLButtonElement>('#adminPhoneToggle');

  const emit = (): void => onChange(filter?.value ?? '', search?.value.trim() ?? '');

  let timer: number | undefined;
  search?.addEventListener('input', () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(emit, 350);
  });
  filter?.addEventListener('change', emit);
  reload?.addEventListener('click', emit);
  toggle?.addEventListener('click', () => {
    showPhones = !showPhones;
    try { localStorage.setItem('sana.admin.showPhones', showPhones ? '1' : '0'); } catch { /* ignore */ }
    emit();
  });
}

function busy(btn: HTMLButtonElement, on: boolean, label?: string): void {
  btn.disabled = on;
  if (on) {
    btn.dataset.label = btn.textContent ?? '';
    btn.textContent = label ?? 'جار…';
    btn.style.opacity = '.6';
  } else {
    btn.textContent = btn.dataset.label ?? btn.textContent;
    btn.style.opacity = '';
  }
}

function statusBtns(id: string, current: string, attr: string, num: string): string {
  return STATUSES.map(
    (s) =>
      `<button class="btn ${s.key === current ? '' : 'light'}" ${attr}="${s.key}" data-id="${esc(id)}" data-num="${esc(num)}" ${s.key === current ? 'disabled' : ''}>${esc(s.label)}</button>`,
  ).join('');
}

/* ============ تحديث تلقائي لقائمة الطلبات المعروضة (كل 20 ثانية) ============ */
/** يُضبط أثناء عرض قسم الطلبات ليعيد جلب القائمة فقط دون مسّ شريط البحث. */
let activeReload: (() => Promise<void>) | null = null;
let autoTimer: number | undefined;
/** جلب واحد فقط في كل مرة — يمنع جلباً قديماً من الرسم فوق حالة أحدث. */
let listQueryInFlight = false;
let pendingReload = false;

/** يشغّل التحديث التلقائي لقسم الطلبات الحالي (يتوقف عند تبديل التبويب). */
export function startOrdersAutoRefresh(): void {
  stopOrdersAutoRefresh();
  autoTimer = window.setInterval(() => {
    void activeReload?.();
  }, 20000);
}

/** يوقف التحديث التلقائي (عند تبديل التبويب أو تسجيل الخروج). */
export function stopOrdersAutoRefresh(): void {
  if (autoTimer !== undefined) {
    window.clearInterval(autoTimer);
    autoTimer = undefined;
  }
  activeReload = null;
}

/* ===================== الطلبات الحالية (orders) ===================== */

export async function renderOrdersSection(): Promise<void> {
  const body = $('#adminBody');
  if (!body) return;

  let status = '';
  let search = '';
  let loadSeq = 0;

  body.innerHTML =
    toolbar({ status, search, placeholder: 'بحث برقم الطلب' }) +
    '<div id="adminList"><p class="admin-empty">جار التحميل…</p></div>' +
    '<div class="notice" id="adminNotice"></div>';
  bindToolbar((s, q) => {
    status = s;
    search = q;
    void loadList();
  });

  /** يجلب قائمة الطلبات الداخلية فقط ويرسمها (دون إعادة بناء شريط البحث). */
  const loadList = async (): Promise<void> => {
    const list = $<HTMLElement>('#adminList');
    if (!list) return;
    if (listQueryInFlight) { pendingReload = true; return; }
    const seq = ++loadSeq;
    listQueryInFlight = true;
    try {
      const orders = await listInternalOrders({ status, search });
      if (seq !== loadSeq) return;

      if (!orders.length) {
        list.innerHTML = '<p class="admin-empty">لا توجد طلبات مطابقة.</p>';
        return;
      }

      list.innerHTML = orders
        .map(
          (o) => `
        <div class="admin-row">
          <div class="admin-row-head">
            <strong>#${esc(o.number)}</strong>
            <span class="chip" style="color:${statusColor(o.status)}">${esc(statusLabel(o.status))}</span>
          </div>
          <div class="admin-row-meta">آخر تحديث: ${esc(fmtDate(o.updatedAt || o.createdAt))}</div>
          <div class="admin-row-actions">${statusBtns(o.id, o.status, 'data-order-status', o.number)}</div>
        </div>`,
        )
        .join('');

      list.querySelectorAll<HTMLButtonElement>('[data-order-status]').forEach((b) => {
        b.addEventListener('click', () => {
          const num = b.dataset.num ?? '';
          const oid = b.dataset.id ?? '';
          const next = b.dataset.orderStatus as OrderishStatus | undefined;
          if (!num || !next) return;
          list.querySelectorAll<HTMLButtonElement>('[data-num]').forEach((x) => { if (x.dataset.num === num) x.disabled = true; });
          busy(b, true);
          void setInternalStatusById(oid, num, next)
            .then(async () => {
              toast(`الطلب ${num}: ${statusLabel(next)}`);
              await loadList();
              void renderStatsBar();
            })
            .catch((error: unknown) => {
              list.querySelectorAll<HTMLButtonElement>('[data-num]').forEach((x) => { if (x.dataset.num === num && x !== b) x.disabled = false; });
              busy(b, false);
              toast(error instanceof Error ? error.message : 'تعذر تحديث الطلب');
            });
        });
      });
    } catch (error) {
      if (seq !== loadSeq) return;
      list.innerHTML = `<p class="admin-empty">${esc(error instanceof Error ? error.message : 'تعذر تحميل الطلبات')}</p>`;
    } finally {
      listQueryInFlight = false;
      if (pendingReload) { pendingReload = false; void loadList(); }
    }
  };

  // يُضبط لإعادة الجلب التلقائي (كل 20 ثانية) على القائمة فقط.
  activeReload = loadList;
  await loadList();
}

/* ===================== الطلبات الخارجية (السلة كاملة) ===================== */

export async function renderExtOrdersSection(): Promise<void> {
  const body = $('#adminBody');
  if (!body) return;

  let status = '';
  let search = '';
  let loadSeq = 0;

  body.innerHTML =
    toolbar({ status, search, placeholder: 'بحث برقم الطلب أو الجوال أو الاسم' }) +
    '<div id="adminList"><p class="admin-empty">جار التحميل…</p></div>' +
    '<div class="notice" id="adminNotice"></div>';
  bindToolbar((s, q) => {
    status = s;
    search = q;
    void loadList();
  });

  /** يجلب قائمة الطلبات الخارجية فقط ويرسمها (دون إعادة بناء شريط البحث). */
  const loadList = async (): Promise<void> => {
    const list = $<HTMLElement>('#adminList');
    if (!list) return;
    if (listQueryInFlight) { pendingReload = true; return; }
    const seq = ++loadSeq;
    listQueryInFlight = true;
    try {
      const orders = await listExternalOrders({ status, search });
      if (seq !== loadSeq) return;

      if (!orders.length) {
        list.innerHTML = '<p class="admin-empty">لا توجد طلبات مطابقة.</p>';
        return;
      }

      list.innerHTML = orders.map((o) => orderCardHtml(o)).join('');

      // إخفاء أي صورة مصغّرة تعذّر تحميلها (رابط مكسور) بدل إبقاء مربع فارغ.
      list.querySelectorAll<HTMLImageElement>('img[data-thumb]').forEach((img) => {
        img.addEventListener('error', () => img.remove(), { once: true });
      });

      list.querySelectorAll<HTMLButtonElement>('[data-ext-status]').forEach((b) => {
        b.addEventListener('click', () => {
          const num = b.dataset.num ?? '';
          const oid = b.dataset.id ?? '';
          const next = b.dataset.extStatus as OrderishStatus | undefined;
          if (!num || !next) return;
          list.querySelectorAll<HTMLButtonElement>('[data-num]').forEach((x) => { if (x.dataset.num === num) x.disabled = true; });
          busy(b, true);
          void setExternalStatusById(oid, num, next)
            .then(async () => {
              toast(`الطلب ${num}: ${statusLabel(next)}`);
              await loadList();
              void renderStatsBar();
            })
            .catch((error: unknown) => {
              list.querySelectorAll<HTMLButtonElement>('[data-num]').forEach((x) => { if (x.dataset.num === num && x !== b) x.disabled = false; });
              busy(b, false);
              toast(error instanceof Error ? error.message : 'تعذر تحديث الطلب');
            });
        });
      });

      // تعليم «طُبع» يدوياً (إن طُبع خارج نقطة البيع) — الدالة تمنع التكرار
      list.querySelectorAll<HTMLButtonElement>('[data-ext-printed]').forEach((b) => {
        b.addEventListener('click', () => {
          const num = b.dataset.extPrinted ?? '';
          if (!num) return;
          busy(b, true);
          void markOrderPrinted(num)
            .then(async () => {
              toast(`الطلب ${num}: تم التعليم كمطبوع`);
              await loadList();
            })
            .catch((error: unknown) => {
              busy(b, false);
              toast(error instanceof Error ? error.message : 'تعذر التعليم كمطبوع');
            });
        });
      });
    } catch (error) {
      if (seq !== loadSeq) return;
      list.innerHTML = `<p class="admin-empty">${esc(error instanceof Error ? error.message : 'تعذر تحميل الطلبات')}</p>`;
    } finally {
      listQueryInFlight = false;
      if (pendingReload) { pendingReload = false; void loadList(); }
    }
  };

  // يُضبط لإعادة الجلب التلقائي (كل 20 ثانية) على القائمة فقط.
  activeReload = loadList;
  await loadList();
}

const fmtMoney = (n: number): string =>
  Number.isFinite(n) && n > 0 ? `${n.toFixed(2).replace(/\.00$/, '')} ر.س` : '';

function orderCardHtml(o: ExternalOrder): string {
  const items = o.items.length
    ? o.items
    : [{ name: o.itemName, quantity: o.quantity, allergens: [] as string[], imageUrl: '', unitPrice: 0, itemKind: 'custom' as const, itemRefId: '' }];

  const itemsHtml = items
    .map((it) => {
      const allergens = it.allergens.length ? ` · يحتوي: ${esc(it.allergens.join(' '))}` : '';
      const thumb = it.imageUrl
        ? `<img data-thumb src="${esc(it.imageUrl)}" alt="" class="order-thumb">`
        : '';
      const price = it.unitPrice > 0 ? ` · ${fmtMoney(it.unitPrice)} ×${it.quantity} = ${fmtMoney(it.unitPrice * it.quantity)}` : '';
      return `<div class="order-item">${thumb}<div class="order-item-body"><span>${esc(it.name)} ×${it.quantity}</span><small>${allergens}${price}</small></div></div>`;
    })
    .join('');

  const maps = o.mapsUrl
    ? `<a href="${esc(o.mapsUrl)}" target="_blank" rel="noopener">رابط الخرائط</a>`
    : '';
  const coords =
    o.lat !== null && o.lng !== null
      ? ` · <a href="https://www.google.com/maps?q=${o.lat},${o.lng}" target="_blank" rel="noopener">الإحداثيات</a>`
      : '';

  const moneyLine =
    o.totalAmount > 0
      ? `<div class="admin-row-meta">المجموع: ${fmtMoney(o.subtotal)} + ضريبة ${fmtMoney(o.taxAmount)} (${Math.round(o.taxRate * 100)}٪) = <b>${fmtMoney(o.totalAmount)}</b></div>`
      : '';
  const paymentLine = `<div class="admin-row-meta">الدفع: <b>${o.paymentMethod === 'pay_now' ? 'الدفع الآن' : 'الدفع عند الاستلام'}</b> · ${o.paymentStatus === 'paid' ? '<span class="pay-status-paid">مدفوع</span>' : '<span class="pay-status-unpaid">غير مدفوع</span>'}</div>`;
  const printedLine = o.printedAt
    ? `<div class="admin-row-meta">طُبع ${esc(fmtDate(o.printedAt))}${o.printInvoiceNumber ? ` · فاتورة #${esc(o.printInvoiceNumber)}` : ''}</div>`
    : `<div class="admin-row-meta">لم يُطبع بعد (بانتظار نقطة البيع)</div>`;
  const printBtn = o.printedAt
    ? ''
    : `<button class="btn light" data-ext-printed="${esc(o.number)}">تعليم كمطبوع</button>`;

  return `
    <div class="admin-row">
      <div class="admin-row-head">
        <strong>#${esc(o.number)} · ${esc(o.customerName)}</strong>
        <span class="chip" style="color:${statusColor(o.status)}">${esc(statusLabel(o.status))}</span>
      </div>
      <div class="admin-row-meta">
        ${phoneCell(o.phone)} · ${o.deliveryType === 'pickup' ? 'استلام من المحل' : o.deliveryType === 'car_pickup' ? 'استلام من السيارة 🚗' : 'توصيل'} · ${esc(fmtDate(o.createdAt))}
        · ${items.reduce((sum, it) => sum + it.quantity, 0)} حبة
      </div>
      <div class="order-items">${itemsHtml}</div>
      ${moneyLine}
      ${paymentLine}
      ${printedLine}
      ${o.address ? `<div class="admin-row-meta">${icon('pin')} ${esc(o.address)}${coords}</div>` : ''}
      ${maps ? `<div class="admin-row-meta">${maps}</div>` : ''}
      ${o.notes ? `<div class="admin-row-meta">${icon('warn')} ${esc(o.notes)}</div>` : ''}
      <div class="admin-row-actions">${statusBtns(o.id, o.status, 'data-ext-status', o.number)}${printBtn}</div>
    </div>`;
}

/* ===================== الموظفون (للمدير) ===================== */

export async function renderStaffSection(): Promise<void> {
  const body = $('#adminBody');
  if (!body) return;

  body.innerHTML = `
    <div class="admin-card">
      <h4>إضافة موظف</h4>
      <p class="admin-hint">أدخل بريد حساب موجود مسبقاً في Supabase (Authentication ← Users). سيُمنح صلاحية موظف فوراً.</p>
      <div class="admin-toolbar" style="margin-top:10px;margin-bottom:0">
        <input id="staffEmail" type="email" dir="ltr" placeholder="name@cafe.com" style="flex:1">
        <button class="btn" id="staffAdd" type="button">+ إضافة موظف</button>
      </div>
    </div>
    <div id="staffList"><p class="admin-empty">جار التحميل…</p></div>
    <div class="notice" id="adminNotice"></div>`;

  const list = $<HTMLElement>('#staffList');
  if (!list) return;

  /** يجلب قائمة الموظفين ويرسمها (دون إعادة بناء نموذج الإضافة). */
  const loadStaff = async (): Promise<void> => {
    if (!list) return;
    let staff: StaffRow[];
    try {
      staff = await listStaff();
    } catch (error) {
      list.innerHTML = `<p class="admin-empty">${esc(error instanceof Error ? error.message : 'تعذر تحميل الموظفين')}</p>`;
      return;
    }

    list.innerHTML = staff.length
      ? staff
          .map(
            (s) => `
        <div class="admin-row">
          <div class="admin-row-head">
            <strong>${esc(s.email ?? s.userId)}</strong>
            <span class="chip" style="color:${s.role === 'admin' ? '#2a7191' : '#8a684b'}">${s.role === 'admin' ? 'مدير' : 'موظف'}</span>
          </div>
          <div class="admin-row-actions">
            <button class="btn outline" data-staff-del="${esc(s.userId)}" data-staff-role="${s.role}">إزالة</button>
          </div>
        </div>`,
          )
          .join('')
      : '<p class="admin-empty">لا يوجد موظفون.</p>';

    list.querySelectorAll<HTMLButtonElement>('[data-staff-del]').forEach((b) => {
      b.addEventListener('click', () => {
        const userId = b.dataset.staffDel ?? '';
        const role = b.dataset.staffRole;
        if (!userId) return;
        if (role === 'admin' && !window.confirm('هذا المستخدم مدير. إزالته قد تحرمك من الصلاحية إن كان آخر مدير. المتابعة؟')) return;
        if (role !== 'admin' && !window.confirm('إزالة هذا الموظف؟')) return;
        busy(b, true);
        void removeStaff(userId)
          .then(async () => {
            toast('تمت إزالة الموظف');
            await loadStaff();
          })
          .catch((error: unknown) => {
            busy(b, false);
            notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الإزالة.');
          });
      });
    });
  };

  $('#staffAdd')?.addEventListener('click', () => {
    const input = $<HTMLInputElement>('#staffEmail');
    const email = (input?.value ?? '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      notice('#adminNotice', 'أدخل بريداً إلكترونياً صحيحاً.');
      return;
    }
    const btn = $<HTMLButtonElement>('#staffAdd');
    if (btn) busy(btn, true);
    void addStaff(email)
      .then(async () => {
        toast('تمت إضافة الموظف');
        if (input) input.value = '';
        notice('#adminNotice', '');
        await loadStaff();
      })
      .catch((error: unknown) => {
        notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الإضافة.');
      })
      .finally(() => {
        if (btn) busy(btn, false);
      });
  });

  $('#staffEmail')?.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') $<HTMLButtonElement>('#staffAdd')?.click();
  });

  await loadStaff();
}

/* ===================== سجل تغير الحالات ===================== */

export async function renderAuditSection(): Promise<void> {
  const body = $('#adminBody');
  if (!body) return;
  body.innerHTML = '<p class="admin-empty">جار التحميل…</p>';

  let rows: AuditRow[] = [];
  try {
    rows = await listAudit(120);
  } catch (error) {
    body.innerHTML = `<p class="admin-empty">${esc(error instanceof Error ? error.message : 'تعذر تحميل السجل')}</p>`;
    return;
  }

  const entityLabel = (entity: string): string =>
    entity === 'external_orders' ? 'طلب خارجي' : entity === 'orders' ? 'طلب داخلي' : entity;

  body.innerHTML = rows.length
    ? rows
        .map(
          (r) => `
      <div class="admin-row">
        <div class="admin-row-head">
          <strong>#${esc(r.entityId)} · ${esc(entityLabel(r.entity))}</strong>
          <span class="chip">${esc(statusLabel(r.toStatus ?? ''))}</span>
        </div>
        <div class="admin-row-meta">
          ${esc(statusLabel(r.fromStatus ?? ''))} ← ${esc(statusLabel(r.toStatus ?? ''))}
          · ${esc(r.actorEmail ?? 'غير معروف')}
          · ${esc(fmtDate(r.createdAt))}
        </div>
      </div>`,
        )
        .join('')
    : '<p class="admin-empty">لا توجد عمليات مسجلة بعد.</p>';
}

/* ===================== مطالبات الولاء (للأدمن) ===================== */

export async function renderLoyaltySection(): Promise<void> {
  const body = $('#adminBody');
  if (!body) return;

  let status = '';
  let search = '';

  body.innerHTML =
    toolbar({ status, search, placeholder: 'بحث بالجوال أو رقم الفاتورة' }) +
    '<div id="loyaltyList"><p class="admin-empty">جار التحميل…</p></div>' +
    '<div class="notice" id="adminNotice"></div>';
  bindToolbar((s, q) => {
    status = s;
    search = q;
    void loadList();
  });

  const loadList = async (): Promise<void> => {
    const list = $<HTMLElement>('#loyaltyList');
    if (!list) return;

    let claims: LoyaltyClaim[];
    try {
      claims = await listLoyaltyClaims({ status, search });
    } catch (error) {
      list.innerHTML = `<p class="admin-empty">${esc(error instanceof Error ? error.message : 'تعذر تحميل المطالبات')}</p>`;
      return;
    }

    if (!claims.length) {
      list.innerHTML = '<p class="admin-empty">لا توجد مطالبات ولاء بعد.</p>';
      return;
    }

    const statusChip = (s: LoyaltyClaim['status']): string => {
      const color = s === 'approved' ? '#476b56' : s === 'rejected' ? '#a65448' : '#a8794f';
      const label = s === 'approved' ? 'معتمدة' : s === 'rejected' ? 'مرفوضة' : 'قيد المراجعة';
      return `<span class="chip" style="color:${color}">${label}</span>`;
    };

    list.innerHTML = claims
      .map(
        (c) => `
        <div class="admin-row">
          <div class="admin-row-head">
            <strong dir="ltr">${esc(c.phone)} · فاتورة #${esc(c.invoice)}</strong>
            ${statusChip(c.status)}
          </div>
          <div class="admin-row-meta">
            ${c.branch ? `${icon('pin')} ${esc(c.branch)} · ` : ''}${esc(fmtDate(c.createdAt))}
            ${c.status === 'pending' ? '' : ` · النقاط: ${c.points}`}
          </div>
          ${
            c.status === 'pending'
              ? `<div class="admin-row-actions">
                   <input class="loyalty-points" data-points-for="${esc(c.id)}" type="number" min="0" placeholder="النقاط" style="width:90px;padding:6px 10px;border:1px solid var(--line);border-radius:10px;font:inherit;font-size:12px">
                   <button class="btn" data-loyalty-approve="${esc(c.id)}">اعتماد ومنح</button>
                   <button class="btn outline" data-loyalty-reject="${esc(c.id)}">رفض</button>
                 </div>`
              : ''
          }
        </div>`,
      )
      .join('');

    list.querySelectorAll<HTMLButtonElement>('[data-loyalty-approve]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.loyaltyApprove ?? '';
        if (!id) return;
        const input = list.querySelector<HTMLInputElement>(`[data-points-for="${id}"]`);
        const points = Math.max(0, Math.floor(Number(input?.value ?? '0')) || 0);
        busy(b, true);
        void reviewLoyaltyClaim({ id, approve: true, points })
          .then(async () => {
            toast(`تم اعتماد المطالبة ومنح ${points} نقطة`);
            await loadList();
            void renderStatsBar();
          })
          .catch((error: unknown) => {
            busy(b, false);
            notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الاعتماد.');
          });
      });
    });

    list.querySelectorAll<HTMLButtonElement>('[data-loyalty-reject]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.loyaltyReject ?? '';
        if (!id || !window.confirm('رفض هذه المطالبة؟')) return;
        busy(b, true);
        void reviewLoyaltyClaim({ id, approve: false })
          .then(async () => {
            toast('تم رفض المطالبة');
            await loadList();
            void renderStatsBar();
          })
          .catch((error: unknown) => {
            busy(b, false);
            notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الرفض.');
          });
      });
    });
  };

  await loadList();
}

/* ===================== العروض (للأدمن) ===================== */

let offersCache: Offer[] = [];

export async function renderOffersSection(): Promise<void> {
  const body = $('#adminBody');
  if (!body) return;

  body.innerHTML = `
    <button class="btn" id="addOffer" style="margin-bottom:10px">+ إضافة عرض</button>
    <div id="oForm"></div>
    <div id="offersList"><p class="admin-empty">جار التحميل…</p></div>
    <div class="notice" id="adminNotice"></div>`;

  $('#addOffer')?.addEventListener('click', () => showOfferForm(null));

  const list = $<HTMLElement>('#offersList');
  if (!list) return;

  let offers: Offer[];
  try {
    offers = await adminListOffers();
  } catch (error) {
    list.innerHTML = `<p class="admin-empty">${esc(error instanceof Error ? error.message : 'تعذر تحميل العروض')}</p>`;
    return;
  }
  offersCache = offers;

  list.innerHTML = offers.length
    ? offers.map((o) => `
      <div style="display:flex;gap:10px;border:1px solid var(--line);border-radius:14px;padding:10px 12px;margin-bottom:8px;background:#fffdfa;align-items:center">
        ${o.imageUrl ? `<img src="${esc(o.imageUrl)}" alt="" style="width:52px;height:52px;object-fit:cover;border-radius:10px;flex:none">` : `<div style="width:52px;height:52px;border-radius:10px;background:#f3eee6;display:grid;place-items:center;flex:none;font-size:18px">${icon('tag')}</div>`}
        <div style="flex:1;min-width:0">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:start">
            <strong style="font-size:12px">${esc(o.name)}</strong>
            <span style="font-size:10px;color:${o.active === false ? '#a65448' : '#2a7191'}">${o.active === false ? '○ معطّل' : '● نشط'}</span>
          </div>
          <div style="font-size:11px;color:var(--muted);margin:2px 0">${esc(o.description || '')}</div>
          <div style="font-size:11px;color:var(--muted)">السعر: ${o.price} ر.س</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            <button class="btn light" data-oedit="${o.id}">تعديل</button>
            <button class="btn outline" data-odel="${o.id}">حذف</button>
            <button class="btn light" data-ostock="${o.id}" data-oactive="${o.active === false ? 0 : 1}">${o.active === false ? 'إتاحة' : 'تعطيل'}</button>
          </div>
        </div>
      </div>`).join('')
    : '<p class="admin-empty">لا توجد عروض بعد.</p>';

  list.querySelectorAll<HTMLButtonElement>('[data-oedit]').forEach((b) => {
    b.addEventListener('click', () => {
      const o = offersCache.find((x) => x.id === b.dataset.oedit);
      if (o) showOfferForm(o);
    });
  });
  list.querySelectorAll<HTMLButtonElement>('[data-odel]').forEach((b) => {
    b.addEventListener('click', () => {
      if (!b.dataset.odel || !window.confirm('حذف هذا العرض نهائياً؟')) return;
      busy(b, true);
      void adminDeleteOffer(b.dataset.odel)
        .then(async () => { toast('تم حذف العرض'); await renderOffersSection(); })
        .catch((error: unknown) => { busy(b, false); notice('#adminNotice', error instanceof Error ? error.message : 'تعذر الحذف.'); });
    });
  });
  list.querySelectorAll<HTMLButtonElement>('[data-ostock]').forEach((b) => {
    b.addEventListener('click', () => {
      const id = b.dataset.ostock ?? '';
      const next = b.dataset.oactive !== '1';
      if (!id) return;
      busy(b, true);
      void adminSetOfferActive(id, next)
        .then(async () => { toast(next ? 'العرض متاح الآن' : 'تم تعطيل العرض'); await renderOffersSection(); })
        .catch((error: unknown) => { busy(b, false); notice('#adminNotice', error instanceof Error ? error.message : 'تعذر التحديث.'); });
    });
  });
}

function showOfferForm(o: Offer | null): void {
  const form = $('#oForm');
  if (!form) return;
  form.innerHTML = `
    <div style="border:1px dashed var(--line);border-radius:14px;padding:12px;margin-bottom:12px;background:#fcf9f4">
      <strong style="font-size:12px">${o ? 'تعديل عرض' : 'عرض جديد'}</strong>
      <div class="field" style="margin-top:8px"><label>اسم العرض</label><input id="oName" value="${esc(o?.name ?? '')}" placeholder="عرض القهوة + الكرواسون"></div>
      <div class="field" style="margin-top:8px"><label>الوصف</label><input id="oDesc" value="${esc(o?.description ?? '')}" placeholder="تفاصيل مختصرة"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
        <div class="field"><label>السعر (ر.س)</label><input id="oPrice" type="number" min="0" step="0.5" value="${o?.price ?? 0}"></div>
        <div class="field"><label>ترتيب العرض</label><input id="oSort" type="number" min="0" value="${o?.sortOrder ?? 0}"></div>
      </div>
      <div class="field" style="margin-top:8px"><label>رابط صورة (اختياري)</label><input id="oImage" dir="ltr" value="${esc(o?.imageUrl ?? '')}" placeholder="https://…"></div>
      <label style="display:flex;gap:8px;align-items:center;font-size:12px;margin-top:8px">
        <input id="oActive" type="checkbox" ${o?.active === false ? '' : 'checked'}> عرض نشط (يظهر للعميل)
      </label>
      <div style="display:flex;gap:8px;margin-top:10px">
        <button class="btn" id="saveO">حفظ</button>
        <button class="btn light" id="cancelO">إلغاء</button>
      </div>
    </div>`;

  // تمرير الشاشة إلى النموذج — بدونه يظن المستخدم أن «تعديل»/«إضافة» لا يفعل شيئًا
  // لأنه يُفتح أعلى القائمة بعيدًا عن العنصر المضغوط.
  scrollToElement(form);
  $<HTMLInputElement>('#oName')?.focus({ preventScroll: true });

  $('#cancelO')?.addEventListener('click', () => (form.innerHTML = ''));
  $('#saveO')?.addEventListener('click', async () => {
    const name = ($<HTMLInputElement>('#oName')?.value ?? '').trim();
    const description = ($<HTMLInputElement>('#oDesc')?.value ?? '').trim();
    const imageUrl = ($<HTMLInputElement>('#oImage')?.value ?? '').trim();
    const price = Number(($<HTMLInputElement>('#oPrice')?.value ?? '0'));
    const sortOrder = Number(($<HTMLInputElement>('#oSort')?.value ?? '0'));
    if (!name) { notice('#adminNotice', 'اسم العرض فارغ.'); return; }
    if (imageUrl && !/^https?:\/\//.test(imageUrl)) { notice('#adminNotice', 'رابط الصورة يجب أن يبدأ بـ https://'); return; }
    try {
      await adminUpsertOffer({
        id: o?.id ?? null,
        name,
        description,
        imageUrl,
        price: Number.isFinite(price) && price > 0 ? price : 0,
        active: ($<HTMLInputElement>('#oActive')?.checked ?? true),
        sortOrder: Number.isFinite(sortOrder) ? sortOrder : 0,
      });
      toast(o ? 'تم تحديث العرض' : 'تمت إضافة العرض');
      await renderOffersSection();
    } catch (error) {
      notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الحفظ.');
    }
  });
}

/* ===================== إحصاءات سريعة ===================== */

export async function renderStatsBar(): Promise<void> {
  const box = $('#adminStats');
  if (!box) return;
  let stats: AdminStats;
  try {
    stats = await adminStats();
  } catch {
    box.innerHTML = '';
    return;
  }
  const top = stats.topItems.length
    ? stats.topItems.map((t) => `${esc(t.name)} ×${t.qty}`).join(' · ')
    : '—';
  box.innerHTML = `
    <div class="stat"><b>${stats.pending}</b><span>قيد التحضير</span></div>
    <div class="stat"><b>${stats.ready}</b><span>جاهز</span></div>
    <div class="stat"><b>${stats.today}</b><span>طلب اليوم</span></div>
    <div class="stat"><b>${stats.itemsToday}</b><span>حبة اليوم</span></div>
    <div class="stat wide"><b>الأكثر طلبا (٧ أيام)</b><span>${top}</span></div>`;
}
