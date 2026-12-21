-- 0288: the production plan and the project item requirements speak about the same place in D365.
--
-- 1. production_moulds.erp_bay: the D365 resource group ("Bay") of a mould, beside erp_id, its D365 resource ("Table").
-- 2. project_item_requirements.from_plan: this line was written from the production plan (item + table + bay + day), so the plan keeps it up to date
--    until it is sent. A line a person typed stays false.
-- 3. One open line per item, table, bay AND day. D365 holds one line per item, table and day, each with its own production order, so the old key
--    without the day could not hold an item that is cast on the same table twice. Sent lines are outside the key: a piece added later on the same
--    table and day needs a line of its own.
--
-- 4. apply_requirement_plan(): writes one round of plan changes to a project's open lines, all or nothing. It first checks that the open lines are
--    still the ones the change was worked out from, so two people opening the project together cannot double or lose a quantity. Only the service
--    role may call it.
--
-- RLS is unchanged: production_moulds is select-only for members, project_item_requirements has no policy (service role only).
-- Idempotent; hand-applied by the owner. The code works without it: moulds then have no bay, and lines are not written from the plan.

do $$
begin
  if to_regclass('public.production_moulds') is null then
    raise exception 'Run 0283 and 0286 (production plan) first, then run this again.';
  end if;
  if to_regclass('public.project_item_requirements') is null then
    raise exception 'Run 0273 (item requirements) first, then run this again.';
  end if;
end $$;

alter table production_moulds add column if not exists erp_bay text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'production_moulds_erp_bay_chk') then
    alter table production_moulds add constraint production_moulds_erp_bay_chk check (erp_bay is null or char_length(erp_bay) <= 60);
  end if;
end $$;

alter table project_item_requirements add column if not exists from_plan boolean not null default false;

drop index if exists project_item_requirements_line_uq;
create unique index if not exists project_item_requirements_open_uq on project_item_requirements
  (tenant_id, project_id, sku, coalesce(table_ref, ''), coalesce(bay_ref, ''), coalesce(plan_date, date '1900-01-01'))
  where status <> 'sent';

create or replace function apply_requirement_plan(p_tenant uuid, p_project uuid, p_user uuid, p_seen jsonb, p_changes jsonb)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  c jsonb;
  v_now jsonb;
  v_rows integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_project::text, 288));
  perform 1 from project_item_requirements where tenant_id = p_tenant and project_id = p_project for update;
  select coalesce(jsonb_object_agg(l.id::text, l.qty), '{}'::jsonb) into v_now
    from project_item_requirements l
    where l.tenant_id = p_tenant and l.project_id = p_project and l.status <> 'sent';
  if v_now <> p_seen then
    return false;
  end if;

  for c in select value from jsonb_array_elements(p_changes) loop
    if c->>'kind' = 'delete' then
      delete from project_item_requirements
        where id = (c->>'id')::uuid and tenant_id = p_tenant and project_id = p_project and status <> 'sent';
    elsif c->>'kind' = 'update' then
      update project_item_requirements
        set qty = (c->>'qty')::numeric, plan_date = (c->>'plan_date')::date, table_ref = c->>'table_ref', bay_ref = c->>'bay_ref',
            from_plan = (c->>'from_plan')::boolean, status = 'draft', message = null, updated_at = now()
        where id = (c->>'id')::uuid and tenant_id = p_tenant and project_id = p_project and status <> 'sent';
    elsif c->>'kind' = 'insert' then
      insert into project_item_requirements
        (tenant_id, project_id, product_id, drawing_id, revision_id, sku, unit, qty, plan_date, table_ref, bay_ref, from_plan, created_by)
      select l.tenant_id, l.project_id, l.product_id, l.drawing_id, l.revision_id, l.sku, l.unit,
             (c->>'qty')::numeric, (c->>'plan_date')::date, c->>'table_ref', c->>'bay_ref', (c->>'from_plan')::boolean, p_user
        from project_item_requirements l
        where l.tenant_id = p_tenant and l.project_id = p_project and l.sku = c->>'sku'
        order by l.created_at
        limit 1;
    else
      raise exception 'unknown change';
    end if;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception 'a line changed while the plan was written';
    end if;
  end loop;
  return true;
end;
$$;
revoke all on function apply_requirement_plan(uuid, uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function apply_requirement_plan(uuid, uuid, uuid, jsonb, jsonb) to service_role;

notify pgrst, 'reload schema';
