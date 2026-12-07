-- Sample data for the D365 insights blocks on DEMO tenant(s) only (is_demo = true) that already own Contract projects.
-- Run AFTER supabase/migrations/0270_erp_readback.sql. Idempotent: it replaces its own rows (connection_id = 'sample') and sets the flag twice with
-- no change. It touches no real workspace and never calls an ERP: a demo workspace is not read-back from Finance & Operations, it shows this snapshot
-- labelled "Sample". It gives a project without an ERP project id a placeholder one (SMP-...), marked erp_system = 'sample'.

do $$
declare
  t record;
  p record;
  i int;
  statuses text[] := array['Created', 'Scheduled', 'Released', 'StartedUp', 'StartedUp', 'Ended', 'Ended'];
begin
  for t in select id from tenants where is_demo = true and coalesce((features ->> 'contract_projects')::boolean, false) = true loop
    update tenants set features = coalesce(features, '{}'::jsonb) || '{"erp_insights": true}'::jsonb where id = t.id;
    delete from erp_production_orders where tenant_id = t.id and connection_id = 'sample';
    delete from erp_item_requirements where tenant_id = t.id and connection_id = 'sample';
    for p in
      select id, ref, coalesce(nullif(erp_id, ''), 'SMP-' || coalesce(ref, left(id::text, 6))) as erp
      from contract_projects where tenant_id = t.id and status <> 'closed' order by created_at limit 3
    loop
      update contract_projects set erp_id = coalesce(nullif(erp_id, ''), p.erp), erp_system = coalesce(erp_system, 'sample') where id = p.id;
      for i in 1..12 loop
        insert into erp_production_orders (tenant_id, connection_id, external_id, order_ref, project_ref, project_id, item_ref, item_name, status, qty, qty_remaining, due_date, started_at, as_of)
        values (t.id, 'sample', p.erp || '-PO-' || i, 'PO-' || p.erp || '-' || lpad(i::text, 3, '0'), p.erp, p.id, p.erp || '-EL-' || (((i - 1) % 8) + 1), 'Precast element ' || (((i - 1) % 8) + 1),
                statuses[((i - 1) % 7) + 1], 4, case when statuses[((i - 1) % 7) + 1] = 'Ended' then 0 else 4 end, current_date + (i * 6 - 30), current_date + (i * 6 - 40), now() - interval '4 hours');
      end loop;
      for i in 1..10 loop
        insert into erp_item_requirements (tenant_id, connection_id, external_id, project_ref, project_id, item_ref, line_ref, qty, requested_date, shipping_date, as_of)
        values (t.id, 'sample', p.erp || '|' || p.erp || '-EL-' || i || '|', p.erp, p.id, p.erp || '-EL-' || i, null, 4, current_date + (i * 7 - 10), current_date + (i * 7 - 14), now() - interval '4 hours');
      end loop;
      insert into project_erp_state (tenant_id, project_id, kind, linked, last_ok_at, last_status, row_count, updated_at)
      values (t.id, p.id, 'production', true, now() - interval '4 hours', 'ok', 12, now()), (t.id, p.id, 'requirements', true, now() - interval '4 hours', 'ok', 10, now())
      on conflict (project_id, kind) do update set linked = true, last_ok_at = excluded.last_ok_at, last_status = 'ok', row_count = excluded.row_count, updated_at = now();
    end loop;
  end loop;
end $$;
