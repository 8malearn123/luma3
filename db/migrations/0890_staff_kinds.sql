-- Task M3: «إدارة الأخصائيات» vs «إدارة الموظفين».
-- A staff profile is one of:
--   specialist  — beauty specialist: performs services, bookable, may be public;
--   assistant   — helps specialists: may be linked to services, may be public;
--   employee    — any other staff of the business (IT, reception, cleaning,
--                 maintenance, administration, security, ...): a full staff
--                 record (schedule, attendance, payroll, HR file, login) but
--                 never bookable and never shown on the storefront.
-- Existing rows stay specialists (no data is changed).

alter table staff_profiles
  add column staff_kind text not null default 'specialist'
    check (staff_kind in ('specialist', 'assistant', 'employee')),
  add column department text
    check (department in ('reception', 'it', 'cleaning', 'maintenance', 'administration', 'security', 'accounting', 'other')),
  add column job_phone text check (job_phone ~ '^\+?[0-9 ()-]{6,20}$'),
  add column job_email text check (char_length(job_email) <= 254 and job_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column hire_date date,
  add column employment_type text check (employment_type in ('full_time', 'part_time', 'contract', 'temporary')),
  -- An employee is never public, and always has a department.
  add constraint staff_employee_private check (staff_kind <> 'employee' or not is_public),
  add constraint staff_employee_department check (staff_kind <> 'employee' or department is not null);

create index staff_profiles_kind_idx on staff_profiles (tenant_id, staff_kind) where archived_at is null;

-- Backstop: an employee can never be linked to a service (so the booking engine,
-- the storefront and "any available" never offer them).
create or replace function app.service_staff_not_employee() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from staff_profiles s where s.tenant_id = new.tenant_id and s.id = new.staff_id and s.staff_kind = 'employee') then
    raise exception 'Employees cannot perform services'
      using errcode = 'check_violation', constraint = 'service_staff_not_employee';
  end if;
  return new;
end $$;

drop trigger if exists service_staff_not_employee on service_staff;
create trigger service_staff_not_employee before insert or update on service_staff
  for each row execute function app.service_staff_not_employee();

create or replace function app.staff_employee_no_services() returns trigger
language plpgsql as $$
begin
  if new.staff_kind = 'employee' and old.staff_kind <> 'employee'
     and exists (select 1 from service_staff ss where ss.tenant_id = new.tenant_id and ss.staff_id = new.id) then
    raise exception 'Remove this person''s services before making them an employee'
      using errcode = 'check_violation', constraint = 'service_staff_not_employee';
  end if;
  return new;
end $$;

drop trigger if exists staff_employee_no_services on staff_profiles;
create trigger staff_employee_no_services before update of staff_kind on staff_profiles
  for each row execute function app.staff_employee_no_services();

select app.apply_conventions('{{APP_ROLE}}');
