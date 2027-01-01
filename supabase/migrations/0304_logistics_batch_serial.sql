-- 0304_logistics_batch_serial.sql -- Logistics L6: serial numbers and valuation at a date. Run after 0303.
-- Serials are typed on receipt, delivery and adjustment lines; triggers move them when those documents post, so the
-- posting functions stay as they are and a wrong serial rolls the whole posting back. Safe to run more than once.

create table if not exists stock_serials (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  product_id uuid not null,
  serial_no text not null,
  status text not null default 'in_stock' check (status in ('in_stock','issued','scrapped')),
  updated_at timestamptz not null default now(),
  unique (tenant_id, product_id, serial_no),
  foreign key (tenant_id, product_id) references products (tenant_id, id) on delete cascade
);
alter table stock_serials enable row level security;
drop policy if exists "stock_serials: tenant read" on stock_serials;
create policy "stock_serials: tenant read" on stock_serials for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

alter table goods_receipt_lines add column if not exists serials text[];
alter table delivery_lines add column if not exists serials text[];
alter table stock_journal_lines add column if not exists serials text[];

-- p_to: 'in' received, 'out' shipped or issued, 'scrap', 'undo_in' a receipt reversed, 'undo_out' an issue reversed.
create or replace function lg_serials_move(p_tenant uuid, p_product uuid, p_serials text[], p_qty numeric, p_to text) returns void
language plpgsql security definer set search_path = public as $$
declare v_p record; s text; n int;
begin
  select name, track_serial into v_p from products where id = p_product and tenant_id = p_tenant;
  if not found or not v_p.track_serial or coalesce(p_qty, 0) = 0 then return; end if;
  if coalesce(cardinality(p_serials), 0) <> p_qty
     or (select count(distinct x) from unnest(p_serials) x where trim(x) <> '') <> p_qty then
    raise exception using errcode = 'P0001', message = format('LG006: %s needs %s different serial numbers', v_p.name, trim_scale(p_qty));
  end if;
  foreach s in array p_serials loop
    if p_to = 'in' then
      insert into stock_serials (tenant_id, product_id, serial_no) values (p_tenant, p_product, s)
      on conflict (tenant_id, product_id, serial_no) do update set status = 'in_stock', updated_at = now() where stock_serials.status <> 'in_stock';
    else
      update stock_serials
         set status = case p_to when 'out' then 'issued' when 'scrap' then 'scrapped' when 'undo_in' then 'issued' else 'in_stock' end, updated_at = now()
       where tenant_id = p_tenant and product_id = p_product and serial_no = s
         and (status = 'in_stock') = (p_to <> 'undo_out');
    end if;
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception using errcode = 'P0001', message = format('LG006: serial %s of %s %s', s, v_p.name,
        case when p_to in ('in','undo_out') then 'is already in stock' else 'is not in stock' end);
    end if;
  end loop;
end $$;
revoke all on function lg_serials_move(uuid, uuid, text[], numeric, text) from public, anon, authenticated;
grant execute on function lg_serials_move(uuid, uuid, text[], numeric, text) to service_role;

create or replace function lg_serials_receipt() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; v_to text;
begin
  v_to := case when new.status = 'posted' and old.status is distinct from 'posted' then 'in'
               when new.status = 'reversed' and old.status = 'posted' then 'undo_in' end;
  if v_to is null then return new; end if;
  for r in select product_id, serials, qty_base from goods_receipt_lines where receipt_id = new.id and tenant_id = new.tenant_id and product_id is not null loop
    -- A receipt posted before the item had serials has none to take back.
    if v_to = 'undo_in' and r.serials is null then continue; end if;
    perform lg_serials_move(new.tenant_id, r.product_id, r.serials, r.qty_base, v_to);
  end loop;
  return new;
end $$;
revoke all on function lg_serials_receipt() from public, anon, authenticated;
grant execute on function lg_serials_receipt() to service_role;
drop trigger if exists lg_serials_receipt on goods_receipts;
create trigger lg_serials_receipt before update on goods_receipts for each row execute function lg_serials_receipt();

create or replace function lg_serials_delivery() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.status = 'shipped' and old.status in ('draft','released','picked','packed') then
    for r in select product_id, serials, qty_shipped_base from delivery_lines where delivery_id = new.id and tenant_id = new.tenant_id loop
      perform lg_serials_move(new.tenant_id, r.product_id, r.serials, r.qty_shipped_base, 'out');
    end loop;
  elsif old.status in ('shipped','delivered') and new.status in ('draft','released','picked','packed') then
    for r in select product_id, serials from delivery_lines where delivery_id = new.id and tenant_id = new.tenant_id and serials is not null loop
      perform lg_serials_move(new.tenant_id, r.product_id, r.serials, cardinality(r.serials), 'undo_out');
    end loop;
  end if;
  return new;
end $$;
revoke all on function lg_serials_delivery() from public, anon, authenticated;
grant execute on function lg_serials_delivery() to service_role;
drop trigger if exists lg_serials_delivery on deliveries;
create trigger lg_serials_delivery before update on deliveries for each row execute function lg_serials_delivery();

create or replace function lg_serials_journal() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; v_in boolean := new.kind in ('opening','other_receipt'); v_to text;
begin
  v_to := case when new.status = 'posted' and old.status = 'draft' then case when v_in then 'in' when new.kind = 'scrap' then 'scrap' else 'out' end
               when new.status = 'reversed' and old.status = 'posted' then case when v_in then 'undo_in' else 'undo_out' end end;
  if v_to is null then return new; end if;
  for r in select product_id, serials, qty_base from stock_journal_lines where journal_id = new.id and tenant_id = new.tenant_id loop
    if v_to like 'undo%' and r.serials is null then continue; end if;
    perform lg_serials_move(new.tenant_id, r.product_id, r.serials, r.qty_base, v_to);
  end loop;
  return new;
end $$;
revoke all on function lg_serials_journal() from public, anon, authenticated;
grant execute on function lg_serials_journal() to service_role;
drop trigger if exists lg_serials_journal on stock_journals;
create trigger lg_serials_journal before update on stock_journals for each row execute function lg_serials_journal();

-- Quantity and value of every item at the end of a day, straight from the ledger.
create or replace function lg_valuation_at(p_tenant uuid, p_date date)
returns table (product_id uuid, qty numeric, value numeric)
language sql stable security definer set search_path = public as $$
  select m.product_id, sum(m.direction * m.qty), sum(m.value)
    from stock_movements m
    join stock_documents d on d.id = m.document_id and d.tenant_id = m.tenant_id
   where m.tenant_id = p_tenant and d.posting_date <= p_date
   group by m.product_id
  having sum(m.direction * m.qty) <> 0 or sum(m.value) <> 0
$$;
revoke all on function lg_valuation_at(uuid, date) from public, anon, authenticated;
grant execute on function lg_valuation_at(uuid, date) to service_role;
