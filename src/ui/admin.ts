/**
 * لوحة الإدارة — صفحة مستقلة بأقسام تُحمَّل عند الطلب (Lazy).
 * كل قسم يجلب بياناته عند فتحه فقط، وأي تعديل يعيد رسم القسم نفسه دون إعادة
 * تحميل اللوحة كاملة. تتطلب تسجيل موظف + تشغيل migrations/0004_admin.sql
 * + إضافة الحساب إلى staff_members.
 */
import { $, toast, scrollToElement } from './dom.ts';
import { icon } from './icons.ts';
import { hasSupabase } from '../env.ts';
import { signIn, signOut, setPassword } from '../net/account.ts';
import { isStaff, listQuestions, upsertQuestion, deleteQuestion, setQuestionActive, listAdminMenu, upsertMenuItem, deleteMenuItem, setMenuActive, adminListPrizes, adminSetPrize, adminDeletePrize, uploadMenuItemImage, esc, type AdminQuestion, type MenuItem } from '../net/admin.ts';
import { renderOrdersSection, renderExtOrdersSection, renderStaffSection, renderAuditSection, renderLoyaltySection, renderOffersSection, renderStatsBar, startOrdersAutoRefresh, stopOrdersAutoRefresh } from './adminOrders.ts';

import { listArtworks, deleteArtwork, artworkCardHtml, type Artwork } from '../net/artwork.ts';

type Section = 'orders' | 'extOrders' | 'menu' | 'offers' | 'questions' | 'artworks' | 'loyalty' | 'staff' | 'prizes' | 'audit' | 'security';

/** تعريف التبويبات: التسمية ودالة العدّاد الاختيارية. */
const SECTIONS: Array<{ key: Section; label: string; count?: () => number }> = [
  { key: 'orders', label: 'الطلبات' },
  { key: 'extOrders', label: 'الطلبات الخارجية' },
  { key: 'loyalty', label: 'مطالبات الولاء' },
  { key: 'menu', label: 'المنيو' },
  { key: 'offers', label: 'العروض' },
  { key: 'questions', label: 'الأسئلة', count: () => questions.length },
  { key: 'artworks', label: 'الرسومات', count: () => artworksCache.length },
  { key: 'staff', label: 'الموظفون' },
  { key: 'prizes', label: 'الجوائز' },
  { key: 'audit', label: 'السجل' },
  { key: 'security', label: 'الأمان' },
];

let questions: AdminQuestion[] = [];
let menuItems: MenuItem[] = [];
let artworksCache: Artwork[] = []; // للعرض
let section: Section = 'orders';

function notice(id: string, msg: string, kind: 'success' | 'error' = 'error'): void {
  const el = $(id);
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show', kind);
}

/** إعادة جلب الأسئلة وإعادة رسم قسمها فقط (مع تحديث العدّاد في التبويبات). */
async function reloadQuestions(): Promise<void> {
  questions = await listQuestions().catch(() => []);
  paintTabs();
  renderQuestionsSection();
}

/** إعادة جلب المنيو وإعادة رسم قسمه فقط. */
async function reloadMenu(): Promise<void> {
  menuItems = await listAdminMenu().catch(() => []);
  renderMenuSection();
}

