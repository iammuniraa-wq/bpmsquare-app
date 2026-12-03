-- run-bundle-59-technical-bid-2026-12-03.sql
-- Paste into the Supabase SQL editor of each database (KAMCO first, then dev and production when the code reaches them). Safe to run twice. No seed.
-- Run AFTER 0220 (tender deals).
-- = migration 0264: the technical bid. Six tables (tender SELECT policy only, NO write policy) and the private bucket tender-bid-files.
-- The app works before and after: until this has run a tender behaves as before and the new tabs say "needs a database update
--   (migration 0264)". Nothing shows at all until the technical_bid module is switched on for a workspace. Wrapped in one transaction.

begin;

-- 0264: the technical bid on a tender (docs/design/technical-bid.md, owner "GO" 2026-12-03).
-- Needs 0220 (tender deals).
--
--   tender_bid_setup            one row per tender: what the client asks for (technical, commercial or both), how big the bid is,
--                               the pass mark, the AI reading permission (who and when), the price check on the technical envelope,
--                               an override of the submission block with its reason, and the technical result.
--   tender_requirements         what the client asks the bidder to show, with points, mandatory, owner, due date and status.
--   tender_bid_files            documents the client sent and the answer files we attach. The bytes live in the private bucket.
--   tender_bid_actions          the breakdown: facts, tasks, contract points, risks and questions found in the documents. A line
--                               made by AI is 'suggested' until a person accepts it.
--   tender_schedule_activities  schedule rows with people, man-hours and equipment.
--   tender_bid_register         internal only: department reviews, vendor deviations and the risk register.
--
-- RLS (MULTI_TENANT_GUARDRAILS.md, the tender convention of 0220-0243): each table carries a tenant SELECT policy and NOTHING that
-- writes. A submission block, a consent and an allowance must not be rewritable through PostgREST. Every write is a service-role API
-- route that has already checked the tenant, the deal and the caller's access. The bucket has no storage policy for the same reason:
-- uploads use a signed upload URL the server issues, downloads a short signed URL after the same checks.
--
-- Idempotent; safe to run twice. Hand-applied by the owner: until it runs a tender behaves as before (commercial only) and the new tabs
-- say "needs a database update (migration 0264)"; 42P01 / 42703 / PGRST205 / PGRST204 are read as "not there yet".

do $$
begin
  if to_regclass('public.opportunity_tenders') is null then
    raise exception 'Run 0220 (tender deals) first, then run this again.';
  end if;
end $$;

