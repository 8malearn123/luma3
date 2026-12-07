-- Task N4: each member arranges her own workspace dashboard — which widgets, in what
-- order, at what size and in which form (bars, donut, table, …). One row per member
-- per business; no row means the default layout for her role. The layout only says
-- what to show: every widget still reads its data through the normal, permission-
-- checked APIs, and widgets the member may not see are dropped when the layout is read.

create table dashboard_layouts (
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  layout jsonb not null check (jsonb_typeof(layout) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

select app.apply_conventions('{{APP_ROLE}}');