/** إعادة جلب الرسومات وإعادة رسم قسمها فقط (مع تحديث العدّاد). */
async function reloadArtworks(): Promise<void> {
  artworksCache = await listArtworks().catch(() => []);
  paintTabs();
  renderArtworksSection();
}
/** تعطيل الزر أثناء التنفيذ لمنع الضغط المزدوج. */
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
export async function renderAdmin(): Promise<void> {
  const box = $('#adminView');
  if (!box) return;

  const hero = `
    <div class="hero">
      <div>
        <h1>لوحة الإدارة.</h1>
        <p>إدارة الطلبات والأسئلة والمنيو والجوائز — كل شيء في صفحة مستقلة.</p>
      </div>
      <div class="store-label">⚙ الإدارة</div>
    </div>`;

  if (!hasSupabase()) {
    box.innerHTML = `${hero}<div class="card" style="font-size:13px">إعدادات Supabase غير مكتملة (.env). لا يمكن فتح لوحة الإدارة.</div>`;
    return;
  }

  const staff = await isStaff();
  if (!staff) {
    box.innerHTML = `${hero}
      <section class="card admin-login-card">
        <h3>دخول الإدارة</h3>
        <p>مخصّص لموظفي المحل. يتم التحقق من صلاحية الموظف على الخادم قبل أي إجراء.</p>
        <div class="form-grid">
          <div class="field"><label for="adminEmail">البريد الإلكتروني</label><input id="adminEmail" type="email" placeholder="name@cafe.com" autocomplete="email"></div>
          <div class="field"><label for="adminPassword">كلمة المرور</label><input id="adminPassword" type="password" placeholder="••••••••" autocomplete="current-password"></div>
        </div>
        <button class="btn" id="adminLogin">دخول الإدارة</button>
        <div class="notice" id="adminNotice"></div>
        <p style="font-size:10px;color:var(--muted);margin-top:12px">
          إن ظهرت لك رسالة «ليس لديك صلاحية»، أضِف حسابك في Supabase ← جدول staff_members ← user_id = معرّف حسابك.
        </p>
      </section>`;
    $('#adminLogin')?.addEventListener('click', () => void handleAdminLogin());
    $('#adminPassword')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') void handleAdminLogin();
    });
    return;
  }

  // الهيكل فقط: بيانات كل تبويب تُجلب عند فتحه (loadSection) لا هنا.
  box.innerHTML = `${hero}
    <div id="adminStats" class="admin-stats"></div>
    <div class="admin-tabs" id="adminTabs"></div>
    <div id="adminBody" class="admin-panel"></div>`;

  paintTabs();
  void renderStatsBar();
  await loadSection(section);
}

/** يرسم شريط التبويبات مع العدّادات (بلا أي جلب بيانات — رخيص للاستدعاء المتكرر). */
function paintTabs(): void {
  const tabs = $('#adminTabs');
  if (!tabs) return;

  tabs.innerHTML =
    SECTIONS.map((s) => {
      const count = s.count?.() ?? null;
      return `<button class="btn ${s.key === section ? '' : 'light'}" data-tab="${s.key}">${s.label}${
        count !== null ? ` <span class="tab-count">${count}</span>` : ''
      }</button>`;
    }).join('') + `<button class="btn outline" id="adminLogout">خروج</button>`;

  tabs.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      const next = b.dataset.tab as Section | undefined;
      if (!next || next === section) return;
      section = next;
      paintTabs();
      void loadSection(next);
    });
  });
  $('#adminLogout')?.addEventListener('click', () => {
    stopOrdersAutoRefresh();
    void signOut().then(() => void renderAdmin());
    toast('تم تسجيل الخروج');
  });
}

/**
 * يفتح تبويباً: يجلب بيانات هذا التبويب فقط ثم يرسمه.
 * التبديل بين التبويبات لا يعيد جلب بقية الأقسام — هذا كان سبب بطء اللوحة.
 */
async function loadSection(target: Section): Promise<void> {
  stopOrdersAutoRefresh();
  const body = $('#adminBody');
  if (!body) return;
  body.innerHTML = `<p class="admin-empty">جار التحميل…</p>`;

  switch (target) {
    case 'orders':
      await renderOrdersSection();
      startOrdersAutoRefresh();
      return;
    case 'extOrders':
      await renderExtOrdersSection();
      startOrdersAutoRefresh();
      return;
    case 'loyalty':
      await renderLoyaltySection();
      return;
    case 'menu':
      menuItems = await listAdminMenu().catch(() => []);
      renderMenuSection();
      return;
    case 'offers':
      await renderOffersSection();
      return;
    case 'questions':
      questions = await listQuestions().catch(() => []);
      paintTabs(); // تحديث عدّاد الأسئلة
      renderQuestionsSection();
      return;
    case 'artworks':
      artworksCache = await listArtworks().catch(() => []);
      paintTabs(); // تحديث عدّاد الرسومات
      renderArtworksSection();
      return;
    case 'staff':
      await renderStaffSection();
      return;
    case 'prizes':
      await renderPrizesSection();
      return;
    case 'audit':
      await renderAuditSection();
      return;
    case 'security':
      renderSecuritySection();
      return;
  }
}

