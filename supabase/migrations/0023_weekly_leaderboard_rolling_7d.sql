-- ======================================================================
-- SANA — الرانك الأسبوعي: نافذة آخر 7 أيام متدحرجة بدل أسبوع تقويمي — 0023
--
-- المشكلة (مُتحقق منها حياً 2026-12-09):
--   weekly_leaderboard (0013) تشترط created_at >= date_trunc('week', now())
--   بينما game_leaderboard (0019) بلا فلتر تاريخ. النتيجة: لاعبون مسجّلون
--   يظهرون في رانك الألعاب ولا يظهرون في الأسبوعي إطلاقاً كلما كانت آخر
--   نقاطهم قبل يوم الاثنين الماضي (يفرُغ الترتيب كل بداية أسبوع).
--
-- الإصلاح: نافذة آخر 7 أيام (now() - interval '7 days') — يبقى المعنى
-- «أسبوعي» عملياً ولا ينهار عند حدود الأسبوع التقويمي.
-- بقية المنطق كما في 0013 حرفياً: المسجّلون فقط (is_anonymous = false)
-- وباسم معروض غير فارغ — الزائر لا يظهر في أي ترتيب.
--
-- ⚠️ شغّل هذا الملف كاملاً مرة واحدة (SQL Editor ← Run). آمن للتكرار.
-- ======================================================================

create or replace function public.weekly_leaderboard(p_limit integer default 20)
returns table (
  place        bigint,
  player_id    uuid,
  display_name text,
  week_points  integer
)
language sql
stable
security definer
set search_path = public
as $$
  with match_pts as (
    select a.player_id, sum(a.points)::int as pts
    from public.answers a
    where a.created_at >= now() - interval '7 days'
    group by a.player_id
  ),
  casual_pts as (
    select c.player_id, sum(c.points)::int as pts
    from public.casual_game_scores c
    where c.created_at >= now() - interval '7 days'
    group by c.player_id
  ),
  totals as (
    select coalesce(m.player_id, c.player_id) as player_id,
           coalesce(m.pts, 0) + coalesce(c.pts, 0) as week_points
    from match_pts m
    full outer join casual_pts c on c.player_id = m.player_id
  )
  select
    rank() over (order by totals.week_points desc) as place,
    totals.player_id,
    p.display_name as display_name,
    totals.week_points
  from totals
  -- المسجّلون فقط: ملف باسم غير فارغ + حساب غير مجهول
  join public.profiles p on p.id = totals.player_id
  join auth.users u on u.id = totals.player_id
  where coalesce(u.is_anonymous, false) = false
    and btrim(coalesce(p.display_name, '')) <> ''
  order by totals.week_points desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100)
$$;

revoke all on function public.weekly_leaderboard(integer) from PUBLIC, anon;
grant execute on function public.weekly_leaderboard(integer) to authenticated;

-- تحقق سريع: يجب أن يطابق ناتج رانك الألعاب للاعبين المسجّلين
-- (ما دام لعبوا خلال آخر 7 أيام)، وبدون أي صفوف بلا اسم.
select place, player_id, display_name, week_points
from public.weekly_leaderboard(100);
