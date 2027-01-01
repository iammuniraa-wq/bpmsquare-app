-- 0321_finance_receivables.sql -- Finance F2 (docs/design/finance.md sections 3.4, 3.6, 4, 7.1, 7.3, 8). Run AFTER 0320.
-- Bank and cash accounts, receipts, the posting queue functions, allocation of money to invoices, taking over the invoices
-- that are still open at go-live, and the triggers that queue an issued invoice and freeze it once it is in the ledger.
--
-- Same security model as 0320: fin_bank_accounts is group L (RLS, no policy), fin_payments is group D (select only); only
-- the fin_* functions write the ledger, and only the service role may run them.
-- The four triggers on invoices / invoice_lines / invoice_payments do nothing in a workspace without active books kept
-- here (fin_books.owner = 'bpmsquare'), so every other workspace behaves exactly as before.
-- Additive on invoices (currency, fx_rate) and invoice_payments (fin_allocation_id); no e-invoicing column is touched.
-- Safe to run more than once.

-- ---------------------------------------------------------------- bank and cash accounts (group L)
create table if not exists fin_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  name text not null check (char_length(name) between 1 and 80),
  kind text not null default 'bank' check (kind in ('bank','cash')),
  account_id uuid not null,
  currency text not null,
  bank_name text check (char_length(bank_name) <= 120),
  iban text check (char_length(iban) <= 40),
  active boolean not null default true,
  is_default boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, account_id),
  foreign key (tenant_id, account_id) references fin_accounts (tenant_id, id)
);
create unique index if not exists fin_bank_accounts_one_default on fin_bank_accounts (tenant_id) where is_default;
alter table fin_bank_accounts enable row level security;

-- ---------------------------------------------------------------- receipts and payments (group D)
create table if not exists fin_payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  ref text not null,
  type_id uuid,
  direction text not null check (direction in ('in','out')),
  party_type text not null check (party_type in ('account','supplier')),
  party_id uuid not null,
  payment_date date not null,
  bank_account_id uuid not null,
  currency text not null,
  fx_rate numeric(18,8) not null default 1,
  amount numeric(18,3) not null check (amount > 0),
  charges numeric(18,3) not null default 0 check (charges >= 0),
  method text check (method in ('bank_transfer','cheque','cash','card','other')),
  reference text check (char_length(reference) <= 120),
  note text check (char_length(note) <= 500),
  status text not null default 'posted' check (status in ('posted','reversed')),
  source_type text check (source_type in ('invoice','supplier_bill','bank_statement_line','direct')),
  source_id uuid,
  entry_id uuid,
  open_item_id uuid,
  created_by uuid,
  custom_data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, ref),
  check (charges < amount),
  foreign key (tenant_id, bank_account_id) references fin_bank_accounts (tenant_id, id),
  foreign key (tenant_id, entry_id) references fin_entries (tenant_id, id),
  foreign key (tenant_id, open_item_id) references fin_open_items (tenant_id, id)
);
create index if not exists fin_payments_party on fin_payments (tenant_id, party_type, party_id, payment_date desc);
create index if not exists fin_payments_date on fin_payments (tenant_id, direction, payment_date desc);
alter table fin_payments enable row level security;
drop policy if exists "fin_payments: tenant read" on fin_payments;
create policy "fin_payments: tenant read" on fin_payments for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

-- ---------------------------------------------------------------- additive columns on documents Finance does not own
alter table invoices add column if not exists currency text;
alter table invoices add column if not exists fx_rate numeric(18,8);
-- The allocation that made a payment row, so undoing the allocation removes exactly that row.
alter table invoice_payments add column if not exists fin_allocation_id uuid;
create index if not exists invoice_payments_fin_allocation on invoice_payments (fin_allocation_id) where fin_allocation_id is not null;