/** قسم الأمان — تعيين رقم سري جديد للحساب الحالي بعد الدخول بالبريد. */
function renderSecuritySection(): void {
  const body = $('#adminBody');
  if (!body) return;
  body.innerHTML = `
    <div class="card loyalty-form" style="margin-bottom:14px">
      <h3>تعيين رقم سري جديد</h3>
      <p>أنت مسجّل دخول عبر رمز البريد. عيّن كلمة مرور الآن لتتمكن من الدخول لاحقاً بالبريد وكلمة المرور أيضاً.</p>
      <div class="field" style="margin-top:8px">
        <label for="newPassword">كلمة المرور الجديدة</label>
        <input id="newPassword" type="password" placeholder="8 أحرف على الأقل" autocomplete="new-password">
      </div>
      <div class="field" style="margin-top:8px">
        <label for="newPassword2">تأكيد كلمة المرور</label>
        <input id="newPassword2" type="password" placeholder="أعد كتابة كلمة المرور" autocomplete="new-password">
      </div>
      <button class="btn" id="savePassword">حفظ كلمة المرور</button>
      <div class="notice" id="adminNotice"></div>
    </div>`;
  $('#savePassword')?.addEventListener('click', () => void handleSetPassword());
}

/** حفظ كلمة مرور جديدة للحساب الحالي. */
async function handleSetPassword(): Promise<void> {
  const btn = $<HTMLButtonElement>('#savePassword');
  const p1 = ($<HTMLInputElement>('#newPassword')?.value ?? '').trim();
  const p2 = ($<HTMLInputElement>('#newPassword2')?.value ?? '').trim();
  if (p1.length < 8) {
    notice('#adminNotice', 'كلمة المرور قصيرة: استخدم 8 أحرف أو أكثر.');
    return;
  }
  if (p1 !== p2) {
    notice('#adminNotice', 'كلمتا المرور غير متطابقتين.');
    return;
  }
  if (btn) busy(btn, true);
  try {
    await setPassword(p1);
    notice('#adminNotice', 'تم تعيين كلمة المرور بنجاح. يمكنك الآن الدخول بالبريد وكلمة المرور.', 'success');
    const f1 = $<HTMLInputElement>('#newPassword');
    const f2 = $<HTMLInputElement>('#newPassword2');
    if (f1) f1.value = '';
    if (f2) f2.value = '';
  } catch (error) {
    notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر حفظ كلمة المرور.');
  } finally {
    if (btn) busy(btn, false);
  }
}

function renderArtworksSection(): void {
  const body = $('#adminBody');
  if (!body) return;
  const rows = artworksCache.map((a) => artworkCardHtml(a, true)).join('');
  body.innerHTML = `
    <div style="font-size:11px;color:var(--muted);margin-bottom:8px">${artworksCache.length} رسمة — زر الحذف متاح لك كأدمن.</div>
    <div class="art-gallery">${rows || '<p class="art-empty">لا توجد رسومات.</p>'}</div>
    <div class="notice" id="adminNotice"></div>`;
  body.querySelectorAll<HTMLElement>('[data-del]').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = b.dataset.del;
      if (!id || !window.confirm('حذف هذه الصورة نهائياً؟')) return;
      try {
        await deleteArtwork(id);
        toast('تم حذف الصورة');
        await reloadArtworks();
      } catch (error) {
        notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الحذف.');
      }
    });
  });
}

