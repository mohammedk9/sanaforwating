-- ============================================================================
-- SANA — مطالبات الولاء (0014)
-- الصق كاملاً في Supabase ← SQL Editor ← Run (آمن للتكرار)
--
-- الفكرة:
--   - العميل (من صفحة المنيو) يرسل رقم جواله + رقم الفاتورة.
--   - تُحفظ المطالبة في جدول loyalty_claims بحالة 'pending'.
--   - الأدمن (موظف) يراها من لوحة الإدارة، يوافق ويحدد النقاط، أو يرفض.
--   - نقاط العميل = مجموع نقاط المطالبات الموافق عليها لنفس الجوال.
--   - منع التكرار: (phone, invoice) فريد، وحد محاولات لكل جوال.
-- ============================================================================

-- ---------------------------------------------------------------- الجدول
create table if not exists public.loyalty_claims (
  id          uuid primary key default gen_random_uuid(),
  phone       text not null,
  invoice     text not null,
  branch      text,
  points      integer not null default 0 check (points >= 0),
  status      text not null default 'pending'
                check (status in ('pending','approved','rejected')),
  note        text,
  created_at  timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  unique (phone, invoice)
);
create index if not exists loyalty_claims_status_idx on public.loyalty_claims (status, created_at desc);
create index if not exists loyalty_claims_phone_idx  on public.loyalty_claims (phone);

alter table public.loyalty_claims enable row level security;
-- لا وصول مباشر: كل شيء عبر الدوال الآمنة (security definer) أدناه.
revoke all privileges on table public.loyalty_claims from PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- إرسال مطالبة (للعميل)
create or replace function public.submit_loyalty_claim(
  p_phone text,
  p_invoice text,
  p_branch text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_phone text := btrim(coalesce(p_phone,''));
  v_invoice text := btrim(coalesce(p_invoice,''));
  v_recent integer;
begin
  -- تطبيع الجوال: أزل الفراغات والشرطات ثم تحقق سعودي 05xxxxxxxx
  v_phone := regexp_replace(v_phone, '[\s\-()]', '', 'g');
  if v_phone ~ '^(\+?966|00966)?5\d{8}$' then
    v_phone := '0' || substring(v_phone from '5\d{8}$');
  end if;
  if v_phone !~ '^05\d{8}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-phone');
  end if;

  if v_invoice !~ '^\d{1,10}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-invoice');
  end if;

  -- حد محاولات: 5 مطالبات/جوال/ساعة
  select count(*) into v_recent
  from public.loyalty_claims
  where phone = v_phone and created_at > now() - interval '1 hour';
  if v_recent >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'rate-limited');
  end if;

  begin
    insert into public.loyalty_claims (phone, invoice, branch)
    values (v_phone, v_invoice, nullif(btrim(coalesce(p_branch,'')),''));
    return jsonb_build_object('ok', true);
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'duplicate');
  end;
end $$;
revoke all on function public.submit_loyalty_claim(text, text, text) from PUBLIC;
grant execute on function public.submit_loyalty_claim(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------- الأدمن: قائمة المطالبات
create or replace function public.admin_list_loyalty_claims(
  p_status text default null,
  p_search text default null,
  p_limit integer default 200
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb;
begin
  perform private.require_staff();
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id::text, 'phone', c.phone, 'invoice', c.invoice,
      'branch', coalesce(c.branch,''), 'points', c.points, 'status', c.status,
      'note', coalesce(c.note,''), 'createdAt', c.created_at, 'reviewedAt', c.reviewed_at
    ) order by
      case c.status when 'pending' then 0 else 1 end,
      c.created_at desc
  ), '[]'::jsonb) into v_rows
  from (
    select * from public.loyalty_claims
    where (p_status is null or btrim(p_status) = '' or status = btrim(p_status))
      and (
        p_search is null or btrim(p_search) = '' or
        phone like '%' || btrim(p_search) || '%' or
        invoice like '%' || btrim(p_search) || '%'
      )
    order by created_at desc
    limit least(greatest(coalesce(p_limit,200),1),500)
  ) c;
  return v_rows;
end $$;
revoke all on function public.admin_list_loyalty_claims(text, text, integer) from PUBLIC, anon;
grant execute on function public.admin_list_loyalty_claims(text, text, integer) to authenticated;

-- ---------------------------------------------------------------- الأدمن: مراجعة مطالبة
create or replace function public.admin_review_loyalty_claim(
  p_id text,
  p_approve boolean,
  p_points integer default null,
  p_note text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_status text;
  v_points integer;
begin
  perform private.require_staff();
  select status into v_status from public.loyalty_claims where id = p_id::uuid for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  if v_status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'already-reviewed');
  end if;

  if p_approve then
    v_points := coalesce(p_points, 0);
    if v_points < 0 or v_points > 100000 then
      return jsonb_build_object('ok', false, 'reason', 'invalid-points');
    end if;
    update public.loyalty_claims
       set status = 'approved', points = v_points,
           note = nullif(btrim(coalesce(p_note,'')),''),
           reviewed_at = now(), reviewed_by = v_uid
     where id = p_id::uuid;
  else
    update public.loyalty_claims
       set status = 'rejected', points = 0,
           note = nullif(btrim(coalesce(p_note,'')),''),
           reviewed_at = now(), reviewed_by = v_uid
     where id = p_id::uuid;
  end if;

  return jsonb_build_object('ok', true, 'status', case when p_approve then 'approved' else 'rejected' end);
end $$;
revoke all on function public.admin_review_loyalty_claim(text, boolean, integer, text) from PUBLIC, anon;
grant execute on function public.admin_review_loyalty_claim(text, boolean, integer, text) to authenticated;

-- ---------------------------------------------------------------- العميل: رصيد نقاطه بالجوال
create or replace function public.get_loyalty_balance(p_phone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_phone text := btrim(coalesce(p_phone,''));
  v_balance integer;
begin
  v_phone := regexp_replace(v_phone, '[\s\-()]', '', 'g');
  if v_phone ~ '^(\+?966|00966)?5\d{8}$' then
    v_phone := '0' || substring(v_phone from '5\d{8}$');
  end if;
  if v_phone !~ '^05\d{8}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-phone');
  end if;
  select coalesce(sum(points),0) into v_balance
  from public.loyalty_claims where phone = v_phone and status = 'approved';
  return jsonb_build_object('ok', true, 'balance', v_balance);
end $$;
revoke all on function public.get_loyalty_balance(text) from PUBLIC;
grant execute on function public.get_loyalty_balance(text) to anon, authenticated;

-- -------------------------------------------------------------- تحقق سريع
select
  (select count(*) from public.loyalty_claims) as claims_count,
  has_function_privilege('anon', 'public.submit_loyalty_claim(text,text,text)', 'EXECUTE') as anon_can_submit,
  has_function_privilege('authenticated', 'public.admin_list_loyalty_claims(text,text,integer)', 'EXECUTE') as staff_can_list;