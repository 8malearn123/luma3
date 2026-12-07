-- Task M5: seat consumables («مستهلكات المقاعد»).
-- For a seat (a chair / station / room — a `resources` row) and a time window the
-- business records WHAT is used there and by WHOM:
--   device  — a device unit (hair dryer, washing unit, steamer: also a `resources`
--             row) assigned to that seat for the window. A unit can never be in two
--             places at once (exclusion below), nor while it is rented out with a
--             space booking (booking_allocations — checked both ways);
--   product — stock issued from the warehouse to the seat: a `consumption` movement
--             (weighted-average cost frozen on the movement) through a manual
--             material_consumptions row that carries the seat (resource_id).
-- Cancelling releases the device, or returns the product to stock at the same cost.

-- What a resource type is: a place people work at, a device, or anything else.
alter table resource_types
  add column role text not null default 'other' check (role in ('seat', 'device', 'other'));
update resource_types set role = 'seat'
 where coalesce(name_en, '') ~* '(chair|seat|station|bed|room)' or coalesce(name_ar, '') ~ '(كرسي|مقعد|محطة|سرير|غرفة)';
update resource_types set role = 'device'
 where role = 'other' and (coalesce(name_en, '') ~* '(device|dryer|steamer|wash|machine|lamp)' or coalesce(name_ar, '') ~ '(جهاز|سشوار|مجفف|بخار|مغسلة|غسيل)');

create table seat_usages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  branch_id uuid not null,
  seat_id uuid not null,
  kind text not null check (kind in ('device', 'product')),
  on_date date not null,
  during tstzrange not null check (not isempty(during)),
  staff_id uuid,
  device_resource_id uuid,
  inventory_item_id uuid,
  quantity numeric(14, 3) check (quantity > 0),
  unit text,
  unit_cost_minor numeric(18, 4),
  total_cost_minor bigint,
  consumption_id uuid,
  movement_id uuid,
  status text not null default 'active' check (status in ('active', 'cancelled')),
  note text check (char_length(note) <= 300),
  created_by uuid references users(id),
  cancelled_at timestamptz,
  cancelled_by uuid references users(id),
  cancel_reason text check (char_length(cancel_reason) <= 300),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  check ((kind = 'device') = (device_resource_id is not null)),
  check ((kind = 'product') = (inventory_item_id is not null and quantity is not null)),
  check (status = 'active' or cancelled_at is not null),
  foreign key (tenant_id, branch_id) references branches(tenant_id, id),
  foreign key (tenant_id, seat_id) references resources(tenant_id, id),
  foreign key (tenant_id, device_resource_id) references resources(tenant_id, id),
  foreign key (tenant_id, staff_id) references staff_profiles(tenant_id, id),
  constraint seat_usages_device_no_overlap exclude using gist (tenant_id with =, device_resource_id with =, during with &&)
    where (kind = 'device' and status = 'active')
);
create index seat_usages_day_idx on seat_usages (tenant_id, branch_id, on_date);
create index seat_usages_seat_idx on seat_usages (tenant_id, seat_id, on_date);

-- A device assigned to a seat is not available to a space booking at that time (and the
-- seat-usage service checks booking_allocations the other way, under the same lock).
create or replace function app.device_seat_guard() returns trigger
language plpgsql as $$
begin
  if new.resource_id is null or new.state not in ('held', 'confirmed') or (new.state = 'held' and new.expires_at <= now()) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('device:' || new.resource_id::text, 0));
  if exists (select 1 from seat_usages u where u.tenant_id = new.tenant_id and u.device_resource_id = new.resource_id
              and u.kind = 'device' and u.status = 'active' and u.during && new.during) then
    raise exception 'This device is assigned to a seat at that time'
      using errcode = 'exclusion_violation', constraint = 'seat_usages_device_no_overlap';
  end if;
  return new;
end $$;

drop trigger if exists booking_allocations_device_seat on booking_allocations;
create trigger booking_allocations_device_seat before insert or update of resource_id, during, state on booking_allocations
  for each row execute function app.device_seat_guard();

select app.apply_conventions('{{APP_ROLE}}');
