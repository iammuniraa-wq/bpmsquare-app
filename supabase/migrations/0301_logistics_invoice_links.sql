-- 0301_logistics_invoice_links.sql -- Logistics L3: an invoice can name the sales order and delivery lines it bills, and a
-- goods issue can be reversed while nothing is invoiced. Run after 0300. Kept apart from the other Logistics files because
-- it alters invoices, which the Saudi e-invoicing migration also alters; it touches none of those columns. Additive only.

alter table invoices add column if not exists sales_order_id uuid references sales_orders(id) on delete set null;
alter table invoice_lines add column if not exists delivery_line_id uuid references delivery_lines(id) on delete set null;
alter table invoice_lines add column if not exists sales_order_line_id uuid references sales_order_lines(id) on delete set null;
alter table invoice_lines add column if not exists product_id uuid references products(id) on delete set null;
create index if not exists invoice_lines_delivery on invoice_lines (tenant_id, delivery_line_id) where delivery_line_id is not null;

-- Per order line, in the order line's unit.
create or replace view sales_order_line_fulfilment with (security_invoker = true) as
select sol.tenant_id, sol.id as sales_order_line_id, sol.order_id,
  coalesce((select sum(dl.qty) from delivery_lines dl join deliveries d on d.id = dl.delivery_id and d.tenant_id = dl.tenant_id
             where dl.sales_order_line_id = sol.id and dl.tenant_id = sol.tenant_id and d.status not in ('cancelled','shipped','delivered')), 0) as qty_in_delivery,
  coalesce((select sum(dl.qty * dl.qty_shipped_base / dl.qty_base) from delivery_lines dl join deliveries d on d.id = dl.delivery_id and d.tenant_id = dl.tenant_id
             where dl.sales_order_line_id = sol.id and dl.tenant_id = sol.tenant_id and d.status in ('shipped','delivered')), 0) as qty_shipped,
  coalesce((select sum(il.qty) from invoice_lines il join invoices i on i.id = il.invoice_id and i.tenant_id = il.tenant_id
             where il.sales_order_line_id = sol.id and il.tenant_id = sol.tenant_id and i.status::text <> 'cancelled'), 0) as qty_invoiced
from sales_order_lines sol;

create or replace function lg_reverse_goods_issue(p_tenant uuid, p_delivery_id uuid, p_user uuid, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c_zero constant uuid := '00000000-0000-0000-0000-000000000000';
  v_d record; v_set jsonb; v_doc uuid; k record; l record; v_back text;
begin
  select * into v_d from deliveries where id = p_delivery_id and tenant_id = p_tenant for update;
  if not found or v_d.status <> 'shipped' then
    raise exception using errcode = 'P0001', message = 'LG006: only a shipped delivery can be reversed';
  end if;
  if exists (select 1 from invoice_lines il join delivery_lines dl on dl.id = il.delivery_line_id and dl.tenant_id = p_tenant
              join invoices i on i.id = il.invoice_id and i.tenant_id = p_tenant and i.status::text <> 'cancelled'
              where il.tenant_id = p_tenant and dl.delivery_id = p_delivery_id) then
    raise exception using errcode = 'P0001', message = 'LG006: this delivery is already invoiced';
  end if;
  v_doc := lg_reverse(p_tenant, v_d.stock_document_id, p_user, p_note);
  -- The stock is back in its bins: it is picked for this delivery again, and reserved again.
  for k in select * from delivery_picks where delivery_id = p_delivery_id and tenant_id = p_tenant and status = 'confirmed' and qty_picked_base > 0 loop
    update stock_balances set allocated_qty = allocated_qty + k.qty_picked_base, updated_at = now()
     where tenant_id = p_tenant and product_id = k.product_id and warehouse_id = v_d.warehouse_id and stock_status = 'available'
       and coalesce(bin_id, c_zero) = coalesce(k.bin_id, c_zero) and coalesce(batch_id, c_zero) = coalesce(k.batch_id, c_zero);
  end loop;
  for l in select * from delivery_lines where delivery_id = p_delivery_id and tenant_id = p_tenant loop
    perform lg_reserve(p_tenant, 'delivery_line', l.id, l.product_id, v_d.warehouse_id, l.qty_base, p_user);
    update stock_reservations set stage = 'picking' where tenant_id = p_tenant and source_type = 'delivery_line' and source_id = l.id and status = 'active';
  end loop;
  update delivery_lines set qty_shipped_base = 0, unit_cost = null where delivery_id = p_delivery_id and tenant_id = p_tenant;
  select settings into v_set from logistics_document_types where id = v_d.type_id and tenant_id = p_tenant;
  v_back := case when exists (select 1 from delivery_packages where delivery_id = p_delivery_id and tenant_id = p_tenant) then 'packed' else 'picked' end;
  update deliveries set status = v_back, shipped_at = null, stock_document_id = null, updated_at = now() where id = p_delivery_id and tenant_id = p_tenant;
  perform lg_order_spine(p_tenant, v_d.sales_order_id);
  return v_doc;
end $$;
revoke all on function lg_reverse_goods_issue(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function lg_reverse_goods_issue(uuid, uuid, uuid, text) to service_role;
