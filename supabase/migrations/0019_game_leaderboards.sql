-- ============================================================================
-- SANA — رانكات الألعاب المنفصلة + توحيد أسقف النقاط (0019)
-- الصق كاملاً في: Supabase Dashboard ← SQL Editor ← New query ← Run
-- آمن للتكرار.
--
-- الجديد:
--   • record_casual_score: أسقف موحّدة بعد توحيد مقاييس النقاط في العميل:
--       cupTower 600 (أكواب ×10) · mergeCoffee 1200 (نقاط ÷20)
--       baristaRush 1000 (جودة ×10) · beanHunt 600 (حبوب ×10)
--       riddle 360 (حتى ٣ ألغاز: 120/محاولة أولى) · memory 300 (حسب المحاولات)
--       coffeeSlice 1000 (نقاط مقسومة على ٣)
--   • game_leaderboard(p_game, p_limit): أفضل نتيجة (MAX) لكل لاعب في لعبة
--     واحدة، لأفضل ٥ (أو حتى 20). المسجّلون بأسماء فقط (مثل الترتيب الأسبوعي).
-- ============================================================================

create or replace function public.record_casual_score(p_game text, p_points integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_game   text := btrim(coalesce(p_game, ''));
  v_points integer := coalesce(p_points, 0);
  v_cap    integer;
  v_xp     integer;
  v_name   text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;

  v_cap := case v_game
    when 'cupTower'    then 600
    when 'mergeCoffee' then 1200
    when 'baristaRush' then 1000
    when 'beanHunt'    then 600
    when 'riddle'      then 360
    when 'memory'      then 300
    when 'coffeeSlice' then 1000
    else 0
  end;

  if v_cap <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-game');
  end if;

  if v_points < 0 then v_points := 0; end if;
  if v_points > v_cap then v_points := v_cap; end if;

  if v_points <= 0 then
    return jsonb_build_object('ok', true, 'points', 0, 'xp', 0);
  end if;

  insert into public.casual_game_scores (player_id, game, points)
  values (v_uid, v_game, v_points);

  v_xp := greatest(0, round(v_points / 10.0)::int);

  select display_name into v_name from public.profiles where id = v_uid;

  insert into public.profiles (id, display_name, xp)
  values (v_uid, coalesce(nullif(btrim(coalesce(v_name, '')), ''), 'لاعب'), v_xp)
  on conflict (id) do update
    set xp = public.profiles.xp + excluded.xp;

  return jsonb_build_object('ok', true, 'points', v_points, 'xp', v_xp);
end $$;

revoke all on function public.record_casual_score(text, integer) from PUBLIC, anon;
grant execute on function public.record_casual_score(text, integer) to authenticated;

-- --------------------------------------------------------------- رانك لعبة واحدة
create or replace function public.game_leaderboard(p_game text, p_limit integer default 5)
returns table (
  place        bigint,
  player_id    uuid,
  display_name text,
  best_points  integer,
  plays        bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with best as (
    select c.player_id,
           max(c.points)::int as best_points,
           count(*)::bigint as plays
    from public.casual_game_scores c
    where c.game = btrim(coalesce(p_game, ''))
    group by c.player_id
  )
  select
    rank() over (order by best.best_points desc) as place,
    best.player_id,
    p.display_name as display_name,
    best.best_points,
    best.plays
  from best
  join public.profiles p on p.id = best.player_id
  join auth.users u on u.id = best.player_id
  where coalesce(u.is_anonymous, false) = false
    and btrim(coalesce(p.display_name, '')) <> ''
  order by best.best_points desc
  limit least(greatest(coalesce(p_limit, 5), 1), 20)
$$;

revoke all on function public.game_leaderboard(text, integer) from PUBLIC, anon;
grant execute on function public.game_leaderboard(text, integer) to authenticated;

-- ------------------------------------------------------------- تحقق سريع
select
  has_function_privilege('anon', 'public.game_leaderboard(text, integer)', 'EXECUTE') as anon_can_read_game_lb,
  has_function_privilege('authenticated', 'public.game_leaderboard(text, integer)', 'EXECUTE') as member_can_read_game_lb;
