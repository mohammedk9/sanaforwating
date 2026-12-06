-- ============================================================================
-- SANA — جسر نقطة البيع APK (0016)
-- ----------------------------------------------------------------------------
-- الفكرة: برنامج APK محلي (خارج هذا المشروع) فيه خيار «إعدادات Supabase»
-- (الرابط + المفتاح العام) وتسجيل دخول بحساب الموظف نفسه الموجود في SANA
-- (صف في staff_members). عندها يسحب طلبات العميل من Supabase ويطبعها فواتير.
--
-- ماذا يضيف هذا الملف؟
--   1) أسعار محفوظة داخل الطلب (لقطة وقت الطلب) حتى يستطيع الـAPK الطباعة:
--      external_order_items.unit_price (+ item_kind / item_ref_id)
--      external_orders.subtotal (قبل الضريبة) / tax_amount / total_amount
--      ملاحظة ضريبية: أسعار المنيو والعروض شاملة الضريبة، لذا
--        total_amount = مجموع (unit_price × quantity) كما رآه العميل
--        subtotal     = total قبل الضريبة = total / (1 + tax_rate)
--        tax_amount   = total - subtotal   (الضريبة «مضمّنة» لا تُضاف مجدداً)
--   2) حالة الطباعة: printed_at + print_invoice_number، ودالة
--      pos_mark_printed حتى لا يُطبع الطلب مرتين من جهازين.
--   3) واجهة قراءة للـAPK بحساب الموظف نفسه: pos_list_orders + pos_list_offers
--      (نفس require_staff — من ليس موظفاً لا يرى شيئاً).
--   4) إصلاح create_external_order: حفظ أسعار المنيو والعروض
--      (طلبات العروض كانت تُحفظ بلا أي سعر).
--   5) Realtime: بثّ INSERT على external_orders للموظف فقط حتى تصل
--      الطلبات للـAPK فوراً (مع بقاء الاستعلام الدوري بديلاً آمناً).
--
-- يتطلب: 0009_admin_fixes + 0015_menu_category_offers (جدول offers).
-- الصق كاملاً في Supabase ← SQL Editor ← Run (آمن للتكرار).
-- ============================================================================

-- ---------------------------------------------------------------- 0) أعمدة جديدة
alter table public.external_orders
  add column if not exists offer_id uuid references public.offers(id) on delete set null,
  add column if not exists subtotal     numeric(12,2) not null default 0,
  add column if not exists tax_rate     numeric(6,4)  not null default 0.15,
  add column if not exists tax_amount   numeric(12,2) not null default 0,
  add column if not exists total_amount numeric(12,2) not null default 0,
  add column if not exists printed_at           timestamptz,
  add column if not exists print_invoice_number text;

alter table public.external_order_items
  add column if not exists unit_price numeric(12,2) not null default 0,
  add column if not exists item_kind  text not null default 'custom'
    check (item_kind in ('menu','offer','custom')),
  add column if not exists item_ref_id uuid;

create index if not exists external_orders_printed_idx
  on public.external_orders (printed_at, created_at desc);

