-- 0275: "Visualize production orders" (first draft). Three read-back tables beside 0270: the route operations of an open production order, its BOM
-- lines, and the resources (beds) of the plant. A read REPLACES a row by (tenant_id, connection_id, external_id). No money column on purpose.
--
-- RLS (the 0199 / 0262 / 0270 lesson): enabled with NO policy at all. Only service-role routes reach them, each after the permission check and with
-- .eq("tenant_id", tenantId). Idempotent; hand-applied by the owner. 42P01 / PGRST205 are read as "not read yet".

create table if not exists erp_production_operations (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete cascade,
  connection_id  text not null default 'dynamics365',
  external_id    text not null,
  order_ref      text not null,
  operation_no   text,
  operation_id   text,
  operation_name text,
  resource_ref   text,
  resource_group text,
  hours          numeric(12,3),
  status         text,
  as_of          timestamptz not null default now(),
  run_id         uuid,
  created_at     timestamptz not null default now(),
  unique (tenant_id, connection_id, external_id)
);
create index if not exists erp_production_operations_order_idx on erp_production_operations (tenant_id, order_ref);

create table if not exists erp_production_bom_lines (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete cascade,
  connection_id  text not null default 'dynamics365',
  external_id    text not null,
  order_ref      text not null,
  line_no        text,
  item_ref       text,
  item_name      text,
  qty            numeric(14,3),
  unit           text,
  qty_remaining  numeric(14,3),
  as_of          timestamptz not null default now(),
  run_id         uuid,
  created_at     timestamptz not null default now(),
  unique (tenant_id, connection_id, external_id)
);
create index if not exists erp_production_bom_lines_order_idx on erp_production_bom_lines (tenant_id, order_ref);

create table if not exists erp_production_resources (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete cascade,
  connection_id  text not null default 'dynamics365',
  external_id    text not null,
  resource_ref   text not null,
  name           text,
  type           text,
  resource_group text,
  as_of          timestamptz not null default now(),
  run_id         uuid,
  created_at     timestamptz not null default now(),
  unique (tenant_id, connection_id, external_id)
);

alter table erp_production_operations enable row level security;
alter table erp_production_bom_lines enable row level security;
alter table erp_production_resources enable row level security;
