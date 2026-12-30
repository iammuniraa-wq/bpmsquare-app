-- 0297_logistics_stock_ledger.sql -- Logistics L1 (docs/design/logistics.md section 3.3). Run after 0296.
-- Append-only stock ledger with derived balances. Stock changes ONLY through the lg_* functions below, which members
-- cannot execute (revoke after every function; src/lib/logistics/rls.test.ts fails the build without it). Every table
-- is select-only for members; stock_counters has no policy at all. Safe to run more than once.

create table if not exists stock_batches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  product_id uuid not null,
  batch_no text not null,
  mfg_date date,
  expiry_date date,
  supplier_batch text,
  status text not null default 'ok' check (status in ('ok','blocked')),
  unique (tenant_id, id),
  unique (tenant_id, product_id, batch_no),
  foreign key (tenant_id, product_id) references products (tenant_id, id)
);
alter table stock_batches enable row level security;
drop policy if exists "stock_batches: tenant read" on stock_batches;
create policy "stock_batches: tenant read" on stock_batches for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists stock_counters (
  tenant_id uuid primary key references tenants(id) on delete cascade,
  last_doc_no bigint not null default 0
);
alter table stock_counters enable row level security;

create table if not exists stock_documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  ref text not null,
  posting_date date not null default current_date,
  source_type text not null check (source_type in ('goods_receipt','delivery','transfer','putaway','stock_count','journal','takeover','quality')),
  source_id uuid,
  reverses_id uuid,
  reversed_by_id uuid,
  note text check (char_length(note) <= 500),
  via text not null default 'app' check (via in ('app','mobile','api','import','assistant','integration')),
  posted_by uuid,
  posted_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, ref)
);
-- Added apart: a table cannot name itself before the statement that creates it has run.
alter table stock_documents drop constraint if exists stock_documents_reverses_fk;
alter table stock_documents add constraint stock_documents_reverses_fk foreign key (tenant_id, reverses_id) references stock_documents (tenant_id, id);
create unique index if not exists stock_documents_one_reversal on stock_documents (reverses_id) where reverses_id is not null;
alter table stock_documents enable row level security;
drop policy if exists "stock_documents: tenant read" on stock_documents;
create policy "stock_documents: tenant read" on stock_documents for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  document_id uuid not null,
  line_no int not null,
  movement_type text not null check (movement_type in ('OPEN','RCV_PO','RCV_OTHER','RET_CUST','ISS_DLV','ISS_WO','ISS_PRJ','RET_SUPP','SCRAP','CNT_GAIN','CNT_LOSS','TRF_OUT','TRF_IN','STS_OUT','STS_IN')),
  is_reversal boolean not null default false,
  direction smallint not null check (direction in (1,-1)),
  product_id uuid not null,
  qty numeric(16,4) not null check (qty > 0),
  warehouse_id uuid not null,
  bin_id uuid,
  batch_id uuid,
  stock_status text not null default 'available' check (stock_status in ('available','quality','blocked','in_transit')),
  unit_cost numeric(16,6) not null default 0,
  value numeric(16,2) not null default 0,
  pair_no int,
  source_line_type text,
  source_line_id uuid,
  reason_id uuid references logistics_reasons(id) on delete set null,
  unique (document_id, line_no),
  foreign key (tenant_id, document_id) references stock_documents (tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references products (tenant_id, id) on delete restrict,
  foreign key (tenant_id, warehouse_id) references warehouses (tenant_id, id),
  foreign key (tenant_id, bin_id) references warehouse_bins (tenant_id, id),
  foreign key (tenant_id, batch_id) references stock_batches (tenant_id, id)
);
create index if not exists stock_movements_product on stock_movements (tenant_id, product_id, created_at desc);
create index if not exists stock_movements_document on stock_movements (tenant_id, document_id);
create index if not exists stock_movements_source on stock_movements (tenant_id, source_line_type, source_line_id);
create index if not exists stock_movements_warehouse on stock_movements (tenant_id, warehouse_id, created_at desc);
create unique index if not exists stock_movements_takeover on stock_movements (tenant_id, source_line_id)
  where source_line_type = 'inventory_item' and not is_reversal;
