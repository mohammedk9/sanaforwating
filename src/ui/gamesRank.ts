/**
 * بطاقة «رانك اللعبة» — أفضل ٥ لاعبين في لعبة واحدة.
 * تُحقن داخل كل لعبة سَنا (تبويبات sanaGameArt) وفي قسم رانكات الحساب.
 * تُحمَّل عند الفتح فقط، وتفشل بصمت عند غياب Supabase/الشبكة.
 */
import { gameLeaderboard, GAME_LABELS, type CasualGame, type GameLeaderboardRow } from '../net/scores.ts';
import { icon } from './icons.ts';
import { esc } from './dom.ts';

const STYLE_ID = 'game-rank-style';
export function injectGameRankStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .game-rank{margin-top:12px;border:1px solid var(--line);border-radius:16px;background:var(--paper);padding:12px 14px}
    :root[data-theme="dark"] .game-rank{background:#241a14;border-color:#5a4636}
    .game-rank .gr-title{display:flex;align-items:center;gap:8px;font-weight:700;font-size:13px;margin-bottom:8px}
    .game-rank .gr-title .ico{width:16px;height:16px;color:#a8794f}
    .game-rank .gr-row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 8px;border-bottom:1px dashed #eee7df;font-size:12px}
    .game-rank .gr-row:last-child{border-bottom:0}
    .game-rank .gr-row .gr-name{display:flex;align-items:center;gap:6px;min-width:0}
    .game-rank .gr-row .gr-name .ico{width:15px;height:15px;color:#a8794f;flex:none}
    .game-rank .gr-row .gr-name.mine{font-weight:700;color:#2a7191}
    .game-rank .gr-pts{font-weight:700;color:#2a7191;white-space:nowrap}
    .game-rank .gr-empty,.game-rank .gr-loading{font-size:11px;color:var(--muted);text-align:center;padding:6px 0}
    .game-rank .gr-select{width:100%;font:inherit;font-size:13px;font-weight:700;padding:10px 12px;border:1.5px solid var(--line);border-radius:12px;background:var(--paper);color:var(--ink);margin-bottom:10px;cursor:pointer}
  `;
  document.head.append(style);
}

function medalHtml(place: number): string {
  return place <= 3 ? icon('medal') : String(place) + '.';
}

/** يحقن بطاقة الرنك أسفل لعبة الذكاء داخل لوحتها (بعد محتواها) ويحمّل أفضل ٥. */
export function mountBrainRank(game: CasualGame): void {
  injectGameRankStyles();
  const content = document.querySelector<HTMLElement>('#gameContent');
  if (!content || content.querySelector('[data-game-rank]')) return;
  content.insertAdjacentHTML('beforeend', `<div class="game-rank" data-game-rank="${game}">
    <div class="gr-title">${icon('trophy')} أفضل ٥ في ${GAME_LABELS[game]}</div>
    <div class="gr-body"><div class="gr-loading">جارٍ التحميل…</div></div>
  </div>`);
  void paintGameRank(content, game);
}

/** يحقن بطاقة الرنك في حاوية اللعبة ويحمّل أفضل ٥. */
export function mountGameRank(box: HTMLElement, game: CasualGame): void {
  injectGameRankStyles();
  box.insertAdjacentHTML('beforeend', `<div class="game-rank" data-game-rank="${game}">
    <div class="gr-title">${icon('trophy')} أفضل ٥ في ${GAME_LABELS[game]}</div>
    <div class="gr-body"><div class="gr-loading">جارٍ التحميل…</div></div>
  </div>`);
  void paintGameRank(box, game);
}

export async function paintGameRank(box: HTMLElement, game: CasualGame): Promise<void> {
  const body = box.querySelector<HTMLElement>('[data-game-rank] .gr-body');
  if (!body) return;
  const rows = await gameLeaderboard(game, 5);
  if (!box.isConnected) return;
  if (!rows.length) {
    body.innerHTML = '<div class="gr-empty">لا نتائج بعد لهذه اللعبة — كن أول من يسجّل رقماً قياسياً.</div>';
    return;
  }
  body.innerHTML = rows.map((r: GameLeaderboardRow) => `
    <div class="gr-row">
      <span class="gr-name">${medalHtml(r.place)}<span>${esc(r.displayName)}</span></span>
      <span class="gr-pts">${r.bestPoints}</span>
    </div>`).join('');
}
