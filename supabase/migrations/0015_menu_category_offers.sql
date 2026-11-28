-- ============================================================================
-- SANA — تصنيف المنتجات + العروض (0015)
-- الصق كاملاً في Supabase ← SQL Editor ← Run (آمن للتكرار)
-- ============================================================================

-- ---------------------------------------------------------------- 1) تصنيف المنتج
alter table public.menu_items add column if not exists category text;

-- list_menu: إضافة التصنيف (يقرأه العميل من صفحة المنيو)
create or replace function public.list_menu()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', m.id::text, 'name', m.name, 'imageUrl', coalesce(m.image_url,''),
      'allergens', to_jsonb(m.allergens), 'price', m.price,
      'description', coalesce(m.description,''), 'category', coalesce(m.category,'')
    ) order by m.sort_order, m.created_at
  ), '[]'::jsonb) from public.menu_items m where m.active = true;
$$;
revoke all on function public.list_menu() from PUBLIC, anon;
grant execute on function public.list_menu() to anon, authenticated;

-- admin_list_menu: إضافة التصنيف للأدمن
create or replace function public.admin_list_menu()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb;
begin
  perform private.require_staff();
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', m.id::text, 'name', m.name, 'imageUrl', coalesce(m.image_url,''),
      'allergens', to_jsonb(m.allergens), 'price', m.price,
      'description', coalesce(m.description,''), 'category', coalesce(m.category,''),
      'active', m.active, 'sortOrder', m.sort_order
    ) order by m.sort_order, m.created_at
  ), '[]'::jsonb) into v_rows from public.menu_items m;
  return v_rows;
end $$;
revoke all on function public.admin_list_menu() from PUBLIC, anon;
grant execute on function public.admin_list_menu() to authenticated;

-- admin_upsert_menu_item: إضافة معامل التصنيف (نُسقط النسخة القديمة أولاً)
drop function if exists public.admin_upsert_menu_item(text, text, text, text[], numeric, text, boolean, integer);
create or replace function public.admin_upsert_menu_item(
  p_id text default null, p_name text default null, p_image_url text default null,
  p_allergens text[] default null, p_price numeric default null,
  p_description text default null, p_active boolean default null, p_sort integer default null,
  p_category text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_name,''));
  v_image text := nullif(btrim(coalesce(p_image_url,'')), '');
  v_allergens text[] := coalesce(p_allergens, '{}');
  v_price numeric := coalesce(p_price, 0);
  v_desc text := nullif(btrim(coalesce(p_description,'')), '');
  v_active boolean := coalesce(p_active, true);
  v_sort integer := coalesce(p_sort, 0);
  v_cat text := nullif(btrim(coalesce(p_category,'')), '');
begin
  perform private.require_staff();
  if v_name = '' then return jsonb_build_object('ok', false, 'reason', 'invalid-name'); end if;
  if v_image is not null and v_image !~ '^https?://' and v_image !~ '^\./assets/' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-image');
  end if;
  if v_price < 0 then return jsonb_build_object('ok', false, 'reason', 'invalid-price'); end if;
  if p_id is null or btrim(p_id) = '' then
    insert into public.menu_items (name, image_url, allergens, price, description, active, sort_order, category)
    values (v_name, v_image, v_allergens, v_price, v_desc, v_active, v_sort, v_cat) returning id into v_id;
  else
    begin v_id := p_id::uuid;
    exception when others then return jsonb_build_object('ok', false, 'reason', 'invalid-id'); end;
    update public.menu_items set
      name = v_name, image_url = v_image, allergens = v_allergens,
      price = v_price, description = v_desc, active = v_active, sort_order = v_sort,
      category = v_cat, updated_at = now()
    where id = v_id;
    if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id::text);
end $$;
revoke all on function public.admin_upsert_menu_item(text, text, text, text[], numeric, text, boolean, integer, text) from PUBLIC, anon;
grant execute on function public.admin_upsert_menu_item(text, text, text, text[], numeric, text, boolean, integer, text) to authenticated;

