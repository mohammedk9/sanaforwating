/**
 * صفحة «الرانك الأسبوعي» — أفضل اللاعبين لكل لعبة على حدة + الترتيب الأسبوعي العام.
 * البيانات من RPC: weekly_leaderboard (مجموع الأسبوع) و game_leaderboard (أفضل نتيجة لكل لعبة).
 * تفشل بصمت عند غياب Supabase/الشبكة مع رسالة واضحة.
 */
import { $, $$, esc } from './dom.ts';
import { icon } from './icons.ts';
import { gameLeaderboard, GAME_LABELS, type CasualGame, type GameLeaderboardRow } from '../net/scores.ts';
import { weeklyLeaderboard } from '../net/account.ts';
import { injectGameRankStyles } from './gamesRank.ts';
import { showView } from './order.ts';

const STYLE_ID = 'weekly-rank-style';
function injectWeeklyRankStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .weekly-rank-tabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
    .weekly-rank-tabs button{flex:1 1 auto;font:inherit;font-weight:700;font-size:12.5px;padding:9px 10px;border-radius:999px;border:1.5px solid var(--line);background:transparent;color:var(--ink);cursor:pointer}
    .weekly-rank-tabs button[aria-selected="true"]{background:var(--solid);color:var(--on-solid);border-color:var(--solid)}
    .weekly-rank-row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 10px;border-bottom:1px dashed #eee7df}
    .weekly-rank-row:last-child{border-bottom:0}
    .weekly-rank-name{display:flex;align-items:center;gap:6px;font-size:13px;min-width:0}
    .weekly-rank-name .ico{width:16px;height:16px;color:#a8794f;flex:none}
    .weekly-rank-pts{font-weight:700;color:#2a7191;white-space:nowrap}
    .weekly-rank-empty{font-size:12px;color:var(--muted);text-align:center;padding:10px 6px}
    :root[data-theme="dark"] .weekly-rank-row{border-color:#46362a}
    :root[data-theme="dark"] .weekly-rank-pts{color:#9fd0e8}
    :root[data-theme="dark"] .weekly-rank-tabs button{background:var(--paper2);color:var(--ink);border-color:#5a4636}
    :root[data-theme="dark"] .weekly-rank-tabs button[aria-selected="true"]{background:#f3e9dc;color:#1c1410;border-color:#f3e9dc}
  `;
  document.head.append(style);
}

const GAME_ORDER: CasualGame[] = ['coffeeSlice', 'mergeCoffee', 'cupTower', 'beanHunt', 'baristaRush', 'memory', 'riddle'];

function medalHtml(place: number): string {
  return place <= 3 ? icon('medal') : String(place) + '.';
}

let activeGame: CasualGame = 'coffeeSlice';

async function renderWeeklyOverall(): Promise<void> {
  const box = $('#weeklyLeaderboard');
  if (!box) return;
  let rows;
  try {
    rows = await weeklyLeaderboard(10);
  } catch {
    if (!box.isConnected) return;
    box.innerHTML = `<div class="weekly-rank-empty">تعذّر تحميل الترتيب الآن.
      <button type="button" class="btn light" id="weeklyRetry" style="display:block;margin:8px auto 0">حاول مرة أخرى</button></div>`;
    $('#weeklyRetry')?.addEventListener('click', () => { void renderWeeklyOverall(); });
    return;
  }
  if (!box.isConnected) return;
  if (!rows.length) {
    box.innerHTML = '<div class="weekly-rank-empty">لا نتائج هذا الأسبوع بعد — العب أي لعبة لتظهر في الترتيب.</div>';
    return;
  }
  box.innerHTML = rows.map((r) => `
    <div class="weekly-rank-row">
      <span class="weekly-rank-name">${medalHtml(r.place)}<span>${esc(r.displayName)}</span></span>
      <span class="weekly-rank-pts">${r.weekPoints}</span>
    </div>`).join('');
}

async function renderGameBoard(): Promise<void> {
  const box = $('#weeklyGameLeaderboard');
  if (!box) return;
  box.innerHTML = '<div class="weekly-rank-empty">جارٍ التحميل…</div>';
  const rows: GameLeaderboardRow[] = await gameLeaderboard(activeGame, 5);
  if (!box.isConnected) return;
  $$<HTMLElement>('#weeklyRankTabs button').forEach((b) => {
    b.setAttribute('aria-selected', String((b as HTMLElement).dataset.game === activeGame));
  });
  if (!rows.length) {
    box.innerHTML = `<div class="weekly-rank-empty">لا نتائج بعد في ${GAME_LABELS[activeGame]} — كن أول من يسجّل رقماً قياسياً.</div>`;
    return;
  }
  box.innerHTML = rows.map((r) => `
    <div class="weekly-rank-row">
      <span class="weekly-rank-name">${medalHtml(r.place)}<span>${esc(r.displayName)}</span></span>
      <span style="text-align:left"><span class="weekly-rank-pts">${r.bestPoints}</span><span style="display:block;font-size:9px;color:var(--muted)">${r.plays} جولة</span></span>
    </div>`).join('');
}

/** فتح صفحة الرانك الأسبوعي وتحميل بياناتها. */
export function openWeeklyRank(): void {
  injectWeeklyRankStyles();
  injectGameRankStyles();
  showView('weeklyRank');
  const tabs = $('#weeklyRankTabs') as HTMLElement | null;
  if (tabs && !tabs.dataset.built) {
    tabs.dataset.built = '1';
    tabs.innerHTML = GAME_ORDER.map((g) => `<button type="button" role="tab" data-game="${g}" aria-selected="${g === activeGame}">${GAME_LABELS[g]}</button>`).join('');
    tabs.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-game]');
      if (!b?.dataset.game) return;
      activeGame = b.dataset.game as CasualGame;
      void renderGameBoard();
    });
  }
  void renderWeeklyOverall();
  void renderGameBoard();
}

/** بطاقة الترتيب الأسبوعي المختصرة في الصفحة الرئيسية: أفضل 5 لاعبين هذا الأسبوع. */
async function renderHomeWeeklyRank(): Promise<void> {
  const box = $('#homeWeeklyLeaderboard');
  if (!box) return;
  injectWeeklyRankStyles();
  let rows;
  try {
    rows = await weeklyLeaderboard(5);
  } catch {
    if (!box.isConnected) return;
    box.innerHTML = `<div class="weekly-rank-empty">تعذّر تحميل الترتيب الآن.
      <button type="button" class="btn light" id="homeWeeklyRetry" style="display:block;margin:8px auto 0">حاول مرة أخرى</button></div>`;
    $('#homeWeeklyRetry')?.addEventListener('click', () => { void renderHomeWeeklyRank(); });
    return;
  }
  if (!box.isConnected) return;
  if (!rows.length) {
    box.innerHTML = '<div class="weekly-rank-empty">لا نتائج هذا الأسبوع بعد — العب أي لعبة لتظهر في الترتيب.</div>';
    return;
  }
  box.innerHTML = rows.map((r) => `
    <div class="weekly-rank-row">
      <span class="weekly-rank-name">${medalHtml(r.place)}<span>${esc(r.displayName)}</span></span>
      <span class="weekly-rank-pts">${r.weekPoints}</span>
    </div>`).join('');
}

/** تهيئة زر الدخول لصفحة الرانك من قسم الألعاب، مع دعم الوصول المباشر برابط ‎#rank‎. */
export function initWeeklyRank(): void {
  $('#weeklyRankBtn')?.addEventListener('click', openWeeklyRank);
  $('#homeWeeklyRankBtn')?.addEventListener('click', openWeeklyRank);
  void renderHomeWeeklyRank();
  if (location.hash === '#rank') openWeeklyRank();
}