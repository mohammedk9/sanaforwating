-- ======================================================================
-- SANA — طلبات الكاشير: الرقم الكامل مخفيّ والبحث بالتسلسلي القصير — 0024
-- ----------------------------------------------------------------------
-- الكاشير كان يُدخل فواتيره في external_orders برقمه الكامل
-- (INV-20261209-000009)، بينما يبحث العميل عن 9. هنا:
--   * invoice_number = الرقم الكامل الفريد (مخفي عن العميل).
--   * number = التسلسلي القصير الظاهر في الفاتورة (9).
--   * business_date = تاريخ الفاتورة المستخرج من الرقم الكامل.
--   * البحث يفضّل صف اليوم (Asia/Riyadh) ثم الأحدث.
-- ⚠️ شغّل هذا الملف كاملاً مرة واحدة (SQL Editor ← Run). آمن للتكرار.
-- ======================================================================

alter table public.orders
  add column if not exists invoice_number text,
  add column if not exists business_date date;

create unique index if not exists orders_invoice_number_uidx
  on public.orders (invoice_number)
  where invoice_number is not null;

create index if not exists orders_number_business_idx
  on public.orders (number, business_date desc, updated_at desc);

-- التسلسلي القصير يتكرر كل يوم؛ لا يبقى وحده فريداً
alter table public.orders drop constraint if exists orders_number_key;

-- إنشاء/تحديث طلب فاتورة كاشير (موظف فقط) بالرقم الكامل المخفيّ
create or replace function public.pos_upsert_internal_order(
  p_invoice_number text,
  p_number text,
  p_business_date date default null,
  p_status text default 'preparing'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_invoice text := btrim(coalesce(p_invoice_number, ''));
  v_raw text := btrim(coalesce(p_number, ''));
  v_short text := coalesce(nullif(ltrim(v_raw, '0'), ''), '');
  v_date date := p_business_date;
  v_status text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'preparing');
  v_venue uuid;
begin
  perform private.require_staff();
  if v_status not in ('preparing','ready','cancelled','delivered') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status');
  end if;

  if v_invoice ~ '^[A-Za-z]+-(\d{8})-(\d+)$' then
    v_date := coalesce(v_date, to_date(substring(v_invoice from 5 for 8), 'YYYYMMDD'));
    v_short := coalesce(nullif(ltrim(substring(v_invoice from '^.*-(\d+)$'), '0'), ''), '0');
  end if;

  if v_short = '' or v_short !~ '^\d{1,12}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-number');
  end if;
  if v_invoice = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-invoice-number');
  end if;
  v_date := coalesce(v_date, (now() at time zone 'Asia/Riyadh')::date);

  select id into v_venue from public.venues where code = 'SANA-01' limit 1;

  insert into public.orders (number, invoice_number, business_date, venue_id, status)
  values (v_short, v_invoice, v_date, v_venue, v_status)
  on conflict (invoice_number) where invoice_number is not null
    do update set status = excluded.status, updated_at = now()
  returning number into v_short;

  return jsonb_build_object('ok', true, 'number', v_short,
                            'invoiceNumber', v_invoice, 'status', v_status);
end $$;

revoke all on function public.pos_upsert_internal_order(text, text, date, text) from PUBLIC, anon;
grant execute on function public.pos_upsert_internal_order(text, text, date, text) to authenticated;
-- تتبّع العميل بالتسلسلي القصير: اليوم أولاً ثم الأحدث
create or replace function public.get_order_status(p_number text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_updated timestamptz;
  v_canonical text := coalesce(nullif(ltrim(btrim(coalesce(p_number, '')), '0'), ''), '');
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  if v_canonical = '' then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;

  select status, updated_at into v_status, v_updated
  from public.orders
  where case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end = v_canonical
  order by (business_date is distinct from v_today), business_date desc nulls last, updated_at desc
  limit 1;
  if v_status is null then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  return jsonb_build_object('ok', true, 'status', v_status, 'updatedAt', v_updated);
end $$;

revoke all on function public.get_order_status(text) from PUBLIC, anon;
grant execute on function public.get_order_status(text) to anon, authenticated;

-- قائمة لوحة الإدارة مع الأرقام الكاملة للموظفين فقط
create or replace function public.admin_list_orders(
  p_status text default null,
  p_search text default null,
  p_limit integer default 200
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb;
begin
  perform private.require_staff();
  select coalesce(jsonb_agg(row_to_json(t)::jsonb), '[]'::jsonb) into v_rows
  from (
    select o.number, o.invoice_number as "invoiceNumber", o.business_date as "businessDate",
           o.status, o.created_at as "createdAt", o.updated_at as "updatedAt"
    from public.orders o
    where (p_status is null or btrim(p_status) = '' or o.status = btrim(p_status))
      and (p_search is null or btrim(p_search) = ''
           or o.number ilike '%' || btrim(p_search) || '%'
           or coalesce(o.invoice_number, '') ilike '%' || btrim(p_search) || '%')
    order by coalesce(o.business_date, o.created_at::date) desc, o.updated_at desc
    limit greatest(coalesce(p_limit, 200), 1)
  ) t;
  return v_rows;
end $$;
revoke all on function public.admin_list_orders(text, text, integer) from PUBLIC, anon;
grant execute on function public.admin_list_orders(text, text, integer) to authenticated;
-- ترحيل فواتير الكاشير القديمة من external_orders إلى orders (دون حذف الأصل)
insert into public.orders (number, invoice_number, business_date, venue_id, status, created_at, updated_at)
select coalesce(nullif(ltrim(substring(number from '^.*-(\d+)\s*$'), '0'), ''), '0'),
       number,
       to_date(substring(number from 5 for 8), 'YYYYMMDD'),
       (select id from public.venues where code = 'SANA-01' limit 1),
       status, created_at, updated_at
  from public.external_orders
 where number ~ '^[A-Za-z]+-\d{8}-\d+$'
on conflict (invoice_number) where invoice_number is not null do nothing;

update public.orders o
   set business_date = coalesce(o.business_date, o.created_at::date)
 where o.invoice_number is null;

-- تحقق سريع
select private.canonical_number('0009') as expect_9,
       ('INV-20261209-000009' ~ '^[A-Za-z]+-(\d{8})-(\d+)$') as full_format_ok,
       substring('INV-20261209-000009' from '^.*-(\d+)$') as seq_expect_000009;
