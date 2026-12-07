/**
 * «جرّب ألعابنا» — صفحة الألعاب المنفصلة بقسمين:
 *  • ألعاب الذكاء: تحدي المعرفة / لغز سريع / اختبار الذاكرة (+ غرفة الأصدقاء أونلاين)
 *  • ألعاب سَنا: ارسم على كوبك وانشره / اصطد حبوب القهوة / جرّب تكون باريستا / برج الأكواب / ادمج كلمات القهوة / قطع المحاصيل
 * عند تشغيل لعبة سَنا نعرض صفحة سَنا المنفصلة ونفتح التبويب المطلوب مباشرة.
 */
import { $, $$, safeDelay } from './dom.ts';
import { openGame, scrollPanelToTop } from './game.ts';
import { icon, type IconName } from './icons.ts';

export type SanaTab = 1 | 2 | 3 | 4 | 5 | 6;

interface GameDef { title: string; desc: string; icon: IconName; art: string; meta: string; action: string }

const BRAIN: Array<GameDef & { kind: 'quiz' | 'riddle' | 'memory' }> = [
  { kind: 'quiz', title: 'تحدي المعرفة', desc: 'أسئلة عامة، سرعة بديهة ونقاط.', icon: 'brain', art: 'art-quiz', meta: 'فردي أو مع الأصدقاء', action: 'ابدأ التحدي' },
  { kind: 'riddle', title: 'لغز سريع', desc: 'فكّر جيداً وحاول الوصول للحل.', icon: 'bulb', art: 'art-riddle', meta: 'دقيقة واحدة', action: 'جرّب الآن' },
  { kind: 'memory', title: 'اختبار الذاكرة', desc: 'هل تتذكر أماكن البطاقات المتشابهة؟', icon: 'cards', art: 'art-memory', meta: 'تحدٍّ فردي', action: 'العب الآن' },
];

const SANA: Array<GameDef & { tab: SanaTab }> = [
  { tab: 1, title: 'ارسم على كوبك وانشره', desc: 'لوّن فنجان اللاتيه وشارك رسمتك مع روّاد سَنا.', icon: 'palette', art: 'art-lattee', meta: 'رسم + معرض', action: 'ارسم الآن' },
  { tab: 2, title: 'اصطد حبوب القهوة', desc: 'اجمع حبوب البن في الفنجان… واحذر القنابل!', icon: 'bean', art: 'art-beans', meta: 'سرعة وردود فعل', action: 'العب الآن' },
  { tab: 3, title: 'جرّب تكون باريستا', desc: '٣ زبائن ينتظرون قهوتك — هل تلحق التحضير؟', icon: 'coffee', art: 'art-barista', meta: 'محاكاة باريستا', action: 'ابدأ الوردية' },
  { tab: 4, title: 'برج الأكواب', desc: 'كدّس الأكواب أعلى ما تستطيع دون أن يسقط البرج.', icon: 'tower', art: 'art-tower', meta: 'هدف ٢٥ كوباً', action: 'ابدأ التكديس' },
  { tab: 5, title: 'ادمج كلمات القهوة', desc: 'ادمج القطع المتشابهة حتى تصل إلى شعار سَنا.', icon: 'merge', art: 'art-merge', meta: 'اسحب وادمج', action: 'ادمج الآن' },
  { tab: 6, title: 'قطع المحاصيل', desc: 'قطّع أكياس البن والحلويات بالتمرير، نفّذ طلب العميل، واحذر الكيس المحروق!', icon: 'knife', art: 'art-slice', meta: 'لعبة جديدة', action: 'ابدأ الخدمة' },
];

function cardHtml(g: GameDef, attr: string): string {
  return `<article class="game-card">
    <div class="game-art ${g.art}" aria-hidden="true">${icon(g.icon)}</div>
    <h3>${g.title}</h3>
    <p>${g.desc}</p>
    <div class="game-meta">
      <span>${g.meta}</span>
      <button type="button" class="game-play-btn" ${attr}>${icon('play')} ${g.action}</button>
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
    if (btn) {
      btn.click();
      // بعد فتح التبويب المطلوب نمرّر الشاشة إلى لوحة اللعبة مباشرة (تنقّل سلس لأعلى اللوحة)
      cancelOpen = safeDelay(120, () => scrollPanelToTop($('#sanaGamesPanel') as HTMLElement | null));
      return;
    }
    if (tries++ < 20) cancelOpen = safeDelay(60, tryOpen);
  };
  tryOpen();
}

/** تهيئة صفحة «جرّب ألعابنا»: بناء البطاقات مرة واحدة وربط أزرار «العب» داخلها فقط (لا تستجيب البطاقة لأي ضغط آخر). */
export function initGamesHub(): void {
  renderHub();
  $$<HTMLElement>('[data-brain-game]').forEach((el) => {
    el.addEventListener('click', () => openGame(el.dataset.brainGame ?? '', 'home'));
  });
  $$<HTMLElement>('[data-sana-tab]').forEach((el) => {
    el.addEventListener('click', () => openSanaTab(Number(el.dataset.sanaTab ?? 1) as SanaTab));
  });
}
