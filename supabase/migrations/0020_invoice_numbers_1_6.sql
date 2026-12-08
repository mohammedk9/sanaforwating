-- ======================================================================
-- SANA — أرقام الفواتير الداخلية من 1 إلى 99 (حتى 6 أرقام للتوافق مع
-- أرقام الطلبات الخارجية ذات الستة أرقام) — 0020
--
-- السبب: admin_upsert_order كان يشترط ^\d{2,12}$ فيرفض رقم الفاتورة
-- الأحادي (مثل «7») قبل أن يُحفظ أصلاً، فلا يظهر في التتبّع أبداً.
-- هذه الهجرة تستبدل الدالة بنفس منطق 0009 مع القاعدة الجديدة.
--
-- ⚠️ شغّل هذا الملف كاملاً مرة واحدة (SQL Editor ← Run).
-- ======================================================================

create or replace function public.admin_upsert_order(p_number text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_number text := btrim(coalesce(p_number, ''));
  v_status text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'preparing');
  v_venue uuid;
begin
  perform private.require_staff();
  if v_number = '' or v_number !~ '^\d{1,6}$' then return jsonb_build_object('ok', false, 'reason', 'invalid-number'); end if;
  if v_status not in ('preparing','ready','cancelled','delivered') then return jsonb_build_object('ok', false, 'reason', 'invalid-status'); end if;
  select id into v_venue from public.venues where code = 'SANA-01' limit 1;
  insert into public.orders (number, venue_id, status)
  values (v_number, v_venue, v_status)
  on conflict (number) do update set status = excluded.status, updated_at = now();
  return jsonb_build_object('ok', true, 'number', v_number, 'status', v_status);
end $$;

revoke all on function public.admin_upsert_order(text, text) from PUBLIC, anon;
grant execute on function public.admin_upsert_order(text, text) to authenticated;

-- تحقق سريع: رفض الصيغ غير الرقمية، وقبول الرقم الأحادي (يحتاج إذن موظف)
select (public.admin_upsert_order('7x', 'preparing') ->> 'reason') as reject_reason_expect_invalid_number;
