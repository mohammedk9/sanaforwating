-- ======================================================================
-- SANA — تفاصيل طلبات فواتير الكاشير الداخلية — 0025
-- ----------------------------------------------------------------------
-- طلب الفاتورة الداخلية كان يُحفظ برقم وحالة فقط، فتظهر بطاقته في
-- الكاشير فارغة («كاشير» بلا محتوى). هنا تُحفظ تفاصيل الفاتورة كاملة:
-- بنودها (JSON) وإجماليها وطريقة دفعها واسم الكاشير وملاحظتها.
-- ⚠️ شغّل هذا الملف كاملاً مرة واحدة (SQL Editor ← Run). آمن للتكرار.
-- ======================================================================

alter table public.orders
  add column if not exists items jsonb not null default '[]'::jsonb,
  add column if not exists total_amount numeric(12,2) not null default 0,
  add column if not exists pay_method text not null default 'cash',
  add column if not exists cashier_name text not null default '',
  add column if not exists notes text not null default '';

-- ---------------------------------------------------------------- إنشاء/تحديث مع التفاصيل (موظف فقط)
create or replace function public.pos_upsert_internal_order(
  p_invoice_number text,
  p_number text,
  p_business_date date default null,
  p_status text default 'preparing',
  p_items jsonb default '[]'::jsonb,
  p_total_amount numeric default null,
  p_pay_method text default null,
  p_cashier_name text default null,
  p_notes text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_invoice text := btrim(coalesce(p_invoice_number, ''));
  v_raw text := btrim(coalesce(p_number, ''));
  v_short text := coalesce(nullif(ltrim(v_raw, '0'), ''), '');
  v_date date := p_business_date;
  v_status text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'preparing');
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_venue uuid;
begin
  perform private.require_staff();
  if v_status not in ('preparing','ready','cancelled','delivered') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status');
  end if;
  if jsonb_typeof(v_items) <> 'array' then v_items := '[]'::jsonb; end if;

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

  insert into public.orders (number, invoice_number, business_date, venue_id, status,
                             items, total_amount, pay_method, cashier_name, notes)
  values (v_short, v_invoice, v_date, v_venue, v_status,
          v_items,
          coalesce(p_total_amount, 0),
          case when btrim(coalesce(p_pay_method, '')) = 'card' then 'card' else 'cash' end,
          btrim(coalesce(p_cashier_name, '')),
          btrim(coalesce(p_notes, '')))
  on conflict (invoice_number) where invoice_number is not null
    do update set status = excluded.status,
                  items = case when excluded.items = '[]'::jsonb then public.orders.items else excluded.items end,
                  total_amount = case when excluded.total_amount = 0 then public.orders.total_amount else excluded.total_amount end,
                  pay_method = excluded.pay_method,
                  cashier_name = case when excluded.cashier_name = '' then public.orders.cashier_name else excluded.cashier_name end,
                  notes = case when excluded.notes = '' then public.orders.notes else excluded.notes end,
                  updated_at = now()
  returning number into v_short;

  return jsonb_build_object('ok', true, 'number', v_short,
                            'invoiceNumber', v_invoice, 'status', v_status);
end $$;

revoke all on function public.pos_upsert_internal_order(text, text, date, text, jsonb, numeric, text, text, text) from PUBLIC, anon;
grant execute on function public.pos_upsert_internal_order(text, text, date, text, jsonb, numeric, text, text, text) to authenticated;

-- ---------------------------------------------------------------- قائمة الإدارة مع التفاصيل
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
           o.items, (o.total_amount * 100)::bigint as "totalHalalas",
           o.pay_method as "payMethod", o.cashier_name as "cashierName", o.notes,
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
-- ---------------------------------------------------------------- ترحيل التفاصيل القديمة
-- فواتير الكاشير التي استقرت سابقاً في external_orders تحمل بنودها هناك؛
-- ننسخها إلى طلباتها الداخلية حتى تظهر تفاصيلها في الكاشير.
update public.orders o
   set items = coalesce((
         select jsonb_agg(jsonb_build_object(
           'name', i.item_name,
           'quantity', i.quantity,
           'unitPriceHalalas', (coalesce(i.unit_price, 0) * 100)::bigint
         ) order by i.id)
         from public.external_order_items i
         join public.external_orders e on e.id = i.order_id
        where e.number = o.invoice_number), o.items),
       total_amount = coalesce((
         select e.total_amount from public.external_orders e
         where e.number = o.invoice_number), o.total_amount),
       pay_method = 'cash'
 where o.invoice_number is not null
   and o.items = '[]'::jsonb
   and exists (select 1 from public.external_orders e where e.number = o.invoice_number);

-- تحقق سريع
select (select count(*) from public.orders where items <> '[]'::jsonb) as orders_with_items,
       (select count(*) from public.orders where invoice_number is not null) as internal_orders;
