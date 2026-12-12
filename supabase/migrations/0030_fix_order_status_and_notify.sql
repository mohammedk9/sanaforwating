-- ======================================================================
-- SANA — إصلاح رفض تغيير الحالة إلى «جاهز» + دالتا حالة بالمعرّف (0030)
-- ----------------------------------------------------------------------
-- السبب الجذري: هجرة 0029 أعادت تعريف private.notify_order_ready() بنسخة
-- 0027 القديمة فحذفت احتياطي رابط المشروع من 0028. عند غياب الإعداد يصبح
-- url إمّا NULL أو مساراً نسبياً، فيخطئ الإدخال في طابور pg_net (url NOT
-- NULL) داخل الـ Trigger، فيُجهض تحديث الحالة كاملاً وتبقى preparing.
-- والحالتان delivered/cancelled لا تتأثران لأن شرط 0029 كان ready فقط.
--
-- هذا الملف:
--   1) يفعّل pg_net ويضبط app.settings.supabase_url (كما في 0028).
--   2) يعيد دالة الإشعار بصيغة 0028 (رابط احتياطي + كل الحالات النهائية
--      + الجوال + الحالة الجديدة/القديمة) مع تغليف net.http_post داخل
--      BEGIN..EXCEPTION: فشل الإشعار لا يُجهض تحديث الحالة أبداً.
--   3) يعيد إنشاء الـ Trigger على الجدولين (0029 أعادت الخارجي فقط).
--   4) يضيف id إلى admin_list_orders، ودالتي تغيير حالة بالـ id فقط —
--      الرقم (100-999) والتسلسلي القصير يتكرران، والتحديث بالرقم وحده
--      قد يصيب طلباً آخر. الدوال القديمة بالرقم تبقى لتوافق APK.
-- ⚠️ شغّل هذا الملف كاملاً مرة واحدة (SQL Editor ← Run). آمن للتكرار.
-- يتطلب: كل الهجرات حتى 0029. شغّله قبل نشر تحديث الواجهة المرافق.
-- ======================================================================

-- ---------------------------------------------------------------- 1) pg_net + رابط المشروع
do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net enable skipped: %', sqlerrm;
end $$;

do $$
begin
  execute 'alter database postgres set app.settings.supabase_url = ''https://ryoywerxnzdvgijqhyrc.supabase.co''';
exception when others then
  raise notice 'alter database skipped: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------- 2) دالة الإشعار: صيغة 0028 + حماية EXCEPTION
create or replace function private.notify_order_ready()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_number text;
  v_phone text;
  v_url text;
begin
  v_number := coalesce(new.number, old.number);
  -- to_jsonb بدل new.phone مباشرة: الدالة مشتركة مع جدول orders الذي لا يحمل phone.
  v_phone := coalesce(to_jsonb(new)->>'phone', to_jsonb(old)->>'phone');
  v_url := nullif(current_setting('app.settings.supabase_url', true), '');
  if v_url is null or v_url !~ '^https?://' then
    -- احتياطي: رابط هذا المشروع (يمنع url فارغاً/نسبياً من إجهاض تحديث الحالة)
    v_url := 'https://ryoywerxnzdvgijqhyrc.supabase.co';
  end if;
  if new.status in ('ready', 'delivered', 'cancelled')
     and (old.status is distinct from new.status) then
    if exists (select 1 from pg_extension where extname = 'pg_net') then
      begin
        perform net.http_post(
          url := v_url || '/functions/v1/push',
          headers := jsonb_build_object('Content-Type', 'application/json'),
          body := jsonb_build_object(
            'orderNumber', v_number,
            'phone', v_phone,
            'status', new.status,
            'oldStatus', old.status
          )
        );
      exception when others then
        -- الإشعار محاولة جانبية فقط: لا يُفشل تحديث الحالة نفسه أبداً
        raise notice 'notify_order_ready: push enqueue failed: %', sqlerrm;
      end;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists ext_orders_ready_push on public.external_orders;
create trigger ext_orders_ready_push
  after update of status on public.external_orders
  for each row execute function private.notify_order_ready();

drop trigger if exists orders_ready_push on public.orders;
create trigger orders_ready_push
  after update of status on public.orders
  for each row execute function private.notify_order_ready();

-- ---------------------------------------------------------------- 3) تغيير الحالة بالمعرّف فقط
-- الرقم وحده غير كافٍ: أرقام 100-999 والتسلسليات تتكرر عبر الأيام، فتحديث
-- «أحدث طلب بنفس الرقم» قد يصيب بطاقة أخرى. تحديث الواجهة يستخدم هذه الدوال.
create or replace function public.admin_set_external_status_by_id(p_id text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_status text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'preparing');
begin
  perform private.require_staff();
  begin v_id := nullif(btrim(coalesce(p_id, '')), '')::uuid;
  exception when others then v_id := null; end;
  if v_id is null then return jsonb_build_object('ok', false, 'reason', 'invalid-id'); end if;
  if v_status not in ('preparing','ready','cancelled','delivered') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status');
  end if;
  update public.external_orders
     set status = v_status, updated_at = now()
   where id = v_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'status', v_status);
end $$;

revoke all on function public.admin_set_external_status_by_id(text, text) from PUBLIC, anon;
grant execute on function public.admin_set_external_status_by_id(text, text) to authenticated;

create or replace function public.admin_set_internal_status_by_id(p_id text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_status text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'preparing');
begin
  perform private.require_staff();
  begin v_id := nullif(btrim(coalesce(p_id, '')), '')::uuid;
  exception when others then v_id := null; end;
  if v_id is null then return jsonb_build_object('ok', false, 'reason', 'invalid-id'); end if;
  if v_status not in ('preparing','ready','cancelled','delivered') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status');
  end if;
  update public.orders
     set status = v_status, updated_at = now()
   where id = v_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'status', v_status);
end $$;

revoke all on function public.admin_set_internal_status_by_id(text, text) from PUBLIC, anon;
grant execute on function public.admin_set_internal_status_by_id(text, text) to authenticated;

-- ---------------------------------------------------------------- 4) قائمة الطلبات الداخلية: إضافة id (نسخة 0025 + "id")
-- (إضافة حقل لا تكسر القرّاء القدامى؛ الواجهة تستخدمه لتغيير الحالة بالمعرّف)
drop function if exists public.admin_list_orders();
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
    select o.id::text as id, o.number, o.invoice_number as "invoiceNumber", o.business_date as "businessDate",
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

-- ---------------------------------------------------------------- تحقق سريع
select (current_setting('app.settings.supabase_url', true) is not null) as url_setting_present_expect_true,
       (exists (select 1 from pg_extension where extname = 'pg_net')) as pg_net_enabled_expect_true,
       (select count(*) from information_schema.triggers
         where event_object_table in ('external_orders', 'orders')) as ready_triggers_count_expect_2,
       (exists (select 1 from information_schema.routines
         where routine_schema = 'public' and routine_name in ('admin_set_external_status_by_id', 'admin_set_internal_status_by_id'))) as by_id_fns_present_expect_true;