/** قسم الجوائز الأسبوعية — للمدير (جائزة واحدة موحّدة للمراكز الثلاثة الأولى). */
async function renderPrizesSection(): Promise<void> {
  const body = $('#adminBody');
  if (!body) return;
  body.innerHTML = `<div style="font-size:11px;color:var(--muted)">جارٍ التحميل…</div>`;

  const prizes = await adminListPrizes().catch(() => []);
  // جائزة موحّدة واحدة (المركز الأول) — تنطبق على المراكز الثلاثة الأولى
  const current = prizes.find((p) => p.place === 1);

  body.innerHTML = `
    <div style="border:1px solid var(--line);border-radius:16px;padding:16px;background:#fffdfa;max-width:520px">
      <strong style="font-size:14px">جائزة المراكز الثلاثة الأولى</strong>
      <p style="font-size:11px;color:var(--muted);margin:6px 0 0">جائزة واحدة موحّدة لأصحاب المراكز الثلاثة الأولى في الرانك هذا الأسبوع. تظهر بجانب الترتيب.</p>
      <div class="field" style="margin-top:12px">
        <label>نص الجائزة (مثل: فنجان مجاني، خصم 50٪)</label>
        <input id="prizeTitle" maxlength="120" value="${esc(current?.title ?? '')}" placeholder="اكتب الجائزة…">
      </div>
      <div class="field" style="margin-top:6px">
        <label>ملاحظة (اختياري)</label>
        <input id="prizeNote" maxlength="160" value="${esc(current?.note ?? '')}" placeholder="تفاصيل إضافية…">
      </div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <button class="btn" id="prizeSave">حفظ الجائزة</button>
        ${current ? `<button class="btn outline" id="prizeDel">إلغاء الجائزة</button>` : ''}
      </div>
    </div>
    <div class="notice" id="adminNotice"></div>`;

  $('#prizeSave')?.addEventListener('click', async () => {
    const title = ($<HTMLInputElement>('#prizeTitle')?.value ?? '').trim();
    const note = ($<HTMLInputElement>('#prizeNote')?.value ?? '').trim();
    if (!title) {
      notice('#adminNotice', 'اكتب نص الجائزة أولاً.');
      return;
    }
    const b = $<HTMLButtonElement>('#prizeSave');
    if (b) busy(b, true, 'جار…');
    try {
      const week = new Date();
      const day = (week.getUTCDay() + 6) % 7; // الاثنين = 0
      week.setUTCDate(week.getUTCDate() - day);
      const weekStr = week.toISOString().slice(0, 10);
      // نحفظ على المركز الأول (مكان التخزين) كجائزة موحّدة
      await adminSetPrize({ week: weekStr, place: 1, title, note });
      toast('تم حفظ الجائزة');
      await renderPrizesSection();
    } catch (error) {
      notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الحفظ.');
      if (b) busy(b, false);
    }
  });

  $('#prizeDel')?.addEventListener('click', async () => {
    if (!window.confirm('إلغاء الجائزة؟')) return;
    const b = $<HTMLButtonElement>('#prizeDel');
    if (b) busy(b, true, 'جار…');
    try {
      const week = new Date();
      const day = (week.getUTCDay() + 6) % 7;
      week.setUTCDate(week.getUTCDate() - day);
      const weekStr = week.toISOString().slice(0, 10);
      await adminDeletePrize(weekStr, 1);
      toast('تم إلغاء الجائزة');
      await renderPrizesSection();
    } catch (error) {
      notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الإلغاء.');
      if (b) busy(b, false);
    }
  });
}

/** دخول الإدارة بالبريد وكلمة المرور. */
async function handleAdminLogin(): Promise<void> {
  const email = ($<HTMLInputElement>('#adminEmail')?.value ?? '').trim();
  const password = ($<HTMLInputElement>('#adminPassword')?.value ?? '').trim();
  if (!email || !password) {
    notice('#adminNotice', 'أدخل البريد وكلمة المرور.');
    return;
  }
  try {
    await signIn(email, password);
    const staff = await isStaff();
    if (!staff) {
      notice('#adminNotice', 'تم الدخول لكن هذا الحساب ليس موظفاً. أضِفه إلى staff_members.');
      return;
    }
    toast('مرحباً بك في لوحة الإدارة');
    await renderAdmin();
  } catch (error) {
    notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الدخول.');
  }
}

