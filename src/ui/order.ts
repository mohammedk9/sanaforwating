/**
 * واجهة صفحة الانتظار:
 *  1. بطاقة «متابعة طلبك» (رقم الطلب + الخط الزمني + حالة الطلب).
 *  2. أدوات العرض التجريبي لمحاكاة حالة الطلب.
 *  3. التنقل بين «متابعة الطلب والألعاب» و«نقاط الولاء».
 *  4. نموذج مطالبة الولاء — واجهة فقط في هذه المرحلة (بلا خادم وبلا إضافة نقاط).
 *
 * ملاحظة: منطق الولاء هنا لن يضيف نقاطاً حقيقية؛ النظام الحقيقي يبقى في نظام
 * الولاء الموجود لدى صاحب المشروع، وسيُبنى تدفق المراجعة لاحقاً على الخادم
 * (منع تكرار الفاتورة + حدود المطالبات اليومية). عندها يُفصل هذا إلى ملف مستقل.
 */
import { $, $$, toast, isStandalone } from './dom.ts';
import { icon } from './icons.ts';
import { hasSupabase } from '../env.ts';
import { ensureSession } from '../net/supabase.ts';
import { listMenu, createExternalOrder, getExternalOrderStatus, fetchOrderStatus, extExtraItem, submitLoyaltyClaim, type MenuItem } from '../net/admin.ts';
import { saveOrder, loadSavedOrder, subscribeToOrder, ensureSubscribed, hasCurrentSubscription, playReadySound, showLocalNotification, registerServiceWorker, canSubscribe, pushStatus } from '../net/push.ts';
import { openGame } from './game.ts';
import { renderAdmin } from './admin.ts';

type OrderStatus = 'preparing' | 'ready' | 'delivered' | 'cancelled';
type CartLine = { id: string; name: string; quantity: number };

let pollTimer: number | undefined;
let pollInFlight = false;
let pollOrderNumber = '';
let orderSubmitting = false;
let lookupSubmitting = false;
const CART_KEY = 'sana.cart.v2';
const CUSTOMER_KEY = 'sana.customer.v1';
let cart: CartLine[] = [];

type SavedCustomer = { name: string; phone: string; address: string; notes: string };

function loadCustomer(): SavedCustomer {
  try {
    const raw = localStorage.getItem(CUSTOMER_KEY);
    if (!raw) return { name: '', phone: '', address: '', notes: '' };
    const parsed = JSON.parse(raw) as Partial<SavedCustomer>;
    return {
      name: typeof parsed.name === 'string' ? parsed.name : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
      address: typeof parsed.address === 'string' ? parsed.address : '',
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
    };
  } catch { return { name: '', phone: '', address: '', notes: '' }; }
}

function saveCustomer(customer: SavedCustomer): void {
  try { localStorage.setItem(CUSTOMER_KEY, JSON.stringify(customer)); } catch { /* ignore */ }
}

function normalizePhone(value: string): string {
  const digits = value.replace(/[^\d\u0660-\u0669\u06F0-\u06F9+]/g, '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\s()-]/g, '');
  if (/^\+?966/.test(digits)) return '0' + digits.slice(digits.startsWith('+') ? 4 : 3);
  if (/^00966/.test(digits)) return '0' + digits.slice(5);
  return digits;
}



/** نصوص التنبيه لكل حالة — نفس النصوص في Edge Function ‏push (البيجر الحقيقي). */
const STATUS_ALERT: Record<OrderStatus, { title: string; body: (n: string) => string; toast: string }> = {
  ready: {
    title: 'طلبك جاهز!',
    body: (n) => `طلبك #${n} أصبح جاهزاً للاستلام.`,
    toast: 'طلبك جاهز! تفضل بالاستلام.',
  },
  delivered: {
    title: 'تم التسليم',
    body: (n) => `طلبك #${n} سُلّم — بالعافية عليك.`,
    toast: 'تم تسليم طلبك — بالعافية عليك',
  },
  cancelled: {
    title: 'طلبك ملغي',
    body: (n) => `طلبك #${n} أُلغي — تواصل مع الفريق.`,
    toast: 'تم إلغاء الطلب — تواصل مع الفريق',
  },
  preparing: {
    title: 'قيد التحضير',
    body: (n) => `طلبك #${n} قيد التحضير.`,
    toast: 'طلبك قيد التحضير',
  },
};

/** تنبيه العميل بتغيّر حالة طلبه (محلياً): صوت + إشعار نظام + اهتزاز + عنوان الصفحة. */
function announceStatus(orderNumber: string, status: OrderStatus): void {
  const copy = STATUS_ALERT[status];
  document.title = `${copy.title} — SANA`;
  playReadySound();
  showLocalNotification({
    title: copy.title,
    body: copy.body(orderNumber),
    url: './',
    orderNumber,
    tag: `sana-order-${orderNumber}`,
  });
  try { navigator.vibrate?.(status === 'cancelled' ? [120, 60, 120] : [200, 100, 200]); } catch { /* ignore */ }
  toast(copy.toast);
}

function markReady(orderNumber: string): void {
  announceStatus(orderNumber, 'ready');
  document.body.classList.add('order-ready');

  const readyMsg = $<HTMLElement>('#readyMessage');
  if (readyMsg) readyMsg.style.display = 'block';
}

function stopPolling(): void {
  window.clearInterval(pollTimer);
  pollTimer = undefined;
  disarmWakeLock();
}

async function pollOrderStatus(orderNumber: string): Promise<void> {
  if (!hasSupabase() || pollInFlight || pollOrderNumber !== orderNumber) return;
  pollInFlight = true;
  try {
    await ensureSession();
    if (pollOrderNumber !== orderNumber) return;

    // جرّب الخارجية أولاً (لها رقم 6 أرقام)، ثم الفاتورية (1-99)
    let remote = await getExternalOrderStatus(orderNumber, '');
    if (remote.kind === 'not-found') remote = await fetchOrderStatus(orderNumber);
    if (remote.kind !== 'found' || pollOrderNumber !== orderNumber) return;

    const saved = loadSavedOrder();
    const prev = saved?.number === orderNumber ? saved.status : '';
    const status = remote.status;
    setStatus(status);
    saveOrder(orderNumber, saved?.number === orderNumber ? saved.phone : '', status);

    // تنبيه فوري عند أي تغيّر حقيقي بالحالة (جاهز/تم التسليم/ملغي) — لا يتكرر لنفس الحالة
    if (status !== prev && status !== 'preparing') {
      if (status === 'ready') markReady(orderNumber);
      else announceStatus(orderNumber, status);
    }
    if (status === 'ready' || status === 'delivered' || status === 'cancelled') stopPolling();
  } catch { /* ignore — ستعيد المحاولة */ } finally {
    pollInFlight = false;
  }
}

function startPolling(orderNumber: string): void {
  stopPolling();
  pollOrderNumber = orderNumber;
  void pollOrderStatus(orderNumber);
  pollTimer = window.setInterval(() => {
    void pollOrderStatus(orderNumber);
  }, 15000);
  armWakeLock();
}

/* ------------------------------------------------------------------ */
/*  Wake Lock + إعادة الجلب عند عودة الصفحة                            */
/*  (لا يغني عن Web Push — يمنع تجميد الاستعلام طالما الصفحة مفتوحة)   */
/* ------------------------------------------------------------------ */

type WakeLockSentinelLike = {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
};

let wakeLock: WakeLockSentinelLike | null = null;
let wakeLockWanted = false;

async function armWakeLock(): Promise<void> {
  wakeLockWanted = true;
  const nav = navigator as Navigator & {
    wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
  };
  if (!nav.wakeLock || wakeLock) return;
  if (document.visibilityState !== 'visible') return;
  try {
    wakeLock = await nav.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => {
      wakeLock = null;
      // أُطلق تلقائياً (تقليل طاقة/تبديل تبويب) — أعد الطلب إن بقيت الصفحة مرئية
      if (wakeLockWanted && document.visibilityState === 'visible') void armWakeLock();
    });
  } catch { /* غير مدعوم/مرفوض — يُكتفى بالاستعلام الدوري */ }
}

