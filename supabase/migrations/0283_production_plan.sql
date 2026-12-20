-- 0283: Production plan (docs/design/production-plan.md). The plant board: moulds down, working days across, one planned row per element piece.
-- Needs 0226 (contract_projects) and 0267 (element_items: the finished item a released drawing element became, with its piece count and route).
--
--   production_moulds        the plant's moulds (a hollow-core line, a tilt table, a bay, or whatever the workspace calls them): a name, a kind label, the
--                            element type codes it takes (empty = anything) and the hours it can cast in a day. erp_id holds the D365 Table/Bay id once that
--                            table is readable (it is not exposed on PCBS today), so the mapping needs no new column later.
--   production_plan_entries  ONE element piece on ONE mould on ONE day. status: planned -> released -> cast | repair (cast and repair come back from D365
--                            later). erp_state says where a release stands: 'waiting' = queued, the D365 production-order write is not wired yet;
--                            'created' = D365 made the order (erp_order_ref); 'failed' = D365 refused it (erp_error). hours, volume and steel are copied from
--                            the item when the piece is planned, so a later change of route never moves a day's load behind the planner's back.
--
-- RLS (MULTI_TENANT_GUARDRAILS.md, the contract / drawing convention): both tables carry a tenant SELECT policy and NOTHING that writes. A release is an
-- order to the factory, so every write is a service-role API route that has already checked the tenant, the caller, the drawing approval and the
-- capacity rule; a member cannot plan or release through PostgREST with their own session. src/lib/rlsPolicies.test.ts replays this file.
--
-- Idempotent; safe to run twice. Hand-applied by the owner: until it runs the module is empty and says an update is needed (42P01 / PGRST205), no crash.

do $$
begin
  if to_regclass('public.contract_projects') is null then
    raise exception 'Run 0226 (contract projects) first, then run this again.';
  end if;
  if to_regclass('public.element_items') is null then
    raise exception 'Run 0267 (element items) first, then run this again.';
  end if;
end $$;

create table if not exists production_moulds (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 80),
  kind            text not null check (char_length(kind) between 1 and 60),
  accepts         text[] not null default '{}',
  capacity_hours  numeric(5,2) not null default 8 check (capacity_hours > 0 and capacity_hours <= 48),
  erp_id          text check (erp_id is null or char_length(erp_id) <= 60),
  sort_order      int not null default 0,
  active          boolean not null default true,
  custom_data     jsonb not null default '{}'::jsonb,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists production_moulds_tenant_name_uniq on production_moulds (tenant_id, lower(name));
create index if not exists production_moulds_tenant_idx on production_moulds (tenant_id, active, sort_order);
alter table production_moulds enable row level security;
drop policy if exists "production_moulds: tenant read" on production_moulds;
create policy "production_moulds: tenant read" on production_moulds for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists production_plan_entries (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete cascade,
  project_id       uuid not null references contract_projects(id) on delete cascade,
  element_item_id  uuid not null references element_items(id) on delete cascade,
  piece_no         int not null check (piece_no >= 1),
  mould_id         uuid not null references production_moulds(id) on delete restrict,
  plan_date        date not null,
  hours            numeric(6,2) not null default 1 check (hours >= 0),
  volume_m3        numeric(10,3) check (volume_m3 is null or volume_m3 >= 0),
  steel_t          numeric(10,4) check (steel_t is null or steel_t >= 0),
  status           text not null default 'planned' check (status in ('planned', 'released', 'cast', 'repair')),
  erp_state        text check (erp_state is null or erp_state in ('waiting', 'created', 'failed')),
  erp_order_ref    text check (erp_order_ref is null or char_length(erp_order_ref) <= 60),
  erp_error        text check (erp_error is null or char_length(erp_error) <= 400),
  released_at      timestamptz,
  released_by      uuid,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
-- A piece is planned once: the same piece of the same item never sits on two days.
create unique index if not exists production_plan_piece_uniq on production_plan_entries (element_item_id, piece_no);
create index if not exists production_plan_day_idx on production_plan_entries (tenant_id, plan_date, mould_id);
create index if not exists production_plan_project_idx on production_plan_entries (tenant_id, project_id, plan_date);
create index if not exists production_plan_item_idx on production_plan_entries (tenant_id, element_item_id);
alter table production_plan_entries enable row level security;
drop policy if exists "production_plan_entries: tenant read" on production_plan_entries;
create policy "production_plan_entries: tenant read" on production_plan_entries for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

notify pgrst, 'reload schema';