function renderQuestionsSection(): void {
  const body = $('#adminBody');
  if (!body) return;

  const rows = questions
    .map(
      (q) => `
      <div style="border:1px solid var(--line);border-radius:14px;padding:10px 12px;margin-bottom:8px;background:#fffdfa">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:start">
          <strong style="font-size:12px;flex:1">${esc(q.prompt)}</strong>
          <span style="font-size:10px;color:${q.active ? '#2a7191' : '#a65448'}">${q.active ? '● نشط' : '○ معطّل'}</span>
        </div>
        <div style="font-size:11px;color:var(--muted);margin:4px 0">
          الإجابة الصحيحة: <b>${esc(q.choices[q.correctIndex] ?? '')}</b> · ${esc(q.mode)} · ${esc(q.difficulty)} · ${esc(q.category || 'بدون تصنيف')}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
          <button class="btn light" data-edit="${q.id}">تعديل</button>
          <button class="btn light" data-toggle="${q.id}">${q.active ? 'تعطيل' : 'تفعيل'}</button>
          <button class="btn outline" data-del="${q.id}">حذف</button>
        </div>
      </div>`,
    )
    .join('');

  body.innerHTML = `
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center">
      <button class="btn" id="addQ">+ إضافة سؤال جديد</button>
      <span style="font-size:11px;color:var(--muted)">${questions.length} سؤالاً · النشطة تظهر في اللعب الجماعي</span>
    </div>
    <div id="qForm"></div>
    ${rows || '<div style="font-size:11px;color:var(--muted)">لا توجد أسئلة بعد.</div>'}
    <div class="notice" id="adminNotice"></div>`;

  $('#addQ')?.addEventListener('click', () => showQuestionForm(null));

  body.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach((b) => {
    b.addEventListener('click', () => {
      const q = questions.find((x) => x.id === b.dataset.edit);
      if (q) showQuestionForm(q);
    });
  });
  body.querySelectorAll<HTMLButtonElement>('[data-toggle]').forEach((b) => {
    b.addEventListener('click', async () => {
      const q = questions.find((x) => x.id === b.dataset.toggle);
      if (!q) return;
      try {
        await setQuestionActive(q.id, !q.active);
        toast(q.active ? 'تم تعطيل السؤال' : 'تم تفعيل السؤال');
        await reloadQuestions();
      } catch (error) {
        notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر التغيير.');
      }
    });
  });
  body.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((b) => {
    b.addEventListener('click', async () => {
      if (!b.dataset.del || !window.confirm('حذف هذا السؤال نهائياً؟')) return;
      try {
        await deleteQuestion(b.dataset.del);
        toast('تم حذف السؤال');
        await reloadQuestions();
      } catch (error) {
        notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الحذف.');
      }
    });
  });
}