function disarmWakeLock(): void {
  wakeLockWanted = false;
  const lock = wakeLock;
  wakeLock = null;
  if (lock) void lock.release().catch(() => undefined);
}

// عند عودة العميل للصفحة (فكّ قفل الشاشة/تبديل تبويب): أعد طلب القفل
// واجلب الحالة فوراً بدل انتظار دورة الـ15 ثانية — فقد تغيّرت أثناء غيابه.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (wakeLockWanted) void armWakeLock();
  // إن توقّف المؤقّت (خطأ شبكة مثلاً) أعد تشغيله ثم اجلب فوراً؛
  // وإلا اكتفِ بالجلب الفوري — منعاً لحلقة إعادة تشغيل عند كل عودة.
  if (pollOrderNumber && pollTimer === undefined) startPolling(pollOrderNumber);
  else if (pollOrderNumber) void pollOrderStatus(pollOrderNumber);
});

/** هل الجهاز Apple (آيفون/آيباد)؟ iOS < 16.4 أو دون تثبيت = لا Web Push. */
function isAppleMobile(): boolean {
  const ua = navigator.userAgent;
  const iOs = /iP(hone|ad|od)/.test(ua);
  const iPadOs13 = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return iOs || iPadOs13;
}

/** زر إرشاد آيفون: ثبّت التطبيق على الشاشة الرئيسية لتفعيل إشعارات الطلب. */
function renderAppleInstallHint(): void {
  if (!isAppleMobile() || isStandalone()) return;
  const card = $('#orderCard');
  if (!card || $('#appleInstallHint')) return;
  const hint = document.createElement('div');
  hint.id = 'appleInstallHint';
  hint.className = 'hint';
  hint.style.marginTop = '8px';
  hint.innerHTML =
    '📱 لتفعيل إشعارات الطلب على آيفون: اضغط زر <strong>المشاركة</strong> ثم اختر <strong>«إضافة إلى الشاشة الرئيسية»</strong>، ثم افتح التطبيق من الشاشة الرئيسية وفعّل البيجر.';
  card.appendChild(hint);
}

/** يحدّث شارة الحالة والخط الزمني ورسالة الجاهزية في بطاقة الطلب. */
function setStatus(status: OrderStatus): void {
  const card = $('#orderCard');
  const badge = $('#statusBadge');
  const hint = $('#statusHint');
  const steps = $$<HTMLElement>('.step');
  const icons = $$<HTMLElement>('.step-icon');

  card?.classList.toggle('ready', status === 'ready' || status === 'delivered');
  card?.classList.toggle('cancelled', status === 'cancelled');
  if (badge) badge.className = 'status' + (status === 'ready' ? ' ready' : '');

  // شريط التقدم: 33% تحضير، 66% جاهز، 100% تم التسليم، ملغي يجمّده ويلوّنه
  const pct = status === 'delivered' ? 100 : status === 'ready' ? 66 : 33;
  const fill = $<HTMLElement>('#orderProgressFill');
  const bar = $<HTMLElement>('#orderProgress');
  if (fill) fill.style.width = `${pct}%`;
  if (bar) bar.setAttribute('aria-valuenow', String(pct));
  card?.classList.toggle('is-cancelled-bar', status === 'cancelled');

  if (status === 'delivered') {
    if (badge) badge.textContent = 'تم التسليم';
    if (hint) hint.textContent = 'تم تسليم طلبك — بالعافية عليك';
    steps[0].className = 'step done';
    steps[1].className = 'step done';
    steps[2].className = 'step done';
    if (icons[1]) icons[1].innerHTML = icon('check');
    if (icons[2]) icons[2].innerHTML = icon('check');
  } else if (status === 'ready') {
    if (badge) badge.textContent = 'جاهز للاستلام';
    if (hint) hint.textContent = 'تفضل إلى نقطة الاستلام';
    steps[0].className = 'step done';
    steps[1].className = 'step done';
    steps[2].className = 'step current';
    if (icons[1]) icons[1].innerHTML = icon('check');
    if (icons[2]) icons[2].innerHTML = icon('check');
  } else if (status === 'cancelled') {
    if (badge) badge.textContent = 'ملغي';
    if (hint) hint.textContent = 'تم إلغاء الطلب — تواصل مع الفريق';
    steps[0].className = 'step done';
    steps[1].className = 'step';
    steps[2].className = 'step';
    if (icons[1]) icons[1].innerHTML = icon('close');
    if (icons[2]) icons[2].innerHTML = icon('spark');
  } else {
    if (badge) badge.textContent = 'قيد التحضير';
    if (hint) hint.textContent = 'يتم تجهيز طلبك الآن';
    steps[0].className = 'step done';
    steps[1].className = 'step current';
    steps[2].className = 'step';
    if (icons[1]) icons[1].innerHTML = icon('coffee');
    if (icons[2]) icons[2].innerHTML = icon('spark');
  }
}

type ViewName = 'order' | 'menu' | 'games' | 'sana' | 'loyalty' | 'account' | 'admin' | 'weeklyRank';

/** ترتيب تبويبات التنقل — يُستخدم لاتجاه حركة الدخول (أماماً/خلافاً). */
const VIEW_ORDER: ViewName[] = ['order', 'menu', 'games', 'sana', 'loyalty', 'account', 'weeklyRank', 'admin'];
let currentView: ViewName = 'order';
let navFadeTimer: number | undefined;