-- ---------------------------------------------------------------- 1) create_external_order + أسعار
-- تثبيت منطق 0009 (رقم فريد + تحقق العنوان) + حفظ الأسعار من المنيو والعروض.
create or replace function public.create_external_order(
  p_customer_name text default null,
  p_phone text default null,
  p_item_id text default null,
  p_item_name text default null,
  p_quantity integer default 1,
  p_extra_items jsonb default '[]',
  p_delivery_type text default 'delivery',
  p_address text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_maps_url text default null,
  p_notes text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_customer text := btrim(coalesce(p_customer_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_item text := btrim(coalesce(p_item_name, ''));
  v_client_name text := btrim(coalesce(p_item_name, ''));
  v_qty integer := coalesce(p_quantity, 1);
  v_type text := coalesce(p_delivery_type, 'delivery');
  v_item_id uuid;
  v_offer_id uuid;
  v_number text;
  v_order uuid;
  v_extra jsonb := coalesce(p_extra_items, '[]');
  v_extra_arr jsonb;
  v_el jsonb;
  v_el_id uuid;
  v_el_name text;
  v_el_client_name text;
  v_el_qty integer;
  v_el_kind text;
  v_allergens text[];
  v_image text;
  v_i integer;
  v_try integer := 0;
  v_main_price numeric(12,2) := 0;
  v_el_price numeric(12,2) := 0;
  v_main_kind text := 'custom';
  v_tax_rate numeric(6,4) := 0.15;
  v_total numeric(12,2) := 0;
  v_subtotal numeric(12,2);
  v_tax_amount numeric(12,2);
begin
  if v_customer = '' then return jsonb_build_object('ok', false, 'reason', 'invalid-customer-name'); end if;
  if v_phone !~ '^(05[0-9]{8}|\+9665[0-9]{8})$' then return jsonb_build_object('ok', false, 'reason', 'invalid-phone'); end if;
  if v_qty < 1 or v_qty > 20 then return jsonb_build_object('ok', false, 'reason', 'invalid-quantity'); end if;
  if v_type not in ('delivery','pickup') then return jsonb_build_object('ok', false, 'reason', 'invalid-delivery-type'); end if;
  if v_type = 'delivery' and btrim(coalesce(p_address, '')) = '' then
    return jsonb_build_object('ok', false, 'reason', 'missing-address');
  end if;

  -- المنتج الرئيسي: أولاً المنيو، فإن لم يوجد فالعروض (إصلاح طلبات العروض بلا أسعار)
  if p_item_id is not null and btrim(p_item_id) <> '' then
    begin v_item_id := p_item_id::uuid; exception when others then v_item_id := null; end;
    if v_item_id is not null then
      select name, allergens, image_url, coalesce(price,0) into v_item, v_allergens, v_image, v_main_price
      from public.menu_items where id = v_item_id and active = true;
      if found then
        v_main_kind := 'menu';
      else
        select name, coalesce(price,0) into v_item, v_main_price
        from public.offers where id = v_item_id and active = true;
        if found then
          v_offer_id := v_item_id; v_item_id := null;
          v_main_kind := 'offer'; v_allergens := '{}'; v_image := null;
        else
          v_item_id := null; v_main_price := 0;
        end if;
      end if;
    end if;
  end if;
  -- احتياط: إن لم يوجد بالمنيو/العروض (حُذف مثلاً) احتفظ باسم العميل وسعر 0
  if v_item is null or btrim(v_item) = '' then v_item := v_client_name; end if;
  if v_main_kind = 'custom' then v_main_price := 0; end if;

  if v_extra is not null and jsonb_typeof(v_extra) = 'array' then
    v_extra_arr := v_extra;
  else
    v_extra_arr := '[]'::jsonb;
  end if;

  if v_item = '' and jsonb_array_length(v_extra_arr) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-item-name');
  end if;

  -- رقم طلب فريد مع محاولات بديلة
  loop
    v_number := (floor(random() * 900000) + 100000)::text;
    exit when not exists (select 1 from public.external_orders where number = v_number);
    v_try := v_try + 1;
    if v_try >= 20 then
      return jsonb_build_object('ok', false, 'reason', 'number-generation-failed');
    end if;
  end loop;

  insert into public.external_orders
    (number, customer_name, phone, item_id, offer_id, item_name, quantity, delivery_type, address, lat, lng, maps_url, notes)
  values (v_number, v_customer, v_phone, v_item_id, v_offer_id, v_item,
          v_qty, v_type,
          nullif(btrim(coalesce(p_address, '')), ''),
          p_lat, p_lng,
          nullif(btrim(coalesce(p_maps_url, '')), ''),
          nullif(btrim(coalesce(p_notes, '')), ''))
  returning id into v_order;

  insert into public.external_order_items (order_id, item_name, quantity, allergens, image_url, unit_price, item_kind, item_ref_id)
  values (v_order, v_item, v_qty, coalesce(v_allergens,'{}'), v_image, v_main_price, v_main_kind,
          case when v_main_kind='menu' then v_item_id when v_main_kind='offer' then v_offer_id else null end);
  v_total := v_total + (v_main_price * v_qty);

  -- بنود إضافية (سلة متعددة) — مع سعر/نوع كل بند من المنيو أو العروض
  v_i := 0;
  while v_i < jsonb_array_length(v_extra_arr) loop
    v_el := v_extra_arr -> v_i;
    v_el_name := btrim(coalesce(v_el->>'name', ''));
    v_el_client_name := v_el_name;
    if v_el_name <> '' then
      begin v_el_qty := coalesce((v_el->>'quantity')::integer, 1);
      exception when others then v_el_qty := 1; end;
      if v_el_qty < 1 or v_el_qty > 20 then v_el_qty := 1; end if;
      v_el_kind := 'custom'; v_el_price := 0; v_allergens := '{}'; v_image := null;
      begin v_el_id := (v_el->>'id')::uuid;
      exception when others then v_el_id := null; end;
      if v_el_id is not null then
        select name, allergens, image_url, coalesce(price,0) into v_el_name, v_allergens, v_image, v_el_price
        from public.menu_items where id = v_el_id and active = true;
        if found then
          v_el_kind := 'menu';
        else
          select name, coalesce(price,0) into v_el_name, v_el_price
          from public.offers where id = v_el_id and active = true;
          if found then
            v_el_kind := 'offer'; v_allergens := '{}'; v_image := null;
          else
            v_el_id := null; v_el_price := 0; v_allergens := '{}'; v_image := null;
          end if;
        end if;
      end if;
      if v_el_name is null or btrim(v_el_name) = '' then v_el_name := v_el_client_name; end if;
      if v_el_kind = 'custom' then v_el_price := 0; end if;
      insert into public.external_order_items (order_id, item_name, quantity, allergens, image_url, unit_price, item_kind, item_ref_id)
      values (v_order, v_el_name, v_el_qty, coalesce(v_allergens,'{}'), v_image, v_el_price, v_el_kind,
              case when v_el_kind in ('menu','offer') then v_el_id else null end);
      v_total := v_total + (v_el_price * v_el_qty);
    end if;
    v_i := v_i + 1;
  end loop;

  -- الإجمالي كما رآه العميل (شامل الضريبة) + تفكيكه لعرض الضريبة بالفاتورة
  v_subtotal   := round(v_total / (1 + v_tax_rate), 2);
  v_tax_amount := v_total - v_subtotal;
  update public.external_orders
    set subtotal = v_subtotal, tax_rate = v_tax_rate,
        tax_amount = v_tax_amount, total_amount = v_total
  where id = v_order;

  return jsonb_build_object('ok', true, 'number', v_number, 'orderId', v_order::text);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'duplicate-number');
end $$;

revoke all on function public.create_external_order(text, text, text, text, integer, jsonb, text, text, double precision, double precision, text, text) from PUBLIC, anon;
grant execute on function public.create_external_order(text, text, text, text, integer, jsonb, text, text, double precision, double precision, text, text) to anon, authenticated;

-- ---------------------------------------------------------------- 2) واجهة الـAPK: طلبات + عروض
-- pos_list_orders: مثل admin_list لكن مع الأسعار/حالة الطباعة، وفلتر unprinted.
create or replace function public.pos_list_orders(
  p_status text default null,
  p_search text default null,
  p_limit integer default 200,
  p_unprinted_only boolean default false
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb;
begin
  perform private.require_staff();
  select coalesce(jsonb_agg(row_to_json(t)::jsonb), '[]'::jsonb) into v_rows
  from (
    select
      o.id::text as id,
      o.number,
      o.customer_name as "customerName",
      o.phone,
      coalesce(o.offer_id::text,'') as "offerId",
      o.item_name as "itemName",
      o.quantity,
      o.delivery_type as "deliveryType",
      coalesce(o.address, '') as address,
      o.lat, o.lng,
      coalesce(o.maps_url, '') as "mapsUrl",
      coalesce(o.notes, '') as notes,
      o.status,
      o.subtotal, o.tax_rate as "taxRate", o.tax_amount as "taxAmount", o.total_amount as "totalAmount",
      o.printed_at as "printedAt",
      coalesce(o.print_invoice_number, '') as "printInvoiceNumber",
      o.created_at as "createdAt",
      o.updated_at as "updatedAt",
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', i.item_name,
          'quantity', i.quantity,
          'unitPrice', i.unit_price,
          'itemKind', i.item_kind,
          'itemRefId', coalesce(i.item_ref_id::text,''),
          'allergens', to_jsonb(i.allergens),
          'imageUrl', coalesce(i.image_url, '')
        ) order by i.id)
        from public.external_order_items i where i.order_id = o.id
      ), '[]'::jsonb) as items,
      (select coalesce(sum(i.quantity), 0) from public.external_order_items i where i.order_id = o.id) as "itemsCount"
    from public.external_orders o
    where (p_status is null or btrim(p_status) = '' or o.status = btrim(p_status))
      and (not coalesce(p_unprinted_only, false) or o.printed_at is null)
      and (
        p_search is null or btrim(p_search) = ''
        or o.number ilike '%' || btrim(p_search) || '%'
        or o.customer_name ilike '%' || btrim(p_search) || '%'
        or o.phone ilike '%' || btrim(p_search) || '%'
      )
    order by o.created_at desc
    limit greatest(coalesce(p_limit, 200), 1)
  ) t;
  return v_rows;
