create table shops (id uuid primary key default gen_random_uuid(), name text not null);
create table orders (id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id), status text not null default 'New',
  amount numeric(10,2) not null, created_at timestamptz not null default now());
create index orders_shop_created on orders (shop_id, created_at desc);
create index orders_shop_status on orders (shop_id, status);
-- Row level security. The app must connect as a non-owner role and run,
-- inside each transaction: select set_config('app.shop_id', '<id>', true);
alter table shops enable row level security;
alter table orders enable row level security;
create policy own_shop on shops using (id = nullif(current_setting('app.shop_id', true), '')::uuid);
create policy own_orders on orders using (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid);
-- Audit trail: the app role may only add and read.
create table audit_log (id bigserial primary key, shop_id uuid not null references shops(id),
  action text not null, at timestamptz not null default now());
alter table audit_log enable row level security;
create policy own_audit on audit_log using (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid);
-- after creating the role: revoke update, delete, truncate on audit_log from app_role;
