-- 0300_logistics_outbound.sql -- Logistics L3: deliveries, pick, pack, goods issue (design 3.6 and 7). Run after 0299.
-- Select-only for members; the lg_* functions are service_role only. Safe to run more than once. Invoices are 0301.

create table if not exists deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  ref text not null,
  type_id uuid references logistics_document_types(id) on delete set null,
  kind text not null default 'standard' check (kind in ('standard','no_order','supplier_return')),
  status text not null default 'draft' check (status in ('draft','released','picked','packed','shipped','delivered','cancelled')),
  warehouse_id uuid not null,
  account_id uuid references accounts(id) on delete restrict,
  contact_id uuid references contacts(id) on delete set null,
  supplier_id uuid references suppliers(id) on delete set null,
  sales_order_id uuid references sales_orders(id) on delete restrict,
  goods_receipt_id uuid,
  ship_to jsonb,
  planned_date date,
  carrier_id uuid references carriers(id) on delete set null,
  tracking_no text,
  vehicle_no text,
  driver_name text,
  driver_phone text,
  shipped_at timestamptz,
  delivered_at timestamptz,
  pod_name text,
  pod_note text,
  total_weight_kg numeric(12,3),
  package_count int,
  origin text not null default 'bpmsquare' check (origin in ('bpmsquare','erp')),
  erp_state text check (erp_state in ('sent','accepted','failed')),
  source_type text check (source_type in ('sales_order','goods_receipt','email','direct')),
  source_id uuid,
  note text,
  stock_document_id uuid,
  created_by uuid,
  posted_by uuid,
  sent_at timestamptz,
  custom_data jsonb,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, ref),
  foreign key (tenant_id, warehouse_id) references warehouses (tenant_id, id)
);
create index if not exists deliveries_order on deliveries (tenant_id, sales_order_id);
alter table deliveries enable row level security;
drop policy if exists "deliveries: tenant read" on deliveries;
create policy "deliveries: tenant read" on deliveries for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists delivery_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  delivery_id uuid not null,
  line_no int not null,
  sales_order_line_id uuid references sales_order_lines(id) on delete restrict,
  product_id uuid not null,
  description text,
  qty numeric(16,4) not null check (qty > 0),
  uom text,
  qty_base numeric(16,4) not null check (qty_base > 0),
  qty_picked_base numeric(16,4) not null default 0,
  qty_shipped_base numeric(16,4) not null default 0,
  short_reason_id uuid references logistics_reasons(id) on delete set null,
  unit_cost numeric(16,6),
  note text,
  unique (tenant_id, id),
  foreign key (tenant_id, delivery_id) references deliveries (tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references products (tenant_id, id)
);
create index if not exists delivery_lines_parent on delivery_lines (tenant_id, delivery_id);
create index if not exists delivery_lines_order on delivery_lines (tenant_id, sales_order_line_id);
alter table delivery_lines enable row level security;
drop policy if exists "delivery_lines: tenant read" on delivery_lines;
create policy "delivery_lines: tenant read" on delivery_lines for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists delivery_picks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  delivery_id uuid not null,
  delivery_line_id uuid not null,
  product_id uuid not null,
  bin_id uuid,
  batch_id uuid,
  qty_planned_base numeric(16,4) not null check (qty_planned_base > 0),
  qty_picked_base numeric(16,4),
  status text not null default 'open' check (status in ('open','confirmed','cancelled')),
  picked_by uuid,
  picked_at timestamptz,
  seq int not null default 0,
  foreign key (tenant_id, delivery_id) references deliveries (tenant_id, id) on delete cascade,
  foreign key (tenant_id, delivery_line_id) references delivery_lines (tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references products (tenant_id, id),
  foreign key (tenant_id, bin_id) references warehouse_bins (tenant_id, id),
  foreign key (tenant_id, batch_id) references stock_batches (tenant_id, id)
);
create index if not exists delivery_picks_parent on delivery_picks (tenant_id, delivery_id);
create index if not exists delivery_picks_open on delivery_picks (tenant_id, product_id) where status = 'open';
alter table delivery_picks enable row level security;
drop policy if exists "delivery_picks: tenant read" on delivery_picks;
create policy "delivery_picks: tenant read" on delivery_picks for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists delivery_packages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  delivery_id uuid not null,
  package_no int not null,
  kind text not null default 'carton' check (kind in ('carton','pallet','crate','loose')),
  length_cm numeric(8,2),
  width_cm numeric(8,2),
  height_cm numeric(8,2),
  gross_weight_kg numeric(10,3),
  label_code text,
  unique (tenant_id, id),
  unique (delivery_id, package_no),
  foreign key (tenant_id, delivery_id) references deliveries (tenant_id, id) on delete cascade
);
alter table delivery_packages enable row level security;
drop policy if exists "delivery_packages: tenant read" on delivery_packages;
create policy "delivery_packages: tenant read" on delivery_packages for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists delivery_package_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  package_id uuid not null,
  delivery_line_id uuid not null,
  batch_id uuid,
  qty_base numeric(16,4) not null check (qty_base > 0),
  foreign key (tenant_id, package_id) references delivery_packages (tenant_id, id) on delete cascade,
  foreign key (tenant_id, delivery_line_id) references delivery_lines (tenant_id, id) on delete cascade
);
alter table delivery_package_items enable row level security;
drop policy if exists "delivery_package_items: tenant read" on delivery_package_items;
create policy "delivery_package_items: tenant read" on delivery_package_items for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

