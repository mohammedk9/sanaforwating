/**
 * صفحة «حسابي و XP» — تبويب اللاعب وتبويب الإدارة في نفس الشاشة.
 *
 * تبويب اللاعب:
 *   - زائر: يحوّل جلسته المجهولة إلى حساب (البريد + كلمة المرور) فلا يفقد XP.
 *   - مسجّل: يرى XP ويعدّل اسمه أو يخرج.
 * تبويب الإدارة:
 *   - يدخل بحساب موظف. التحقق من صلاحية الموظف يحتاج جدول staff_members
 *     (هجرة 0002) — حتى ذلك الحين تظهر رسالة «قيد التجهيز».
 */
import { $, toast, esc } from './dom.ts';
import { hasSupabase } from '../env.ts';
import { ensureSession } from '../net/supabase.ts';
import {
  getAccount,
  linkAccount,
  loadProfile,
  saveDisplayName,
  signIn,
  signOut,
  type MyAccount,
  type MyProfile,
} from '../net/account.ts';

let account: MyAccount | null = null;
let profile: MyProfile | null = null;
let busy = false;
/** الزائر: شاشة واحدة في كل مرة — الإنشاء افتراضيًا، والروابط الثانوية تبدّل دون إرسال. */
let guestMode: 'create' | 'login' = 'create';

/** كاش ذاكرة قصير: زيارات متتالية لصفحة الحساب لا تعيد رحلات الشبكة كاملة. */
let cachedAt = 0;
const CACHE_MS = 60_000;

/** يقرأ الحساب والملف (بالتوازي عند توفر الجلسة) أو يستخدم الكاش القصير. */
async function loadState(): Promise<void> {
  if (!hasSupabase()) { account = null; profile = null; return; }
  if (account && Date.now() - cachedAt < CACHE_MS) return;
  try {
    // الزائر يحصل على جلسة مجهولة تلقائياً حتى يبدأ بـ XP = 0 ويمكنه ربطها لاحقاً
    await ensureSession();
    const acc = await getAccount();
    if (!acc) { account = null; profile = null; return; }
    account = acc;
    profile = await loadProfile(acc.id);
    cachedAt = Date.now();
  } catch {
    account = null;
    profile = null;
  }
}

/** بطاقة XP الصغيرة (عمود التعريف) — نفسها في الهيكل المؤقت والمحتوى الكامل. */
function xpCardMarkup(): string {
  const xp = profile?.xp ?? 0;
  return `
    <div class="card loyalty-form acct-xp-card">
      <div class="acct-xp-num">${xp}</div>
      <div>
        <div class="acct-xp-label">XP</div>
        <p class="acct-xp-hint">تكسب 1 XP مقابل كل 10 نقاط لعب</p>
      </div>
    </div>`;
}

/** هيكل تحميل فوري: يُرسم قبل أي انتظار شبكي فلا تظهر الصفحة فارغة. */
function renderSkeleton(): void {
  const view = $('#accountView');
  if (!view) return;
  view.innerHTML = `
    <div class="hero">
      <div>
        <h1>حسابك في سَنا.</h1>
        <p>سجّل حسابك لحفظ نقاط الخبرة XP وسجل مبارياتك. اللعب متاح دائماً بلا حساب.</p>
      </div>
      <div class="store-label">◎ الحساب</div>
    </div>
    <div class="acct-layout">
      <div class="acct-col">
        <div class="card loyalty-form acct-xp-card">
          <div class="acct-xp-num">…</div>
          <div>
            <div class="acct-xp-label">XP</div>
            <p class="acct-xp-hint">جارٍ تحميل حسابك…</p>
          </div>
        </div>
      </div>
      <div class="acct-col">
        <div class="card loyalty-form">
          <div style="font-size:12px;color:var(--muted)">جارٍ التحميل…</div>
        </div>
      </div>
    </div>`;
}

/** بطاقة التعريف (عمود التعريف): الاسم/الحالة + XP. */
function identityCardMarkup(): string {
  const name = profile?.displayName || (account?.isAnonymous ? 'زائر' : 'مستخدم');
  const email = account?.email ?? '';
  const isGuest = !account || account.isAnonymous;

  return `
    <div class="loyalty-hero">
      <small>SANA · ACCOUNT</small>
      <h2>${name}</h2>
      <p>${isGuest ? 'أنت تلعب كزائر. أنشئ حساباً الآن لتحفظ ما جمعته.' : `مسجّل بـ ${email}`}</p>
    </div>
    ${xpCardMarkup()}`;
}