function showQuestionForm(q: Awaited<ReturnType<typeof listQuestions>>[number] | null): void {
  const form = $('#qForm');
  if (!form) return;
  const choices = q?.choices ?? ['', '', '', ''];
  form.innerHTML = `
    <div style="border:1px dashed var(--line);border-radius:14px;padding:12px;margin-bottom:12px;background:#fcf9f4">
      <strong style="font-size:12px">${q ? 'تعديل سؤال' : 'سؤال جديد'}</strong>
      <div class="field" style="margin-top:8px"><label>نص السؤال</label><input id="qPrompt" value="${esc(q?.prompt ?? '')}" placeholder="اكتب السؤال"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
        <div class="field"><label>الخيار 1</label><input id="qA0" value="${esc(choices[0] ?? '')}"></div>
        <div class="field"><label>الخيار 2</label><input id="qA1" value="${esc(choices[1] ?? '')}"></div>
        <div class="field"><label>الخيار 3</label><input id="qA2" value="${esc(choices[2] ?? '')}"></div>
        <div class="field"><label>الخيار 4</label><input id="qA3" value="${esc(choices[3] ?? '')}"></div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
        <div class="field"><label>رقم الإجابة الصحيحة (1–4)</label><input id="qCorrect" type="number" min="1" max="4" value="${(q?.correctIndex ?? 0) + 1}"></div>
        <div class="field"><label>النمط</label>
          <select id="qMode" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:12px;font:inherit">
            <option value="solo" ${q?.mode === 'solo' ? 'selected' : ''}>solo (فردي)</option>
            <option value="team" ${q?.mode === 'team' ? 'selected' : ''}>team (فرق)</option>
            <option value="any" ${q?.mode === 'any' || !q ? 'selected' : ''}>any (الكل)</option>
          </select>
        </div>
        <div class="field"><label>الصعوبة</label>
          <select id="qDiff" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:12px;font:inherit">
            <option value="easy" ${q?.difficulty === 'easy' ? 'selected' : ''}>easy</option>
            <option value="medium" ${q?.difficulty === 'medium' || !q ? 'selected' : ''}>medium</option>
            <option value="hard" ${q?.difficulty === 'hard' ? 'selected' : ''}>hard</option>
          </select>
        </div>
        <div class="field"><label>التصنيف</label><input id="qCat" value="${esc(q?.category ?? '')}" placeholder="علوم / تاريخ / فضاء…"></div>
      </div>
      <div class="field" style="margin-top:8px"><label>شرح الإجابة</label><input id="qEx" value="${esc(q?.explanation ?? '')}" placeholder="يظهر بعد الإجابة"></div>
      <label style="display:flex;gap:8px;align-items:center;font-size:12px;margin-top:8px">
        <input id="qActive" type="checkbox" ${q?.active === false ? '' : 'checked'}> سؤال نشط
      </label>
      <div style="display:flex;gap:8px;margin-top:10px">
        <button class="btn" id="saveQ">حفظ</button>
        <button class="btn light" id="cancelQ">إلغاء</button>
      </div>
    </div>`;

  // تمرير الشاشة إلى النموذج — بدونه يظن المستخدم أن «تعديل»/«إضافة» لا يفعل شيئًا
  // لأنه يُفتح أعلى القائمة بعيدًا عن العنصر المضغوط.
  scrollToElement(form);
  $<HTMLInputElement>('#qPrompt')?.focus({ preventScroll: true });

  $('#cancelQ')?.addEventListener('click', () => (form.innerHTML = ''));
  $('#saveQ')?.addEventListener('click', async () => {
    const prompt = ($<HTMLInputElement>('#qPrompt')?.value ?? '').trim();
    const choices = [0, 1, 2, 3].map((i) => ($<HTMLInputElement>(`#qA${i}`)?.value ?? '').trim()).filter(Boolean);
    const correct = Math.min(Math.max(Number(($<HTMLInputElement>('#qCorrect')?.value ?? '1')) - 1, 0), Math.max(choices.length - 1, 0));
    if (!prompt || choices.length < 2) {
      notice('#adminNotice', 'أدخل السؤال و2 خيارات على الأقل.');
      return;
    }
    try {
      await upsertQuestion({
        id: q?.id ?? null,
        prompt,
        choices,
        correctIndex: correct,
        explanation: ($<HTMLInputElement>('#qEx')?.value ?? '').trim(),
        mode: ($<HTMLSelectElement>('#qMode')?.value ?? 'any'),
        category: ($<HTMLInputElement>('#qCat')?.value ?? '').trim(),
        difficulty: ($<HTMLSelectElement>('#qDiff')?.value ?? 'medium'),
        active: ($<HTMLInputElement>('#qActive')?.checked ?? true),
      });
      toast(q ? 'تم تحديث السؤال' : 'تمت إضافة السؤال');
      await reloadQuestions();
    } catch (error) {
      notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الحفظ.');
    }
  });
}

