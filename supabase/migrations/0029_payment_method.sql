-- ======================================================================
-- SANA — طريقة الدفع وحالة السداد للطلبات الخارجية (0029)
-- ----------------------------------------------------------------------
-- يضيف للطلبات الخارجية:
--   * payment_method: 'cod' (الدفع عند الاستلام) | 'pay_now' (الدفع الآن)
--   * payment_status: 'unpaid' (بانتظار التحصيل) | 'paid' (تم الدفع فعلياً)
-- حتى يعرف الكاشير عند كل طلب هل هو مدفوع أم لا.
--
-- «الدفع الآن» إلكترونياً تحت الصيانة حالياً: الواجهة تعرضه خياراً طبيعياً،
-- وعند اختياره تُظهر رسالة صيانة وتُبقي الاختيار على «الدفع عند الاستلام».
-- وللأمان: الخادم لا يثق أبداً بـ payment_status القادم من العميل — كل طلب
-- جديد يُحفظ 'unpaid' مهما أُرسل، وحتى إشعار بوابة دفع حقيقية تؤكد الدفع.
-- الطلبات القديمة تُعدّ تلقائياً 'cod / unpaid' (لم يكن هناك دفع إلكتروني).
--
-- التنفيذ: جسم الدالة نسخة حرفية من أحدث نسخة في 0027 عدا: توقيع الدالة
-- بوسيطين جديدين (p_payment_method / p_payment_status)، وحفظهما في الإدخالين
-- (العادي ومسار إعادة المحاولة عند تصادم الرقم)، وإرجاعهما في قائمتي
-- admin_list_external_orders وpos_list_orders.
-- ⚠️ شغّل هذا الملف كاملاً مرة واحدة في Supabase ← SQL Editor ← Run،
-- ويفضّل قبل نشر تحديث الواجهة الذي يرسل الوسيطين الجديدين. آمن للتكرار:
-- (أقسام 0027 المنسوخة بالأسفل idempotent أصلاً).
-- يتطلب: كل الهجرات حتى 0028.
-- ======================================================================

-- ---------------------------------------------------------------- أعمدة الدفع
alter table public.external_orders
  add column if not exists payment_method text not null default 'cod'
    check (payment_method in ('cod','pay_now')),
  add column if not exists payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid','paid'));

-- ---------------------------------------------------------------- قيود وفهارس
-- إزالة أي قيد فريد عام على الرقم وحده (كان يمنع إعادة استخدام أي رقم) —
-- بالاسم المتوقع أولاً ثم بأي اسم آخر يحمل نفس تعريف القيد.
alter table public.external_orders
  drop constraint if exists external_orders_number_key;

do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
     where conrelid = 'public.external_orders'::regclass
       and contype = 'u'
       and pg_get_constraintdef(oid) = 'UNIQUE (number)'
  loop
    execute format('alter table public.external_orders drop constraint %I', r.conname);
  end loop;
end $$;

-- التفرد الجديد: نفس الرقم لا يتكرر في اليوم الواحد (بتوقيت الرياض)
create unique index if not exists external_orders_number_day_uidx
  on public.external_orders (
    (coalesce(nullif(ltrim(number, '0'), ''), number)),
    ((created_at at time zone 'Asia/Riyadh')::date)
  );

-- فهرس لمطابقات التتبّع/الحالة/الطباعة الأحدث-أولاً على الرقم المُطبَّع
create index if not exists external_orders_number_created_idx
  on public.external_orders (
    (coalesce(nullif(ltrim(number, '0'), ''), number)),
    created_at desc
  );

