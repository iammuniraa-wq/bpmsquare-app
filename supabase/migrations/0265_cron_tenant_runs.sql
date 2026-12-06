-- When each scheduled job last started for each workspace, so the one waiting longest goes first and a failing
-- workspace can be seen (lib/cron/perTenant.ts). Server only: row level security on, no policy.
create table if not exists cron_tenant_runs (
  job         text not null,
  tenant_id   uuid not null references tenants(id) on delete cascade,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  error       text,
  primary key (job, tenant_id)
);

alter table cron_tenant_runs enable row level security;
