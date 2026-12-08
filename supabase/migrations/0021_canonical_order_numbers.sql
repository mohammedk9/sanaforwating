-- ======================================================================
-- SANA — أرقام طلبات/فواتير غير حساسة للأصفار الleading — 0021
--
-- الهدف: «1» و«01» و«0001» كلها تعني الفاتورة رقم 1.
--   * التتبّع (get_order_status / get_external_order) يُطبّع الطرفين.
--   * الحفظ/التغيير (admin_upsert_order / admin_set_external_status) يُطبّع.
--   * توحيد البيانات الحالية في orders (يبقى الأحدث عند التعارض).
--
-- ⚠️ شغّل هذا الملف كاملاً مرة واحدة (SQL Editor ← Run).
-- ======================================================================

-- ---------------------------------------------------------------- دالة التطبيع
create or replace function private.canonical_number(p_number text)
returns text language sql immutable as $$
  select case
    when btrim(coalesce(p_number, '')) = '' then ''
    else nullif(ltrim(btrim(p_number), '0'), '')
  end;
$$;
-- ملاحظة: «000» أو «0» تُرجع NULL ← تُعامل كمفقود (coalesce(..., '') عند الحاجة).

-- ---------------------------------------------------------------- تتبّع الفواتير الداخلية
create or replace function public.get_order_status(p_number text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_updated timestamptz;
  v_canonical text := coalesce(nullif(ltrim(btrim(coalesce(p_number, '')), '0'), ''), '');
begin
  select status, updated_at into v_status, v_updated
  from public.orders
  where case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end
      = case when v_canonical = '' then '' else v_canonical end
  limit 1;
  if v_status is null then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  return jsonb_build_object('ok', true, 'status', v_status, 'updatedAt', v_updated);
end $$;

revoke all on function public.get_order_status(text) from PUBLIC, anon;
grant execute on function public.get_order_status(text) to anon, authenticated;

-- ---------------------------------------------------------------- تتبّع الطلبات الخارجية
create or replace function public.get_external_order(p_number text, p_phone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_canonical text := coalesce(nullif(ltrim(btrim(coalesce(p_number, '')), '0'), ''), '');
  v_phone  text := btrim(coalesce(p_phone, ''));
  v_status text; v_updated timestamptz;
  v_name text; v_item text; v_qty integer; v_type text;
begin
  select status, updated_at, customer_name, item_name, quantity, delivery_type
    into v_status, v_updated, v_name, v_item, v_qty, v_type
  from public.external_orders
  where (case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end)
        = (case when v_canonical = '' then '' else v_canonical end)
    and (v_phone = '' or phone = v_phone)
  limit 1;
  if v_status is null then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  return jsonb_build_object('ok', true, 'status', v_status, 'updatedAt', v_updated,
    'customerName', v_name, 'itemName', v_item, 'quantity', v_qty, 'deliveryType', v_type);
end $$;

revoke all on function public.get_external_order(text, text) from PUBLIC, anon;
grant execute on function public.get_external_order(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- حفظ الفواتير الداخلية (مُطبّع)
create or replace function public.admin_upsert_order(p_number text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_raw text := btrim(coalesce(p_number, ''));
  v_number text := coalesce(nullif(ltrim(v_raw, '0'), ''), '');
  v_status text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'preparing');
  v_venue uuid;
begin
  perform private.require_staff();
  if v_raw = '' or v_raw !~ '^\d{1,12}$' or v_number = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-number');
  end if;
  if v_status not in ('preparing','ready','cancelled','delivered') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status');
  end if;
  select id into v_venue from public.venues where code = 'SANA-01' limit 1;
  insert into public.orders (number, venue_id, status)
  values (v_number, v_venue, v_status)
  on conflict (number) do update set status = excluded.status, updated_at = now();
  return jsonb_build_object('ok', true, 'number', v_number, 'status', v_status);
end $$;

revoke all on function public.admin_upsert_order(text, text) from PUBLIC, anon;
grant execute on function public.admin_upsert_order(text, text) to authenticated;

-- ---------------------------------------------------------------- تغيير حالة طلب خارجي (مُطبّع)
create or replace function public.admin_set_external_status(p_number text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_raw text := btrim(coalesce(p_number, ''));
  v_number text := coalesce(nullif(ltrim(v_raw, '0'), ''), '');
  v_status text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'preparing');
begin
  perform private.require_staff();
  if v_number = '' then return jsonb_build_object('ok', false, 'reason', 'invalid-number'); end if;
  if v_status not in ('preparing','ready','cancelled','delivered') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status');
  end if;
  update public.external_orders
     set status = v_status, updated_at = now()
   where (case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end) = v_number;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  return jsonb_build_object('ok', true, 'number', v_number, 'status', v_status);
end $$;

revoke all on function public.admin_set_external_status(text, text) from PUBLIC, anon;
grant execute on function public.admin_set_external_status(text, text) to authenticated;

-- ---------------------------------------------------------------- توحيد البيانات الحالية (orders فقط)
-- عند تعارض (يصبح الرقم مكرراً بعد التطبيع) يبقى الأحدث updated_at ويُحذف الأقدم.
with ranked as (
  select id, number,
         coalesce(nullif(ltrim(number, '0'), ''), '0') as canon,
         row_number() over (
           partition by coalesce(nullif(ltrim(number, '0'), ''), '0')
           order by updated_at desc, id desc
         ) as rn
  from public.orders
  where number ~ '^\d+$'
)
delete from public.orders o
using ranked r
where o.id = r.id and r.rn > 1;

update public.orders
   set number = coalesce(nullif(ltrim(number, '0'), ''), '0')
 where number ~ '^\d+$'
   and number <> coalesce(nullif(ltrim(number, '0'), ''), '0');

-- ملاحظة external_orders: أرقامها عشوائية 6 أرقام بلا أصفار leading (100000-999999)
-- فلا تحتاج توحيداً؛ التتبّع يُطبّع الطرفين عند المطابقة فقط.

-- تحققات سريعة
select private.canonical_number('0001') as c1_expect_1,
       private.canonical_number('01')   as c2_expect_1,
       private.canonical_number('99')   as c3_expect_99,
       private.canonical_number('0')    as c4_expect_null,
       private.canonical_number('')     as c5_expect_empty;