function applyView(which: ViewName): void {
  const isLoyalty = which === 'loyalty';
  const isAccount = which === 'account';
  const isOrder = which === 'order';
  const isMenu = which === 'menu';
  const isSana = which === 'sana';
  const isGames = which === 'games';
  const isAdmin = which === 'admin';
  const isWeeklyRank = which === 'weeklyRank';
  const inGames = isGames || isSana || isWeeklyRank;

  $('#homeView')?.classList.toggle('hidden', !isOrder);
  $('#menuView')?.classList.toggle('hidden', !isMenu);
  $('#gamesView')?.classList.toggle('hidden', !isGames);
  $('#sanaGamesView')?.classList.toggle('hidden', !isSana);
  $('#loyaltyView')?.classList.toggle('active', isLoyalty);
  $('#accountView')?.classList.toggle('active', isAccount);
  $('#adminView')?.classList.toggle('active', isAdmin);
  $('#weeklyRankView')?.classList.toggle('active', isWeeklyRank);
  $('#navOrder')?.classList.toggle('active', isOrder);
  $('#navMenu')?.classList.toggle('active', isMenu);
  $('#navGames')?.classList.toggle('active', inGames);
  $('#navSanaGames')?.classList.toggle('active', isSana);
  $('#navLoyalty')?.classList.toggle('active', isLoyalty);
  $('#navAccount')?.classList.toggle('active', isAccount);
  // لا يوجد زر إدارة في الترويسة (الزر الدائري العلوي للوضع الليلي).

  // إعادة تشغيل حركة الدخول على المشهد الجديد صراحةً (تعمل عند كل تبديل)
  const shown = isOrder ? $('#homeView') : isMenu ? $('#menuView') : isGames ? $('#gamesView')
    : isSana ? $('#sanaGamesView') : isLoyalty ? $('#loyaltyView') : isAccount ? $('#accountView')
    : isAdmin ? $('#adminView') : $('#weeklyRankView');
  const shownEl = shown as HTMLElement | null;
  if (shownEl) {
    shownEl.style.animation = 'none';
    void shownEl.offsetHeight; // إعادة تدفق لإعادة تشغيل الحركة
    shownEl.style.animation = '';
  }
  if (isSana) {
    // ننتظر إظهار الصفحة حتى يتوفر العنصر ثم نرسم اللعبة
    requestAnimationFrame(() => openGame('sanaGameArt', 'sana'));
  }
}

/** التبديل بين الصفحات: الرئيسية (متابعة الطلب)، المنيو/الطلب، جرّب ألعابنا، ألعاب سَنا، الولاء، الحساب، الرانك الأسبوعي. */
export function showView(which: ViewName): void {
  if (which === currentView) return;
  const backward = VIEW_ORDER.indexOf(which) < VIEW_ORDER.indexOf(currentView);
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  currentView = which;

  const swap = (): void => {
    // تصفير التمرير أثناء الذوبان حتى لا يرتد المشهد المعروض من الأسفل
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.body.classList.toggle('nav-back', backward);
    applyView(which);
    document.body.classList.remove('nav-fading');
  };

  if (reduce) { swap(); return; }

  // ذوبان خفيف للمحتوى الحالي ثم التبديل والدخول بانزلاق اتجاهي
  document.body.classList.add('nav-fading');
  window.clearTimeout(navFadeTimer);
  navFadeTimer = window.setTimeout(swap, 150);
}

export function showMenuView(): void {
  showView('menu');
  renderMenuGrid();
}

let menuItemsCache: MenuItem[] = [];
let menuLoaded = false;

/** شبكة منتجات: الضغط يضيف للسلة (بدون خيار منتج من المنيو كواجهة). */
export function renderMenuGrid(): void {
  const grid = $('#menuGrid');
  const note = $('#menuNote');
  if (!grid) return;
  const paint = (): void => {
    grid.innerHTML = menuItemsCache.map((it) => `<button class="menu-card" data-menu-id="${escHtml(it.id)}" type="button">
      <span class="menu-img">${it.imageUrl ? `<img src="${escHtml(it.imageUrl)}" alt="${escHtml(it.name)}" loading="lazy" decoding="async" width="170" height="118">` : icon('coffee', 'ico ico-lg')}</span>
      <span class="menu-name">${escHtml(it.name)}</span>
      <span class="menu-desc">${escHtml(it.description || '')}</span>
      <span class="menu-price">${it.price ? `${it.price} ر.س` : ''}${it.allergens?.length ? ` · يحتوي: ${it.allergens.join('، ')}` : ''}</span>
    </button>`).join('');
    // صورة مكسورة (رابط قديم أو محذوف من الـ Storage) ⇒ نعيد العنصر النائب
    // بدل مربع رمادي فارغ، مع إبقاء باقي البطاقة كما هي.
    grid.querySelectorAll<HTMLImageElement>('.menu-img img').forEach((img) => {
      img.addEventListener(
        'error',
        () => {
          const holder = img.parentElement;
          if (holder) holder.innerHTML = icon('coffee', 'ico ico-lg');
        },
        { once: true },
      );
    });
    if (note) note.textContent = menuItemsCache.length ? `${menuItemsCache.length} منتج — الضغط يضيفه للسلة.` : 'لا توجد منتجات بعد.';
  };
  if (menuLoaded) { paint(); return; }
  void listMenu().then((data) => {
    menuItemsCache = data;
    menuLoaded = true;
    paint();
  });
}

function loadCart(): void {
  try {
    const raw = localStorage.getItem(CART_KEY);
    if (!raw) { cart = []; return; }
    const arr = JSON.parse(raw) as CartLine[];
    cart = Array.isArray(arr) ? arr.filter((l) => l && l.id && l.name) : [];
  } catch { cart = []; }
}
function saveCart(): void {
  try { localStorage.setItem(CART_KEY, JSON.stringify(cart.slice(0, 30))); } catch { /* ignore */ }
  window.dispatchEvent(new Event('sana:cart-change'));
}
export function addToCart(id: string, name: string): void {
  const line = cart.find((l) => l.id === id);
  if (line) line.quantity = Math.min(Math.max(line.quantity + 1, 1), 20);
  else cart.push({ id, name, quantity: 1 });
  saveCart();
  void renderCart();
  toast('أُضيف إلى السلة — ' + name);
}
export function setCartQty(id: string, qty: number): void {
  const i = cart.findIndex((l) => l.id === id);
  if (i < 0) return;
  if (qty <= 0) cart.splice(i, 1);
  else cart[i].quantity = Math.min(Math.max(qty, 1), 20);
  saveCart();
  void renderCart();
}
export function removeFromCart(id: string): void {
  cart = cart.filter((l) => l.id !== id);
  saveCart();
  void renderCart();
}
export function cartCount(): number { return cart.reduce((a, l) => a + l.quantity, 0); }
export function cartLines(): CartLine[] { return [...cart]; }

