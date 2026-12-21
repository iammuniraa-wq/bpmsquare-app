-- 0286: Production plan v2. Moulds instead of hours, hollow-core lines, the shape of a piece, and when the site needs it.
-- Needs 0283 (production_moulds, production_plan_entries).
--
--   production_moulds        + board: 'precast' (one casting per mould per day, casts_per_day) or 'hollow_core' (a line filled by length: length_m).
--                            + table_no / slot: mould B of casting table 14 is table_no 14, slot 'B'. bay: the bay a hollow-core line stands in.
--                            + down_from / down_to / down_note: the mould is out of use; nothing new is placed on those days. No end = until switched back.
--   production_plan_entries  + slot_no: which casting of the day it is on a precast mould (1..casts_per_day), unique, so two planners never fill the
--                            same place. + length_m, thickness_mm, strands: what a hollow-core line checks, copied when the piece is planned.
--                            + cast_at / cast_by, source ('user' | 'suggested' | 'excel').
--   production_item_details  the planning side of a finished item (one row per element item): its size, openings, strand pattern, side of the building
--                            and the group a planner put it in. `sources` says per field who gave it: 'drawing', 'ai' or 'user'. A drawing's
--                            released elements stay locked; what the planner corrects lives here, never on the drawing.
--   production_site_needs    the day the site needs one side of one building.
--
-- RLS: tenant SELECT policy, no write policy, as 0283: every write is a service-role route behind the module gate.
-- Idempotent. Hand-applied by the owner. Until it runs the page says a database update is needed.

do $$
begin
  if to_regclass('public.production_plan_entries') is null then
    raise exception 'Run 0283 (production plan) first, then run this again.';
  end if;
end $$;

alter table production_moulds add column if not exists board         text not null default 'precast';
alter table production_moulds add column if not exists table_no      int;
alter table production_moulds add column if not exists slot          text;
alter table production_moulds add column if not exists bay           text;
alter table production_moulds add column if not exists casts_per_day int not null default 1;
alter table production_moulds add column if not exists length_m      numeric(7,2);
alter table production_moulds add column if not exists down_from     date;
alter table production_moulds add column if not exists down_to       date;
alter table production_moulds add column if not exists down_note     text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'production_moulds_board_chk') then
    alter table production_moulds add constraint production_moulds_board_chk check (board in ('precast', 'hollow_core'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'production_moulds_shape_chk') then
    alter table production_moulds add constraint production_moulds_shape_chk check (
      casts_per_day between 1 and 20
      and (table_no is null or table_no between 1 and 9999)
      and (slot is null or char_length(slot) between 1 and 4)
      and (bay is null or char_length(bay) between 1 and 40)
      and (length_m is null or (length_m > 0 and length_m <= 1000))
      and (down_note is null or char_length(down_note) <= 200)
      and (down_to is null or down_from is null or down_to >= down_from));
  end if;
end $$;

alter table production_plan_entries add column if not exists slot_no      int;
alter table production_plan_entries add column if not exists length_m     numeric(8,3);
alter table production_plan_entries add column if not exists thickness_mm int;
alter table production_plan_entries add column if not exists strands      int;
alter table production_plan_entries add column if not exists cast_at      timestamptz;
alter table production_plan_entries add column if not exists cast_by      uuid;
alter table production_plan_entries add column if not exists source       text not null default 'user';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'production_plan_entries_v2_chk') then
    alter table production_plan_entries add constraint production_plan_entries_v2_chk check (
      (slot_no is null or slot_no between 1 and 20)
      and (length_m is null or length_m >= 0)
      and (thickness_mm is null or thickness_mm > 0)
      and (strands is null or strands between 0 and 60)
      and source in ('user', 'suggested', 'excel'));
  end if;
end $$;
create unique index if not exists production_plan_slot_uniq on production_plan_entries (mould_id, plan_date, slot_no) where slot_no is not null;

create table if not exists production_item_details (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete cascade,
  element_item_id  uuid not null unique references element_items(id) on delete cascade,
  board            text check (board is null or board in ('precast', 'hollow_core')),
  width_mm         int check (width_mm is null or width_mm between 1 and 200000),
  height_mm        int check (height_mm is null or height_mm between 1 and 200000),
  thickness_mm     int check (thickness_mm is null or thickness_mm between 1 and 5000),
  openings         jsonb,
  strands          int check (strands is null or strands between 0 and 60),
  side             text check (side is null or char_length(side) between 1 and 60),
  group_key        text check (group_key is null or char_length(group_key) <= 80),
  sources          jsonb not null default '{}'::jsonb,
  updated_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists production_item_details_tenant_idx on production_item_details (tenant_id);
alter table production_item_details enable row level security;
drop policy if exists "production_item_details: tenant read" on production_item_details;
create policy "production_item_details: tenant read" on production_item_details for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists production_site_needs (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  project_id  uuid not null references contract_projects(id) on delete cascade,
  building    text not null default '' check (char_length(building) <= 120),
  side        text not null default '' check (char_length(side) <= 60),
  need_by     date not null,
  updated_by  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists production_site_needs_uniq on production_site_needs (project_id, building, side);
create index if not exists production_site_needs_tenant_idx on production_site_needs (tenant_id, need_by);
alter table production_site_needs enable row level security;
drop policy if exists "production_site_needs: tenant read" on production_site_needs;
create policy "production_site_needs: tenant read" on production_site_needs for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

notify pgrst, 'reload schema';
