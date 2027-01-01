-- Acceptance checks of the stock functions (docs/design/logistics.md). Run after 0296-0304 in the SQL editor, on any
-- database with a demo workspace. It works inside one block that ALWAYS ends with an error, so nothing is kept:
--   "LOGISTICS CHECK PASSED (nothing was kept)"  = all good
--   "CHECK n FAILED: ..." or any other error     = tell the developer
-- Not covered here because it needs two sessions: two scraps of 60 from 100 at the same moment (only one may succeed).

do $$
declare
  gr uuid; dn uuid; dl uuid; acc uuid; res jsonb; sp uuid; rcl uuid; cr uuid;
  t uuid; wa uuid; wb uuid; p uuid; q uuid; item uuid; j uuid; j3 uuid; tr uuid; c uuid; n int; v numeric; v2 numeric; v3 numeric;

begin
  select id into t from tenants where is_demo order by created_at limit 1;
  if t is null then raise exception 'No demo workspace found'; end if;
  update tenants set features = coalesce(features, '{}'::jsonb) || '{"logistics": true}'::jsonb,
                     config = coalesce(config, '{}'::jsonb) #- '{logistics,stock_owner}' where id = t;

  insert into warehouses (tenant_id, code, name) values (t, 'ZZCHKA', 'Check A') returning id into wa;
  insert into warehouses (tenant_id, code, name) values (t, 'ZZCHKB', 'Check B') returning id into wb;
  insert into products (tenant_id, name, status, stock_managed, uom) values (t, 'ZZ check item P', 'active', true, 'Nos') returning id into p;
  insert into products (tenant_id, name, status, stock_managed, uom) values (t, 'ZZ check item Q', 'active', true, 'Nos') returning id into q;
  insert into inventory_items (tenant_id, name, qty_on_hand, product_id) values (t, 'ZZ check item P', 0, p) returning id into item;

  -- 1: opening 100 @ 5
  insert into stock_journals (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-J1', 'opening', wa) returning id into j;
  insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, qty_base, unit_cost) values (t, j, 1, p, 100, 100, 5);
  perform lg_post_journal(t, j, null);
  select coalesce(sum(qty), 0) into v from stock_balances where tenant_id = t and product_id = p;
  select value, avg_cost into v2, v3 from stock_valuation where tenant_id = t and product_id = p;
  if v <> 100 or v2 <> 500 or v3 <> 5 then raise exception 'CHECK 1 FAILED: balance %, value %, average %', v, v2, v3; end if;
  select qty_on_hand into v from inventory_items where id = item;
  if v <> 100 then raise exception 'CHECK 1 FAILED: the Inventory mirror shows %', v; end if;

  -- 2: scrap 30
  insert into stock_journals (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-J2', 'scrap', wa) returning id into j;
  insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, qty_base) values (t, j, 1, p, 30, 30);
  perform lg_post_journal(t, j, null);
  select qty, value into v, v2 from stock_valuation where tenant_id = t and product_id = p;
  if v <> 70 or v2 <> 350 then raise exception 'CHECK 2 FAILED: quantity %, value %', v, v2; end if;

  -- 3: receipt 50 @ 8
  insert into stock_journals (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-J3', 'other_receipt', wa) returning id into j3;
  insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, qty_base, unit_cost) values (t, j3, 1, p, 50, 50, 8);
  perform lg_post_journal(t, j3, null);
  select avg_cost into v from stock_valuation where tenant_id = t and product_id = p;
  if round(v, 2) <> 6.25 then raise exception 'CHECK 3 FAILED: average %', v; end if;

  -- 4: scrap more than there is
  insert into stock_journals (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-J4', 'scrap', wa) returning id into j;
  insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, qty_base) values (t, j, 1, p, 200, 200);
  begin
    perform lg_post_journal(t, j, null);
    raise exception 'CHECK 4 FAILED: 200 were scrapped from 120';
  exception when others then
    if sqlerrm not like 'LG001%' then raise; end if;
  end;

  -- 6: one-step transfer of 20
  select value into v2 from stock_valuation where tenant_id = t and product_id = p;
  insert into stock_transfers (tenant_id, ref, from_warehouse_id, to_warehouse_id, two_step) values (t, 'ZZ-T1', wa, wb, false) returning id into tr;
  insert into stock_transfer_lines (tenant_id, transfer_id, line_no, product_id, qty, qty_base) values (t, tr, 1, p, 20, 20);
  perform lg_post_transfer(t, tr, 'ship', null);
  select coalesce(sum(qty), 0) into v from stock_balances where tenant_id = t and product_id = p and warehouse_id = wb and stock_status = 'available';
  select value into v3 from stock_valuation where tenant_id = t and product_id = p;
  if v <> 20 or v2 <> v3 then raise exception 'CHECK 6 FAILED: received %, value % then %', v, v2, v3; end if;

  -- 7: two-step transfer of 20
  insert into stock_transfers (tenant_id, ref, from_warehouse_id, to_warehouse_id, two_step) values (t, 'ZZ-T2', wa, wb, true) returning id into tr;
  insert into stock_transfer_lines (tenant_id, transfer_id, line_no, product_id, qty, qty_base) values (t, tr, 1, p, 20, 20);
  perform lg_post_transfer(t, tr, 'ship', null);
  select in_transit, available into v, v2 from stock_availability where tenant_id = t and product_id = p and warehouse_id = wb;
  if v <> 20 or v2 <> 20 then raise exception 'CHECK 7 FAILED: in transit %, available %', v, v2; end if;
  perform lg_post_transfer(t, tr, 'receive', null);
  select available into v from stock_availability where tenant_id = t and product_id = p and warehouse_id = wb;
  if v <> 40 then raise exception 'CHECK 7 FAILED: available after receipt %', v; end if;

  -- 8: a frozen count blocks postings and books +3 / -2
  insert into stock_journals (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-J5', 'opening', wa) returning id into j;
  insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, qty_base, unit_cost) values (t, j, 1, q, 10, 10, 2);
  perform lg_post_journal(t, j, null);
  insert into stock_counts (tenant_id, ref, warehouse_id, freeze_stock) values (t, 'ZZ-C1', wa, true) returning id into c;
  perform lg_start_count(t, c, null);
  insert into stock_journals (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-J6', 'scrap', wa) returning id into j;
  insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, qty_base) values (t, j, 1, p, 1, 1);
  begin
    perform lg_post_journal(t, j, null);
    raise exception 'CHECK 8 FAILED: a frozen item was posted';
  exception when others then
    if sqlerrm not like 'LG005%' then raise; end if;
  end;
  update stock_count_lines set counted_qty = book_qty + 3 where count_id = c and product_id = p;
  update stock_count_lines set counted_qty = book_qty - 2 where count_id = c and product_id = q;
  update stock_counts set status = 'review' where id = c;
  perform lg_post_count(t, c, null);
  select coalesce(sum(qty) filter (where movement_type = 'CNT_GAIN'), 0), coalesce(sum(qty) filter (where movement_type = 'CNT_LOSS'), 0)
    into v, v2 from stock_movements where tenant_id = t and product_id in (p, q);
  if v <> 3 or v2 <> 2 then raise exception 'CHECK 8 FAILED: gain %, loss %', v, v2; end if;

  -- 9: reversing restores to the cent, once only
  select qty, value into v, v2 from stock_valuation where tenant_id = t and product_id = q;
  insert into stock_journals (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-J7', 'other_receipt', wa) returning id into j;
  insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, qty_base, unit_cost) values (t, j, 1, q, 7, 7, 3.333);
  perform lg_post_journal(t, j, null);
  perform lg_reverse_journal(t, j, null, 'check');
  if exists (select 1 from stock_valuation where tenant_id = t and product_id = q and (qty <> v or value <> v2)) then
    raise exception 'CHECK 9 FAILED: the reversal did not restore quantity and value';
  end if;
  begin
    perform lg_reverse_journal(t, j, null, 'again');
    raise exception 'CHECK 9 FAILED: reversed twice';
  exception when others then
    if sqlerrm not like 'LG0%' then raise; end if;
  end;

  -- 10: members may neither write the tables nor call the functions
  select count(*) into n from pg_policies where schemaname = 'public' and cmd <> 'SELECT'
     and (tablename like 'stock\_%' or tablename like 'deliver%' or tablename like 'goods\_receipt%' or tablename in ('warehouses','warehouse_bins','product_uoms','carriers','logistics_reasons','logistics_document_types'));
  if n <> 0 then raise exception 'CHECK 10 FAILED: % write policies', n; end if;
  select count(*) into n from pg_proc where proname like 'lg\_%' and pronamespace = 'public'::regnamespace
     and (has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute'));
  if n <> 0 then raise exception 'CHECK 10 FAILED: % functions are callable by members', n; end if;

  -- 13: the unit cannot change while there is stock
  begin
    update products set uom = 'Box' where id = p;
    raise exception 'CHECK 13 FAILED: the unit changed with stock on hand';
  exception when others then
    if sqlerrm not like 'LG006%' then raise; end if;
  end;

  -- the old Inventory counter refuses while Logistics is on
  begin
    perform adjust_inventory_qty(t, item, 1, 'adjustment', 'manual', null, null, null);
    raise exception 'CHECK 14 FAILED: the old counter was written';
  exception when others then
    if sqlerrm not like 'LG008%' then raise; end if;
  end;

  -- 15: receive 30, hold them for quality, accept
  insert into goods_receipts (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-GR1', 'other', wa) returning id into gr;
  insert into goods_receipt_lines (tenant_id, receipt_id, line_no, product_id, qty, qty_base, unit_cost, to_quality) values (t, gr, 1, p, 30, 30, 6, true) returning id into dl;
  select coalesce(sum(available), 0) into v from stock_availability where tenant_id = t and product_id = p and warehouse_id = wa;
  perform lg_post_receipt(t, gr, null, false);
  select coalesce(sum(available), 0) into v2 from stock_availability where tenant_id = t and product_id = p and warehouse_id = wa;
  if v2 <> v then raise exception 'CHECK 15 FAILED: held stock is available (% then %)', v, v2; end if;
  perform lg_quality(t, gr, null, jsonb_build_array(jsonb_build_object('line_id', dl, 'action', 'accept', 'qty', 30)));
  select coalesce(sum(available), 0) into v2 from stock_availability where tenant_id = t and product_id = p and warehouse_id = wa;
  if v2 <> v + 30 then raise exception 'CHECK 15 FAILED: accepted stock is not available'; end if;

  -- 16: release asks too much, then ships what was asked, and reverses
  select id into acc from accounts where tenant_id = t limit 1;
  insert into deliveries (tenant_id, ref, kind, warehouse_id, account_id) values (t, 'ZZ-DN1', 'no_order', wa, acc) returning id into dn;
  insert into delivery_lines (tenant_id, delivery_id, line_no, product_id, qty, qty_base) values (t, dn, 1, p, 100000, 100000) returning id into dl;
  res := lg_release_delivery(t, dn, null, false);
  if (res ->> 'released')::boolean then raise exception 'CHECK 16 FAILED: released more than there is'; end if;
  update delivery_lines set qty = 5, qty_base = 5 where id = dl;
  select coalesce(sum(qty), 0) into v from stock_balances where tenant_id = t and product_id = p;
  perform lg_post_goods_issue(t, dn, null);
  select coalesce(sum(qty), 0), coalesce(sum(allocated_qty), 0) into v2, v3 from stock_balances where tenant_id = t and product_id = p;
  if v2 <> v - 5 or v3 <> 0 then raise exception 'CHECK 16 FAILED: stock %, still allocated %', v2, v3; end if;
  perform lg_reverse_goods_issue(t, dn, null, 'check');
  select coalesce(sum(qty), 0) into v2 from stock_balances where tenant_id = t and product_id = p;
  if v2 <> v then raise exception 'CHECK 16 FAILED: the reversal did not restore the stock'; end if;
  perform lg_cancel_delivery(t, dn);
  select coalesce(sum(allocated_qty), 0) into v from stock_balances where tenant_id = t and product_id = p;
  select count(*) into n from stock_reservations where tenant_id = t and product_id = p and status = 'active';
  if v <> 0 or n <> 0 then raise exception 'CHECK 16 FAILED: cancel left % allocated, % reservations', v, n; end if;

  -- 17: more cannot come back than was delivered
  insert into deliveries (tenant_id, ref, kind, warehouse_id, account_id) values (t, 'ZZ-DN2', 'no_order', wa, acc) returning id into dn;
  insert into delivery_lines (tenant_id, delivery_id, line_no, product_id, qty, qty_base) values (t, dn, 1, p, 2, 2) returning id into dl;
  perform lg_post_goods_issue(t, dn, null);
  insert into goods_receipts (tenant_id, ref, kind, warehouse_id, delivery_id) values (t, 'ZZ-CR1', 'customer_return', wa, dn) returning id into cr;
  insert into goods_receipt_lines (tenant_id, receipt_id, line_no, delivery_line_id, product_id, qty, qty_base, unit_cost) values (t, cr, 1, dl, p, 3, 3, 5);
  begin
    perform lg_post_receipt(t, cr, null, false);
    raise exception 'CHECK 17 FAILED: returned more than delivered';
  exception when others then
    if sqlerrm not like 'LG010%' then raise; end if;
  end;

  -- 18: serial numbers come in once and go out once
  insert into products (tenant_id, name, status, stock_managed, uom, track_serial) values (t, 'ZZ check serial', 'active', true, 'Nos', true) returning id into sp;
  insert into stock_journals (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-J9', 'opening', wa) returning id into j;
  insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, qty_base, unit_cost, serials) values (t, j, 1, sp, 2, 2, 1, array['S1']) returning id into rcl;
  begin
    perform lg_post_journal(t, j, null);
    raise exception 'CHECK 18 FAILED: posted with a serial number missing';
  exception when others then
    if sqlerrm not like 'LG006%' then raise; end if;
  end;
  update stock_journal_lines set serials = array['S1','S2'] where id = rcl;
  perform lg_post_journal(t, j, null);
  insert into stock_journals (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-J10', 'scrap', wa) returning id into j;
  insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, qty_base, serials) values (t, j, 1, sp, 1, 1, array['S1']);
  perform lg_post_journal(t, j, null);
  insert into stock_journals (tenant_id, ref, kind, warehouse_id) values (t, 'ZZ-J11', 'scrap', wa) returning id into j;
  insert into stock_journal_lines (tenant_id, journal_id, line_no, product_id, qty, qty_base, serials) values (t, j, 1, sp, 1, 1, array['S1']);
  begin
    perform lg_post_journal(t, j, null);
    raise exception 'CHECK 18 FAILED: a serial number was issued twice';
  exception when others then
    if sqlerrm not like 'LG006%' then raise; end if;
  end;

  -- 19: the valuation of today equals the ledger
  select coalesce(sum(value), 0) into v from stock_movements where tenant_id = t;
  select coalesce(sum(value), 0) into v2 from lg_valuation_at(t, current_date);
  if v <> v2 then raise exception 'CHECK 19 FAILED: ledger %, valuation %', v, v2; end if;

  raise exception 'LOGISTICS CHECK PASSED (nothing was kept)';
end $$;
