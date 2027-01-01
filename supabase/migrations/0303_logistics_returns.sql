-- 0303_logistics_returns.sql -- Logistics L5: customer and supplier returns stay within what was delivered or received.
-- Run after 0302. Rules live in triggers so the posting functions of 0299 to 0301 stay as they are. Safe to run more than once.

alter table delivery_lines add column if not exists goods_receipt_line_id uuid references goods_receipt_lines(id) on delete set null;
create index if not exists delivery_lines_receipt_line on delivery_lines (tenant_id, goods_receipt_line_id) where goods_receipt_line_id is not null;
create index if not exists goods_receipts_delivery on goods_receipts (tenant_id, delivery_id) where delivery_id is not null;
create index if not exists deliveries_goods_receipt on deliveries (tenant_id, goods_receipt_id) where goods_receipt_id is not null;

create or replace function lg_guard_receipt_return() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.status = 'posted' and old.status is distinct from 'posted' and new.kind = 'customer_return' then
    -- Two returns of one delivery post one after the other.
    perform 1 from deliveries where id = new.delivery_id and tenant_id = new.tenant_id and status in ('shipped','delivered') for update;
    if not found then
      raise exception using errcode = 'P0001', message = 'LG006: the delivery being returned was not shipped';
    end if;
    for r in
      select dl.id, dl.qty_shipped_base,
             (select coalesce(sum(x.qty_base), 0) from goods_receipt_lines x join goods_receipts g on g.id = x.receipt_id and g.tenant_id = new.tenant_id
               where x.tenant_id = new.tenant_id and x.delivery_line_id = dl.id and (g.status = 'posted' or g.id = new.id)) as returned
        from delivery_lines dl
       where dl.tenant_id = new.tenant_id
         and dl.id in (select delivery_line_id from goods_receipt_lines where receipt_id = new.id and tenant_id = new.tenant_id)
    loop
      if r.returned > r.qty_shipped_base then
        raise exception using errcode = 'P0001', message = 'LG010: more is returned than was delivered';
      end if;
    end loop;
    if exists (select 1 from goods_receipt_lines x where x.receipt_id = new.id and x.tenant_id = new.tenant_id and x.qty > 0
                and not exists (select 1 from delivery_lines dl where dl.id = x.delivery_line_id and dl.tenant_id = new.tenant_id
                                   and dl.delivery_id = new.delivery_id and dl.product_id = x.product_id)) then
      raise exception using errcode = 'P0001', message = 'LG006: a line is not part of that delivery';
    end if;
  end if;
  if new.status = 'reversed' and exists (select 1 from deliveries d where d.tenant_id = new.tenant_id and d.goods_receipt_id = new.id and d.status <> 'cancelled') then
    raise exception using errcode = 'P0001', message = 'LG006: this receipt has a return to the supplier';
  end if;
  return new;
end $$;
revoke all on function lg_guard_receipt_return() from public, anon, authenticated;
grant execute on function lg_guard_receipt_return() to service_role;
drop trigger if exists lg_guard_receipt_return on goods_receipts;
create trigger lg_guard_receipt_return before update on goods_receipts for each row execute function lg_guard_receipt_return();

create or replace function lg_guard_delivery_return() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if old.status in ('shipped','delivered') and new.status in ('picked','packed')
     and exists (select 1 from goods_receipts g where g.tenant_id = new.tenant_id and g.delivery_id = new.id and g.status not in ('cancelled','reversed')) then
    raise exception using errcode = 'P0001', message = 'LG006: this delivery has a return';
  end if;
  if new.kind = 'supplier_return' and new.status = 'shipped' and old.status is distinct from 'shipped' and new.goods_receipt_id is not null then
    perform 1 from goods_receipts where id = new.goods_receipt_id and tenant_id = new.tenant_id and status = 'posted' for update;
    if not found then
      raise exception using errcode = 'P0001', message = 'LG006: the receipt being returned is not posted';
    end if;
    for r in
      select rl.qty_base,
             (select coalesce(sum(dl.qty_shipped_base), 0) from delivery_lines dl join deliveries d on d.id = dl.delivery_id and d.tenant_id = new.tenant_id
               where dl.tenant_id = new.tenant_id and dl.goods_receipt_line_id = rl.id and (d.status in ('shipped','delivered') or d.id = new.id)) as sent
        from goods_receipt_lines rl
       where rl.tenant_id = new.tenant_id and rl.receipt_id = new.goods_receipt_id
    loop
      if r.sent > r.qty_base then
        raise exception using errcode = 'P0001', message = 'LG010: more is sent back than was received';
      end if;
    end loop;
  end if;
  return new;
end $$;
revoke all on function lg_guard_delivery_return() from public, anon, authenticated;
grant execute on function lg_guard_delivery_return() to service_role;
drop trigger if exists lg_guard_delivery_return on deliveries;
create trigger lg_guard_delivery_return before update on deliveries for each row execute function lg_guard_delivery_return();