-- ---------------------------------------------------------------- helpers
create or replace function fin_books_here(p_tenant uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from fin_books where tenant_id = p_tenant and status = 'active' and owner = 'bpmsquare');
$$;
revoke all on function fin_books_here(uuid) from public, anon, authenticated;
grant execute on function fin_books_here(uuid) to service_role;

-- An invoice is frozen once it is queued for posting or has an entry: its amounts belong to the ledger from then on.
create or replace function fin_invoice_frozen(p_tenant uuid, p_invoice uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from fin_queue where tenant_id = p_tenant and source_type = 'invoice' and source_id = p_invoice and status <> 'skipped')
      or exists (select 1 from fin_entries where tenant_id = p_tenant and source_type = 'invoice' and source_id = p_invoice);
$$;
revoke all on function fin_invoice_frozen(uuid, uuid) from public, anon, authenticated;
grant execute on function fin_invoice_frozen(uuid, uuid) to service_role;

-- ---------------------------------------------------------------- triggers on invoices (design 7.1, 7.3)
create or replace function invoices_finance_enqueue() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not fin_books_here(new.tenant_id) then return new; end if;
  if (tg_op = 'INSERT' and new.status not in ('draft','cancelled'))
     or (tg_op = 'UPDATE' and old.status = 'draft' and new.status not in ('draft','cancelled')) then
    insert into fin_queue (tenant_id, source_type, source_id, event, actor_id)
    values (new.tenant_id, 'invoice', new.id, 'issue', auth.uid())
    on conflict (tenant_id, source_type, source_id, event) do nothing;
  elsif tg_op = 'UPDATE' and new.status = 'cancelled' and old.status not in ('draft','cancelled') then
    insert into fin_queue (tenant_id, source_type, source_id, event, actor_id)
    values (new.tenant_id, 'invoice', new.id, 'cancel', auth.uid())
    on conflict (tenant_id, source_type, source_id, event) do nothing;
  end if;
  return new;
end $$;
revoke all on function invoices_finance_enqueue() from public, anon, authenticated;
drop trigger if exists invoices_finance_enqueue on invoices;
create trigger invoices_finance_enqueue after insert or update of status on invoices
  for each row execute function invoices_finance_enqueue();

create or replace function invoices_finance_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_keys text[] := array['account_id','entity_id','total','discount_type','discount_pct','discount_fixed','currency','fx_rate',
                         'issued_at','due_date','einvoice_doc_type','original_invoice_id','billing_kind','advance_recovered',
                         'retention_held','contract_project_id','paid_amount'];
  v_key text;
