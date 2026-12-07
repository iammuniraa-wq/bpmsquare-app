-- 0270: the D365 read-back (docs/design/pcbs-d365-insights-2026-12-07.md). A scheduled and on-demand read of Finance & Operations production orders
-- and project item requirements into two small typed tables, so the home dashboard blocks and Talk to data never call the ERP.
--
-- 1. erp_production_orders / erp_item_requirements: what the last read-back found. A read REPLACES a row by (tenant_id, connection_id, external_id).
--    No money column on purpose: costs and prices stay with project finance.
-- 2. project_erp_state: its kind check gains 'production' and 'requirements' (the last good read per project and kind).
-- 3. project_kpi_snapshots: nullable production counts, written once a day after a good read (the trend).
--
-- RLS (the 0199 / 0262 lesson): both new tables are enabled with NO policy at all. Only service-role routes reach them, each after the permission
-- check and with .eq("tenant_id", tenantId). A member can never read or write them through PostgREST.
--
-- Idempotent; safe to run twice. Hand-applied by the owner on both databases. 42P01 / PGRST205 are read as "not connected".

create table if not exists erp_production_orders (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete cascade,
  connection_id  text not null default 'dynamics365',
  external_id    text not null,
  order_ref      text not null,
  project_ref    text,
  project_id     uuid references contract_projects(id) on delete set null,
  item_ref       text,
  item_name      text,
  status         text,
  qty            numeric(14,3),
  qty_remaining  numeric(14,3),
  due_date       date,
  started_at     date,
  as_of          timestamptz not null default now(),
  run_id         uuid,
  created_at     timestamptz not null default now(),
  unique (tenant_id, connection_id, external_id)
);
create index if not exists erp_production_orders_project_idx on erp_production_orders (tenant_id, project_id);
create index if not exists erp_production_orders_status_idx on erp_production_orders (tenant_id, status);
create index if not exists erp_production_orders_due_idx on erp_production_orders (tenant_id, due_date);

create table if not exists erp_item_requirements (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references tenants(id) on delete cascade,
  connection_id        text not null default 'dynamics365',
  external_id          text not null,
  project_ref          text,
  project_id           uuid references contract_projects(id) on delete set null,
  customer_ref         text,
  customer_name        text,
  item_ref             text,
  line_ref             text,
  qty                  numeric(14,3),
  requested_date       date,
  shipping_date        date,
  status               text,
  production_order_ref text,
  as_of                timestamptz not null default now(),
  run_id               uuid,
  created_at           timestamptz not null default now(),
  unique (tenant_id, connection_id, external_id)
);
create index if not exists erp_item_requirements_project_idx on erp_item_requirements (tenant_id, project_id);
create index if not exists erp_item_requirements_date_idx on erp_item_requirements (tenant_id, requested_date);

alter table erp_production_orders enable row level security;
alter table erp_item_requirements enable row level security;

-- project_erp_state: the two new kinds (the inline check of 0262 carries its default name).
alter table project_erp_state drop constraint if exists project_erp_state_kind_check;
alter table project_erp_state add constraint project_erp_state_kind_check
  check (kind in ('cost_actual', 'cost_committed', 'billed', 'received', 'delivered', 'planned_delivery', 'production', 'requirements'));

-- project_kpi_snapshots: the production counts of the day. Null = not read that day.
alter table project_kpi_snapshots add column if not exists orders_open int;
alter table project_kpi_snapshots add column if not exists orders_late int;
alter table project_kpi_snapshots add column if not exists orders_ended int;
alter table project_kpi_snapshots add column if not exists requirements_total int;
