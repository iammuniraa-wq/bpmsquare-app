-- 0284_dm_modules.sql
-- Migration cockpit, modules (src/migration/modules): the files dropped on a project, the answers to a module's questions with where each came from,
-- and the state of every step (file, mapping, check, approval, ticks). Accounts receivable is the first module.
-- 0283 is in use on the PCBS instance branch by another piece of work, so this file is 0284.
-- Same convention as 0281: RLS on and NO policy (service role only), a child row points at its project with (tenant_id, project_id).
-- Idempotent; run by hand, once per database, after 0281 and 0282. Until it runs the Modules tab shows "An update is needed".

create table if not exists dm_module_files (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  project_id  uuid not null,
  name        text not null,
  kind        text not null check (kind in ('requirements', 'data', 'other')),
  size        integer not null default 0,
  -- data file: the module and the step it feeds; null = not placed yet
  module      text,
  step        text,
  row_count   integer not null default 0,
  columns     jsonb not null default '[]'::jsonb,
  -- requirements document: pages, sections found, how many answers were taken, how many were refused for want of a quote
  summary     jsonb not null default '{}'::jsonb,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade,
  unique (project_id, name)
);

create table if not exists dm_module_answers (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  project_id  uuid not null,
  module      text not null,
  key         text not null,
  -- null = a hint only (data points at it, nobody decided)
  value       text,
  -- { kind: 'doc' | 'data' | 'user', file, section, page, quote, column, note, verified }
  source      jsonb not null default '{}'::jsonb,
  answered_by uuid,
  answered_at timestamptz not null default now(),
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade,
  unique (project_id, module, key)
);

create table if not exists dm_module_steps (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  project_id  uuid not null,
  module      text not null,
  step        text not null,
  status      text not null default 'todo' check (status in ('todo', 'done')),
  file_name   text,
  columns     jsonb not null default '[]'::jsonb,
  -- the rows of a step that has no object of its own, sealed by the server (they can hold personal data)
  rows_sealed text,
  row_count   integer not null default 0,
  -- FieldRule[] approved from the AI proposal or set by hand, and the proposal itself
  mapping     jsonb not null default '[]'::jsonb,
  proposal    jsonb,
  -- the entity's field list as D365 gave it
  model       jsonb,
  -- { ready, problems, at, sample[] }
  checked     jsonb,
  -- ticks of a manual step, the confirmation of a prerequisite, the entered GL figures and the accepted difference of the sign-off
  extra       jsonb not null default '{}'::jsonb,
  done_by     uuid,
  done_at     timestamptz,
  updated_at  timestamptz not null default now(),
  foreign key (tenant_id, project_id) references dm_projects (tenant_id, id) on delete cascade,
  unique (project_id, module, step)
);

alter table dm_module_files enable row level security;
alter table dm_module_answers enable row level security;
alter table dm_module_steps enable row level security;

revoke all on dm_module_files, dm_module_answers, dm_module_steps from anon, authenticated;

notify pgrst, 'reload schema';
