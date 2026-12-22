-- 0291: Quality (docs/design/quality-workcenter.md). Templates, quality checks, test samples and results, NCRs, and their evidence.
-- Hidden behind the platform-admin flag `quality` (default off). Standard module: needs nothing but tenants.
--
-- RLS: results, sign-offs and approvals are evidence, so every table is tenant SELECT only and NOTHING writes through a member session
-- (MULTI_TENANT_GUARDRAILS.md, the WFM 0078 and 0199 lessons). quality_files names a storage path and has no policy at all. Every write is a
-- service-role route under /api/quality that has checked the tenant, the module, the caller and the record's state.
-- element_item_id, plan_entry_id and project_id are plain ids with NO foreign key: the production tables exist only where that module does.
-- Idempotent; safe to run twice. Hand-applied by the owner: until it runs the module says a database update is needed, no crash.

create table if not exists quality_templates (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 120),
  code          text check (code is null or char_length(code) <= 40),
  stage         text not null check (stage in ('material_in', 'pre_pour', 'stressing', 'casting', 'demould', 'before_delivery', 'at_site', 'other')),
  product_group text check (product_group is null or char_length(product_group) between 1 and 40),
  definition    jsonb not null default '{}'::jsonb,
  version       int not null default 1 check (version >= 1),
  active        boolean not null default true,
  starter_key   text check (starter_key is null or char_length(starter_key) <= 60),
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists quality_templates_name_uniq on quality_templates (tenant_id, lower(name));
create unique index if not exists quality_templates_starter_uniq on quality_templates (tenant_id, starter_key) where starter_key is not null;
create index if not exists quality_templates_stage_idx on quality_templates (tenant_id, active, stage);

create table if not exists quality_checks (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete cascade,
  ref              text,
  client_id        uuid,
  template_id      uuid references quality_templates(id) on delete set null,
  template_name    text not null check (char_length(template_name) between 1 and 120),
  template_version int not null default 1,
  stage            text not null check (stage in ('material_in', 'pre_pour', 'stressing', 'casting', 'demould', 'before_delivery', 'at_site', 'other')),
  definition       jsonb not null,
  status           text not null default 'draft' check (status in ('draft', 'in_review', 'done', 'cancelled')),
  outcome          text check (outcome is null or outcome in ('pass', 'pass_comments', 'fail')),
  result           jsonb not null default '{}'::jsonb,
  signoffs         jsonb not null default '[]'::jsonb,
  comment          text check (comment is null or char_length(comment) <= 2000),
  check_date       date not null default current_date,
  project_id       uuid,
  project_label    text check (project_label is null or char_length(project_label) <= 200),
  place_label      text check (place_label is null or char_length(place_label) <= 120),
  bay_label        text check (bay_label is null or char_length(bay_label) <= 60),
  source_type      text not null default 'manual' check (source_type in ('manual', 'plan', 'ncr', 'recheck')),
  source_id        uuid,
  source_ref       text check (source_ref is null or char_length(source_ref) <= 120),
  recheck_of       uuid,
  rfi_status       text not null default 'none' check (rfi_status in ('none', 'requested', 'accepted', 'refused')),
  rfi              jsonb,
  submitted_by     uuid,
  submitted_at     timestamptz,
  done_at          timestamptz,
  cancel_reason    text check (cancel_reason is null or char_length(cancel_reason) <= 1000),
  cancelled_by     uuid,
  cancelled_at     timestamptz,
  custom_data      jsonb not null default '{}'::jsonb,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (octet_length(result::text) <= 300000)
);
create unique index if not exists quality_checks_tenant_ref_uniq on quality_checks (tenant_id, ref) where ref is not null;
create unique index if not exists quality_checks_client_uniq on quality_checks (tenant_id, client_id) where client_id is not null;
create index if not exists quality_checks_list_idx on quality_checks (tenant_id, status, check_date desc);
create index if not exists quality_checks_project_idx on quality_checks (tenant_id, project_id) where project_id is not null;
create index if not exists quality_checks_rfi_idx on quality_checks (tenant_id, rfi_status) where rfi_status = 'requested';

