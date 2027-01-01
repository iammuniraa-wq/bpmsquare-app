-- 0322_finance_payables.sql -- Finance F4: supplier bills and payables (docs/design/finance.md 3.5, 9).
--
-- Run AFTER 0320_finance_core.sql and 0321_finance_receivables.sql. Idempotent.
--
-- Security model (design 2): supplier_bills and supplier_bill_lines are documents, group D -- members may READ them in
-- their own workspace (select policy), never write: drafts are written by the app with the service role after its own
-- checks, and posting happens only inside fin_post_bill. The ledger rows a bill makes go through fin_post as always.
-- Supplier payments reuse fin_post_payment (direction 'out') from 0321: nothing new is needed for them here.

-- ---------------------------------------------------------------- supplier bills
create table if not exists supplier_bills (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  ref text not null,
  type_id uuid,
  kind text not null default 'bill' check (kind in ('bill','credit')),
  supplier_id uuid not null references suppliers(id) on delete restrict,
  supplier_ref text check (char_length(supplier_ref) <= 80),
  bill_date date not null,
  due_date date,
  purchase_order_id uuid references purchase_orders(id) on delete set null,
  original_bill_id uuid,
  entity_id text,
  currency text not null,
  fx_rate numeric(18,8) not null default 1,
  vat_treatment text not null default 'domestic' check (vat_treatment in ('domestic','import_customs','reverse_charge')),
  status text not null default 'draft' check (status in ('draft','posted','reversed','cancelled')),
  match_status text not null default 'none' check (match_status in ('none','matched','mismatch','overridden')),
  net numeric(18,3) not null default 0,
  vat numeric(18,3) not null default 0,
  total numeric(18,3) not null default 0,
  entry_id uuid,
  source_type text check (source_type in ('purchase_order','goods_receipt','email','direct')),
  source_id uuid,
  note text check (char_length(note) <= 1000),
  created_by uuid,
  posted_by uuid,
  posted_at timestamptz,
  override_by uuid,
  override_note text check (char_length(override_note) <= 500),
  custom_data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, ref),
  foreign key (tenant_id, entry_id) references fin_entries (tenant_id, id)
);
-- A credit points at the bill it corrects, in the same workspace.
alter table supplier_bills drop constraint if exists supplier_bills_original_bill_fk;
alter table supplier_bills add constraint supplier_bills_original_bill_fk foreign key (tenant_id, original_bill_id) references supplier_bills (tenant_id, id);
-- A supplier's invoice number cannot be entered twice (drafts included, cancelled ones excepted).
create unique index if not exists supplier_bills_supplier_ref on supplier_bills (tenant_id, supplier_id, lower(supplier_ref))
  where supplier_ref is not null and status <> 'cancelled';
create index if not exists supplier_bills_list on supplier_bills (tenant_id, status, bill_date desc);
create index if not exists supplier_bills_po on supplier_bills (tenant_id, purchase_order_id) where purchase_order_id is not null;
create index if not exists supplier_bills_supplier on supplier_bills (tenant_id, supplier_id, bill_date desc);

create table if not exists supplier_bill_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  bill_id uuid not null,
  line_no int not null,
  purchase_order_line_id uuid references purchase_order_lines(id) on delete set null,
  goods_receipt_line_id uuid,
  product_id uuid,
  description text not null check (char_length(description) <= 500),
  qty numeric(16,4) not null default 1,
  uom text,
  rate numeric(18,6) not null default 0,
  amount numeric(18,3) not null default 0,
  vat_category text not null default 'S' check (vat_category in ('S','Z','E','O')),
  vat_rate numeric(5,2) not null default 0,
  expense_account_id uuid,
  cost_centre_id uuid,
  project_id uuid references contract_projects(id),
  match text not null default 'none' check (match in ('none','ok','qty_over','price_diff','no_receipt')),
  received_cost numeric(18,3),
  unique (bill_id, line_no),
  foreign key (tenant_id, bill_id) references supplier_bills (tenant_id, id) on delete cascade,
  foreign key (tenant_id, expense_account_id) references fin_accounts (tenant_id, id),
  foreign key (tenant_id, cost_centre_id) references fin_cost_centres (tenant_id, id)
);
create index if not exists supplier_bill_lines_bill on supplier_bill_lines (tenant_id, bill_id, line_no);
create index if not exists supplier_bill_lines_po_line on supplier_bill_lines (tenant_id, purchase_order_line_id) where purchase_order_line_id is not null;

alter table supplier_bills enable row level security;
alter table supplier_bill_lines enable row level security;
drop policy if exists "supplier_bills: tenant read" on supplier_bills;
create policy "supplier_bills: tenant read" on supplier_bills for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
drop policy if exists "supplier_bill_lines: tenant read" on supplier_bill_lines;
create policy "supplier_bill_lines: tenant read" on supplier_bill_lines for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

-- What has been billed per purchase order line (posted bills; credits negative). Derived, never stored on the PO line.
create or replace view purchase_order_line_bills with (security_invoker = true) as
select l.tenant_id, l.purchase_order_line_id,
       sum(case when b.kind = 'credit' then -l.qty else l.qty end) as qty_billed,
       sum(case when b.kind = 'credit' then -l.amount else l.amount end) as amount_billed
  from supplier_bill_lines l
  join supplier_bills b on b.tenant_id = l.tenant_id and b.id = l.bill_id
 where b.status = 'posted' and l.purchase_order_line_id is not null
 group by l.tenant_id, l.purchase_order_line_id;