alter table sales_orders add column if not exists warehouse_id uuid references warehouses(id) on delete set null;

-- Where a sales order stands after goods issues: completed when every stock line has been shipped in full.
create or replace function lg_order_spine(p_tenant uuid, p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_any boolean; v_open boolean;
begin
  if p_order is null then return; end if;
  select coalesce(bool_or(s.shipped > 0), false), coalesce(bool_or(s.shipped < s.ordered), false) into v_any, v_open
  from (
    select sol.id, sol.qty as ordered,
           coalesce((select sum(dl.qty * dl.qty_shipped_base / dl.qty_base) from delivery_lines dl
                      join deliveries d on d.id = dl.delivery_id and d.tenant_id = p_tenant and d.status in ('shipped','delivered')
                     where dl.tenant_id = p_tenant and dl.sales_order_line_id = sol.id), 0) as shipped
      from sales_order_lines sol
      join products p on p.id = sol.product_id and p.tenant_id = p_tenant and p.stock_managed
     where sol.order_id = p_order and sol.tenant_id = p_tenant
  ) s;
  update sales_orders set spine = case when v_any and not v_open then 'completed' when v_any then 'in_progress' else 'open' end, updated_at = now()
   where id = p_order and tenant_id = p_tenant and status = 'confirmed';
end $$;
revoke all on function lg_order_spine(uuid, uuid) from public, anon, authenticated;
grant execute on function lg_order_spine(uuid, uuid) to service_role;

-- Reserves every line and writes the pick proposal. Releases nothing when a line is short, unless p_allow_partial, which cuts
-- lines to what is there. Returns {"released": bool, "shortfalls": [{"line_id", "short"}]} (short in the base unit).
create or replace function lg_release_delivery(p_tenant uuid, p_delivery_id uuid, p_user uuid, p_allow_partial boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_d record; l record; b record; v_short jsonb := '[]'::jsonb; v_free numeric; v_sol_res numeric; v_take numeric; v_left numeric; v_pick numeric;
  v_used jsonb := '{}'::jsonb; v_key text; v_seq int := 0; v_ordered numeric; v_planned numeric; v_bins boolean;
begin
  select * into v_d from deliveries where id = p_delivery_id and tenant_id = p_tenant for update;
  if not found or v_d.status <> 'draft' then
    raise exception using errcode = 'P0001', message = 'LG006: only a draft delivery can be released';
  end if;
  if (select config -> 'logistics' ->> 'stock_owner' from tenants where id = p_tenant) = 'erp' then
    raise exception using errcode = 'P0001', message = 'LG008: the ERP keeps the stock of this workspace';
  end if;
  if not exists (select 1 from delivery_lines where delivery_id = p_delivery_id and tenant_id = p_tenant) then
    raise exception using errcode = 'P0001', message = 'LG006: the delivery has no lines';
  end if;
  select bins_enabled into v_bins from warehouses where id = v_d.warehouse_id and tenant_id = p_tenant;
  -- Same lock order as lg_post: items in id order.
  for l in select distinct product_id from delivery_lines where delivery_id = p_delivery_id and tenant_id = p_tenant order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':' || l.product_id::text, 0));
  end loop;
  if v_d.sales_order_id is not null then
    perform 1 from sales_orders where id = v_d.sales_order_id and tenant_id = p_tenant and status = 'confirmed' for update;
    if not found then
      raise exception using errcode = 'P0001', message = 'LG006: the sales order is not confirmed';
    end if;
  end if;

  -- First pass: what each line can get, without changing anything.
  for l in select dl.*, p.name as product_name from delivery_lines dl join products p on p.id = dl.product_id and p.tenant_id = p_tenant
            where dl.delivery_id = p_delivery_id and dl.tenant_id = p_tenant order by dl.line_no loop
    if l.sales_order_line_id is not null then
      select qty into v_ordered from sales_order_lines where id = l.sales_order_line_id and tenant_id = p_tenant and order_id = v_d.sales_order_id;
      if v_ordered is null then
        raise exception using errcode = 'P0001', message = 'LG006: a line does not belong to the sales order';
      end if;
      select coalesce(sum(x.qty), 0) into v_planned from delivery_lines x join deliveries d on d.id = x.delivery_id and d.tenant_id = p_tenant and d.status <> 'cancelled'
       where x.tenant_id = p_tenant and x.sales_order_line_id = l.sales_order_line_id;
      if v_planned > v_ordered then
        raise exception using errcode = 'P0001', message = 'LG006: more than ordered for ' || l.product_name;
      end if;
    end if;
    select coalesce(sum(available), 0) into v_free from stock_availability where tenant_id = p_tenant and product_id = l.product_id and warehouse_id = v_d.warehouse_id;
    select coalesce(sum(qty), 0) into v_sol_res from stock_reservations
     where tenant_id = p_tenant and source_type = 'sales_order_line' and source_id = l.sales_order_line_id and status = 'active' and warehouse_id = v_d.warehouse_id;
    v_key := l.product_id::text;
    v_take := greatest(least(l.qty_base, v_free + v_sol_res - coalesce((v_used ->> v_key)::numeric, 0)), 0);
    v_used := v_used || jsonb_build_object(v_key, coalesce((v_used ->> v_key)::numeric, 0) + v_take);
    if v_take < l.qty_base then
      v_short := v_short || jsonb_build_array(jsonb_build_object('line_id', l.id, 'name', l.product_name, 'short', l.qty_base - v_take));
    end if;
  end loop;
  if jsonb_array_length(v_short) > 0 and not p_allow_partial then
    return jsonb_build_object('released', false, 'shortfalls', v_short);
  end if;

  for l in select dl.*, p.name as product_name from delivery_lines dl join products p on p.id = dl.product_id and p.tenant_id = p_tenant
            where dl.delivery_id = p_delivery_id and dl.tenant_id = p_tenant order by dl.line_no loop
    -- The order line's own reservation is handed over to the delivery line.
    v_sol_res := 0;
    if l.sales_order_line_id is not null then
      select coalesce(sum(qty), 0) into v_sol_res from stock_reservations
       where tenant_id = p_tenant and source_type = 'sales_order_line' and source_id = l.sales_order_line_id and status = 'active';
      perform lg_release(p_tenant, 'sales_order_line', l.sales_order_line_id);
    end if;
    v_take := lg_reserve(p_tenant, 'delivery_line', l.id, l.product_id, v_d.warehouse_id, l.qty_base, p_user);
    if v_take > 0 then
      update stock_reservations set stage = 'picking' where tenant_id = p_tenant and source_type = 'delivery_line' and source_id = l.id and status = 'active';
    end if;
    if v_sol_res > v_take then
      perform lg_reserve(p_tenant, 'sales_order_line', l.sales_order_line_id, l.product_id, v_d.warehouse_id, v_sol_res - v_take, p_user);
    end if;
    if v_take = 0 then
      delete from delivery_lines where id = l.id and tenant_id = p_tenant;
      continue;
    end if;
    if v_take < l.qty_base then
      update delivery_lines set qty_base = v_take, qty = round(qty * v_take / qty_base, 4) where id = l.id and tenant_id = p_tenant;
    end if;

    -- Pick proposal: earliest expiry first, then walk order.
    v_left := v_take;
    for b in
      select sb.bin_id, sb.batch_id, sb.qty - sb.allocated_qty
               - coalesce((select sum(k.qty_planned_base) from delivery_picks k
                            where k.tenant_id = p_tenant and k.status = 'open' and k.product_id = sb.product_id
                              and k.bin_id is not distinct from sb.bin_id and k.batch_id is not distinct from sb.batch_id
                              and exists (select 1 from deliveries d where d.id = k.delivery_id and d.warehouse_id = sb.warehouse_id)), 0) as free
        from stock_balances sb
        left join stock_batches bt on bt.id = sb.batch_id and bt.tenant_id = p_tenant
        left join warehouse_bins wb on wb.id = sb.bin_id and wb.tenant_id = p_tenant
       where sb.tenant_id = p_tenant and sb.product_id = l.product_id and sb.warehouse_id = v_d.warehouse_id and sb.stock_status = 'available'
         and (bt.id is null or (bt.status = 'ok' and (bt.expiry_date is null or bt.expiry_date >= current_date)))
         and (wb.id is null or (not wb.is_blocked and wb.kind not in ('quality','damaged')))
       order by bt.expiry_date nulls last, wb.pick_sequence nulls last, wb.code nulls last
    loop
      exit when v_left <= 0;
      v_pick := least(v_left, b.free);
      if v_pick <= 0 then continue; end if;
      v_seq := v_seq + 1;
      insert into delivery_picks (tenant_id, delivery_id, delivery_line_id, product_id, bin_id, batch_id, qty_planned_base, seq)
      values (p_tenant, p_delivery_id, l.id, l.product_id, b.bin_id, b.batch_id, v_pick, v_seq);
      v_left := v_left - v_pick;
    end loop;
    if v_left > 0 then
      raise exception using errcode = 'P0001', message = 'LG001: not enough stock of ' || l.product_name || ' can be picked';
    end if;
  end loop;
  if not exists (select 1 from delivery_lines where delivery_id = p_delivery_id and tenant_id = p_tenant) then
    raise exception using errcode = 'P0001', message = 'LG001: nothing is available to release';
  end if;
  update deliveries set status = 'released', updated_at = now() where id = p_delivery_id and tenant_id = p_tenant;
  return jsonb_build_object('released', true, 'shortfalls', v_short);