function cartTotal(priceOf: (id: string) => number): number {
  return cart.reduce((s, l) => s + (priceOf(l.id) || 0) * l.quantity, 0);
}

export function renderCart(): void {
  loadCart();
  const box = $('#cartBox');
  const countEl = $('#cartCount');
  if (countEl) countEl.textContent = String(cartCount());
  if (!box) return;
  if (!cart.length) {
    box.innerHTML = `<div style="font-size:11px;color:var(--muted)">السلة فارغة — اضغط أي منتج لإضافته.</div>`;
    return;
  }
  const priceOf = (id: string): number => menuItemsCache.find((m) => m.id === id)?.price ?? 0;
  const lines = cart.map((l) => `<div class="cart-line">
      <span class="cart-name">${escHtml(l.name)}</span>
      <span class="cart-controls">
        <button class="cart-btn" data-cart-minus="${escHtml(l.id)}" aria-label="إنقاص كمية ${escHtml(l.name)}">−</button>
        <span class="cart-qty" aria-label="الكمية">${l.quantity}</span>
        <button class="cart-btn" data-cart-plus="${escHtml(l.id)}" aria-label="زيادة كمية ${escHtml(l.name)}">+</button>
        <button class="cart-del" data-cart-remove="${escHtml(l.id)}" aria-label="حذف ${escHtml(l.name)} من السلة">حذف</button>
      </span>
      <span class="cart-line-total">${priceOf(l.id) ? (priceOf(l.id) * l.quantity).toFixed(2).replace(/\.00$/, '') + ' ر.س' : ''}</span>
    </div>`).join('');
  const total = cartTotal(priceOf);
  box.innerHTML = lines + `<div style="display:flex;justify-content:space-between;margin-top:8px;font-weight:700"><span>المجموع</span><span>${total ? total.toFixed(2).replace(/\.00$/, '') + ' ر.س' : 'يُحسب في الموقع'}</span></div>`;
  box.querySelectorAll<HTMLElement>('[data-cart-plus]').forEach((b) => b.addEventListener('click', () => setCartQty(b.dataset.cartPlus!, (cart.find((l) => l.id === b.dataset.cartPlus)?.quantity ?? 0) + 1)));
  box.querySelectorAll<HTMLElement>('[data-cart-minus]').forEach((b) => b.addEventListener('click', () => setCartQty(b.dataset.cartMinus!, (cart.find((l) => l.id === b.dataset.cartMinus)?.quantity ?? 0) - 1)));
  box.querySelectorAll<HTMLElement>('[data-cart-remove]').forEach((b) => b.addEventListener('click', () => removeFromCart(b.dataset.cartRemove!)));
}


/** نموذج مطالبة الولاء — العميل يرسل الفاتورة والجوال فقط، والحساب في التطبيق الآخر. */
function initLoyaltyForm(): void {
  const phoneInput = $<HTMLInputElement>('#phoneInput');
  const invoiceInput = $<HTMLInputElement>('#invoiceInput');
  const claimBtn = $<HTMLButtonElement>('#claimBtn');
  const notice = $('#claimNotice');
  if (!phoneInput || !invoiceInput || !claimBtn || !notice) return;

  let submittedToday = false;

  const showNotice = (msg: string, kind: 'success' | 'error'): void => {
    notice.className = 'notice show ' + kind;
    notice.textContent = msg;
  };
  const setBusy = (busy: boolean): void => {
    claimBtn.disabled = busy || submittedToday;
    claimBtn.textContent = busy ? 'جارٍ الإرسال…' : submittedToday ? 'تم الإرسال اليوم' : 'إرسال طلب إضافة النقاط';
  };

  // تعبئة الجوال المحفوظ من طلب سابق (نفس الجهاز فقط)
  const saved = loadCustomer();
  if (saved.phone && !phoneInput.value) phoneInput.value = saved.phone;

  claimBtn.addEventListener('click', async () => {
    if (claimBtn.disabled) return;
    const invoice = (invoiceInput.value ?? '').trim().replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => {
      const code = d.charCodeAt(0);
      return String(code >= 0x06F0 ? code - 0x06F0 : code - 0x0660);
    });
    const phone = normalizePhone(phoneInput.value ?? '');
    notice.className = 'notice';

    if (!/^\d{1,10}$/.test(invoice)) {
      showNotice('رقم الفاتورة مطلوب (أرقام فقط، حتى 10 أرقام).', 'error');
      invoiceInput.focus();
      return;
    }
    if (!/^05\d{8}$/.test(phone)) {
      showNotice('أدخل رقم جوال سعودي صحيح يبدأ بـ 05 (10 أرقام).', 'error');
      phoneInput.focus();
      return;
    }
    if (!hasSupabase()) {
      showNotice('خدمة الولاء غير متاحة الآن — تحقق من الاتصال وحاول لاحقاً.', 'error');
      return;
    }

    setBusy(true);
    try {
      const reason = await submitLoyaltyClaim(phone, invoice, null);
      if (reason) {
        const messages: Record<string, string> = {
          'invalid-phone': 'رقم الجوال غير صحيح.',
          'invalid-invoice': 'رقم الفاتورة غير صحيح.',
          duplicate: 'سبق إرسال هذه الفاتورة لهذا الجوال — لا يمكن تكرارها.',
          'already-submitted-today': 'أُرسلت فاتورة اليوم لهذا الجوال — يمكنك الإرسال مرة أخرى غداً.',
          'rate-limited': 'أُرسلت فاتورة اليوم لهذا الجوال — يمكنك الإرسال مرة أخرى غداً.',
        };
        if (reason === 'already-submitted-today' || reason === 'duplicate') submittedToday = true;
        showNotice(messages[reason] ?? 'تعذّر إرسال الطلب — حاول مرة أخرى.', 'error');
        return;
      }
      submittedToday = true;
      showNotice('تم استلام فاتورتك اليوم — سيتم احتساب نقاطها في نظام الولاء.', 'success');
      invoiceInput.value = '';
      invoiceInput.disabled = true;
      const customer = loadCustomer();
      saveCustomer({ ...customer, phone });
    } catch {
      showNotice('تعذّر إرسال الطلب الآن — تحقق من الاتصال وحاول مرة أخرى.', 'error');
    } finally {
      setBusy(false);
    }
  });
}