alter table stock_movements enable row level security;
drop policy if exists "stock_movements: tenant read" on stock_movements;
create policy "stock_movements: tenant read" on stock_movements for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists stock_balances (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  product_id uuid not null,
  warehouse_id uuid not null,
  bin_id uuid,
  batch_id uuid,
  stock_status text not null check (stock_status in ('available','quality','blocked','in_transit')),
  qty numeric(16,4) not null default 0,
  allocated_qty numeric(16,4) not null default 0 check (allocated_qty >= 0),
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, product_id) references products (tenant_id, id) on delete restrict,
  foreign key (tenant_id, warehouse_id) references warehouses (tenant_id, id),
  foreign key (tenant_id, bin_id) references warehouse_bins (tenant_id, id),
  foreign key (tenant_id, batch_id) references stock_batches (tenant_id, id)
);
create unique index if not exists stock_balances_key on stock_balances (
  tenant_id, product_id, warehouse_id,
  coalesce(bin_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(batch_id, '00000000-0000-0000-0000-000000000000'::uuid),
  stock_status);
create index if not exists stock_balances_bin on stock_balances (tenant_id, warehouse_id, bin_id);
alter table stock_balances enable row level security;
drop policy if exists "stock_balances: tenant read" on stock_balances;
create policy "stock_balances: tenant read" on stock_balances for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists stock_valuation (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  product_id uuid not null,
  qty numeric(16,4) not null default 0,
  value numeric(16,2) not null default 0,
  avg_cost numeric(16,6) not null default 0,
  updated_at timestamptz not null default now(),
  unique (tenant_id, product_id),
  foreign key (tenant_id, product_id) references products (tenant_id, id) on delete restrict
);
alter table stock_valuation enable row level security;
drop policy if exists "stock_valuation: tenant read" on stock_valuation;
create policy "stock_valuation: tenant read" on stock_valuation for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists stock_reservations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  product_id uuid not null,
  warehouse_id uuid not null,
  qty numeric(16,4) not null check (qty > 0),
  stage text not null default 'reserved' check (stage in ('reserved','picking')),
  status text not null default 'active' check (status in ('active','released','consumed')),
  source_type text not null check (source_type in ('sales_order_line','delivery_line','transfer_line','journal_line')),
  source_id uuid not null,
  created_by uuid,
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, product_id) references products (tenant_id, id),
  foreign key (tenant_id, warehouse_id) references warehouses (tenant_id, id)
);
create unique index if not exists stock_reservations_one_active on stock_reservations (tenant_id, source_type, source_id) where status = 'active';
create index if not exists stock_reservations_open on stock_reservations (tenant_id, product_id, warehouse_id) where status = 'active';
alter table stock_reservations enable row level security;
drop policy if exists "stock_reservations: tenant read" on stock_reservations;
create policy "stock_reservations: tenant read" on stock_reservations for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

-- security_invoker: without it a view runs with its owner's rights and reads every workspace.
create or replace view stock_availability with (security_invoker = true) as
select b.tenant_id, b.product_id, b.warehouse_id,
       coalesce(sum(b.qty) filter (where b.stock_status = 'available'), 0)  as on_hand,
       coalesce(sum(b.qty) filter (where b.stock_status = 'quality'), 0)    as in_quality,
       coalesce(sum(b.qty) filter (where b.stock_status = 'blocked'), 0)    as blocked,
       coalesce(sum(b.qty) filter (where b.stock_status = 'in_transit'), 0) as in_transit,
       coalesce(r.reserved, 0) as reserved,
       coalesce(r.picking, 0)  as in_picking,
       coalesce(sum(b.qty) filter (where b.stock_status = 'available'), 0)
         - coalesce(r.reserved, 0) - coalesce(r.picking, 0) as available
