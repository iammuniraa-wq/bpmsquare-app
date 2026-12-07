-- Estimates and RFQs started from a contract project (PCBS process, 2026-12-07).
-- 1. estimates.project_id: the project an estimate was made for (nullable; every existing estimate is untouched).
-- 2. rfqs.origin_type gains 'contract_project' (origin_id is the project id; the API checks it belongs to the workspace).
-- No new table, so no new RLS: both tables keep their existing tenant-isolation policies.

alter table estimates add column if not exists project_id uuid references contract_projects(id) on delete set null;
create index if not exists estimates_tenant_project on estimates (tenant_id, project_id) where project_id is not null;

do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.rfqs'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%origin_type%'
  loop
    execute format('alter table rfqs drop constraint %I', c.conname);
  end loop;
  alter table rfqs add constraint rfqs_origin_type_check
    check (origin_type in ('manual','standard_quote','quote','opportunity','case','inspection_report','work_order','fence_project','pricing','estimate','contract_project'));
end $$;

notify pgrst, 'reload schema';
