-- ======================================================================
-- SANA — إصلاح البيجر (Web Push) فعلياً: تفعيل المشغّل — 0028
-- ----------------------------------------------------------------------
-- لماذا لم يكن الإشعار يصل بعد إطفاء الشاشة؟
--  1) دالة push كانت تقرأ الاشتراكات بتفكيك { data } بينما PostgREST
--     يرجع مصفوفة مباشرة ← sent:0 دائماً (أُصلح في كود الدالة).
--  2) مكتبة الإرسال كانت من CDN skypack الميت (404) ← استُبدلت بمكتبة
--     محلية في functions/_shared/webPush.ts (أُصلح في كود الدالة).
--  3) هذه الهجرة: المشغّل نفسه — تفعيل pg_net (إن أمكن) وضبط رابط
--     المشروع، وإعادة تعريف دالة الإشعار لتعمل على الانتقال لأي حالة
--     نهائية (جاهز/تم التسليم/ملغي) مع تمرير الحالة والجوال للدالة.
-- ⚠️ شغّل هذا الملف كاملاً مرة واحدة (SQL Editor ← Run). آمن للتكرار.
-- ⚠️ بعدها أعد نشر الدالتين:
--      npx -y supabase functions deploy push push-subscribe
--    وتأكد من أسرار VAPID_* في لوحة Edge Functions ← Secrets.
-- ======================================================================

-- 1) تفعيل pg_net (قد يتطلب صلاحية مالك القاعدة — محاط بحماية كي لا يفشل الملف كله)
do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net enable skipped: %', sqlerrm;
end $$;

-- 2) ضبط رابط مشروع Supabase في القاعدة (الدالة لها احتياطي مدمج أيضاً)
do $$
begin
  execute 'alter database postgres set app.settings.supabase_url = ''https://ryoywerxnzdvgijqhyrc.supabase.co''';
exception when others then
  raise notice 'alter database skipped: %', sqlerrm;
end $$;

-- 3) رابط المشروع (احتياطي): الدالة نفسها تقع على رابط افتراضي إن غاب الإعداد
-- 4) دالة الإشعار: تعمل على الانتقال لأي حالة نهائية مع تمرير الحالة والجوال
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
  -- to_jsonb بدل new.phone مباشرة: هذه الدالة مشتركة مع trigger جدول
  -- orders (فواتير الكاشير) الذي لا يحمل عمود phone.
  v_phone := coalesce(to_jsonb(new)->>'phone', to_jsonb(old)->>'phone');
  v_url := nullif(current_setting('app.settings.supabase_url', true), '');
  if v_url is null then
    -- احتياطي مدمج حتى لو لم يُضبط الإعداد في القاعدة: رابط هذا المشروع
    v_url := 'https://ryoywerxnzdvgijqhyrc.supabase.co';
  end if;
  if new.status in ('ready', 'delivered', 'cancelled')
     and (old.status is distinct from new.status) then
    if exists (select 1 from pg_extension where extname = 'pg_net') then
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

-- تحقق سريع (لا يستدعي الدالات — فقط وجود الإعدادات والتريجرز)
select (current_setting('app.settings.supabase_url', true) is not null) as url_setting_present,
       (exists (select 1 from pg_extension where extname = 'pg_net')) as pg_net_enabled,
       (select count(*) from information_schema.triggers
         where event_object_table in ('external_orders', 'orders')) as ready_triggers_count;

