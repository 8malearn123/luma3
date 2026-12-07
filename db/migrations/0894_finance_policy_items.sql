-- Task N2: sub-items inside a financial-policy category («بنود داخلية»).
-- The owner splits a spending category into her own sub-items, each a share of the
-- PARENT category (e.g. direct costs = 20% of revenue → tools 30% + materials 70%).
-- A sub-item's actual = the expenses assigned to it + (optionally) one automatic
-- source the ledger already knows (materials consumed, payroll, commissions,
-- product costs, space-rental expense). Shares of one category never add up to
-- more than 100% (checked by the service under a lock on the policy row).

create table finance_policy_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  category text not null check (category in ('salaries', 'direct_costs', 'operating', 'products')),
  name_ar text check (char_length(name_ar) between 1 and 80),
  name_en text check (char_length(name_en) between 1 and 80),
  share_bp int not null check (share_bp between 0 and 10000),
  auto_source text check (auto_source in ('payroll', 'commissions', 'materials', 'product_costs', 'hosting_expense')),
  sort int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  check (name_ar is not null or name_en is not null),
  -- Each automatic source belongs to the category that holds it in the report.
  check (auto_source is null
    or (category = 'salaries' and auto_source in ('payroll', 'commissions'))
    or (category = 'direct_costs' and auto_source = 'materials')
    or (category = 'operating' and auto_source = 'hosting_expense')
    or (category = 'products' and auto_source = 'product_costs'))
);
create index finance_policy_items_tenant_idx on finance_policy_items (tenant_id, category, sort) where archived_at is null;
-- A ledger source feeds at most one live sub-item (never counted twice).
create unique index finance_policy_items_source_uniq on finance_policy_items (tenant_id, auto_source) where auto_source is not null and archived_at is null;

-- An expense may be assigned to one sub-item of the category that holds it.
alter table expenses add column policy_item_id uuid;
alter table expenses add constraint expenses_policy_item_fk foreign key (tenant_id, policy_item_id) references finance_policy_items (tenant_id, id);
create index expenses_policy_item_idx on expenses (tenant_id, policy_item_id) where policy_item_id is not null;

select app.apply_conventions('{{APP_ROLE}}');
