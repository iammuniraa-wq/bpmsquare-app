-- Logistics demo data for demo workspaces ONLY (tenants.is_demo). Run AFTER 0296, 0297 and 0298. Safe to run again.
-- Switches the Logistics module on for demo workspaces, makes two warehouses (MAIN without bins, STORE with 12 bins),
-- keeps up to 15 products in stock, books their opening stock, moves a few between warehouses and posts one count.

do $$
declare
  t record; wa uuid; wb uuid; j uuid; tr uuid; c uuid; r record; n int; first_bin uuid;
begin
  for t in select id from tenants where is_demo loop
    update tenants set features = coalesce(features, '{}'::jsonb) || '{"logistics": true}'::jsonb where id = t.id;

    insert into warehouses (tenant_id, code, name, city, is_default)
    values (t.id, 'MAIN', 'Main warehouse', 'Riyadh', not exists (select 1 from warehouses where tenant_id = t.id and is_default))
    on conflict (tenant_id, code) do nothing;
    insert into warehouses (tenant_id, code, name, city, bins_enabled) values (t.id, 'STORE', 'Binned store', 'Jeddah', true)
    on conflict (tenant_id, code) do nothing;
    select id into wa from warehouses where tenant_id = t.id and code = 'MAIN';
    select id into wb from warehouses where tenant_id = t.id and code = 'STORE';

    insert into warehouse_bins (tenant_id, warehouse_id, code, zone, pick_sequence)
    select t.id, wb, 'A-01-' || lpad(g::text, 2, '0'), 'A', g from generate_series(1, 12) g
    on conflict (tenant_id, warehouse_id, code) do nothing;
    insert into warehouse_bins (tenant_id, warehouse_id, code, kind) values (t.id, wb, 'RECV', 'receiving')
    on conflict (tenant_id, warehouse_id, code) do nothing;
    update warehouses set receiving_bin_id = (select id from warehouse_bins where tenant_id = t.id and warehouse_id = wb and code = 'RECV')
     where id = wb;

    -- Opening stock once.
    if exists (select 1 from stock_journals where tenant_id = t.id and ref = 'SJ-DEMO1') then continue; end if;

    select count(*) into n from products where tenant_id = t.id and status = 'active';
    if n < 15 then
      insert into products (tenant_id, name, sku, uom, cost_price, status)
      select t.id, 'Demo stock item ' || g, 'DEMO-STK-' || lpad(g::text, 2, '0'), 'Nos', 10 * g, 'active' from generate_series(1, 15 - n) g;
    end if;
    update products set stock_managed = true
     where id in (select id from products where tenant_id = t.id and status = 'active' and not track_batch order by created_at, id limit 15);
    update products set reorder_level = 50 where id in (select id from products where tenant_id = t.id and stock_managed order by created_at, id limit 3);

    insert into stock_journals (tenant_id, ref, kind, warehouse_id, note) values (t.id, 'SJ-DEMO1', 'opening', wa, 'Demo opening stock') returning id into j;
    insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, uom, qty_base, unit_cost)
    select t.id, j, row_number() over (order by p.created_at, p.id), p.id,
           20 + 10 * row_number() over (order by p.created_at, p.id), p.uom, 20 + 10 * row_number() over (order by p.created_at, p.id),
           coalesce(nullif(p.cost_price, 0), 10)
      from products p where p.tenant_id = t.id and p.stock_managed and p.status = 'active' and not p.track_batch
     order by p.created_at, p.id limit 15;
    perform lg_post_journal(t.id, j, null);

    -- A transfer of the first three items into the first bin of the binned store.
    select id into first_bin from warehouse_bins where tenant_id = t.id and warehouse_id = wb and code = 'A-01-01';
    insert into stock_transfers (tenant_id, ref, from_warehouse_id, to_warehouse_id, two_step, note)
    values (t.id, 'ST-DEMO1', wa, wb, false, 'Demo transfer') returning id into tr;
    insert into stock_transfer_lines (tenant_id, transfer_id, line_no, product_id, qty, qty_base, to_bin_id)
    select t.id, tr, l.line_no, l.product_id, 5, 5, first_bin from stock_journal_lines l where l.tenant_id = t.id and l.journal_id = j and l.line_no <= 3;
    perform lg_post_transfer(t.id, tr, 'ship', null);

    -- One finished count in MAIN with two differences.
    insert into stock_counts (tenant_id, ref, warehouse_id, note) values (t.id, 'SC-DEMO1', wa, 'Demo count') returning id into c;
    perform lg_start_count(t.id, c, null);
    update stock_count_lines set counted_qty = book_qty where count_id = c;
    n := 0;
    for r in select id from stock_count_lines where count_id = c order by created_at, id limit 2 loop
      n := n + 1;
      update stock_count_lines set counted_qty = book_qty + case when n = 1 then 2 else -1 end where id = r.id;
    end loop;
    update stock_counts set status = 'review' where id = c;
    perform lg_post_count(t.id, c, null);
  end loop;
end $$;