function renderMenuSection(): void {
  const body = $('#adminBody');
  if (!body) return;

  const rows = menuItems.map((m) => `
    <div style="display:flex;gap:10px;border:1px solid var(--line);border-radius:14px;padding:10px 12px;margin-bottom:8px;background:#fffdfa;align-items:center">
      ${m.imageUrl ? `<img src="${esc(m.imageUrl)}" alt="" style="width:52px;height:52px;object-fit:cover;border-radius:10px;flex:none">` : `<div style="width:52px;height:52px;border-radius:10px;background:#f3eee6;display:grid;place-items:center;flex:none;font-size:18px">${icon('coffee')}</div>`}
      <div style="flex:1;min-width:0">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:start">
          <strong style="font-size:12px">${esc(m.name)}</strong>
          <span style="font-size:10px;color:${m.active ? '#2a7191' : '#a65448'}">${m.active ? '● نشط' : '○ معطّل'}</span>
        </div>
        <div style="font-size:11px;color:var(--muted);margin:2px 0">${esc(m.description || '')}</div>
        <div style="font-size:11px;color:var(--muted)">السعر: ${m.price} ر.س${m.allergens?.length ? ` · يحتوي: ${m.allergens.map((a) => esc(a)).join('، ')}` : ''}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
          <button class="btn light" data-medit="${m.id}">تعديل</button>
          <button class="btn outline" data-mdel="${m.id}">حذف</button>
          <button class="btn light" data-mstock="${m.id}" data-mactive="${m.active === false ? 0 : 1}">${m.active === false ? 'إتاحة للطلب' : 'نفد المخزون'}</button>
        </div>
      </div>
    </div>`).join('');

  body.innerHTML = `
    <button class="btn" id="addItem" style="margin-bottom:10px">+ إضافة منتج للمنيو</button>
    <div id="mForm"></div>
    ${rows || '<div style="font-size:11px;color:var(--muted)">لا توجد منتجات بعد.</div>'}
    <div class="notice" id="adminNotice"></div>`;

  $('#addItem')?.addEventListener('click', () => showMenuForm(null));

  body.querySelectorAll<HTMLButtonElement>('[data-medit]').forEach((b) => {
    b.addEventListener('click', () => {
      const item = menuItems.find((x) => x.id === b.dataset.medit);
      if (item) showMenuForm(item);
    });
  });

  body.querySelectorAll<HTMLButtonElement>('[data-mdel]').forEach((b) => {
    b.addEventListener('click', async () => {
      if (!b.dataset.mdel || !window.confirm('حذف هذا المنتج من المنيو نهائيا')) return;
      busy(b, true);
      try {
        await deleteMenuItem(b.dataset.mdel);
        toast('تم حذف المنتج');
        await reloadMenu();
      } catch (error) {
        busy(b, false);
        notice('#adminNotice', error instanceof Error ? error.message : 'تعذر الحذف.');
      }
    });
  });

  body.querySelectorAll<HTMLButtonElement>('[data-mstock]').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = b.dataset.mstock ?? '';
      const next = b.dataset.mactive !== '1';
      if (!id) return;
      busy(b, true);
      try {
        await setMenuActive(id, next);
        toast(next ? 'المنتج متاح للطلب الآن' : 'تم تعطيل المنتج (نفد المخزون)');
        await reloadMenu();
      } catch (error) {
        busy(b, false);
        notice('#adminNotice', error instanceof Error ? error.message : 'تعذر التحديث.');
      }
    });
  });
}