-- ---------------------------------------------------------------- إنشاء الطلب: 100–999
-- نفس دالة 0026 حرفياً عدا: توليد الرقم (3 أرقام + تفرد اليوم)، وعدد
-- المحاولات 200 بدل 20 (عند ازدحام اليوم قد نحتاج تجارب كثيرة قبل رقم حر).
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
  p_notes text default null,
  p_payment_method text default 'cod',
  p_payment_status text default 'unpaid'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_customer text := btrim(coalesce(p_customer_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_item text := btrim(coalesce(p_item_name, ''));
  v_client_name text := btrim(coalesce(p_item_name, ''));
  v_qty integer := coalesce(p_quantity, 1);
  v_type text := coalesce(p_delivery_type, 'delivery');
  -- طريقة الدفع: تُطابَع إلى القيمتين المعروفتين فقط، وأي قيمة أخرى تعود 'cod'.
  -- حالة السداد: لا ثقة بمدخل العميل أبداً — حالياً تُحفظ 'unpaid' دائماً،
  -- ولن تُصبح 'paid' إلا بتأكيد دفع فعلي من بوابة دفع موثوقة (Webhook) لاحقاً.
  v_pay_method text := case when lower(btrim(coalesce(p_payment_method, ''))) = 'pay_now' then 'pay_now' else 'cod' end;
  v_pay_status text := 'unpaid';
  v_client_pay_status text := btrim(coalesce(p_payment_status, ''));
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
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  if v_customer = '' then return jsonb_build_object('ok', false, 'reason', 'invalid-customer-name'); end if;
  if v_phone !~ '^(05[0-9]{8}|\+9665[0-9]{8})$' then return jsonb_build_object('ok', false, 'reason', 'invalid-phone'); end if;
  if v_qty < 1 or v_qty > 20 then return jsonb_build_object('ok', false, 'reason', 'invalid-quantity'); end if;
  if v_type not in ('delivery','pickup','car_pickup') then return jsonb_build_object('ok', false, 'reason', 'invalid-delivery-type'); end if;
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

  -- رقم طلب من 3 أرقام (100–999) غير مستخدم اليوم (بتوقيت الرياض) مع محاولات بديلة
  loop
    v_number := (floor(random() * 900) + 100)::text;
    exit when not exists (
      select 1 from public.external_orders
      where coalesce(nullif(ltrim(number, '0'), ''), number) = v_number
        and (created_at at time zone 'Asia/Riyadh')::date = v_today
    );
    v_try := v_try + 1;
    if v_try >= 200 then
      return jsonb_build_object('ok', false, 'reason', 'number-generation-failed');
    end if;
  end loop;

  insert into public.external_orders
    (number, customer_name, phone, item_id, offer_id, item_name, quantity, delivery_type, address, lat, lng, maps_url, notes, payment_method, payment_status)
  values (v_number, v_customer, v_phone, v_item_id, v_offer_id, v_item,
          v_qty, v_type,
          nullif(btrim(coalesce(p_address, '')), ''),
          p_lat, p_lng,
          nullif(btrim(coalesce(p_maps_url, '')), ''),
          nullif(btrim(coalesce(p_notes, '')), ''),
          v_pay_method, v_pay_status)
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
    -- تصادم متزامن على رقم اليوم: أعد المحاولة برقم جديد حتى 200 مرة بدل فشل الطلب
    v_try := v_try + 1;
    if v_try >= 200 then
      return jsonb_build_object('ok', false, 'reason', 'number-generation-failed');
    end if;
    loop
      v_number := (floor(random() * 900) + 100)::text;
      exit when not exists (
        select 1 from public.external_orders
        where coalesce(nullif(ltrim(number, '0'), ''), number) = v_number
          and (created_at at time zone 'Asia/Riyadh')::date = v_today
      );
      v_try := v_try + 1;
      if v_try >= 200 then
        return jsonb_build_object('ok', false, 'reason', 'number-generation-failed');
      end if;
    end loop;
    insert into public.external_orders
      (number, customer_name, phone, item_id, offer_id, item_name, quantity, delivery_type, address, lat, lng, maps_url, notes, payment_method, payment_status)
    values (v_number, v_customer, v_phone, v_item_id, v_offer_id, v_item,
            v_qty, v_type,
            nullif(btrim(coalesce(p_address, '')), ''),
            p_lat, p_lng,
            nullif(btrim(coalesce(p_maps_url, '')), ''),
            nullif(btrim(coalesce(p_notes, '')), ''),
            v_pay_method, v_pay_status)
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

-- إعادة منح الصلاحيات بعد الاستبدال (توقيع 0029 ذو 14 وسيطاً)
revoke all on function public.create_external_order(text, text, text, text, integer, jsonb, text, text, double precision, double precision, text, text, text, text) from PUBLIC, anon;
grant execute on function public.create_external_order(text, text, text, text, integer, jsonb, text, text, double precision, double precision, text, text, text, text) to anon, authenticated;
-- إسقاط النسخة القديمة ذات 12 وسيطاً (0027) إن وُجدت — حتى لا يبقى توقيعان بنفس الاسم
drop function if exists public.create_external_order(text, text, text, text, integer, jsonb, text, text, double precision, double precision, text, text);

-- ---------------------------------------------------------------- تتبّع العميل: الأحدث أولاً
create or replace function public.get_external_order(p_number text, p_phone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_canonical text := coalesce(nullif(ltrim(btrim(coalesce(p_number, '')), '0'), ''), '');
  v_phone  text := btrim(coalesce(p_phone, ''));
  v_status text; v_updated timestamptz;
  v_name text; v_item text; v_qty integer; v_type text;
  v_payment_method text; v_payment_status text;
begin
  select status, updated_at, customer_name, item_name, quantity, delivery_type, payment_method, payment_status
    into v_status, v_updated, v_name, v_item, v_qty, v_type, v_payment_method, v_payment_status
  from public.external_orders
  where (case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end)
        = (case when v_canonical = '' then '' else v_canonical end)
    and (v_phone = '' or phone = v_phone)
  order by created_at desc
  limit 1;
  if v_status is null then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  return jsonb_build_object('ok', true, 'status', v_status, 'updatedAt', v_updated,
    'customerName', v_name, 'itemName', v_item, 'quantity', v_qty, 'deliveryType', v_type,
    'paymentMethod', v_payment_method, 'paymentStatus', v_payment_status);
end $$;

revoke all on function public.get_external_order(text, text) from PUBLIC, anon;
grant execute on function public.get_external_order(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- تغيير الحالة: أحدث طلب فقط
create or replace function public.admin_set_external_status(p_number text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_raw text := btrim(coalesce(p_number, ''));
  v_number text := coalesce(nullif(ltrim(v_raw, '0'), ''), '');
  v_status text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'preparing');
  v_target uuid;
begin
  perform private.require_staff();
  if v_number = '' then return jsonb_build_object('ok', false, 'reason', 'invalid-number'); end if;
  if v_status not in ('preparing','ready','cancelled','delivered') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status');
  end if;
  select id into v_target from public.external_orders
   where (case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end) = v_number
   order by created_at desc
   limit 1;
  if v_target is null then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  update public.external_orders
     set status = v_status, updated_at = now()
   where id = v_target;
  return jsonb_build_object('ok', true, 'number', v_number, 'status', v_status);
end $$;

revoke all on function public.admin_set_external_status(text, text) from PUBLIC, anon;
grant execute on function public.admin_set_external_status(text, text) to authenticated;

-- ---------------------------------------------------------------- الطباعة: أحدث طلب غير مطبوع بنفس الرقم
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
   where id = (
     select id from public.external_orders
      where (case when number ~ '^\d+$' then coalesce(nullif(ltrim(number, '0'), ''), '0') else number end) = v_canonical
        and printed_at is null
      order by created_at desc
      limit 1
   );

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
   order by created_at desc
   limit 1;
  return jsonb_build_object('ok', true, 'number', v_raw);
end $$;

revoke all on function public.pos_mark_printed(text, text) from PUBLIC, anon;
grant execute on function public.pos_mark_printed(text, text) to authenticated;

-- ---------------------------------------------------------------- الإشعارات: بالرقم + الجوال
-- قبل: المطابقة بالرقم وحده — مع إعادة استخدام الرقم في أيام مختلفة كان
-- الإشعار يصل لعميل آخر. الآن نمرّر الجوال أيضاً للدالة الطرفية.
create or replace function private.notify_order_ready()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_number text;
  v_phone text;
begin
  v_number := coalesce(new.number, old.number);
  -- to_jsonb بدل new.phone مباشرة: هذه الدالة مشتركة مع trigger جدول
  -- orders (فواتير الكاشير من 0006) الذي لا يحمل عمود phone — والوصول
  -- لحقل غائب في سجل trigger يرفع خطأ ويُفشل تحديث الحالة نفسه.
  v_phone := coalesce(to_jsonb(new)->>'phone', to_jsonb(old)->>'phone');
  if new.status = 'ready' and (old.status is distinct from new.status) then
    if exists (select 1 from pg_extension where extname = 'pg_net') then
      perform net.http_post(
        url := current_setting('app.settings.supabase_url', true) || '/functions/v1/push',
        headers := jsonb_build_object('Content-Type', 'application/json'),
        body := jsonb_build_object('orderNumber', v_number, 'phone', v_phone)
      );
    end if;
  end if;
  return new;
end $$;

drop trigger if exists ext_orders_ready_push on public.external_orders;
create trigger ext_orders_ready_push
  after update of status on public.external_orders
  for each row execute function private.notify_order_ready();

-- ---------------------------------------------------------------- قوائم الطلبات: إرجاع حالتي الدفع
-- (نسخة حرفياً من 0016 عدا: o.payment_method / o.payment_status في حمولة الصف)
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
      o.payment_method as "paymentMethod",
      o.payment_status as "paymentStatus",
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

-- نظام نقطة البيع (APK): نفس الحمولة + فلتر غير المطبوع، وحالتا الدفع للكاشير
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
      o.payment_method as "paymentMethod",
      o.payment_status as "paymentStatus",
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

-- تحقق سريع
select (floor(random() * 900) + 100)::int between 100 and 999 as three_digit_range_ok_expect_true,
       (select count(*) from public.external_orders
         where created_at >= (now() at time zone 'Asia/Riyadh')::date
           and number ~ '^\d{3}$') as three_digit_today_count,
       (select count(*) from information_schema.columns
         where table_name = 'external_orders'
           and column_name in ('payment_method','payment_status')) as payment_cols_expect_2;