/** بطاقة الاسم للمسجّل (أعلى عمود النموذج) — تظهر للمسجّل فقط، كما كانت دائمًا. */
function nameCardMarkup(): string {
  return `
    <div class="card loyalty-form">
      <div class="field">
        <label for="displayName">اسمك المعروض</label>
        <input id="displayName" maxlength="16" value="${esc(profile?.displayName ?? '')}" placeholder="اسمك">
      </div>
      <button class="btn light acct-full-btn" id="saveName">حفظ الاسم</button>
    </div>`;
}
/** يبني الصفحة كاملة ويعيد ربط الأحداث. */
function render(): void {
  const view = $('#accountView');
  if (!view) return;
  const isGuest = !account || account.isAnonymous;

  view.innerHTML = `
    <div class="hero">
      <div>
        <h1>حسابك في سَنا.</h1>
        <p>سجّل حسابك لحفظ نقاط الخبرة XP وسجل مبارياتك. اللعب متاح دائماً بلا حساب.</p>
      </div>
      <div class="store-label">◎ الحساب</div>
    </div>
    <div class="acct-layout">
      <div class="acct-col">
        ${identityCardMarkup()}
      </div>
      <div class="acct-col">
        ${isGuest ? '' : nameCardMarkup()}
        <div class="card loyalty-form">
          <div id="tabContent"></div>
        </div>
      </div>
    </div>
    `;

  $('#saveName')?.addEventListener('click', () => void handleSaveName());

  // Enter يُرسل نموذج الزائر الظاهر حاليًا (إنشاء أو دخول) — لا تغيير في منطق الدخول نفسه
  view.querySelectorAll<HTMLInputElement>('#tabContent input').forEach((input) => {
    input.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key !== 'Enter') return;
      e.preventDefault();
      if (guestMode === 'create') void handleLink();
      else void handleLogin();
    });
  });

  renderTab();
}

/** محتوى التبويب المختار. */
function renderTab(): void {
  const box = $('#tabContent');
  if (!box) return;

  if (!account) {
    box.innerHTML = `<div style="font-size:12px;color:#8b8178">تعذّر الاتصال بالخادم. تحقق من إعدادات .env.</div>`;
    return;
  }

  if (!account.isAnonymous) {
    box.innerHTML = `
      <h3>حسابك مفعّل</h3>
      <p>${account.email ?? ''}</p>
      <button class="btn light" id="signOutBtn">تسجيل الخروج</button>
      <div class="notice" id="playerNotice"></div>
      <p style="font-size:10px;color:var(--muted);margin-top:12px">
        بعد الخروج تبدأ جلسة زائر جديدة. XP المحفوظة تبقى مع حسابك عند الدخول مرة أخرى.
      </p>`;
    $('#signOutBtn')?.addEventListener('click', () => void handleSignOut());
    return;
  }

  // الزائر: شاشة واحدة في كل مرة (لا يظهران معًا). التبديل يغيّر الشاشة فقط.
  if (guestMode === 'create') {
    box.innerHTML = `
    <p class="acct-form-note">أنشئ حسابك لتحتفظ بنقاطك ومبارياتك.</p>
    <div class="field">
      <label for="displayName">اسمك المعروض (اختياري)</label>
      <input id="displayName" maxlength="16" value="${esc(profile?.displayName ?? '')}" placeholder="مثال: سارة">
    </div>
    <div class="field"><label for="playerEmail">البريد الإلكتروني</label><input id="playerEmail" type="email" placeholder="you@example.com"></div>
    <div class="field"><label for="playerPassword">كلمة المرور</label><input id="playerPassword" type="password" placeholder="8 أحرف على الأقل"></div>
    <button class="btn acct-full-btn" id="linkBtn">إنشاء حساب</button>
    <button class="acct-login-link" id="toLoginBtn" type="button">لديك حساب؟ سجّل الدخول</button>
    <div class="notice" id="playerNotice"></div>`;

    const saveBtn = $('#saveNameGuest') ?? $('#saveName');
    saveBtn?.addEventListener('click', () => void handleSaveName());

    $('#linkBtn')?.addEventListener('click', () => void handleLink());
    $('#toLoginBtn')?.addEventListener('click', () => {
      guestMode = 'login';
      clearNotice('#playerNotice');
      render();
    });
    return;
  }

  box.innerHTML = `
    <p class="acct-form-note">سجّل دخولك للوصول إلى نقاطك ومبارياتك.</p>
    <div class="field"><label for="playerEmail">البريد الإلكتروني</label><input id="playerEmail" type="email" placeholder="you@example.com"></div>
    <div class="field"><label for="playerPassword">كلمة المرور</label><input id="playerPassword" type="password" placeholder="كلمة المرور"></div>
    <button class="btn acct-full-btn" id="loginBtn">دخول</button>
    <button class="acct-login-link" id="toCreateBtn" type="button">ليس لديك حساب؟ أنشئ حساباً</button>
    <div class="notice" id="playerNotice"></div>`;

  $('#loginBtn')?.addEventListener('click', () => void handleLogin());
  $('#toCreateBtn')?.addEventListener('click', () => {
    guestMode = 'create';
    clearNotice('#playerNotice');
    render();
  });
}