end $$;
revoke all on function public.pos_list_orders(text, text, integer, boolean) from PUBLIC, anon;
grant execute on function public.pos_list_orders(text, text, integer, boolean) to authenticated;

-- pos_list_offers: العروض للـAPK (لمطابقة أسعار العروض عند الطباعة)
create or replace function public.pos_list_offers()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb;
begin
  perform private.require_staff();
  select coalesce(jsonb_agg(row_to_json(t)::jsonb), '[]'::jsonb) into v_rows
  from (
    select o.id::text as id, o.name, coalesce(o.description,'') as description,
           o.price, coalesce(o.image_url,'') as "imageUrl", o.active, o.sort_order as "sortOrder"
    from public.offers o
    order by o.sort_order, o.created_at
  ) t;
  return v_rows;
end $$;
revoke all on function public.pos_list_offers() from PUBLIC, anon;
grant execute on function public.pos_list_offers() to authenticated;

-- pos_mark_printed: تعليم «تمت الطباعة» ذرّياً (أول من يطبع يفوز)
create or replace function public.pos_mark_printed(
  p_number text,
  p_invoice_number text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_number text := btrim(coalesce(p_number, ''));
  v_updated integer;
begin
  perform private.require_staff();
  if v_number = '' then return jsonb_build_object('ok', false, 'reason', 'invalid-number'); end if;

  update public.external_orders
    set printed_at = now(),
        print_invoice_number = nullif(btrim(coalesce(p_invoice_number, '')), '')
  where number = v_number and printed_at is null;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    if exists (select 1 from public.external_orders where number = v_number) then
      return jsonb_build_object('ok', false, 'reason', 'already-printed');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  return jsonb_build_object('ok', true, 'number', v_number);
end $$;
revoke all on function public.pos_mark_printed(text, text) from PUBLIC, anon;
grant execute on function public.pos_mark_printed(text, text) to authenticated;

-- ---------------------------------------------------------------- 3) أسعار في قائمة الأدمن الحالية
-- إعادة تعريف admin_list_external_orders لإظهار الأسعار وحالة الطباعة في اللوحة
drop function if exists public.admin_list_external_orders();
create or replace function public.admin_list_external_orders(
  p_status text default null,
  p_search text default null,
  p_limit integer default 200
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb;
begin
  perform private.require_staff();
  select coalesce(jsonb_agg(row_to_json(t)::jsonb), '[]'::jsonb) into v_rows
  from (
    select
      o.id::text as id,
      o.number,
      o.customer_name as "customerName",
      o.phone,
      coalesce(o.offer_id::text,'') as "offerId",
      o.item_name as "itemName",
      o.quantity,
      o.delivery_type as "deliveryType",
      coalesce(o.address, '') as address,
      o.lat, o.lng,
      coalesce(o.maps_url, '') as "mapsUrl",
      coalesce(o.notes, '') as notes,
      o.status,
      o.subtotal, o.tax_rate as "taxRate", o.tax_amount as "taxAmount", o.total_amount as "totalAmount",
      o.printed_at as "printedAt",
      coalesce(o.print_invoice_number, '') as "printInvoiceNumber",
      o.created_at as "createdAt",
      o.updated_at as "updatedAt",
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', i.item_name,
          'quantity', i.quantity,
          'unitPrice', i.unit_price,
          'itemKind', i.item_kind,
          'itemRefId', coalesce(i.item_ref_id::text,''),
          'allergens', to_jsonb(i.allergens),
          'imageUrl', coalesce(i.image_url, '')
        ) order by i.id)
        from public.external_order_items i where i.order_id = o.id
      ), '[]'::jsonb) as items,
      (select coalesce(sum(i.quantity), 0) from public.external_order_items i where i.order_id = o.id) as "itemsCount"
    from public.external_orders o
    where (p_status is null or btrim(p_status) = '' or o.status = btrim(p_status))
      and (
        p_search is null or btrim(p_search) = ''
        or o.number ilike '%' || btrim(p_search) || '%'
        or o.customer_name ilike '%' || btrim(p_search) || '%'
        or o.phone ilike '%' || btrim(p_search) || '%'
      )
    order by o.created_at desc
    limit greatest(coalesce(p_limit, 200), 1)
  ) t;
  return v_rows;
