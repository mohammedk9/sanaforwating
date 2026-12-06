-- ============================================================================
-- SANA — إضافة لعبة «قطّع القهوة» إلى نقاط الألعاب الخفيفة (0018)
-- الصق كاملاً في: Supabase Dashboard ← SQL Editor ← New query ← Run
-- آمن للتكرار. يضيف قيمة 'coffeeSlice' لقيد جدول casual_game_scores
-- ويحدّث سقف نقاط record_casual_score (1000 نقطة كحد أقصى).
-- دون تشغيل هذه الهجرة تبقى اللعبة تعمل محلياً (best في الجهاز) فقط،
-- ولن تُسجَّل نقاطها في XP/الرانك لأن الخادم سيرفض القيمة الجديدة.
-- ============================================================================

alter table public.casual_game_scores
  drop constraint if exists casual_game_scores_game_check;
alter table public.casual_game_scores
  add constraint casual_game_scores_game_check
  check (game in ('cupTower','mergeCoffee','baristaRush','beanHunt','riddle','memory','coffeeSlice'));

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

  -- سقف النقاط لكل لعبة (نقطة لعب)
  v_cap := case v_game
    when 'cupTower'    then 200   -- عدد الأكواب (واقعي: < 100)
    when 'mergeCoffee' then 20000 -- نقاط الدمج (2048 = 20480)
    when 'baristaRush' then 100   -- نسبة الجودة (0..100)
    when 'beanHunt'    then 500   -- الحبوب الملتقطة
    when 'riddle'      then 10    -- لغز واحد صحيح
    when 'memory'      then 30    -- إكمال الذاكرة
    when 'coffeeSlice' then 1000  -- نقاط التقطيع (أهداف كثيرة في الجولة)
    else 0
  end;

  if v_cap <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-game');
  end if;

  -- قصّ النقاط إلى [0, v_cap] (الخادم لا يثق بالمتصفح)
  if v_points < 0 then v_points := 0; end if;
  if v_points > v_cap then v_points := v_cap; end if;

  if v_points <= 0 then
    return jsonb_build_object('ok', true, 'points', 0, 'xp', 0);
  end if;

  insert into public.casual_game_scores (player_id, game, points)
  values (v_uid, v_game, v_points);

  -- XP من الخادم فقط: 10 نقاط لعب = 1 XP
  v_xp := greatest(0, round(v_points / 10.0)::int);

  -- إنشاء/تحديث صف الملف الشخصي (لا يُفقد أي XP)
  select display_name into v_name from public.profiles where id = v_uid;

  insert into public.profiles (id, display_name, xp)
  values (v_uid, coalesce(nullif(btrim(coalesce(v_name, '')), ''), 'لاعب'), v_xp)
  on conflict (id) do update
    set xp = public.profiles.xp + excluded.xp;

  return jsonb_build_object('ok', true, 'points', v_points, 'xp', v_xp);
end $$;

revoke all on function public.record_casual_score(text, integer) from PUBLIC, anon;
grant execute on function public.record_casual_score(text, integer) to authenticated;