/** تهيئة كل أحداث صفحة الانتظار. تُستدعى مرة واحدة من نقطة الدخول. */
export function initOrderView(): void {
  void registerServiceWorker();

  // استعادة طلب سابق (لو أغلق العميل وعاد)
  const saved = loadSavedOrder();
  const savedNum = $('#orderNumber');
  const savedInput = $<HTMLInputElement>('#orderInput');
  if (saved?.number) {
    if (savedNum) savedNum.textContent = saved.number;
    if (savedInput) savedInput.value = saved.number;
    if (saved.status === 'ready') {
      setStatus('ready');
      markReady(saved.number);
    } else if (saved.status === 'delivered') {
      setStatus('delivered');
    } else if (saved.status === 'cancelled') {
      setStatus('cancelled');
    } else {
      startPolling(saved.number);
    }
    renderNotifyButton(); // زر «تفعيل إشعارات الجاهزية»
    renderAppleInstallHint();
    // فقط تحقق من الاشتراك الحالي دون طلب إذن: الزر نفسه يطلب الإذن من ضغطة العميل
    if (saved.number && saved.status !== 'ready' && saved.status !== 'delivered' && saved.status !== 'cancelled') {
      void ensureSubscribed(saved.number, saved.phone ?? '').then(() => renderNotifyButton()).catch(() => undefined);
    }
  }

  // زر «تفعيل إشعارات الجاهزية» — يظهر مرة واحدة عند توفر رقم طلب
  function renderNotifyButton(): void {
    let btn = $<HTMLButtonElement>('#notifyEnableBtn');
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'notifyEnableBtn';
      btn.className = 'btn light notify-btn';
      btn.style.marginTop = '10px';
      btn.style.width = '100%';
      const card = $('#orderCard');
      card?.appendChild(btn);
    }
    const st = pushStatus();
    // لا نثق بالعلامة المحلية وحدها: الزر يبدأ مفعّلًا للضغط، ثم يتحول
    // تلقائيًا إلى «مفعّل» فقط إن ثبت أن اشتراك المتصفح الحالي صالح وبالمفتاح الحالي.
    btn.classList.remove('is-subscribed', 'needs-renew');
    if (!st.supported) {
      btn.textContent = '🔔 البيجر المحلي مفعّل تلقائياً — رنين وإشعار عند تغيّر حالة الطلب (أبقِ الصفحة مفتوحة)';
      btn.disabled = true;
    } else {
      btn.textContent = '🔔 فعّل إشعارات جاهزية الطلب — اضغط ثم اختر «السماح»';
      btn.disabled = false;
    }
    if (st.supported) {
      void hasCurrentSubscription().then((current) => {
        if (current) {
          btn.disabled = true;
          btn.classList.add('is-subscribed');
          btn.textContent = '🔔 الإشعارات مفعّلة — سننبّهك عند الجاهزية حتى بعد إغلاق الصفحة';
        }
      }).catch(() => undefined);
    }
    btn.onclick = async () => {
      const num = $('#orderNumber')?.textContent?.trim() ?? '';
      if (!num) return;
      btn!.textContent = 'جارٍ التفعيل…';
      btn.disabled = true;
      const ok = await subscribeToOrder(num, loadSavedOrder()?.phone ?? '');
      renderNotifyButton();
      toast(ok ? 'تم تفعيل البيجر — سيصلك إشعار عند الجاهزية حتى بعد إغلاق الصفحة' : 'لم يُفعَّل الإشعار — الحالة تُحدَّث كل 15 ثانية مع رنين محلي');
    };
  }
  // عرض/تفعيل زر عند العرض الأولي وحالته
  window.addEventListener('load', () => renderNotifyButton());


  // عرض حالة الطلب بعد إدخال رقم الطلب (حقيقية إن كانت Supabase مضبوطة)
  const lookupBtn = $<HTMLButtonElement>('#lookupBtn');
  const runLookup = async (): Promise<void> => {
    if (lookupSubmitting) return;
    // تطبيع الأرقام العربية (٠١٢٣ / ۰۱۲۳) إلى لاتينية قبل التحقق — وإلا رُفض رقم صحيح شكلياً
    const rawValue = ($<HTMLInputElement>('#orderInput')?.value ?? '')
      .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
      .trim();
    if (!/^\d{1,12}$/.test(rawValue)) {
      toast('أدخل رقم الطلب (من 1 إلى 99 للفواتير).');
      return;
    }
    // تطبيع: «0001» و«01» و«1» كلها تعني الفاتورة رقم 1
    const value = rawValue.replace(/^0+/, '') || '0';
    if (!hasSupabase()) {
      toast('خدمة التتبع غير متاحة الآن — تحقق من الاتصال وحاول لاحقاً.');
      return;
    }

    lookupSubmitting = true;
    if (lookupBtn) {
      lookupBtn.disabled = true;
      lookupBtn.textContent = 'جارٍ البحث…';
    }
    try {
      await ensureSession();
      // الخارجية أولاً ثم الفاتورية؛ عند خطأ شبكة نعيد المحاولة مرة واحدة
      let remote = await getExternalOrderStatus(value, '');
      if (remote.kind === 'not-found') remote = await fetchOrderStatus(value);
      if (remote.kind === 'error') {
        await new Promise((r) => window.setTimeout(r, 700));
        remote = await getExternalOrderStatus(value, '');
        if (remote.kind === 'not-found') remote = await fetchOrderStatus(value);
      }
      if (remote.kind === 'error') {
        toast('تعذّر الاتصال بالخادم — تحقق من الإنترنت وحاول مرة أخرى.');
        return;
      }
      if (remote.kind === 'not-found') {
        stopPolling();
        toast('لا يوجد طلب بهذا الرقم — تحقق من الرقم وحاول مرة أخرى.');
        return;
      }
      const status = remote.status;
      const orderNumber = $('#orderNumber');
      if (orderNumber) orderNumber.textContent = value;
      setStatus(status);
      saveOrder(value, loadSavedOrder()?.phone ?? '', status);
      if (status === 'ready' || status === 'delivered' || status === 'cancelled') {
        stopPolling();
      } else {
        startPolling(value);
      }
      if (status === 'ready') {
        markReady(value);
        toast('طلبك جاهز!');
      } else if (status === 'delivered') {
        toast('تم تسليم طلبك');
      } else if (status === 'cancelled') {
        toast('الطلب ملغي — تواصل مع الفريق');
      } else {
        toast('طلبك قيد التحضير');
      }
      renderNotifyButton();
      renderAppleInstallHint();
      // تحقق فقط من الاشتراك الحالي (دون طلب إذن صامت) — الزر يطلب الإذن من ضغطته
      if (status !== 'ready' && status !== 'delivered' && status !== 'cancelled') {
        void ensureSubscribed(value, loadSavedOrder()?.phone ?? '').then(() => renderNotifyButton()).catch(() => undefined);
      }
    } catch {
      toast('تعذّر جلب حالة الطلب — تحقق من الاتصال وحاول مرة أخرى.');
    } finally {
      lookupSubmitting = false;
      if (lookupBtn) {
        lookupBtn.disabled = false;
        lookupBtn.textContent = 'عرض حالة الطلب';
      }
    }
  };
  lookupBtn?.addEventListener('click', () => { void runLookup(); });
  $<HTMLInputElement>('#orderInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void runLookup();
    }
  });

  // التنقل بين الصفحات المنفصلة — الشريط السفلي
  $('#navOrder')?.addEventListener('click', () => showView('order'));
  // «اطلب الآن» يفتح صفحة المنيو المستقلة (menu.html) التي تعرض المنتجات الحقيقية وتتيح الطلب والتتبع
  // ذوبان خفيف قبل المغادرة حتى يبدو الانتقال انزلاقياً لا قفزة صفحة جديدة
  const goMenu = (hash = ''): void => {
    const url = new URL('menu' + hash, window.location.href).href;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { window.location.href = url; return; }
    document.body.classList.add('nav-fading');
    window.setTimeout(() => { window.location.href = url; }, 160);
  };
  $('#navMenu')?.addEventListener('click', () => goMenu());
  // «العروض» يفتح صفحة المنيو عند قسم العروض مباشرة
  $('#navOffers')?.addEventListener('click', () => goMenu('#sec-offers'));
  $('#navGames')?.addEventListener('click', () => showView('games'));
  $('#navSanaGames')?.addEventListener('click', () => showView('sana'));
  $('#navLoyalty')?.addEventListener('click', () => showView('loyalty'));
  $('#navAccount')?.addEventListener('click', () => showView('account'));
  $('#sideGameBtn')?.addEventListener('click', () => showView('games'));
  $('#homeGamesBtn')?.addEventListener('click', () => showView('games'));
  $('#homeGamesTile')?.addEventListener('click', () => showView('games'));

  $('#menuGrid')?.addEventListener('click', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-menu-id]');
    if (!card?.dataset.menuId) return;
    const item = menuItemsCache.find((m) => m.id === card.dataset.menuId);
    if (!item) return;
    addToCart(item.id, item.name);
    card.classList.toggle('selected', true);
    window.setTimeout(() => card.classList.remove('selected'), 400);
    $('#cartBox')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  initLoyaltyForm();
  initExternalOrderForm();

  // رابط مباشر لصفحة الألعاب (من شريط المنيو السفلي: ‎./#games‎)
  const openFromHash = (): void => {
    if (location.hash === '#games') showView('games');
    else if (location.hash === '#loyalty') showView('loyalty');
    else if (location.hash === '#account') showView('account');
    else if (location.hash === '#rank') showView('weeklyRank');
    else if (location.hash === '#admin') {
      // الدخول المباشر للوحة الإدارة (زرها مخفي من صفحة الحساب) — نفس تهيئة الزر السابق تمامًا
      showView('admin');
      void renderAdmin();
    }
  };
  window.addEventListener('hashchange', openFromHash);
  openFromHash();
}

