-- ============================================================================
-- SANA — الولاء: إرسال واحد فقط في اليوم لكل جوال (0017)
-- ----------------------------------------------------------------------------
-- القاعدة: العميل يرسل رقم الفاتورة + الجوال من SANA، والحساب يتم في التطبيق
-- الآخر. هنا نفرض: لكل جوال إرسال واحد في اليوم الواحد (بتوقيت السعودية)،
-- مهما كان رقم الفاتورة. ويبقى منع تكرار نفس الفاتورة نهائياً.
--
-- الصق كاملاً في Supabase ← SQL Editor ← Run (آمن للتكرار، يتطلب 0014).
-- ============================================================================

create or replace function public.submit_loyalty_claim(
  p_phone text,
  p_invoice text,
  p_branch text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_phone text := btrim(coalesce(p_phone,''));
  v_invoice text := btrim(coalesce(p_invoice,''));
  v_today_count integer;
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

  -- مرة واحدة في اليوم لكل جوال (يوم السعودية Asia/Riyadh)
  select count(*) into v_today_count
  from public.loyalty_claims
  where phone = v_phone
    and (created_at at time zone 'Asia/Riyadh')::date = (now() at time zone 'Asia/Riyadh')::date;
  if v_today_count >= 1 then
    return jsonb_build_object('ok', false, 'reason', 'already-submitted-today');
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

-- تحقق سريع
select
  (select count(*) from public.loyalty_claims) as claims_count,
  has_function_privilege('anon', 'public.submit_loyalty_claim(text,text,text)', 'EXECUTE') as anon_can_submit;