end $$;
revoke all on function lg_release_delivery(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function lg_release_delivery(uuid, uuid, uuid, boolean) to service_role;

-- p_picks: [{"pick_id", "qty", "bin_id"?, "batch_id"?, "reason_id"?}]; null p_picks confirms every open row as proposed.
-- When no row is open any more, short lines are cut to what was picked and the delivery becomes picked.
create or replace function lg_confirm_pick(p_tenant uuid, p_delivery_id uuid, p_user uuid, p_picks jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  c_zero constant uuid := '00000000-0000-0000-0000-000000000000';
  v_d record; k record; j jsonb; v_qty numeric; v_bin uuid; v_batch uuid; v_bal record; l record;
begin
  select * into v_d from deliveries where id = p_delivery_id and tenant_id = p_tenant for update;
  if not found or v_d.status <> 'released' then
    raise exception using errcode = 'P0001', message = 'LG006: only a released delivery can be picked';
  end if;
  for k in select * from delivery_picks where delivery_id = p_delivery_id and tenant_id = p_tenant and status = 'open' order by seq loop
    if p_picks is null then
      j := '{}'::jsonb;
    else
      select x into j from jsonb_array_elements(p_picks) x where x ->> 'pick_id' = k.id::text;
      if j is null then continue; end if;
    end if;
    v_qty := coalesce((j ->> 'qty')::numeric, k.qty_planned_base);
    v_bin := coalesce((j ->> 'bin_id')::uuid, k.bin_id);
    v_batch := coalesce((j ->> 'batch_id')::uuid, k.batch_id);
    if v_qty < 0 or v_qty > k.qty_planned_base then
      raise exception using errcode = 'P0001', message = 'LG006: more than planned on a pick row';
    end if;
    -- A workspace with its own short-pick reasons must use one.
    if v_qty < k.qty_planned_base and nullif(j ->> 'reason_id', '') is null
       and exists (select 1 from logistics_reasons where tenant_id = p_tenant and kind = 'short_pick' and active) then
      raise exception using errcode = 'P0001', message = 'LG006: a short pick needs a reason';
    end if;
    if nullif(j ->> 'reason_id', '') is not null then
      if not exists (select 1 from logistics_reasons where id = (j ->> 'reason_id')::uuid and tenant_id = p_tenant) then
        raise exception using errcode = 'P0001', message = 'LG006: reason not found';
      end if;
      update delivery_lines set short_reason_id = (j ->> 'reason_id')::uuid where id = k.delivery_line_id and tenant_id = p_tenant;
    end if;
    if v_qty > 0 then
      select id, qty, allocated_qty into v_bal from stock_balances
       where tenant_id = p_tenant and product_id = k.product_id and warehouse_id = v_d.warehouse_id
         and coalesce(bin_id, c_zero) = coalesce(v_bin, c_zero) and coalesce(batch_id, c_zero) = coalesce(v_batch, c_zero)
         and stock_status = 'available' for update;
      if not found or v_bal.qty - v_bal.allocated_qty < v_qty then
        raise exception using errcode = 'P0001', message = 'LG001: not enough stock in that bin';
      end if;
      update stock_balances set allocated_qty = allocated_qty + v_qty, updated_at = now() where id = v_bal.id;
      update delivery_lines set qty_picked_base = qty_picked_base + v_qty where id = k.delivery_line_id and tenant_id = p_tenant;
    end if;
    update delivery_picks set status = 'confirmed', qty_picked_base = v_qty, bin_id = v_bin, batch_id = v_batch, picked_by = p_user, picked_at = now()
     where id = k.id and tenant_id = p_tenant;
  end loop;

  if not exists (select 1 from delivery_picks where delivery_id = p_delivery_id and tenant_id = p_tenant and status = 'open') then
    for l in select * from delivery_lines where delivery_id = p_delivery_id and tenant_id = p_tenant and qty_picked_base < qty_base loop
      if l.qty_picked_base <= 0 then
        perform lg_release(p_tenant, 'delivery_line', l.id);
        delete from delivery_lines where id = l.id and tenant_id = p_tenant;
      else
        update delivery_lines set qty_base = qty_picked_base, qty = round(qty * qty_picked_base / qty_base, 4) where id = l.id and tenant_id = p_tenant;
        update stock_reservations set qty = l.qty_picked_base, updated_at = now()
         where tenant_id = p_tenant and source_type = 'delivery_line' and source_id = l.id and status = 'active';
      end if;
    end loop;
    if not exists (select 1 from delivery_lines where delivery_id = p_delivery_id and tenant_id = p_tenant) then
      raise exception using errcode = 'P0001', message = 'LG006: nothing was picked; cancel the delivery instead';
    end if;
    update deliveries set status = 'picked', updated_at = now() where id = p_delivery_id and tenant_id = p_tenant;
  end if;
end $$;
revoke all on function lg_confirm_pick(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function lg_confirm_pick(uuid, uuid, uuid, jsonb) to service_role;

-- One transaction: release and pick are done on the way when the type switches those steps off.
create or replace function lg_post_goods_issue(p_tenant uuid, p_delivery_id uuid, p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_d record; v_set jsonb; v_pick boolean; v_pack boolean; v_res jsonb; k record; v_lines jsonb := '[]'::jsonb; v_doc uuid; v_type text;
begin
  select * into v_d from deliveries where id = p_delivery_id and tenant_id = p_tenant for update;
  if not found or v_d.status not in ('draft','released','picked','packed') then
    raise exception using errcode = 'P0001', message = 'LG006: this delivery cannot be shipped';
  end if;
  select settings into v_set from logistics_document_types where id = v_d.type_id and tenant_id = p_tenant;
  -- Without a setting, pick is a step when the warehouse has bins.
  v_pick := coalesce((v_set ->> 'pick_step')::boolean, (select bins_enabled from warehouses where id = v_d.warehouse_id and tenant_id = p_tenant));
  v_pack := coalesce((v_set ->> 'pack_step')::boolean, false);
  if (v_pick and v_d.status in ('draft','released')) or (v_pack and v_d.status <> 'packed') then
    raise exception using errcode = 'P0001', message = 'LG006: finish picking and packing first';
  end if;
  if v_d.status = 'draft' then
    v_res := lg_release_delivery(p_tenant, p_delivery_id, p_user, false);
    if not (v_res ->> 'released')::boolean then
      raise exception using errcode = 'P0001', message = 'LG001: not enough stock to ship everything';
    end if;
  end if;
  if (select status from deliveries where id = p_delivery_id and tenant_id = p_tenant) = 'released' then
    perform lg_confirm_pick(p_tenant, p_delivery_id, p_user, null);
  end if;

  v_type := case when v_d.kind = 'supplier_return' then 'RET_SUPP' else 'ISS_DLV' end;
  for k in
    select p.*, (select id from stock_reservations r where r.tenant_id = p_tenant and r.source_type = 'delivery_line'
                  and r.source_id = p.delivery_line_id and r.status = 'active') as reservation_id
      from delivery_picks p where p.delivery_id = p_delivery_id and p.tenant_id = p_tenant and p.status = 'confirmed' and p.qty_picked_base > 0
     order by p.seq
  loop
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'movement_type', v_type, 'direction', -1, 'product_id', k.product_id, 'qty', k.qty_picked_base, 'warehouse_id', v_d.warehouse_id,
      'bin_id', k.bin_id, 'batch_id', k.batch_id, 'consume_allocated', true, 'reservation_id', k.reservation_id,
      'source_line_type', 'delivery_line', 'source_line_id', k.delivery_line_id));
  end loop;
  if jsonb_array_length(v_lines) = 0 then
    raise exception using errcode = 'P0001', message = 'LG006: nothing is picked';
  end if;
  v_doc := lg_post(p_tenant, jsonb_build_object('source_type', 'delivery', 'source_id', v_d.id, 'note', v_d.note, 'posted_by', p_user), v_lines);
  update delivery_lines dl set qty_shipped_base = dl.qty_picked_base,
    unit_cost = (select case when sum(m.qty) > 0 then round(-sum(m.value) / sum(m.qty), 6) end from stock_movements m
                  where m.tenant_id = p_tenant and m.document_id = v_doc and m.source_line_id = dl.id)
   where dl.delivery_id = p_delivery_id and dl.tenant_id = p_tenant;
  update stock_reservations set status = 'consumed', updated_at = now()
   where tenant_id = p_tenant and source_type = 'delivery_line' and status = 'active'
     and source_id in (select id from delivery_lines where delivery_id = p_delivery_id and tenant_id = p_tenant);
  update deliveries set status = 'shipped', shipped_at = now(), stock_document_id = v_doc, posted_by = p_user, updated_at = now()
   where id = p_delivery_id and tenant_id = p_tenant;
  perform lg_order_spine(p_tenant, v_d.sales_order_id);
  return v_doc;
end $$;
revoke all on function lg_post_goods_issue(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function lg_post_goods_issue(uuid, uuid, uuid) to service_role;

create or replace function lg_cancel_delivery(p_tenant uuid, p_delivery_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  c_zero constant uuid := '00000000-0000-0000-0000-000000000000';
  v_d record; k record; l record;
begin
  select * into v_d from deliveries where id = p_delivery_id and tenant_id = p_tenant for update;
  if not found or v_d.status not in ('draft','released','picked','packed') then
    raise exception using errcode = 'P0001', message = 'LG006: this delivery can no longer be cancelled';
  end if;
  for k in select * from delivery_picks where delivery_id = p_delivery_id and tenant_id = p_tenant and status = 'confirmed' and qty_picked_base > 0 loop
    update stock_balances set allocated_qty = greatest(allocated_qty - k.qty_picked_base, 0), updated_at = now()
     where tenant_id = p_tenant and product_id = k.product_id and warehouse_id = v_d.warehouse_id and stock_status = 'available'
       and coalesce(bin_id, c_zero) = coalesce(k.bin_id, c_zero) and coalesce(batch_id, c_zero) = coalesce(k.batch_id, c_zero);
  end loop;
  update delivery_picks set status = 'cancelled' where delivery_id = p_delivery_id and tenant_id = p_tenant;
  for l in select id from delivery_lines where delivery_id = p_delivery_id and tenant_id = p_tenant loop
    perform lg_release(p_tenant, 'delivery_line', l.id);
  end loop;
  update delivery_lines set qty_picked_base = 0 where delivery_id = p_delivery_id and tenant_id = p_tenant;
  update deliveries set status = 'cancelled', updated_at = now() where id = p_delivery_id and tenant_id = p_tenant;
end $$;
revoke all on function lg_cancel_delivery(uuid, uuid) from public, anon, authenticated;
grant execute on function lg_cancel_delivery(uuid, uuid) to service_role;