from stock_balances b
left join (
  select tenant_id, product_id, warehouse_id,
         sum(qty) filter (where stage = 'reserved') as reserved,
         sum(qty) filter (where stage = 'picking')  as picking
  from stock_reservations where status = 'active'
  group by 1, 2, 3
) r on r.tenant_id = b.tenant_id and r.product_id = b.product_id and r.warehouse_id = b.warehouse_id
group by b.tenant_id, b.product_id, b.warehouse_id, r.reserved, r.picking;

-- The only code that writes documents, movements, balances and valuation. One transaction; one movement at a time per
-- item per workspace (advisory locks taken in product order, so two postings cannot deadlock).
create or replace function lg_post(p_tenant uuid, p_header jsonb, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c_zero constant uuid := '00000000-0000-0000-0000-000000000000';
  v_source text := p_header ->> 'source_type';
  v_pid uuid; v_wid uuid; v_bin uuid; v_batch uuid; v_status text; v_type text; v_dir int; v_rev boolean; v_qty numeric(16,4);
  v_prod record; v_wh record; v_batchrow record; v_bal record; v_val record; r record; l jsonb;
  v_new numeric(16,4); v_cost numeric(16,6); v_value numeric(16,2); v_vqty numeric(16,4); v_vvalue numeric(16,2); v_avg numeric(16,6);
  v_frozen boolean; v_out jsonb := '[]'::jsonb; v_no bigint; v_doc uuid := gen_random_uuid(); v_line int := 0;
  v_reserved numeric; v_onhand numeric; v_skip uuid[];
begin
  if (select config -> 'logistics' ->> 'stock_owner' from tenants where id = p_tenant) = 'erp' then
    raise exception using errcode = 'P0001', message = 'LG008: the ERP keeps the stock of this workspace';
  end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    raise exception using errcode = 'P0001', message = 'LG006: nothing to post';
  end if;

  for v_pid in select distinct (x ->> 'product_id')::uuid from jsonb_array_elements(p_lines) x order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':' || v_pid::text, 0));
  end loop;

  for l in select * from jsonb_array_elements(p_lines) loop
    v_line := v_line + 1;
    v_pid := (l ->> 'product_id')::uuid;
    v_wid := (l ->> 'warehouse_id')::uuid;
    v_bin := (l ->> 'bin_id')::uuid;
    v_batch := (l ->> 'batch_id')::uuid;
    v_status := coalesce(l ->> 'stock_status', 'available');
    v_type := l ->> 'movement_type';
    v_rev := coalesce((l ->> 'is_reversal')::boolean, false);
    v_dir := (l ->> 'direction')::int;
    v_qty := (l ->> 'qty')::numeric;

    if v_qty is null or v_qty <= 0 then
      raise exception using errcode = 'P0001', message = 'LG006: every line needs a quantity above zero';
    end if;
    if v_dir is distinct from (case when v_type in ('OPEN','RCV_PO','RCV_OTHER','RET_CUST','CNT_GAIN','TRF_IN','STS_IN') then 1 else -1 end) * (case when v_rev then -1 else 1 end) then
      raise exception using errcode = 'P0001', message = 'LG006: wrong direction for this movement';
    end if;

    select id, name, stock_managed, status, track_batch, cost_price into v_prod from products where id = v_pid and tenant_id = p_tenant;
    if not found then
      raise exception using errcode = 'P0001', message = 'LG009: item not found in this workspace';
    end if;
    if not v_rev and (not v_prod.stock_managed or (v_prod.status <> 'active' and v_type not in ('SCRAP','CNT_LOSS','CNT_GAIN'))) then
      raise exception using errcode = 'P0001', message = 'LG009: ' || v_prod.name || ' is inactive or not kept in stock';
    end if;

    select id, code, bins_enabled, allow_negative, status into v_wh from warehouses where id = v_wid and tenant_id = p_tenant;
    if not found or (v_wh.status <> 'active' and not v_rev) then
      raise exception using errcode = 'P0001', message = 'LG003: warehouse not found or inactive';
    end if;
    if v_wh.bins_enabled and v_status <> 'in_transit' then
      if v_bin is null or not exists (select 1 from warehouse_bins b where b.id = v_bin and b.tenant_id = p_tenant and b.warehouse_id = v_wid and not b.is_blocked) then
        raise exception using errcode = 'P0001', message = 'LG003: a bin that is not blocked is needed in warehouse ' || v_wh.code;
      end if;
    elsif v_bin is not null then
      raise exception using errcode = 'P0001', message = 'LG003: warehouse ' || v_wh.code || ' takes no bin here';
    end if;

    if v_prod.track_batch and v_batch is null then
      raise exception using errcode = 'P0001', message = 'LG004: ' || v_prod.name || ' needs a batch';
    end if;
    if v_batch is not null then
      select status, expiry_date into v_batchrow from stock_batches where id = v_batch and tenant_id = p_tenant and product_id = v_pid;
      if not found or (v_batchrow.status <> 'ok' and not v_rev and v_type not in ('SCRAP','RET_SUPP','CNT_LOSS','TRF_OUT','STS_OUT')) then
        raise exception using errcode = 'P0001', message = 'LG004: batch unknown or blocked for ' || v_prod.name;
      end if;
      if v_dir = -1 and not v_rev and v_batchrow.expiry_date < current_date and v_type not in ('SCRAP','RET_SUPP','CNT_LOSS','TRF_OUT','STS_OUT') then
        raise exception using errcode = 'P0001', message = 'LG004: the batch of ' || v_prod.name || ' has expired';
      end if;
    end if;

    -- A running count with freeze on (stock_counts arrives with 0298).
    if v_source <> 'stock_count' and to_regclass('public.stock_counts') is not null then
      select exists (
        select 1 from stock_counts c join stock_count_lines cl on cl.count_id = c.id
         where c.tenant_id = p_tenant and c.warehouse_id = v_wid and c.freeze_stock and c.status in ('counting','review')
           and cl.product_id = v_pid and cl.bin_id is not distinct from v_bin) into v_frozen;
      if v_frozen then
        raise exception using errcode = 'P0001', message = 'LG005: ' || v_prod.name || ' is frozen by a running count';
      end if;
    end if;

    insert into stock_balances (tenant_id, product_id, warehouse_id, bin_id, batch_id, stock_status)
    values (p_tenant, v_pid, v_wid, v_bin, v_batch, v_status)
    on conflict (tenant_id, product_id, warehouse_id, (coalesce(bin_id, '00000000-0000-0000-0000-000000000000'::uuid)), (coalesce(batch_id, '00000000-0000-0000-0000-000000000000'::uuid)), stock_status) do nothing;

    select id, qty, allocated_qty into v_bal from stock_balances
     where tenant_id = p_tenant and product_id = v_pid and warehouse_id = v_wid
       and coalesce(bin_id, c_zero) = coalesce(v_bin, c_zero) and coalesce(batch_id, c_zero) = coalesce(v_batch, c_zero) and stock_status = v_status
     for update;
    v_new := v_bal.qty + v_dir * v_qty;
    if v_dir = -1 then
      if v_new < 0 and not v_wh.allow_negative then
        raise exception using errcode = 'P0001', message = 'LG001: not enough stock of ' || v_prod.name || ' in ' || v_wh.code || ': have ' || v_bal.qty || ', need ' || v_qty;
      end if;
      if v_bal.allocated_qty > 0 and not coalesce((l ->> 'consume_allocated')::boolean, false) and v_new - v_bal.allocated_qty < 0 then
        raise exception using errcode = 'P0001', message = 'LG001: ' || v_prod.name || ' is picked for another delivery';
      end if;
    end if;
    update stock_balances set qty = v_new,
      allocated_qty = case when coalesce((l ->> 'consume_allocated')::boolean, false) then greatest(allocated_qty - v_qty, 0) else allocated_qty end,
      updated_at = now()
     where id = v_bal.id;

    v_cost := 0; v_value := 0;
    if v_type not in ('TRF_OUT','TRF_IN','STS_OUT','STS_IN') then
      insert into stock_valuation (tenant_id, product_id) values (p_tenant, v_pid) on conflict (tenant_id, product_id) do nothing;
      select qty, value, avg_cost into v_val from stock_valuation where tenant_id = p_tenant and product_id = v_pid for update;
      v_vqty := v_val.qty + v_dir * v_qty;
      v_avg := v_val.avg_cost;
      if v_rev then
        v_cost := coalesce((l ->> 'unit_cost')::numeric, v_val.avg_cost);
        v_value := coalesce((l ->> 'value')::numeric, round(v_dir * v_qty * v_cost, 2));
        v_vvalue := v_val.value + v_value;
        if v_vqty > 0 then v_avg := greatest(v_vvalue / v_vqty, 0); end if;
      elsif v_dir = 1 then
        v_cost := coalesce((l ->> 'unit_cost')::numeric, nullif(v_val.avg_cost, 0), v_prod.cost_price, 0);
        v_value := round(v_qty * v_cost, 2);
        v_vvalue := v_val.value + v_value;
        if v_val.qty <= 0 then
          v_avg := v_cost; v_vvalue := round(v_vqty * v_cost, 2);
        elsif v_vqty > 0 then
          v_avg := v_vvalue / v_vqty;
        end if;
      else
        v_cost := v_val.avg_cost;
        v_value := -round(v_qty * v_cost, 2);
        v_vvalue := v_val.value + v_value;
      end if;
      -- Nothing left means nothing is worth anything: the rounding cent goes into this line.
      if v_vqty = 0 then
        v_value := -v_val.value; v_vvalue := 0;
      end if;
      update stock_valuation set qty = v_vqty, value = v_vvalue, avg_cost = v_avg, updated_at = now() where tenant_id = p_tenant and product_id = v_pid;
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'line_no', v_line, 'movement_type', v_type, 'is_reversal', v_rev, 'direction', v_dir, 'product_id', v_pid, 'qty', v_qty,
      'warehouse_id', v_wid, 'bin_id', v_bin, 'batch_id', v_batch, 'stock_status', v_status, 'unit_cost', v_cost, 'value', v_value,
      'pair_no', (l ->> 'pair_no')::int, 'source_line_type', l ->> 'source_line_type', 'source_line_id', (l ->> 'source_line_id')::uuid,
      'reason_id', (l ->> 'reason_id')::uuid));
  end loop;

  -- Reservations are checked on the result of the whole document, so a bin-to-bin move inside one warehouse passes.
  if coalesce(p_header ->> 'override_reservation', 'false') <> 'true' then
    select coalesce(array_agg((x ->> 'reservation_id')::uuid) filter (where x ->> 'reservation_id' is not null), '{}') into v_skip
      from jsonb_array_elements(p_lines) x;
    for r in
      select (x ->> 'product_id')::uuid as product_id, (x ->> 'warehouse_id')::uuid as warehouse_id
        from jsonb_array_elements(p_lines) x
       where coalesce(x ->> 'stock_status', 'available') = 'available'
       group by 1, 2
      having sum((x ->> 'direction')::int * (x ->> 'qty')::numeric) < 0
    loop
      select coalesce(sum(qty), 0) into v_reserved from stock_reservations s
       where s.tenant_id = p_tenant and s.product_id = r.product_id and s.warehouse_id = r.warehouse_id and s.status = 'active' and not (s.id = any (v_skip));
      if v_reserved > 0 then
        select coalesce(sum(qty), 0) into v_onhand from stock_balances b
         where b.tenant_id = p_tenant and b.product_id = r.product_id and b.warehouse_id = r.warehouse_id and b.stock_status = 'available';
        if v_onhand < v_reserved then
          raise exception using errcode = 'P0001', message = 'LG002: the stock is reserved for other documents';
        end if;
      end if;
    end loop;
  end if;

  insert into stock_counters (tenant_id, last_doc_no) values (p_tenant, 1)
  on conflict (tenant_id) do update set last_doc_no = stock_counters.last_doc_no + 1
  returning last_doc_no into v_no;

  insert into stock_documents (id, tenant_id, ref, posting_date, source_type, source_id, reverses_id, note, via, posted_by)
  values (v_doc, p_tenant, 'MAT-' || lpad(v_no::text, greatest(6, length(v_no::text)), '0'),
          coalesce((p_header ->> 'posting_date')::date, current_date), v_source, (p_header ->> 'source_id')::uuid,
          (p_header ->> 'reverses_id')::uuid, left(p_header ->> 'note', 500), coalesce(p_header ->> 'via', 'app'), (p_header ->> 'posted_by')::uuid);

  insert into stock_movements (tenant_id, document_id, line_no, movement_type, is_reversal, direction, product_id, qty, warehouse_id, bin_id,
                               batch_id, stock_status, unit_cost, value, pair_no, source_line_type, source_line_id, reason_id)
  select p_tenant, v_doc, x.line_no, x.movement_type, x.is_reversal, x.direction, x.product_id, x.qty, x.warehouse_id, x.bin_id,
         x.batch_id, x.stock_status, x.unit_cost, x.value, x.pair_no, x.source_line_type, x.source_line_id, x.reason_id
    from jsonb_to_recordset(v_out) as x(line_no int, movement_type text, is_reversal boolean, direction smallint, product_id uuid,
         qty numeric, warehouse_id uuid, bin_id uuid, batch_id uuid, stock_status text, unit_cost numeric, value numeric, pair_no int,
         source_line_type text, source_line_id uuid, reason_id uuid);

  -- The old inventory quantity becomes a mirror of the ledger for items that came from it.
  update inventory_items i
     set qty_on_hand = (select coalesce(sum(b.qty), 0) from stock_balances b where b.tenant_id = p_tenant and b.product_id = i.product_id and b.stock_status = 'available')
   where i.tenant_id = p_tenant and i.product_id in (select (x ->> 'product_id')::uuid from jsonb_array_elements(p_lines) x);

  return v_doc;
