-- 0299_logistics_inbound.sql -- Logistics L2: goods receipts, put-away, quality decision (design 3.5 and 6). Run after 0298.
-- Select-only for members; the lg_* functions are service_role only. Safe to run more than once.

create table if not exists goods_receipts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  ref text not null,
  type_id uuid references logistics_document_types(id) on delete set null,
  kind text not null default 'purchase' check (kind in ('purchase','customer_return','other')),
  status text not null default 'draft' check (status in ('expected','draft','posted','reversed','cancelled')),
  putaway_status text not null default 'none' check (putaway_status in ('none','open','done')),
  quality_status text not null default 'none' check (quality_status in ('none','on_hold','decided')),
  warehouse_id uuid not null,
  supplier_id uuid references suppliers(id) on delete set null,
  purchase_order_id uuid references purchase_orders(id) on delete set null,
  account_id uuid references accounts(id) on delete set null,
  delivery_id uuid,
  supplier_delivery_note text,
  expected_date date,
  received_date date,
  origin text not null default 'bpmsquare' check (origin in ('bpmsquare','erp')),
  erp_state text check (erp_state in ('sent','accepted','failed')),
  source_type text check (source_type in ('purchase_order','delivery','email','direct')),
  source_id uuid,
  note text,
  stock_document_id uuid,
  created_by uuid,
  posted_by uuid,
  posted_at timestamptz,
  custom_data jsonb,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, ref),
  foreign key (tenant_id, warehouse_id) references warehouses (tenant_id, id)
);
create index if not exists goods_receipts_po on goods_receipts (tenant_id, purchase_order_id);
alter table goods_receipts enable row level security;
drop policy if exists "goods_receipts: tenant read" on goods_receipts;
create policy "goods_receipts: tenant read" on goods_receipts for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists goods_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  receipt_id uuid not null,
  line_no int not null,
  purchase_order_line_id uuid references purchase_order_lines(id) on delete set null,
  delivery_line_id uuid,
  -- Null = a free text order line: it marks the order line received and posts no stock.
  product_id uuid,
  description text,
  qty_expected numeric(16,4),
  qty numeric(16,4) not null default 0 check (qty >= 0),
  uom text,
  qty_base numeric(16,4) not null default 0 check (qty_base >= 0),
  unit_cost numeric(16,6),
  batch_no text,
  mfg_date date,
  expiry_date date,
  batch_id uuid,
  to_quality boolean not null default false,
  qty_putaway_base numeric(16,4) not null default 0,
  qty_quality_open_base numeric(16,4) not null default 0,
  qty_blocked_base numeric(16,4) not null default 0,
  reason_id uuid references logistics_reasons(id) on delete set null,
  note text,
  unique (tenant_id, id),
  foreign key (tenant_id, receipt_id) references goods_receipts (tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references products (tenant_id, id),
  foreign key (tenant_id, batch_id) references stock_batches (tenant_id, id)
);
create index if not exists goods_receipt_lines_parent on goods_receipt_lines (tenant_id, receipt_id);
create index if not exists goods_receipt_lines_po on goods_receipt_lines (tenant_id, purchase_order_line_id);
alter table goods_receipt_lines enable row level security;
drop policy if exists "goods_receipt_lines: tenant read" on goods_receipt_lines;
create policy "goods_receipt_lines: tenant read" on goods_receipt_lines for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create or replace view purchase_order_line_receipts with (security_invoker = true) as
select l.tenant_id, l.purchase_order_line_id, sum(l.qty) as qty_received
  from goods_receipt_lines l
  join goods_receipts r on r.id = l.receipt_id and r.tenant_id = l.tenant_id and r.status = 'posted'
 where l.purchase_order_line_id is not null
 group by l.tenant_id, l.purchase_order_line_id;

-- purchase_order_lines.qty_received and the order status are a mirror of the posted receipts, so the existing order screens
-- keep reading right. under_pct: a line received within that shortfall counts as complete.
create or replace function lg_mirror_po(p_tenant uuid, p_po uuid, p_under numeric) returns void
language plpgsql security definer set search_path = public as $$
declare v_all boolean; v_any boolean;
begin
  if p_po is null or not exists (select 1 from purchase_orders where id = p_po and tenant_id = p_tenant) then
    return;
  end if;
  update purchase_order_lines l
     set qty_received = coalesce((select v.qty_received from purchase_order_line_receipts v where v.tenant_id = p_tenant and v.purchase_order_line_id = l.id), 0)
   where l.po_id = p_po and l.tenant_id = p_tenant;
  select coalesce(bool_and(qty_received >= qty_ordered * (1 - coalesce(p_under, 0) / 100)), false), coalesce(bool_or(qty_received > 0), false)
    into v_all, v_any from purchase_order_lines where po_id = p_po and tenant_id = p_tenant;
  update purchase_orders set status = case when v_all then 'received' when v_any then 'partially_received' else 'sent' end
   where id = p_po and tenant_id = p_tenant and status in ('draft','sent','partially_received','received');