create table if not exists quality_test_samples (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete cascade,
  ref               text,
  status            text not null default 'open' check (status in ('open', 'passed', 'failed', 'cancelled')),
  project_id        uuid,
  project_label     text check (project_label is null or char_length(project_label) <= 200),
  mix_ref           text not null check (char_length(mix_ref) between 1 and 80),
  cast_date         date not null,
  place_label       text check (place_label is null or char_length(place_label) <= 120),
  shift             text check (shift is null or char_length(shift) <= 30),
  specimen          text not null default 'cylinder' check (specimen in ('cylinder', 'cube')),
  diameter_mm       numeric(7,2),
  height_mm         numeric(7,2),
  side_mm           numeric(7,2),
  required_mpa      numeric(7,2) not null check (required_mpa > 0),
  ages              int[] not null default '{3,7,28}',
  specimens_per_age int not null default 3 check (specimens_per_age between 1 and 6),
  slump_mm          numeric(6,1),
  concrete_temp_c   numeric(5,1),
  air_temp_c        numeric(5,1),
  note              text check (note is null or char_length(note) <= 1000),
  check_id          uuid references quality_checks(id) on delete set null,
  cancel_reason     text check (cancel_reason is null or char_length(cancel_reason) <= 1000),
  custom_data       jsonb not null default '{}'::jsonb,
  created_by        uuid not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check ((specimen = 'cylinder' and diameter_mm > 0 and height_mm > 0) or (specimen = 'cube' and side_mm > 0)),
  check (cardinality(ages) between 1 and 6)
);
create unique index if not exists quality_test_samples_tenant_ref_uniq on quality_test_samples (tenant_id, ref) where ref is not null;
create index if not exists quality_test_samples_list_idx on quality_test_samples (tenant_id, status, cast_date desc);

create table if not exists quality_test_results (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete cascade,
  sample_id      uuid not null references quality_test_samples(id) on delete cascade,
  age_days       int not null check (age_days between 1 and 365),
  specimen_no    int not null check (specimen_no between 1 and 6),
  tested_on      date not null,
  weight_g       numeric(10,1) check (weight_g is null or weight_g > 0),
  load_kn        numeric(10,2) not null check (load_kn > 0),
  strength_mpa   numeric(8,2) not null,
  density_kg_m3  numeric(8,1),
  entered_by     uuid not null,
  created_at     timestamptz not null default now()
);
create unique index if not exists quality_test_results_uniq on quality_test_results (sample_id, age_days, specimen_no);
create index if not exists quality_test_results_tenant_idx on quality_test_results (tenant_id, sample_id);