-- ---------------------------------------------------------------- posting
-- p_entry: { lines: [...], items: [...], tax: [...], entry_date, event }, built by the app from the rules (bill.post / bill.credit).
-- p_snapshot: [{ line_id, received_cost }] stored on the lines at posting. p_override: a controller posts a mismatched bill.
create or replace function fin_post_bill(p_tenant uuid, p_bill_id uuid, p_entry jsonb, p_snapshot jsonb, p_user uuid, p_override boolean, p_note text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_b supplier_bills; v_books fin_books; v_entry uuid; s jsonb; v_orig_item uuid; v_new_item uuid; v_open numeric;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_b from supplier_bills where tenant_id = p_tenant and id = p_bill_id for update;
  if not found then perform fin_raise('FN006', 'bill not found'); end if;
  if v_b.status <> 'draft' then perform fin_raise('FN006', 'the bill is ' || v_b.status); end if;
  select * into v_books from fin_books where tenant_id = p_tenant;
  if not found then perform fin_raise('FN004', 'the books are not set up'); end if;
  if v_books.owner = 'erp' then perform fin_raise('FN008', 'the ERP keeps the books for this workspace'); end if;
  if v_b.match_status = 'mismatch' and not coalesce(p_override, false) then
    perform fin_raise('FN012', 'the bill does not match the order; a finance controller can post it with a reason');
  end if;
  if v_b.supplier_ref is not null and exists (
    select 1 from supplier_bills where tenant_id = p_tenant and supplier_id = v_b.supplier_id and id <> v_b.id
       and lower(supplier_ref) = lower(v_b.supplier_ref) and status in ('posted','draft')) then
    perform fin_raise('FN012', 'this supplier invoice number is already entered');
  end if;
  if not exists (select 1 from supplier_bill_lines where tenant_id = p_tenant and bill_id = p_bill_id) then
    perform fin_raise('FN006', 'the bill has no lines');
  end if;

  for s in select * from jsonb_array_elements(coalesce(p_snapshot, '[]'::jsonb)) loop
    update supplier_bill_lines set received_cost = nullif(s ->> 'received_cost', '')::numeric
     where tenant_id = p_tenant and bill_id = p_bill_id and id = (s ->> 'line_id')::uuid;
  end loop;

  v_entry := fin_post(p_tenant, jsonb_build_object(
      'entry_date', coalesce(p_entry ->> 'entry_date', v_b.bill_date::text), 'source_type', 'supplier_bill', 'source_id', v_b.id,
      'event', coalesce(p_entry ->> 'event', case when v_b.kind = 'credit' then 'bill.credit' else 'bill.post' end),
      'source_ref', v_b.ref, 'description', left(coalesce(p_entry ->> 'description', 'Supplier bill ' || v_b.ref), 300),
      'entity_id', v_b.entity_id, 'currency', v_b.currency, 'fx_rate', v_b.fx_rate, 'via', 'app', 'posted_by', p_user,
      'controller', coalesce(p_override, false)),
    p_entry -> 'lines', coalesce(p_entry -> 'items', '[]'::jsonb), coalesce(p_entry -> 'tax', '[]'::jsonb));

  update supplier_bills set status = 'posted', entry_id = v_entry, posted_by = p_user, posted_at = now(), updated_at = now(),
         match_status = case when v_b.match_status = 'mismatch' then 'overridden' else v_b.match_status end,
         override_by = case when v_b.match_status = 'mismatch' then p_user else null end,
         override_note = case when v_b.match_status = 'mismatch' then left(p_note, 500) else null end
   where tenant_id = p_tenant and id = p_bill_id;

  -- A credit against a bill that is still open settles it straight away.
  if v_b.kind = 'credit' and v_b.original_bill_id is not null then
    select oi.id into v_orig_item from fin_open_items oi join supplier_bills ob on ob.tenant_id = oi.tenant_id and ob.entry_id = oi.entry_id
     where oi.tenant_id = p_tenant and ob.id = v_b.original_bill_id and oi.status = 'open' limit 1;
    select id, open_amount into v_new_item, v_open from fin_open_items where tenant_id = p_tenant and entry_id = v_entry and status = 'open' limit 1;
    if v_orig_item is not null and v_new_item is not null then
      perform fin_allocate(p_tenant, v_new_item, v_orig_item,
        least(abs(v_open), abs((select open_amount from fin_open_items where tenant_id = p_tenant and id = v_orig_item))),
        v_b.bill_date, p_user, null);
    end if;
  end if;
  return v_entry;
end $$;

create or replace function fin_reverse_bill(p_tenant uuid, p_bill_id uuid, p_date date, p_user uuid, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_b supplier_bills; v_rev uuid;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_b from supplier_bills where tenant_id = p_tenant and id = p_bill_id for update;
  if not found then perform fin_raise('FN006', 'bill not found'); end if;
  if v_b.status <> 'posted' or v_b.entry_id is null then perform fin_raise('FN007', 'only a posted bill can be reversed'); end if;
  v_rev := fin_reverse(p_tenant, v_b.entry_id, p_date, p_user, coalesce(p_note, 'Reversal of ' || v_b.ref));
  update supplier_bills set status = 'reversed', updated_at = now() where tenant_id = p_tenant and id = p_bill_id;
  return v_rev;
end $$;

revoke all on function fin_post_bill(uuid, uuid, jsonb, jsonb, uuid, boolean, text) from public, anon, authenticated;
grant execute on function fin_post_bill(uuid, uuid, jsonb, jsonb, uuid, boolean, text) to service_role;
revoke all on function fin_reverse_bill(uuid, uuid, date, uuid, text) from public, anon, authenticated;
grant execute on function fin_reverse_bill(uuid, uuid, date, uuid, text) to service_role;