create table if not exists tender_bid_setup (
  opportunity_id       uuid primary key references opportunities(id) on delete cascade,
  tenant_id            uuid not null references tenants(id) on delete cascade,
  ask                  text not null default 'commercial' check (ask in ('technical','commercial','both')),
  size                 text not null default 'simple' check (size in ('simple','complex')),
  pass_mark            numeric(6,2) check (pass_mark is null or (pass_mark >= 0 and pass_mark <= 1000)),
  supervision_people   int not null default 0 check (supervision_people between 0 and 10000),
  ai_reading           boolean not null default false,
  ai_allowed_by        uuid,
  ai_allowed_at        timestamptz,
  files_checked_by     uuid,
  files_checked_at     timestamptz,
  override_reason      text check (override_reason is null or char_length(override_reason) <= 500),
  override_by          uuid,
  override_at          timestamptz,
  technical_result     text not null default 'pending' check (technical_result in ('pending','passed','failed')),
  technical_result_at  timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists tender_bid_setup_tenant_idx on tender_bid_setup (tenant_id);
alter table tender_bid_setup enable row level security;
drop policy if exists "tender_bid_setup: tenant read" on tender_bid_setup;
create policy "tender_bid_setup: tenant read" on tender_bid_setup for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists tender_bid_files (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  opportunity_id  uuid not null references opportunities(id) on delete cascade,
  kind            text not null default 'client' check (kind in ('client','answer')),
  name            text not null check (char_length(name) between 1 and 255),
  doc_type        text check (doc_type is null or char_length(doc_type) <= 80),
  addendum_no     int check (addendum_no is null or addendum_no between 1 and 999),
  mime            text check (mime is null or char_length(mime) <= 150),
  size_bytes      bigint not null default 0 check (size_bytes >= 0 and size_bytes <= 52428800),
  storage_path    text not null check (char_length(storage_path) <= 400),
  sha256          text check (sha256 is null or char_length(sha256) = 64),
  pages           int check (pages is null or pages >= 0),
  state           text not null default 'uploading' check (state in ('uploading','not_read','read','listed','duplicate','failed')),
  state_note      text check (state_note is null or char_length(state_note) <= 300),
  summary         text check (summary is null or char_length(summary) <= 4000),
  ask_hint        text check (ask_hint is null or ask_hint in ('technical','commercial','both')),
  uploaded_by     uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists tender_bid_files_deal_idx on tender_bid_files (tenant_id, opportunity_id, kind, created_at);
create index if not exists tender_bid_files_hash_idx on tender_bid_files (tenant_id, opportunity_id, sha256) where sha256 is not null;
alter table tender_bid_files enable row level security;
drop policy if exists "tender_bid_files: tenant read" on tender_bid_files;
create policy "tender_bid_files: tenant read" on tender_bid_files for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists tender_requirements (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  opportunity_id  uuid not null references opportunities(id) on delete cascade,
  title           text not null check (char_length(title) between 1 and 200),
  points          numeric(6,2) not null default 0 check (points >= 0 and points <= 1000),
  mandatory       boolean not null default false,
  department      text check (department is null or char_length(department) <= 80),
  owner_user_id   uuid,
  due_date        date,
  status          text not null default 'todo' check (status in ('todo','doing','ready')),
  answer_note     text check (answer_note is null or char_length(answer_note) <= 4000),
  source_file_id  uuid references tender_bid_files(id) on delete set null,
  source_ref      text check (source_ref is null or char_length(source_ref) <= 120),
  source_page     int check (source_page is null or source_page >= 1),
  sort_order      int not null default 0,
  custom_data     jsonb not null default '{}'::jsonb,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists tender_requirements_deal_idx on tender_requirements (tenant_id, opportunity_id, sort_order);
alter table tender_requirements enable row level security;
drop policy if exists "tender_requirements: tenant read" on tender_requirements;
create policy "tender_requirements: tenant read" on tender_requirements for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

alter table tender_bid_files add column if not exists requirement_id uuid references tender_requirements(id) on delete set null;
create index if not exists tender_bid_files_requirement_idx on tender_bid_files (tenant_id, requirement_id) where requirement_id is not null;

create table if not exists tender_bid_actions (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  opportunity_id  uuid not null references opportunities(id) on delete cascade,
  kind            text not null check (kind in ('fact','requirement','task','contract','risk','question','procurement')),
  title           text not null check (char_length(title) between 1 and 300),
  detail          text check (detail is null or char_length(detail) <= 2000),
  status          text not null default 'open' check (status in ('suggested','open','done','dismissed')),
  owner_user_id   uuid,
  department      text check (department is null or char_length(department) <= 80),
  due_date        date,
  points          numeric(6,2) check (points is null or (points >= 0 and points <= 1000)),
  mandatory       boolean not null default false,
  source_file_id  uuid references tender_bid_files(id) on delete set null,
  source_page     int check (source_page is null or source_page >= 1),
  source_quote    text check (source_quote is null or char_length(source_quote) <= 800),
  source_checked  boolean not null default false,
  requirement_id  uuid references tender_requirements(id) on delete set null,
  created_via     text not null default 'person' check (created_via in ('person','ai')),
  created_by      uuid,
  decided_by      uuid,
  decided_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists tender_bid_actions_deal_idx on tender_bid_actions (tenant_id, opportunity_id, status, kind);
alter table tender_bid_actions enable row level security;
drop policy if exists "tender_bid_actions: tenant read" on tender_bid_actions;
create policy "tender_bid_actions: tenant read" on tender_bid_actions for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists tender_schedule_activities (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  opportunity_id  uuid not null references opportunities(id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 200),
  start_week      int not null check (start_week between 1 and 520),
  weeks           int not null check (weeks between 1 and 520),
  people          int not null default 0 check (people between 0 and 10000),
  man_hours       numeric(12,2) not null default 0 check (man_hours >= 0),
  equipment       text check (equipment is null or char_length(equipment) <= 300),
  source          text not null default 'planner' check (source in ('planner','costing','import')),
  sort_order      int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists tender_schedule_activities_deal_idx on tender_schedule_activities (tenant_id, opportunity_id, start_week, sort_order);
alter table tender_schedule_activities enable row level security;
drop policy if exists "tender_schedule_activities: tenant read" on tender_schedule_activities;
create policy "tender_schedule_activities: tenant read" on tender_schedule_activities for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists tender_bid_register (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  opportunity_id  uuid not null references opportunities(id) on delete cascade,
  kind            text not null check (kind in ('review','deviation','risk')),
  title           text not null check (char_length(title) between 1 and 300),
  department      text check (department is null or char_length(department) <= 80),
  status          text not null default 'todo' check (status in ('todo','doing','done')),
  cover           text check (cover is null or char_length(cover) <= 1000),
  likelihood      text check (likelihood is null or likelihood in ('low','medium','high')),
  impact          text check (impact is null or impact in ('low','medium','high')),
  amount          numeric(14,2) check (amount is null or amount >= 0),
  owner_user_id   uuid,
  sort_order      int not null default 0,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists tender_bid_register_deal_idx on tender_bid_register (tenant_id, opportunity_id, kind, sort_order);
alter table tender_bid_register enable row level security;
drop policy if exists "tender_bid_register: tenant read" on tender_bid_register;
create policy "tender_bid_register: tenant read" on tender_bid_register for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

-- The private bucket: 50 MB a file, no storage policy (signed URLs only).
insert into storage.buckets (id, name, public, file_size_limit)
values ('tender-bid-files', 'tender-bid-files', false, 52428800)
on conflict (id) do nothing;

commit;
