-- 0298_logistics_internal_docs.sql -- Logistics L1: adjustments (journals), transfers, stock counts (design 3.4). Run after 0297.
-- Select-only for members; the lg_* functions are service_role only. Safe to run more than once.

create table if not exists stock_journals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  ref text not null,
  kind text not null check (kind in ('opening','scrap','work_order_issue','project_issue','other_receipt')),
  status text not null default 'draft' check (status in ('draft','posted','reversed','cancelled')),
  warehouse_id uuid not null,
  posting_date date not null default current_date,
  work_order_id uuid references work_orders(id) on delete set null,
  contract_project_id uuid,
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
-- contract_projects arrived in 0226; a database without it still gets the table.
do $$ begin
  if to_regclass('public.contract_projects') is not null and not exists (select 1 from pg_constraint where conname = 'stock_journals_project_fk') then
    alter table stock_journals add constraint stock_journals_project_fk foreign key (contract_project_id) references contract_projects(id) on delete set null;
  end if;
end $$;
alter table stock_journals enable row level security;
drop policy if exists "stock_journals: tenant read" on stock_journals;
create policy "stock_journals: tenant read" on stock_journals for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists stock_journal_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  journal_id uuid not null,
  line_no int not null,
  product_id uuid not null,
  qty numeric(16,4) not null check (qty > 0),
  uom text,
  qty_base numeric(16,4) not null check (qty_base > 0),
  bin_id uuid,
  batch_id uuid,
  batch_no text,
  expiry_date date,
  unit_cost numeric(16,6),
  reason_id uuid references logistics_reasons(id) on delete set null,
  note text,
  foreign key (tenant_id, journal_id) references stock_journals (tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references products (tenant_id, id),
  foreign key (tenant_id, bin_id) references warehouse_bins (tenant_id, id),
  foreign key (tenant_id, batch_id) references stock_batches (tenant_id, id)
);
create index if not exists stock_journal_lines_parent on stock_journal_lines (tenant_id, journal_id);
alter table stock_journal_lines enable row level security;
drop policy if exists "stock_journal_lines: tenant read" on stock_journal_lines;
create policy "stock_journal_lines: tenant read" on stock_journal_lines for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists stock_transfers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  ref text not null,
  status text not null default 'draft' check (status in ('draft','in_transit','received','cancelled')),
  two_step boolean not null default false,
  from_warehouse_id uuid not null,
  to_warehouse_id uuid not null,
  shipped_at timestamptz,
  received_at timestamptz,
  note text,
  created_by uuid,
  custom_data jsonb,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, ref),
  check (two_step = false or from_warehouse_id <> to_warehouse_id),
  foreign key (tenant_id, from_warehouse_id) references warehouses (tenant_id, id),
  foreign key (tenant_id, to_warehouse_id) references warehouses (tenant_id, id)
);
alter table stock_transfers enable row level security;
drop policy if exists "stock_transfers: tenant read" on stock_transfers;
create policy "stock_transfers: tenant read" on stock_transfers for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists stock_transfer_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  transfer_id uuid not null,
  line_no int not null,
  product_id uuid not null,
  qty numeric(16,4) not null check (qty > 0),
  uom text,
  qty_base numeric(16,4) not null check (qty_base > 0),
  from_bin_id uuid,
  to_bin_id uuid,
  batch_id uuid,
  qty_received_base numeric(16,4) not null default 0,
  foreign key (tenant_id, transfer_id) references stock_transfers (tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references products (tenant_id, id),
  foreign key (tenant_id, from_bin_id) references warehouse_bins (tenant_id, id),
  foreign key (tenant_id, to_bin_id) references warehouse_bins (tenant_id, id),
  foreign key (tenant_id, batch_id) references stock_batches (tenant_id, id)
);
create index if not exists stock_transfer_lines_parent on stock_transfer_lines (tenant_id, transfer_id);
alter table stock_transfer_lines enable row level security;
drop policy if exists "stock_transfer_lines: tenant read" on stock_transfer_lines;
create policy "stock_transfer_lines: tenant read" on stock_transfer_lines for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists stock_counts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  ref text not null,
  status text not null default 'draft' check (status in ('draft','counting','review','posted','cancelled')),
  warehouse_id uuid not null,
  scope jsonb not null default '{}'::jsonb,
  freeze_stock boolean not null default false,  -- not "freeze": FREEZE is a reserved word in PostgreSQL
  blind boolean not null default true,
  started_at timestamptz,
  posted_at timestamptz,
  posted_by uuid,
  stock_document_id uuid,
  note text,
  created_by uuid,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, ref),
  foreign key (tenant_id, warehouse_id) references warehouses (tenant_id, id)
);
alter table stock_counts enable row level security;
drop policy if exists "stock_counts: tenant read" on stock_counts;
create policy "stock_counts: tenant read" on stock_counts for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists stock_count_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  count_id uuid not null,
  product_id uuid not null,
  bin_id uuid,
  batch_id uuid,
  book_qty numeric(16,4) not null default 0,
  counted_qty numeric(16,4) check (counted_qty >= 0),
  counted_by uuid,
  counted_at timestamptz,
  recount boolean not null default false,
  reason_id uuid references logistics_reasons(id) on delete set null,
  foreign key (tenant_id, count_id) references stock_counts (tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references products (tenant_id, id),
  foreign key (tenant_id, bin_id) references warehouse_bins (tenant_id, id),
  foreign key (tenant_id, batch_id) references stock_batches (tenant_id, id)
);
create unique index if not exists stock_count_lines_key on stock_count_lines (
  count_id, product_id,
  coalesce(bin_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(batch_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table stock_count_lines enable row level security;
drop policy if exists "stock_count_lines: tenant read" on stock_count_lines;
create policy "stock_count_lines: tenant read" on stock_count_lines for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create or replace function lg_post_journal(p_tenant uuid, p_journal_id uuid, p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_j record; r record; v_lines jsonb := '[]'::jsonb; v_batch uuid; v_type text; v_dir int; v_doc uuid;
begin
  select * into v_j from stock_journals where id = p_journal_id and tenant_id = p_tenant for update;
  if not found or v_j.status <> 'draft' then
    raise exception using errcode = 'P0001', message = 'LG006: only a draft adjustment can be posted';
  end if;
  v_type := case v_j.kind when 'opening' then 'OPEN' when 'scrap' then 'SCRAP' when 'work_order_issue' then 'ISS_WO'
                          when 'project_issue' then 'ISS_PRJ' else 'RCV_OTHER' end;
  v_dir := case when v_j.kind in ('opening','other_receipt') then 1 else -1 end;
  for r in select l.*, p.track_batch from stock_journal_lines l join products p on p.id = l.product_id and p.tenant_id = p_tenant
            where l.journal_id = p_journal_id and l.tenant_id = p_tenant order by l.line_no loop
    v_batch := r.batch_id;
    if v_batch is null and r.track_batch and nullif(trim(r.batch_no), '') is not null then
      -- A receiving journal may name a new batch; an issue must name one that exists.
      if v_dir = 1 then
        insert into stock_batches (tenant_id, product_id, batch_no, expiry_date) values (p_tenant, r.product_id, trim(r.batch_no), r.expiry_date)
        on conflict (tenant_id, product_id, batch_no) do nothing;
      end if;
      select id into v_batch from stock_batches where tenant_id = p_tenant and product_id = r.product_id and batch_no = trim(r.batch_no);
      update stock_journal_lines set batch_id = v_batch where id = r.id and tenant_id = p_tenant;
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'movement_type', v_type, 'direction', v_dir, 'product_id', r.product_id, 'qty', r.qty_base, 'warehouse_id', v_j.warehouse_id,
      'bin_id', r.bin_id, 'batch_id', v_batch, 'unit_cost', case when v_dir = 1 then r.unit_cost end, 'reason_id', r.reason_id,
      'source_line_type', 'journal_line', 'source_line_id', r.id));
  end loop;
  v_doc := lg_post(p_tenant, jsonb_build_object('source_type', 'journal', 'source_id', v_j.id, 'posting_date', v_j.posting_date,
    'note', v_j.note, 'posted_by', p_user), v_lines);
  update stock_journals set status = 'posted', stock_document_id = v_doc, posted_by = p_user, posted_at = now(), updated_at = now()
   where id = v_j.id and tenant_id = p_tenant;
  return v_doc;
end $$;
revoke all on function lg_post_journal(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function lg_post_journal(uuid, uuid, uuid) to service_role;

create or replace function lg_reverse_journal(p_tenant uuid, p_journal_id uuid, p_user uuid, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_j record; v_doc uuid;
begin
  select * into v_j from stock_journals where id = p_journal_id and tenant_id = p_tenant for update;
  if not found or v_j.status <> 'posted' then
    raise exception using errcode = 'P0001', message = 'LG006: only a posted adjustment can be reversed';
  end if;
  v_doc := lg_reverse(p_tenant, v_j.stock_document_id, p_user, p_note);
  update stock_journals set status = 'reversed', updated_at = now() where id = v_j.id and tenant_id = p_tenant;
  return v_doc;
end $$;
revoke all on function lg_reverse_journal(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function lg_reverse_journal(uuid, uuid, uuid, text) to service_role;

-- p_received is only for the receive step: {"<line id>": quantity in the base unit}; a missing line takes what is open.
create or replace function lg_post_transfer(p_tenant uuid, p_transfer_id uuid, p_step text, p_user uuid, p_received jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_t record; r record; v_lines jsonb := '[]'::jsonb; v_pair int := 0; v_qty numeric; v_open numeric; v_doc uuid; v_two boolean;
begin
  select * into v_t from stock_transfers where id = p_transfer_id and tenant_id = p_tenant for update;
  if not found or p_step not in ('ship','receive') or v_t.status <> (case p_step when 'ship' then 'draft' else 'in_transit' end) then
    raise exception using errcode = 'P0001', message = 'LG006: the transfer is not in a state for this step';
  end if;
  v_two := v_t.two_step;
  for r in select * from stock_transfer_lines where transfer_id = p_transfer_id and tenant_id = p_tenant order by line_no loop
    v_pair := v_pair + 1;
    if p_step = 'ship' then
      v_lines := v_lines
        || jsonb_build_array(jsonb_build_object('movement_type', 'TRF_OUT', 'direction', -1, 'product_id', r.product_id, 'qty', r.qty_base,
             'warehouse_id', v_t.from_warehouse_id, 'bin_id', r.from_bin_id, 'batch_id', r.batch_id, 'pair_no', v_pair,
             'source_line_type', 'transfer_line', 'source_line_id', r.id))
        || jsonb_build_array(jsonb_build_object('movement_type', 'TRF_IN', 'direction', 1, 'product_id', r.product_id, 'qty', r.qty_base,
             'warehouse_id', v_t.to_warehouse_id, 'bin_id', case when v_two then null else r.to_bin_id end, 'batch_id', r.batch_id,
             'stock_status', case when v_two then 'in_transit' else 'available' end, 'pair_no', v_pair,
             'source_line_type', 'transfer_line', 'source_line_id', r.id));
      if not v_two then
        update stock_transfer_lines set qty_received_base = qty_base where id = r.id and tenant_id = p_tenant;
      end if;
    else
      v_open := r.qty_base - r.qty_received_base;
      v_qty := coalesce((p_received ->> r.id::text)::numeric, v_open);
      if v_qty < 0 or v_qty > v_open then
        raise exception using errcode = 'P0001', message = 'LG010: more than is in transit';
      end if;
      if v_qty > 0 then
        v_lines := v_lines
          || jsonb_build_array(jsonb_build_object('movement_type', 'STS_OUT', 'direction', -1, 'product_id', r.product_id, 'qty', v_qty,
               'warehouse_id', v_t.to_warehouse_id, 'batch_id', r.batch_id, 'stock_status', 'in_transit', 'pair_no', v_pair,
               'source_line_type', 'transfer_line', 'source_line_id', r.id))
          || jsonb_build_array(jsonb_build_object('movement_type', 'STS_IN', 'direction', 1, 'product_id', r.product_id, 'qty', v_qty,
               'warehouse_id', v_t.to_warehouse_id, 'bin_id', r.to_bin_id, 'batch_id', r.batch_id, 'pair_no', v_pair,
               'source_line_type', 'transfer_line', 'source_line_id', r.id));
        update stock_transfer_lines set qty_received_base = qty_received_base + v_qty where id = r.id and tenant_id = p_tenant;
      end if;
    end if;
  end loop;
  v_doc := lg_post(p_tenant, jsonb_build_object('source_type', 'transfer', 'source_id', v_t.id, 'note', v_t.note, 'posted_by', p_user), v_lines);
  update stock_transfers set
    status = case
      when p_step = 'ship' and v_two then 'in_transit'
      when exists (select 1 from stock_transfer_lines where transfer_id = v_t.id and tenant_id = p_tenant and qty_received_base < qty_base) then 'in_transit'
      else 'received' end,
    shipped_at = coalesce(shipped_at, now()),
    updated_at = now()
   where id = v_t.id and tenant_id = p_tenant;
  update stock_transfers set received_at = now() where id = v_t.id and tenant_id = p_tenant and status = 'received';
  return v_doc;
end $$;
revoke all on function lg_post_transfer(uuid, uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function lg_post_transfer(uuid, uuid, text, uuid, jsonb) to service_role;

create or replace function lg_start_count(p_tenant uuid, p_count_id uuid, p_user uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_c record; v_bins boolean; v_n int; v_zone text;
begin
  select * into v_c from stock_counts where id = p_count_id and tenant_id = p_tenant for update;
  if not found or v_c.status <> 'draft' then
    raise exception using errcode = 'P0001', message = 'LG006: only a draft count can be started';
  end if;
  select bins_enabled into v_bins from warehouses where id = v_c.warehouse_id and tenant_id = p_tenant;
  v_zone := nullif(v_c.scope ->> 'zone', '');
  insert into stock_count_lines (tenant_id, count_id, product_id, bin_id, batch_id, book_qty)
  select p_tenant, v_c.id, b.product_id, b.bin_id, b.batch_id, b.qty
    from stock_balances b
    join products p on p.id = b.product_id and p.tenant_id = p_tenant
    left join warehouse_bins wb on wb.id = b.bin_id and wb.tenant_id = p_tenant
   where b.tenant_id = p_tenant and b.warehouse_id = v_c.warehouse_id and b.stock_status = 'available' and b.qty <> 0
     and (v_zone is null or wb.zone = v_zone)
     and (coalesce(jsonb_array_length(v_c.scope -> 'bin_ids'), 0) = 0 or v_c.scope -> 'bin_ids' ? b.bin_id::text)
     and (coalesce(jsonb_array_length(v_c.scope -> 'product_ids'), 0) = 0 or v_c.scope -> 'product_ids' ? b.product_id::text)
     and (nullif(v_c.scope ->> 'category', '') is null or p.category = v_c.scope ->> 'category')
  on conflict do nothing;
  -- A named item with no stock still gets a line, so "we found some" can be typed. Bins and batches are added by hand.
  if not v_bins then
    insert into stock_count_lines (tenant_id, count_id, product_id, book_qty)
    select p_tenant, v_c.id, p.id, 0 from products p
     where p.tenant_id = p_tenant and p.stock_managed and not p.track_batch and v_c.scope -> 'product_ids' ? p.id::text
       and not exists (select 1 from stock_count_lines x where x.count_id = v_c.id and x.product_id = p.id);
  end if;
  select count(*) into v_n from stock_count_lines where count_id = v_c.id and tenant_id = p_tenant;
  update stock_counts set status = 'counting', started_at = now(), updated_at = now() where id = v_c.id and tenant_id = p_tenant;
  return v_n;
end $$;
revoke all on function lg_start_count(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function lg_start_count(uuid, uuid, uuid) to service_role;

create or replace function lg_post_count(p_tenant uuid, p_count_id uuid, p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_c record; r record; v_lines jsonb := '[]'::jsonb; v_doc uuid; v_diff numeric;
begin
  select * into v_c from stock_counts where id = p_count_id and tenant_id = p_tenant for update;
  if not found or v_c.status <> 'review' then
    raise exception using errcode = 'P0001', message = 'LG006: finish counting before posting the differences';
  end if;
  for r in select * from stock_count_lines where count_id = p_count_id and tenant_id = p_tenant and counted_qty is not null and counted_qty <> book_qty
            order by (counted_qty < book_qty), created_at, id loop
    v_diff := r.counted_qty - r.book_qty;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'movement_type', case when v_diff > 0 then 'CNT_GAIN' else 'CNT_LOSS' end, 'direction', case when v_diff > 0 then 1 else -1 end,
      'product_id', r.product_id, 'qty', abs(v_diff), 'warehouse_id', v_c.warehouse_id, 'bin_id', r.bin_id, 'batch_id', r.batch_id,
      'reason_id', r.reason_id, 'source_line_type', 'count_line', 'source_line_id', r.id));
  end loop;
  if jsonb_array_length(v_lines) > 0 then
    -- A count states what is really there, so a reservation cannot block it.
    v_doc := lg_post(p_tenant, jsonb_build_object('source_type', 'stock_count', 'source_id', v_c.id, 'note', v_c.note,
      'posted_by', p_user, 'override_reservation', 'true'), v_lines);
  end if;
  update stock_counts set status = 'posted', stock_document_id = v_doc, posted_at = now(), posted_by = p_user, updated_at = now()
   where id = v_c.id and tenant_id = p_tenant;
  return v_doc;
end $$;
revoke all on function lg_post_count(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function lg_post_count(uuid, uuid, uuid) to service_role;

-- The inventory items were linked to products by the app first (POST /api/logistics/setup/takeover); this opens their
-- quantity in the chosen warehouse, once per item (unique index on the takeover movements). Returns lines posted.
create or replace function lg_takeover(p_tenant uuid, p_warehouse_id uuid, p_user uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_lines jsonb; v_wh record;
begin
  select * into v_wh from warehouses where id = p_warehouse_id and tenant_id = p_tenant;
  if not found or v_wh.bins_enabled then
    raise exception using errcode = 'P0001', message = 'LG003: take over into a warehouse of this workspace without bins';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':takeover', 0));
  select jsonb_agg(jsonb_build_object('movement_type', 'OPEN', 'direction', 1, 'product_id', i.product_id, 'qty', i.qty_on_hand,
           'warehouse_id', p_warehouse_id, 'unit_cost', coalesce(i.unit_cost, 0), 'source_line_type', 'inventory_item', 'source_line_id', i.id))
    into v_lines
    from inventory_items i join products p on p.id = i.product_id and p.tenant_id = p_tenant
   where i.tenant_id = p_tenant and i.qty_on_hand > 0 and p.stock_managed and p.status = 'active' and not p.track_batch
     and not exists (select 1 from stock_movements m where m.tenant_id = p_tenant and m.source_line_type = 'inventory_item'
                      and m.source_line_id = i.id and not m.is_reversal);
  if v_lines is null then
    return 0;
  end if;
  perform lg_post(p_tenant, jsonb_build_object('source_type', 'takeover', 'note', 'Opening stock taken over from Inventory', 'posted_by', p_user), v_lines);
  return jsonb_array_length(v_lines);
end $$;
revoke all on function lg_takeover(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function lg_takeover(uuid, uuid, uuid) to service_role;