end $$;
revoke all on function lg_post(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function lg_post(uuid, jsonb, jsonb) to service_role;

create or replace function lg_reserve(p_tenant uuid, p_source_type text, p_source_id uuid, p_product uuid, p_warehouse uuid, p_qty numeric, p_user uuid)
returns numeric language plpgsql security definer set search_path = public as $$
declare v_free numeric; v_own numeric; v_take numeric;
begin
  if not exists (select 1 from products where id = p_product and tenant_id = p_tenant)
     or not exists (select 1 from warehouses where id = p_warehouse and tenant_id = p_tenant) then
    raise exception using errcode = 'P0001', message = 'LG009: item or warehouse not found in this workspace';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':' || p_product::text, 0));
  select coalesce(sum(available), 0) into v_free from stock_availability where tenant_id = p_tenant and product_id = p_product and warehouse_id = p_warehouse;
  select coalesce(sum(qty), 0) into v_own from stock_reservations
   where tenant_id = p_tenant and source_type = p_source_type and source_id = p_source_id and status = 'active';
  v_take := greatest(least(p_qty, v_free + v_own), 0);
  if v_take = 0 then
    update stock_reservations set status = 'released', updated_at = now()
     where tenant_id = p_tenant and source_type = p_source_type and source_id = p_source_id and status = 'active';
    return 0;
  end if;
  insert into stock_reservations (tenant_id, product_id, warehouse_id, qty, source_type, source_id, created_by)
  values (p_tenant, p_product, p_warehouse, v_take, p_source_type, p_source_id, p_user)
  on conflict (tenant_id, source_type, source_id) where status = 'active'
  do update set qty = excluded.qty, product_id = excluded.product_id, warehouse_id = excluded.warehouse_id, updated_at = now();
  return v_take;
