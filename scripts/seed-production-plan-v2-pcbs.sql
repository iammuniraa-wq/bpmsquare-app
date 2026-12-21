-- The plant for the Production plan v2 (docs/design/production-plan-v2.md). RUN AFTER supabase/migrations/0286_production_plan_v2.sql.
-- Edit the slug on the next line to the workspace that should get it, then run the whole file once by hand. It is idempotent: a mould that already exists
-- by name is brought to the same shape and nothing else of it (active, accepts, notes) is touched, and nothing is ever deleted.
--
--   86 casting tables x moulds A and B   "Table 1 mould A" ... "Table 86 mould B"   board precast, one casting a day
--   Bay 1: lines 1 to 6, Bay 2: lines 1 to 3   board hollow core, 125 m each
--   The seven sample moulds of scripts/seed-production-plan-pcbs.sql are switched OFF (never deleted), each only if nothing planned or released
--   stands on it from today on. The ones that still hold pieces are named in a notice and left on.

do $$
declare
  v_slug text := 'pcbs';          -- <- the workspace slug to seed
  v_tenant uuid;
  v_name text;
  v_left int;
  v_sample text[] := array['Hollow-core line 1', 'Hollow-core line 2', 'Tilt table 1', 'Tilt table 2', 'Tilt table 3', 'Bay B1', 'Bay B2'];
begin
  select id into v_tenant from tenants where slug = v_slug;
  if v_tenant is null then
    raise exception 'No workspace has the slug %. Edit v_slug at the top of this file.', v_slug;
  end if;
  if to_regclass('public.production_moulds') is null then
    raise exception 'Run 0283_production_plan.sql and 0286_production_plan_v2.sql first, then run this again.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'production_moulds' and column_name = 'board') then
    raise exception 'Run 0286_production_plan_v2.sql first, then run this again.';
  end if;

  insert into production_moulds (tenant_id, name, kind, accepts, capacity_hours, sort_order, board, table_no, slot, casts_per_day)
  select v_tenant, 'Table ' || t || ' mould ' || s, 'Casting table', '{}', 8, (t - 1) * 2 + (case s when 'A' then 0 else 1 end), 'precast', t, s, 1
  from generate_series(1, 86) as t, unnest(array['A', 'B']) as s
  on conflict (tenant_id, (lower(name))) do update set
    board = excluded.board, table_no = excluded.table_no, slot = excluded.slot, sort_order = excluded.sort_order, updated_at = now();

  insert into production_moulds (tenant_id, name, kind, accepts, capacity_hours, sort_order, board, bay, length_m, casts_per_day)
  select v_tenant, b.bay || ' line ' || l, 'Hollow-core line', '{}', 16, b.base + l, 'hollow_core', b.bay, 125, 1
  from (values ('Bay 1', 1000, 6), ('Bay 2', 1100, 3)) as b(bay, base, n), lateral generate_series(1, b.n) as l
  on conflict (tenant_id, (lower(name))) do update set
    board = excluded.board, bay = excluded.bay, length_m = excluded.length_m, sort_order = excluded.sort_order, updated_at = now();

  foreach v_name in array v_sample loop
    select count(*) into v_left
    from production_plan_entries e join production_moulds m on m.id = e.mould_id
    where m.tenant_id = v_tenant and lower(m.name) = lower(v_name) and e.tenant_id = v_tenant
      and e.status in ('planned', 'released') and e.plan_date >= current_date;
    if v_left = 0 then
      update production_moulds set active = false, updated_at = now() where tenant_id = v_tenant and lower(name) = lower(v_name) and active;
    else
      raise notice '% still holds % planned or released piece(s) from today on, so it stays on. Move them, then switch it off.', v_name, v_left;
    end if;
  end loop;
end $$;
