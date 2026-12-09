/**
 * أدوات تكبير/تصغير اللعبة نفسها — تُزرع داخل محتوى اللعبة (وليس في ترويسة اللوحة).
 * كل لعبة لها شريطها ومقاسها المستقل (حالة لكل نسخة): التكبير في لعبة لا يؤثر في أخرى،
 * وإعادة رسم المحتوى لا تُفقد الأداة ما دام `mountGameZoom` يُستدعى عند كل رسم.
 * تُستدعى عند فتح كل لعبة: للذكاء عبر game.ts، ولألعاب سَنا داخل sanaGameArt وكل لعبة فرعية.
 */
import { icon } from './icons.ts';

const ZOOM_STEPS = [0.7, 0.85, 1, 1.15, 1.35, 1.6];
const DEFAULT_IDX = 2;

const STYLE_ID = 'game-zoom-style';
function injectStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = `
    .game-zoom-bar{display:flex;align-items:center;gap:8px;justify-content:center;margin:0 0 12px;flex-wrap:wrap}
    .game-zoom-btn{width:40px;height:40px;border-radius:999px;border:2px solid var(--line);background:var(--paper);color:var(--ink);display:grid;place-items:center;cursor:pointer}
    .game-zoom-btn .ico{width:18px;height:18px}
    .game-zoom-btn:active{transform:scale(.92)}
    .game-zoom-btn:disabled{opacity:.45;cursor:default}
    .game-zoom-label{font-size:12px;font-weight:700;color:var(--muted)}
    :root[data-theme="dark"] .game-zoom-btn{background:#241a14;color:var(--ink);border-color:#5a4636}
  `;
  document.head.append(s);
}

interface ZoomState {
  idx: number;
  bar: HTMLElement;
  target: HTMLElement;
  apply: () => void;
}

/** زرع شريط تكبير واحد داخل `container` (يُحتفظ بالمقاس الحالي عند إعادة الزرع لنفس الهدف). */
export function mountGameZoom(container: HTMLElement, target?: HTMLElement): void {
  injectStyle();
  const tgt = target ?? container;
  if (!tgt.isConnected && tgt !== document.body) {
    // الهدف منفصل بعد تبديل المحتوى — لا نزرع في عنصر ميت
    return;
  }
  const key = 'gameZoomBar';
  const existing = (tgt as HTMLElement & { [key]?: ZoomState })[key];
  if (existing && existing.bar.isConnected) return;

  const state: ZoomState = {
    idx: existing?.idx ?? DEFAULT_IDX,
    bar: document.createElement('div'),
    target: tgt,
    apply: () => undefined,
  };
  state.bar.className = 'game-zoom-bar';
  state.bar.setAttribute('role', 'group');
  state.bar.setAttribute('aria-label', 'حجم اللعبة');
  state.bar.innerHTML = `
    <button type="button" class="game-zoom-btn" data-zoom="out" aria-label="تصغير اللعبة">${icon('search')}</button>
    <span class="game-zoom-label">حجم اللعبة</span>
    <button type="button" class="game-zoom-btn" data-zoom="in" aria-label="تكبير اللعبة">${icon('plus')}</button>
    <button type="button" class="game-zoom-btn" data-zoom="reset" aria-label="إعادة الحجم الافتراضي">${icon('restart')}</button>`;

  state.apply = (): void => {
    const z = ZOOM_STEPS[state.idx] ?? 1;
    tgt.style.transform = z === 1 ? '' : `scale(${z})`;
    tgt.style.transformOrigin = 'top center';
    state.bar.querySelectorAll<HTMLElement>('.game-zoom-btn').forEach((b) => {
      const kind = b.dataset.zoom;
      if (kind === 'in') b.toggleAttribute('disabled', state.idx >= ZOOM_STEPS.length - 1);
      if (kind === 'out') b.toggleAttribute('disabled', state.idx <= 0);
    });
  };

  state.bar.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-zoom]');
    if (!b || b.hasAttribute('disabled')) return;
    const kind = b.dataset.zoom;
    if (kind === 'in') state.idx = Math.min(ZOOM_STEPS.length - 1, state.idx + 1);
    else if (kind === 'out') state.idx = Math.max(0, state.idx - 1);
    else state.idx = DEFAULT_IDX;
    state.apply();
  });

  (tgt as HTMLElement & { [key]?: ZoomState })[key] = state;
  container.prepend(state.bar);
  state.apply();
}