-- ---------------------------------------------------------------- 2) العروض
create table if not exists public.offers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  price numeric not null default 0,
  image_url text,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.offers enable row level security;
revoke all privileges on table public.offers from PUBLIC, anon, authenticated;

-- قراءة عامة: العروض المفعّلة فقط (يقرأها العميل)
create or replace function public.list_offers()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', o.id::text, 'name', o.name, 'description', coalesce(o.description,''),
      'price', o.price, 'imageUrl', coalesce(o.image_url,''), 'sortOrder', o.sort_order
    ) order by o.sort_order, o.created_at
  ), '[]'::jsonb) from public.offers o where o.active = true;
$$;
revoke all on function public.list_offers() from PUBLIC, anon;
grant execute on function public.list_offers() to anon, authenticated;

-- الأدمن: قائمة كل العروض
create or replace function public.admin_list_offers()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb;
begin
  perform private.require_staff();
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', o.id::text, 'name', o.name, 'description', coalesce(o.description,''),
      'price', o.price, 'imageUrl', coalesce(o.image_url,''),
      'active', o.active, 'sortOrder', o.sort_order
    ) order by o.sort_order, o.created_at
  ), '[]'::jsonb) into v_rows from public.offers o;
  return v_rows;
end $$;
revoke all on function public.admin_list_offers() from PUBLIC, anon;
grant execute on function public.admin_list_offers() to authenticated;

-- الأدمن: إضافة/تعديل عرض
create or replace function public.admin_upsert_offer(
  p_id text default null, p_name text default null, p_description text default null,
  p_price numeric default null, p_image_url text default null,
  p_active boolean default null, p_sort integer default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_name,''));
  v_desc text := nullif(btrim(coalesce(p_description,'')), '');
  v_price numeric := coalesce(p_price, 0);
  v_image text := nullif(btrim(coalesce(p_image_url,'')), '');
  v_active boolean := coalesce(p_active, true);
  v_sort integer := coalesce(p_sort, 0);
begin
  perform private.require_staff();
  if v_name = '' then return jsonb_build_object('ok', false, 'reason', 'invalid-name'); end if;
  if v_price < 0 then return jsonb_build_object('ok', false, 'reason', 'invalid-price'); end if;
  if p_id is null or btrim(p_id) = '' then
    insert into public.offers (name, description, price, image_url, active, sort_order)
    values (v_name, v_desc, v_price, v_image, v_active, v_sort) returning id into v_id;
  else
    begin v_id := p_id::uuid;
    exception when others then return jsonb_build_object('ok', false, 'reason', 'invalid-id'); end;
    update public.offers set
      name = v_name, description = v_desc, price = v_price, image_url = v_image,
      active = v_active, sort_order = v_sort, updated_at = now()
    where id = v_id;
    if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id::text);
end $$;
revoke all on function public.admin_upsert_offer(text, text, text, numeric, text, boolean, integer) from PUBLIC, anon;
grant execute on function public.admin_upsert_offer(text, text, text, numeric, text, boolean, integer) to authenticated;

-- الأدمن: تفعيل/تعطيل عرض
create or replace function public.admin_set_offer_active(p_id text, p_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform private.require_staff();
  begin v_id := p_id::uuid;
  exception when others then return jsonb_build_object('ok', false, 'reason', 'invalid-id'); end;
  update public.offers set active = coalesce(p_active, true), updated_at = now() where id = v_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.admin_set_offer_active(text, boolean) from PUBLIC, anon;
grant execute on function public.admin_set_offer_active(text, boolean) to authenticated;

-- الأدمن: حذف عرض
create or replace function public.admin_delete_offer(p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform private.require_staff();
  begin v_id := p_id::uuid;
  exception when others then return jsonb_build_object('ok', false, 'reason', 'invalid-id'); end;
  delete from public.offers where id = v_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.admin_delete_offer(text) from PUBLIC, anon;
grant execute on function public.admin_delete_offer(text) to authenticated;

-- -------------------------------------------------------------- تحقق سريع
select
  (select count(*) from public.menu_items where category is not null) as categorized_items,
  (select count(*) from public.offers) as offers_count;