end $$;
revoke all on function lg_reserve(uuid, text, uuid, uuid, uuid, numeric, uuid) from public, anon, authenticated;
grant execute on function lg_reserve(uuid, text, uuid, uuid, uuid, numeric, uuid) to service_role;

create or replace function lg_release(p_tenant uuid, p_source_type text, p_source_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update stock_reservations set status = 'released', updated_at = now()
   where tenant_id = p_tenant and source_type = p_source_type and source_id = p_source_id and status = 'active';
end $$;
revoke all on function lg_release(uuid, text, uuid) from public, anon, authenticated;
grant execute on function lg_release(uuid, text, uuid) to service_role;

create or replace function lg_reverse(p_tenant uuid, p_document_id uuid, p_user uuid, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_doc record; v_lines jsonb; v_new uuid;
begin
  select * into v_doc from stock_documents where id = p_document_id and tenant_id = p_tenant for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'LG006: stock document not found';
  end if;
  if v_doc.reversed_by_id is not null or v_doc.reverses_id is not null then
    raise exception using errcode = 'P0001', message = 'LG007: this document is already reversed or is itself a reversal';
  end if;
  select jsonb_agg(jsonb_build_object(
      'movement_type', m.movement_type, 'is_reversal', true, 'direction', -m.direction, 'product_id', m.product_id, 'qty', m.qty,
      'warehouse_id', m.warehouse_id, 'bin_id', m.bin_id, 'batch_id', m.batch_id, 'stock_status', m.stock_status,
      'unit_cost', m.unit_cost, 'value', -m.value, 'pair_no', m.pair_no, 'source_line_type', m.source_line_type,
      'source_line_id', m.source_line_id, 'reason_id', m.reason_id) order by m.line_no)
    into v_lines from stock_movements m where m.document_id = p_document_id and m.tenant_id = p_tenant;
  v_new := lg_post(p_tenant, jsonb_build_object('source_type', v_doc.source_type, 'source_id', v_doc.source_id,
    'reverses_id', v_doc.id, 'note', p_note, 'posted_by', p_user), v_lines);
  update stock_documents set reversed_by_id = v_new where id = v_doc.id and tenant_id = p_tenant;
  return v_new;
end $$;
revoke all on function lg_reverse(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function lg_reverse(uuid, uuid, uuid, text) to service_role;

-- products keeps its member "for all" policy, so this rule has to live in the database.
create or replace function lg_products_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (old.uom, old.stock_managed, old.track_batch, old.track_serial, old.track_expiry)
     is distinct from (new.uom, new.stock_managed, new.track_batch, new.track_serial, new.track_expiry) then
    if exists (select 1 from stock_balances where tenant_id = old.tenant_id and product_id = old.id and qty <> 0)
       or exists (select 1 from stock_reservations where tenant_id = old.tenant_id and product_id = old.id and status = 'active') then
      raise exception using errcode = 'P0001', message = 'LG006: the unit and the stock switches cannot change while the item has stock';
    end if;
  end if;
  return new;
end $$;
revoke all on function lg_products_guard() from public, anon, authenticated;
grant execute on function lg_products_guard() to service_role;
drop trigger if exists lg_products_guard on products;
create trigger lg_products_guard before update on products for each row execute function lg_products_guard();

-- Same signature and behaviour as before for every workspace without logistics. With it on, the old quantity is a
-- mirror of the ledger and may not be written from the old screens.
create or replace function adjust_inventory_qty(
  p_tenant_id uuid, p_item_id uuid, p_delta numeric,
  p_type text, p_reference_type text, p_reference_id uuid,
  p_note text, p_created_by uuid
) returns numeric language plpgsql as $$
declare v_new numeric;
begin
  if exists (select 1 from tenants where id = p_tenant_id and coalesce((features ->> 'logistics')::boolean, false)) then
    raise exception using errcode = 'P0001', message = 'LG008: stock is managed in Logistics';
  end if;
  update inventory_items set qty_on_hand = qty_on_hand + p_delta
    where id = p_item_id and tenant_id = p_tenant_id
    returning qty_on_hand into v_new;
  if v_new is null then
    raise exception 'inventory item not found';
  end if;
  insert into inventory_transactions
    (tenant_id, inventory_item_id, type, qty_delta, balance_after, reference_type, reference_id, note, created_by)
    values (p_tenant_id, p_item_id, p_type, p_delta, v_new, p_reference_type, p_reference_id, p_note, p_created_by);
  return v_new;
end;
$$;
