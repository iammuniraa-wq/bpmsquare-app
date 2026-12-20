-- Sample moulds for the Production plan (docs/design/production-plan.md). RUN AFTER supabase/migrations/0283_production_plan.sql.
-- Edit the slug on the next line to the workspace that should get them, then run the whole file once by hand (it is idempotent: a mould
-- that already exists by name is left as it is). Takes element types: empty = any type; set the real type codes in Production plan > Moulds.
-- It also switches the module on for that workspace (the production_plan flag); delete the last statement if you would rather do that in the admin.

do $$
declare
  v_slug text := 'pcbs';          -- <- the workspace slug to seed
  v_tenant uuid;
begin
  select id into v_tenant from tenants where slug = v_slug;
  if v_tenant is null then
    raise exception 'No workspace has the slug %. Edit v_slug at the top of this file.', v_slug;
  end if;
  if to_regclass('public.production_moulds') is null then
    raise exception 'Run 0283_production_plan.sql first, then run this again.';
  end if;

  insert into production_moulds (tenant_id, name, kind, accepts, capacity_hours, sort_order) values
    (v_tenant, 'Hollow-core line 1', 'Hollow-core line', '{}', 16, 1),
    (v_tenant, 'Hollow-core line 2', 'Hollow-core line', '{}', 16, 2),
    (v_tenant, 'Tilt table 1',       'Tilt table',       '{}',  8, 3),
    (v_tenant, 'Tilt table 2',       'Tilt table',       '{}',  8, 4),
    (v_tenant, 'Tilt table 3',       'Tilt table',       '{}',  8, 5),
    (v_tenant, 'Bay B1',             'Bay',              '{}',  8, 6),
    (v_tenant, 'Bay B2',             'Bay',              '{}',  8, 7)
  on conflict (tenant_id, (lower(name))) do nothing;

  update tenants set features = coalesce(features, '{}'::jsonb) || '{"production_plan": true}'::jsonb where id = v_tenant;
end $$;