create table if not exists quality_ncrs (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references tenants(id) on delete cascade,
  ref                text,
  status             text not null default 'open' check (status in ('open', 'in_approval', 'closed', 'cancelled')),
  title              text not null check (char_length(title) between 1 and 200),
  description        text check (description is null or char_length(description) <= 4000),
  raised_by          uuid not null,
  raised_dept        text check (raised_dept is null or char_length(raised_dept) <= 80),
  against_dept       text check (against_dept is null or char_length(against_dept) <= 80),
  cause              text check (cause is null or char_length(cause) <= 80),
  project_id         uuid,
  project_label      text check (project_label is null or char_length(project_label) <= 200),
  check_id           uuid references quality_checks(id) on delete set null,
  check_item         text check (check_item is null or char_length(check_item) <= 200),
  sample_id          uuid references quality_test_samples(id) on delete set null,
  disposition        text check (disposition is null or disposition in ('scrap', 'rework', 'concession', 'return')),
  disposition_note   text check (disposition_note is null or char_length(disposition_note) <= 2000),
  correction         text check (correction is null or char_length(correction) <= 2000),
  correction_owner   text check (correction_owner is null or char_length(correction_owner) <= 120),
  correction_target  date,
  correction_done    date,
  root_cause         text check (root_cause is null or char_length(root_cause) <= 2000),
  corrective_action  text check (corrective_action is null or char_length(corrective_action) <= 2000),
  corrective_owner   text check (corrective_owner is null or char_length(corrective_owner) <= 120),
  corrective_target  date,
  corrective_done    date,
  cost_amount        numeric(14,2) check (cost_amount is null or cost_amount >= 0),
  cost_note          text check (cost_note is null or char_length(cost_note) <= 500),
  hold               boolean not null default true,
  approvals          jsonb not null default '[]'::jsonb,
  closed_at          timestamptz,
  cancel_reason      text check (cancel_reason is null or char_length(cancel_reason) <= 1000),
  custom_data        jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index if not exists quality_ncrs_tenant_ref_uniq on quality_ncrs (tenant_id, ref) where ref is not null;
create index if not exists quality_ncrs_list_idx on quality_ncrs (tenant_id, status, created_at desc);
create index if not exists quality_ncrs_check_idx on quality_ncrs (tenant_id, check_id) where check_id is not null;

-- The pieces (or other subjects) a check, a sample or an NCR is about. owner_id has no FK (three owners); the routes keep it in step.
create table if not exists quality_subjects (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  owner_type      text not null check (owner_type in ('check', 'sample', 'ncr')),
  owner_id        uuid not null,
  position        int not null default 0,
  label           text not null check (char_length(label) between 1 and 120),
  element_item_id uuid,
  piece_no        int check (piece_no is null or piece_no >= 1),
  plan_entry_id   uuid,
  outcome         text check (outcome is null or outcome in ('pass', 'fail')),
  created_at      timestamptz not null default now(),
  check (piece_no is null or element_item_id is not null)
);
create index if not exists quality_subjects_owner_idx on quality_subjects (tenant_id, owner_type, owner_id, position);
create index if not exists quality_subjects_piece_idx on quality_subjects (tenant_id, element_item_id, piece_no) where element_item_id is not null;

create table if not exists quality_files (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade,
  owner_type   text not null check (owner_type in ('check', 'sample', 'ncr')),
  owner_id     uuid not null,
  item_id      text check (item_id is null or char_length(item_id) <= 60),
  subject_id   uuid,
  row_no       int,
  kind         text not null default 'photo' check (kind in ('photo', 'signature', 'document')),
  storage_path text not null check (char_length(storage_path) <= 300),
  mime_type    text check (mime_type is null or char_length(mime_type) <= 100),
  size_bytes   int check (size_bytes is null or size_bytes >= 0),
  created_by   uuid,
  created_at   timestamptz not null default now()
);
create index if not exists quality_files_owner_idx on quality_files (tenant_id, owner_type, owner_id);

alter table quality_templates    enable row level security;
alter table quality_checks       enable row level security;
alter table quality_test_samples enable row level security;
alter table quality_test_results enable row level security;
alter table quality_ncrs         enable row level security;
alter table quality_subjects     enable row level security;
alter table quality_files        enable row level security;

drop policy if exists "quality_templates: tenant read" on quality_templates;
create policy "quality_templates: tenant read" on quality_templates for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
drop policy if exists "quality_checks: tenant read" on quality_checks;
create policy "quality_checks: tenant read" on quality_checks for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
drop policy if exists "quality_test_samples: tenant read" on quality_test_samples;
create policy "quality_test_samples: tenant read" on quality_test_samples for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
drop policy if exists "quality_test_results: tenant read" on quality_test_results;
create policy "quality_test_results: tenant read" on quality_test_results for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
drop policy if exists "quality_ncrs: tenant read" on quality_ncrs;
create policy "quality_ncrs: tenant read" on quality_ncrs for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
drop policy if exists "quality_subjects: tenant read" on quality_subjects;
create policy "quality_subjects: tenant read" on quality_subjects for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
-- quality_files: no policy on purpose (service role only).

-- A private bucket, no policy: only the routes reach it; the app hands out 60-second signed links.
insert into storage.buckets (id, name, public) values ('quality-evidence', 'quality-evidence', false) on conflict (id) do nothing;

-- RFI e-mails are recorded in email_log as kind 'quality'. Widened in place, the 0220 way, so no other kind is dropped.
do $$
declare
  def text;
  widened text;
begin
  if to_regclass('public.email_log') is null then
    return;
  end if;
  select pg_get_constraintdef(oid) into def
    from pg_constraint where conrelid = 'public.email_log'::regclass and conname = 'email_log_kind_check';
  if def is null or position('''quality''' in def) > 0 then
    return;
  end if;
  widened := regexp_replace(def, '\]\)', ', ''quality''::text])');
  if widened = def then
    raise notice 'email_log_kind_check has an unexpected shape; add ''quality'' to it by hand';
    return;
  end if;
  execute 'alter table email_log drop constraint email_log_kind_check';
  execute 'alter table email_log add constraint email_log_kind_check ' || widened;
end $$;

notify pgrst, 'reload schema';
