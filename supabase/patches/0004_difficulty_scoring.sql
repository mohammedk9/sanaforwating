-- ============================================================================
--  SANA — نقاط مرتبطة بالصعوبة (القاعدة الحية)
--  الصق كاملاً في Supabase ← SQL Editor ← Run (آمن للتكرار)
--
--  الفكرة:
--    إجابة صحيحة = نقاط أساس بحسب صعوبة السؤال (سهل 80 · متوسط 100 · صعب 130)
--                   + حتى 100 نقطة سرعة.
--    الإجابة الخاطئة أو انتهاء الوقت = صفر (بلا خصم).
--    يطابق هذا المنطق core/scoring.ts في المتصفح.
--
--  ملاحظة: هذه النسخة تحل محل sana_points/submit_answer القديمة في 0001_init.
--  نُسقط أولاً نسخة sana_points ثنائية المعاملات حتى لا يبقى تعريف قديم.
-- ============================================================================

-- 1) نقاط الأساس بحسب الصعوبة + مكافأة السرعة
drop function if exists public.sana_points(boolean, integer);
create or replace function public.sana_points(
  p_correct boolean,
  p_elapsed_ms integer,
  p_difficulty text default null
)
returns integer
language sql immutable as $$
  select case
    when not p_correct then 0
    when p_elapsed_ms >= 15000 then
      case p_difficulty when 'easy' then 80 when 'hard' then 130 else 100 end
    else
      (case p_difficulty when 'easy' then 80 when 'hard' then 130 else 100 end)
      + round(100 * (1 - (p_elapsed_ms::numeric / 15000)))::int
  end
$$;

-- ------------------------------------------------------------- إرسال إجابة
create or replace function public.submit_answer(p_match_question uuid, p_choice integer)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid       uuid := auth.uid();
  v_mq        record;
  v_correct_i integer;
  v_difficulty text;
  v_elapsed   integer;
  v_correct   boolean;
  v_points    integer;
  v_team      text;
  v_members   integer;
  v_expected  uuid;
  v_answered  integer;
  v_total     integer;
begin
  if v_uid is null then
    return jsonb_build_object('accepted', false, 'reason', 'unauthenticated');
  end if;

  -- قفل صف المباراة: يمنع تعارض الإجابات المتزامنة مع تقديم المراحل
  select mq.*, m.room_id, m.phase
    into v_mq
  from public.match_questions mq
  join public.matches m on m.id = mq.match_id
  where mq.id = p_match_question
  for update of m;

  if not found then
    return jsonb_build_object('accepted', false, 'reason', 'not-open');
  end if;
  if v_mq.phase <> 'question_open' or v_mq.started_at is null then
    return jsonb_build_object('accepted', false, 'reason', 'not-open');
  end if;
  if not exists (select 1 from public.room_players rp
                 where rp.room_id = v_mq.room_id and rp.player_id = v_uid) then
    return jsonb_build_object('accepted', false, 'reason', 'not-in-room');
  end if;

  select q.correct_index, q.difficulty into v_correct_i, v_difficulty
  from public.questions q where q.id = v_mq.question_id;

  v_elapsed := greatest(0, (extract(epoch from (now() - v_mq.started_at)) * 1000)::int);
  if v_elapsed > 15300 then
    return jsonb_build_object('accepted', false, 'reason', 'too-late', 'elapsedMs', v_elapsed);
  end if;

  if v_mq.mode = 'teams' then
    select tm.team_id into v_team
    from public.match_team_members tm
    where tm.match_id = v_mq.match_id and tm.player_id = v_uid;
    if v_team is null then
      return jsonb_build_object('accepted', false, 'reason', 'no-team');
    end if;

    -- تناوب الإرسال داخل الفريق: الدور لصاحب الرقم (question_index % عدد الأعضاء)
    select count(*) into v_members
    from public.match_team_members tm
    where tm.match_id = v_mq.match_id and tm.team_id = v_team;

    if v_members > 0 then
      select s.player_id into v_expected
      from (
        select tm.player_id, row_number() over (order by tm.player_id) - 1 as idx
        from public.match_team_members tm
        where tm.match_id = v_mq.match_id and tm.team_id = v_team
      ) s
      where s.idx = (v_mq.question_index % v_members);

      if v_expected is distinct from v_uid then
        return jsonb_build_object('accepted', false, 'reason', 'not-submitter');
      end if;
    end if;
  end if;

  v_correct := (p_choice = v_correct_i);
  v_points  := public.sana_points(v_correct, v_elapsed, v_difficulty);

  begin
    insert into public.answers
      (match_question_id, match_id, player_id, team_id, choice_index, correct, elapsed_ms, points)
    values
      (p_match_question, v_mq.match_id, v_uid, v_team, p_choice, v_correct, v_elapsed, v_points);
  exception when unique_violation then
    return jsonb_build_object('accepted', false, 'reason', 'duplicate');
  end;

  -- إن أجاب الجميع (أو كل الفرق) ننتقل إلى الكشف مباشرة
  if v_mq.mode = 'teams' then
    select count(*) into v_total from public.match_teams where match_id = v_mq.match_id;
  else
    select count(*) into v_total from public.room_players where room_id = v_mq.room_id;
  end if;
  select count(*) into v_answered from public.answers where match_question_id = p_match_question;

  if v_answered >= v_total then
    update public.matches
       set phase = 'question_reveal', phase_ends_at = now() + interval '5 seconds'
     where id = v_mq.match_id;
  end if;

  return jsonb_build_object(
    'accepted', true, 'correct', v_correct, 'points', v_points, 'elapsedMs', v_elapsed
  );
end $$;

-- 3) السماح برفع SVG في حاوية صور المنيو (إن كانت الهجرة 0012 منفّذة)
update storage.buckets
   set allowed_mime_types = array['image/png','image/jpeg','image/webp','image/gif','image/svg+xml']
 where id = 'menu-images';

-- -------------------------------------------------------------- تحقق سريع
select
  public.sana_points(true, 0, 'easy')   as easy_fast,   -- 180
  public.sana_points(true, 0, 'hard')   as hard_fast,   -- 230
  public.sana_points(true, 0, 'medium') as med_fast,    -- 200
  public.sana_points(true, 15000, 'hard') as hard_slow; -- 130 (بلا مكافأة سرعة)