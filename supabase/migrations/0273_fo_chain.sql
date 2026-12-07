-- 0273: the drawing -> Dynamics 365 chain (approval read-back, lock after final, project item requirements).
--
-- 1. drawing_fo_state: what the last read-back of D365 found for ONE drawing revision's item: the BOM and route numbers, whether each is approved
--    and active in D365 and by whom, how many item requirements were sent, and when the revision locked ("final in D365": the BOM is active and
--    the item requirement is sent). One row per revision. Written only by the service-role routes.
-- 2. project_item_requirements: the demand for a made item on a contract project (item, quantity, plan date, unit) with the Table and Bay a person
--    types in BPMSquare. Table and Bay are sent to D365 only when the connection names the fields for them. status: draft -> sent / failed.
--
-- RLS (the 0199 / 0270 lesson): both tables are enabled with NO policy at all. A member can never read or write them through PostgREST; every
-- access is a service-role route that has checked the tenant and the caller and names the tenant in the query. The screens say a database update
-- is needed while this is pending (42P01 / 42703 / PGRST205 read as "not there yet") and nothing crashes.
--
-- Idempotent; safe to run twice. Hand-applied by the owner on both databases.

create table if not exists drawing_fo_state (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete cascade,
  drawing_id        uuid not null,
  revision_id       uuid not null,
  item_number       text,
  bom_id            text,
  bom_approved      boolean,
  bom_active        boolean,
  bom_approved_by   text,
  route_id          text,
  route_approved    boolean,
  route_active      boolean,
  route_approved_by text,
  req_sent          integer not null default 0,
  locked_at         timestamptz,
  checked_at        timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  unique (tenant_id, revision_id)
);
create index if not exists drawing_fo_state_drawing_idx on drawing_fo_state (tenant_id, drawing_id);
alter table drawing_fo_state enable row level security;

create table if not exists project_item_requirements (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  project_id    uuid not null references contract_projects(id) on delete cascade,
  product_id    uuid references products(id) on delete set null,
  drawing_id    uuid,
  revision_id   uuid,
  sku           text not null,
  qty           numeric(14,3) not null check (qty > 0),
  unit          text,
  plan_date     date,
  table_ref     text,
  bay_ref       text,
  status        text not null default 'draft' check (status in ('draft', 'sent', 'failed')),
  fo_key        text,
  fo_state      text,
  fo_state_at   timestamptz,
  message       text,
  sent_at       timestamptz,
  sent_by       uuid,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists project_item_requirements_line_uq on project_item_requirements (tenant_id, project_id, sku, coalesce(table_ref, ''), coalesce(bay_ref, ''));
create index if not exists project_item_requirements_project_idx on project_item_requirements (tenant_id, project_id);
create index if not exists project_item_requirements_sku_idx on project_item_requirements (tenant_id, sku);
alter table project_item_requirements enable row level security;