/** مسح رسالة التنبيه (عند التبديل بين شاشتي الزائر). */
function clearNotice(id: string): void {
  const el = $(id);
  if (!el) return;
  el.className = 'notice';
  el.textContent = '';
}

/** رسالة داخل التبويب. */
function notice(id: string, text: string, kind: 'success' | 'error'): void {
  const box = $(id);
  if (!box) return;
  box.className = 'notice show ' + kind;
  box.textContent = text;
}

/** قراءة الحقول المشتركة. */
function credentials(emailId: string, passwordId: string): { email: string; password: string } {
  return {
    email: ($<HTMLInputElement>(emailId)?.value ?? '').trim(),
    password: ($<HTMLInputElement>(passwordId)?.value ?? '').trim(),
  };
}

/** تحويل الجلسة المجهولة إلى حساب دائم (بلا فقدان XP). */
async function handleLink(): Promise<void> {
  if (busy) return;
  const { email, password } = credentials('#playerEmail', '#playerPassword');
  if (!email || password.length < 8) {
    notice('#playerNotice', 'أدخل بريداً صحيحاً وكلمة مرور من 8 أحرف على الأقل.', 'error');
    return;
  }

  busy = true;
  try {
    const result = await linkAccount(email, password);
    // حقل الاسم الاختياري (إن ظهر) يُحفظ فوراً حتى لا يبقى «لاعب» بدل «مستخدم»
    const typed = ($<HTMLInputElement>('#displayName')?.value ?? '').trim();
    if (typed) {
      try {
        await saveDisplayName(typed);
      } catch {
        // لا نعطّل إنشاء الحساب بسبب فشل حفظ الاسم
      }
    }
    await loadState();
    render();
    notice(
      '#playerNotice',
      result.needsConfirmation
        ? 'تم إنشاء الحساب. تحقق من بريدك لتأكيده، وستبقى نقاطك محفوظة.'
        : 'تم ربط حسابك بنجاح — نقاطك محفوظة الآن.',
      'success',
    );
  } catch (error) {
    notice('#playerNotice', error instanceof Error ? error.message : 'تعذّر إنشاء الحساب.', 'error');
  } finally {
    busy = false;
  }
}

/** دخول لحساب موجود (يستبدل جلسة الزائر). */
async function handleLogin(): Promise<void> {
  if (busy) return;
  const { email, password } = credentials('#playerEmail', '#playerPassword');
  if (!email || !password) {
    notice('#playerNotice', 'أدخل البريد وكلمة المرور.', 'error');
    return;
  }

  busy = true;
  try {
    await signIn(email, password);
    await loadState();
    render();
    toast('تم تسجيل الدخول');
  } catch (error) {
    notice('#playerNotice', error instanceof Error ? error.message : 'تعذّر الدخول.', 'error');
  } finally {
    busy = false;
  }
}

/** حفظ الاسم المعروض (XP غير قابل للتعديل). */
async function handleSaveName(): Promise<void> {
  const value = ($<HTMLInputElement>('#displayName')?.value ?? '').trim();
  if (value.length < 2) {
    toast('الاسم قصير جداً');
    return;
  }
  try {
    await saveDisplayName(value);
    await loadState();
    render();
    toast('تم حفظ الاسم');
  } catch (error) {
    toast(error instanceof Error ? error.message : 'تعذّر الحفظ');
  }
}

/** خروج من الحساب. */
async function handleSignOut(): Promise<void> {
  try {
    await signOut();
    await loadState();
    render();
    toast('تم تسجيل الخروج');
  } catch {
    toast('تعذّر تسجيل الخروج');
  }
}

/** تهيئة صفحة الحساب (تُستدعى مرة من نقطة الدخول). */
export function initAccountView(): void {
  $('#navAccount')?.addEventListener('click', () => {
    // رسم فوري بالهيكل ثم التحميل في الخلفية — الصفحة لا تبقى فارغة أبداً
    if (!(account && Date.now() - cachedAt < CACHE_MS)) renderSkeleton();
    void loadState().then(render);
  });

  // زر «لوحة الإدارة» زر الاسم ثابتة؛ الدخول عبر زر «لوحة الإدارة» داخل صفحة الحساب فقط.
}