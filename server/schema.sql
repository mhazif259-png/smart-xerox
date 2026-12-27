-- Smart Xerox database schema (PostgreSQL).
-- Run this once on a new database: psql "$DATABASE_URL" -f server/schema.sql

create table if not exists shops (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  token_hash text not null,
  name text not null,
  owner text not null default '',
  phone text not null default '',
  address text not null default '',
  city text not null default '',
  pin text not null default '',
  price jsonb not null default '{}'::jsonb,
  services jsonb not null default '[]'::jsonb,
  printers jsonb not null default '[]'::jsonb,
  upi jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id) on delete cascade,
  code text not null,
  token_hash text not null,
  service text not null,
  options jsonb not null default '{}'::jsonb,
  amount numeric(10,2) not null default 0,
  pay text not null default 'Cash',
  payment_status text not null default 'Pending',
  txn_ref text not null default '',
  status text not null default 'New',
  note text not null default '',
  customer_name text not null default '',
  customer_phone text not null default '',
  files jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists orders_shop_code on orders (shop_id, code);
create index if not exists orders_shop_created on orders (shop_id, created_at desc);
create index if not exists orders_shop_status on orders (shop_id, status);

create table if not exists order_files (
  order_id uuid not null references orders(id) on delete cascade,
  idx int not null,
  name text not null,
  mime text not null,
  size int not null,
  data bytea not null,
  primary key (order_id, idx)
);