end $$;
revoke all on function lg_mirror_po(uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function lg_mirror_po(uuid, uuid, numeric) to service_role;

create or replace function lg_post_receipt(p_tenant uuid, p_receipt_id uuid, p_user uuid, p_override boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_r record; r record; v_lines jsonb := '[]'::jsonb; v_set jsonb; v_over numeric; v_under numeric; v_hold boolean;
  v_bins record; v_batch uuid; v_exp date; v_quality boolean; v_prior numeric; v_type text; v_doc uuid; v_any_hold boolean := false;
begin
  select * into v_r from goods_receipts where id = p_receipt_id and tenant_id = p_tenant for update;
  if not found or v_r.status not in ('draft','expected') then
    raise exception using errcode = 'P0001', message = 'LG006: only an open receipt can be posted';
  end if;
  if not exists (select 1 from goods_receipt_lines where receipt_id = p_receipt_id and tenant_id = p_tenant and qty_base > 0) then
    raise exception using errcode = 'P0001', message = 'LG006: nothing was received';
  end if;
  if v_r.purchase_order_id is not null then
    -- Two receipts of one order post one after the other, so the over-receipt check cannot be passed twice.
    perform 1 from purchase_orders where id = v_r.purchase_order_id and tenant_id = p_tenant for update;
  end if;
  select settings into v_set from logistics_document_types where id = v_r.type_id and tenant_id = p_tenant;
  v_over := coalesce((v_set ->> 'over_pct')::numeric, 0);
  v_under := coalesce((v_set ->> 'under_pct')::numeric, 0);
  v_hold := coalesce((v_set ->> 'quality_hold')::boolean, false);
  select bins_enabled, receiving_bin_id into v_bins from warehouses where id = v_r.warehouse_id and tenant_id = p_tenant;

  for r in
    select l.*, p.track_batch, p.shelf_life_days, p.inspect_on_receipt, p.name as product_name,
           pl.qty_ordered
      from goods_receipt_lines l
      left join products p on p.id = l.product_id and p.tenant_id = p_tenant
      left join purchase_order_lines pl on pl.id = l.purchase_order_line_id and pl.tenant_id = p_tenant
     where l.receipt_id = p_receipt_id and l.tenant_id = p_tenant order by l.line_no
  loop
    if r.qty <= 0 then continue; end if;
    if r.purchase_order_line_id is not null and r.qty_ordered is not null and not p_override then
      select coalesce(sum(qty_received), 0) into v_prior from purchase_order_line_receipts
       where tenant_id = p_tenant and purchase_order_line_id = r.purchase_order_line_id;
      if v_prior + r.qty > r.qty_ordered * (1 + v_over / 100) then
        raise exception using errcode = 'P0001', message = 'LG010: more than ordered for ' || coalesce(r.description, r.product_name, 'a line');
      end if;
    end if;
    if r.product_id is null then continue; end if;

    v_batch := r.batch_id;
    if r.track_batch and v_batch is null then
      if nullif(trim(r.batch_no), '') is null then
        raise exception using errcode = 'P0001', message = 'LG004: ' || r.product_name || ' needs a batch';
      end if;
      v_exp := coalesce(r.expiry_date, case when r.shelf_life_days is not null then coalesce(v_r.received_date, current_date) + r.shelf_life_days end);
      insert into stock_batches (tenant_id, product_id, batch_no, mfg_date, expiry_date)
      values (p_tenant, r.product_id, trim(r.batch_no), r.mfg_date, v_exp)
      on conflict (tenant_id, product_id, batch_no) do nothing;
      select id into v_batch from stock_batches where tenant_id = p_tenant and product_id = r.product_id and batch_no = trim(r.batch_no);
    end if;
    v_quality := v_hold or coalesce(r.inspect_on_receipt, false) or r.to_quality;
    v_any_hold := v_any_hold or v_quality;
    v_type := case v_r.kind when 'purchase' then 'RCV_PO' when 'customer_return' then 'RET_CUST' else 'RCV_OTHER' end;
    update goods_receipt_lines set batch_id = v_batch, qty_quality_open_base = case when v_quality then qty_base else 0 end
     where id = r.id and tenant_id = p_tenant;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'movement_type', v_type, 'direction', 1, 'product_id', r.product_id, 'qty', r.qty_base, 'warehouse_id', v_r.warehouse_id,
      'bin_id', case when v_bins.bins_enabled then v_bins.receiving_bin_id end, 'batch_id', v_batch, 'unit_cost', r.unit_cost,
      'stock_status', case when v_quality then 'quality' else 'available' end, 'reason_id', r.reason_id,
      'source_line_type', 'receipt_line', 'source_line_id', r.id));
  end loop;

  if jsonb_array_length(v_lines) > 0 then
    v_doc := lg_post(p_tenant, jsonb_build_object('source_type', 'goods_receipt', 'source_id', v_r.id,
      'posting_date', coalesce(v_r.received_date, current_date), 'note', v_r.note, 'posted_by', p_user), v_lines);
  end if;
  update goods_receipts set status = 'posted', stock_document_id = v_doc, posted_by = p_user, posted_at = now(),
    received_date = coalesce(received_date, current_date),
    putaway_status = case when v_bins.bins_enabled and v_doc is not null then 'open' else 'none' end,
    quality_status = case when v_any_hold then 'on_hold' else 'none' end, updated_at = now()
   where id = v_r.id and tenant_id = p_tenant;
  perform lg_mirror_po(p_tenant, v_r.purchase_order_id, v_under);
  return v_doc;
