-- Task M4: an interactive daily work grid («جدول العمل اليومي»).
-- For one branch and one date the owner starts from an EMPTY grid spanning the
-- business's opening→closing hours, chooses how to split it — by shifts she
-- defines, or by fixed hourly slots — then drags people into the grid and the
-- tasks they do onto their cells. Publishing notifies everyone assigned.
-- It is a work plan: it never changes bookable availability (working hours,
-- leave and bookings stay authoritative and are shown in the grid as context).

create table roster_tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name_ar text check (char_length(name_ar) between 1 and 60),
  name_en text check (char_length(name_en) between 1 and 60),
  tone text not null default 'neutral' check (tone in ('neutral', 'info', 'ok', 'warn', 'brand', 'danger')),
  sort int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  check (coalesce(name_ar, name_en) is not null)
);

create table day_rosters (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  branch_id uuid not null,
  on_date date not null,
  mode text not null check (mode in ('shifts', 'hours')),
  opens_at time not null,
  closes_at time not null,
  slot_min int check (slot_min in (30, 60, 90, 120, 180, 240)),
  status text not null default 'draft' check (status in ('draft', 'published')),
  version int not null default 1,
  notes text check (char_length(notes) <= 1000),
  published_at timestamptz,
  created_by uuid references users(id),
  updated_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, branch_id, on_date),
  check (closes_at > opens_at),
  check ((mode = 'hours') = (slot_min is not null)),
  foreign key (tenant_id, branch_id) references branches(tenant_id, id)
);

-- Shift-mode columns (defined by the owner for that day).
create table roster_shifts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  roster_id uuid not null,
  label text not null check (char_length(label) between 1 and 40),
  start_time time not null,
  end_time time not null,
  sort int not null default 0,
  unique (tenant_id, id),
  check (end_time > start_time),
  foreign key (tenant_id, roster_id) references day_rosters(tenant_id, id) on delete cascade
);
create index roster_shifts_roster_idx on roster_shifts (tenant_id, roster_id);

-- People placed in the grid (a row each), even before they have a task.
create table roster_people (
  tenant_id uuid not null,
  roster_id uuid not null,
  staff_id uuid not null,
  sort int not null default 0,
  primary key (tenant_id, roster_id, staff_id),
  foreign key (tenant_id, roster_id) references day_rosters(tenant_id, id) on delete cascade,
  foreign key (tenant_id, staff_id) references staff_profiles(tenant_id, id)
);

-- One cell = one person × one column (a shift, or an hourly slot), optionally with a task.
create table roster_cells (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  roster_id uuid not null,
  staff_id uuid not null,
  shift_id uuid,
  start_time time not null,
  end_time time not null,
  task_id uuid,
  note text check (char_length(note) <= 200),
  check (end_time > start_time),
  unique (tenant_id, roster_id, staff_id, start_time, end_time),
  foreign key (tenant_id, roster_id, staff_id) references roster_people(tenant_id, roster_id, staff_id) on delete cascade,
  foreign key (tenant_id, shift_id) references roster_shifts(tenant_id, id) on delete cascade,
  foreign key (tenant_id, task_id) references roster_tasks(tenant_id, id)
);
create index roster_cells_roster_idx on roster_cells (tenant_id, roster_id);
create index roster_cells_staff_idx on roster_cells (tenant_id, staff_id);

select app.apply_conventions('{{APP_ROLE}}');
