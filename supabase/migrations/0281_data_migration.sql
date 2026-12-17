-- 0281_data_migration.sql
-- The Migration product (src/migration): moves data from an old Dynamics system into Dynamics 365. Tables start with dm_ and reference nothing in
-- BPMSquare except tenants(id) and auth.users(id), so they can be lifted out together with the code.
-- Every table has RLS on and deliberately NO policy: the rows are a client's whole ledger, and some steer what our server does with a stored secret.
-- Only the service role reads and writes them; the API checks admin + the data_migration flag first (MULTI_TENANT_GUARDRAILS.md).
-- A child row points at its project with (tenant_id, project_id), so it can never belong to another workspace's project.
-- Idempotent; run by hand, once per database. Until it runs the module shows "An update is needed" and nothing else changes.

create table if not exists dm_projects (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  ref             text not null,
  name            text not null check (char_length(name) between 1 and 120),
  kind            text not null default 'full' check (kind in ('full', 'copy')),
  source_type     text not null check (source_type in ('ax2009', 'ax2012', 'nav', 'bc_onprem', 'gp', 'fo', 'bc', 'files')),
  target_type     text not null check (target_type in ('fo', 'bc')),
  access          text not null check (access in ('bridge', 'online', 'files')),
  stage           text not null default 'setup' check (stage in ('setup', 'testing', 'signed_off', 'live', 'cleared')),
  cutover         date,
  options         jsonb not null default '{}'::jsonb,
  signed_off_by   uuid references auth.users(id) on delete set null,
  signed_off_at   timestamptz,
  signed_off_run  uuid,
  created_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, ref)
);

create table if not exists dm_systems (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  project_id  uuid not null,
  role        text not null check (role in ('source', 'target_test', 'target_live')),
  product     text not null,
  config      jsonb not null default '{}'::jsonb,
  secrets     text,                                   -- sealed JSON, never plain text
  status      text not null default 'new' check (status in ('new', 'ok', 'failed')),
  message     text,
  checked_at  timestamptz,
  info        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade,
  unique (project_id, role)
);

create table if not exists dm_bridges (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  project_id    uuid not null,
  token_hash    text not null unique,                 -- SHA-256 of the token; the token itself is shown once
  last_seen_at  timestamptz,
  version       text,
  machine       text,
  schema        jsonb,
  revoked_at    timestamptz,
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade
);
create index if not exists dm_bridges_project_idx on dm_bridges (tenant_id, project_id);

create table if not exists dm_companies (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null,
  project_id       uuid not null,
  old_code         text not null,
  old_name         text not null default '',
  old_currency     text,
  mode             text not null default 'as_is' check (mode in ('as_is', 'change', 'merge', 'skip')),
  new_code         text not null default '',
  new_name         text not null default '',
  new_currency     text,
  key_prefix       text not null default '' check (char_length(key_prefix) <= 5),
  restart_numbers  boolean not null default true,
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade,
  unique (project_id, old_code)
);

create table if not exists dm_objects (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  project_id  uuid not null,
  object      text not null,
  included    boolean not null default true,
  fields      jsonb not null default '[]'::jsonb,
  columns     jsonb not null default '[]'::jsonb,
  total       integer not null default 0,
  ready       integer not null default 0,
  waiting     integer not null default 0,
  loaded      integer not null default 0,
  failed      integer not null default 0,
  read_at     timestamptz,
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade,
  unique (project_id, object)
);

create table if not exists dm_values (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  project_id  uuid not null,
  list        text not null,
  old_value   text not null,
  new_value   text,
  origin      text not null default 'auto' check (origin in ('auto', 'user')),
  used        integer not null default 0,
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade,
  unique (project_id, list, old_value)
);

create table if not exists dm_target_values (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  project_id  uuid not null,
  list        text not null,
  value       text not null,
  label       text not null default '',
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade,
  unique (project_id, list, value)
);

create table if not exists dm_records (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null,
  project_id   uuid not null,
  object       text not null,
  old_company  text not null,
  old_key      text not null,
  new_company  text,
  new_key      text,
  title        text not null default '',
  raw          text not null,                         -- sealed JSON
  data         text,                                  -- sealed JSON
  state        text not null default 'read' check (state in ('read', 'ready', 'waiting', 'loaded', 'failed', 'skipped')),
  problems     jsonb not null default '[]'::jsonb,
  loaded_run   uuid,
  live_run     uuid,                                  -- the final run that put it into the live system
  updated_at   timestamptz not null default now(),
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade,
  unique (project_id, object, old_company, old_key)
);
-- A database that ran the first version of this file gets the column added here.
alter table dm_records add column if not exists live_run uuid;
create index if not exists dm_records_page_idx on dm_records (project_id, object, id);
create index if not exists dm_records_state_idx on dm_records (project_id, object, state, id);

create table if not exists dm_runs (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null,
  project_id   uuid not null,
  no           integer not null,
  kind         text not null check (kind in ('test', 'final')),
  status       text not null default 'running' check (status in ('running', 'done', 'gaps', 'failed', 'stopped')),
  tag          text not null,
  started_by   uuid references auth.users(id) on delete set null,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  loaded       integer not null default 0,
  failed       integer not null default 0,
  message      text,
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade,
  unique (project_id, no)
);
-- Two loads of the same project never run side by side.
create unique index if not exists dm_runs_one_running on dm_runs (project_id) where status = 'running';

create table if not exists dm_totals (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  project_id  uuid not null,
  run_id      uuid references dm_runs (id) on delete cascade,   -- null: the control totals of the old system
  metric      text not null check (metric in ('debit', 'credit', 'customers', 'vendors', 'stock', 'bank')),
  company     text not null,
  old_amount  numeric(24, 4),
  new_amount  numeric(24, 4),
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade
);
create index if not exists dm_totals_project_idx on dm_totals (tenant_id, project_id, run_id);

create table if not exists dm_jobs (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  project_id  uuid not null,
  run_id      uuid references dm_runs (id) on delete cascade,
  seq         bigint generated always as identity,
  kind        text not null,
  worker      text not null default 'server' check (worker in ('server', 'bridge')),
  object      text,
  company     text,
  metric      text,
  status      text not null default 'queued' check (status in ('queued', 'leased', 'done', 'failed', 'stopped')),
  attempts    integer not null default 0,
  not_before  timestamptz not null default now(),
  state       jsonb not null default '{}'::jsonb,
  message     text,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade
);
create index if not exists dm_jobs_open_idx on dm_jobs (project_id, seq) where status in ('queued', 'leased');
create index if not exists dm_jobs_due_idx on dm_jobs (not_before) where status in ('queued', 'leased');

-- RLS on, no policy on purpose: service role only.
alter table dm_projects enable row level security;
alter table dm_systems enable row level security;
alter table dm_bridges enable row level security;
alter table dm_companies enable row level security;
alter table dm_objects enable row level security;
alter table dm_values enable row level security;
alter table dm_target_values enable row level security;
alter table dm_records enable row level security;
alter table dm_runs enable row level security;
alter table dm_totals enable row level security;
alter table dm_jobs enable row level security;

revoke all on dm_projects, dm_systems, dm_bridges, dm_companies, dm_objects, dm_values, dm_target_values, dm_records, dm_runs, dm_totals, dm_jobs from anon, authenticated;

notify pgrst, 'reload schema';
