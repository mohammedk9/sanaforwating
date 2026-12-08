-- ======================================================================
-- SANA — جسر نقطة البيع: تطبيع رقم الطلب عند الطباعة + إعادة توليد الرقم
-- عند التصادم بدل الفشل — 0022
--
-- المشكلتان اللتان تُصلحهما هذه الهجرة:
--   1) pos_mark_printed كانت تطابق الرقم حرفياً (number = v_number) بينما
--      admin_set_external_status (بعد 0021) تُطبّع — طلب برقم «000873597»
--      كان يُعلَّم «جاهز» ولا يُعلَّم «مطبوع» أبداً (not-found خادع).
--      الآن تُطبّع الطرفين مثل بقية الدوال.
--   2) create_external_order (0016) كانت عند أي unique_violation
--      (تصادم متزامن على الرقم العشوائي) تُرجع duplicate-number ويفشل
--      طلب العميل رغم وجود أرقام حرة. الآن قسم EXCEPTION يعيد المحاولة
--      برقم جديد (حتى 20 مرة).
--
-- ⚠️ شغّل هذا الملف كاملاً مرة واحدة (SQL Editor ← Run). آمن للتكرار.
-- ======================================================================

-- ======================================================================
-- SANA — جسر نقطة البيع: تطبيع رقم الطلب عند الطباعة + إعادة توليد الرقم
-- عند التصادم بدل الفشل — 0022
--
-- المشكلتان اللتان تُصلحهما هذه الهجرة:
--   1) pos_mark_printed كانت تطابق الرقم حرفياً (number = v_number) بينما
--      admin_set_external_status (بعد 0021) تُطبّع — طلب برقم «000873597»
--      كان يُعلَّم «جاهز» ولا يُعلَّم «مطبوع» أبداً (not-found خادع).
--      الآن تُطبّع الطرفين مثل بقية الدوال.
--   2) create_external_order (0016) كانت تتحقق من التكرار قبل الإدراج،
--      وعند أي unique_violation (تصادم متزامن) تُرجع duplicate-number
--      ويفشل طلب العميل رغم وجود أرقام حرة. الآن قسم EXCEPTION يعيد
--      المحاولة مرة واحدة برقم جديد (حتى 20 مرة).
--
-- ⚠️ شغّل هذا الملف كاملاً مرة واحدة (SQL Editor ← Run). آمن للتكرار.
-- ======================================================================

-- ---------------------------------------------------------------- 1) pos_mark_printed: مطابقة مُطبّعة
create or replace function public.pos_mark_printed(
  p_number text,
  p_invoice_number text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_raw text := btrim(coalesce(p_number, ''));
  v_canonical text := coalesce(nullif(ltrim(v_raw, '0'), ''), '');
  v_updated integer;
begin
  perform private.require_staff();
  if v_canonical = '' then return jsonb_build_object('ok', false, 'reason', 'invalid-number'); end if;

  update public.external_orders
     set printed_at = now(),
         print_invoice_number = nullif(btrim(coalesce(p_invoice_number, '')), '')
   where (case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end) = v_canonical
     and printed_at is null;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    if exists (select 1 from public.external_orders
                where (case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end) = v_canonical) then
      return jsonb_build_object('ok', false, 'reason', 'already-printed');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  -- إرجاع الرقم المخزّن الفعلي (قد يختلف بصيغة الأصفار عن المدخل)
  select number into v_raw from public.external_orders
   where (case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end) = v_canonical
   limit 1;
  return jsonb_build_object('ok', true, 'number', v_raw);
end $$;

revoke all on function public.pos_mark_printed(text, text) from PUBLIC, anon;
grant execute on function public.pos_mark_printed(text, text) to authenticated;

-- ---------------------------------------------------------------- 2) create_external_order: إعادة توليد الرقم عند التصادم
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
    exit when not exists (select 1 from public.external_orders where (case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end) = coalesce(nullif(ltrim(v_number, '0'), ''), '0'));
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
    -- تصادم متزامن على الرقم: أعد المحاولة برقم جديد حتى 20 مرة بدل فشل الطلب
    v_try := v_try + 1;
    if v_try >= 20 then
      return jsonb_build_object('ok', false, 'reason', 'number-generation-failed');
    end if;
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
    v_total := v_main_price * v_qty;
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
    v_subtotal   := round(v_total / (1 + v_tax_rate), 2);
    v_tax_amount := v_total - v_subtotal;
    update public.external_orders
      set subtotal = v_subtotal, tax_rate = v_tax_rate,
          tax_amount = v_tax_amount, total_amount = v_total
    where id = v_order;
    return jsonb_build_object('ok', true, 'number', v_number, 'orderId', v_order::text);
end $$;


-- إعادة منح الصلاحيات بعد الاستبدال
revoke all on function public.create_external_order(text, text, text, text, integer, jsonb, text, text, double precision, double precision, text, text) from PUBLIC, anon;
grant execute on function public.create_external_order(text, text, text, text, integer, jsonb, text, text, double precision, double precision, text, text) to anon, authenticated;

select (coalesce(nullif(ltrim('000873597', '0'), ''), '0') = '873597') as canonical_match_ok_expect_true;
