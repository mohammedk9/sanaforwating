/**
 * «جرّب ألعابنا» — صفحة الألعاب المنفصلة بقسمين:
 *  • ألعاب الذكاء: تحدي المعرفة / لغز سريع / اختبار الذاكرة (+ غرفة الأصدقاء أونلاين)
 *  • ألعاب سَنا: ارسم على فنجانك / اصطد الحبوب / ورديّة الباريستا / برج الأكواب / ادمج القهوة / قطّع القهوة
 * عند تشغيل لعبة سَنا نعرض صفحة سَنا المنفصلة ونفتح التبويب المطلوب مباشرة.
 */
import { $, $$, safeDelay } from './dom.ts';
import { openGame } from './game.ts';

export type SanaTab = 1 | 2 | 3 | 4 | 5 | 6;

interface GameDef { title: string; desc: string; icon: string; art: string; meta: string; action: string }

const BRAIN: Array<GameDef & { kind: 'quiz' | 'riddle' | 'memory' }> = [
  { kind: 'quiz', title: 'تحدي المعرفة', desc: 'أسئلة عامة، سرعة بديهة ونقاط.', icon: '🧠', art: 'art-quiz', meta: 'فردي أو مع الأصدقاء', action: 'ابدأ التحدي' },
  { kind: 'riddle', title: 'لغز سريع', desc: 'فكّر جيداً وحاول الوصول للحل.', icon: '💡', art: 'art-riddle', meta: 'دقيقة واحدة', action: 'جرّب الآن' },
  { kind: 'memory', title: 'اختبار الذاكرة', desc: 'هل تتذكر أماكن البطاقات المتشابهة؟', icon: '🃏', art: 'art-memory', meta: 'تحدٍّ فردي', action: 'العب الآن' },
];

const SANA: Array<GameDef & { tab: SanaTab }> = [
  { tab: 1, title: 'ارسم على فنجانك', desc: 'لوّن فنجان اللاتيه وشارك رسمتك مع روّاد سَنا.', icon: '🎨', art: 'art-lattee', meta: 'رسم + معرض', action: 'ارسم الآن' },
  { tab: 2, title: 'اصطد الحبوب', desc: 'اجمع حبوب البن في الفنجان… واحذر القنابل 💣!', icon: '🫘', art: 'art-beans', meta: 'سرعة وردود فعل', action: 'العب الآن' },
  { tab: 3, title: 'ورديّة الباريستا', desc: '٣ زبائن ينتظرون قهوتك — هل تلحق التحضير؟', icon: '☕', art: 'art-barista', meta: 'محاكاة باريستا', action: 'ابدأ الوردية' },
  { tab: 4, title: 'برج الأكواب', desc: 'كدّس الأكواب أعلى ما تستطيع دون أن يسقط البرج.', icon: '🥤', art: 'art-tower', meta: 'هدف ٢٥ كوباً', action: 'ابدأ التكديس' },
  { tab: 5, title: 'ادمج القهوة', desc: 'ادمج القطع المتشابهة حتى تصل إلى شعار سَنا.', icon: '🔀', art: 'art-merge', meta: 'اسحب وادمج', action: 'ادمج الآن' },
  { tab: 6, title: 'نينجا البُن', desc: 'قطّع أكياس البن والحلويات بالتمرير، نفّذ طلب العميل، واحذر الكيس المحروق!', icon: '🔪', art: 'art-slice', meta: 'لعبة جديدة', action: 'ابدأ الخدمة' },
];

function cardHtml(g: GameDef, attr: string): string {
  return `<article class="game-card">
    <div class="game-art ${g.art}" aria-hidden="true">${g.icon}</div>
    <h3>${g.title}</h3>
    <p>${g.desc}</p>
    <div class="game-meta">
      <span>${g.meta}</span>
      <button type="button" class="game-play-btn" ${attr}>▶ ${g.action}</button>
    </div>
  </article>`;
}

function renderHub(): void {
  const brain = $('#brainGamesGrid');
  const sana = $('#sanaGamesGrid');
  if (brain) brain.innerHTML = BRAIN.map((g) => cardHtml(g, `data-brain-game="${g.kind}"`)).join('');
  if (sana) sana.innerHTML = SANA.map((g) => cardHtml(g, `data-sana-tab="${g.tab}"`)).join('');
}

let cancelOpen: (() => void) | null = null;

function openSanaTab(tab: SanaTab): void {
  openGame('sanaGameArt', 'sana');
  cancelOpen?.();
  // لوحة سَنا تُرسم عبر requestAnimationFrame في showView — ننتظر ظهور التبويبات ثم نضغط المطلوب.
  let tries = 0;
  const tryOpen = (): void => {
    const btn = $<HTMLButtonElement>(`#sgT${tab}`);
    if (btn) { btn.click(); return; }
    if (tries++ < 20) cancelOpen = safeDelay(60, tryOpen);
  };
  tryOpen();
}

/** تهيئة صفحة «جرّب ألعابنا»: بناء البطاقات مرة واحدة وربط النقرات. */
export function initGamesHub(): void {
  renderHub();
  $$<HTMLElement>('[data-brain-game]').forEach((el) => {
    el.addEventListener('click', () => openGame(el.dataset.brainGame ?? '', 'home'));
  });
  $$<HTMLElement>('[data-sana-tab]').forEach((el) => {
    el.addEventListener('click', () => openSanaTab(Number(el.dataset.sanaTab ?? 1) as SanaTab));
  });
}