end $$;
revoke all on function public.admin_list_external_orders(text, text, integer) from PUBLIC, anon;
grant execute on function public.admin_list_external_orders(text, text, integer) to authenticated;

-- ---------------------------------------------------------------- 4) Realtime للموظف فقط
-- إضافة الجدولين لنشر supabase_realtime (بدون replica identity full —
-- يكفي صف INSERT الجديد؛ للـUPDATE بدون فلتر قد تحتاج REPLICA IDENTITY
-- لكننا لا نعتمد عليه: الـAPK يسحب عبر pos_list_orders عند كل إشارة).
do $$
declare t text;
begin
  foreach t in array array['external_orders','external_order_items'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

grant select on table public.external_orders, public.external_order_items to authenticated;

drop policy if exists ext_staff_read on public.external_orders;
create policy ext_staff_read on public.external_orders
  for select to authenticated
  using ((select private.is_staff()));

drop policy if exists ext_items_staff_read on public.external_order_items;
create policy ext_items_staff_read on public.external_order_items
  for select to authenticated
  using (
    exists (
      select 1 from public.external_orders o
      where o.id = external_order_items.order_id
        and (select private.is_staff())
    )
  );

-- ---------------------------------------------------------------- تحقق سريع
select
  (select count(*) from information_schema.columns
   where table_schema='public' and table_name='external_orders'
     and column_name in ('offer_id','subtotal','tax_rate','tax_amount','total_amount','printed_at','print_invoice_number')) as order_money_cols,
  (select count(*) from information_schema.columns
   where table_schema='public' and table_name='external_order_items'
     and column_name in ('unit_price','item_kind','item_ref_id')) as item_price_cols,
  (select count(*) from pg_publication_tables
   where pubname='supabase_realtime' and schemaname='public'
     and tablename in ('external_orders','external_order_items')) as realtime_tables;





