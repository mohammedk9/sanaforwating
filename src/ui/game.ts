/**
 * لوحة الألعاب: فتح اللعبة المختارة وإغلاقها.
 * — ألعاب الذكاء (quiz/riddle/memory) تُفتح في لوحة الرئيسية الصغيرة.
 * — ألعاب سَنا (sanaGameArt) تُفتح في صفحة سَنا المنفصلة بتبويباتها.
 */
import { $, $$ } from './dom.ts';
import { hideRoomBox } from './match.ts';
import { icon } from './icons.ts';
import { startQuiz, stopQuiz } from '../games/quiz.ts';
import { startRiddle, stopRiddle } from '../games/riddle.ts';
import { startMemory, stopMemory } from '../games/memory.ts';
import { startSanaGameArt, stopSanaGameArt } from '../games/sanaGameArt.ts';
import { mountGameZoom } from './gameZoom.ts';

type GameKind = 'quiz' | 'riddle' | 'memory' | 'sanaGameArt';

function stopAll(): void {
  stopQuiz();
  stopRiddle();
  stopMemory();
  stopSanaGameArt();
}

/* أدوات التكبير/التصغير داخل اللعبة نفسها — تُزرع في محتوى اللعبة (انظر gameZoom.ts). */

function revealPanel(panel: HTMLElement | null): void {
  if (!panel) return;
  panel.classList.add('open');
  panel.removeAttribute('hidden');
  scrollPanelToTop(panel);
}

/**
 * تمرير شاشة اللعب إلى أعلى اللوحة عند فتح اللعبة — ليصعد العميل مباشرة إلى شاشة اللعب.
 * `scrollIntoView({block:'start'})` مع `scroll-margin-top` في CSS تُبقي اللوحة تحت الترويسة
 * وفوق الشريط السفلي الثابت؛ ونحترم تفضيل تقليل الحركة.
 */
export function scrollPanelToTop(panel: HTMLElement | null): void {
  if (!panel) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  panel.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}

/** شاشة بداية موحّدة: لا تبدأ اللعبة إلا بزر «ابدأ» واضح (لا باللمس العشوائي على اللوحة). */
function showStartScreen(
  content: HTMLElement,
  titleText: string,
  desc: string,
  startLabel: string,
  onStart: () => void,
): void {
  content.innerHTML = `
    <div class="game-start-screen">
      <div class="game-start-ico" aria-hidden="true">${icon('play', 'ico ico-lg')}</div>
      <h3>${titleText}</h3>
      <p>${desc}</p>
      <button type="button" class="btn game-start-btn" id="gameStartBtn">${icon('play')} ${startLabel}</button>
      <small>اضغط «${startLabel}» لبدء اللعب — اللمس على اللوحة وحده لا يبدأ اللعبة.</small>
    </div>`;
  mountGameZoom(content, content);
  content.querySelector<HTMLButtonElement>('#gameStartBtn')?.addEventListener('click', onStart);
}

/** فتح لعبة داخل لوحة معينة (الرئيسية أو صفحة سَنا). */
export function openGame(type: string, target: 'home' | 'sana' = 'home'): void {
  stopAll();
  const isSana = type === 'sanaGameArt';
  const panel = (isSana ? $('#sanaGamesPanel') : $('#gamePanel')) as HTMLElement | null;
  const title = isSana ? $('#sanaGamesTitle') : $('#gameTitle');
  const content = ((isSana ? $('#sanaGamesContent') ?? $('#gameContent') : $('#gameContent')) as HTMLElement | null) ?? null;
  if (!panel || !content) return;
  // تكبير الذكاء من هنا؛ أما ألعاب سَنا فيُزرع التكبير داخل كل تبويب على حدة (sanaGameArt) حتى لا يتضاعف
  if (!isSana) mountGameZoom(content);
  panel.classList.add('open');
  panel.removeAttribute('hidden');
  // تأكد أن الصفحة المنفصلة ظاهرة
  if (isSana) {
    $('#sanaGamesView')?.classList.remove('hidden');
    $('#homeView')?.classList.add('hidden');
    $('#menuView')?.classList.add('hidden');
  }
  if (target === 'home') hideRoomBox();

  if (type === 'quiz') {
    if (title) title.textContent = 'تحدي المعرفة';
    // اللوبي نفسه خطوة بداية واضحة (اختيار اللاعبين ثم «ابدأ المباراة») — نعرضه مباشرة
    startQuiz();
    revealPanel(panel);
    return;
  }
  if (type === 'riddle') {
    if (title) title.textContent = 'لغز سريع';
    showStartScreen(
      content,
      'لغز سريع',
      'ثلاثة ألغاز متعاقبة مع تلميحات متدرجة. كلما أجبت بسرعة وبلا تلميحات زادت نقاطك.',
      'ابدأ اللغز',
      () => startRiddle(),
    );
    revealPanel(panel);
    return;
  }
  if (type === 'sanaGameArt') {
    if (title) title.textContent = 'ألعاب سَنا';
    // دخول مباشر من الصفحة الرئيسية: ننقل للمشاهدة المنفصلة أولاً
    if (target !== 'sana') {
      $('#sanaGamesView')?.classList.remove('hidden');
      $('#homeView')?.classList.add('hidden');
      $('#menuView')?.classList.add('hidden');
      $('#navSanaGames')?.classList.add('active');
      $('#navOrder')?.classList.remove('active');
    }
    startSanaGameArt();
    revealPanel(panel);
    return;
  }
  if (title) title.textContent = 'اختبار الذاكرة';
  showStartScreen(
    content,
    'اختبار الذاكرة',
    'اكشف البطاقات واعثر على الأزواج المتشابهة. كلما قلّت المحاولات والوقت كانت نتيجتك أفضل.',
    'ابدأ الذاكرة',
    () => startMemory(),
  );
  revealPanel(panel);
}

/** تهيئة أزرار الألعاب. */
export function initGamePanel(): void {
  $$<HTMLButtonElement>('[data-game]').forEach((btn) => {
    const kind = (btn.dataset.game ?? '') as GameKind;
    btn.addEventListener('click', () => openGame(kind, 'home'));
  });
  // أزرار الذكاء داخل صفحة الألعاب تستبدل محتوى لوحتها النشطة بدل تمرير الصفحة.
  $$<HTMLButtonElement>('[data-brain-game]').forEach((btn) => {
    btn.addEventListener('click', () => openGame(btn.dataset.brainGame ?? '', 'home'));
  });

  $('#closeGame')?.addEventListener('click', () => {
    stopAll();
    $('#gamePanel')?.classList.remove('open');
  });

  // زر الإغلاق في صفحة سَنا المنفصلة
  $('#closeSanaGames')?.addEventListener('click', () => {
    stopAll();
    $('#sanaGamesPanel')?.classList.remove('open');
  });
}
