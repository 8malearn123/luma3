-- Task M2: experts book a space for a whole day, week or month («يوم / أسبوع / شهر»).
--
-- The host sets a separate price per period (owner decision 2026-12-07: "سعر منفصل لكل مدة");
-- a period is offered only when its price is set. A long booking covers every
-- offered window (listing windows ∩ branch hours) of each local day in the period:
--   day   = the start date
--   week  = 7 consecutive days from the start date
--   month = from the start date to the same date next month (exclusive)
-- The chair (and the expert) is reserved one allocation per offered window, so
-- nights and closed days stay free and the existing exclusion constraints still
-- decide every conflict. D7 (no recurring bookings) holds: it is one booking.

alter table workspace_listings
  add column day_price_minor bigint check (day_price_minor is null or day_price_minor > 0),
  add column week_price_minor bigint check (week_price_minor is null or week_price_minor > 0),
  add column month_price_minor bigint check (month_price_minor is null or month_price_minor > 0);

alter table workspace_bookings
  add column period_unit text check (period_unit in ('day', 'week', 'month')),
  add column period_start date,
  add column period_end date,
  add check ((period_unit is null) = (period_start is null) and (period_unit is null) = (period_end is null)),
  add check (period_end is null or period_end >= period_start);

-- The directory gains the long-period prices (return type changes: drop and recreate).
drop function if exists app.workspace_directory(text, text, uuid);
create function app.workspace_directory(p_city text, p_space_type text, p_listing uuid)
returns table (
  id uuid, host_tenant_id uuid, host_name text, host_slug text, branch_id uuid, branch_name text, city text, address text,
  latitude numeric, longitude numeric, timezone text, code text, title_ar text, title_en text, space_type text,
  description_ar text, description_en text, photo_asset_ids uuid[], specialties text[], price_model text, price_minor bigint,
  period_min int, currency char(3), min_duration_min int, max_duration_min int, setup_buffer_min int, cleanup_buffer_min int,
  booking_mode text, addons_discount_bp int, own_materials_policy_ar text, own_materials_policy_en text,
  cancellation_terms jsonb, late_terms jsonb, usage_rules_ar text, usage_rules_en text, terms_version int,
  windows jsonb, addons jsonb, included_equipment jsonb, rating_avg numeric, rating_count int, tax jsonb,
  long_prices jsonb
)
language sql stable security definer set search_path = public as $$
  select l.id, l.tenant_id, t.name, t.slug::text, b.id, b.name, coalesce(b.city, t.city), b.address, b.latitude, b.longitude, b.timezone,
         l.code, l.title_ar, l.title_en, l.space_type, l.description_ar, l.description_en, l.photo_asset_ids, l.specialties,
         l.price_model, l.price_minor, l.period_min, l.currency, l.min_duration_min, l.max_duration_min, l.setup_buffer_min, l.cleanup_buffer_min,
         l.booking_mode, l.addons_discount_bp, l.own_materials_policy_ar, l.own_materials_policy_en, l.cancellation_terms, l.late_terms,
         l.usage_rules_ar, l.usage_rules_en, l.terms_version,
         coalesce((select jsonb_agg(jsonb_build_object('weekday', w.weekday, 'start', to_char(w.start_time, 'HH24:MI'), 'end', to_char(w.end_time, 'HH24:MI')) order by w.weekday, w.start_time)
                   from workspace_listing_windows w where w.listing_id = l.id and w.tenant_id = l.tenant_id), '[]'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object(
                     'id', a.id, 'kind', a.kind,
                     'name_ar', coalesce(a.name_ar, case when a.kind = 'product' then nullif(concat_ws(' · ', p.name_ar, v.name_ar), '') end),
                     'name_en', coalesce(a.name_en, case when a.kind = 'product' then nullif(concat_ws(' · ', p.name_en, v.name_en), '') end),
                     'unit_price_minor', case when a.kind = 'product' then v.price_minor else a.rental_price_minor end,
                     'rental_unit', a.rental_unit, 'max_quantity', a.max_quantity) order by a.sort, a.created_at)
                   from workspace_listing_addons a
                   left join product_variants v on v.id = a.product_variant_id and v.tenant_id = a.tenant_id
                   left join products p on p.id = v.product_id and p.tenant_id = v.tenant_id
                   where a.listing_id = l.id and a.tenant_id = l.tenant_id and a.is_active
                     and (a.kind = 'equipment' or (v.is_active and p.status = 'active'))), '[]'::jsonb),
         coalesce((select jsonb_agg(r.name order by r.name) from resources r where r.tenant_id = l.tenant_id and r.id = any(l.included_resource_ids)), '[]'::jsonb),
         (select round(avg(rv.rating)::numeric, 2) from workspace_reviews rv where rv.listing_id = l.id),
         (select count(*)::int from workspace_reviews rv where rv.listing_id = l.id),
         (select jsonb_build_object('rate_bp', s.tax_rate_bp, 'prices_include_tax', s.prices_include_tax, 'label', s.tax_label, 'vat_registered', coalesce(nullif(trim(s.tax_number), ''), null) is not null)
            from tenant_settings s where s.tenant_id = l.tenant_id),
         jsonb_build_object('day', l.day_price_minor, 'week', l.week_price_minor, 'month', l.month_price_minor)
  from workspace_listings l
  join tenants t on t.id = l.tenant_id
  join branches b on b.id = l.branch_id and b.tenant_id = l.tenant_id
  where l.status = 'published' and t.status = 'active' and b.status = 'active'
    and exists (select 1 from payment_accounts pa where pa.tenant_id = l.tenant_id and pa.status = 'active')
    and (p_listing is null or l.id = p_listing)
    and (p_city is null or coalesce(b.city, t.city) ilike p_city)
    and (p_space_type is null or l.space_type = p_space_type)
  order by l.created_at
  limit 200
$$;

select app.apply_conventions('{{APP_ROLE}}');