function showMenuForm(item: MenuItem | null): void {
  const form = $('#mForm');
  if (!form) return;
  form.innerHTML = `
    <div style="border:1px dashed var(--line);border-radius:14px;padding:12px;margin-bottom:12px;background:#fcf9f4">
      <strong style="font-size:12px">${item ? 'تعديل منتج' : 'منتج جديد'}</strong>
      <div class="field" style="margin-top:8px"><label>اسم المنتج</label><input id="mName" value="${esc(item?.name ?? '')}" placeholder="قهوة عربية أصيلة"></div>
      <div class="field" style="margin-top:8px">
        <label>صورة المنتج</label>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <div id="mImgPreview" style="width:64px;height:64px;border-radius:12px;overflow:hidden;background:#f3eee6;display:grid;place-items:center;flex:none;font-size:22px">${item?.imageUrl ? `<img src="${esc(item.imageUrl)}" alt="" style="width:100%;height:100%;object-fit:cover">` : 'صورة'}</div>
          <div style="flex:1;min-width:160px">
            <input id="mImageFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" style="font:inherit;font-size:12px;width:100%">
            <div class="admin-hint" style="margin:4px 0 0">اختر صورة من جهازك (PNG / JPG / WEBP / GIF / SVG — حتى 3 م.ب، والنقطية تُصغَّر تلقائياً) أو الصق رابطاً بالأسفل.</div>
          </div>
        </div>
        <input id="mImage" dir="ltr" value="${esc(item?.imageUrl ?? '')}" placeholder="https://…" style="margin-top:8px;width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:12px;font:inherit;font-size:12px">
      </div>
      <div class="field" style="margin-top:8px"><label>الوصف</label><input id="mDesc" value="${esc(item?.description ?? '')}" placeholder="وصف قصير"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
        <div class="field"><label>السعر (ر.س)</label><input id="mPrice" type="number" min="0" step="0.5" value="${item?.price ?? 0}"></div>
        <div class="field"><label>ترتيب العرض</label><input id="mSort" type="number" min="0" value="${item?.sortOrder ?? 0}"></div>
      </div>
      <div class="field" style="margin-top:8px"><label>التصنيف (مثال: قهوة ساخنة، حلويات)</label><input id="mCategory" value="${esc(item?.category ?? '')}" placeholder="اتركه فارغاً لإظهار المنتج في «المنيو»"></div>
      <div class="field" style="margin-top:8px"><label>مسببات الحساسية (مفصولة بفاصلة ،)</label><input id="mAllergens" value="${esc((item?.allergens ?? []).join('، '))}" placeholder="جلوتين، ألبان، مكسرات"></div>
      <label style="display:flex;gap:8px;align-items:center;font-size:12px;margin-top:8px">
        <input id="mActive" type="checkbox" ${item?.active === false ? '' : 'checked'}> منتج نشط (يظهر للعميل)
      </label>
      <div style="display:flex;gap:8px;margin-top:10px">
        <button class="btn" id="saveM">حفظ</button>
        <button class="btn light" id="cancelM">إلغاء</button>
      </div>
    </div>`;

  // تمرير الشاشة إلى النموذج — بدونه يظن المستخدم أن «تعديل» لا يفعل شيئًا
  // لأنه يُفتح أعلى القائمة بعيدًا عن العنصر المضغوط.
  scrollToElement(form);
  $<HTMLInputElement>('#mName')?.focus({ preventScroll: true });

  $('#cancelM')?.addEventListener('click', () => (form.innerHTML = ''));

  // رفع الصورة من الجهاز ومعاينتها فوراً
  const fileInput = $<HTMLInputElement>('#mImageFile');
  const preview = $<HTMLElement>('#mImgPreview');
  const urlInput = $<HTMLInputElement>('#mImage');
  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    // معاينة محلية فورية قبل الرفع
    if (preview) {
      const url = URL.createObjectURL(file);
      preview.innerHTML = `<img src="${url}" alt="" style="width:100%;height:100%;object-fit:cover">`;
    }
    if (urlInput) urlInput.placeholder = 'جارٍ رفع الصورة…';
    void uploadMenuItemImage(file)
      .then((publicUrl) => {
        if (urlInput) {
          urlInput.value = publicUrl;
          urlInput.placeholder = 'https://…';
        }
        if (preview) preview.innerHTML = `<img src="${esc(publicUrl)}" alt="" style="width:100%;height:100%;object-fit:cover">`;
        toast('تم رفع الصورة');
      })
      .catch((error: unknown) => {
        if (urlInput) urlInput.placeholder = 'https://…';
        if (preview) preview.innerHTML = 'صورة';
        notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر رفع الصورة.');
      });
  });

  $('#saveM')?.addEventListener('click', async () => {
    const name = ($<HTMLInputElement>('#mName')?.value ?? '').trim();
    const imageUrl = ($<HTMLInputElement>('#mImage')?.value ?? '').trim();
    const price = Number(($<HTMLInputElement>('#mPrice')?.value ?? '0'));
    const sortOrder = Number(($<HTMLInputElement>('#mSort')?.value ?? '0'));
    const allergens = ($<HTMLInputElement>('#mAllergens')?.value ?? '').split(/[،,]/).map((s) => s.trim()).filter(Boolean);
    if (!name) {
      notice('#adminNotice', 'اسم المنتج فارغ.');
      return;
    }
    if (imageUrl && !/^https?:\/\//.test(imageUrl)) {
      notice('#adminNotice', 'رابط الصورة يجب أن يبدأ بـ https://');
      return;
    }
    try {
      await upsertMenuItem({
        id: item?.id ?? null,
        name,
        imageUrl,
        allergens,
        price: Number.isFinite(price) && price > 0 ? price : 0,
        description: ($<HTMLInputElement>('#mDesc')?.value ?? '').trim(),
        category: ($<HTMLInputElement>('#mCategory')?.value ?? '').trim(),
        active: ($<HTMLInputElement>('#mActive')?.checked ?? true),
        sortOrder: Number.isFinite(sortOrder) ? sortOrder : 0,
      });
      toast(item ? 'تم تحديث المنتج' : 'تمت إضافة المنتج');
      await reloadMenu();
    } catch (error) {
      notice('#adminNotice', error instanceof Error ? error.message : 'تعذّر الحفظ.');
    }
  });
}


