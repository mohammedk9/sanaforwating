/**
 * «اختبار الذاكرة» — لعبة خفيفة مستقلة.
 * صعوبتان (6 أو 12 بطاقة)، محاولات ووقت، وأفضل نتيجة محلية.
 * النقاط على الخادم حسب الأداء عند الإكمال فقط (حتى 300):
 * ٦ بطاقات حتى 150، و١٢ بطاقة حتى 300 — كلما قلّت المحاولات والوقت زادت النقاط.
 */
import { $, $$, safeDelay, readNumber, writeNumberBest } from '../ui/dom.ts';
import { recordCasualScore } from '../net/scores.ts';
import { mountBrainRank } from '../ui/gamesRank.ts';
import { mountGameZoom } from '../ui/gameZoom.ts';

const PAIR_ICONS = ['☕', '✦', '✿', '♥', '☾', '❀'];
const BEST_KEY_6 = 'sanamemory.best.6';
const BEST_KEY_12 = 'sanamemory.best.12';
let cancelHide: (() => void) | null = null;
let clockTimer: number | undefined;

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes > 0 ? `${minutes}:${String(rest).padStart(2, '0')}` : `${rest} ث`;
}

export function startMemory(): void {
  stopMemory();
  const title = $('#gameTitle');
  const content = $('#gameContent');
  if (title) title.textContent = 'اختبار الذاكرة';
  if (!content) return;

  content.innerHTML = `
    <p style="font-size:12px;color:#8c8178;margin-top:0">اكشف البطاقات واعثر على الأزواج المتشابهة. كلما قلّت المحاولات والوقت كانت نتيجتك أفضل.</p>
    <div class="skill-row" role="group" aria-label="اختر حجم الشبكة">
      <button type="button" class="btn light game-icon-btn" id="memorySize6" aria-pressed="true">سريعة · ٦ بطاقات</button>
      <button type="button" class="btn light game-icon-btn" id="memorySize12" aria-pressed="false">متوسطة · ١٢ بطاقة</button>
    </div>
    <div class="memory-hud" aria-live="polite">
      <span id="memoryPairs">الأزواج: ٠ / ٣</span>
      <span id="memoryTries">المحاولات: ٠</span>
      <span id="memoryTime">الوقت: ٠ ث</span>
      <span id="memoryBest">الأفضل: —</span>
    </div>
    <div id="memoryGrid" class="memory-grid memory-grid-3"></div>
    <div class="game-feedback" id="memoryFeedback" aria-live="polite">ابدأ بقلب بطاقتين.</div>
    <div class="game-actions">
      <small>النقاط تُسجَّل عند إكمال اللوحة كاملة.</small>
      <button type="button" class="btn light game-icon-btn" id="memoryRestart">جولة جديدة</button>
    </div>`;

  let pairs = 3;
  let order: string[] = [];
  let opened: HTMLButtonElement[] = [];
  let matched = 0;
  let tries = 0;
  let startedAt = 0;
  let finished = false;

  const bestKey = (): string => (pairs === 3 ? BEST_KEY_6 : BEST_KEY_12);

  const paintHud = (): void => {
    const pairsEl = $('#memoryPairs');
    const triesEl = $('#memoryTries');
    const timeEl = $('#memoryTime');
    const bestEl = $('#memoryBest');
    if (pairsEl) pairsEl.textContent = `الأزواج: ${matched} / ${pairs}`;
    if (triesEl) triesEl.textContent = `المحاولات: ${tries}`;
    if (timeEl) timeEl.textContent = `الوقت: ${startedAt ? formatTime(Date.now() - startedAt) : '٠ ث'}`;
    if (bestEl) {
      const best = readNumber(bestKey());
      bestEl.textContent = best > 0 ? `الأفضل: ${best} محاولة` : 'الأفضل: —';
    }
  };

  const stopClock = (): void => {
    window.clearInterval(clockTimer);
    clockTimer = undefined;
  };
  const startClock = (): void => {
    stopClock();
    clockTimer = window.setInterval(paintHud, 500);
  };

  const newRound = (nextPairs: number): void => {
    cancelHide?.();
    cancelHide = null;
    stopClock();
    pairs = nextPairs;
    order = shuffle([...PAIR_ICONS.slice(0, pairs), ...PAIR_ICONS.slice(0, pairs)]);
    opened = [];
    matched = 0;
    tries = 0;
    startedAt = 0;
    finished = false;

    $('#memorySize6')?.setAttribute('aria-pressed', String(pairs === 3));
    $('#memorySize12')?.setAttribute('aria-pressed', String(pairs === 6));

    const grid = $('#memoryGrid');
    if (!grid) return;
    grid.className = pairs === 3 ? 'memory-grid memory-grid-3' : 'memory-grid memory-grid-4';
    grid.innerHTML = order
      .map((_icon, i) => `<button type="button" data-card="${i}" class="memory-card" aria-label="بطاقة مخفية ${i + 1}">؟</button>`)
      .join('');

    const feedback = $('#memoryFeedback');
    if (feedback) feedback.textContent = 'ابدأ بقلب بطاقتين.';
    paintHud();

    $$<HTMLButtonElement>('[data-card]').forEach((card) => {
      card.addEventListener('click', () => {
        if (finished || card.dataset.done || card.dataset.open || opened.length >= 2) return;
        if (!startedAt) { startedAt = Date.now(); startClock(); }

        const cardIndex = Number(card.dataset.card);
        const icon = order[cardIndex];
        card.textContent = icon;
        card.classList.add('open');
        card.dataset.open = '1';
        card.setAttribute('aria-label', `بطاقة ${icon}`);
        opened.push(card);
        if (opened.length < 2) return;

        tries++;
        const [first] = opened;

        if (order[Number(first.dataset.card)] === icon) {
          for (const open of opened) {
            open.dataset.done = '1';
            open.classList.add('done');
            open.setAttribute('disabled', 'true');
          }
          matched++;
          opened = [];
          paintHud();
          const feedbackEl = $('#memoryFeedback');
          if (matched === pairs) {
            finished = true;
            const elapsedMs = Date.now() - startedAt;
            const elapsed = formatTime(elapsedMs);
            const isBest = writeNumberBest(bestKey(), tries);
            stopClock();
            paintHud();
            // نقاط حسب الأداء: أساس حسب الحجم، وخصم على المحاولات الزائدة والوقت الطويل.
            const base = pairs === 3 ? 150 : 300;
            const perfectTries = pairs === 3 ? 3 : 6;
            const extraTries = Math.max(0, tries - perfectTries);
            const seconds = Math.floor(elapsedMs / 1000);
            const timePenalty = pairs === 3 ? Math.max(0, seconds - 30) : Math.max(0, Math.floor((seconds - 60) / 2));
            const pts = Math.max(30, base - extraTries * 8 - timePenalty);
            if (feedbackEl) {
              feedbackEl.textContent = `رائع! أكملت اللوحة في ${tries} محاولة و${elapsed} — نقاطك ${pts}${isBest ? ' (رقم قياسي جديد)' : ''}`;
            }
            void recordCasualScore('memory', pts);
          } else if (feedbackEl) {
            feedbackEl.textContent = `صحيح! تبقّى ${pairs - matched} ${pairs - matched === 1 ? 'زوج' : 'أزواج'}.`;
          }
          return;
        }

        const pair = [...opened];
        opened = [];
        const feedbackEl = $('#memoryFeedback');
        if (feedbackEl) feedbackEl.textContent = 'ليست متطابقة — تذكّر أماكنهما.';
        paintHud();
        cancelHide?.();
        cancelHide = safeDelay(720, () => {
          for (const open of pair) {
            open.textContent = '؟';
            open.classList.remove('open');
            delete open.dataset.open;
            open.setAttribute('aria-label', `بطاقة مخفية ${Number(open.dataset.card) + 1}`);
          }
        });
      });
    });
  };

  $('#memorySize6')?.addEventListener('click', () => newRound(3));
  $('#memorySize12')?.addEventListener('click', () => newRound(6));
  $('#memoryRestart')?.addEventListener('click', () => newRound(pairs));
  mountGameZoom(content as HTMLElement, content as HTMLElement);
  newRound(3);
  mountBrainRank('memory');
}

export function stopMemory(): void {
  cancelHide?.();
  cancelHide = null;
  window.clearInterval(clockTimer);
  clockTimer = undefined;
}