begin
  if coalesce(current_setting('bpm.fin_writer', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if not fin_invoice_frozen(old.tenant_id, old.id) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    -- A whole workspace can still be deleted: the cascade from tenants runs after the tenant row is gone.
    if exists (select 1 from tenants where id = old.tenant_id) then
      raise exception 'FN006: This invoice is posted. Cancel it or raise a credit note.' using errcode = '42501';
    end if;
    return old;
  end if;
  foreach v_key in array v_keys loop
    if (to_jsonb(new) -> v_key) is distinct from (to_jsonb(old) -> v_key) then
      raise exception 'FN006: This invoice is posted. Cancel it or raise a credit note.' using errcode = '42501';
    end if;
  end loop;
  if new.status is distinct from old.status then
    if new.status in ('draft','paid','partial') then
      raise exception 'FN006: This invoice is posted. Its status follows the money allocated to it.' using errcode = '42501';
    end if;
    if new.status = 'cancelled' and exists (
      select 1 from fin_open_items o join fin_allocations a on a.tenant_id = o.tenant_id and o.id in (a.debit_item_id, a.credit_item_id)
       where o.tenant_id = old.tenant_id and o.doc_type in ('invoice','credit_note','debit_note') and o.doc_id = old.id and a.status = 'active') then
      raise exception 'FN006: Money is allocated to this invoice. Undo the allocation or raise a credit note.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function invoices_finance_guard() from public, anon, authenticated;
drop trigger if exists invoices_finance_guard on invoices;
create trigger invoices_finance_guard before update or delete on invoices
  for each row execute function invoices_finance_guard();

create or replace function invoice_lines_finance_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_tenant uuid := coalesce(new.tenant_id, old.tenant_id); v_inv uuid := coalesce(new.invoice_id, old.invoice_id);
begin
  if coalesce(current_setting('bpm.fin_writer', true), '') <> 'on'
     and fin_invoice_frozen(v_tenant, v_inv)
     and exists (select 1 from invoices where id = v_inv and tenant_id = v_tenant) then
    raise exception 'FN006: This invoice is posted. Cancel it or raise a credit note.' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function invoice_lines_finance_guard() from public, anon, authenticated;
drop trigger if exists invoice_lines_finance_guard on invoice_lines;
create trigger invoice_lines_finance_guard before insert or update or delete on invoice_lines
  for each row execute function invoice_lines_finance_guard();

-- With books kept here, money reaches an invoice only through an allocation (fin_allocate writes the payment row).
create or replace function invoice_payments_finance_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_tenant uuid := coalesce(new.tenant_id, old.tenant_id);
begin
  if coalesce(current_setting('bpm.fin_writer', true), '') <> 'on'
     and fin_books_here(v_tenant)
     and exists (select 1 from tenants where id = v_tenant) then
    raise exception 'FN006: With Finance on, a payment is recorded as a receipt.' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function invoice_payments_finance_guard() from public, anon, authenticated;
drop trigger if exists invoice_payments_finance_guard on invoice_payments;
create trigger invoice_payments_finance_guard before insert or update or delete on invoice_payments
  for each row execute function invoice_payments_finance_guard();

-- ---------------------------------------------------------------- the posting queue
create or replace function fin_queue_claim(p_tenant uuid, p_limit int) returns setof fin_queue
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('bpm.fin_writer', 'on', true);
  return query
    update fin_queue q set attempts = q.attempts + 1, updated_at = now()
     where q.id in (select id from fin_queue where tenant_id = p_tenant and status = 'pending'
                    order by created_at limit greatest(1, least(coalesce(p_limit, 50), 500)) for update skip locked)
       and q.tenant_id = p_tenant
    returning q.*;
end $$;
revoke all on function fin_queue_claim(uuid, int) from public, anon, authenticated;
grant execute on function fin_queue_claim(uuid, int) to service_role;

-- p_status 'pending' puts a failed row back in line (Retry).
create or replace function fin_queue_finish(p_tenant uuid, p_id uuid, p_status text, p_entry_id uuid, p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('bpm.fin_writer', 'on', true);
  if p_status not in ('done','skipped','failed','pending') then perform fin_raise('FN006', 'unknown queue status'); end if;
  update fin_queue set status = p_status, entry_id = p_entry_id, error = left(p_error, 500), updated_at = now()
   where tenant_id = p_tenant and id = p_id;
end $$;
revoke all on function fin_queue_finish(uuid, uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function fin_queue_finish(uuid, uuid, text, uuid, text) to service_role;

-- ---------------------------------------------------------------- allocation (design 4, fin_allocate)
-- Mirror: money allocated to an invoice shows on the invoice as before (invoice_payments row for a payment, paid_amount and
-- status for every allocation), so every existing screen and report keeps working.
create or replace function fin_invoice_mirror(p_tenant uuid, p_item fin_open_items, p_other fin_open_items, p_amount numeric,
                                              p_date date, p_user uuid, p_alloc uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_pay fin_payments; v_open numeric;
begin
  if p_item.doc_type not in ('invoice','debit_note') or p_item.doc_id is null then return; end if;
  if not exists (select 1 from invoices where id = p_item.doc_id and tenant_id = p_tenant) then return; end if;
  if p_other.doc_type = 'payment' and p_other.doc_id is not null then
    select * into v_pay from fin_payments where tenant_id = p_tenant and id = p_other.doc_id;
    insert into invoice_payments (tenant_id, invoice_id, amount, paid_on, method, reference, note, created_by, fin_allocation_id)
    values (p_tenant, p_item.doc_id, p_amount, p_date, v_pay.method, v_pay.reference, coalesce(v_pay.ref, p_other.doc_ref), p_user, p_alloc);
  end if;
  select open_amount into v_open from fin_open_items where tenant_id = p_tenant and id = p_item.id;
  update invoices set paid_amount = round(coalesce(paid_amount, 0) + p_amount, 2),
                      status = case when v_open = 0 then 'paid' else 'partial' end
   where id = p_item.doc_id and tenant_id = p_tenant and status not in ('draft','cancelled');
end $$;
revoke all on function fin_invoice_mirror(uuid, fin_open_items, fin_open_items, numeric, date, uuid, uuid) from public, anon, authenticated;
grant execute on function fin_invoice_mirror(uuid, fin_open_items, fin_open_items, numeric, date, uuid, uuid) to service_role;

create or replace function fin_allocate(p_tenant uuid, p_debit_item uuid, p_credit_item uuid, p_amount numeric, p_date date,
                                        p_user uuid, p_fx jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_d fin_open_items; v_c fin_open_items; v_id uuid;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_d from fin_open_items where tenant_id = p_tenant and id = p_debit_item for update;
  select * into v_c from fin_open_items where tenant_id = p_tenant and id = p_credit_item for update;
  if v_d.id is null or v_c.id is null then perform fin_raise('FN010', 'item not found'); end if;
  if v_d.status <> 'open' or v_c.status <> 'open' then perform fin_raise('FN010', 'an item is already settled or void'); end if;
  if v_d.amount <= 0 or v_c.amount >= 0 then perform fin_raise('FN010', 'one item must be owed and the other paid or credited'); end if;
  if v_d.control <> v_c.control or v_d.party_type <> v_c.party_type or v_d.party_id <> v_c.party_id then
    perform fin_raise('FN010', 'both items must belong to the same customer or supplier');
  end if;
  if v_d.currency <> v_c.currency then perform fin_raise('FN010', 'both items must be in the same currency'); end if;
  if p_amount is null or p_amount <= 0 or p_amount > v_d.open_amount or p_amount > -v_c.open_amount then
    perform fin_raise('FN010', 'the amount is more than what is open');
  end if;

  update fin_open_items set open_amount = open_amount - p_amount,
         status = case when open_amount - p_amount = 0 then 'settled' else 'open' end, updated_at = now()
   where tenant_id = p_tenant and id = v_d.id;
  update fin_open_items set open_amount = open_amount + p_amount,
         status = case when open_amount + p_amount = 0 then 'settled' else 'open' end, updated_at = now()
   where tenant_id = p_tenant and id = v_c.id;
  insert into fin_allocations (tenant_id, debit_item_id, credit_item_id, amount, alloc_date, created_by)
  values (p_tenant, v_d.id, v_c.id, p_amount, coalesce(p_date, current_date), p_user) returning id into v_id;

  perform fin_invoice_mirror(p_tenant, v_d, v_c, p_amount, coalesce(p_date, current_date), p_user, v_id);
  return v_id;
end $$;
revoke all on function fin_allocate(uuid, uuid, uuid, numeric, date, uuid, jsonb) from public, anon, authenticated;
grant execute on function fin_allocate(uuid, uuid, uuid, numeric, date, uuid, jsonb) to service_role;

create or replace function fin_unallocate(p_tenant uuid, p_allocation_id uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_a fin_allocations; v_d fin_open_items;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_a from fin_allocations where tenant_id = p_tenant and id = p_allocation_id for update;
  if not found then perform fin_raise('FN010', 'allocation not found'); end if;
  if v_a.status <> 'active' then perform fin_raise('FN010', 'this allocation is already undone'); end if;

  update fin_open_items set open_amount = open_amount + v_a.amount, status = 'open', updated_at = now()
   where tenant_id = p_tenant and id = v_a.debit_item_id and status <> 'void';
  update fin_open_items set open_amount = open_amount - v_a.amount, status = 'open', updated_at = now()
   where tenant_id = p_tenant and id = v_a.credit_item_id and status <> 'void';
  update fin_allocations set status = 'undone', undone_by = p_user, undone_at = now() where tenant_id = p_tenant and id = v_a.id;

  select * into v_d from fin_open_items where tenant_id = p_tenant and id = v_a.debit_item_id;
  if v_d.doc_type in ('invoice','debit_note') and v_d.doc_id is not null then
    delete from invoice_payments where tenant_id = p_tenant and fin_allocation_id = v_a.id;
    update invoices set paid_amount = greatest(0, round(coalesce(paid_amount, 0) - v_a.amount, 2)),
                        status = case when round(coalesce(paid_amount, 0) - v_a.amount, 2) <= 0 then 'sent' else 'partial' end
     where id = v_d.doc_id and tenant_id = p_tenant and status in ('paid','partial');
  end if;
end $$;
revoke all on function fin_unallocate(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function fin_unallocate(uuid, uuid, uuid) to service_role;

-- ---------------------------------------------------------------- receipts
-- p_payment: { direction, party_type, party_id, payment_date, bank_account_id, currency, fx_rate, amount, charges, method,
--              reference, note, source_type, source_id, custom_data }
-- p_entry:   { header: { event, description, via, posted_by }, lines: [...], items: [{ control, party_type, party_id, currency,
--              amount, amount_base, due_date }] }   (doc_type/doc_id/doc_ref/doc_date and source are filled in here)
-- p_allocs:  [{ item_id, amount }] -- the invoices (or credits) this money settles.
create or replace function fin_post_payment(p_tenant uuid, p_payment jsonb, p_entry jsonb, p_allocs jsonb, p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_dir text := p_payment ->> 'direction'; v_ptype text := p_payment ->> 'party_type'; v_party uuid := (p_payment ->> 'party_id')::uuid;
  v_bank fin_bank_accounts; v_id uuid; v_ref text; v_entry uuid; v_item uuid; v_items jsonb := '[]'::jsonb; i jsonb; a jsonb;
  v_other fin_open_items; v_date date := (p_payment ->> 'payment_date')::date;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  if v_dir not in ('in','out') then perform fin_raise('FN006', 'a payment is in or out'); end if;
  if v_ptype = 'account' and not exists (select 1 from accounts where id = v_party and tenant_id = p_tenant) then
    perform fin_raise('FN005', 'the customer is not in this workspace');
  elsif v_ptype = 'supplier' and not exists (select 1 from suppliers where id = v_party and tenant_id = p_tenant) then
    perform fin_raise('FN005', 'the supplier is not in this workspace');
  elsif v_ptype is null or v_ptype not in ('account','supplier') then
    perform fin_raise('FN005', 'unknown party type');
  end if;
  select * into v_bank from fin_bank_accounts where tenant_id = p_tenant and id = (p_payment ->> 'bank_account_id')::uuid;
  if not found or not v_bank.active then perform fin_raise('FN003', 'bank account unknown or inactive'); end if;

  v_ref := fin_next_ref(p_tenant, case when v_dir = 'in' then 'RCT' else 'PAY' end);
  insert into fin_payments (tenant_id, ref, direction, party_type, party_id, payment_date, bank_account_id, currency, fx_rate, amount,
                            charges, method, reference, note, source_type, source_id, created_by, custom_data)
  values (p_tenant, v_ref, v_dir, v_ptype, v_party, v_date, v_bank.id,
          coalesce(nullif(p_payment ->> 'currency', ''), v_bank.currency), coalesce((p_payment ->> 'fx_rate')::numeric, 1),
          (p_payment ->> 'amount')::numeric, coalesce((p_payment ->> 'charges')::numeric, 0), nullif(p_payment ->> 'method', ''),
          nullif(p_payment ->> 'reference', ''), nullif(p_payment ->> 'note', ''), coalesce(nullif(p_payment ->> 'source_type', ''), 'direct'),
          nullif(p_payment ->> 'source_id', '')::uuid, p_user, coalesce(p_payment -> 'custom_data', '{}'::jsonb))
  returning id into v_id;

  for i in select value from jsonb_array_elements(coalesce(p_entry -> 'items', '[]'::jsonb)) loop
    v_items := v_items || jsonb_build_array(i || jsonb_build_object('doc_type', 'payment', 'doc_id', v_id, 'doc_ref', v_ref, 'doc_date', v_date,
                                                                   'due_date', coalesce(i ->> 'due_date', v_date::text)));
  end loop;
  v_entry := fin_post(p_tenant, coalesce(p_entry -> 'header', '{}'::jsonb) || jsonb_build_object(
               'entry_date', v_date, 'source_type', 'payment', 'source_id', v_id, 'source_ref', v_ref,
               'event', coalesce(p_entry -> 'header' ->> 'event', 'payment.' || v_dir),
               'currency', coalesce(nullif(p_payment ->> 'currency', ''), v_bank.currency), 'fx_rate', coalesce((p_payment ->> 'fx_rate')::numeric, 1),
               'posted_by', p_user),
             p_entry -> 'lines', v_items, '[]'::jsonb);
  select id into v_item from fin_open_items where tenant_id = p_tenant and entry_id = v_entry and doc_type = 'payment' limit 1;
  update fin_payments set entry_id = v_entry, open_item_id = v_item, updated_at = now() where tenant_id = p_tenant and id = v_id;

  if v_item is not null then
    for a in select value from jsonb_array_elements(coalesce(p_allocs, '[]'::jsonb)) loop
      select * into v_other from fin_open_items where tenant_id = p_tenant and id = (a ->> 'item_id')::uuid;
      if not found then perform fin_raise('FN010', 'item not found'); end if;
      if v_other.amount > 0 then
        perform fin_allocate(p_tenant, v_other.id, v_item, (a ->> 'amount')::numeric, v_date, p_user, null);
      else
        perform fin_allocate(p_tenant, v_item, v_other.id, (a ->> 'amount')::numeric, v_date, p_user, null);
      end if;
    end loop;
  end if;
  return v_id;
end $$;
revoke all on function fin_post_payment(uuid, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function fin_post_payment(uuid, jsonb, jsonb, jsonb, uuid) to service_role;

create or replace function fin_reverse_payment(p_tenant uuid, p_payment_id uuid, p_date date, p_user uuid, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_p fin_payments; v_a uuid; v_new uuid;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_p from fin_payments where tenant_id = p_tenant and id = p_payment_id for update;
  if not found then perform fin_raise('FN007', 'payment not found'); end if;
  if v_p.status <> 'posted' or v_p.entry_id is null then perform fin_raise('FN007', 'this payment is already reversed'); end if;
  for v_a in select a.id from fin_allocations a
              where a.tenant_id = p_tenant and a.status = 'active' and v_p.open_item_id in (a.debit_item_id, a.credit_item_id) loop
    perform fin_unallocate(p_tenant, v_a, p_user);
  end loop;
  v_new := fin_reverse(p_tenant, v_p.entry_id, coalesce(p_date, current_date), p_user, coalesce(p_note, 'Reversal of ' || v_p.ref));
  update fin_payments set status = 'reversed', updated_at = now() where tenant_id = p_tenant and id = v_p.id;
  return v_new;
end $$;
revoke all on function fin_reverse_payment(uuid, uuid, date, uuid, text) from public, anon, authenticated;
grant execute on function fin_reverse_payment(uuid, uuid, date, uuid, text) to service_role;

-- ---------------------------------------------------------------- taking over the invoices still open at go-live (design 8.5)
-- p_items: [{ invoice_id, amount, due_date }] computed by the app with the same amounts helper the invoice page uses. One
-- opening entry (Dr receivables per customer / Cr opening balance equity) and one open item per invoice. An invoice that
-- already has an open item is skipped, so a second run adds nothing.
create or replace function fin_takeon_invoices(p_tenant uuid, p_items jsonb, p_user uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_books fin_books; v_ar uuid; v_eq uuid; i jsonb; v_inv invoices; v_amt numeric; v_n int := 0;
  v_lines jsonb := '[]'::jsonb; v_items jsonb := '[]'::jsonb; v_total numeric := 0; v_by jsonb := '{}'::jsonb; k text; v_no int := 0;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_books from fin_books where tenant_id = p_tenant;
  if not found or v_books.status <> 'active' then perform fin_raise('FN004', 'the books are not set up or are paused'); end if;
  if v_books.owner = 'erp' then perform fin_raise('FN008', 'the ERP keeps the books for this workspace'); end if;
  select account_id into v_ar from fin_account_roles where tenant_id = p_tenant and role = 'ar';
  select account_id into v_eq from fin_account_roles where tenant_id = p_tenant and role = 'opening_equity';
  if v_ar is null or v_eq is null then perform fin_raise('FN003', 'default accounts for receivables and opening balance equity are needed'); end if;

  for i in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    select * into v_inv from invoices where tenant_id = p_tenant and id = (i ->> 'invoice_id')::uuid;
    if not found or v_inv.status in ('draft','cancelled') then continue; end if;
    if coalesce(v_inv.issued_at::date, v_inv.created_at::date) >= v_books.go_live_date then continue; end if;
    if exists (select 1 from fin_open_items where tenant_id = p_tenant and doc_type in ('invoice','debit_note') and doc_id = v_inv.id and status <> 'void') then continue; end if;
    v_amt := round((i ->> 'amount')::numeric, 3);
    if v_amt is null or v_amt <= 0 then continue; end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object('control', 'ar', 'party_type', 'account', 'party_id', v_inv.account_id,
                 'doc_type', 'invoice', 'doc_id', v_inv.id, 'doc_ref', v_inv.ref, 'doc_date', coalesce(v_inv.issued_at::date, v_inv.created_at::date),
                 'due_date', coalesce(nullif(i ->> 'due_date', '')::date, v_inv.due_date, v_inv.issued_at::date, v_inv.created_at::date),
                 'currency', coalesce(v_inv.currency, v_books.base_currency), 'amount', v_amt, 'amount_base', v_amt));
    v_by := jsonb_set(v_by, array[v_inv.account_id::text], to_jsonb(coalesce((v_by ->> v_inv.account_id::text)::numeric, 0) + v_amt));
    v_total := v_total + v_amt; v_n := v_n + 1;
  end loop;
  if v_n = 0 then return 0; end if;

  for k in select jsonb_object_keys(v_by) loop
    v_no := v_no + 1;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('line_no', v_no, 'account_id', v_ar, 'debit', (v_by ->> k)::numeric, 'credit', 0,
                 'party_type', 'account', 'party_id', k, 'description', 'Open invoices at go-live'));
  end loop;
  v_lines := v_lines || jsonb_build_array(jsonb_build_object('line_no', v_no + 1, 'account_id', v_eq, 'debit', 0, 'credit', v_total,
               'description', 'Open invoices at go-live'));
  perform fin_post(p_tenant, jsonb_build_object('entry_date', v_books.go_live_date - 1, 'source_type', 'opening', 'event', 'takeon.invoices',
             'description', 'Invoices open at go-live', 'currency', v_books.base_currency, 'fx_rate', 1, 'via', 'system', 'posted_by', p_user),
           v_lines, v_items, '[]'::jsonb);
  return v_n;
end $$;
revoke all on function fin_takeon_invoices(uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function fin_takeon_invoices(uuid, jsonb, uuid) to service_role;
