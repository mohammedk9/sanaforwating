/**
 * تسجيل نقاط الألعاب الخفيفة (غير المباريات التنافسية).
 *
 * لماذا؟ هذه الألعاب تعمل بالكامل داخل المتصفح، ولا تمر عبر submit_answer.
 * حتى تُحتسب في الرانك وXP نرسل نقاطها إلى دالة خادم آمنة (record_casual_score)
 * تتحقق من الجلسة، وتضع سقفاً للنقاط لكل لعبة (لا يثق الخادم بالمتصفح،
 * لكنه يحدّ الاحتمال القصوى للغش لأن اللعبة محلية المنطق).
 *
 * القاعدة: 10 نقاط لعب = 1 XP (نفس قاعدة المباريات في finalize_match).
 */
import { hasSupabase } from '../env.ts';
import { ensureSession, supabase } from './supabase.ts';

/** أنواع الألعاب الخفيفة المدعومة في الدالة على الخادم. */
export type CasualGame =
  | 'cupTower'
  | 'mergeCoffee'
  | 'baristaRush'
  | 'beanHunt'
  | 'riddle'
  | 'memory'
  | 'coffeeSlice';

/**
 * يسجّل نقاط لعبة خفيفة بأمان (بلا استثناءات تُوقف اللعب).
 * يفشل بصمت عند انقطاع الشبكة، ويضمن وجود جلسة قبل الإرسال.
 */
export async function recordCasualScore(game: CasualGame, points: number): Promise<void> {
  if (!hasSupabase()) return;
  if (!Number.isFinite(points) || points <= 0) return;
  try {
    await ensureSession();
    await supabase().rpc('record_casual_score', {
      p_game: game,
      p_points: Math.round(points),
    });
  } catch {
    // تجاهل: فشل الشبكة لا يجب أن يوقف اللعب أو يزعج المستخدم.
  }
}

/** صف في رانك لعبة واحدة (أفضل نتيجة لكل لاعب). */
export interface GameLeaderboardRow {
  place: number;
  playerId: string;
  displayName: string;
  bestPoints: number;
  plays: number;
}

/** أسماء الألعاب بالعربية لعرضها في منتقي الرانك. */
export const GAME_LABELS: Record<CasualGame, string> = {
  cupTower: 'برج الأكواب',
  mergeCoffee: 'ادمج كلمات القهوة',
  baristaRush: 'جرّب تكون باريستا',
  beanHunt: 'اصطد حبوب القهوة',
  riddle: 'لغز سريع',
  memory: 'اختبار الذاكرة',
  coffeeSlice: 'قطع المحاصيل',
};

/**
 * رانك لعبة واحدة: أفضل نتيجة لكل لاعب (دالة محمية على الخادم).
 * يعيد [] عند غياب Supabase أو فشل الشبكة حتى لا تتعطل الواجهة.
 */
export async function gameLeaderboard(game: CasualGame, limit = 5): Promise<GameLeaderboardRow[]> {
  if (!hasSupabase()) return [];
  try {
    await ensureSession();
    const { data, error } = await supabase().rpc('game_leaderboard', { p_game: game, p_limit: limit });
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((row) => ({
      place: Number(row.place ?? 0),
      playerId: String(row.player_id ?? ''),
      displayName: String(row.display_name ?? 'لاعب'),
      bestPoints: Number(row.best_points ?? 0),
      plays: Number(row.plays ?? 0),
    }));
  } catch {
    return [];
  }
}