/** نموذج الطلب الخارجي: سلة منتجات (بدون خيار منتج من المنيو) + نوع + عنوان + موقع. */
function initExternalOrderForm(): void {
  const btn = $<HTMLButtonElement>('#externalOrderBtn');
  if (!btn) return;

  // بوابة الطلب: رقم جوال صحيح + (للتوصيل: موقع عبر GPS أو تفاصيل مكتوبة يدوياً) —
  // الاستلام من المحل لا يحتاج موقعاً أصلاً، فلا يُحجب بتعطّل GPS/رفض الإذن.
  const phoneInput = $<HTMLInputElement>('#extPhone');
  const addressInput = $<HTMLInputElement>('#extAddress');
  const detailsInput = $<HTMLInputElement>('#extLocDetails');
  const mapsInput = $<HTMLInputElement>('#extMaps');
  const typeSelect = $<HTMLSelectElement>('#extDeliveryType');
  /** تحليل يدوي: «24.7136, 46.6753» مكتوبة في حقل العنوان عند تعذّر GPS. */
  const parseCoords = (s: string): { lat: number; lng: number } | null => {
    const m = s.trim().match(/^(-?\d{1,3}(?:\.\d+)?)\s*[,،]\s*(-?\d{1,3}(?:\.\d+)?)$/);
    if (!m) return null;
    const la = Number(m[1]), lo = Number(m[2]);
    return la >= -90 && la <= 90 && lo >= -180 && lo <= 180 ? { lat: la, lng: lo } : null;
  };
  /** استخراج الإحداثيات من أي رابط خرائط مُلصق — بديل يدوي كامل عن GPS. */
  const coordsFromMapsUrl = (s: string): { lat: number; lng: number } | null => {
    const text = String(s || '').trim();
    if (!text) return null;
    const valid = (la: number, lo: number) =>
      Number.isFinite(la) && Number.isFinite(lo) && la >= -90 && la <= 90 && lo >= -180 && lo <= 180 && !(la === 0 && lo === 0)
        ? { lat: la, lng: lo } : null;
    // ?q=24.71,46.67 / ?ll=… / ?center=… / ?destination=… / ?query=… / ‏@24.71,46.67,17z
    let m = text.match(/[?&](?:q|ll|center|destination|query|daddr)=(-?\d{1,3}(?:\.\d+)?)\s*[,،]\s*(-?\d{1,3}(?:\.\d+)?)/i);
    if (m) { const c = valid(Number(m[1]), Number(m[2])); if (c) return c; }
    m = text.match(/@(-?\d{1,3}(?:\.\d+)?)\s*[,،]\s*(-?\d{1,3}(?:\.\d+)?)/);
    if (m) { const c = valid(Number(m[1]), Number(m[2])); if (c) return c; }
    // ‏/place/…/@lat,lng أو ‏/search/lat,lng أو ‏/dir/…/lat,lng
    m = text.match(/\/[^/\s]*?(-?\d{1,3}(?:\.\d+)?)\s*[,،]\s*(-?\d{1,3}(?:\.\d+)?)(?:\/|\?|#|$)/);
    if (m) { const c = valid(Number(m[1]), Number(m[2])); if (c) return c; }
    return null;
  };
  let lat: number | null = null;
  let lng: number | null = null;
  const currentCoords = (): { lat: number; lng: number } | null => {
    if (lat !== null && lng !== null) return { lat, lng };
    const fromAddr = parseCoords(addressInput?.value ?? '');
    if (fromAddr) return fromAddr;
    const fromDetails = parseCoords(detailsInput?.value ?? '');
    if (fromDetails) return fromDetails;
    return coordsFromMapsUrl(mapsInput?.value ?? '');
  };
  /** توصيلاً كان أم استلاماً: هل عرّف العميل موقعه بأي طريقة؟ */
  const hasLocation = (): boolean => {
    if (currentCoords()) return true;
    const details = (detailsInput?.value ?? '').trim();
    if (details.length >= 8) return true; // تفاصيل مكتوبة كافية للتوصيل/التواصل
    return (addressInput?.value ?? '').trim().length >= 8;
  };
  const isPickup = (): boolean => (typeSelect?.value ?? 'delivery') === 'pickup' || (typeSelect?.value ?? 'delivery') === 'car_pickup';
  const syncGate = (): void => {
    const okPhone = /^05\d{8}$/.test(normalizePhone(phoneInput?.value ?? ''));
    const okLoc = isPickup() || hasLocation();
    $('#extPhoneHint')?.classList.toggle('show', !okPhone);
    btn.disabled = !okPhone || !okLoc;
    btn.title = !okPhone ? 'أدخل رقم جوال صحيح (05 + 8 أرقام) لتأكيد الطلب'
      : !okLoc ? 'حدّد موقعك عبر «موقعي الحالي (GPS)» أو اكتب تفاصيل الموقع يدوياً — أو اختر الاستلام من المحل' : '';
  };
  phoneInput?.addEventListener('input', syncGate);
  addressInput?.addEventListener('input', syncGate);
  detailsInput?.addEventListener('input', syncGate);
  mapsInput?.addEventListener('input', syncGate);
  typeSelect?.addEventListener('change', syncGate);

  // زر «البديل اليدوي»: يفتح/يغلق حقل تفاصيل الموقع، ويُفتح تلقائياً عند فشل GPS أو رفض إذنه.
  const manualBtn = $<HTMLButtonElement>('#manualLocBtn');
  const manualBox = $<HTMLElement>('#manualLocBox');
  const openManualLocation = (open = true): void => {
    if (!manualBox) return;
    manualBox.hidden = !open;
    manualBtn?.setAttribute('aria-expanded', String(open));
  };
  manualBtn?.addEventListener('click', () => {
    const willOpen = manualBox ? manualBox.hidden !== false : true;
    openManualLocation(willOpen);
    if (willOpen) detailsInput?.focus();
  });
  // لصق رابط خرائط ⇒ استخراج فوري للموقع (بديل كامل عن GPS)
  mapsInput?.addEventListener('input', () => {
    const c = coordsFromMapsUrl(mapsInput?.value ?? '');
    if (c && (lat === null || lng === null)) {
      const st = $('#locateStatus');
      if (st) st.textContent = `تم استخراج موقعك من رابط الخرائط: ${c.lat}, ${c.lng}`;
    }
  });

  // تعبئة بيانات العميل المحفوظة على نفس الجهاز (اختصار للطلبات التالية)
  const savedCustomer = loadCustomer();
  if (savedCustomer.name && !$<HTMLInputElement>('#extName')?.value) {
    const el = $<HTMLInputElement>('#extName'); if (el) el.value = savedCustomer.name;
  }
  if (savedCustomer.phone && !$<HTMLInputElement>('#extPhone')?.value) {
    const el = $<HTMLInputElement>('#extPhone'); if (el) el.value = savedCustomer.phone;
  }
  if (savedCustomer.address && !$<HTMLInputElement>('#extAddress')?.value) {
    const el = $<HTMLInputElement>('#extAddress'); if (el) el.value = savedCustomer.address;
  }
  if (savedCustomer.notes && !$<HTMLInputElement>('#extNotes')?.value) {
    const el = $<HTMLInputElement>('#extNotes'); if (el) el.value = savedCustomer.notes;
  }
  syncGate();

  const updateAllergenHint = (): void => {
    const hint = $('#extAllergenHint');
    if (!hint) return;
    const names = cartLines().map((l) => l.name).join('، ');
    hint.textContent = names ? `اخترت: ${names}` : 'السلة فارغة — اضغط أي منتج لإضافته.';
  };

  window.addEventListener("sana:cart-change", updateAllergenHint);
  updateAllergenHint();

  $('#extDeliveryType')?.addEventListener('change', () => {
    const type = ($<HTMLSelectElement>('#extDeliveryType')?.value ?? 'delivery');
    const addrBox = $<HTMLElement>('#extAddressBox');
    // الاستلام من المحل: لا موقع إطلاقاً. الاستلام من السيارة: الموقع اختياري (للعثور على العميل)
    if (addrBox) addrBox.style.display = type === 'pickup' ? 'none' : '';
    const carBox = $<HTMLElement>('#extCarBox');
    if (carBox) carBox.hidden = type !== 'car_pickup';
  });

  const locateBtn = $<HTMLButtonElement>('#locateBtn');
  let locating = false;
  locateBtn?.addEventListener('click', () => {
    if (locating) return;
    const status = $('#locateStatus');
    const setStatus = (msg: string): void => { if (status) status.textContent = msg; };
    if (!navigator.geolocation) {
      setStatus('المتصفح لا يدعم تحديد الموقع (GPS). اكتب تفاصيل موقعك يدوياً في الحقل التالي أو الصق رابط خرائط موقعك — الطلب سيصل كاملاً.');
      openManualLocation(true);
      detailsInput?.focus();
      return;
    }
    // GPS يُحظر تماماً خارج سياق آمن (HTTPS) — نوجّه للبديل اليدوي فوراً بدل انتظارٍ فاشل
    if (!window.isSecureContext && location.hostname !== 'localhost') {
      setStatus('تنبيه: تحديد الموقع بالـ GPS يتطلب اتصالاً آمناً (HTTPS). اكتب تفاصيل موقعك يدوياً بالأسفل أو الصق رابط خرائط موقعك وسيصل طلبك كاملاً.');
      openManualLocation(true);
      detailsInput?.focus();
      return;
    }
    locating = true;
    locateBtn.disabled = true;
    const done = (): void => { locating = false; locateBtn.disabled = false; };
    setStatus('جارٍ تحديد موقعك بالـ GPS… قد يستغرق حتى 20 ثانية في أول مرة. يمكنك إلغاء ذلك وكتابة التفاصيل يدوياً بالأسفل.');
    const onPos = (pos: GeolocationPosition): void => {
      lat = Math.round(pos.coords.latitude * 1e6) / 1e6;
      lng = Math.round(pos.coords.longitude * 1e6) / 1e6;
      const full = `${lat}, ${lng}`;
      if (addressInput && !addressInput.value.trim()) addressInput.value = full;
      if (mapsInput && !mapsInput.value.trim()) mapsInput.value = `https://www.google.com/maps?q=${lat},${lng}`;
      const acc = pos.coords.accuracy ? ` (دقة ±${Math.round(pos.coords.accuracy)} م)` : '';
      setStatus(`تم تحديد موقعك${acc}: ${full}`);
      syncGate();
      done();
    };
    const onErr = (err: GeolocationPositionError, retried: boolean): void => {
      // عند المهلة/عدم التوفر: إعادة محاولة تلقائية بدقة أقل (شبكة/Wi-Fi) تنجح غالباً
      if (!retried && err.code !== err.PERMISSION_DENIED) {
        setStatus('لم تصل إشارة GPS بعد — إعادة المحاولة بدقة أقل… أو اكتب التفاصيل يدوياً بالأسفل.');
        navigator.geolocation.getCurrentPosition(onPos, (e2) => onErr(e2, true), {
          enableHighAccuracy: false, timeout: 15000, maximumAge: 120000,
        });
        return;
      }
      done();
      if (err.code === err.PERMISSION_DENIED)
        setStatus('تم رفض إذن الموقع. لا مشكلة — اكتب تفاصيل موقعك يدوياً في الحقل التالي أو الصق رابط خرائط موقعك، وسيصل طلبك كاملاً. يمكنك أيضاً تفعيل الإذن من إعدادات المتصفح والمحاولة مجدداً.');
      else if (err.code === err.POSITION_UNAVAILABLE)
        setStatus('الموقع غير متاح الآن — تأكد أن GPS مفعّل في جهازك، أو اكتب تفاصيل موقعك يدوياً بالأسفل / الصق رابط خرائط موقعك.');
      else
        setStatus('انتهت مهلة تحديد الموقع. حاول «موقعي الحالي» مجدداً، أو اكتب تفاصيل موقعك يدوياً بالأسفل — الطلب لا يحتاج GPS حتماً.');
      openManualLocation(true);
    };
    navigator.geolocation.getCurrentPosition(
      onPos,
      (err) => onErr(err, false),
      // مهلة أطول + قبول موقع مخزّن حديث ⇒ نجاح فوري في أغلب المرات بدل فشل الـ8 ثوانٍ والدقة العالية وحدهما
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 },
    );
  });

  btn.addEventListener('click', async () => {
    if (orderSubmitting) return;
    const name = ($<HTMLInputElement>('#extName')?.value ?? '').trim() || 'مستخدم';
    const phone = normalizePhone($<HTMLInputElement>('#extPhone')?.value ?? '');
    const lines = cartLines();
    const first = lines[0];
    const itemName = first ? first.name : undefined;
    const itemId = first ? first.id : null;
    const qty = Math.min(Math.max(Number(first ? first.quantity : 1), 1), 20);
    const type = ($<HTMLSelectElement>('#extDeliveryType')?.value ?? 'delivery') as 'delivery' | 'pickup' | 'car_pickup';
    const address = ($<HTMLInputElement>('#extAddress')?.value ?? '').trim();
    const mapsUrl = ($<HTMLInputElement>('#extMaps')?.value ?? '').trim();
    const notes = ($<HTMLInputElement>('#extNotes')?.value ?? '').trim();


    if (!itemName) {
      note('اختر منتجاً من المنيو.');
      return;
    }
    if (!/^05\d{8}$/.test(phone)) {
      note('رقم الجوال غير صحيح (05 + 8 أرقام).');
      $<HTMLInputElement>('#extPhone')?.focus();
      return;
    }
    const coords = currentCoords(); // قد يكون null عند الاكتفاء بالتفاصيل المكتوبة — الخادم يقبل ذلك
    const locDetails = (detailsInput?.value ?? '').trim();
    if (type === 'delivery' && !coords && !locDetails && address.length < 8) {
      note('للتوصيل حدّد موقعك: بالـ GPS عبر «موقعي الحالي»، أو اكتب تفاصيل الموقع يدوياً (الحي والشارع والمبنى)، أو الصق رابط خرائط موقعك.');
      openManualLocation(true);
      (detailsInput ?? addressInput)?.focus();
      return;
    }
    const locIsCoords = !!locDetails && parseCoords(locDetails) !== null;
    const carDesc = type === 'car_pickup' ? ($<HTMLInputElement>('#extCarDesc')?.value ?? '').trim() : '';
    const finalAddress = [
      address,
      locDetails && !locIsCoords ? `تفاصيل الموقع: ${locDetails}` : '',
      carDesc ? `الاستلام من السيارة: ${carDesc}` : '',
    ].filter(Boolean).join(' — ');
    if (mapsUrl && !/^https?:\/\//.test(mapsUrl)) {
      note('رابط الخرائط يجب أن يبدأ بـ https://');
      return;
    }

    if (!hasSupabase()) {
      note('خدمة الطلبات غير متاحة الآن على هذا الجهاز — تحقق من الاتصال وحاول لاحقاً.');
      return;
    }

    orderSubmitting = true;
    btn.disabled = true;
    btn.textContent = 'جارٍ إرسال الطلب…';
    try {
      await ensureSession();
      const result = await createExternalOrder({
        customerName: name,
        phone,
        itemId,
        itemName,
        quantity: qty,
        extraItems: lines.slice(1).map((l) => extExtraItem(l.id, l.name, l.quantity)),
        deliveryType: type,
        address: finalAddress,
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
        mapsUrl: mapsUrl || (coords ? `https://www.google.com/maps?q=${coords.lat},${coords.lng}` : ''),
        notes,
      });
      note(`تم إنشاء طلبك! رقم الطلب: ${result.number} — احتفظ به للمتابعة.`, 'success');
      toast(`تم استلام طلبك #${result.number}`);
      saveCustomer({ name, phone, address: finalAddress, notes });
      const num = $('#orderNumber');
      if (num) num.textContent = result.number;
      saveOrder(result.number, phone, 'preparing');
      void ensureSubscribed(result.number, phone).catch(() => undefined);
      startPolling(result.number);
      cart = [];
      saveCart();
      renderCart();
      if (canSubscribe()) {
        toast('فعّل زر الإشعارات أسفل بطاقة الطلب ليصلك تنبيه «جاهز» حتى بعد إغلاق الصفحة 🔔');
      }
    } catch (error) {
      note(error instanceof Error ? error.message : 'تعذّر إنشاء الطلب — تحقق من الاتصال وحاول مرة أخرى.');
    } finally {
      orderSubmitting = false;
      btn.textContent = 'تأكيد الطلب';
      syncGate();
    }
  });

  function note(msg: string, kind: 'success' | 'error' = 'error'): void {
    const el = $('#extNotice');
    if (!el) return;
    el.textContent = msg;
    el.className = 'notice show ' + kind;
  }
}

function escHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