end $$;
revoke all on function lg_post_receipt(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function lg_post_receipt(uuid, uuid, uuid, boolean) to service_role;

create or replace function lg_reverse_receipt(p_tenant uuid, p_receipt_id uuid, p_user uuid, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_r record; v_under numeric; v_doc uuid;
begin
  select * into v_r from goods_receipts where id = p_receipt_id and tenant_id = p_tenant for update;
  if not found or v_r.status <> 'posted' then
    raise exception using errcode = 'P0001', message = 'LG006: only a posted receipt can be reversed';
  end if;
  if exists (select 1 from goods_receipt_lines where receipt_id = p_receipt_id and tenant_id = p_tenant and (qty_putaway_base > 0 or qty_blocked_base > 0))
     or v_r.quality_status = 'decided' then
    raise exception using errcode = 'P0001', message = 'LG006: part of this receipt was already put away or decided';
  end if;
  if v_r.stock_document_id is not null then
    v_doc := lg_reverse(p_tenant, v_r.stock_document_id, p_user, p_note);
  end if;
  update goods_receipts set status = 'reversed', putaway_status = 'none', quality_status = 'none', updated_at = now() where id = v_r.id and tenant_id = p_tenant;
  select coalesce((settings ->> 'under_pct')::numeric, 0) into v_under from logistics_document_types where id = v_r.type_id and tenant_id = p_tenant;
  perform lg_mirror_po(p_tenant, v_r.purchase_order_id, coalesce(v_under, 0));
  return v_doc;
end $$;
revoke all on function lg_reverse_receipt(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function lg_reverse_receipt(uuid, uuid, uuid, text) to service_role;

-- p_moves: [{"line_id": "...", "bin_id": "...", "qty": base units}]. Held and blocked quantity stays in receiving.
create or replace function lg_putaway(p_tenant uuid, p_receipt_id uuid, p_user uuid, p_moves jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_r record; v_from uuid; m jsonb; l record; v_qty numeric; v_lines jsonb := '[]'::jsonb; v_pair int := 0; v_doc uuid;
begin
  select * into v_r from goods_receipts where id = p_receipt_id and tenant_id = p_tenant for update;
  if not found or v_r.status <> 'posted' or v_r.putaway_status <> 'open' then
    raise exception using errcode = 'P0001', message = 'LG006: nothing to put away on this receipt';
  end if;
  select receiving_bin_id into v_from from warehouses where id = v_r.warehouse_id and tenant_id = p_tenant;
  for m in select * from jsonb_array_elements(p_moves) loop
    select * into l from goods_receipt_lines where id = (m ->> 'line_id')::uuid and receipt_id = p_receipt_id and tenant_id = p_tenant for update;
    v_qty := (m ->> 'qty')::numeric;
    if not found or l.product_id is null or v_qty is null or v_qty <= 0
       or v_qty > l.qty_base - l.qty_putaway_base - l.qty_quality_open_base - l.qty_blocked_base then
      raise exception using errcode = 'P0001', message = 'LG006: that quantity cannot be put away';
    end if;
    if (m ->> 'bin_id')::uuid = v_from then
      raise exception using errcode = 'P0001', message = 'LG003: choose a bin other than the receiving bin';
    end if;
    v_pair := v_pair + 1;
    v_lines := v_lines
      || jsonb_build_array(jsonb_build_object('movement_type', 'TRF_OUT', 'direction', -1, 'product_id', l.product_id, 'qty', v_qty,
           'warehouse_id', v_r.warehouse_id, 'bin_id', v_from, 'batch_id', l.batch_id, 'pair_no', v_pair, 'source_line_type', 'receipt_line', 'source_line_id', l.id))
      || jsonb_build_array(jsonb_build_object('movement_type', 'TRF_IN', 'direction', 1, 'product_id', l.product_id, 'qty', v_qty,
           'warehouse_id', v_r.warehouse_id, 'bin_id', (m ->> 'bin_id')::uuid, 'batch_id', l.batch_id, 'pair_no', v_pair, 'source_line_type', 'receipt_line', 'source_line_id', l.id));
    update goods_receipt_lines set qty_putaway_base = qty_putaway_base + v_qty where id = l.id and tenant_id = p_tenant;
  end loop;
  v_doc := lg_post(p_tenant, jsonb_build_object('source_type', 'putaway', 'source_id', v_r.id, 'posted_by', p_user), v_lines);
  update goods_receipts set updated_at = now(),
    putaway_status = case when exists (select 1 from goods_receipt_lines x where x.receipt_id = v_r.id and x.tenant_id = p_tenant and x.product_id is not null
                          and x.qty_base - x.qty_putaway_base - x.qty_blocked_base > 0) then 'open' else 'done' end
   where id = v_r.id and tenant_id = p_tenant;
  return v_doc;
end $$;
revoke all on function lg_putaway(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function lg_putaway(uuid, uuid, uuid, jsonb) to service_role;

-- p_decisions: [{"line_id": "...", "action": "accept"|"block", "qty": base units}].
create or replace function lg_quality(p_tenant uuid, p_receipt_id uuid, p_user uuid, p_decisions jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_r record; v_from uuid; d jsonb; l record; v_qty numeric; v_to text; v_lines jsonb := '[]'::jsonb; v_pair int := 0; v_doc uuid;
begin
  select * into v_r from goods_receipts where id = p_receipt_id and tenant_id = p_tenant for update;
  if not found or v_r.status <> 'posted' or v_r.quality_status <> 'on_hold' then
    raise exception using errcode = 'P0001', message = 'LG006: nothing is waiting for a quality decision';
  end if;
  select case when bins_enabled then receiving_bin_id end into v_from from warehouses where id = v_r.warehouse_id and tenant_id = p_tenant;
  for d in select * from jsonb_array_elements(p_decisions) loop
    select * into l from goods_receipt_lines where id = (d ->> 'line_id')::uuid and receipt_id = p_receipt_id and tenant_id = p_tenant for update;
    v_qty := (d ->> 'qty')::numeric;
    v_to := case d ->> 'action' when 'accept' then 'available' when 'block' then 'blocked' end;
    if not found or v_to is null or v_qty is null or v_qty <= 0 or v_qty > l.qty_quality_open_base then
      raise exception using errcode = 'P0001', message = 'LG006: that decision does not fit the held quantity';
    end if;
    v_pair := v_pair + 1;
    v_lines := v_lines
      || jsonb_build_array(jsonb_build_object('movement_type', 'STS_OUT', 'direction', -1, 'product_id', l.product_id, 'qty', v_qty, 'warehouse_id', v_r.warehouse_id,
           'bin_id', v_from, 'batch_id', l.batch_id, 'stock_status', 'quality', 'pair_no', v_pair, 'source_line_type', 'receipt_line', 'source_line_id', l.id))
      || jsonb_build_array(jsonb_build_object('movement_type', 'STS_IN', 'direction', 1, 'product_id', l.product_id, 'qty', v_qty, 'warehouse_id', v_r.warehouse_id,
           'bin_id', v_from, 'batch_id', l.batch_id, 'stock_status', v_to, 'pair_no', v_pair, 'source_line_type', 'receipt_line', 'source_line_id', l.id));
    update goods_receipt_lines set qty_quality_open_base = qty_quality_open_base - v_qty,
      qty_blocked_base = qty_blocked_base + case when v_to = 'blocked' then v_qty else 0 end where id = l.id and tenant_id = p_tenant;
  end loop;
  v_doc := lg_post(p_tenant, jsonb_build_object('source_type', 'quality', 'source_id', v_r.id, 'posted_by', p_user), v_lines);
  update goods_receipts set updated_at = now(),
    quality_status = case when exists (select 1 from goods_receipt_lines x where x.receipt_id = v_r.id and x.tenant_id = p_tenant and x.qty_quality_open_base > 0)
                          then 'on_hold' else 'decided' end
   where id = v_r.id and tenant_id = p_tenant;
  return v_doc;
end $$;
revoke all on function lg_quality(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function lg_quality(uuid, uuid, uuid, jsonb) to service_role;
