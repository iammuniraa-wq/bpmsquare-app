-- 0296_logistics_masters.sql -- Logistics L1 (docs/design/logistics.md section 3.1 and 3.2).
-- Item stock columns, alternative units, warehouses, bins, carriers, reasons, document types.
-- Every table here is read-only for members under RLS: writes go through API routes with the service role.
-- Safe to run more than once. The app works without it (the logistics screens say a database update is needed).

alter table products add column if not exists stock_managed boolean not null default false;
alter table products add column if not exists barcode text;
alter table products add column if not exists track_batch boolean not null default false;
alter table products add column if not exists track_serial boolean not null default false;
alter table products add column if not exists track_expiry boolean not null default false;
alter table products add column if not exists shelf_life_days int;
alter table products add column if not exists inspect_on_receipt boolean not null default false;
alter table products add column if not exists weight_kg numeric(12,4);
alter table products add column if not exists volume_m3 numeric(12,6);
alter table products add column if not exists reorder_level numeric(16,4);
alter table products drop constraint if exists products_expiry_needs_batch;
alter table products add constraint products_expiry_needs_batch check (not track_expiry or track_batch);
create unique index if not exists products_tenant_id_id on products (tenant_id, id);
create unique index if not exists products_tenant_barcode on products (tenant_id, barcode) where barcode is not null;

create table if not exists warehouses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  code text not null check (code ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  name text not null,
  address text,
  city text,
  country text,
  bins_enabled boolean not null default false,
  allow_negative boolean not null default false,
  receiving_bin_id uuid,
  is_default boolean not null default false,
  origin text not null default 'bpmsquare' check (origin in ('bpmsquare','erp')),
  status text not null default 'active' check (status in ('active','inactive')),
  custom_data jsonb,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code)
);
create unique index if not exists warehouses_one_default on warehouses (tenant_id) where is_default;
alter table warehouses enable row level security;
drop policy if exists "warehouses: tenant read" on warehouses;
create policy "warehouses: tenant read" on warehouses for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

alter table products add column if not exists default_warehouse_id uuid references warehouses(id) on delete set null;

create table if not exists warehouse_bins (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  warehouse_id uuid not null,
  code text not null,
  zone text,
  kind text not null default 'storage' check (kind in ('storage','receiving','packing','quality','damaged')),
  pick_sequence int not null default 0,
  is_blocked boolean not null default false,
  status text not null default 'active' check (status in ('active','inactive')),
  unique (tenant_id, id),
  unique (tenant_id, warehouse_id, code),
  foreign key (tenant_id, warehouse_id) references warehouses (tenant_id, id) on delete cascade
);
alter table warehouse_bins enable row level security;
drop policy if exists "warehouse_bins: tenant read" on warehouse_bins;
create policy "warehouse_bins: tenant read" on warehouse_bins for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists product_uoms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  product_id uuid not null,
  uom text not null,
  factor numeric(18,6) not null check (factor > 0),
  barcode text,
  for_purchase boolean not null default false,
  for_sales boolean not null default false,
  weight_kg numeric(12,4),
  unique (tenant_id, product_id, uom),
  foreign key (tenant_id, product_id) references products (tenant_id, id) on delete cascade
);
create unique index if not exists product_uoms_tenant_barcode on product_uoms (tenant_id, barcode) where barcode is not null;
alter table product_uoms enable row level security;
drop policy if exists "product_uoms: tenant read" on product_uoms;
create policy "product_uoms: tenant read" on product_uoms for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

alter table inventory_items add column if not exists product_id uuid references products(id) on delete set null;
create unique index if not exists inventory_items_tenant_product on inventory_items (tenant_id, product_id) where product_id is not null;

create table if not exists carriers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  name text not null,
  code text,
  tracking_url text,
  phone text,
  status text not null default 'active' check (status in ('active','inactive')),
  unique (tenant_id, name)
);
alter table carriers enable row level security;
drop policy if exists "carriers: tenant read" on carriers;
create policy "carriers: tenant read" on carriers for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists logistics_reasons (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('scrap','count_difference','return_customer','return_supplier','short_pick','adjustment')),
  label text not null,
  active boolean not null default true,
  sort_order int not null default 0,
  unique (tenant_id, kind, label)
);
alter table logistics_reasons enable row level security;
drop policy if exists "logistics_reasons: tenant read" on logistics_reasons;
create policy "logistics_reasons: tenant read" on logistics_reasons for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists logistics_document_types (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  object text not null check (object in ('delivery','receipt')),
  kind text not null check (kind in ('standard','no_order','supplier_return','purchase','customer_return','other')),
  name text not null,
  prefix text not null check (prefix ~ '^[A-Z][A-Z0-9]{1,9}$'),
  template jsonb not null default '{}'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  required_fields jsonb not null default '[]'::jsonb,
  is_default boolean not null default false,
  active boolean not null default true,
  sort_order int not null default 0,
  updated_at timestamptz not null default now(),
  unique (tenant_id, object, name)
);
create unique index if not exists logistics_document_types_one_default on logistics_document_types (tenant_id, object, kind) where is_default;
alter table logistics_document_types enable row level security;
drop policy if exists "logistics_document_types: tenant read" on logistics_document_types;
create policy "logistics_document_types: tenant read" on logistics_document_types for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
