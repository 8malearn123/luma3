-- Task M6: financial policies. The owner sets the share of REVENUE each spending
-- category may take (and the profit share she aims for); the finance page compares
-- the actual figures of a period with these targets and lists the problems.
-- Percentages are stored in basis points (1% = 100 bp). They are the owner's own
-- targets: LUMA never suggests or approves them.

create table finance_policies (
  tenant_id uuid primary key references tenants(id),
  salaries_bp int check (salaries_bp between 0 and 10000),
  direct_costs_bp int check (direct_costs_bp between 0 and 10000),
  operating_bp int check (operating_bp between 0 and 10000),
  products_bp int check (products_bp between 0 and 10000),
  profit_bp int check (profit_bp between 0 and 10000),
  -- A category is flagged only when it is over its target by more than this margin.
  tolerance_bp int not null default 200 check (tolerance_bp between 0 and 2000),
  updated_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

select app.apply_conventions('{{APP_ROLE}}');
