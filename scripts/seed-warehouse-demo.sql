-- Logistics demo data for demo workspaces ONLY (tenants.is_demo). Run AFTER 0296 to 0304. Safe to run again.
-- Switches the Logistics module on for demo workspaces, makes two warehouses (MAIN without bins, STORE with 12 bins),
-- keeps up to 15 products in stock, books their opening stock, moves a few between warehouses, posts one count, and leaves
-- one goods receipt with put-away open and one delivery ready to pick, and one serial-numbered item with three in stock.

do $$
declare
  v_acc uuid; v_gr uuid; v_dn uuid; v_prod record;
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

    -- One item kept by serial number.
    if not exists (select 1 from stock_journals where tenant_id = t.id and ref = 'SJ-DEMO-SER') then
      insert into products (tenant_id, name, sku, uom, cost_price, status, stock_managed, track_serial)
      values (t.id, 'Demo serial item', 'DEMO-SER-01', 'Nos', 250, 'active', true, true) returning id, uom into v_prod;
      insert into stock_journals (tenant_id, ref, kind, warehouse_id, note) values (t.id, 'SJ-DEMO-SER', 'opening', wa, 'Demo serial numbers') returning id into j;
      insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, uom, qty_base, unit_cost, serials)
      values (t.id, j, 1, v_prod.id, 3, v_prod.uom, 3, 250, array['SN-0001', 'SN-0002', 'SN-0003']);
      perform lg_post_journal(t.id, j, null);
    end if;

    -- Opening stock once.
    if exists (select 1 from stock_journals where tenant_id = t.id and ref = 'SJ-DEMO1') then continue; end if;

    select count(*) into n from products where tenant_id = t.id and status = 'active';
    if n < 15 then
      insert into products (tenant_id, name, sku, uom, cost_price, status)
      select t.id, 'Demo stock item ' || g, 'DEMO-STK-' || lpad(g::text, 2, '0'), 'Nos', 10 * g, 'active' from generate_series(1, 15 - n) g;
    end if;
    update products set stock_managed = true
     where id in (select id from products where tenant_id = t.id and status = 'active' and not track_batch and not track_serial order by created_at, id limit 15);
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

    -- A receipt into the binned store, waiting to be put away.
    select id, uom into v_prod from products where tenant_id = t.id and stock_managed and status = 'active' and not track_batch and not track_serial order by created_at, id limit 1;
    insert into goods_receipts (tenant_id, ref, kind, warehouse_id, note) values (t.id, 'GRO-DEMO1', 'other', wb, 'Demo receipt') returning id into v_gr;
    insert into goods_receipt_lines (tenant_id, receipt_id, line_no, product_id, qty, uom, qty_base, unit_cost)
    values (t.id, v_gr, 1, v_prod.id, 25, v_prod.uom, 25, 10);
    perform lg_post_receipt(t.id, v_gr, null, false);

    -- A delivery from MAIN, released so the pick list can be printed.
    select id into v_acc from accounts where tenant_id = t.id order by created_at, id limit 1;
    if v_acc is not null then
      insert into deliveries (tenant_id, ref, kind, warehouse_id, account_id, source_type, note)
      values (t.id, 'DS-DEMO1', 'no_order', wa, v_acc, 'direct', 'Demo delivery') returning id into v_dn;
      insert into delivery_lines (tenant_id, delivery_id, line_no, product_id, qty, uom, qty_base)
      values (t.id, v_dn, 1, v_prod.id, 3, v_prod.uom, 3);
      perform lg_release_delivery(t.id, v_dn, null, true);
    end if;
  end loop;
end $$;
